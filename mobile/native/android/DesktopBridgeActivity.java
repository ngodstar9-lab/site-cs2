package com.mazesta.astral;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.SslErrorHandler;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import java.nio.charset.StandardCharsets;
import java.util.Locale;

public class DesktopBridgeActivity extends Activity {
    public static final String EXTRA_BASE_URL = "mazesta.bridge.baseUrl";
    public static final String EXTRA_PAIRING_CODE = "mazesta.bridge.pairingCode";
    public static final String EXTRA_DEVICE_NAME = "mazesta.bridge.deviceName";
    public static final String EXTRA_VIEW = "mazesta.bridge.view";
    public static final String EXTRA_STUDY_TAB = "mazesta.bridge.studyTab";
    private static final int FILE_CHOOSER_REQUEST = 48221;

    private String baseUrl;
    private String expectedHost;
    private String viewMode = "app";
    private String studyTab = "overview";
    private WebView webView;
    private ProgressBar progress;
    private ValueCallback<Uri[]> pendingFileCallback;

    public static boolean isAllowedBaseUrl(String value) {
        try {
            Uri uri = Uri.parse(value == null ? "" : value);
            String host = uri.getHost();
            return "https".equalsIgnoreCase(uri.getScheme())
                && host != null
                && host.toLowerCase(Locale.ROOT).endsWith(".ts.net")
                && uri.getUserInfo() == null
                && (uri.getPort() == -1 || uri.getPort() == 443)
                && (uri.getPath() == null || uri.getPath().isEmpty() || "/".equals(uri.getPath()))
                && (uri.getQuery() == null || uri.getQuery().isEmpty())
                && (uri.getFragment() == null || uri.getFragment().isEmpty());
        } catch (Exception ignored) {
            return false;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.rgb(8, 13, 30));
        getWindow().setNavigationBarColor(Color.rgb(8, 13, 30));

        baseUrl = getIntent().getStringExtra(EXTRA_BASE_URL);
        String pairingCode = getIntent().getStringExtra(EXTRA_PAIRING_CODE);
        String deviceName = getIntent().getStringExtra(EXTRA_DEVICE_NAME);
        viewMode = getIntent().getStringExtra(EXTRA_VIEW);
        studyTab = getIntent().getStringExtra(EXTRA_STUDY_TAB);
        if (viewMode == null) viewMode = "app";
        if (studyTab == null) studyTab = "overview";
        if (!isAllowedBaseUrl(baseUrl)) {
            Toast.makeText(this, "آدرس امن رایانه معتبر نیست.", Toast.LENGTH_LONG).show();
            finish();
            return;
        }
        expectedHost = Uri.parse(baseUrl).getHost().toLowerCase(Locale.ROOT);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.rgb(8, 13, 30));

        LinearLayout toolbar = new LinearLayout(this);
        toolbar.setOrientation(LinearLayout.HORIZONTAL);
        toolbar.setGravity(Gravity.CENTER_VERTICAL);
        toolbar.setPadding(dp(10), dp(6), dp(10), dp(6));
        toolbar.setBackgroundColor(Color.rgb(15, 25, 50));

        TextView title = new TextView(this);
        title.setText("MAZESTA ASTRAL  ·  PC");
        title.setTextColor(Color.WHITE);
        title.setTextSize(13);
        title.setGravity(Gravity.CENTER_VERTICAL);
        title.setPadding(dp(4), 0, dp(4), 0);
        toolbar.addView(title, new LinearLayout.LayoutParams(0, dp(42), 1f));

