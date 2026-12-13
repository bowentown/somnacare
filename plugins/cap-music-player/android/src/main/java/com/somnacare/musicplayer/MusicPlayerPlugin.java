package com.somnacare.musicplayer;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 极光睡眠「自由音乐」原生 Capacitor 插件：
 * - 无 CORS HTTPS 代理（服务自定义音源脚本 lx.request 与私有曲库）；
 * - 息屏后台播放前台服务、锁屏 MediaSession 控播与专辑封面；
 * - 原生悬浮桌面歌词（自动前后台显隐 + 锁定穿透 + 通知栏一键解锁）；
 * - 离线音频与 LRC 歌词私有目录原子缓存。
 */
@CapacitorPlugin(name = "MusicPlayer")
public class MusicPlayerPlugin extends Plugin {
    // 拆分常规 HTTP/音源解析池（8 并发）与大文件离线缓存下载池（2 并发），避免慢歌词或缓存任务饿死切歌解析
    private final ExecutorService httpPool = Executors.newFixedThreadPool(8);
    private final ExecutorService cachePool = Executors.newFixedThreadPool(2);
    private MusicCacheStore cacheStore;

    @Override
    public void load() {
        cacheStore = new MusicCacheStore(getContext());
        MusicPlaybackService.setHostAppVisible(true);
        MusicPlaybackService.setCallback(new MusicPlaybackService.Callback() {
            @Override
            public void onStateChanged(String status, String trackId, int posMs, int durMs, long timerEndAt, boolean stopAfterCurrentTrack, String error) {
                JSObject payload = new JSObject();
                payload.put("status", status);
                payload.put("trackId", trackId);
                payload.put("positionMs", posMs);
                payload.put("durationMs", durMs);
                payload.put("sleepTimerEndAt", timerEndAt);
                payload.put("stopAfterCurrentTrack", stopAfterCurrentTrack);
                if (error != null) payload.put("error", error);
                notifyListeners("musicState", payload);
            }

            @Override
            public void onRemoteAction(String action) {
                JSObject payload = new JSObject();
                payload.put("action", action);
                notifyListeners("musicAction", payload);
            }

            @Override
            public void onTrackChanged(String trackId) {
                JSObject payload = new JSObject();
                payload.put("action", "trackChanged");
                payload.put("trackId", trackId != null ? trackId : "");
                notifyListeners("musicAction", payload);
            }

            @Override
            public void onDesktopLyricChanged(boolean enabled, boolean locked, boolean twoLines, String style, int fontSp, boolean showTrans) {
                JSObject payload = new JSObject();
                payload.put("enabled", enabled);
                payload.put("locked", locked);
                payload.put("twoLines", twoLines);
                payload.put("style", style);
                payload.put("fontSp", fontSp);
                payload.put("showTranslation", showTrans);
                notifyListeners("desktopLyricChanged", payload);
            }
        });
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        notifyAppVisibility(true);
    }

    @Override
    protected void handleOnPause() {
        notifyAppVisibility(false);
        super.handleOnPause();
    }

    @Override
    protected void handleOnDestroy() {
        MusicPlaybackService.setHostAppVisible(false);
        MusicPlaybackService.setCallback(null);
        httpPool.shutdownNow();
        cachePool.shutdownNow();
        super.handleOnDestroy();
    }

    private void notifyAppVisibility(boolean visible) {
        MusicPlaybackService.setHostAppVisible(visible);
        if (MusicPlaybackService.getInstance() == null) return;
        try {
            Intent intent = new Intent(getContext(), MusicPlaybackService.class);
            intent.setAction(MusicPlaybackService.ACTION_APP_VISIBILITY);
            intent.putExtra("appVisible", visible);
            getContext().startService(intent);
        } catch (Exception ignored) { /* ignore */ }
    }

    private static void bumpContextRev(SharedPreferences sp, SharedPreferences.Editor ed) {
        long next = sp.getLong(MusicPlaybackService.K_MUSIC_CONTEXT_REV, 0L) + 1L;
        ed.putLong(MusicPlaybackService.K_MUSIC_CONTEXT_REV, next);
    }

