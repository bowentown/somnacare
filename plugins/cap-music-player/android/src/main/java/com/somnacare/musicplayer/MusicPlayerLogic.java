package com.somnacare.musicplayer;

import java.net.URI;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 纯逻辑与安全校验工具（不依赖 Android 运行时，供 JVM JUnit 直接覆盖）。
 */
public final class MusicPlayerLogic {
    private static final Set<String> ALLOWED_EXTS = Collections.unmodifiableSet(
            new HashSet<>(Arrays.asList("mp3", "m4a", "flac", "ogg", "aac", "wav"))
    );
    private static final Set<String> BLOCKED_HOSTS = Collections.unmodifiableSet(
            new HashSet<>(Arrays.asList("localhost", "127.0.0.1", "0.0.0.0", "::1", "[::1]", "169.254.169.254"))
    );
    private static final Set<String> SENSITIVE_HEADERS = Collections.unmodifiableSet(
            new HashSet<>(Arrays.asList(
                    "authorization",
                    "proxy-authorization",
                    "cookie",
                    "set-cookie",
                    "x-api-key",
                    "x-auth-token"
            ))
    );

    public static final long SLEEP_FADE_WINDOW_MS = 8_000L;

    private MusicPlayerLogic() {}

    /**
     * 校验并规范化远程 URL：
     * - 仅允许 http/https，且为遵守应用 usesCleartextTraffic="false" 安全基线自动升级 http -> https；
     * - 拒绝本机回环与元数据地址（防 SSRF）。
     */
    public static String normalizeHttpsUrl(String raw) {
        if (raw == null) return null;
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) return null;
        if (trimmed.regionMatches(true, 0, "http://", 0, 7)) {
            trimmed = "https://" + trimmed.substring(7);
        }
        if (!trimmed.regionMatches(true, 0, "https://", 0, 8)) {
            return null;
        }
        try {
            URI uri = URI.create(trimmed);
            String host = uri.getHost();
            if (host == null || host.trim().isEmpty()) return null;
            String lower = host.toLowerCase(Locale.ROOT);
            if (BLOCKED_HOSTS.contains(lower) || lower.startsWith("127.") || lower.startsWith("169.254.")) {
                return null;
            }
            return uri.toASCIIString();
        } catch (Exception e) {
            return null;
        }
    }

    /** 清理请求头：剔除换行符（防 CRLF 注入）并限制数量 */
    public static Map<String, String> sanitizeHeaders(Map<String, String> raw) {
        if (raw == null || raw.isEmpty()) return Collections.emptyMap();
        Map<String, String> out = new HashMap<>();
        int count = 0;
        for (Map.Entry<String, String> entry : raw.entrySet()) {
            if (count >= 16) break;
            String k = entry.getKey();
            String v = entry.getValue();
            if (k == null || v == null) continue;
            String ck = k.replaceAll("[\\r\\n:]", "").trim();
            String cv = v.replaceAll("[\\r\\n]", "").trim();
            if (ck.isEmpty() || cv.isEmpty()) continue;
            out.put(ck, cv);
            count++;
        }
        return out;
    }

    /** 判断两个 URL 是否同源（协议 + 主机名 + 有效端口一致） */
    public static boolean isSameOrigin(String urlA, String urlB) {
        if (urlA == null || urlB == null) return false;
        try {
            URI a = URI.create(urlA.trim());
            URI b = URI.create(urlB.trim());
            String sa = a.getScheme() != null ? a.getScheme().toLowerCase(Locale.ROOT) : "";
            String sb = b.getScheme() != null ? b.getScheme().toLowerCase(Locale.ROOT) : "";
            String ha = a.getHost() != null ? a.getHost().toLowerCase(Locale.ROOT) : "";
            String hb = b.getHost() != null ? b.getHost().toLowerCase(Locale.ROOT) : "";
            if (sa.isEmpty() || ha.isEmpty() || !sa.equals(sb) || !ha.equals(hb)) return false;
            return effectivePort(a) == effectivePort(b);
        } catch (Exception e) {
            return false;
        }
    }

    private static int effectivePort(URI uri) {
        int port = uri.getPort();
        if (port > 0) return port;
        String scheme = uri.getScheme();
        if ("https".equalsIgnoreCase(scheme)) return 443;
        if ("http".equalsIgnoreCase(scheme)) return 80;
        return -1;
    }

    /** 跨源重定向时剥离认证与 Cookie 敏感头，防止向第三方 CDN 泄露原源凭据 */
    public static Map<String, String> stripSensitiveHeaders(Map<String, String> headers) {
        if (headers == null || headers.isEmpty()) return Collections.emptyMap();
        Map<String, String> out = new HashMap<>();
        for (Map.Entry<String, String> entry : headers.entrySet()) {
            String k = entry.getKey();
            if (k == null) continue;
            if (SENSITIVE_HEADERS.contains(k.trim().toLowerCase(Locale.ROOT))) continue;
            out.put(k, entry.getValue());
        }
        return out;
    }

    /** 清洗缓存文件名主键，严格限定 [a-zA-Z0-9_-]，彻底杜绝路径穿越 */
    public static String sanitizeCacheKey(String trackId) {
        if (trackId == null) return "track_unknown";
        String cleaned = trackId.replaceAll("[^a-zA-Z0-9_-]", "_");
        if (cleaned.isEmpty()) return "track_unknown";
        return cleaned.length() > 80 ? cleaned.substring(0, 80) : cleaned;
    }

    /** 校验音频扩展名白名单 */
    public static String sanitizeExt(String ext) {
        if (ext == null) return "mp3";
        String lower = ext.trim().toLowerCase(Locale.ROOT).replace(".", "");
        return ALLOWED_EXTS.contains(lower) ? lower : "mp3";
    }

    /** 计算助眠定时最后 8 秒平滑淡出音量因子（0.0 ~ 1.0） */
    public static float computeFadeFactor(long remainingMs) {
        if (remainingMs <= 0L) return 0f;
        if (remainingMs >= SLEEP_FADE_WINDOW_MS) return 1f;
        float ratio = (float) remainingMs / (float) SLEEP_FADE_WINDOW_MS;
        return Math.max(0f, Math.min(1f, ratio * ratio));
    }
}
