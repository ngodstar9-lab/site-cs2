#!/usr/bin/env python3
"""MAZESTA Video Bridge — loopback-only gateway from the website to ComfyUI."""

from __future__ import annotations

import hmac
import json
import os
import re
import secrets
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HOST = "127.0.0.1"
PORT = 43822
COMFY_URL = "http://127.0.0.1:8188"
MAX_JSON_BYTES = 8 * 1024 * 1024
MAX_SEGMENT_BYTES = 512 * 1024 * 1024
MAX_OUTPUT_BYTES = 2 * 1024 * 1024 * 1024
TOKEN = secrets.token_urlsafe(32)
ALLOWED_ORIGINS = {
    "https://ngodstar9-lab.github.io",
    "http://127.0.0.1:4174",
}
PLAN_MAX_SECONDS = {"pro": 60, "plus": 180, "max": 300}
SEGMENT_SECONDS = 5
SEGMENT_FRAMES = 121
VIDEO_FPS = 24
SUPPORTED_DIMENSIONS = {
    (832, 480), (480, 832), (640, 640),
    (1248, 720), (720, 1248), (960, 960),
}
ALLOWED_NODE_TYPES = {
    "UNETLoader", "CLIPLoader", "VAELoader", "ModelSamplingSD3",
    "CLIPTextEncode", "Wan22ImageToVideoLatent", "KSampler",
    "VAEDecode", "SaveWEBM",
}
EXPECTED_MODELS = {
    "UNETLoader": ("unet_name", "wan2.2_ti2v_5B_fp16.safetensors"),
    "CLIPLoader": ("clip_name", "umt5_xxl_fp8_e4m3fn_scaled.safetensors"),
    "VAELoader": ("vae_name", "wan2.2_vae.safetensors"),
}
BLOCKED_PROMPT = re.compile(
    r"\b(?:explicit sexual content|self[-\s]?harm|suicid(e|al)|graphic violence|"
    r"dangerous activity|dangerous challenge|dangerous stunt)\b"
    r"|محتوای\s*جنسی|خودآسیب‌رسان|آسیب\s*به\s*خود|خشونت\s*گرافیکی|فعالیت\s*خطرناک|چالش\s*خطرناک",
    re.IGNORECASE,
)
_LOCAL_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
JOBS: dict[str, dict] = {}
JOBS_LOCK = threading.RLock()
GENERATION_LOCK = threading.Lock()


class BridgeError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def _comfy_request(path: str, method: str = "GET", data: bytes | None = None,
                   content_type: str = "application/json", timeout: int = 30):
    request = urllib.request.Request(
        COMFY_URL + path,
        data=data,
        headers={"Accept": "*/*", **({"Content-Type": content_type} if data is not None else {})},
        method=method,
    )
    try:
        with _LOCAL_OPENER.open(request, timeout=timeout) as response:
            return response.read(), response.headers.get("Content-Type", "application/json")
    except urllib.error.HTTPError as error:
        detail = error.read(2048).decode("utf-8", "replace")
        raise BridgeError("ComfyUI پاسخ خطا داد: " + detail[:400], 502) from error
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        raise BridgeError(
            "ComfyUI در http://127.0.0.1:8188 در دسترس نیست. ابتدا ComfyUI را اجرا کن.",
            503,
        ) from error


def _comfy_json(path: str, method: str = "GET", payload: dict | None = None):
    body = None if payload is None else json.dumps(payload).encode("utf-8")
    raw, _ = _comfy_request(path, method, body, timeout=120)
    try:
        return json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise BridgeError("پاسخ ComfyUI قابل خواندن نیست.", 502) from error


def _get_options(object_info: dict, node_name: str, field: str) -> set[str]:
    try:
        spec = object_info[node_name]["input"]["required"][field][0]
    except (KeyError, IndexError, TypeError):
        return set()
    return {str(item) for item in spec} if isinstance(spec, list) else set()


