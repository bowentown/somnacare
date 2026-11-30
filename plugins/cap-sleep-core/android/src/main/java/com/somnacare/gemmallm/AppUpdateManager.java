package com.somnacare.gemmallm;

import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * APK 更新下载与安装（第 61 轮）。
 *
 * 安全边界（任何一项不通过都不调起安装器）：
 *  1. 下载地址必须是 GitHub 域名（https）；
 *  2. Release 提供 digest 时校验 SHA-256；
 *  3. 包名必须等于当前应用；
 *  4. 签名证书必须与当前安装包完全一致（防替换/重签）；
 *  5. versionCode 必须大于当前安装包（系统覆盖安装的硬要求）。
 *
 * 只使用 DownloadManager + FileProvider，不申请存储权限；安装仍由系统
 * 安装器完成，用户必须在系统弹窗里二次确认。
 */
final class AppUpdateManager {

    static final String PREFS = "somnacare_prefs";
    static final String KEY_DOWNLOAD_ID = "app_update_download_id";
    static final String KEY_SHA256 = "app_update_sha256";
    static final String KEY_VERIFIED_ID = "app_update_verified_id";
    static final String KEY_VERIFIED_NAME = "app_update_verified_name";
    static final String KEY_VERIFIED_CODE = "app_update_verified_code";
    static final String APK_NAME = "somnacare-update.apk";

