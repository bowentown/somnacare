package com.somnacare.musicplayer;

import android.content.Context;
import android.content.Intent;
import android.os.Build;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 极光睡眠「自由音乐」原生 Capacitor 插件：
 * - 无 CORS HTTPS 代理（服务自定义音源脚本 lx.request 与 Subsonic/HTTP 曲库）；
 * - 息屏后台播放前台服务与锁屏 MediaSession 切歌控制；
 * - 收藏音频本地私有目录原子缓存。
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
        MusicPlaybackService.setCallback(new MusicPlaybackService.Callback() {
            @Override
            public void onStateChanged(String status, String trackId, int posMs, int durMs, long timerEndAt, String error) {
                JSObject payload = new JSObject();
                payload.put("status", status);
                payload.put("trackId", trackId);
                payload.put("positionMs", posMs);
                payload.put("durationMs", durMs);
                payload.put("sleepTimerEndAt", timerEndAt);
                if (error != null) payload.put("error", error);
                notifyListeners("musicState", payload);
            }

            @Override
            public void onRemoteAction(String action) {
                JSObject payload = new JSObject();
                payload.put("action", action);
                notifyListeners("musicAction", payload);
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        MusicPlaybackService.setCallback(null);
        httpPool.shutdownNow();
        cachePool.shutdownNow();
        super.handleOnDestroy();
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

    private void sendServiceIntent(Intent intent, boolean foreground) {
        Context ctx = getContext();
        if (foreground && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ctx.startForegroundService(intent);
        } else {
            ctx.startService(intent);
        }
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
        Long playSeq = call.getLong("playSeq", 0L);
        HashMap<String, String> headers = extractHeaders(call.getObject("headers"));

        File cached = cacheStore != null ? cacheStore.findCachedFile(trackId) : null;
        Intent intent = new Intent(getContext(), MusicPlaybackService.class);
        intent.setAction(MusicPlaybackService.ACTION_PLAY);
        intent.putExtra("trackId", trackId);
        intent.putExtra("title", title);
        intent.putExtra("artist", artist);
        intent.putExtra("url", url);
        if (playSeq != null && playSeq > 0L) {
            intent.putExtra("playSeq", playSeq.longValue());
        }
        if (cached != null) {
            intent.putExtra("cachedPath", cached.getAbsolutePath());
        }
        intent.putExtra("headers", headers);
        sendServiceIntent(intent, true);

        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("fromCache", cached != null);
        call.resolve(ret);
    }

    @PluginMethod
    public void pause(PluginCall call) {
        Intent intent = new Intent(getContext(), MusicPlaybackService.class);
        intent.setAction(MusicPlaybackService.ACTION_PAUSE);
        sendServiceIntent(intent, false);
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void resume(PluginCall call) {
        Intent intent = new Intent(getContext(), MusicPlaybackService.class);
        intent.setAction(MusicPlaybackService.ACTION_RESUME);
        sendServiceIntent(intent, false);
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Intent intent = new Intent(getContext(), MusicPlaybackService.class);
        intent.setAction(MusicPlaybackService.ACTION_STOP);
        sendServiceIntent(intent, false);
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void seek(PluginCall call) {
        int positionMs = call.getInt("positionMs", 0);
        Intent intent = new Intent(getContext(), MusicPlaybackService.class);
        intent.setAction(MusicPlaybackService.ACTION_SEEK);
        intent.putExtra("positionMs", positionMs);
        sendServiceIntent(intent, false);
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void setVolume(PluginCall call) {
        Float vol = call.getFloat("volume", 0.85f);
        Intent intent = new Intent(getContext(), MusicPlaybackService.class);
        intent.setAction(MusicPlaybackService.ACTION_SET_VOLUME);
        intent.putExtra("volume", vol != null ? vol : 0.85f);
        sendServiceIntent(intent, false);
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod
    public void setSleepTimer(PluginCall call) {
        int durationSec = call.getInt("durationSec", 0);
        Intent intent = new Intent(getContext(), MusicPlaybackService.class);
        intent.setAction(MusicPlaybackService.ACTION_SET_TIMER);
        intent.putExtra("durationSec", Math.max(0, durationSec));
        sendServiceIntent(intent, false);
        call.resolve(new JSObject().put("ok", true));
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
        } else {
            ret.put("status", svc.getStatus());
            ret.put("trackId", svc.getCurrentTrackId());
            ret.put("positionMs", svc.getCurrentPositionMs());
            ret.put("durationMs", svc.getDurationMs());
            ret.put("sleepTimerEndAt", svc.getSleepTimerEndAt());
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
                MusicCacheStore.CachedItem item = cacheStore.downloadToCache(trackId, url, headers, ext);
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
        if (cacheStore != null) cacheStore.clearAll();
        call.resolve(new JSObject().put("ok", true));
    }
}