def _model_status(object_info: dict) -> list[str]:
    return [
        model_name
        for node_name, (field, model_name) in EXPECTED_MODELS.items()
        if model_name not in _get_options(object_info, node_name, field)
    ]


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
    try:
        size = (int(latent.get("width")), int(latent.get("height")))
        frame_count = int(latent.get("length"))
    except (TypeError, ValueError):
        raise BridgeError("اندازه یا مدت بخش ویدیو معتبر نیست.")
    if size not in SUPPORTED_DIMENSIONS or frame_count != SEGMENT_FRAMES:
        raise BridgeError("هر بخش باید ۱۲۱ فریم و یکی از اندازه‌های پشتیبانی‌شده باشد.")
    output = prompt["47"].get("inputs", {})
    if (output.get("codec") != "vp9"
            or output.get("filename_prefix") != "MAZESTA_Video"
            or output.get("fps") != VIDEO_FPS
            or output.get("crf") not in (18, 20)):
        raise BridgeError("تنظیمات خروجی ویدیو معتبر نیست.", 403)
    _safe_prompt_text(prompt)
    return size


def _find_video_output(value):
    if isinstance(value, dict):
        filename = value.get("filename")
        if isinstance(filename, str) and filename.lower().endswith((".webm", ".mp4")):
            return {
                "filename": filename,
                "subfolder": value.get("subfolder") or "",
                "type": value.get("type") or "output",
            }
        for item in value.values():
            found = _find_video_output(item)
            if found:
                return found
    elif isinstance(value, list):
        for item in value:
            found = _find_video_output(item)
            if found:
                return found
    return None


def _ffmpeg_path():
    configured = os.environ.get("MAZESTA_FFMPEG", "").strip()
    if configured and Path(configured).is_file():
        return configured
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg
        found = imageio_ffmpeg.get_ffmpeg_exe()
        if found and Path(found).is_file():
            return found
    except Exception:
        pass
    return None


def _update_job(job_id: str, **values):
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if job is not None:
            job.update(values)


def _wait_for_comfy_idle(timeout_seconds: int = 1800):
    deadline = time.monotonic() + timeout_seconds
    while time.monotonic() < deadline:
        queue = _comfy_json("/queue")
        if not queue.get("queue_running") and not queue.get("queue_pending"):
            return
        time.sleep(3)
    raise BridgeError("صف ComfyUI بیش از ۳۰ دقیقه مشغول بود؛ پس از خالی‌شدن صف دوباره تلاش کن.", 409)


def _run_one_segment(prompt: dict) -> bytes:
    _wait_for_comfy_idle()
    result = _comfy_json("/prompt", "POST", {"prompt": prompt})
    if result.get("error"):
        raise BridgeError("ComfyUI گردش‌کار این بخش را نپذیرفت؛ مدل و گره‌های لازم را بررسی کن.", 422)
    prompt_id = str(result.get("prompt_id") or "")
    if not re.fullmatch(r"[A-Za-z0-9-]{8,80}", prompt_id):
        raise BridgeError("شناسهٔ بخش از ComfyUI دریافت نشد.", 502)

    for _ in range(7200):
        history = _comfy_json("/history/" + urllib.parse.quote(prompt_id, safe=""))
        record = history.get(prompt_id) or history
        file_info = _find_video_output(record.get("outputs") or {})
        if file_info:
            filename = file_info["filename"]
            subfolder = file_info["subfolder"]
            if (not re.fullmatch(r"[A-Za-z0-9_. -]{1,200}", filename)
                    or ".." in subfolder
                    or not re.fullmatch(r"[A-Za-z0-9_./ -]{0,180}", subfolder)
                    or file_info["type"] != "output"):
                raise BridgeError("نام فایل خروجی ComfyUI معتبر نیست.", 403)
            query = urllib.parse.urlencode({
                "filename": filename, "subfolder": subfolder, "type": "output"
            })
            content, _ = _comfy_request("/view?" + query, timeout=1800)
            if not content or len(content) > MAX_SEGMENT_BYTES:
                raise BridgeError("اندازهٔ یکی از بخش‌های ویدیو از حد مجاز خارج است.", 413)
            return content
        if record.get("status", {}).get("status_str") == "error":
            raise BridgeError("ComfyUI هنگام ساخت یکی از بخش‌ها خطا داد؛ فضای حافظه و گزارش موتور را بررسی کن.", 422)
        time.sleep(3)
    raise BridgeError("ساخت یکی از بخش‌ها بیش از شش ساعت طول کشید.", 504)


