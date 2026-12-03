package com.somnacare.musicplayer;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.GZIPInputStream;

/**
 * 原生无 CORS HTTP 代理（专供自定义音源脚本 lx.request 与私有曲库使用）。
 */
public final class MusicHttpClient {
    private static final int MAX_REDIRECTS = 5;
    private static final int MAX_BODY_BYTES = 4 * 1024 * 1024; // 4 MB 文本上限防 OOM
    private static final String DEFAULT_UA =
            "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";

    public static final class HttpResult {
        public final int statusCode;
        public final String body;
        public final Map<String, String> headers;
        public final String finalUrl;

        public HttpResult(int statusCode, String body, Map<String, String> headers, String finalUrl) {
            this.statusCode = statusCode;
            this.body = body;
            this.headers = headers;
            this.finalUrl = finalUrl;
        }
    }

    private MusicHttpClient() {}

    public static HttpResult execute(
            String rawUrl,
            String rawMethod,
            Map<String, String> rawHeaders,
            String body,
            int timeoutMs
    ) throws IOException {
        String currentUrl = MusicPlayerLogic.normalizeHttpsUrl(rawUrl);
        if (currentUrl == null) {
            throw new IOException("仅允许访问合法 HTTPS 音乐源地址");
        }
        String method = (rawMethod == null || rawMethod.trim().isEmpty())
                ? "GET"
                : rawMethod.trim().toUpperCase(java.util.Locale.ROOT);
        if (!method.equals("GET") && !method.equals("POST") && !method.equals("PUT") && !method.equals("HEAD")) {
            method = "GET";
        }
        int safeTimeout = Math.max(3000, Math.min(20000, timeoutMs > 0 ? timeoutMs : 12000));
        Map<String, String> headers = MusicPlayerLogic.sanitizeHeaders(rawHeaders);

        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            HttpURLConnection conn = null;
            try {
                URL urlObj = new URL(currentUrl);
                conn = (HttpURLConnection) urlObj.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setRequestMethod(method);
                conn.setConnectTimeout(safeTimeout);
                conn.setReadTimeout(safeTimeout);
                conn.setRequestProperty("User-Agent", DEFAULT_UA);
                for (Map.Entry<String, String> entry : headers.entrySet()) {
                    conn.setRequestProperty(entry.getKey(), entry.getValue());
                }

                if (body != null && !body.isEmpty() && (method.equals("POST") || method.equals("PUT"))) {
                    byte[] payload = body.getBytes(StandardCharsets.UTF_8);
                    conn.setDoOutput(true);
                    conn.setFixedLengthStreamingMode(payload.length);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(payload);
                    }
                }

                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String location = conn.getHeaderField("Location");
                    if (location == null || location.isEmpty()) {
                        throw new IOException("重定向缺少 Location");
                    }
                    URL resolved = new URL(urlObj, location);
                    String nextSafe = MusicPlayerLogic.normalizeHttpsUrl(resolved.toString());
                    if (nextSafe == null) {
                        throw new IOException("重定向目标非安全 HTTPS 地址");
                    }
                    if (!MusicPlayerLogic.isSameOrigin(currentUrl, nextSafe)) {
                        headers = MusicPlayerLogic.stripSensitiveHeaders(headers);
                    }
                    currentUrl = nextSafe;
                    if (code == 303) {
                        method = "GET";
                        body = null;
                    }
                    continue;
                }

                InputStream stream = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
                if (stream != null && "gzip".equalsIgnoreCase(conn.getContentEncoding())) {
                    stream = new GZIPInputStream(stream);
                }
                String respBody = readLimited(stream);
                Map<String, String> respHeaders = new HashMap<>();
                Map<String, List<String>> rawRespHeaders = conn.getHeaderFields();
                if (rawRespHeaders != null) {
                    for (Map.Entry<String, List<String>> e : rawRespHeaders.entrySet()) {
                        if (e.getKey() != null && e.getValue() != null && !e.getValue().isEmpty()) {
                            respHeaders.put(e.getKey().toLowerCase(java.util.Locale.ROOT), e.getValue().get(0));
                        }
                    }
                }
                return new HttpResult(code, respBody, respHeaders, currentUrl);
            } finally {
                if (conn != null) conn.disconnect();
            }
        }
        throw new IOException("重定向次数过多");
    }

    private static String readLimited(InputStream is) throws IOException {
        if (is == null) return "";
        try (InputStream in = is; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int total = 0;
            int n;
            while ((n = in.read(buf)) != -1) {
                total += n;
                if (total > MAX_BODY_BYTES) {
                    throw new IOException("响应体超过 4MB 安全上限");
                }
                out.write(buf, 0, n);
            }
            return out.toString(StandardCharsets.UTF_8.name());
        }
    }
}