        Button back = new Button(this);
        back.setText("بازگشت");
        back.setTextSize(11);
        toolbar.addView(back, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(42)));
        back.setOnClickListener(v -> {
            if (webView != null && webView.canGoBack()) webView.goBack();
            else finish();
        });

        Button close = new Button(this);
        close.setText("بستن");
        close.setTextSize(11);
        toolbar.addView(close, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(42)));
        close.setOnClickListener(v -> finish());

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setVisibility(View.GONE);
        root.addView(toolbar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(54)));
        root.addView(progress, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.rgb(8, 13, 30));
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setGeolocationEnabled(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, false);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleNavigation(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleNavigation(Uri.parse(url));
            }

            private boolean handleNavigation(Uri uri) {
                String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
                String host = uri.getHost();
                if ("https".equals(scheme) && host != null
                    && expectedHost.equals(host.toLowerCase(Locale.ROOT))) return false;

                // External pages never receive the MAZESTA device session inside this WebView.
                if ("mailto".equals(scheme) || "tel".equals(scheme)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (ActivityNotFoundException ignored) { }
                } else if ("http".equals(scheme) || "https".equals(scheme)) {
                    Toast.makeText(DesktopBridgeActivity.this,
                        "برای امنیت، فقط صفحه‌های رایانهٔ جفت‌شده باز می‌شوند.", Toast.LENGTH_SHORT).show();
                }
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                progress.setVisibility(View.VISIBLE);
                progress.setProgress(0);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                progress.setVisibility(View.GONE);
                CookieManager.getInstance().flush();
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler,
                                           android.net.http.SslError error) {
                handler.cancel();
                Toast.makeText(DesktopBridgeActivity.this,
                    "گواهی امنیتی اتصال رایانه معتبر نیست.", Toast.LENGTH_LONG).show();
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int value) {
                progress.setProgress(value);
                progress.setVisibility(value >= 100 ? View.GONE : View.VISIBLE);
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (pendingFileCallback != null) pendingFileCallback.onReceiveValue(null);
                pendingFileCallback = callback;
                Intent intent;
                try {
                    intent = params.createIntent();
                } catch (Exception error) {
                    pendingFileCallback = null;
                    callback.onReceiveValue(null);
                    return false;
                }
                try {
                    startActivityForResult(intent, FILE_CHOOSER_REQUEST);
                    return true;
                } catch (ActivityNotFoundException error) {
                    pendingFileCallback = null;
                    callback.onReceiveValue(null);
                    Toast.makeText(DesktopBridgeActivity.this,
                        "انتخاب فایل در این دستگاه در دسترس نیست.", Toast.LENGTH_LONG).show();
                    return false;
                }
            }
        });

        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition,
                                        String mimeType, long contentLength) {
                Uri uri = Uri.parse(url);
                if (!"https".equalsIgnoreCase(uri.getScheme())
                    || !expectedHost.equalsIgnoreCase(uri.getHost())) {
                    Toast.makeText(DesktopBridgeActivity.this,
                        "دانلود خارج از رایانهٔ متصل مجاز نیست.", Toast.LENGTH_LONG).show();
                    return;
                }
                try {
                    DownloadManager manager = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
                    DownloadManager.Request request = new DownloadManager.Request(uri);
                    request.setTitle(URLUtil.guessFileName(url, contentDisposition, mimeType));
                    request.setMimeType(mimeType);
                    request.setNotificationVisibility(
                        DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                    request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS,
                        URLUtil.guessFileName(url, contentDisposition, mimeType));
                    String cookie = CookieManager.getInstance().getCookie(url);
                    if (cookie != null && !cookie.isEmpty()) request.addRequestHeader("Cookie", cookie);
                    if (userAgent != null && !userAgent.isEmpty()) request.addRequestHeader("User-Agent", userAgent);
                    manager.enqueue(request);
                    Toast.makeText(DesktopBridgeActivity.this,
                        "دانلود به پوشهٔ Downloads گوشی فرستاده شد.", Toast.LENGTH_SHORT).show();
                } catch (Exception error) {
                    Toast.makeText(DesktopBridgeActivity.this,
                        "شروع دانلود انجام نشد.", Toast.LENGTH_LONG).show();
                }
            }
        });

        root.addView(webView, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(root);

        if (pairingCode != null && !pairingCode.isEmpty()) {
            String safeName = escapeHtml(deviceName == null ? "MAZESTA Android" : deviceName);
            String html = "<!doctype html><html lang='fa' dir='rtl'><meta charset='utf-8'>"
                + "<meta name='viewport' content='width=device-width,initial-scale=1'>"
                + "<title>اتصال امن MAZESTA</title>"
                + "<body style='background:#080d1b;color:#eff4ff;font:16px Tahoma;padding:28px;line-height:2'>"
                + "<h3>در حال اتصال امن به رایانه…</h3>"
                + "<form id='pair' method='post' action='" + baseUrl
                + "/bridge/v1/pair-form'><input type='hidden' name='pairing_code' value='"
                + escapeHtml(pairingCode) + "'><input type='hidden' name='device_name' value='"
                + safeName + "'></form><script>document.getElementById('pair').submit();</script></body></html>";
            webView.loadDataWithBaseURL(baseUrl + "/", html, "text/html", "UTF-8", baseUrl + "/");
        } else {
            webView.loadUrl(getInitialPageUrl());
        }
    }

    private String getInitialPageUrl() {
        if ("agent-files".equals(viewMode)) return baseUrl + "/mobile-agent-files";
        if ("study".equals(viewMode)) {
            return baseUrl + "/?mazesta_mobile_study=1&study_tab=" + Uri.encode(studyTab);
        }
        return baseUrl + "/";
    }

    private static String escapeHtml(String value) {
        return value.replace("&", "&amp;").replace("\"", "&quot;")
            .replace("'", "&#39;").replace("<", "&lt;").replace(">", "&gt;");
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == FILE_CHOOSER_REQUEST && pendingFileCallback != null) {
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    int count = data.getClipData().getItemCount();
                    results = new Uri[count];
                    for (int i = 0; i < count; i++) results[i] = data.getClipData().getItemAt(i).getUri();
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            pendingFileCallback.onReceiveValue(results);
            pendingFileCallback = null;
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (pendingFileCallback != null) pendingFileCallback.onReceiveValue(null);
        if (webView != null) {
            webView.stopLoading();
            webView.loadUrl("about:blank");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