def _concat_segments(ffmpeg: str, parts: list[Path], output: Path):
    concat_file = output.with_suffix(".concat.txt")

    def quote(path: Path) -> str:
        value = path.resolve().as_posix().replace("'", "'\\''")
        return "file '" + value + "'"

    concat_file.write_text("\n".join(quote(path) for path in parts) + "\n", encoding="utf-8")
    try:
        command = [
            ffmpeg, "-hide_banner", "-loglevel", "error", "-y",
            "-fflags", "+genpts", "-f", "concat", "-safe", "0", "-i", str(concat_file),
            "-c", "copy", "-f", "webm", str(output),
        ]
        result = subprocess.run(command, capture_output=True, text=True, timeout=3600, check=False)
        if result.returncode != 0 or not output.is_file() or output.stat().st_size < 1024:
            detail = (result.stderr or "").strip()[-1000:]
            raise BridgeError("اتصال بخش‌های ویدیو با FFmpeg ناموفق بود. " + detail, 500)
        if output.stat().st_size > MAX_OUTPUT_BYTES:
            raise BridgeError("حجم ویدیوی نهایی از حد مجاز بیشتر است.", 413)
    finally:
        try:
            concat_file.unlink(missing_ok=True)
        except OSError:
            pass


def _run_job(job_id: str, workflows: list[dict]):
    with GENERATION_LOCK:
        output_dir = Path(tempfile.mkdtemp(prefix="mazesta-video-" + job_id[:8] + "-"))
        parts: list[Path] = []
        try:
            _update_job(job_id, state="running", current_segment=1, output_dir=str(output_dir))
            for index, workflow in enumerate(workflows, start=1):
                _update_job(job_id, current_segment=index)
                content = _run_one_segment(workflow)
                part = output_dir / ("segment-%03d.webm" % index)
                part.write_bytes(content)
                parts.append(part)
                _update_job(job_id, completed_segments=index)
            output_name = JOBS[job_id]["filename"]
            output_file = output_dir / output_name
            ffmpeg = _ffmpeg_path()
            if not ffmpeg:
                raise BridgeError("FFmpeg پیدا نشد. آن را نصب کن و دستور ffmpeg را به PATH ویندوز اضافه کن.", 503)
            _concat_segments(ffmpeg, parts, output_file)
            for part in parts:
                try:
                    part.unlink(missing_ok=True)
                except OSError:
                    pass
            _update_job(
                job_id, state="completed", output_file=str(output_file),
                completed_at=time.time(), current_segment=len(workflows)
            )
        except Exception as error:
            message = str(error) if isinstance(error, BridgeError) else "خطای داخلی هنگام تولید یا اتصال بخش‌های ویدیو."
            _update_job(job_id, state="error", error=message, completed_at=time.time())
            print("[MAZESTA Video Bridge] job failed:", type(error).__name__)


def _job_public_state(job: dict) -> dict:
    return {
        "job_id": job["job_id"], "state": job["state"],
        "duration_seconds": job["duration_seconds"],
        "total_segments": job["total_segments"],
        "completed_segments": job["completed_segments"],
        "current_segment": job["current_segment"],
        "filename": job["filename"] if job["state"] == "completed" else "",
        "error": job.get("error", ""),
    }


