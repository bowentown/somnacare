package com.somnacare.gemmallm;

import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * APK 应用内安全更新下载与安装（v1.49.2 进程内 HTTPS 流式下载版）。
 *
 * 为何弃用 Android 系统 DownloadManager 改用应用进程内 HttpURLConnection：
 *  1. 分应用 VPN 兼容：系统 DownloadManager 属于系统 UID，国内代理默认绕过它导致永久 0% 或网络中断；
 *     应用进程内直连自动走与 WebView 相同的 VPN/5G/Wi-Fi 通道；
 *  2. 消除仅 Wi-Fi 卡死与重名改名（-1.apk）：包体已瘦身至 ~10MB，写入自有 .part 文件并原子重命名；
 *  3. 双通道版本检查：原生优先拉取 Release 静态 latest.json（不受 GitHub API 60次/时 IP 限流），
 *     失败自动回退 GitHub REST API。
 *
 * 安全边界（任何一项不通过都拒绝调起安装器）：
 *  1. 起始地址与每一跳 302 重定向均强制通过 isTrustedUrl()（https + GitHub 域名白名单）；
 *  2. Release 提供 digest 时严格校验 SHA-256；
 *  3. 包名必须等于当前应用；
 *  4. 签名证书必须与当前安装包完全一致（拒绝多签/重签）；
 *  5. versionCode 必须严格大于当前安装包。
 */
final class AppUpdateManager {

    static final String PREFS = "somnacare_prefs";
    static final String KEY_DOWNLOAD_ID = "app_update_download_id";
    static final String KEY_SHA256 = "app_update_sha256";
    static final String KEY_VERIFIED_ID = "app_update_verified_id";
    static final String KEY_VERIFIED_NAME = "app_update_verified_name";
    static final String KEY_VERIFIED_CODE = "app_update_verified_code";
    static final String APK_NAME = "somnacare-update.apk";
    static final String APK_PART_NAME = "somnacare-update.apk.part";

    static final String LATEST_MANIFEST_URL =
            "https://github.com/bowentown/somnacare/releases/latest/download/latest.json";
    static final String RELEASES_API_URL =
            "https://api.github.com/repos/bowentown/somnacare/releases/latest";

    private static final int CONNECT_TIMEOUT_MS = 15_000;
    private static final int READ_TIMEOUT_MS = 30_000;
    private static final int MAX_REDIRECTS = 5;
    private static final int MAX_MANIFEST_BYTES = 512 * 1024;