    private HashMap<String, String> extractHeaders(JSObject headersObj) {
        HashMap<String, String> map = new HashMap<>();
        if (headersObj == null) return map;
        Iterator<String> keys = headersObj.keys();
        while (keys.hasNext()) {
            String k = keys.next();
            String v = headersObj.getString(k);
            if (k != null && v != null) map.put(k, v);
        }
        return map;
    }

    private boolean sendServiceIntent(Intent intent, boolean foreground) {
        try {
            Context ctx = getContext();
            if (foreground && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ctx.startForegroundService(intent);
            } else {
                ctx.startService(intent);
            }
            return true;
        } catch (Exception ignored) {
            /* 后台限制下避免未捕获 IllegalStateException 崩坏插件调用 */
            return false;
        }
    }

    private boolean canDrawOverlays() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(getContext());
    }

    @PluginMethod
    public void httpRequest(PluginCall call) {
        String url = call.getString("url", "");
        String method = call.getString("method", "GET");
        String body = call.getString("body", null);
        int timeoutMs = call.getInt("timeoutMs", 12000);
        HashMap<String, String> headers = extractHeaders(call.getObject("headers"));

        httpPool.execute(() -> {
            try {
                MusicHttpClient.HttpResult res = MusicHttpClient.execute(url, method, headers, body, timeoutMs);
                JSObject ret = new JSObject();
                ret.put("statusCode", res.statusCode);
                ret.put("body", res.body);
                ret.put("finalUrl", res.finalUrl);
                JSObject hObj = new JSObject();
                for (Map.Entry<String, String> e : res.headers.entrySet()) {
                    hObj.put(e.getKey(), e.getValue());
                }
                ret.put("headers", hObj);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "网络请求失败");
            }
        });
    }

    @PluginMethod
    public void play(PluginCall call) {
        String trackId = call.getString("trackId", "");
        String title = call.getString("title", "自由音乐");
        String artist = call.getString("artist", "");
        String url = call.getString("url", "");
        String coverUrl = call.getString("coverUrl", "");
        Long playSeq = call.getLong("playSeq", 0L);
        Integer startPositionMs = call.getInt("startPositionMs", 0);
        HashMap<String, String> headers = extractHeaders(call.getObject("headers"));

        File cached = cacheStore != null ? cacheStore.findCachedFile(trackId) : null;
        Intent intent = new Intent(getContext(), MusicPlaybackService.class);
        intent.setAction(MusicPlaybackService.ACTION_PLAY);
        intent.putExtra("trackId", trackId);
        intent.putExtra("title", title);
        intent.putExtra("artist", artist);
        intent.putExtra("url", url);
        if (coverUrl != null && !coverUrl.isEmpty()) {
            intent.putExtra("coverUrl", coverUrl);
        }
        if (playSeq != null && playSeq > 0L) {
            intent.putExtra("playSeq", playSeq.longValue());
        }
        if (startPositionMs != null && startPositionMs > 0) {
            intent.putExtra("startPositionMs", startPositionMs.intValue());
        }
        if (cached != null) {
            intent.putExtra("cachedPath", cached.getAbsolutePath());
        }
        intent.putExtra("headers", headers);
        boolean markedStarting = MusicPlaybackService.tryMarkServiceStarting();
        boolean started = sendServiceIntent(intent, true);
        if (!started && markedStarting) {
            MusicPlaybackService.clearServiceStarting();
        }

        JSObject ret = new JSObject();
        ret.put("ok", started);
        ret.put("fromCache", cached != null);
        call.resolve(ret);
    }

    @PluginMethod
    public void pause(PluginCall call) {
        if (MusicPlaybackService.isServiceActiveOrStarting()) {
            Intent intent = new Intent(getContext(), MusicPlaybackService.class);
            intent.setAction(MusicPlaybackService.ACTION_PAUSE);
            sendServiceIntent(intent, false);
        }
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void resume(PluginCall call) {
        if (MusicPlaybackService.isServiceActiveOrStarting()) {
            Intent intent = new Intent(getContext(), MusicPlaybackService.class);
            intent.setAction(MusicPlaybackService.ACTION_RESUME);
            sendServiceIntent(intent, false);
        }
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (MusicPlaybackService.isServiceActiveOrStarting()) {
            Intent intent = new Intent(getContext(), MusicPlaybackService.class);
            intent.setAction(MusicPlaybackService.ACTION_STOP);
            sendServiceIntent(intent, false);
        }
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void seek(PluginCall call) {
        if (MusicPlaybackService.isServiceActiveOrStarting()) {
            int positionMs = call.getInt("positionMs", 0);
            Intent intent = new Intent(getContext(), MusicPlaybackService.class);
            intent.setAction(MusicPlaybackService.ACTION_SEEK);
            intent.putExtra("positionMs", positionMs);
            sendServiceIntent(intent, false);
        }
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void setVolume(PluginCall call) {
        if (MusicPlaybackService.isServiceActiveOrStarting()) {
            Float vol = call.getFloat("volume", 0.85f);
            Intent intent = new Intent(getContext(), MusicPlaybackService.class);
            intent.setAction(MusicPlaybackService.ACTION_SET_VOLUME);
            intent.putExtra("volume", vol != null ? vol : 0.85f);
            sendServiceIntent(intent, false);
        }
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void setSleepTimer(PluginCall call) {
        Integer rawDur = call.getInt("durationSec", 0);
        int durationSec = Math.max(0, rawDur != null ? rawDur.intValue() : 0);
        boolean stopAfter = Boolean.TRUE.equals(call.getBoolean("stopAfterCurrentTrack", false));
        boolean clearing = durationSec <= 0 && !stopAfter;

        MusicPlaybackService svc = MusicPlaybackService.getInstance();
        if (svc != null) {
            // M06：由运行中的原生服务在主线程真实落地定时任务后再回执结果，杜绝假成功
            svc.setSleepTimerWithAck(durationSec, stopAfter, (ok, endAt, after) -> {
                JSObject ret = new JSObject();
                ret.put("ok", ok);
                ret.put("sleepTimerEndAt", endAt);
                ret.put("stopAfterCurrentTrack", after);
                call.resolve(ret);
            });
            return;
        }

        if (MusicPlaybackService.isServiceActiveOrStarting()) {
            // M5：服务启动中绝不凭 Intent 发送结果提前假报成功，挂载等待直到服务真正就绪并落地定时后才回执
            MusicPlaybackService.enqueueSleepTimerWhileStarting(durationSec, stopAfter, (ok, endAt, after) -> {
                JSObject ret = new JSObject();
                ret.put("ok", ok);
                ret.put("sleepTimerEndAt", endAt);
                ret.put("stopAfterCurrentTrack", after);
                call.resolve(ret);
            });
            return;
        }

        // 服务未运行：取消定时视为幂等成功，设置新定时则明确返回 ok=false
        JSObject ret = new JSObject();
        ret.put("ok", clearing);
        ret.put("sleepTimerEndAt", 0L);
        ret.put("stopAfterCurrentTrack", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void setLyrics(PluginCall call) {
        String trackId = call.getString("trackId", "");
        String lyricsJson = call.getString("lyricsJson", "[]");
        Long offsetMs = call.getLong("offsetMs", 0L);
        if (MusicPlaybackService.isServiceActiveOrStarting()) {
            Intent intent = new Intent(getContext(), MusicPlaybackService.class);
            intent.setAction(MusicPlaybackService.ACTION_SET_LYRICS);
            intent.putExtra("trackId", trackId);
            intent.putExtra("lyricsJson", lyricsJson);
            intent.putExtra("offsetMs", offsetMs != null ? offsetMs.longValue() : 0L);
            sendServiceIntent(intent, false);
        }
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void setLyricOffset(PluginCall call) {
        Long offsetMs = call.getLong("offsetMs", 0L);
        if (MusicPlaybackService.isServiceActiveOrStarting()) {
            Intent intent = new Intent(getContext(), MusicPlaybackService.class);
            intent.setAction(MusicPlaybackService.ACTION_SET_LYRIC_OFFSET);
            intent.putExtra("offsetMs", offsetMs != null ? offsetMs.longValue() : 0L);
            sendServiceIntent(intent, false);
        }
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void setDesktopLyricConfig(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled");
        if (Boolean.TRUE.equals(enabled) && !canDrawOverlays()) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            ret.put("needPermission", true);
            ret.put("hasPermission", false);
            call.resolve(ret);
            return;
        }
        Intent intent = new Intent(getContext(), MusicPlaybackService.class);
        intent.setAction(MusicPlaybackService.ACTION_SET_DESKTOP_LYRIC_CONFIG);
        if (enabled != null) intent.putExtra("enabled", enabled.booleanValue());
        Boolean locked = call.getBoolean("locked");
        if (locked != null) intent.putExtra("locked", locked.booleanValue());
        Boolean twoLines = call.getBoolean("twoLines");
        if (twoLines != null) intent.putExtra("twoLines", twoLines.booleanValue());
        String style = call.getString("style");
        if (style != null) intent.putExtra("style", style);
        Integer fontSp = call.getInt("fontSp");
        if (fontSp != null) intent.putExtra("fontSp", fontSp.intValue());
        Boolean showTrans = call.getBoolean("showTranslation");
        if (showTrans != null) intent.putExtra("showTranslation", showTrans.booleanValue());
        String accentHex = call.getString("accentHex");
        if (accentHex != null) intent.putExtra("accentHex", accentHex);

        if (MusicPlaybackService.getInstance() != null) {
            sendServiceIntent(intent, false);
        } else {
            // 服务尚未启动时直接持久化配置，起播后立即生效
            DesktopLyricOverlay tmp = new DesktopLyricOverlay(getContext(), null);
            tmp.updateConfig(enabled, locked, twoLines, style, fontSp, showTrans, accentHex);
            tmp.destroy();
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("hasPermission", canDrawOverlays());
        call.resolve(ret);
    }

    @PluginMethod
    public void getDesktopLyricStatus(PluginCall call) {
        MusicPlaybackService svc = MusicPlaybackService.getInstance();
        boolean temp = svc == null || svc.getDesktopLyric() == null;
        DesktopLyricOverlay dl = !temp ? svc.getDesktopLyric() : new DesktopLyricOverlay(getContext(), null);
        JSObject ret = new JSObject();
        ret.put("hasPermission", canDrawOverlays());
        ret.put("enabled", dl.isEnabled());
        ret.put("locked", dl.isLocked());
        ret.put("twoLines", dl.isTwoLines());
        ret.put("style", dl.getStyle());
        ret.put("fontSp", dl.getFontSp());
        ret.put("showTranslation", dl.isShowTranslation());
        if (temp) {
            dl.destroy();
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void openOverlaySettings(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Intent intent = new Intent(
                        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                        Uri.parse("package:" + getContext().getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            }
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.resolve(new JSObject().put("ok", false));
        }
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        MusicPlaybackService svc = MusicPlaybackService.getInstance();
        JSObject ret = new JSObject();
        if (svc == null) {
            ret.put("status", "idle");
            ret.put("trackId", "");
            ret.put("positionMs", 0);
            ret.put("durationMs", 0);
            ret.put("sleepTimerEndAt", 0);
            ret.put("stopAfterCurrentTrack", false);
        } else {
            ret.put("status", svc.getStatus());
            ret.put("trackId", svc.getCurrentTrackId());
            ret.put("positionMs", svc.getCurrentPositionMs());
            ret.put("durationMs", svc.getDurationMs());
            ret.put("sleepTimerEndAt", svc.getSleepTimerEndAt());
            ret.put("stopAfterCurrentTrack", svc.isStopAfterCurrentTrack());
            ret.put("engineDiagnostic", svc.getEngineDiagnostic());
            String lastErr = svc.getLastErrorMessage();
            if ("error".equals(svc.getStatus()) && lastErr != null && !lastErr.isEmpty()) {
                ret.put("error", lastErr);
            }
            if ("shuffle".equalsIgnoreCase(svc.getLoopMode())) {
                JSArray shufArr = new JSArray();
                for (String id : svc.getShuffleOrderSnapshot()) {
                    shufArr.put(id);
                }
                if (shufArr.length() > 0) {
                    ret.put("shuffleOrder", shufArr);
                }
            }
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void cacheTrack(PluginCall call) {
        String trackId = call.getString("trackId", "");
        String url = call.getString("url", "");
        String ext = call.getString("ext", "mp3");
        HashMap<String, String> headers = extractHeaders(call.getObject("headers"));

        cachePool.execute(() -> {
            try {
                MusicPlaybackService svc = MusicPlaybackService.getInstance();
                String playingId = svc != null ? svc.getCurrentTrackId() : null;
                MusicCacheStore.CachedItem item = cacheStore.downloadToCache(trackId, url, headers, ext, playingId);
                JSObject ret = new JSObject();
                ret.put("trackId", item.trackId);
                ret.put("sizeBytes", item.sizeBytes);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "离线缓存失败");
            }
        });
    }

    @PluginMethod
    public void cacheLyric(PluginCall call) {
        String trackId = call.getString("trackId", "");
        String payload = call.getString("payload", "");
        cachePool.execute(() -> {
            boolean saved = cacheStore != null && cacheStore.saveCachedLyric(trackId, payload);
            call.resolve(new JSObject().put("ok", saved));
        });
    }

    @PluginMethod
    public void readCachedLyric(PluginCall call) {
        String trackId = call.getString("trackId", "");
        cachePool.execute(() -> {
            String payload = cacheStore != null ? cacheStore.readCachedLyric(trackId) : null;
            JSObject ret = new JSObject();
            ret.put("payload", payload != null ? payload : "");
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void removeCachedTrack(PluginCall call) {
        String trackId = call.getString("trackId", "");
        boolean removed = cacheStore != null && cacheStore.remove(trackId);
        call.resolve(new JSObject().put("removed", removed));
    }

    @PluginMethod
    public void listCachedTracks(PluginCall call) {
        JSArray arr = new JSArray();
        long totalBytes = 0L;
        if (cacheStore != null) {
            List<MusicCacheStore.CachedItem> items = cacheStore.listAll();
            for (MusicCacheStore.CachedItem it : items) {
                JSObject o = new JSObject();
                o.put("trackId", it.trackId);
                o.put("sizeBytes", it.sizeBytes);
                arr.put(o);
                totalBytes += it.sizeBytes;
            }
        }
        JSObject ret = new JSObject();
        ret.put("items", arr);
        ret.put("totalBytes", totalBytes);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearCache(PluginCall call) {
        boolean ok = cacheStore == null || cacheStore.clearAll();
        call.resolve(new JSObject().put("ok", ok));
    }

    /** 同步脱敏收藏摘要与主题强调色至共享偏好，供悬浮桌宠后台播控与离线兜底直读 */
    @PluginMethod
    public void syncFavoritesManifest(PluginCall call) {
        try {
            JSArray raw = call.getArray("favorites");
            String accentHex = call.getString("accentHex");
            JSONArray clean = new JSONArray();
            if (raw != null) {
                int cap = Math.min(raw.length(), 120);
                for (int i = 0; i < cap; i++) {
                    JSONObject src = raw.optJSONObject(i);
                    if (src == null) continue;
                    String id = src.optString("id", "").trim();
                    String title = src.optString("title", "").trim();
                    if (id.isEmpty() || title.isEmpty()) continue;
                    JSONObject item = new JSONObject();
                    item.put("id", id);
                    item.put("title", title);
                    item.put("artist", src.optString("artist", ""));
                    String cover = MusicPlayerLogic.normalizeHttpsUrl(src.optString("coverUrl", ""));
                    if (cover != null) item.put("coverUrl", cover);
                    clean.put(item);
                }
            }
            SharedPreferences.Editor ed = getContext()
                    .getSharedPreferences(MusicPlaybackService.SHARED_PREFS, Context.MODE_PRIVATE)
                    .edit()
                    .putString(MusicPlaybackService.K_MUSIC_FAVS_JSON, clean.toString())
                    .putInt(MusicPlaybackService.K_MUSIC_FAVS_COUNT, clean.length());
            if (accentHex != null && accentHex.trim().startsWith("#")) {
                ed.putString(MusicPlaybackService.K_MUSIC_ACCENT_HEX, accentHex.trim());
            }
            ed.apply();
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("count", clean.length());
            call.resolve(ret);
        } catch (Exception e) {
            call.resolve(new JSObject().put("ok", false).put("count", 0));
        }
    }

    /** 同步脱敏待播队列与循环/音质/自动缓存策略，供后台 0ms 无缝接力与原生 V8 独立切歌使用 */
    @PluginMethod
    public void syncPlaybackQueue(PluginCall call) {
        try {
            JSArray raw = call.getArray("queue");
            JSArray rawShuffle = call.getArray("shuffleOrder");
            String loopMode = call.getString("loopMode");
            String quality = call.getString("quality");
            Boolean autoCache = call.getBoolean("autoCache");

            JSONArray clean = new JSONArray();
            if (raw != null) {
                int cap = Math.min(raw.length(), MusicPlaybackService.MAX_SYNCED_QUEUE_SIZE);
                for (int i = 0; i < cap; i++) {
                    JSONObject src = raw.optJSONObject(i);
                    if (src == null) continue;
                    String id = src.optString("id", "").trim();
                    String title = src.optString("title", "").trim();
                    if (id.isEmpty() || title.isEmpty()) continue;
                    JSONObject item = new JSONObject();
                    item.put("id", id);
                    item.put("rawId", src.optString("rawId", ""));
                    item.put("sourceId", src.optString("sourceId", ""));
                    item.put("platform", src.optString("platform", ""));
                    item.put("title", title);
                    item.put("artist", src.optString("artist", ""));
                    item.put("album", src.optString("album", ""));
                    String cover = MusicPlayerLogic.normalizeHttpsUrl(src.optString("coverUrl", ""));
                    if (cover != null) item.put("coverUrl", cover);
                    JSONObject rawExtra = src.optJSONObject("extra");
                    if (rawExtra != null) {
                        JSONObject safeExtra = new JSONObject();
                        Iterator<String> keys = rawExtra.keys();
                        while (keys.hasNext()) {
                            String k = keys.next();
                            if (k == null) continue;
                            String lower = k.toLowerCase(java.util.Locale.ROOT);
                            if (lower.contains("token") || lower.contains("pass")
                                    || lower.contains("secret") || lower.contains("auth")
                                    || lower.contains("cookie")) {
                                continue;
                            }
                            Object v = rawExtra.opt(k);
                            if (v != null && v != JSONObject.NULL) {
                                safeExtra.put(k, v);
                            }
                        }
                        if (safeExtra.length() > 0) {
                            item.put("extra", safeExtra);
                        }
                    }
                    clean.put(item);
                }
            }

            String queueJson = clean.toString();
            JSONArray cleanShuffle = new JSONArray();
            if (rawShuffle != null) {
                int shufCap = Math.min(rawShuffle.length(), MusicPlaybackService.MAX_SYNCED_QUEUE_SIZE);
                for (int i = 0; i < shufCap; i++) {
                    String sid = rawShuffle.optString(i, "").trim();
                    if (!sid.isEmpty()) cleanShuffle.put(sid);
                }
            }
            SharedPreferences sp = getContext()
                    .getSharedPreferences(MusicPlaybackService.SHARED_PREFS, Context.MODE_PRIVATE);
            SharedPreferences.Editor ed = sp
                    .edit()
                    .putString(MusicPlaybackService.K_MUSIC_QUEUE_JSON, queueJson);
            if (rawShuffle != null) {
                ed.putString(MusicPlaybackService.K_MUSIC_SHUFFLE_ORDER, cleanShuffle.toString());
            }
            if (loopMode != null && !loopMode.isEmpty()) {
                ed.putString(MusicPlaybackService.K_MUSIC_LOOP_MODE, loopMode);
            }
            if (quality != null && !quality.isEmpty()) {
                ed.putString(MusicPlaybackService.K_MUSIC_QUALITY, quality);
            }
            if (autoCache != null) {
                ed.putBoolean(MusicPlaybackService.K_MUSIC_AUTO_CACHE, autoCache.booleanValue());
            }
            bumpContextRev(sp, ed);
            ed.apply();

            if (MusicPlaybackService.isServiceActiveOrStarting()) {
                // 队列 JSON 已同步写入同进程 SharedPreferences，仅发送轻量信号 Intent 彻底规避 Binder TransactionTooLargeException
                Intent intent = new Intent(getContext(), MusicPlaybackService.class);
                intent.setAction(MusicPlaybackService.ACTION_SYNC_QUEUE);
                intent.putExtra("fromPrefs", true);
                sendServiceIntent(intent, false);
            }

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("count", clean.length());
            call.resolve(ret);
        } catch (Exception e) {
            call.resolve(new JSObject().put("ok", false).put("count", 0));
        }
    }

    /** 同步当前激活的洛雪自定义音源脚本至原生私密偏好与后台 V8 引擎（脱离 WebView 生命周期） */
    @PluginMethod
    public void syncLxScript(PluginCall call) {
        try {
            String sourceId = call.getString("sourceId", "");
            String scriptCode = call.getString("scriptCode", "");
            String safeSourceId = sourceId != null ? sourceId : "";
            String safeCode = scriptCode != null ? scriptCode : "";

            SharedPreferences sp = getContext().getSharedPreferences(MusicPlaybackService.SHARED_PREFS, Context.MODE_PRIVATE);
            SharedPreferences.Editor ed = sp.edit()
                    .putString(MusicPlaybackService.K_MUSIC_LX_SOURCE_ID, safeSourceId)
                    .putString(MusicPlaybackService.K_MUSIC_LX_SCRIPT, safeCode);
            bumpContextRev(sp, ed);
            ed.apply();

            if (MusicPlaybackService.isServiceActiveOrStarting()) {
                // 洛雪脚本常达数百 KB，经同进程 SharedPreferences 交接避免 Binder Intent 越界抛 TransactionTooLargeException
                Intent intent = new Intent(getContext(), MusicPlaybackService.class);
                intent.setAction(MusicPlaybackService.ACTION_SYNC_LX_SCRIPT);
                intent.putExtra("fromPrefs", true);
                sendServiceIntent(intent, false);
            }
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.resolve(new JSObject().put("ok", false));
        }
    }

    /** 将前端预解析好的下一首直链推送至原生服务，提前触发本地预下载与 ExoPlayer 0ms 无缝接力 */
    @PluginMethod
    public void preloadNextTrack(PluginCall call) {
        String trackId = call.getString("trackId", "");
        String url = call.getString("url", "");
        String ext = call.getString("ext", "mp3");
        HashMap<String, String> headers = extractHeaders(call.getObject("headers"));
        if (MusicPlaybackService.isServiceActiveOrStarting()
                && trackId != null && !trackId.isEmpty()
                && url != null && !url.isEmpty()) {
            Intent intent = new Intent(getContext(), MusicPlaybackService.class);
            intent.setAction(MusicPlaybackService.ACTION_PRELOAD_NEXT);
            intent.putExtra("trackId", trackId);
            intent.putExtra("url", url);
            intent.putExtra("ext", ext != null ? ext : "mp3");
            intent.putExtra("headers", headers);
            sendServiceIntent(intent, false);
        }
        call.resolve(new JSObject().put("ok", true));
    }

    /** 开关「听过自动缓存（500MB LRU 自动淘汰）」策略 */
    @PluginMethod
    public void setAutoCache(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled", true);
        boolean val = enabled == null || enabled.booleanValue();
        SharedPreferences sp = getContext().getSharedPreferences(MusicPlaybackService.SHARED_PREFS, Context.MODE_PRIVATE);
        SharedPreferences.Editor ed = sp.edit().putBoolean(MusicPlaybackService.K_MUSIC_AUTO_CACHE, val);
        bumpContextRev(sp, ed);
        ed.apply();
        if (MusicPlaybackService.isServiceActiveOrStarting()) {
            Intent intent = new Intent(getContext(), MusicPlaybackService.class);
            intent.setAction(MusicPlaybackService.ACTION_SET_AUTO_CACHE);
            intent.putExtra("enabled", val);
            sendServiceIntent(intent, false);
        }
        call.resolve(new JSObject().put("ok", true).put("enabled", val));
    }
}