class VideoBridgeHandler(BaseHTTPRequestHandler):
    server_version = "MAZESTA-Video-Bridge"
    sys_version = ""

    def log_message(self, fmt, *args):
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

    def _send_file(self, path: Path, filename: str):
        size = path.stat().st_size
        if size < 1 or size > MAX_OUTPUT_BYTES:
            raise BridgeError("اندازهٔ ویدیوی نهایی معتبر نیست.", 413)
        self.send_response(200)
        self._set_cors()
        self.send_header("Content-Type", "video/webm")
        self.send_header("Content-Length", str(size))
        self.send_header("Content-Disposition", 'attachment; filename="' + filename + '"')
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        with path.open("rb") as stream:
            while True:
                chunk = stream.read(1024 * 1024)
                if not chunk:
                    break
                self.wfile.write(chunk)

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
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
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
                    "ok": True, "token": TOKEN, "comfyui_ready": True,
                    "models_ready": not missing, "missing_models": missing,
                    "gpu_available": bool(stats.get("devices")),
                    "bridge_version": "2.0.0", "supports_long_jobs": True,
                    "segment_seconds": SEGMENT_SECONDS,
                })
                return

            if not self._require_token():
                return

            if parsed.path == "/api/jobs/status":
                job_id = (query.get("job_id") or [""])[0]
                if not re.fullmatch(r"[a-f0-9]{32}", job_id):
                    raise BridgeError("شناسهٔ فرایند معتبر نیست.")
                with JOBS_LOCK:
                    job = JOBS.get(job_id)
                    if not job:
                        raise BridgeError("فرایند در حافظهٔ پل محلی پیدا نشد؛ شاید پل را بسته و دوباره اجرا کرده باشی.", 404)
                    result = _job_public_state(job)
                self._json(200, result)
                return

            if parsed.path == "/api/jobs/video":
                job_id = (query.get("job_id") or [""])[0]
                if not re.fullmatch(r"[a-f0-9]{32}", job_id):
                    raise BridgeError("شناسهٔ فرایند معتبر نیست.")
                with JOBS_LOCK:
                    job = JOBS.get(job_id)
                    if not job or job.get("state") != "completed":
                        raise BridgeError("ویدیوی نهایی هنوز آماده نیست.", 409)
                    output_file = Path(job.get("output_file", ""))
                    filename = job.get("filename", "MAZESTA-video.webm")
                if not output_file.is_file():
                    raise BridgeError("فایل ویدیوی نهایی پیدا نشد.", 404)
                self._send_file(output_file, filename)
                return

            self._json(404, {"error": "مسیر درخواست پیدا نشد."})
        except BridgeError as error:
            self._json(error.status, {"error": str(error)})
        except (OSError, ValueError) as error:
            print("[MAZESTA Video Bridge] GET error:", type(error).__name__)
            self._json(500, {"error": "خطای داخلی پل ویدیوی محلی."})

    def do_POST(self):
        if not self._require_origin() or not self._require_token():
            return
        try:
            data = self._read_json()
            if self.path == "/api/upload":
                raise BridgeError(
                    "حالت تصویر به ویدیو فعلاً غیرفعال است؛ فقط ساخت ویدیو از متن فعال است.",
                    403,
                )
            if self.path == "/api/generate":
                plan_code = str(data.get("plan_code", "")).lower()
                max_seconds = PLAN_MAX_SECONDS.get(plan_code, 0)
                try:
                    duration = int(data.get("duration_seconds"))
                except (TypeError, ValueError):
                    raise BridgeError("مدت ویدیو معتبر نیست.")
                workflows = data.get("workflows")
                expected_count = duration // SEGMENT_SECONDS if duration > 0 else 0
                if not max_seconds or duration < SEGMENT_SECONDS or duration > max_seconds or duration % SEGMENT_SECONDS:
                    raise BridgeError("مدت انتخاب‌شده از سقف پلن شما بیشتر است یا در گام ۵ ثانیه‌ای نیست.", 403)
                if not isinstance(workflows, list) or len(workflows) != expected_count or not 1 <= len(workflows) <= 60:
                    raise BridgeError("تعداد بخش‌های ارسالی با مدت انتخاب‌شده مطابقت ندارد.")
                sizes = [_validate_workflow(workflow) for workflow in workflows]
                if any(size != sizes[0] for size in sizes):
                    raise BridgeError("اندازهٔ همهٔ بخش‌ها باید یکسان باشد.")
                if not _ffmpeg_path():
                    raise BridgeError("برای اتصال بخش‌ها FFmpeg لازم است. آن را نصب کن و به PATH ویندوز اضافه کن.", 503)
                job_id = uuid.uuid4().hex
                filename = "MAZESTA-" + plan_code.upper() + "-" + str(duration) + "s-" + job_id[:8] + ".webm"
                job = {
                    "job_id": job_id, "state": "queued", "duration_seconds": duration,
                    "total_segments": len(workflows), "completed_segments": 0,
                    "current_segment": 1, "filename": filename, "created_at": time.time(),
                }
                with JOBS_LOCK:
                    JOBS[job_id] = job
                threading.Thread(
                    target=_run_job, args=(job_id, workflows), daemon=True,
                    name="MAZESTA-Video-" + job_id[:8],
                ).start()
                self._json(202, {
                    "job_id": job_id, "state": "queued",
                    "duration_seconds": duration, "total_segments": len(workflows),
                })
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
    print("MAZESTA ASTRAL — Local Video Bridge 2.0")
    print("Listening only on http://127.0.0.1:%d" % PORT)
    print("ComfyUI target: " + COMFY_URL)
    print("Long jobs are rendered as sequential 5-second parts.")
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