    private static final ExecutorService DOWNLOAD_EXECUTOR = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "somnacare-update-dl");
        t.setDaemon(true);
        return t;
    });
    private static final ExecutorService FETCH_EXECUTOR = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "somnacare-update-fetch");
        t.setDaemon(true);
        return t;
    });

    private static final Object STATE_LOCK = new Object();
    private static long activeDownloadId = -1L;
    private static long lastKnownId = -1L;
    private static String lastPhase = "missing";
    private static long lastBytes = 0L;
    private static long lastTotal = 0L;
    private static boolean lastVerifying = false;
    private static String lastReason = "";
    private static String lastVersionName = "";
    private static long lastVersionCode = 0L;

    interface FetchCallback {
        void onComplete(JSObject result);
    }

    private AppUpdateManager() {
    }

    static JSObject versionInfo(Context context) {
        JSObject ret = new JSObject();
        try {
            PackageManager pm = context.getPackageManager();
            PackageInfo info = pm.getPackageInfo(context.getPackageName(), 0);
            ret.put("versionName", info.versionName == null ? "" : info.versionName);
            ret.put("versionCode", versionCodeOf(info));
            ret.put("packageName", context.getPackageName());
        } catch (Exception e) {
            ret.put("versionName", "");
            ret.put("versionCode", 0);
            ret.put("packageName", context.getPackageName());
        }
        return ret;
    }

    static boolean canInstall(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return context.getPackageManager().canRequestPackageInstalls();
        }
        return true;
    }

    static void openUnknownSourcesSettings(Context context) {
        Intent intent;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + context.getPackageName()));
        } else {
            intent = new Intent(Settings.ACTION_SECURITY_SETTINGS);
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            context.startActivity(intent);
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + context.getPackageName()));
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(fallback);
            } catch (Exception ignored) {
                // 极少数 ROM 无设置页：UI 侧提示手动前往
            }
        }
    }

    /** 纯函数：校验 APK 下载与 Release 跳转域名白名单（不依赖 Android Uri，便于 JVM 单测）。 */
    static boolean isTrustedUrl(String raw) {
        if (raw == null || raw.trim().isEmpty()) return false;
        try {
            URI uri = URI.create(raw.trim());
            if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
            if (uri.getRawUserInfo() != null && !uri.getRawUserInfo().isEmpty()) return false;
            int port = uri.getPort();
            if (port != -1 && port != 443) return false;
            String host = uri.getHost();
            if (host == null) return false;
            host = host.toLowerCase(Locale.ROOT);
            String path = uri.getPath();
            String rawPath = uri.getRawPath();
            if (path == null || rawPath == null) return false;
            String lowerRaw = rawPath.toLowerCase(Locale.ROOT);
            if (path.contains("..") || lowerRaw.contains("%2e")) return false;
            if (host.equals("github.com") || host.equals("raw.githubusercontent.com")) {
                return path.startsWith("/bowentown/somnacare/");
            }
            return host.equals("objects.githubusercontent.com")
                    || host.equals("release-assets.githubusercontent.com");
        } catch (Exception e) {
            return false;
        }
    }

    /** 纯函数：校验版本检查接口白名单（仅允许固定仓库 GitHub API 或可信 Release 文件源）。 */
    static boolean isTrustedReleaseApiUrl(String raw) {
        if (isTrustedUrl(raw)) return true;
        if (raw == null || raw.trim().isEmpty()) return false;
        try {
            URI uri = URI.create(raw.trim());
            if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
            if (uri.getRawUserInfo() != null && !uri.getRawUserInfo().isEmpty()) return false;
            int port = uri.getPort();
            if (port != -1 && port != 443) return false;
            String host = uri.getHost();
            String path = uri.getPath();
            return host != null
                    && "api.github.com".equals(host.toLowerCase(Locale.ROOT))
                    && "/repos/bowentown/somnacare/releases/latest".equals(path);
        } catch (Exception e) {
            return false;
        }
    }

    /** 纯函数：安全解析 302 Location（兼容相对与绝对 URL）。 */
    static String resolveRedirectUrl(String baseUrl, String location) {
        if (baseUrl == null || location == null || location.trim().isEmpty()) return null;
        try {
            URI base = URI.create(baseUrl.trim());
            return base.resolve(location.trim()).toString();
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * 原生双通道检查最新版本（在独立后台线程执行，零 WebView CORS 限制、完全复用应用 VPN）：
     *  1. 优先拉取 Release 静态资产 latest.json（不占 GitHub API 60次/时 IP 配额）；
     *  2. 若 404 或失败，回退 GitHub REST API。
     */
    static void fetchLatestReleaseAsync(FetchCallback callback) {
        FETCH_EXECUTOR.execute(() -> {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            String firstError = null;
            try {
                String manifestBody = fetchTextWithWhitelist(LATEST_MANIFEST_URL, false, "application/json");
                ret.put("ok", true);
                ret.put("body", manifestBody);
                ret.put("source", "latest_json");
                callback.onComplete(ret);
                return;
            } catch (Exception e) {
                firstError = describeNetworkError(e);
            }
            try {
                String apiBody = fetchTextWithWhitelist(RELEASES_API_URL, true, "application/vnd.github+json");
                ret.put("ok", true);
                ret.put("body", apiBody);
                ret.put("source", "github_api");
                callback.onComplete(ret);
            } catch (Exception e) {
                String apiErr = describeNetworkError(e);
                ret.put("reason", apiErr != null && !apiErr.isEmpty() ? apiErr : firstError);
                callback.onComplete(ret);
            }
        });
    }

    private static String fetchTextWithWhitelist(String url, boolean allowApiHost, String acceptHeader)
            throws IOException {
        HttpURLConnection conn = openTrustedConnection(url, allowApiHost, acceptHeader);
        try {
            int code = conn.getResponseCode();
            if (code == 404) {
                throw new IOException("还没有发布过 APK（HTTP 404）");
            }
            if (code == 403) {
                throw new IOException("GitHub 接口访问频率受限（HTTP 403），请稍后重试或切换节点");
            }
            if (code != HttpURLConnection.HTTP_OK) {
                throw new IOException("GitHub 返回 HTTP " + code);
            }
            try (InputStream in = conn.getInputStream();
                 ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192];
                int total = 0;
                int n;
                while ((n = in.read(buf)) > 0) {
                    total += n;
                    if (total > MAX_MANIFEST_BYTES) {
                        throw new IOException("版本信息体积超出安全上限");
                    }
                    out.write(buf, 0, n);
                }
                return new String(out.toByteArray(), StandardCharsets.UTF_8);
            }
        } finally {
            conn.disconnect();
        }
    }

    /** 打开受白名单约束的 HTTPS 连接：关闭自动跳转，逐跳校验 302 目标域名防重定向绕过。 */
    private static HttpURLConnection openTrustedConnection(
            String startUrl,
            boolean allowApiHost,
            String acceptHeader
    ) throws IOException {
        String current = startUrl;
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            boolean allowed = allowApiHost ? isTrustedReleaseApiUrl(current) : isTrustedUrl(current);
            if (!allowed) {
                throw new SecurityException("下载地址不是可信 GitHub 域名");
            }
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setUseCaches(false);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("User-Agent", "SomnaCare-Android");
            if (acceptHeader != null) {
                conn.setRequestProperty("Accept", acceptHeader);
            }
            if (allowApiHost && current.startsWith("https://api.github.com/")) {
                conn.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
            }
            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_MOVED_PERM
                    || code == HttpURLConnection.HTTP_MOVED_TEMP
                    || code == HttpURLConnection.HTTP_SEE_OTHER
                    || code == 307
                    || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                String next = resolveRedirectUrl(current, loc);
                if (next == null) {
                    throw new IOException("下载重定向地址无效");
                }
                current = next;
                continue;
            }
            return conn;
        }
        throw new IOException("下载地址重定向次数过多");
    }

    static JSObject enqueue(Context context, String url, String sha256, boolean allowMetered, long expectedBytes) {
        JSObject ret = new JSObject();
        ret.put("ok", false);
        if (!isTrustedUrl(url)) {
            ret.put("reason", "下载地址不是 GitHub 域名");
            return ret;
        }
        File dir = apkDir(context);
        if (!dir.exists() && !dir.mkdirs()) {
            ret.put("reason", "无法创建应用私有下载目录");
            return ret;
        }
        // 顺手清理早期版本可能残留在系统 DownloadManager 中的僵尸任务
        cleanupLegacyDownloadManager(context);

        long id;
        synchronized (STATE_LOCK) {
            long prevPref = prefs(context).getLong(KEY_DOWNLOAD_ID, 0L);
            long base = Math.max(System.currentTimeMillis(), Math.max(lastKnownId, prevPref) + 1L);
            id = base;
            activeDownloadId = id;
            lastKnownId = id;
            lastPhase = "running";
            lastBytes = 0L;
            lastTotal = Math.max(0L, expectedBytes);
            lastVerifying = false;
            lastReason = "";
            lastVersionName = "";
            lastVersionCode = 0L;
            prefs(context).edit()
                    .putLong(KEY_DOWNLOAD_ID, id)
                    .putString(KEY_SHA256, sha256 == null ? "" : sha256.trim().toLowerCase(Locale.ROOT))
                    .remove(KEY_VERIFIED_ID)
                    .remove(KEY_VERIFIED_NAME)
                    .remove(KEY_VERIFIED_CODE)
                    .commit();
        }

        final Context appCtx = context.getApplicationContext();
        final String cleanSha = sha256 == null ? "" : sha256.trim().toLowerCase(Locale.ROOT);
        final long expectedTotal = Math.max(0L, expectedBytes);
        DOWNLOAD_EXECUTOR.execute(() -> runDownloadAndVerify(appCtx, id, url, cleanSha, expectedTotal));

        ret.put("ok", true);
        ret.put("downloadId", id);
        return ret;
    }

    static JSObject cancel(Context context) {
        JSObject ret = new JSObject();
        synchronized (STATE_LOCK) {
            activeDownloadId = -1L;
            lastPhase = "missing";
            lastBytes = 0L;
            lastTotal = 0L;
            lastVerifying = false;
            lastReason = "";
        }
        deleteQuietly(partFile(context));
        deleteQuietly(apkFile(context));
        clearDownloadPrefs(context);
        ret.put("cancelled", true);
        return ret;
    }

    private static void runDownloadAndVerify(
            Context appCtx,
            long id,
            String url,
            String expectedSha,
            long expectedTotal
    ) {
        File part = partFile(appCtx);
        File target = apkFile(appCtx);
        HttpURLConnection conn = null;
        try {
            if (!isActiveTask(id)) return;
            deleteQuietly(part);
            deleteQuietly(target);

            conn = openTrustedConnection(url, false, "application/octet-stream");
            if (!isActiveTask(id)) return;

            int code = conn.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) {
                failTask(appCtx, id, "下载失败（GitHub 返回 HTTP " + code + "）");
                return;
            }
            long contentLength = conn.getContentLengthLong();
            long total = contentLength > 0 ? contentLength : expectedTotal;
            synchronized (STATE_LOCK) {
                if (activeDownloadId != id) return;
                lastTotal = Math.max(0L, total);
            }

            long downloaded = 0L;
            try (InputStream in = conn.getInputStream();
                 FileOutputStream out = new FileOutputStream(part)) {
                byte[] buf = new byte[16 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) {
                    if (!isActiveTask(id)) {
                        deleteQuietly(part);
                        return;
                    }
                    out.write(buf, 0, n);
                    downloaded += n;
                    synchronized (STATE_LOCK) {
                        if (activeDownloadId != id) return;
                        lastBytes = downloaded;
                        if (downloaded > lastTotal) lastTotal = downloaded;
                    }
                }
                out.flush();
                try {
                    out.getFD().sync();
                } catch (Exception ignored) {
                }
            }

            if (!isActiveTask(id)) {
                deleteQuietly(part);
                return;
            }
            if (downloaded <= 0L || (contentLength > 0L && downloaded != contentLength)) {
                deleteQuietly(part);
                failTask(appCtx, id, "下载不完整，请检查网络后重试");
                return;
            }
            if (!part.renameTo(target)) {
                deleteQuietly(part);
                failTask(appCtx, id, "保存安装包失败，请检查可用存储空间");
                return;
            }

            synchronized (STATE_LOCK) {
                if (activeDownloadId != id) {
                    deleteQuietly(target);
                    return;
                }
                lastBytes = downloaded;
                lastTotal = downloaded;
                lastVerifying = true;
            }

            Verified verified = verify(appCtx, target, expectedSha);
            String outcome = classifyVerifyOutcome(verified.ok, verified.stale);
            synchronized (STATE_LOCK) {
                if (activeDownloadId != id) {
                    return;
                }
                lastVerifying = false;
                if ("stale".equals(outcome)) {
                    cleanupStale(appCtx, id);
                    lastPhase = "stale";
                    lastReason = "该安装包已安装过，已清理；请重新下载新版";
                    activeDownloadId = -1L;
                    return;
                }
                if (!"ready".equals(outcome)) {
                    deleteQuietly(target);
                    clearDownloadPrefs(appCtx);
                    lastPhase = "failed";
                    lastReason = verified.reason;
                    activeDownloadId = -1L;
                    return;
                }
                prefs(appCtx).edit()
                        .putLong(KEY_VERIFIED_ID, id)
                        .putString(KEY_VERIFIED_NAME, verified.versionName)
                        .putLong(KEY_VERIFIED_CODE, verified.versionCode)
                        .commit();
                lastPhase = "ready";
                lastVersionName = verified.versionName;
                lastVersionCode = verified.versionCode;
                lastReason = "";
                activeDownloadId = -1L;
            }
        } catch (Exception e) {
            deleteQuietly(part);
            if (isActiveTask(id)) {
                failTask(appCtx, id, describeNetworkError(e));
            }
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static boolean isActiveTask(long id) {
        synchronized (STATE_LOCK) {
            return activeDownloadId == id;
        }
    }

    private static void failTask(Context appCtx, long id, String reason) {
        synchronized (STATE_LOCK) {
            if (activeDownloadId != id) return;
            lastPhase = "failed";
            lastVerifying = false;
            lastReason = reason != null && !reason.isEmpty() ? reason : "下载失败，请检查网络后重试";
            activeDownloadId = -1L;
        }
        deleteQuietly(partFile(appCtx));
        clearDownloadPrefs(appCtx);
    }

    private static String describeNetworkError(Exception e) {
        if (e instanceof SecurityException) {
            return e.getMessage() != null ? e.getMessage() : "下载地址未通过安全校验";
        }
        if (e instanceof SocketTimeoutException) {
            return "连接或下载超时，请检查网络/代理节点后重试";
        }
        if (e instanceof UnknownHostException) {
            return "无法解析 GitHub 域名，请检查网络或代理设置";
        }
        String msg = e.getMessage();
        if (msg != null && !msg.trim().isEmpty()) {
            return msg.trim();
        }
        return "网络连接中断，请稍后重试";
    }

    static JSObject status(Context context, long id) {
        JSObject ret = new JSObject();
        ret.put("downloadId", id);
        ret.put("status", "missing");
        ret.put("bytesDownloaded", 0L);
        ret.put("totalBytes", 0L);
        if (id <= 0) return ret;

        synchronized (STATE_LOCK) {
            if (lastKnownId == id) {
                ret.put("status", lastPhase);
                ret.put("bytesDownloaded", Math.max(0L, lastBytes));
                ret.put("totalBytes", Math.max(0L, lastTotal));
                if (lastVerifying) ret.put("verifying", true);
                if (lastReason != null && !lastReason.isEmpty()) ret.put("reason", lastReason);
                if ("ready".equals(lastPhase)) {
                    // 再次判定是否已经装过（用户安装后回到 App 内存仍驻留的场景）
                    long currentCode = versionCodeOf(currentInfoSafe(context));
                    if (lastVersionCode > 0 && lastVersionCode <= currentCode) {
                        cleanupStale(context, id);
                        lastPhase = "stale";
                        ret.put("status", "stale");
                        ret.put("reason", "该安装包已安装过，已清理；请重新下载新版");
                        return ret;
                    }
                    ret.put("versionName", lastVersionName);
                    ret.put("versionCode", lastVersionCode);
                }
                return ret;
            }
        }

        // 进程重建后的磁盘恢复分支：仅当本地 APK 文件存在且与偏好 ID 匹配时才恢复为 ready/stale
        SharedPreferences sp = prefs(context);
        if (sp.getLong(KEY_DOWNLOAD_ID, -1L) != id) {
            return ret;
        }
        File apk = apkFile(context);
        if (!apk.isFile() || apk.length() <= 0) {
            clearDownloadPrefs(context);
            return ret;
        }
        long size = apk.length();
        ret.put("bytesDownloaded", size);
        ret.put("totalBytes", size);

        long currentCode = versionCodeOf(currentInfoSafe(context));
        if (sp.getLong(KEY_VERIFIED_ID, -1L) == id) {
            long cachedCode = sp.getLong(KEY_VERIFIED_CODE, 0L);
            if (cachedCode > 0 && cachedCode <= currentCode) {
                cleanupStale(context, id);
                ret.put("status", "stale");
                ret.put("reason", "该安装包已安装过，已清理；请重新下载新版");
                return ret;
            }
            ret.put("status", "ready");
            ret.put("versionName", sp.getString(KEY_VERIFIED_NAME, ""));
            ret.put("versionCode", cachedCode);
            return ret;
        }

        // 极少数中断在校验前的文件：重新走后台校验
        final Context appCtx = context.getApplicationContext();
        final String expectedSha = sp.getString(KEY_SHA256, "");
        synchronized (STATE_LOCK) {
            activeDownloadId = id;
            lastKnownId = id;
            lastPhase = "running";
            lastBytes = size;
            lastTotal = size;
            lastVerifying = true;
            lastReason = "";
        }
        DOWNLOAD_EXECUTOR.execute(() -> {
            Verified verified = verify(appCtx, apk, expectedSha);
            String outcome = classifyVerifyOutcome(verified.ok, verified.stale);
            synchronized (STATE_LOCK) {
                if (activeDownloadId != id) return;
                lastVerifying = false;
                if ("stale".equals(outcome)) {
                    cleanupStale(appCtx, id);
                    lastPhase = "stale";
                    lastReason = "该安装包已安装过，已清理；请重新下载新版";
                } else if (!"ready".equals(outcome)) {
                    deleteQuietly(apk);
                    clearDownloadPrefs(appCtx);
                    lastPhase = "failed";
                    lastReason = verified.reason;
                } else {
                    prefs(appCtx).edit()
                            .putLong(KEY_VERIFIED_ID, id)
                            .putString(KEY_VERIFIED_NAME, verified.versionName)
                            .putLong(KEY_VERIFIED_CODE, verified.versionCode)
                            .commit();
                    lastPhase = "ready";
                    lastVersionName = verified.versionName;
                    lastVersionCode = verified.versionCode;
                }
                activeDownloadId = -1L;
            }
        });
        ret.put("status", "running");
        ret.put("verifying", true);
        return ret;
    }

    /** 纯算法：根据校验结果归类最终状态（ready / stale / failed），确保 stale 不会被 failed 吞掉。 */
    static String classifyVerifyOutcome(boolean ok, boolean stale) {
        if (stale) return "stale";
        return ok ? "ready" : "failed";
    }

    /** 已装过的旧下载：删 APK + 清偏好，一次清干净 */
    private static void cleanupStale(Context context, long id) {
        deleteQuietly(partFile(context));
        deleteQuietly(apkFile(context));
        cleanupLegacyDownloadManager(context);
        clearDownloadPrefs(context);
    }

    private static void cleanupLegacyDownloadManager(Context context) {
        try {
            long oldId = prefs(context).getLong(KEY_DOWNLOAD_ID, -1L);
            // 旧版 DownloadManager 的自增 ID 远小于当前毫秒时间戳（< 1_000_000_000）
            if (oldId > 0 && oldId < 1_000_000_000L) {
                DownloadManager dm = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm != null) dm.remove(oldId);
            }
        } catch (Exception ignored) {
        }
    }

    private static void clearDownloadPrefs(Context context) {
        prefs(context).edit()
                .remove(KEY_DOWNLOAD_ID)
                .remove(KEY_SHA256)
                .remove(KEY_VERIFIED_ID)
                .remove(KEY_VERIFIED_NAME)
                .remove(KEY_VERIFIED_CODE)
                .apply();
    }

    private static PackageInfo currentInfoSafe(Context context) {
        try {
            return currentInfo(context.getPackageManager(), context.getPackageName());
        } catch (Exception e) {
            return new PackageInfo();
        }
    }

    static JSObject pending(Context context) {
        JSObject ret = new JSObject();
        long id = prefs(context).getLong(KEY_DOWNLOAD_ID, -1L);
        if (id <= 0) {
            ret.put("found", false);
            return ret;
        }
        JSObject st = status(context, id);
        if ("missing".equals(st.optString("status", "missing"))) {
            ret.put("found", false);
            return ret;
        }
        st.put("found", true);
        return st;
    }

    static JSObject install(Context context, long id) {
        JSObject ret = new JSObject();
        ret.put("installing", false);
        ret.put("needPermission", false);
        if (!canInstall(context)) {
            openUnknownSourcesSettings(context);
            ret.put("needPermission", true);
            ret.put("reason", "需要允许安装未知应用");
            return ret;
        }
        File apk = apkFile(context);
        if (!apk.isFile() || apk.length() <= 0) {
            clearDownloadPrefs(context);
            synchronized (STATE_LOCK) {
                if (lastKnownId == id) {
                    lastPhase = "missing";
                    lastReason = "";
                }
            }
            ret.put("reason", "安装包已不存在，请重新下载");
            return ret;
        }
        SharedPreferences sp = prefs(context);
        // 安全纵深（消除 TOCTOU）：APK 仅约 10MB，拉起安装前始终重算 SHA-256 + 包名/版本号/签名校验
        String expectedSha = sp.getString(KEY_SHA256, "");
        Verified verified = verify(context, apk, expectedSha);
        if (!verified.ok) {
            deleteQuietly(apk);
            clearDownloadPrefs(context);
            if (verified.reason != null && verified.reason.contains("不高于当前")) {
                verified.reason = "这个安装包已经安装过了。返回后点「重新检查」下载新版";
            }
            synchronized (STATE_LOCK) {
                if (lastKnownId == id) {
                    lastPhase = verified.stale ? "stale" : "failed";
                    lastReason = verified.reason != null ? verified.reason : "";
                }
            }
            ret.put("reason", verified.reason);
            return ret;
        }
        try {
            Uri uri = FileProvider.getUriForFile(
                    context, context.getPackageName() + ".fileprovider", apk);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            ret.put("installing", true);
        } catch (Exception e) {
            ret.put("reason", "无法打开系统安装器: " + e.getMessage());
        }
        return ret;
    }

    static JSObject batteryStatus(Context context) {
        JSObject ret = new JSObject();
        ret.put("ignoring", isIgnoringBatteryOptimizations(context));
        return ret;
    }

    static JSObject requestBatteryExemption(Context context) {
        JSObject ret = new JSObject();
        boolean ignoring = isIgnoringBatteryOptimizations(context);
        ret.put("ignoring", ignoring);
        ret.put("requested", false);
        if (ignoring) return ret;
        try {
            Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:" + context.getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            ret.put("requested", true);
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(fallback);
                ret.put("requested", true);
            } catch (Exception ignored) {
                // UI 侧提示手动前往应用信息 → 电池
            }
        }
        return ret;
    }

    private static boolean isIgnoringBatteryOptimizations(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
        return pm != null && pm.isIgnoringBatteryOptimizations(context.getPackageName());
    }

    static void openReleasePage(Context context, String url) {
        if (!isTrustedUrl(url)) throw new IllegalArgumentException("不支持的链接");
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(intent);
    }

    // ── 校验 ────────────────────────────────────────────────────

    private static final class Verified {
        boolean ok;
        boolean stale;
        String reason = "";
        String versionName = "";
        long versionCode;
    }

    private static Verified verify(Context context, File apk, String expectedSha256) {
        Verified result = new Verified();
        if (!apk.isFile() || apk.length() <= 0) {
            result.reason = "安装包不存在";
            return result;
        }
        if (expectedSha256 != null && !expectedSha256.trim().isEmpty()) {
            String actual = sha256(apk);
            if (!actual.equalsIgnoreCase(expectedSha256.trim())) {
                result.reason = "安装包 SHA-256 与 Release 不一致，已阻止安装";
                return result;
            }
        }
        try {
            PackageManager pm = context.getPackageManager();
            PackageInfo archive = archiveInfo(pm, apk);
            if (archive == null) {
                result.reason = "无法解析安装包";
                return result;
            }
            if (!context.getPackageName().equals(archive.packageName)) {
                result.reason = "安装包包名与当前应用不一致";
                return result;
            }
            PackageInfo current = currentInfo(pm, context.getPackageName());
            long archiveCode = versionCodeOf(archive);
            long currentCode = versionCodeOf(current);
            if (archiveCode <= currentCode) {
                result.stale = true;
                result.reason = "安装包构建号（" + archiveCode + "）不高于当前（" + currentCode
                        + "），系统会拒绝覆盖；请先导出备份，再卸载旧版安装";
                return result;
            }
            byte[] archiveSigner = firstSigner(archive);
            byte[] currentSigner = firstSigner(current);
            if (archiveSigner == null || currentSigner == null) {
                result.reason = "无法读取签名证书";
                return result;
            }
            if (!MessageDigest.isEqual(archiveSigner, currentSigner)) {
                result.reason = "安装包签名与当前应用不一致（可能来自不同的构建签名），请先导出备份再卸载重装";
                return result;
            }
            result.ok = true;
            result.versionName = archive.versionName == null ? "" : archive.versionName;
            result.versionCode = archiveCode;
            return result;
        } catch (Exception e) {
            result.reason = "校验安装包失败: " + e.getMessage();
            return result;
        }
    }

    @SuppressWarnings("deprecation")
    private static PackageInfo archiveInfo(PackageManager pm, File apk) {
        String path = apk.getAbsolutePath();
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? PackageManager.GET_SIGNING_CERTIFICATES
                : PackageManager.GET_SIGNATURES;
        if (Build.VERSION.SDK_INT >= 33) {
            return pm.getPackageArchiveInfo(path, PackageManager.PackageInfoFlags.of(flags));
        }
        return pm.getPackageArchiveInfo(path, flags);
    }

    @SuppressWarnings("deprecation")
    private static PackageInfo currentInfo(PackageManager pm, String packageName) throws Exception {
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? PackageManager.GET_SIGNING_CERTIFICATES
                : PackageManager.GET_SIGNATURES;
        if (Build.VERSION.SDK_INT >= 33) {
            return pm.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(flags));
        }
        return pm.getPackageInfo(packageName, flags);
    }

    @SuppressWarnings("deprecation")
    private static byte[] firstSigner(PackageInfo info) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && info.signingInfo != null) {
            // 拒绝多签证书包（防止附加未授权第二签名绕过首签比对）
            if (info.signingInfo.hasMultipleSigners()) return null;
            Signature[] signatures = info.signingInfo.getApkContentsSigners();
            if (signatures != null && signatures.length == 1) return signatures[0].toByteArray();
            return null;
        }
        if (info.signatures != null && info.signatures.length == 1) {
            return info.signatures[0].toByteArray();
        }
        return null;
    }

    @SuppressWarnings("deprecation")
    private static long versionCodeOf(PackageInfo info) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) return info.getLongVersionCode();
        return info.versionCode;
    }

    private static String sha256(File file) {
        try (InputStream in = new FileInputStream(file)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = in.read(buffer)) > 0) {
                digest.update(buffer, 0, read);
            }
            return toHex(digest.digest());
        } catch (Exception e) {
            return "";
        }
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.ROOT, "%02x", b));
        }
        return sb.toString();
    }

    private static File apkDir(Context context) {
        File dir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (dir == null) dir = new File(context.getFilesDir(), "updates");
        return dir;
    }

    private static File apkFile(Context context) {
        return new File(apkDir(context), APK_NAME);
    }

    private static File partFile(Context context) {
        return new File(apkDir(context), APK_PART_NAME);
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static void deleteQuietly(File file) {
        try {
            if (file.exists()) file.delete();
        } catch (Exception ignored) {
        }
    }
}