    // 大文件 SHA-256 与 APK 签名校验独立到后台单线程执行，避免阻塞 Capacitor 插件队列
    private static final ExecutorService VERIFY_EXECUTOR = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "somnacare-update-verify");
        t.setDaemon(true);
        return t;
    });
    private static final Object VERIFY_LOCK = new Object();
    private static long verifyGeneration = 0L;
    private static long verifyingId = -1L;
    private static long failedVerifyId = -1L;
    private static String failedVerifyReason = "";
    private static long staleVerifyId = -1L;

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

    static boolean isTrustedUrl(String raw) {
        try {
            Uri uri = Uri.parse(raw);
            if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
            if (uri.getUserInfo() != null && !uri.getUserInfo().isEmpty()) return false;
            int port = uri.getPort();
            if (port != -1 && port != 443) return false;
            String host = uri.getHost();
            if (host == null) return false;
            host = host.toLowerCase(Locale.ROOT);
            String path = uri.getPath();
            if (path == null || path.contains("..")) return false;
            if (host.equals("github.com") || host.equals("raw.githubusercontent.com")) {
                return path.startsWith("/bowentown/somnacare/");
            }
            return host.equals("objects.githubusercontent.com")
                    || host.equals("release-assets.githubusercontent.com");
        } catch (Exception e) {
            return false;
        }
    }

    static JSObject enqueue(Context context, String url, String sha256, boolean allowMetered) {
        JSObject ret = new JSObject();
        ret.put("ok", false);
        if (!isTrustedUrl(url)) {
            ret.put("reason", "下载地址不是 GitHub 域名");
            return ret;
        }
        File dir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (dir == null) {
            ret.put("reason", "外部存储不可用，无法下载安装包");
            return ret;
        }
        // 先递增校验代次并清除旧状态，确保任何在途后台校验立即作废，绝不会误删新包或清空新偏好
        synchronized (VERIFY_LOCK) {
            verifyGeneration += 1L;
            verifyingId = -1L;
            failedVerifyId = -1L;
            failedVerifyReason = "";
            staleVerifyId = -1L;
        }
        DownloadManager dm = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
        if (dm == null) {
            ret.put("reason", "系统下载服务不可用");
            return ret;
        }
        // 先取消旧 DownloadManager 任务再删文件，防止旧任务在删除与重排之间继续写入造成文件竞争
        long oldId = prefs(context).getLong(KEY_DOWNLOAD_ID, -1L);
        if (oldId > 0) {
            try { dm.remove(new long[]{oldId}); } catch (Exception ignored) { }
        }
        File apk = new File(dir, APK_NAME);
        if (apk.exists() && !apk.delete()) {
            ret.put("reason", "旧安装包无法删除，请重启应用后重试");
            return ret;
        }
        try {
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
            request.setTitle("极光睡眠更新");
            request.setDescription("正在下载新版本安装包");
            request.setMimeType("application/vnd.android.package-archive");
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, APK_NAME);
            // 默认仅 Wi-Fi 下载（第 81 轮审计 P1）：60-100MB 的 APK 在流量下
            // 静默开跑对有限流量用户不友好——移动网络需用户显式选择
            request.setAllowedOverMetered(allowMetered);
            request.setAllowedOverRoaming(false);
            long id = dm.enqueue(request);
            synchronized (VERIFY_LOCK) {
                verifyGeneration += 1L;
                verifyingId = -1L;
                failedVerifyId = -1L;
                failedVerifyReason = "";
                staleVerifyId = -1L;
                prefs(context).edit()
                        .putLong(KEY_DOWNLOAD_ID, id)
                        .putString(KEY_SHA256, sha256 == null ? "" : sha256.trim().toLowerCase(Locale.ROOT))
                        .remove(KEY_VERIFIED_ID)
                        .remove(KEY_VERIFIED_NAME)
                        .remove(KEY_VERIFIED_CODE)
                        .commit();
            }
            ret.put("ok", true);
            ret.put("downloadId", id);
        } catch (Exception e) {
            ret.put("reason", "无法开始下载: " + e.getMessage());
        }
        return ret;
    }

    static JSObject status(Context context, long id) {
        JSObject ret = new JSObject();
        ret.put("downloadId", id);
        ret.put("status", "missing");
        ret.put("bytesDownloaded", 0L);
        ret.put("totalBytes", 0L);
        if (id <= 0) return ret;

        DownloadManager dm = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
        if (dm == null) return ret;
        Cursor cursor = null;
        try {
            cursor = dm.query(new DownloadManager.Query().setFilterById(id));
            if (cursor == null || !cursor.moveToFirst()) {
                synchronized (VERIFY_LOCK) {
                    if (staleVerifyId == id) {
                        ret.put("status", "stale");
                        ret.put("reason", "该安装包已安装过，已清理；请重新下载新版");
                        return ret;
                    }
                    if (failedVerifyId == id) {
                        ret.put("status", "failed");
                        ret.put("reason", failedVerifyReason);
                        return ret;
                    }
                }
                return ret;
            }

            int status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
            long soFar = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
            long total = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
            ret.put("bytesDownloaded", Math.max(0L, soFar));
            ret.put("totalBytes", Math.max(0L, total));

            switch (status) {
                case DownloadManager.STATUS_PENDING:
                    ret.put("status", "pending");
                    return ret;
                case DownloadManager.STATUS_RUNNING:
                    ret.put("status", "running");
                    return ret;
                case DownloadManager.STATUS_PAUSED:
                    ret.put("status", "paused");
                    // 机器可读的暂停原因（DownloadManager 隐藏常量值稳定）：
                    // 3=QUEUED_FOR_WIFI（仅 Wi-Fi 策略在等网络）2=WAITING_FOR_NETWORK
                    int pauseReason = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON));
                    if (pauseReason == 3) {
                        ret.put("pausedReason", "wifi");
                        ret.put("reason", "已加入下载队列，等待 Wi-Fi（可在应用内选择用移动数据下载）");
                    } else if (pauseReason == 2) {
                        ret.put("pausedReason", "network");
                        ret.put("reason", "网络不可用，下载已暂停");
                    } else {
                        ret.put("pausedReason", "retry");
                        ret.put("reason", "下载已暂停，稍后自动重试");
                    }
                    return ret;
                case DownloadManager.STATUS_FAILED:
                    ret.put("status", "failed");
                    ret.put("reason", downloadFailureReason(
                            cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON))));
                    return ret;
                case DownloadManager.STATUS_SUCCESSFUL:
                    return verifiedStatus(context, id, ret);
                default:
                    return ret;
            }
        } catch (Exception e) {
            ret.put("status", "failed");
            ret.put("reason", "读取下载状态失败: " + e.getMessage());
            return ret;
        } finally {
            if (cursor != null) cursor.close();
        }
    }

    private static JSObject verifiedStatus(Context context, long id, JSObject ret) {
        SharedPreferences sp = prefs(context);
        long currentCode = versionCodeOf(currentInfoSafe(context));
        if (sp.getLong(KEY_VERIFIED_ID, -1L) == id) {
            // 缓存命中也要做“是否已装过”判定（第 72 轮）：装完 v(n) 后 pending
            // 记录还在，下次检查更新会一直显示“继续安装”指向旧包，install 又被
            // “构建号不高于当前”拒绝——用户卡死在这个循环里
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

        // 检查后台异步校验是否已得出结果，或正在执行中；绝不在同步 status() 线程算大文件 SHA-256
        boolean needLaunch = false;
        final long gen;
        synchronized (VERIFY_LOCK) {
            if (staleVerifyId == id) {
                ret.put("status", "stale");
                ret.put("reason", "该安装包已安装过，已清理；请重新下载新版");
                return ret;
            }
            if (failedVerifyId == id) {
                ret.put("status", "failed");
                ret.put("reason", failedVerifyReason);
                return ret;
            }
            if (verifyingId != id) {
                verifyingId = id;
                needLaunch = true;
            }
            gen = verifyGeneration;
        }
        if (needLaunch) {
            final Context appCtx = context.getApplicationContext();
            final String expectedSha = sp.getString(KEY_SHA256, "");
            VERIFY_EXECUTOR.execute(() -> runAsyncVerify(appCtx, id, expectedSha, gen));
        }
        ret.put("status", "running");
        ret.put("verifying", true);
        return ret;
    }

    /** 纯算法：根据校验结果归类最终状态（ready / stale / failed），确保 stale 不会被 failed 吞掉。 */
    static String classifyVerifyOutcome(boolean ok, boolean stale) {
        if (stale) return "stale";
        return ok ? "ready" : "failed";
    }

    /** 在独立后台线程执行 SHA-256 与 APK 包名/版本/签名四重校验并缓存结果。 */
    private static void runAsyncVerify(Context appCtx, long id, String expectedSha, long expectedGen) {
        try {
            synchronized (VERIFY_LOCK) {
                if (verifyGeneration != expectedGen || prefs(appCtx).getLong(KEY_DOWNLOAD_ID, -1L) != id) {
                    return;
                }
            }
            File apk = apkFile(appCtx);
            Verified verified = verify(appCtx, apk, expectedSha);
            String outcome = classifyVerifyOutcome(verified.ok, verified.stale);
            synchronized (VERIFY_LOCK) {
                if (verifyGeneration != expectedGen || prefs(appCtx).getLong(KEY_DOWNLOAD_ID, -1L) != id) {
                    // 校验期间已发起新一轮下载，不误删新文件或污染新偏好
                    return;
                }
                if ("stale".equals(outcome)) {
                    cleanupStale(appCtx, id);
                    staleVerifyId = id;
                    return;
                }
                if (!"ready".equals(outcome)) {
                    deleteQuietly(apk);
                    clearDownloadPrefs(appCtx);
                    failedVerifyId = id;
                    failedVerifyReason = verified.reason;
                    return;
                }
                prefs(appCtx).edit()
                        .putLong(KEY_VERIFIED_ID, id)
                        .putString(KEY_VERIFIED_NAME, verified.versionName)
                        .putLong(KEY_VERIFIED_CODE, verified.versionCode)
                        .commit();
            }
        } catch (Exception e) {
            synchronized (VERIFY_LOCK) {
                if (verifyGeneration == expectedGen) {
                    failedVerifyId = id;
                    failedVerifyReason = "校验安装包失败: " + e.getMessage();
                }
            }
        } finally {
            synchronized (VERIFY_LOCK) {
                if (verifyGeneration == expectedGen && verifyingId == id) {
                    verifyingId = -1L;
                }
            }
        }
    }

    /** 已装过的旧下载：删 APK + 移除 DownloadManager 记录 + 清偏好，一次清干净 */
    private static void cleanupStale(Context context, long id) {
        deleteQuietly(apkFile(context));
        try {
            DownloadManager dm = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm != null) dm.remove(id);
        } catch (Exception ignored) {
        }
        clearDownloadPrefs(context);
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
        JSObject status = status(context, id);
        status.put("found", true);
        return status;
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
            ret.put("reason", "安装包已不存在，请重新下载");
            return ret;
        }
        SharedPreferences sp = prefs(context);
        // 安全纵深（消除 TOCTOU）：APK 仅约 10MB，拉起安装前始终重算 SHA-256 + 包名/版本号/签名校验，
        // 杜绝下载完成后至点击安装之间外部存储文件被替换的风险
        String expectedSha = sp.getString(KEY_SHA256, "");
        Verified verified = verify(context, apk, expectedSha);
        if (!verified.ok) {
            deleteQuietly(apk);
            // 校验失败最常见的就是“包已装过（构建号不高于当前）”——不清偏好
            // 的话 UI 会永远显示“继续安装”指向这个已删除的文件（第 72 轮实锤）
            clearDownloadPrefs(context);
            if (verified.reason != null && verified.reason.contains("不高于当前")) {
                verified.reason = "这个安装包已经安装过了。返回后点「重新检查」下载新版";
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

    private static File apkFile(Context context) {
        File dir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (dir == null) dir = new File(context.getFilesDir(), "updates");
        return new File(dir, APK_NAME);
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

    private static String downloadFailureReason(int reason) {
        switch (reason) {
            case DownloadManager.ERROR_INSUFFICIENT_SPACE:
                return "存储空间不足，无法下载安装包";
            case DownloadManager.ERROR_FILE_ALREADY_EXISTS:
                return "安装包文件已存在，请重启应用后重试";
            case DownloadManager.ERROR_CANNOT_RESUME:
            case DownloadManager.ERROR_UNKNOWN:
                return "下载失败，请检查网络后重试";
            case DownloadManager.ERROR_HTTP_DATA_ERROR:
                return "网络中断，下载失败";
            case DownloadManager.ERROR_TOO_MANY_REDIRECTS:
                return "下载地址重定向异常";
            case DownloadManager.ERROR_UNHANDLED_HTTP_CODE:
                return "下载服务器返回异常状态";
            default:
                return "下载失败（错误码 " + reason + "）";
        }
    }
}
