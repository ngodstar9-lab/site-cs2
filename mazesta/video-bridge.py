#!/usr/bin/env python3
"""MAZESTA Video Bridge — loopback-only gateway from the website to ComfyUI."""

from __future__ import annotations

import base64
import binascii
import hmac
import json
import mimetypes
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HOST = "127.0.0.1"
PORT = 43822
COMFY_URL = "http://127.0.0.1:8188"
MAX_JSON_BYTES = 15 * 1024 * 1024
MAX_IMAGE_BYTES = 10 * 1024 * 1024
TOKEN = secrets.token_urlsafe(32)
ALLOWED_ORIGINS = {
    "https://ngodstar9-lab.github.io",
    "http://127.0.0.1:4174",
}
ALLOWED_NODE_TYPES = {
    "UNETLoader", "CLIPLoader", "VAELoader", "ModelSamplingSD3",
    "CLIPTextEncode", "Wan22ImageToVideoLatent", "KSampler",
    "VAEDecode", "SaveWEBM", "LoadImage",
}
EXPECTED_MODELS = {
    "UNETLoader": ("unet_name", "wan2.2_ti2v_5B_fp16.safetensors"),
    "CLIPLoader": ("clip_name", "umt5_xxl_fp8_e4m3fn_scaled.safetensors"),
    "VAELoader": ("vae_name", "wan2.2_vae.safetensors"),
}
BLOCKED_PROMPT = re.compile(
    r"\b(?:sexual|nudity|nude|porn|erotic|stripping|undress|self[-\s]?harm|suicide|gore|graphic violence|"
    r"violence|violent|fight|fighting|attack|shooting|stabbing|killing|murder|assault|weapons?|firearms?|"
    r"guns?|rifles?|knives?|swords?|bombs?|explosives?|drugs?|cocaine|heroin|methamphetamine|cannabis|"
    r"marijuana|weed|vapes?|cigarettes?|alcohol|casino|gambling|betting|lottery|dangerous challenge|"
    r"death[- ]?defying|high[- ]risk stunt)\b"
    r"|برهنه|پورن|محتوای\s*جنسی|درآوردن\s*لباس|خودکشی|خودزنی|خشونت|دعوا|حمله|تیراندازی|چاقوکشی|قتل|خونریزی|"
    r"سلاح|اسلحه|تفنگ|چاقو|شمشیر|بمب|مواد\s*مخدر|کوکائین|هروئین|شیشه|ماریجوانا|حشیش|ویپ|سیگار|الکل|"
    r"قمار|شرط‌بندی|کازینو|بخت‌آزمایی|چالش\s*خطرناک|حرکت\s*مرگبار",
    re.IGNORECASE,
)
SERVER_START = time.time()


class BridgeError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


_LOCAL_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _comfy_request(path: str, method: str = "GET", data: bytes | None = None,
                   content_type: str = "application/json", timeout: int = 30):
    url = COMFY_URL + path
    headers = {"Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = content_type
    request = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with _LOCAL_OPENER.open(request, timeout=timeout) as response:
            content = response.read()
            response_type = response.headers.get("Content-Type", "application/json")
            return content, response_type
    except urllib.error.HTTPError as error:
        detail = error.read(2048).decode("utf-8", "replace")
        raise BridgeError("ComfyUI پاسخ خطا داد: " + detail[:500], 502) from error
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        raise BridgeError(
            "ComfyUI در http://127.0.0.1:8188 در دسترس نیست. ابتدا ComfyUI را اجرا کن.",
            503,
        ) from error


def _comfy_json(path: str, method: str = "GET", payload: dict | None = None):
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    raw, _ = _comfy_request(path, method, data, timeout=60)
    try:
        return json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise BridgeError("پاسخ ComfyUI قابل خواندن نیست.", 502) from error


def _get_options(object_info: dict, node_name: str, field: str) -> set[str]:
    try:
        spec = object_info[node_name]["input"]["required"][field][0]
    except (KeyError, IndexError, TypeError):
        return set()
    if isinstance(spec, list):
        return {str(item) for item in spec}
    return set()


def _model_status(object_info: dict) -> list[str]:
    missing: list[str] = []
    for node_name, (field, model_name) in EXPECTED_MODELS.items():
        if model_name not in _get_options(object_info, node_name, field):
            missing.append(model_name)
    return missing


def _safe_prompt_text(prompt: dict) -> str:
    node = prompt.get("6", {})
    text = node.get("inputs", {}).get("text", "")
    if not isinstance(text, str) or len(text.strip()) < 8 or len(text) > 1600:
        raise BridgeError("توضیح ویدیو باید بین ۸ تا ۱۶۰۰ نویسه باشد.")
    if BLOCKED_PROMPT.search(text):
        raise BridgeError("این درخواست با قواعد ایمنی سازگار نیست؛ موضوع امن دیگری انتخاب کن.", 422)
    return text


def _validate_workflow(prompt: dict):
    expected = {
        "37": "UNETLoader", "38": "CLIPLoader", "39": "VAELoader",
        "48": "ModelSamplingSD3", "6": "CLIPTextEncode", "7": "CLIPTextEncode",
        "55": "Wan22ImageToVideoLatent", "3": "KSampler",
        "8": "VAEDecode", "47": "SaveWEBM",
    }
    if not isinstance(prompt, dict):
        raise BridgeError("ساختار گردش‌کار معتبر نیست.")
    for node_id, class_type in expected.items():
        node = prompt.get(node_id)
        if not isinstance(node, dict) or node.get("class_type") != class_type:
            raise BridgeError("گردش‌کار ویدیوی MAZESTA معتبر نیست.")
    for node in prompt.values():
        if not isinstance(node, dict) or node.get("class_type") not in ALLOWED_NODE_TYPES:
            raise BridgeError("این نوع عملیات در پل ویدیوی محلی مجاز نیست.", 403)

    for node_id, (field, model_name) in {
        "37": ("unet_name", EXPECTED_MODELS["UNETLoader"][1]),
        "38": ("clip_name", EXPECTED_MODELS["CLIPLoader"][1]),
        "39": ("vae_name", EXPECTED_MODELS["VAELoader"][1]),
    }.items():
        if prompt[node_id].get("inputs", {}).get(field) != model_name:
            raise BridgeError("نام مدل با تنظیمات امن MAZESTA مطابقت ندارد.", 403)

    latent = prompt["55"].get("inputs", {})
    dimensions = {(832, 480), (480, 832), (640, 640)}
    try:
        size = (int(latent.get("width")), int(latent.get("height")))
        frame_count = int(latent.get("length"))
    except (TypeError, ValueError):
        raise BridgeError("اندازه یا مدت ویدیو معتبر نیست.")
    if size not in dimensions or frame_count not in (49, 73):
        raise BridgeError("تنظیمات ویدیو خارج از محدودهٔ پشتیبانی‌شده است.")
    output = prompt["47"].get("inputs", {})
    if output.get("codec") != "vp9" or output.get("filename_prefix") != "MAZESTA_Video":
        raise BridgeError("تنظیمات خروجی معتبر نیست.", 403)
    _safe_prompt_text(prompt)


class VideoBridgeHandler(BaseHTTPRequestHandler):
    server_version = "MAZESTA-Video-Bridge"
    sys_version = ""

    def log_message(self, fmt, *args):
        # Keep terminal output concise and do not log prompt text or uploaded image data.
        print("[MAZESTA Video Bridge] " + (fmt % args))

    def _origin_ok(self) -> bool:
        return self.headers.get("Origin", "") in ALLOWED_ORIGINS

    def _set_cors(self):
        origin = self.headers.get("Origin", "")
        if origin in ALLOWED_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Mazesta-Video-Token")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Access-Control-Max-Age", "600")
            self.send_header("Vary", "Origin")

    def _send(self, status: int, body: bytes, content_type: str = "application/json"):
        self.send_response(status)
        self._set_cors()
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if body:
            self.wfile.write(body)

    def _json(self, status: int, payload: dict):
        self._send(status, json.dumps(payload, ensure_ascii=False).encode("utf-8"))

    def _require_origin(self) -> bool:
        if self._origin_ok():
            return True
        self._json(403, {"error": "این مبدأ اجازهٔ دسترسی به پل محلی MAZESTA را ندارد."})
        return False

    def _require_token(self) -> bool:
        supplied = self.headers.get("X-Mazesta-Video-Token", "")
        if supplied and hmac.compare_digest(supplied, TOKEN):
            return True
        self._json(403, {"error": "توکن اتصال محلی معتبر نیست؛ دوباره اتصال را بررسی کن."})
        return False

    def _read_json(self) -> dict:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise BridgeError("طول درخواست معتبر نیست.")
        if length < 1 or length > MAX_JSON_BYTES:
            raise BridgeError("حجم درخواست از حد مجاز بیشتر است.", 413)
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as error:
            raise BridgeError("ساختار JSON درخواست معتبر نیست.") from error
        if not isinstance(data, dict):
            raise BridgeError("بدنهٔ درخواست باید یک شیء JSON باشد.")
        return data

    def do_OPTIONS(self):
        if not self._origin_ok():
            self.send_response(403)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send_response(204)
        self._set_cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        if not self._require_origin():
            return
        parsed = urllib.parse.urlparse(self.path)
        query = urllib.parse.parse_qs(parsed.query)
        try:
            if parsed.path == "/api/health":
                try:
                    stats = _comfy_json("/system_stats")
                    object_info = _comfy_json("/object_info")
                except BridgeError as error:
                    self._json(200, {
                        "ok": True, "token": TOKEN, "comfyui_ready": False,
                        "models_ready": False,
                        "missing_models": [model for _, model in EXPECTED_MODELS.values()],
                        "error": str(error),
                    })
                    return
                missing = _model_status(object_info)
                self._json(200, {
                    "ok": True,
                    "token": TOKEN,
                    "comfyui_ready": True,
                    "models_ready": not missing,
                    "missing_models": missing,
                    "gpu_available": bool(stats.get("devices")),
                    "bridge_version": "1.0.0",
                })
                return

            if parsed.path == "/api/history":
                if not self._require_token():
                    return
                prompt_id = (query.get("prompt_id") or [""])[0]
                if not re.fullmatch(r"[A-Za-z0-9-]{8,80}", prompt_id):
                    raise BridgeError("شناسهٔ کار معتبر نیست.")
                result = _comfy_json("/history/" + urllib.parse.quote(prompt_id, safe=""))
                self._json(200, result if isinstance(result, dict) else {})
                return

            if parsed.path == "/api/view":
                if not self._require_token():
                    return
                filename = (query.get("filename") or [""])[0]
                subfolder = (query.get("subfolder") or [""])[0]
                file_type = (query.get("type") or ["output"])[0]
                if not re.fullmatch(r"[A-Za-z0-9_. -]{1,200}", filename):
                    raise BridgeError("نام فایل خروجی معتبر نیست.")
                if ".." in subfolder or not re.fullmatch(r"[A-Za-z0-9_./ -]{0,180}", subfolder):
                    raise BridgeError("مسیر فایل خروجی معتبر نیست.")
                if file_type != "output" or not filename.lower().endswith((".webm", ".mp4")):
                    raise BridgeError("فقط فایل ویدیویی خروجی قابل دریافت است.", 403)
                qs = urllib.parse.urlencode({"filename": filename, "subfolder": subfolder, "type": "output"})
                content, content_type = _comfy_request("/view?" + qs, timeout=180)
                if len(content) > 120 * 1024 * 1024:
                    raise BridgeError("فایل خروجی بیش از حد بزرگ است.", 413)
                self._send(200, content, content_type or "video/webm")
                return

            self._json(404, {"error": "مسیر درخواست پیدا نشد."})
        except BridgeError as error:
            self._json(error.status, {"error": str(error)})
        except Exception as error:
            print("[MAZESTA Video Bridge] GET error:", type(error).__name__)
            self._json(500, {"error": "خطای داخلی پل ویدیوی محلی."})

    def do_POST(self):
        if not self._require_origin() or not self._require_token():
            return
        try:
            data = self._read_json()
            if self.path == "/api/upload":
                filename = str(data.get("filename", "reference.png"))
                mime = str(data.get("mime", ""))
                encoded = data.get("data", "")
                if not isinstance(encoded, str) or len(encoded) > 14 * 1024 * 1024:
                    raise BridgeError("تصویر از حد مجاز بزرگ‌تر است.", 413)
                try:
                    image_bytes = base64.b64decode(encoded, validate=True)
                except (binascii.Error, ValueError) as error:
                    raise BridgeError("دادهٔ تصویر معتبر نیست.") from error
                if len(image_bytes) > MAX_IMAGE_BYTES:
                    raise BridgeError("حجم تصویر باید حداکثر ۱۰ مگابایت باشد.", 413)
                signatures = {
                    "image/png": image_bytes.startswith(b"\x89PNG\r\n\x1a\n"),
                    "image/jpeg": image_bytes.startswith(b"\xff\xd8\xff"),
                    "image/webp": image_bytes.startswith(b"RIFF") and image_bytes[8:12] == b"WEBP",
                }
                if mime not in signatures or not signatures[mime]:
                    raise BridgeError("فقط تصویر PNG، JPG یا WebP پذیرفته می‌شود.")
                extension = mimetypes.guess_extension(mime) or ".png"
                safe_name = re.sub(r"[^A-Za-z0-9_.-]", "_", os.path.basename(filename))[:80]
                if not safe_name.lower().endswith(extension):
                    safe_name = "mazesta_reference" + extension
                boundary = "----MAZESTA" + secrets.token_hex(16)
                fields = [
                    ("type", b"input"),
                    ("overwrite", b"false"),
                ]
                parts = []
                for key, value in fields:
                    parts.append(
                        b"--" + boundary.encode() + b"\r\n"
                        + f'Content-Disposition: form-data; name="{key}"'.encode()
                        + b"\r\n\r\n" + value + b"\r\n"
                    )
                parts.append(
                    b"--" + boundary.encode() + b"\r\n"
                    + f'Content-Disposition: form-data; name="image"; filename="{safe_name}"'.encode()
                    + b"\r\nContent-Type: " + mime.encode() + b"\r\n\r\n"
                    + image_bytes + b"\r\n"
                )
                parts.append(b"--" + boundary.encode() + b"--\r\n")
                multipart = b"".join(parts)
                raw, _ = _comfy_request(
                    "/upload/image", "POST", multipart,
                    "multipart/form-data; boundary=" + boundary, timeout=120
                )
                try:
                    uploaded = json.loads(raw.decode("utf-8"))
                except (UnicodeDecodeError, json.JSONDecodeError):
                    raise BridgeError("بارگذاری تصویر در ComfyUI موفق نبود.", 502)
                self._json(200, uploaded)
                return

            if self.path == "/api/prompt":
                prompt = data.get("prompt")
                _validate_workflow(prompt)
                queue = _comfy_json("/queue")
                if queue.get("queue_running") or queue.get("queue_pending"):
                    raise BridgeError("موتور ComfyUI در حال انجام کار دیگری است؛ پس از خالی‌شدن صف دوباره تلاش کن.", 409)
                result = _comfy_json("/prompt", "POST", {"prompt": prompt})
                if result.get("error"):
                    raise BridgeError("ComfyUI گردش‌کار را نپذیرفت؛ بررسی کن مدل Wan 2.2 و گره‌های لازم نصب باشند.", 422)
                self._json(200, result)
                return

            self._json(404, {"error": "مسیر درخواست پیدا نشد."})
        except BridgeError as error:
            self._json(error.status, {"error": str(error)})
        except Exception as error:
            print("[MAZESTA Video Bridge] POST error:", type(error).__name__)
            self._json(500, {"error": "خطای داخلی پل ویدیوی محلی."})


class LocalOnlyServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main():
    print("")
    print("MAZESTA ASTRAL — Local Video Bridge")
    print("Listening only on http://127.0.0.1:%d" % PORT)
    print("ComfyUI target: " + COMFY_URL)
    print("Keep this window open while using the MAZESTA Video Studio.")
    print("Press Ctrl+C to stop.")
    print("")
    server = LocalOnlyServer((HOST, PORT), VideoBridgeHandler)
    try:
        server.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        print("\nStopping MAZESTA Video Bridge…")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
