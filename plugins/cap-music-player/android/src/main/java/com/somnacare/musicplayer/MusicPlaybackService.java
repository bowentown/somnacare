package com.somnacare.musicplayer;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.exoplayer.source.ProgressiveMediaSource;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 原生 Android 息屏后台音乐播放前台服务（Media3 ExoPlayer + 进程内 QuickJS 音源引擎）：
 * - ExoPlayer 配合 C.WAKE_MODE_NETWORK（CPU + Wi-Fi 锁）、音频焦点自动管理与耳机拔出自动暂停；
 * - 进程内 QuickJS 音源脚本解析 + 原生跨平台静默换源（kw/wy/kg）彻底脱离 WebView 生命周期；
 * - 播放当前曲目时提前将下一首下载到本地磁盘并追加至 ExoPlayer 播放列表，曲终实现 0ms 零网络依赖无缝接力；
 * - 单曲播错自动重解重试一次，仍不可用时智能跳播下一首（连续失败 3 首停止防死循环）；
 * - 进程级墙钟 8 秒渐弱助眠定时 + 原生悬浮桌面歌词 + 锁屏 MediaSession + 桌宠播控联动。
 */
public final class MusicPlaybackService extends Service {
    public static final String ACTION_PLAY = "com.somnacare.musicplayer.PLAY";
    public static final String ACTION_TOGGLE = "com.somnacare.musicplayer.TOGGLE";
    public static final String ACTION_PAUSE = "com.somnacare.musicplayer.PAUSE";
    public static final String ACTION_RESUME = "com.somnacare.musicplayer.RESUME";
    public static final String ACTION_STOP = "com.somnacare.musicplayer.STOP";
    public static final String ACTION_NEXT = "com.somnacare.musicplayer.NEXT";
    public static final String ACTION_PREV = "com.somnacare.musicplayer.PREV";
    public static final String ACTION_SEEK = "com.somnacare.musicplayer.SEEK";
    public static final String ACTION_SET_VOLUME = "com.somnacare.musicplayer.SET_VOLUME";
    public static final String ACTION_SET_TIMER = "com.somnacare.musicplayer.SET_TIMER";
    public static final String ACTION_SET_LYRICS = "com.somnacare.musicplayer.SET_LYRICS";
    public static final String ACTION_SET_LYRIC_OFFSET = "com.somnacare.musicplayer.SET_LYRIC_OFFSET";
    public static final String ACTION_SET_DESKTOP_LYRIC_CONFIG = "com.somnacare.musicplayer.SET_DESKTOP_LYRIC_CONFIG";
    public static final String ACTION_TOGGLE_LYRIC_LOCK = "com.somnacare.musicplayer.TOGGLE_LYRIC_LOCK";
    public static final String ACTION_APP_VISIBILITY = "com.somnacare.musicplayer.APP_VISIBILITY";
    public static final String ACTION_PET_TOGGLE_FAVORITES = "com.somnacare.musicplayer.PET_TOGGLE_FAVORITES";
    public static final String ACTION_PET_NEXT_TRACK = "com.somnacare.musicplayer.PET_NEXT_TRACK";
    public static final String ACTION_SYNC_QUEUE = "com.somnacare.musicplayer.SYNC_QUEUE";
    public static final String ACTION_SYNC_LX_SCRIPT = "com.somnacare.musicplayer.SYNC_LX_SCRIPT";
    public static final String ACTION_PRELOAD_NEXT = "com.somnacare.musicplayer.PRELOAD_NEXT";
    public static final String ACTION_SET_AUTO_CACHE = "com.somnacare.musicplayer.SET_AUTO_CACHE";
    public static final String BROADCAST_MUSIC_STATE = "com.somnacare.MUSIC_STATE_CHANGED";

    static final String SHARED_PREFS = "somnacare_prefs";
    static final String K_MUSIC_STATUS = "music_status";
    static final String K_MUSIC_TITLE = "music_title";
    static final String K_MUSIC_ARTIST = "music_artist";
    static final String K_MUSIC_TRACK_ID = "music_track_id";
    static final String K_MUSIC_FAVS_JSON = "music_favorites_json";
    static final String K_MUSIC_FAVS_COUNT = "music_favorites_count";
    static final String K_MUSIC_ACCENT_HEX = "music_accent_hex";
    static final String K_MUSIC_QUEUE_JSON = "music_queue_json";
    static final String K_MUSIC_SHUFFLE_ORDER = "music_shuffle_order_json";
    static final String K_MUSIC_LOOP_MODE = "music_loop_mode";
    static final String K_MUSIC_QUALITY = "music_quality";
    static final String K_MUSIC_AUTO_CACHE = "music_auto_cache";
    static final String K_MUSIC_LX_SOURCE_ID = "music_lx_source_id";
    static final String K_MUSIC_LX_SCRIPT = "music_lx_script";
    static final String K_MUSIC_CONTEXT_REV = "music_context_rev";

    private static final String CHANNEL_ID = "somnacare_music_playback";
    private static final int NOTIF_ID = 41088;
    static final int MAX_SYNCED_QUEUE_SIZE = 2000;
    private static final int MAX_COVER_BYTES = 1024 * 1024;
    private static final long TRANSITION_WAKELOCK_MS = 45_000L;
    private static final long PREFETCH_WAKELOCK_MS = 60_000L;
    private static final long PRELOADED_STREAM_TTL_MS = 10L * 60L * 1000L;
    private static final int MAX_CONSECUTIVE_AUTO_ERRORS = 6;
    private static final String DEFAULT_UA =
            "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
    private static final String[] CROSS_PLATFORM_PRIORITY = new String[]{"kw", "wy", "tx", "kg"};

    public interface Callback {
        void onStateChanged(String status, String trackId, int posMs, int durMs, long timerEndAt, boolean stopAfterCurrentTrack, String error);
        void onRemoteAction(String action);
        void onTrackChanged(String trackId);
        void onDesktopLyricChanged(boolean enabled, boolean locked, boolean twoLines, String style, int fontSp, boolean showTrans);
    }

    public interface SleepTimerAck {
        void onResult(boolean ok, long sleepTimerEndAt, boolean stopAfterCurrentTrack);
    }

    private static final class QueueTrackItem {
        final String id;
        final String rawId;
        final String sourceId;
        final String platform;
        final String title;
        final String artist;
        final String album;
        final String coverUrl;
        final JSONObject extra;

        QueueTrackItem(
                String id, String rawId, String sourceId, String platform,
                String title, String artist, String album, String coverUrl, JSONObject extra
        ) {
            this.id = id != null ? id : "";
            this.rawId = rawId != null ? rawId : "";
            this.sourceId = sourceId != null ? sourceId : "";
            this.platform = platform != null ? platform : "";
            this.title = title != null ? title : "";
            this.artist = artist != null ? artist : "";
            this.album = album != null ? album : "";
            this.coverUrl = coverUrl != null ? coverUrl : "";
            this.extra = extra;
        }
    }

    private static final class ActiveMediaMeta {
        final QueueTrackItem track;
        final String streamUrl;
        final Map<String, String> headers;
        final String ext;
        final boolean fromLocalFile;

        ActiveMediaMeta(QueueTrackItem track, String streamUrl, Map<String, String> headers, String ext, boolean fromLocalFile) {
            this.track = track;
            this.streamUrl = streamUrl != null ? streamUrl : "";
            this.headers = headers != null ? headers : Collections.emptyMap();
            this.ext = ext != null ? ext : "mp3";
            this.fromLocalFile = fromLocalFile;
        }
    }

    private static final class PreloadedStream {
        final String trackId;
        final String url;
        final Map<String, String> headers;
        final String ext;
        final long expiresAtMs;

        PreloadedStream(String trackId, String url, Map<String, String> headers, String ext, long expiresAtMs) {
            this.trackId = trackId;
            this.url = url;
            this.headers = headers != null ? headers : Collections.emptyMap();
            this.ext = ext != null ? ext : "mp3";
            this.expiresAtMs = expiresAtMs;
        }
    }

    private static final class ResolvedNativeSource {
        final String localPath;
        final String url;
        final Map<String, String> headers;
        final String ext;

        ResolvedNativeSource(String localPath, String url, Map<String, String> headers, String ext) {
            this.localPath = localPath;
            this.url = url != null ? url : "";
            this.headers = headers != null ? headers : Collections.emptyMap();
            this.ext = ext != null ? ext : "mp3";
        }
    }

    private static volatile Callback sCallback;
    private static volatile MusicPlaybackService sInstance;
    private static final java.util.concurrent.atomic.AtomicBoolean sServiceStarting =
            new java.util.concurrent.atomic.AtomicBoolean(false);
    private static volatile boolean sHostAppVisible = false;
    private static volatile Handler sMainHandler;
    private static final Object STARTUP_TIMER_LOCK = new Object();
    private static final long STARTUP_TIMER_ACK_TIMEOUT_MS = 4_000L;
    private static PendingStartupTimer sPendingStartupTimer = null;

    private static Handler getMainHandler() {
        Handler h = sMainHandler;
        if (h == null) {
            h = new Handler(Looper.getMainLooper());
            sMainHandler = h;
        }
        return h;
    }

    private static final class PendingStartupTimer {
        final int durationSec;
        final boolean stopAfterTrack;
        final SleepTimerAck ack;
        Runnable timeoutRunnable;
        boolean completed = false;

        PendingStartupTimer(int durationSec, boolean stopAfterTrack, SleepTimerAck ack) {
            this.durationSec = durationSec;
            this.stopAfterTrack = stopAfterTrack;
            this.ack = ack;
        }
    }

    public static void setCallback(Callback cb) {
        sCallback = cb;
    }

    public static void setHostAppVisible(boolean visible) {
        sHostAppVisible = visible;
    }

    /** 仅当服务尚未实例化且当前未处于启动中时原子置位，避免并发 play() 失败误清先发调用的启动态 */
    public static boolean tryMarkServiceStarting() {
        return sInstance == null && sServiceStarting.compareAndSet(false, true);
    }

    public static void markServiceStarting() {
        sServiceStarting.set(true);
    }

    public static void clearServiceStarting() {
        sServiceStarting.set(false);
        failPendingStartupTimer();
    }

    private static void failPendingStartupTimer() {
        PendingStartupTimer pending;
        synchronized (STARTUP_TIMER_LOCK) {
            pending = sPendingStartupTimer;
            sPendingStartupTimer = null;
            if (pending != null) {
                if (pending.completed) return;
                pending.completed = true;
            }
        }
        if (pending != null) {
            if (pending.timeoutRunnable != null) {
                getMainHandler().removeCallbacks(pending.timeoutRunnable);
            }
            if (pending.ack != null) {
                pending.ack.onResult(false, 0L, false);
            }
        }
    }

    /**
     * M5：服务处于启动过渡期（isServiceActiveOrStarting() && sInstance == null）时挂起定时请求，
     * 直到服务真实完成 onCreate() 并落地定时任务后才回执成功；超时、启动失败或被新请求取代均诚实返回失败。
     */
    public static void enqueueSleepTimerWhileStarting(int durationSec, boolean stopAfterTrack, SleepTimerAck ack) {
        final int safeSec = Math.max(0, durationSec);
        final boolean clearing = safeSec <= 0 && !stopAfterTrack;
        MusicPlaybackService existing = sInstance;
        if (existing != null) {
            existing.setSleepTimerWithAck(safeSec, stopAfterTrack, ack);
            return;
        }
        if (clearing) {
            failPendingStartupTimer();
            if (ack != null) ack.onResult(true, 0L, false);
            return;
        }
        PendingStartupTimer superseded = null;
        PendingStartupTimer nextPending = new PendingStartupTimer(safeSec, stopAfterTrack, ack);
        synchronized (STARTUP_TIMER_LOCK) {
            MusicPlaybackService raced = sInstance;
            if (raced != null) {
                raced.setSleepTimerWithAck(safeSec, stopAfterTrack, ack);
                return;
            }
            if (!sServiceStarting.get()) {
                if (ack != null) ack.onResult(false, 0L, false);
                return;
            }
            if (sPendingStartupTimer != null && !sPendingStartupTimer.completed) {
                superseded = sPendingStartupTimer;
                superseded.completed = true;
            }
            nextPending.timeoutRunnable = () -> {
                boolean shouldFail = false;
                synchronized (STARTUP_TIMER_LOCK) {
                    if (sPendingStartupTimer == nextPending && !nextPending.completed) {
                        nextPending.completed = true;
                        sPendingStartupTimer = null;
                        shouldFail = true;
                    }
                }
                if (shouldFail && nextPending.ack != null) {
                    nextPending.ack.onResult(false, 0L, false);
                }
            };
            sPendingStartupTimer = nextPending;
        }
        if (superseded != null) {
            if (superseded.timeoutRunnable != null) {
                getMainHandler().removeCallbacks(superseded.timeoutRunnable);
            }
            if (superseded.ack != null) {
                superseded.ack.onResult(false, 0L, false);
            }
        }
        getMainHandler().postDelayed(nextPending.timeoutRunnable, STARTUP_TIMER_ACK_TIMEOUT_MS);
    }

    private void consumePendingStartupTimerOnCreate() {
        PendingStartupTimer pending;
        synchronized (STARTUP_TIMER_LOCK) {
            pending = sPendingStartupTimer;
            sPendingStartupTimer = null;
            if (pending != null) {
                if (pending.completed) return;
                pending.completed = true;
            }
        }
        if (pending != null) {
            if (pending.timeoutRunnable != null) {
                getMainHandler().removeCallbacks(pending.timeoutRunnable);
            }
            applySleepTimerOnMain(pending.durationSec, pending.stopAfterTrack);
            if (pending.ack != null) {
                pending.ack.onResult(true, sleepTimerEndAt, stopAfterCurrentTrack);
            }
        }
    }

    public static boolean isServiceActiveOrStarting() {
        return sInstance != null || sServiceStarting.get();
    }

    public static MusicPlaybackService getInstance() {
        return sInstance;
    }

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService artPool = Executors.newSingleThreadExecutor();
    // 严格隔离「快速直链解析/紧急切歌池」与「大文件预下载池」，杜绝 30MB 预下载堵死曲终切歌
    private final ExecutorService resolvePool = Executors.newFixedThreadPool(3);
    private final ExecutorService prefetchDownloadPool = Executors.newSingleThreadExecutor();
    private final ExecutorService autoCachePool = Executors.newSingleThreadExecutor();
    private final Random shuffleRng = new Random();

    private ExoPlayer exoPlayer;
    private MediaSession mediaSession;
    private PowerManager powerManager;
    private PowerManager.WakeLock transitionWakeLock;
    private PowerManager.WakeLock prefetchWakeLock;
    private DesktopLyricOverlay desktopLyric;
    private MusicCacheStore cacheStore;
    private NativeLxEngine nativeLxEngine;

    private final List<QueueTrackItem> nativeQueue = new ArrayList<>();
    // 与前端共享同步的 Fisher-Yates 真洗牌牌堆（受 nativeQueue 锁保护）；
    // nativeShuffleHistory / nativeShuffleRedo 跨轮保存真实已听历史（M19），pendingNextRound 用于轮末预取时保留本轮历史
    private static final int MAX_SHUFFLE_HISTORY = 100;
    private final List<String> nativeShuffleOrder = new ArrayList<>();
    private final List<String> nativeShuffleHistory = new ArrayList<>();
    private final List<String> nativeShuffleRedo = new ArrayList<>();
    private List<String> pendingNextRoundShuffleOrder = null;
    private volatile String loopMode = "list";
    private volatile String preferredQuality = "320k";
    private volatile boolean autoCacheEnabled = true;
    private volatile String lxSourceId = "";
    private volatile String lxScriptCode = "";
    private long loadedContextRev = -1L;
    private volatile PreloadedStream jsPreloadedNext = null;
    private volatile PreloadedStream nativeResolvedNext = null;
    private volatile boolean appVisible = true;

    private QueueTrackItem queuedNextTrack = null;
    private boolean queuedNextFromLocal = false;
    private long queuedNextForGen = 0L;
    private long queuedNextForPrefetchGen = 0L;
    private String inflightPrefetchTrackId = "";
    private long inflightPrefetchForGen = 0L;
    private long inflightPrefetchForPGen = 0L;
    // 独立预取代次：队列变更 / 音源脚本热更新时递增，立即作废在途预取结果而不误伤主切歌链路
    private volatile long prefetchGen = 0L;
    private volatile String lastBackgroundDiagnostic = "idle";
    private volatile String lastErrorMessage = "";

    private volatile String currentTrackId = "";
    private String currentTitle = "极光睡眠 · 自由音乐";
    private String currentArtist = "";
    private String currentCoverUrl = "";
    private String currentStreamUrl = "";
    private Map<String, String> currentStreamHeaders = Collections.emptyMap();
    private String currentStreamExt = "mp3";
    private boolean currentPlayedFromLocal = false;
    private Bitmap currentAlbumArt = null;
    private long coverLoadSeq = 0L;
    private volatile String status = "idle"; // idle | loading | playing | paused | error
    private volatile int durationMs = 0;
    private volatile int lastKnownPositionMs = 0;
    private float baseVolume = 0.85f;
    private volatile long sleepTimerEndAt = 0L;
    private volatile long sleepTimerEndElapsedMs = 0L;
    private volatile boolean stopAfterCurrentTrack = false;
    private volatile boolean serviceDestroyed = false;
    private boolean isForeground = false;
    private long lastJsPlaySeq = 0L;
    private long nativePlaybackGen = 0L;
    private volatile boolean pendingTrackSyncOnResume = false;
    private boolean desiredPlaying = false;
    private boolean currentTrackRetried = false;
    private int consecutiveAutoErrors = 0;
    private long pendingPetBubbleUntilMs = 0L;
    private int tickCounter = 0;

    private final Runnable prefetchNextRunnable = this::prefetchNextTrackInBackground;
    private final Runnable autoCacheCurrentRunnable = this::autoCacheCurrentTrackInBackground;
    private final Runnable sleepTimerDeadlineRunnable = () -> stopIfSleepTimerExpired(false);

    /**
     * M02 统一单调睡眠定时截止判定：
     * - 自动链路（ticker/曲终/切歌/缓冲就绪/无缝接力/容错兜底）跨过截止点时一律停播、清预挂并发出单次 sleepTimerEnded；
     * - 用户到期后明确手动触发播放/续播/手动切歌时仅清理过期标记并放行。
     */
    private boolean stopIfSleepTimerExpired(boolean fromManualAction) {
        long deadline = sleepTimerEndElapsedMs;
        if (!MusicPlayerLogic.isSleepTimerExpired(deadline, android.os.SystemClock.elapsedRealtime())) {
            return false;
        }
        handler.removeCallbacks(sleepTimerDeadlineRunnable);
        sleepTimerEndElapsedMs = 0L;
        sleepTimerEndAt = 0L;
        if (fromManualAction) {
            return false;
        }
        nativePlaybackGen++;
        clearQueuedNextItems();
        pauseInternal();
        emitAction("sleepTimerEnded");
        return true;
    }

    private void armPetBubble() {
        pendingPetBubbleUntilMs = android.os.SystemClock.elapsedRealtime() + 12_000L;
    }

    private boolean consumePetBubble() {
        boolean active = pendingPetBubbleUntilMs > 0L
                && android.os.SystemClock.elapsedRealtime() <= pendingPetBubbleUntilMs;
        pendingPetBubbleUntilMs = 0L;
        return active;
    }

    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            if (exoPlayer != null && "playing".equals(status)) {
                if (sleepTimerEndElapsedMs > 0L) {
                    long rem = sleepTimerEndElapsedMs - android.os.SystemClock.elapsedRealtime();
                    if (rem <= 0L) {
                        stopIfSleepTimerExpired(false);
                        return;
                    }
                    float fade = MusicPlayerLogic.computeFadeFactor(rem);
                    applyPlayerVolume(baseVolume * fade);
                }
                int exoDur = safeExoDurationMs();
                if (exoDur > 0 && exoDur != durationMs) {
                    durationMs = exoDur;
                    updateMetadata();
                }
                int posMs = getCurrentPositionMs();
                boolean interactive = powerManager == null || powerManager.isInteractive();
                boolean lyricActive = desktopLyric != null && desktopLyric.isAttached() && interactive;
                if (lyricActive) {
                    desktopLyric.updatePosition(posMs);
                }
                tickCounter++;
                if (!lyricActive || (tickCounter % 2 == 0)) {
                    if (appVisible) {
                        emitState(null);
                    }
                    updateMediaSessionState();
                }
                handler.postDelayed(this, lyricActive ? 250L : 500L);
            }
        }
    };

    private final Player.Listener playerListener = new Player.Listener() {
        @Override
        public void onPlaybackStateChanged(int playbackState) {
            if (exoPlayer == null) return;
            if (playbackState == Player.STATE_BUFFERING) {
                if (desiredPlaying && !"loading".equals(status)) {
                    status = "loading";
                    updateMediaSessionState();
                    if (appVisible) emitState(null);
                }
            } else if (playbackState == Player.STATE_READY) {
                durationMs = safeExoDurationMs();
                releaseTransitionWakeLock();
                if (exoPlayer.getPlayWhenReady()) {
                    if (stopIfSleepTimerExpired(false)) {
                        return;
                    }
                    consecutiveAutoErrors = 0;
                    lastErrorMessage = "";
                    status = "playing";
                    desiredPlaying = true;
                    if (desktopLyric != null) {
                        desktopLyric.setPlayingState(true, currentTitle, currentArtist);
                        desktopLyric.updatePosition(getCurrentPositionMs());
                    }
                    updateMetadata();
                    updateMediaSessionState();
                    promoteForeground();
                    if (appVisible) emitState(null);
                    syncPetSharedState(consumePetBubble() ? "started" : null);
                    handler.removeCallbacks(ticker);
                    handler.postDelayed(ticker, 250L);
                    scheduleNativePrefetchNext();
                    scheduleAutoCacheCurrent();
                } else {
                    if ("loading".equals(status) || "playing".equals(status)) {
                        status = "paused";
                        if (desktopLyric != null) desktopLyric.setPlayingState(false, currentTitle, currentArtist);
                        updateMetadata();
                        updateMediaSessionState();
                        promoteForeground();
                        emitState(null);
                        syncPetSharedState("paused");
                    }
                }
            } else if (playbackState == Player.STATE_ENDED) {
                // 曲终第一时间抓稳唤醒锁，防止 ExoPlayer 释放自身锁后 CPU 立即休眠
                acquireTransitionWakeLock();
                handler.removeCallbacks(ticker);
                handler.removeCallbacks(prefetchNextRunnable);
                handler.removeCallbacks(autoCacheCurrentRunnable);
                if (!desiredPlaying) {
                    releaseTransitionWakeLock();
                    return;
                }
                if (stopIfSleepTimerExpired(false)) {
                    return;
                }
                if (stopAfterCurrentTrack) {
                    stopAfterCurrentTrack = false;
                    releaseTransitionWakeLock();
                    nativePlaybackGen++;
                    clearQueuedNextItems();
                    pauseInternal();
                    emitAction("sleepTimerEnded");
                    return;
                }
                status = "loading";
                pendingPetBubbleUntilMs = 0L;
                if (desktopLyric != null) desktopLyric.setPlayingState(false, currentTitle, currentArtist);
                updateMediaSessionState();
                if (appVisible) emitState(null);
                syncPetSharedState(null);
                advanceQueueNatively(true, true);
            }
        }

        @Override
        public void onIsPlayingChanged(boolean isPlaying) {
            if (exoPlayer == null) return;
            int st = exoPlayer.getPlaybackState();
            if (isPlaying) {
                consecutiveAutoErrors = 0;
                lastErrorMessage = "";
                status = "playing";
                desiredPlaying = true;
                durationMs = safeExoDurationMs();
                releaseTransitionWakeLock();
                if (desktopLyric != null) {
                    desktopLyric.setPlayingState(true, currentTitle, currentArtist);
                    desktopLyric.updatePosition(getCurrentPositionMs());
                }
                updateMediaSessionState();
                promoteForeground();
                if (appVisible) emitState(null);
                handler.removeCallbacks(ticker);
                handler.postDelayed(ticker, 250L);
                if (queuedNextTrack == null) scheduleNativePrefetchNext();
            } else if (st == Player.STATE_READY && !exoPlayer.getPlayWhenReady()) {
                // 系统焦点丢失或拔出耳机导致 ExoPlayer 主动暂停
                desiredPlaying = false;
                handler.removeCallbacks(ticker);
                handler.removeCallbacks(prefetchNextRunnable);
                handler.removeCallbacks(autoCacheCurrentRunnable);
                if (!"paused".equals(status) && !"idle".equals(status)) {
                    status = "paused";
                    if (desktopLyric != null) desktopLyric.setPlayingState(false, currentTitle, currentArtist);
                    updateMediaSessionState();
                    promoteForeground();
                    emitState(null);
                    syncPetSharedState("paused");
                }
            }
        }

        @Override
        public void onMediaItemTransition(MediaItem mediaItem, int reason) {
            if (mediaItem == null || exoPlayer == null) return;
            // setMediaSource 触发的是 PLAYLIST_CHANGED，此处仅响应真正的曲终自动接力与手动跳项
            if (reason != Player.MEDIA_ITEM_TRANSITION_REASON_AUTO
                    && reason != Player.MEDIA_ITEM_TRANSITION_REASON_SEEK) {
                return;
            }
            if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO && stopAfterCurrentTrack) {
                stopAfterCurrentTrack = false;
                nativePlaybackGen++;
                clearQueuedNextItems();
                pauseInternal();
                emitAction("sleepTimerEnded");
                return;
            }
            ActiveMediaMeta meta = extractMeta(mediaItem);
            if (meta == null || meta.track == null || meta.track.id.isEmpty()) return;
            onSeamlessExoTrackTransition(meta);
        }

        @Override
        public void onPlayerError(PlaybackException error) {
            handleExoPlaybackError(error);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        sInstance = this;
        sServiceStarting.set(false);
        powerManager = (PowerManager) getSystemService(Context.POWER_SERVICE);
        cacheStore = new MusicCacheStore(this);
        nativeLxEngine = new NativeLxEngine();
        loadPersistedPlaybackContext();
        if (lxScriptCode != null && !lxScriptCode.isEmpty()) {
            nativeLxEngine.prewarmAsync(lxScriptCode);
        }
        appVisible = sHostAppVisible;
        initExoPlayer();
        desktopLyric = new DesktopLyricOverlay(this, new DesktopLyricOverlay.Listener() {
            @Override
            public void onControlAction(String action) {
                if ("toggle".equals(action)) {
                    if ("playing".equals(status) || ("loading".equals(status) && desiredPlaying)) pauseInternal();
                    else resumeInternal();
                } else if ("next".equals(action)) {
                    skipToNextOrAdvance();
                } else if ("prev".equals(action)) {
                    advanceQueueNatively(false, false);
                }
            }

            @Override
            public void onConfigChanged(boolean enabled, boolean locked, boolean twoLines, String style, int fontSp, boolean showTrans) {
                if (isForeground) promoteForeground();
                Callback cb = sCallback;
                if (cb != null) {
                    cb.onDesktopLyricChanged(enabled, locked, twoLines, style, fontSp, showTrans);
                }
            }
        });
        desktopLyric.setAppInForeground(appVisible);
        ensureChannel();
        initMediaSession();
        consumePendingStartupTimerOnCreate();
    }

    private void initExoPlayer() {
        AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                .build();
        exoPlayer = new ExoPlayer.Builder(this)
                .setAudioAttributes(attrs, true)
                .setHandleAudioBecomingNoisy(true)
                .setWakeMode(C.WAKE_MODE_NETWORK)
                .build();
        exoPlayer.addListener(playerListener);
    }

    @Override
    public void onDestroy() {
        serviceDestroyed = true;
        handler.removeCallbacks(ticker);
        handler.removeCallbacks(prefetchNextRunnable);
        handler.removeCallbacks(autoCacheCurrentRunnable);
        handler.removeCallbacks(sleepTimerDeadlineRunnable);
        sleepTimerEndElapsedMs = 0L;
        sleepTimerEndAt = 0L;
        stopAfterCurrentTrack = false;
        releaseTransitionWakeLock();
        releasePrefetchWakeLock();
        artPool.shutdownNow();
        resolvePool.shutdownNow();
        prefetchDownloadPool.shutdownNow();
        autoCachePool.shutdownNow();
        if (nativeLxEngine != null) {
            nativeLxEngine.close();
            nativeLxEngine = null;
        }
        if (desktopLyric != null) {
            desktopLyric.destroy();
            desktopLyric = null;
        }
        if (exoPlayer != null) {
            try {
                exoPlayer.removeListener(playerListener);
                exoPlayer.release();
            } catch (Exception ignored) {
                /* ignore */
            }
            exoPlayer = null;
        }
        status = "idle";
        currentTrackId = "";
        syncPetSharedState(null);
        if (mediaSession != null) {
            mediaSession.setActive(false);
            mediaSession.release();
            mediaSession = null;
        }
        sInstance = null;
        sServiceStarting.set(false);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || intent.getAction() == null) return START_NOT_STICKY;
        String action = intent.getAction();
        switch (action) {
            case ACTION_PLAY: {
                long playSeq = intent.getLongExtra("playSeq", 0L);
                if (playSeq > 0L && playSeq < lastJsPlaySeq) {
                    break;
                }
                if (playSeq > lastJsPlaySeq) {
                    lastJsPlaySeq = playSeq;
                }
                nativePlaybackGen++;
                pendingTrackSyncOnResume = false;
                consecutiveAutoErrors = 0;
                currentTrackRetried = false;
                String trackId = intent.getStringExtra("trackId");
                String title = intent.getStringExtra("title");
                String artist = intent.getStringExtra("artist");
                String url = intent.getStringExtra("url");
                String coverUrl = intent.getStringExtra("coverUrl");
                String cachedPath = intent.getStringExtra("cachedPath");
                int startPositionMs = Math.max(0, intent.getIntExtra("startPositionMs", 0));
                @SuppressWarnings("unchecked")
                HashMap<String, String> headers = (HashMap<String, String>) intent.getSerializableExtra("headers");
                startPlayback(trackId, title, artist, url, coverUrl, cachedPath, headers, false, startPositionMs);
                break;
            }
            case ACTION_TOGGLE:
                if ("playing".equals(status) || ("loading".equals(status) && desiredPlaying)) pauseInternal();
                else resumeInternal();
                break;
            case ACTION_PAUSE:
                pauseInternal();
                break;
            case ACTION_RESUME:
                resumeInternal();
                break;
            case ACTION_SEEK:
                seekInternal(intent.getIntExtra("positionMs", 0));
                break;
            case ACTION_SET_VOLUME:
                baseVolume = Math.max(0f, Math.min(1f, intent.getFloatExtra("volume", 0.85f)));
                applyPlayerVolume(baseVolume);
                break;
            case ACTION_SET_TIMER: {
                int sec = intent.getIntExtra("durationSec", 0);
                boolean stopAfter = intent.getBooleanExtra("stopAfterCurrentTrack", false);
                applySleepTimerOnMain(sec, stopAfter);
                break;
            }
            case ACTION_SET_LYRICS: {
                String trackId = intent.getStringExtra("trackId");
                String lyricsJson = intent.getStringExtra("lyricsJson");
                long offsetMs = intent.getLongExtra("offsetMs", 0L);
                if (desktopLyric != null && (trackId == null || trackId.isEmpty() || trackId.equals(currentTrackId))) {
                    desktopLyric.setLyrics(parseLyricsJson(lyricsJson), offsetMs);
                    desktopLyric.updatePosition(getCurrentPositionMs());
                }
                break;
            }
            case ACTION_SET_LYRIC_OFFSET: {
                long offsetMs = intent.getLongExtra("offsetMs", 0L);
                if (desktopLyric != null) {
                    desktopLyric.setLyricOffsetMs(offsetMs);
                    desktopLyric.updatePosition(getCurrentPositionMs());
                }
                break;
            }
            case ACTION_SET_DESKTOP_LYRIC_CONFIG: {
                if (desktopLyric != null) {
                    Boolean en = intent.hasExtra("enabled") ? intent.getBooleanExtra("enabled", false) : null;
                    Boolean lk = intent.hasExtra("locked") ? intent.getBooleanExtra("locked", false) : null;
                    Boolean tl = intent.hasExtra("twoLines") ? intent.getBooleanExtra("twoLines", true) : null;
                    String st = intent.getStringExtra("style");
                    Integer fs = intent.hasExtra("fontSp") ? intent.getIntExtra("fontSp", 17) : null;
                    Boolean tr = intent.hasExtra("showTranslation") ? intent.getBooleanExtra("showTranslation", true) : null;
                    String ac = intent.getStringExtra("accentHex");
                    desktopLyric.updateConfig(en, lk, tl, st, fs, tr, ac);
                    desktopLyric.updatePosition(getCurrentPositionMs());
                }
                break;
            }
            case ACTION_TOGGLE_LYRIC_LOCK: {
                if (desktopLyric != null) {
                    desktopLyric.toggleLocked();
                }
                break;
            }
            case ACTION_APP_VISIBILITY: {
                boolean visible = intent.getBooleanExtra("appVisible", true);
                sHostAppVisible = visible;
                appVisible = visible;
                if (desktopLyric != null) {
                    desktopLyric.setAppInForeground(visible);
                    if (!visible && "playing".equals(status)) {
                        desktopLyric.updatePosition(getCurrentPositionMs());
                    }
                }
                if (visible && currentTrackId != null && !currentTrackId.isEmpty()) {
                    if (pendingTrackSyncOnResume) {
                        pendingTrackSyncOnResume = false;
                        emitTrackChanged(currentTrackId);
                    }
                    emitState("error".equals(status) && !lastErrorMessage.isEmpty() ? lastErrorMessage : null);
                }
                break;
            }
            case ACTION_SYNC_QUEUE: {
                boolean fromPrefs = intent.getBooleanExtra("fromPrefs", false);
                SharedPreferences sp = getSharedPreferences(SHARED_PREFS, Context.MODE_PRIVATE);
                String queueJson = fromPrefs ? sp.getString(K_MUSIC_QUEUE_JSON, "[]") : intent.getStringExtra("queueJson");
                String nextLoop = fromPrefs ? sp.getString(K_MUSIC_LOOP_MODE, loopMode) : intent.getStringExtra("loopMode");
                String nextQuality = fromPrefs ? sp.getString(K_MUSIC_QUALITY, preferredQuality) : intent.getStringExtra("quality");
                String shuffleJson = fromPrefs ? sp.getString(K_MUSIC_SHUFFLE_ORDER, "") : intent.getStringExtra("shuffleOrderJson");
                if (fromPrefs) {
                    autoCacheEnabled = sp.getBoolean(K_MUSIC_AUTO_CACHE, autoCacheEnabled);
                    loadedContextRev = sp.getLong(K_MUSIC_CONTEXT_REV, loadedContextRev);
                } else if (intent.hasExtra("autoCache")) {
                    autoCacheEnabled = intent.getBooleanExtra("autoCache", true);
                }
                jsPreloadedNext = null;
                nativeResolvedNext = null;
                applySyncedQueue(queueJson, nextLoop, nextQuality, shuffleJson, !fromPrefs);
                if (fromPrefs) {
                    // M09：无论播放中或暂停态，队列/循环模式/音质变更一律同步清掉旧预挂槽，避免恢复后播已删曲目
                    clearQueuedNextItems();
                    if (desiredPlaying && ("playing".equals(status) || "loading".equals(status))) {
                        scheduleNativePrefetchNext();
                    }
                }
                break;
            }
            case ACTION_SYNC_LX_SCRIPT: {
                boolean fromPrefs = intent.getBooleanExtra("fromPrefs", false);
                SharedPreferences sp = getSharedPreferences(SHARED_PREFS, Context.MODE_PRIVATE);
                String srcId = fromPrefs ? sp.getString(K_MUSIC_LX_SOURCE_ID, "") : intent.getStringExtra("sourceId");
                String code = fromPrefs ? sp.getString(K_MUSIC_LX_SCRIPT, "") : intent.getStringExtra("scriptCode");
                lxSourceId = srcId != null ? srcId : "";
                lxScriptCode = code != null ? code : "";
                jsPreloadedNext = null;
                nativeResolvedNext = null;
                if (!fromPrefs) {
                    sp.edit()
                            .putString(K_MUSIC_LX_SOURCE_ID, lxSourceId)
                            .putString(K_MUSIC_LX_SCRIPT, lxScriptCode)
                            .apply();
                } else {
                    loadedContextRev = sp.getLong(K_MUSIC_CONTEXT_REV, loadedContextRev);
                }
                if (nativeLxEngine != null) {
                    if (!lxScriptCode.isEmpty()) {
                        nativeLxEngine.prewarmAsync(lxScriptCode);
                    } else {
                        nativeLxEngine.reset();
                    }
                }
                // M09：脚本更新同样在暂停态立即清旧预挂槽
                clearQueuedNextItems();
                if (desiredPlaying && ("playing".equals(status) || "loading".equals(status))) {
                    scheduleNativePrefetchNext();
                }
                break;
            }
            case ACTION_PRELOAD_NEXT: {
                String preTrackId = intent.getStringExtra("trackId");
                String preUrl = MusicPlayerLogic.normalizeHttpsUrl(intent.getStringExtra("url"));
                String preExt = intent.getStringExtra("ext");
                @SuppressWarnings("unchecked")
                HashMap<String, String> preHeaders = (HashMap<String, String>) intent.getSerializableExtra("headers");
                if (preTrackId != null && !preTrackId.isEmpty() && preUrl != null) {
                    jsPreloadedNext = new PreloadedStream(
                            preTrackId,
                            preUrl,
                            preHeaders,
                            preExt,
                            System.currentTimeMillis() + PRELOADED_STREAM_TTL_MS
                    );
                    if (desiredPlaying
                            && ("playing".equals(status) || "loading".equals(status))
                            && (queuedNextTrack == null || !queuedNextFromLocal)) {
                        scheduleNativePrefetchNext(150L);
                    }
                }
                break;
            }
            case ACTION_SET_AUTO_CACHE: {
                autoCacheEnabled = intent.getBooleanExtra("enabled", true);
                getSharedPreferences(SHARED_PREFS, Context.MODE_PRIVATE).edit()
                        .putBoolean(K_MUSIC_AUTO_CACHE, autoCacheEnabled)
                        .apply();
                break;
            }
            case ACTION_NEXT:
                skipToNextOrAdvance();
                break;
            case ACTION_PREV:
                advanceQueueNatively(false, false);
                break;
            case ACTION_PET_TOGGLE_FAVORITES:
                handlePetToggleFavorites();
                break;
            case ACTION_PET_NEXT_TRACK:
                handlePetNextTrack();
                break;
            case ACTION_STOP:
                stopInternal();
                break;
            default:
                break;
        }
        return START_NOT_STICKY;
    }

    public int getCurrentPositionMs() {
        // Media3 ExoPlayer 严格限定在创建线程（主线程）访问；插件后台线程调用 getStatus() 时安全回读最近主线程快照
        if (Looper.myLooper() != Looper.getMainLooper()) {
            return lastKnownPositionMs;
        }
        try {
            int pos = exoPlayer != null ? (int) Math.max(0L, exoPlayer.getCurrentPosition()) : 0;
            lastKnownPositionMs = pos;
            return pos;
        } catch (Exception e) {
            return lastKnownPositionMs;
        }
    }

    private int safeExoDurationMs() {
        try {
            if (exoPlayer == null) return 0;
            long d = exoPlayer.getDuration();
            return (d != C.TIME_UNSET && d > 0L) ? (int) Math.min(Integer.MAX_VALUE, d) : 0;
        } catch (Exception e) {
            return 0;
        }
    }

    public int getDurationMs() { return durationMs; }
    public String getStatus() { return status; }
    public String getCurrentTrackId() { return currentTrackId; }
    public String getLoopMode() { return loopMode; }
    public long getSleepTimerEndAt() {
        if (sleepTimerEndElapsedMs <= 0L) return 0L;
        if (MusicPlayerLogic.isSleepTimerExpired(sleepTimerEndElapsedMs, android.os.SystemClock.elapsedRealtime())) {
            return 0L;
        }
        return sleepTimerEndAt;
    }
    public boolean isStopAfterCurrentTrack() { return stopAfterCurrentTrack; }

    private void applySleepTimerOnMain(int sec, boolean stopAfter) {
        handler.removeCallbacks(sleepTimerDeadlineRunnable);
        if (stopAfter) {
            sleepTimerEndAt = 0L;
            sleepTimerEndElapsedMs = 0L;
            stopAfterCurrentTrack = true;
            clearQueuedNextItems();
        } else if (sec > 0) {
            stopAfterCurrentTrack = false;
            long durMs = sec * 1000L;
            sleepTimerEndAt = System.currentTimeMillis() + durMs;
            sleepTimerEndElapsedMs = android.os.SystemClock.elapsedRealtime() + durMs;
            handler.postDelayed(sleepTimerDeadlineRunnable, durMs);
        } else {
            stopAfterCurrentTrack = false;
            sleepTimerEndAt = 0L;
            sleepTimerEndElapsedMs = 0L;
        }
        applyPlayerVolume(baseVolume);
        emitState(null);
        if (!stopAfterCurrentTrack
                && desiredPlaying
                && ("playing".equals(status) || "loading".equals(status))
                && queuedNextTrack == null) {
            scheduleNativePrefetchNext();
        }
    }

    /** M06：在主线程真实落地助眠定时任务后再回执结果，服务销毁或空闲无曲目时拒绝假成功 */
    public void setSleepTimerWithAck(int durationSec, boolean stopAfterTrack, SleepTimerAck ack) {
        final int safeSec = Math.max(0, durationSec);
        final boolean clearing = safeSec <= 0 && !stopAfterTrack;
        boolean posted = handler.post(() -> {
            if (serviceDestroyed) {
                if (ack != null) ack.onResult(false, 0L, false);
                return;
            }
            if (!clearing && (currentTrackId == null || currentTrackId.isEmpty() || "idle".equals(status))) {
                if (ack != null) ack.onResult(false, 0L, false);
                return;
            }
            applySleepTimerOnMain(safeSec, stopAfterTrack);
            if (ack != null) {
                ack.onResult(true, sleepTimerEndAt, stopAfterCurrentTrack);
            }
        });
        if (!posted && ack != null) {
            ack.onResult(false, 0L, false);
        }
    }
    public DesktopLyricOverlay getDesktopLyric() { return desktopLyric; }
    public List<String> getShuffleOrderSnapshot() {
        synchronized (nativeQueue) {
            return new ArrayList<>(nativeShuffleOrder);
        }
    }
    public String getEngineDiagnostic() {
        String eng = nativeLxEngine != null ? nativeLxEngine.getLastDiagnostic() : "quickjs:null";
        String bg = lastBackgroundDiagnostic;
        return (bg != null && !bg.isEmpty() && !"idle".equals(bg)) ? (bg + " | " + eng) : eng;
    }

    public String getLastErrorMessage() {
        return lastErrorMessage != null ? lastErrorMessage : "";
    }

    private void startPlayback(
            String trackId,
            String title,
            String artist,
            String rawUrl,
            String coverUrl,
            String cachedPath,
            Map<String, String> rawHeaders
    ) {
        startPlayback(trackId, title, artist, rawUrl, coverUrl, cachedPath, rawHeaders, false, 0);
    }

    private void startPlayback(
            String trackId,
            String title,
            String artist,
            String rawUrl,
            String coverUrl,
            String cachedPath,
            Map<String, String> rawHeaders,
            boolean autoAdvance
    ) {
        startPlayback(trackId, title, artist, rawUrl, coverUrl, cachedPath, rawHeaders, autoAdvance, 0);
    }

    private void startPlayback(
            String trackId,
            String title,
            String artist,
            String rawUrl,
            String coverUrl,
            String cachedPath,
            Map<String, String> rawHeaders,
            boolean autoAdvance,
            int startPositionMs
    ) {
        if (stopIfSleepTimerExpired(!autoAdvance)) {
            releaseTransitionWakeLock();
            return;
        }
        if (exoPlayer == null) {
            initExoPlayer();
        }
        refreshPersistedContextIfStale();
        if (nativeLxEngine != null && lxScriptCode != null && !lxScriptCode.isEmpty()) {
            nativeLxEngine.prewarmAsync(lxScriptCode);
        }

        handler.removeCallbacks(ticker);
        handler.removeCallbacks(prefetchNextRunnable);
        handler.removeCallbacks(autoCacheCurrentRunnable);
        clearQueuedNextItems();

        String nextTrackId = trackId != null ? trackId : "";
        String prevTrackId = currentTrackId;
        boolean trackChanged = !nextTrackId.equals(currentTrackId);
        if (trackChanged) {
            // 切至新曲目时立即作废已消费或过时的预解析缓存，杜绝熄屏后反复命中旧预载曲目
            jsPreloadedNext = null;
            nativeResolvedNext = null;
            promotePendingShuffleRoundIfMatched(nextTrackId);
            if (!autoAdvance) {
                synchronized (nativeQueue) {
                    recordShuffleHistoryLocked(prevTrackId);
                    nativeShuffleRedo.clear();
                }
            }
        }
        currentTrackId = nextTrackId;
        currentTitle = (title != null && !title.isEmpty()) ? title : "自由音乐";
        currentArtist = artist != null ? artist : "";
        currentStreamUrl = "";
        currentStreamHeaders = Collections.emptyMap();
        currentStreamExt = "mp3";
        currentPlayedFromLocal = false;
        durationMs = 0;
        lastKnownPositionMs = Math.max(0, startPositionMs);
        desiredPlaying = true;
        lastErrorMessage = "";
        status = "loading";

        if (trackChanged) {
            currentAlbumArt = null;
            currentCoverUrl = "";
            if (desktopLyric != null) {
                desktopLyric.setLyrics(Collections.emptyList(), 0L);
            }
        }
        if (desktopLyric != null) {
            desktopLyric.setPlayingState(false, currentTitle, currentArtist);
        }

        updateMetadata();
        promoteForeground();
        if (appVisible) emitState(null);
        loadAlbumArtAsync(coverUrl);

        try {
            File localFile = (cachedPath != null && !cachedPath.isEmpty()) ? new File(cachedPath) : null;
            if ((localFile == null || !localFile.isFile() || localFile.length() <= 0) && cacheStore != null && !nextTrackId.isEmpty()) {
                File hit = cacheStore.findCachedFile(nextTrackId);
                if (hit == null) hit = cacheStore.findPrefetchedFile(nextTrackId);
                if (hit != null && hit.isFile() && hit.length() > 0) localFile = hit;
            }

            QueueTrackItem metaTrack = findQueueTrackById(nextTrackId);
            if (metaTrack == null) {
                metaTrack = new QueueTrackItem(nextTrackId, "", "", "", currentTitle, currentArtist, "", coverUrl, null);
            }

            MediaSource source;
            if (localFile != null && localFile.isFile() && localFile.length() > 0) {
                currentPlayedFromLocal = true;
                loadLocalOfflineLyricsForDesktop(currentTrackId);
                source = buildMediaSource(metaTrack, localFile.getAbsolutePath(), "", Collections.emptyMap(), "mp3");
            } else {
                String safeUrl = MusicPlayerLogic.normalizeHttpsUrl(rawUrl);
                if (safeUrl == null) {
                    releaseTransitionWakeLock();
                    status = "error";
                    lastErrorMessage = "音频地址不是有效的 HTTPS 链接";
                    emitState(lastErrorMessage);
                    return;
                }
                Map<String, String> headers = MusicPlayerLogic.sanitizeHeaders(rawHeaders);
                currentStreamUrl = safeUrl;
                currentStreamHeaders = headers;
                currentStreamExt = inferExtFromUrl(safeUrl, preferredQuality);
                source = buildMediaSource(metaTrack, null, safeUrl, headers, currentStreamExt);
            }

            exoPlayer.setMediaSource(source);
            if (startPositionMs > 0) {
                exoPlayer.seekTo(startPositionMs);
            }
            exoPlayer.setVolume(baseVolume);
            exoPlayer.prepare();
            exoPlayer.setPlayWhenReady(true);
        } catch (Exception e) {
            releaseTransitionWakeLock();
            status = "error";
            lastErrorMessage = "播放器初始化失败: " + e.getMessage();
            emitState(lastErrorMessage);
        }
    }

    private MediaSource buildMediaSource(
            QueueTrackItem track,
            String localPath,
            String safeUrl,
            Map<String, String> headers,
            String ext
    ) {
        boolean isLocal = localPath != null && !localPath.isEmpty();
        Uri uri = isLocal ? Uri.fromFile(new File(localPath)) : Uri.parse(safeUrl);
        ActiveMediaMeta meta = new ActiveMediaMeta(track, isLocal ? "" : safeUrl, headers, ext, isLocal);
        MediaItem item = new MediaItem.Builder()
                .setUri(uri)
                .setMediaId(track.id)
                .setTag(meta)
                .build();
        if (isLocal) {
            DefaultDataSource.Factory fileFactory = new DefaultDataSource.Factory(getApplicationContext());
            return new ProgressiveMediaSource.Factory(fileFactory).createMediaSource(item);
        }
        // R04：初始直链已归一化为 HTTPS，禁止 HTTPS -> HTTP 降级跳转（同协议 HTTPS -> HTTPS 重定向不受影响）
        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
                .setUserAgent(DEFAULT_UA)
                .setAllowCrossProtocolRedirects(false)
                .setConnectTimeoutMs(12_000)
                .setReadTimeoutMs(15_000);
        if (headers != null && !headers.isEmpty()) {
            httpFactory.setDefaultRequestProperties(headers);
        }
        return new ProgressiveMediaSource.Factory(httpFactory).createMediaSource(item);
    }

    private static ActiveMediaMeta extractMeta(MediaItem item) {
        if (item == null || item.localConfiguration == null) return null;
        Object tag = item.localConfiguration.tag;
        return tag instanceof ActiveMediaMeta ? (ActiveMediaMeta) tag : null;
    }

    /** ExoPlayer 自动/手动无缝切换至队列下一首 MediaItem 时 0ms 同步元数据并预备再下一首 */
    private void onSeamlessExoTrackTransition(ActiveMediaMeta meta) {
        // M02：无缝切歌跨过睡眠截止点时立刻停播，严禁清零截止时间继续整夜播放
        if (stopIfSleepTimerExpired(false)) {
            return;
        }
        QueueTrackItem nextTrack = meta.track;
        String prevTrackId = currentTrackId;
        if (exoPlayer != null) {
            int curIdx = exoPlayer.getCurrentMediaItemIndex();
            if (curIdx > 0) {
                try {
                    exoPlayer.removeMediaItems(0, curIdx);
                } catch (Exception ignored) {
                    /* ignore */
                }
            }
        }
        queuedNextTrack = null;
        queuedNextFromLocal = false;
        queuedNextForGen = 0L;
        queuedNextForPrefetchGen = 0L;
        inflightPrefetchTrackId = "";
        inflightPrefetchForGen = 0L;
        inflightPrefetchForPGen = 0L;
        jsPreloadedNext = null;
        nativeResolvedNext = null;
        prefetchGen++;
        nativePlaybackGen++;
        currentTrackRetried = false;
        consecutiveAutoErrors = 0;
        lastErrorMessage = "";
        lastBackgroundDiagnostic = meta.fromLocalFile
                ? ("seamless:local:" + nextTrack.id)
                : ("seamless:url:" + nextTrack.id);
        if (!appVisible) pendingTrackSyncOnResume = true;

        promotePendingShuffleRoundIfMatched(nextTrack.id);
        if (!nextTrack.id.equals(prevTrackId)) {
            synchronized (nativeQueue) {
                recordShuffleHistoryLocked(prevTrackId);
                nativeShuffleRedo.clear();
            }
        }
        currentTrackId = nextTrack.id;
        currentTitle = !nextTrack.title.isEmpty() ? nextTrack.title : "自由音乐";
        currentArtist = nextTrack.artist;
        currentStreamUrl = meta.streamUrl;
        currentStreamHeaders = meta.headers;
        currentStreamExt = meta.ext;
        currentPlayedFromLocal = meta.fromLocalFile;
        currentAlbumArt = null;
        currentCoverUrl = "";
        desiredPlaying = true;
        lastKnownPositionMs = 0;
        durationMs = safeExoDurationMs();
        status = (exoPlayer != null && exoPlayer.getPlaybackState() == Player.STATE_READY) ? "playing" : "loading";
        releaseTransitionWakeLock();

        if (desktopLyric != null) {
            desktopLyric.setLyrics(Collections.emptyList(), 0L);
            desktopLyric.setPlayingState(true, currentTitle, currentArtist);
            loadLocalOfflineLyricsForDesktop(currentTrackId);
            desktopLyric.updatePosition(getCurrentPositionMs());
        }

        updateMetadata();
        updateMediaSessionState();
        promoteForeground();
        loadAlbumArtAsync(nextTrack.coverUrl);
        syncPetSharedState(consumePetBubble() ? "started" : null);
        emitTrackChanged(currentTrackId);
        if (appVisible) emitState(null);

        handler.removeCallbacks(ticker);
        handler.postDelayed(ticker, 250L);
        scheduleNativePrefetchNext();
        scheduleAutoCacheCurrent();
    }

    /** 播放异常自愈：先区分是否属于预挂下一首报错（避免误把第 1 首从头重播），再重解重试 1 次，仍不可用则智能跳播/离线兜底 */
    private void handleExoPlaybackError(PlaybackException error) {
        handler.removeCallbacks(ticker);
        handler.removeCallbacks(prefetchNextRunnable);
        handler.removeCallbacks(autoCacheCurrentRunnable);
        final QueueTrackItem prevQueuedNext = queuedNextTrack;
        final boolean prevQueuedLocal = queuedNextFromLocal;
        final int curItemIdx = exoPlayer != null ? exoPlayer.getCurrentMediaItemIndex() : 0;
        final int errCode = error != null ? error.errorCode : 0;
        pendingPetBubbleUntilMs = 0L;

        if (!desiredPlaying) {
            clearQueuedNextItems();
            releaseTransitionWakeLock();
            releasePrefetchWakeLock();
            return;
        }
        if (stopIfSleepTimerExpired(false)) {
            return;
        }

        // 情形 A：ExoPlayer 正在播本地第 1 首，后台预缓冲第 2 首远程直链出错（例如直链过期 403/网络抖动）→ 绝不重播第 1 首！
        if (curItemIdx == 0
                && currentPlayedFromLocal
                && prevQueuedNext != null
                && !prevQueuedLocal
                && MusicPlayerLogic.isRemoteNetworkExoErrorCode(errCode)) {
            lastBackgroundDiagnostic = "exo_next_prebuf_err:" + (error != null ? error.getErrorCodeName() : errCode);
            clearQueuedNextItems();
            PreloadedStream pre = jsPreloadedNext;
            if (pre != null && prevQueuedNext.id.equals(pre.trackId)) jsPreloadedNext = null;
            PreloadedStream nat = nativeResolvedNext;
            if (nat != null && prevQueuedNext.id.equals(nat.trackId)) nativeResolvedNext = null;

            boolean nearEnd = durationMs > 0 && lastKnownPositionMs >= Math.max(0, durationMs - 4000);
            if (nearEnd) {
                advanceQueueNatively(true, true);
                return;
            }
            if (exoPlayer != null && exoPlayer.getMediaItemCount() > 0) {
                try {
                    exoPlayer.prepare();
                    if (lastKnownPositionMs > 0) exoPlayer.seekTo(lastKnownPositionMs);
                    exoPlayer.setPlayWhenReady(true);
                    scheduleNativePrefetchNext(1200L);
                    return;
                } catch (Exception ignored) {
                    /* 回落正常错误处理 */
                }
            }
        }

        clearQueuedNextItems();

        // 情形 B：ExoPlayer 已步进到索引 1（第 2 首）但在 onMediaItemTransition 触发前就报错 → 将重试目标对准第 2 首而非第 1 首
        if (curItemIdx > 0 && prevQueuedNext != null && !prevQueuedNext.id.isEmpty()
                && !prevQueuedNext.id.equals(currentTrackId)) {
            promotePendingShuffleRoundIfMatched(prevQueuedNext.id);
            currentTrackId = prevQueuedNext.id;
            currentTitle = !prevQueuedNext.title.isEmpty() ? prevQueuedNext.title : "自由音乐";
            currentArtist = prevQueuedNext.artist;
            currentPlayedFromLocal = prevQueuedLocal;
            currentTrackRetried = false;
            if (!appVisible) pendingTrackSyncOnResume = true;
            emitTrackChanged(currentTrackId);
        }

        // 1. 当前曲目首次失败：清除可能已损坏的临时预下载文件或过期预载直链，重新解析一次
        QueueTrackItem curItem = findQueueTrackById(currentTrackId);
        if (!currentTrackRetried && curItem != null) {
            currentTrackRetried = true;
            lastBackgroundDiagnostic = "exo_retry:" + (error != null ? error.getErrorCodeName() : "ERR");
            PreloadedStream pre = jsPreloadedNext;
            if (pre != null && curItem.id.equals(pre.trackId)) jsPreloadedNext = null;
            PreloadedStream nat = nativeResolvedNext;
            if (nat != null && curItem.id.equals(nat.trackId)) nativeResolvedNext = null;
            if (currentPlayedFromLocal && cacheStore != null) {
                File pref = cacheStore.findPrefetchedFile(curItem.id);
                if (pref != null) {
                    //noinspection ResultOfMethodCallIgnored
                    pref.delete();
                }
                // 仅在文件确实损坏/缺失/不可解码时清理永久离线缓存，防止焦点抖动或瞬态异常误删完好离线文件
                File perm = cacheStore.findCachedFile(curItem.id);
                if (perm == null || perm.length() < 4096 || MusicPlayerLogic.isCorruptLocalMediaErrorCode(errCode)) {
                    cacheStore.remove(curItem.id);
                }
            }
            acquireTransitionWakeLock();
            final long gen = ++nativePlaybackGen;
            status = "loading";
            if (appVisible) emitState(null);
            resolvePool.execute(() -> {
                ResolvedNativeSource fresh = resolveTrackSourceNatively(curItem, true);
                handler.post(() -> {
                    if (gen != nativePlaybackGen || !desiredPlaying) {
                        releaseTransitionWakeLock();
                        return;
                    }
                    if (stopIfSleepTimerExpired(false)) {
                        return;
                    }
                    if (fresh != null) {
                        startPlayback(
                                curItem.id,
                                curItem.title,
                                curItem.artist,
                                fresh.url,
                                curItem.coverUrl,
                                fresh.localPath,
                                fresh.headers,
                                true
                        );
                    } else {
                        skipAfterUnrecoverableError(error);
                    }
                });
            });
            return;
        }

        skipAfterUnrecoverableError(error);
    }

    private void skipAfterUnrecoverableError(PlaybackException error) {
        consecutiveAutoErrors++;
        int qSize;
        synchronized (nativeQueue) {
            qSize = nativeQueue.size();
        }
        if (desiredPlaying && qSize > 1 && consecutiveAutoErrors < MAX_CONSECUTIVE_AUTO_ERRORS) {
            advanceQueueNatively(true, true);
            return;
        }
        if (desiredPlaying && qSize > 1 && tryFallbackOfflineCachedTrack(currentTrackId)) {
            return;
        }
        releaseTransitionWakeLock();
        releasePrefetchWakeLock();
        status = "error";
        if (desktopLyric != null) desktopLyric.setPlayingState(false, currentTitle, currentArtist);
        updateMediaSessionState();
        promoteForeground();
        String code = error != null ? error.getErrorCodeName() : "UNKNOWN";
        lastBackgroundDiagnostic = "exo_fatal:" + code;
        lastErrorMessage = "音频流加载或解码失败 (" + code + ")";
        emitState(lastErrorMessage);
        syncPetSharedState(null);
    }

    private void clearQueuedNextItems() {
        clearQueuedNextItems(true);
    }

    private void clearQueuedNextItems(boolean bumpPrefetchGen) {
        queuedNextTrack = null;
        queuedNextFromLocal = false;
        queuedNextForGen = 0L;
        queuedNextForPrefetchGen = 0L;
        if (bumpPrefetchGen) {
            prefetchGen++;
            inflightPrefetchTrackId = "";
            inflightPrefetchForGen = 0L;
            inflightPrefetchForPGen = 0L;
        }
        if (exoPlayer != null) {
            try {
                int curIdx = exoPlayer.getCurrentMediaItemIndex();
                int count = exoPlayer.getMediaItemCount();
                if (curIdx >= 0 && count > curIdx + 1) {
                    exoPlayer.removeMediaItems(curIdx + 1, count);
                }
            } catch (Exception ignored) {
                /* ignore */
            }
        }
    }

    private void skipToNextOrAdvance() {
        if (sleepTimerEndAt > 0L && System.currentTimeMillis() >= sleepTimerEndAt) {
            sleepTimerEndAt = 0L;
        }
        int qSize;
        synchronized (nativeQueue) {
            qSize = nativeQueue.size();
        }
        // 单曲循环下 queuedNextTrack 预挂的是当前曲目（专供曲终自动重播）；用户主动点「下一首」必须绕过并推进队列
        boolean canUseQueued = exoPlayer != null
                && queuedNextTrack != null
                && exoPlayer.hasNextMediaItem()
                && !("single".equalsIgnoreCase(loopMode) && qSize > 1)
                && !(queuedNextTrack.id.equals(currentTrackId) && qSize > 1);
        if (canUseQueued) {
            try {
                desiredPlaying = true;
                applyPlayerVolume(baseVolume);
                exoPlayer.seekToNextMediaItem();
                exoPlayer.play();
                return;
            } catch (Exception ignored) {
                /* 回退标准原生解析切歌 */
            }
        }
        advanceQueueNatively(false, true);
    }

    private void loadAlbumArtAsync(String rawCoverUrl) {
        String safeUrl = MusicPlayerLogic.normalizeHttpsUrl(rawCoverUrl);
        if (safeUrl == null || safeUrl.equals(currentCoverUrl)) return;
        currentCoverUrl = safeUrl;
        final long seq = ++coverLoadSeq;
        artPool.execute(() -> {
            Bitmap bmp = fetchSafeAlbumArt(safeUrl);
            if (bmp == null) return;
            handler.post(() -> {
                if (seq != coverLoadSeq) return;
                currentAlbumArt = bmp;
                updateMetadata();
                if (isForeground) promoteForeground();
            });
        });
    }

    private Bitmap fetchSafeAlbumArt(String startUrl) {
        String url = startUrl;
        for (int hop = 0; hop <= 3; hop++) {
            HttpURLConnection conn = null;
            try {
                URL u = new URL(url);
                conn = (HttpURLConnection) u.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(6000);
                conn.setReadTimeout(8000);
                conn.setRequestProperty("User-Agent", DEFAULT_UA);
                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    if (loc == null || loc.isEmpty()) return null;
                    String next = MusicPlayerLogic.normalizeHttpsUrl(new URL(u, loc).toString());
                    if (next == null) return null;
                    url = next;
                    continue;
                }
                if (code < 200 || code >= 300) return null;
                byte[] bytes;
                try (InputStream is = conn.getInputStream(); ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                    byte[] buf = new byte[8192];
                    int total = 0;
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        total += n;
                        if (total > MAX_COVER_BYTES) return null;
                        bos.write(buf, 0, n);
                    }
                    bytes = bos.toByteArray();
                }
                BitmapFactory.Options bounds = new BitmapFactory.Options();
                bounds.inJustDecodeBounds = true;
                BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
                int maxDim = Math.max(bounds.outWidth, bounds.outHeight);
                int sample = 1;
                while (maxDim / sample > 256) sample *= 2;
                BitmapFactory.Options opts = new BitmapFactory.Options();
                opts.inSampleSize = sample;
                return BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
            } catch (Exception ignored) {
                return null;
            } finally {
                if (conn != null) conn.disconnect();
            }
        }
        return null;
    }

    private List<MusicPlayerLogic.LyricEntry> parseLyricsJson(String raw) {
        if (raw == null || raw.trim().isEmpty()) return Collections.emptyList();
        try {
            JSONArray arr = new JSONArray(raw);
            List<MusicPlayerLogic.LyricEntry> out = new ArrayList<>(arr.length());
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                long timeMs = o.optLong("t", -1L);
                String text = o.optString("x", "");
                String trans = o.optString("tr", "");
                if (!text.isEmpty()) {
                    out.add(new MusicPlayerLogic.LyricEntry(timeMs, text, trans));
                }
            }
            return out;
        } catch (Exception ignored) {
            return Collections.emptyList();
        }
    }

    private void pauseInternal() {
        desiredPlaying = false;
        pendingPetBubbleUntilMs = 0L;
        handler.removeCallbacks(ticker);
        handler.removeCallbacks(prefetchNextRunnable);
        handler.removeCallbacks(autoCacheCurrentRunnable);
        releaseTransitionWakeLock();
        releasePrefetchWakeLock();
        if (exoPlayer != null) {
            try {
                getCurrentPositionMs();
                exoPlayer.pause();
            } catch (Exception ignored) {
                /* ignore */
            }
        }
        if (desktopLyric != null) {
            desktopLyric.setPlayingState(false, currentTitle, currentArtist);
        }
        if ("playing".equals(status) || "loading".equals(status)) {
            status = "paused";
            updateMediaSessionState();
            promoteForeground();
            emitState(null);
            syncPetSharedState("paused");
        }
    }

    private void resumeInternal() {
        if (exoPlayer == null) return;
        stopIfSleepTimerExpired(true);
        desiredPlaying = true;
        lastErrorMessage = "";
        try {
            applyPlayerVolume(baseVolume);
            if (exoPlayer.getPlaybackState() == Player.STATE_IDLE && exoPlayer.getMediaItemCount() > 0) {
                exoPlayer.prepare();
            }
            exoPlayer.play();
            status = exoPlayer.getPlaybackState() == Player.STATE_READY ? "playing" : "loading";
            if (desktopLyric != null) {
                desktopLyric.setPlayingState("playing".equals(status), currentTitle, currentArtist);
                desktopLyric.updatePosition(getCurrentPositionMs());
            }
            updateMediaSessionState();
            promoteForeground();
            emitState(null);
            syncPetSharedState(consumePetBubble() ? "started" : null);
            handler.removeCallbacks(ticker);
            handler.postDelayed(ticker, 250L);
            if (queuedNextTrack == null) scheduleNativePrefetchNext();
        } catch (Exception e) {
            desiredPlaying = false;
            pendingPetBubbleUntilMs = 0L;
            status = "error";
            emitState("恢复播放失败");
            syncPetSharedState(null);
        }
    }

    private void seekInternal(int posMs) {
        if (exoPlayer == null) return;
        try {
            int clamped = Math.max(0, durationMs > 0 ? Math.min(durationMs, posMs) : posMs);
            lastKnownPositionMs = clamped;
            exoPlayer.seekTo(clamped);
            if (desktopLyric != null) desktopLyric.updatePosition(clamped);
            updateMediaSessionState();
            emitState(null);
        } catch (Exception ignored) {
            /* ignore */
        }
    }

    private void stopInternal() {
        desiredPlaying = false;
        pendingPetBubbleUntilMs = 0L;
        nativePlaybackGen++;
        pendingTrackSyncOnResume = false;
        consecutiveAutoErrors = 0;
        currentTrackRetried = false;
        handler.removeCallbacks(ticker);
        handler.removeCallbacks(prefetchNextRunnable);
        handler.removeCallbacks(autoCacheCurrentRunnable);
        handler.removeCallbacks(sleepTimerDeadlineRunnable);
        sleepTimerEndElapsedMs = 0L;
        sleepTimerEndAt = 0L;
        stopAfterCurrentTrack = false;
        releaseTransitionWakeLock();
        releasePrefetchWakeLock();
        queuedNextTrack = null;
        queuedNextFromLocal = false;
        queuedNextForGen = 0L;
        queuedNextForPrefetchGen = 0L;
        inflightPrefetchTrackId = "";
        inflightPrefetchForGen = 0L;
        inflightPrefetchForPGen = 0L;
        lastErrorMessage = "";
        jsPreloadedNext = null;
        nativeResolvedNext = null;
        synchronized (nativeQueue) {
            pendingNextRoundShuffleOrder = null;
            nativeShuffleHistory.clear();
            nativeShuffleRedo.clear();
        }
        prefetchGen++;
        sleepTimerEndAt = 0L;
        if (desktopLyric != null) {
            desktopLyric.setPlayingState(false, currentTitle, currentArtist);
        }
        if (exoPlayer != null) {
            try {
                exoPlayer.stop();
                exoPlayer.clearMediaItems();
            } catch (Exception ignored) {
                /* ignore */
            }
        }
        status = "idle";
        currentTrackId = "";
        durationMs = 0;
        lastKnownPositionMs = 0;
        updateMediaSessionState();
        emitState(null);
        syncPetSharedState(null);
        if (isForeground) {
            stopForeground(STOP_FOREGROUND_REMOVE);
            isForeground = false;
        }
        stopSelf();
    }

    private void applyPlayerVolume(float v) {
        float clamped = Math.max(0f, Math.min(1f, v));
        if (exoPlayer != null) {
            try {
                exoPlayer.setVolume(clamped);
            } catch (Exception ignored) {
                /* ignore */
            }
        }
    }

    // ================= 悬浮桌宠一键收藏播控与脱敏离线兜底 =================

    private void syncPetSharedState(String event) {
        try {
            getSharedPreferences(SHARED_PREFS, Context.MODE_PRIVATE).edit()
                    .putString(K_MUSIC_STATUS, status)
                    .putString(K_MUSIC_TITLE, currentTitle != null ? currentTitle : "")
                    .putString(K_MUSIC_ARTIST, currentArtist != null ? currentArtist : "")
                    .putString(K_MUSIC_TRACK_ID, currentTrackId != null ? currentTrackId : "")
                    .apply();
            Intent b = new Intent(BROADCAST_MUSIC_STATE);
            b.setPackage(getPackageName());
            b.putExtra("status", status);
            b.putExtra("title", currentTitle != null ? currentTitle : "");
            b.putExtra("artist", currentArtist != null ? currentArtist : "");
            if (event != null && !event.isEmpty()) {
                b.putExtra("event", event);
            }
            sendBroadcast(b);
        } catch (Exception ignored) {
            /* ignore */
        }
    }

    private List<MusicPlayerLogic.FavoriteRef> loadSavedFavorites() {
        List<MusicPlayerLogic.FavoriteRef> out = new ArrayList<>();
        try {
            SharedPreferences sp = getSharedPreferences(SHARED_PREFS, Context.MODE_PRIVATE);
            String raw = sp.getString(K_MUSIC_FAVS_JSON, "[]");
            if (raw == null || raw.trim().isEmpty()) return out;
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                String id = o.optString("id", "").trim();
                String title = o.optString("title", "").trim();
                if (id.isEmpty() || title.isEmpty()) continue;
                out.add(new MusicPlayerLogic.FavoriteRef(
                        id,
                        title,
                        o.optString("artist", ""),
                        o.optString("coverUrl", "")
                ));
            }
        } catch (Exception ignored) {
            /* ignore */
        }
        return out;
    }

    private void handlePetToggleFavorites() {
        if ("playing".equals(status) || ("loading".equals(status) && desiredPlaying)) {
            pauseInternal();
            return;
        }
        if (exoPlayer != null && "paused".equals(status) && currentTrackId != null && !currentTrackId.isEmpty()
                && exoPlayer.getMediaItemCount() > 0) {
            armPetBubble();
            resumeInternal();
            return;
        }

        List<MusicPlayerLogic.FavoriteRef> favs = loadSavedFavorites();
        int favCount = getSharedPreferences(SHARED_PREFS, Context.MODE_PRIVATE)
                .getInt(K_MUSIC_FAVS_COUNT, favs.size());

        if (favCount <= 0 && favs.isEmpty()) {
            syncPetSharedState("emptyFavorites");
            if (!isForeground) stopSelf();
            return;
        }

        if (sCallback != null) {
            armPetBubble();
            emitAction("playFavorites");
            return;
        }

        if (tryPlayNextCachedFavorite(favs, "")) {
            return;
        }
        syncPetSharedState("needWakeApp");
        if (!isForeground) stopSelf();
    }

    private void handlePetNextTrack() {
        List<MusicPlayerLogic.FavoriteRef> favs = loadSavedFavorites();
        int favCount = getSharedPreferences(SHARED_PREFS, Context.MODE_PRIVATE)
                .getInt(K_MUSIC_FAVS_COUNT, favs.size());

        boolean hasQueue;
        synchronized (nativeQueue) {
            hasQueue = !nativeQueue.isEmpty();
        }
        if (hasQueue && currentTrackId != null && !currentTrackId.isEmpty()) {
            armPetBubble();
            skipToNextOrAdvance();
            return;
        }

        if (sCallback != null) {
            boolean hasCurrent = currentTrackId != null && !currentTrackId.isEmpty();
            if (!hasCurrent && favCount <= 0 && favs.isEmpty()) {
                syncPetSharedState("emptyFavorites");
                if (!isForeground) stopSelf();
                return;
            }
            armPetBubble();
            emitAction(hasCurrent ? "next" : "playFavorites");
            return;
        }

        if (favs.isEmpty()) {
            syncPetSharedState("emptyFavorites");
            if (!isForeground) stopSelf();
            return;
        }
        if (tryPlayNextCachedFavorite(favs, currentTrackId)) {
            return;
        }
        syncPetSharedState("needWakeApp");
        if (!isForeground) stopSelf();
    }

    private boolean tryPlayNextCachedFavorite(List<MusicPlayerLogic.FavoriteRef> favs, String fromTrackId) {
        if (cacheStore == null || favs == null || favs.isEmpty()) return false;
        int startIdx = MusicPlayerLogic.findNextFavoriteIndex(favs, fromTrackId);
        if (startIdx < 0) return false;
        int n = favs.size();
        for (int step = 0; step < n; step++) {
            MusicPlayerLogic.FavoriteRef ref = favs.get((startIdx + step) % n);
            if (ref == null || ref.id.isEmpty()) continue;
            File cached = cacheStore.findCachedFile(ref.id);
            if (cached != null && cached.isFile() && cached.length() > 0) {
                armPetBubble();
                startPlayback(ref.id, ref.title, ref.artist, "", ref.coverUrl, cached.getAbsolutePath(), null);
                loadLocalOfflineLyricsForDesktop(ref.id);
                return true;
            }
        }
        return false;
    }

    private void loadLocalOfflineLyricsForDesktop(String trackId) {
        if (cacheStore == null || desktopLyric == null || trackId == null || trackId.isEmpty()) return;
        try {
            String payload = cacheStore.readCachedLyric(trackId);
            if (payload == null || payload.trim().isEmpty()) return;
            String mainLrc = payload;
            String transLrc = "";
            if (payload.trim().startsWith("{")) {
                JSONObject obj = new JSONObject(payload);
                mainLrc = obj.optString("main", "");
                transLrc = obj.optString("translation", "");
            }
            List<MusicPlayerLogic.LyricEntry> entries = parseRawLrcWithTranslation(mainLrc, transLrc);
            if (!entries.isEmpty()) {
                desktopLyric.setLyrics(entries, 0L);
                desktopLyric.updatePosition(getCurrentPositionMs());
            }
        } catch (Exception ignored) {
            /* ignore */
        }
    }

    private static List<MusicPlayerLogic.LyricEntry> parseRawLrcWithTranslation(String mainLrc, String transLrc) {
        List<MusicPlayerLogic.LyricEntry> main = parseRawLrcLines(mainLrc);
        if (main.isEmpty() || transLrc == null || transLrc.trim().isEmpty()) return main;
        List<MusicPlayerLogic.LyricEntry> rawTrans = parseRawLrcLines(transLrc);
        List<MusicPlayerLogic.LyricEntry> trans = new ArrayList<>();
        for (MusicPlayerLogic.LyricEntry t : rawTrans) {
            if (!MusicPlayerLogic.isPlaceholderTranslation(t.text)) {
                trans.add(t);
            }
        }
        if (trans.isEmpty()) return main;
        List<MusicPlayerLogic.LyricEntry> merged = new ArrayList<>(main.size());
        for (MusicPlayerLogic.LyricEntry m : main) {
            String bestTr = "";
            long bestDiff = 551L;
            for (MusicPlayerLogic.LyricEntry t : trans) {
                long diff = Math.abs(t.timeMs - m.timeMs);
                if (diff < bestDiff) {
                    bestDiff = diff;
                    bestTr = t.text;
                }
            }
            if (bestTr.equals(m.text)) bestTr = "";
            merged.add(new MusicPlayerLogic.LyricEntry(m.timeMs, m.text, bestTr));
        }
        return merged;
    }

    private static List<MusicPlayerLogic.LyricEntry> parseRawLrcLines(String raw) {
        List<MusicPlayerLogic.LyricEntry> out = new ArrayList<>();
        if (raw == null || raw.trim().isEmpty()) return out;
        String[] rows = raw.split("\\r?\\n");
        java.util.regex.Pattern pat = java.util.regex.Pattern.compile("\\[(\\d{1,3}):(\\d{2})(?:[.:](\\d{1,3}))?]");
        for (String row : rows) {
            java.util.regex.Matcher m = pat.matcher(row);
            List<Long> times = new ArrayList<>();
            int lastEnd = 0;
            while (m.find()) {
                long min = Long.parseLong(m.group(1));
                long sec = Long.parseLong(m.group(2));
                String frac = m.group(3);
                long ms = 0L;
                if (frac != null) {
                    if (frac.length() == 1) ms = Long.parseLong(frac) * 100L;
                    else if (frac.length() == 2) ms = Long.parseLong(frac) * 10L;
                    else ms = Long.parseLong(frac.substring(0, 3));
                }
                times.add((min * 60L + sec) * 1000L + ms);
                lastEnd = m.end();
            }
            if (times.isEmpty()) continue;
            String text = row.substring(lastEnd).trim();
            if (text.isEmpty()) continue;
            for (Long ts : times) {
                out.add(new MusicPlayerLogic.LyricEntry(ts, text, ""));
            }
        }
        Collections.sort(out, (a, b) -> Long.compare(a.timeMs, b.timeMs));
        return out;
    }

    private void initMediaSession() {
        mediaSession = new MediaSession(this, "SomnaCareMusicSession");
        mediaSession.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { resumeInternal(); }
            @Override public void onPause() { pauseInternal(); }
            @Override public void onSkipToNext() { skipToNextOrAdvance(); }
            @Override public void onSkipToPrevious() { advanceQueueNatively(false, false); }
            @Override public void onSeekTo(long pos) { seekInternal((int) pos); }
            @Override public void onStop() { stopInternal(); }
        });
        mediaSession.setActive(true);
    }

    private void updateMetadata() {
        if (mediaSession == null) return;
        MediaMetadata.Builder b = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, currentTitle)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, currentArtist);
        if (durationMs > 0) {
            b.putLong(MediaMetadata.METADATA_KEY_DURATION, durationMs);
        }
        if (currentAlbumArt != null) {
            b.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, currentAlbumArt);
        }
        mediaSession.setMetadata(b.build());
    }

    private void updateMediaSessionState() {
        if (mediaSession == null) return;
        int state = PlaybackState.STATE_STOPPED;
        if ("playing".equals(status)) state = PlaybackState.STATE_PLAYING;
        else if ("paused".equals(status)) state = PlaybackState.STATE_PAUSED;
        else if ("loading".equals(status)) state = PlaybackState.STATE_BUFFERING;
        else if ("error".equals(status)) state = PlaybackState.STATE_ERROR;

        long actions = PlaybackState.ACTION_PLAY
                | PlaybackState.ACTION_PAUSE
                | PlaybackState.ACTION_PLAY_PAUSE
                | PlaybackState.ACTION_SKIP_TO_NEXT
                | PlaybackState.ACTION_SKIP_TO_PREVIOUS
                | PlaybackState.ACTION_SEEK_TO
                | PlaybackState.ACTION_STOP;
        mediaSession.setPlaybackState(
                new PlaybackState.Builder()
                        .setActions(actions)
                        .setState(state, getCurrentPositionMs(), "playing".equals(status) ? 1f : 0f)
                        .build()
        );
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL_ID,
                        "自由音乐后台播放",
                        NotificationManager.IMPORTANCE_LOW
                );
                ch.setDescription("息屏继续播放、锁屏切歌与桌面歌词解锁");
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
        }
    }

    private PendingIntent actionIntent(String action, int reqCode) {
        Intent i = new Intent(this, MusicPlaybackService.class);
        i.setAction(action);
        return PendingIntent.getService(
                this,
                reqCode,
                i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private static int resolveMoonSmallIcon(Context context, int fallbackRes) {
        try {
            int resId = context.getResources().getIdentifier("ic_stat_moon", "drawable", context.getPackageName());
            if (resId != 0) return resId;
        } catch (Exception ignored) {
            /* ignore */
        }
        return fallbackRes;
    }

    private void promoteForeground() {
        boolean playingNow = "playing".equals(status) || "loading".equals(status);
        int iconRes = resolveMoonSmallIcon(this, getApplicationInfo().icon);

        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent contentPi = launch != null
                ? PendingIntent.getActivity(this, 100, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
                : null;

        Notification.Builder nb = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);

        nb.setSmallIcon(iconRes)
                .setContentTitle(currentTitle)
                .setContentText(currentArtist.isEmpty() ? "极光睡眠 · 自由音乐" : currentArtist)
                .setOngoing(playingNow)
                .setOnlyAlertOnce(true)
                .setVisibility(Notification.VISIBILITY_PUBLIC);

        if (currentAlbumArt != null) nb.setLargeIcon(currentAlbumArt);
        if (contentPi != null) nb.setContentIntent(contentPi);

        nb.addAction(new Notification.Action.Builder(
                android.R.drawable.ic_media_previous, "上一首", actionIntent(ACTION_PREV, 101)).build());
        nb.addAction(new Notification.Action.Builder(
                playingNow ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                playingNow ? "暂停" : "播放",
                actionIntent(ACTION_TOGGLE, 102)).build());
        nb.addAction(new Notification.Action.Builder(
                android.R.drawable.ic_media_next, "下一首", actionIntent(ACTION_NEXT, 103)).build());

        if (desktopLyric != null && desktopLyric.isEnabled()) {
            String lockLabel = desktopLyric.isLocked() ? "解锁词" : "锁词";
            nb.addAction(new Notification.Action.Builder(
                    android.R.drawable.ic_lock_idle_lock,
                    lockLabel,
                    actionIntent(ACTION_TOGGLE_LYRIC_LOCK, 104)).build());
        }

        if (mediaSession != null) {
            nb.setStyle(new Notification.MediaStyle()
                    .setMediaSession(mediaSession.getSessionToken())
                    .setShowActionsInCompactView(0, 1, 2));
        }

        Notification notif = nb.build();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIF_ID, notif);
            }
            isForeground = true;
        } catch (Exception ignored) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTIF_ID, notif);
        }
    }

    private void emitState(String error) {
        Callback cb = sCallback;
        if (cb != null) {
            cb.onStateChanged(status, currentTrackId, getCurrentPositionMs(), durationMs, sleepTimerEndAt, stopAfterCurrentTrack, error);
        }
    }

    private void emitAction(String action) {
        Callback cb = sCallback;
        if (cb != null) {
            cb.onRemoteAction(action);
        }
    }

    private void emitTrackChanged(String trackId) {
        Callback cb = sCallback;
        if (cb != null && trackId != null && !trackId.isEmpty()) {
            cb.onTrackChanged(trackId);
        }
    }

    // ================= 原生有序队列、进程内 QuickJS 解析、本地预下载 0ms 无缝接力 =================

    private void acquireTransitionWakeLock() {
        try {
            if (powerManager == null) return;
            if (transitionWakeLock == null) {
                transitionWakeLock = powerManager.newWakeLock(
                        PowerManager.PARTIAL_WAKE_LOCK,
                        "SomnaCare:MusicTransition"
                );
                transitionWakeLock.setReferenceCounted(false);
            }
            transitionWakeLock.acquire(TRANSITION_WAKELOCK_MS);
        } catch (Exception ignored) {
            /* ignore */
        }
    }

    private void releaseTransitionWakeLock() {
        try {
            if (transitionWakeLock != null && transitionWakeLock.isHeld()) {
                transitionWakeLock.release();
            }
        } catch (Exception ignored) {
            /* ignore */
        }
    }

    private void acquirePrefetchWakeLock() {
        try {
            if (powerManager == null) return;
            if (prefetchWakeLock == null) {
                prefetchWakeLock = powerManager.newWakeLock(
                        PowerManager.PARTIAL_WAKE_LOCK,
                        "SomnaCare:MusicPrefetch"
                );
                prefetchWakeLock.setReferenceCounted(false);
            }
            prefetchWakeLock.acquire(PREFETCH_WAKELOCK_MS);
        } catch (Exception ignored) {
            /* ignore */
        }
    }

    private void releasePrefetchWakeLock() {
        try {
            if (prefetchWakeLock != null && prefetchWakeLock.isHeld()) {
                prefetchWakeLock.release();
            }
        } catch (Exception ignored) {
            /* ignore */
        }
    }

    private void loadPersistedPlaybackContext() {
        try {
            SharedPreferences sp = getSharedPreferences(SHARED_PREFS, Context.MODE_PRIVATE);
            autoCacheEnabled = sp.getBoolean(K_MUSIC_AUTO_CACHE, true);
            lxSourceId = sp.getString(K_MUSIC_LX_SOURCE_ID, "");
            lxScriptCode = sp.getString(K_MUSIC_LX_SCRIPT, "");
            String qJson = sp.getString(K_MUSIC_QUEUE_JSON, "");
            String lm = sp.getString(K_MUSIC_LOOP_MODE, "list");
            String pq = sp.getString(K_MUSIC_QUALITY, "320k");
            String shufJson = sp.getString(K_MUSIC_SHUFFLE_ORDER, "");
            loadedContextRev = sp.getLong(K_MUSIC_CONTEXT_REV, 0L);
            applySyncedQueue(qJson, lm, pq, shufJson, false);
        } catch (Exception ignored) {
            /* ignore */
        }
    }

    /** 只要 SharedPreferences 中的队列/脚本版本号更新或本地上下文为空，就原子刷新，彻底消除冷启动同步丢包竞态 */
    private void refreshPersistedContextIfStale() {
        try {
            SharedPreferences sp = getSharedPreferences(SHARED_PREFS, Context.MODE_PRIVATE);
            long rev = sp.getLong(K_MUSIC_CONTEXT_REV, 0L);
            boolean needQueue;
            synchronized (nativeQueue) {
                needQueue = nativeQueue.isEmpty();
            }
            boolean needScript = lxScriptCode == null || lxScriptCode.isEmpty();
            boolean revChanged = rev != loadedContextRev;
            if (!revChanged && !needQueue && !needScript) return;
            loadedContextRev = rev;
            if (revChanged || needScript) {
                autoCacheEnabled = sp.getBoolean(K_MUSIC_AUTO_CACHE, autoCacheEnabled);
                lxSourceId = sp.getString(K_MUSIC_LX_SOURCE_ID, "");
                lxScriptCode = sp.getString(K_MUSIC_LX_SCRIPT, "");
            }
            if (revChanged || needQueue) {
                String qJson = sp.getString(K_MUSIC_QUEUE_JSON, "");
                String lm = sp.getString(K_MUSIC_LOOP_MODE, loopMode);
                String pq = sp.getString(K_MUSIC_QUALITY, preferredQuality);
                String shufJson = sp.getString(K_MUSIC_SHUFFLE_ORDER, "");
                applySyncedQueue(qJson, lm, pq, shufJson, false);
            }
        } catch (Exception ignored) {
            /* ignore */
        }
    }

    private void applySyncedQueue(
            String queueJson,
            String nextLoop,
            String nextQuality,
            String shuffleOrderJson,
            boolean persist
    ) {
        if (nextLoop != null && !nextLoop.isEmpty()) {
            loopMode = nextLoop;
        }
        if (nextQuality != null && !nextQuality.isEmpty()) {
            preferredQuality = nextQuality;
        }
        List<String> incomingShuffle = parseShuffleOrderJson(shuffleOrderJson);
        synchronized (nativeQueue) {
            if (queueJson != null && !queueJson.trim().isEmpty()) {
                List<QueueTrackItem> parsed = parseQueueJson(queueJson);
                nativeQueue.clear();
                nativeQueue.addAll(parsed);
            }
            List<String> qIds = collectQueueIdsLocked();
            if (!incomingShuffle.isEmpty()) {
                List<String> reconciled = MusicPlayerLogic.reconcileShuffleOrder(
                        incomingShuffle, qIds, currentTrackId, shuffleRng
                );
                nativeShuffleOrder.clear();
                nativeShuffleOrder.addAll(reconciled);
            } else if ("shuffle".equalsIgnoreCase(loopMode) && !qIds.isEmpty()) {
                List<String> reconciled = MusicPlayerLogic.reconcileShuffleOrder(
                        nativeShuffleOrder, qIds, currentTrackId, shuffleRng
                );
                nativeShuffleOrder.clear();
                nativeShuffleOrder.addAll(reconciled);
            } else if (qIds.isEmpty()) {
                nativeShuffleOrder.clear();
            }
            pendingNextRoundShuffleOrder = null;
            nativeShuffleRedo.clear();
        }
        if (persist) {
            SharedPreferences.Editor ed = getSharedPreferences(SHARED_PREFS, Context.MODE_PRIVATE).edit()
                    .putString(K_MUSIC_LOOP_MODE, loopMode)
                    .putString(K_MUSIC_QUALITY, preferredQuality)
                    .putBoolean(K_MUSIC_AUTO_CACHE, autoCacheEnabled);
            if (queueJson != null) {
                ed.putString(K_MUSIC_QUEUE_JSON, queueJson);
            }
            synchronized (nativeQueue) {
                ed.putString(K_MUSIC_SHUFFLE_ORDER, serializeShuffleOrderLocked());
            }
            ed.apply();
            // M09：队列或播放模式变化时无论是否暂停都立即清理旧预挂项，仅在播放中重新预取
            clearQueuedNextItems();
            if (desiredPlaying && ("playing".equals(status) || "loading".equals(status))) {
                scheduleNativePrefetchNext();
            }
        }
    }

    private void recordShuffleHistoryLocked(String leavingTrackId) {
        if (!"shuffle".equalsIgnoreCase(loopMode)) return;
        if (leavingTrackId == null || leavingTrackId.isEmpty()) return;
        if (!nativeShuffleHistory.isEmpty()
                && leavingTrackId.equals(nativeShuffleHistory.get(nativeShuffleHistory.size() - 1))) {
            return;
        }
        nativeShuffleHistory.add(leavingTrackId);
        while (nativeShuffleHistory.size() > MAX_SHUFFLE_HISTORY) {
            nativeShuffleHistory.remove(0);
        }
    }

    private List<String> collectQueueIdsLocked() {
        List<String> ids = new ArrayList<>(nativeQueue.size());
        for (QueueTrackItem item : nativeQueue) {
            if (item != null && !item.id.isEmpty()) ids.add(item.id);
        }
        return ids;
    }

    private QueueTrackItem findQueueTrackByIdLocked(String trackId) {
        if (trackId == null || trackId.isEmpty()) return null;
        for (QueueTrackItem item : nativeQueue) {
            if (item != null && trackId.equals(item.id)) return item;
        }
        return null;
    }

    private String serializeShuffleOrderLocked() {
        JSONArray arr = new JSONArray();
        for (String id : nativeShuffleOrder) {
            if (id != null && !id.isEmpty()) arr.put(id);
        }
        return arr.toString();
    }

    private void persistShuffleOrderLocked() {
        try {
            String json = serializeShuffleOrderLocked();
            getSharedPreferences(SHARED_PREFS, Context.MODE_PRIVATE).edit()
                    .putString(K_MUSIC_SHUFFLE_ORDER, json)
                    .apply();
        } catch (Exception ignored) {
            /* ignore */
        }
    }

    private void promotePendingShuffleRoundIfMatched(String nextTrackId) {
        if (nextTrackId == null || nextTrackId.isEmpty()) return;
        synchronized (nativeQueue) {
            if (pendingNextRoundShuffleOrder != null
                    && !pendingNextRoundShuffleOrder.isEmpty()
                    && nextTrackId.equals(pendingNextRoundShuffleOrder.get(0))) {
                nativeShuffleOrder.clear();
                nativeShuffleOrder.addAll(pendingNextRoundShuffleOrder);
                pendingNextRoundShuffleOrder = null;
                persistShuffleOrderLocked();
            }
        }
    }

    private static List<String> parseShuffleOrderJson(String raw) {
        List<String> out = new ArrayList<>();
        if (raw == null || raw.trim().isEmpty()) return out;
        try {
            JSONArray arr = new JSONArray(raw);
            int cap = Math.min(arr.length(), MAX_SYNCED_QUEUE_SIZE);
            for (int i = 0; i < cap; i++) {
                String id = arr.optString(i, "").trim();
                if (!id.isEmpty()) out.add(id);
            }
        } catch (Exception ignored) {
            /* ignore */
        }
        return out;
    }

    private static List<QueueTrackItem> parseQueueJson(String raw) {
        List<QueueTrackItem> out = new ArrayList<>();
        if (raw == null || raw.trim().isEmpty()) return out;
        try {
            JSONArray arr = new JSONArray(raw);
            int cap = Math.min(arr.length(), MAX_SYNCED_QUEUE_SIZE);
            for (int i = 0; i < cap; i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                String id = o.optString("id", "").trim();
                String title = o.optString("title", "").trim();
                if (id.isEmpty() || title.isEmpty()) continue;
                out.add(new QueueTrackItem(
                        id,
                        o.optString("rawId", ""),
                        o.optString("sourceId", ""),
                        o.optString("platform", ""),
                        title,
                        o.optString("artist", ""),
                        o.optString("album", ""),
                        o.optString("coverUrl", ""),
                        o.optJSONObject("extra")
                ));
            }
        } catch (Exception ignored) {
            /* ignore */
        }
        return out;
    }

    private QueueTrackItem findQueueTrackById(String trackId) {
        if (trackId == null || trackId.isEmpty()) return null;
        synchronized (nativeQueue) {
            for (QueueTrackItem item : nativeQueue) {
                if (trackId.equals(item.id)) return item;
            }
        }
        return null;
    }

    private void scheduleNativePrefetchNext() {
        scheduleNativePrefetchNext(600L);
    }

    private void scheduleNativePrefetchNext(long delayMs) {
        handler.removeCallbacks(prefetchNextRunnable);
        if (!desiredPlaying || stopAfterCurrentTrack) return;
        if (!"playing".equals(status) && !"loading".equals(status)) return;
        handler.postDelayed(prefetchNextRunnable, Math.max(0L, delayMs));
    }

    private QueueTrackItem pickQueueTarget(boolean autoAdvance, boolean forward, boolean commitRoundTransition) {
        synchronized (nativeQueue) {
            int size = nativeQueue.size();
            if (size == 0) return null;
            if ("shuffle".equalsIgnoreCase(loopMode) && size > 1) {
                List<String> qIds = collectQueueIdsLocked();
                List<String> reconciled = MusicPlayerLogic.reconcileShuffleOrder(
                        nativeShuffleOrder, qIds, currentTrackId, shuffleRng
                );
                if (!reconciled.equals(nativeShuffleOrder)) {
                    nativeShuffleOrder.clear();
                    nativeShuffleOrder.addAll(reconciled);
                    pendingNextRoundShuffleOrder = null;
                    persistShuffleOrderLocked();
                }
                if (!forward) {
                    java.util.HashSet<String> validSet = new java.util.HashSet<>(qIds);
                    MusicPlayerLogic.ShufflePrevResult prevRes = MusicPlayerLogic.stepShufflePrevWithHistory(
                            nativeShuffleHistory, nativeShuffleOrder, validSet, currentTrackId
                    );
                    if (commitRoundTransition && prevRes.fromHistory) {
                        nativeShuffleHistory.clear();
                        nativeShuffleHistory.addAll(prevRes.remainingHistory);
                        if (currentTrackId != null && !currentTrackId.isEmpty()) {
                            nativeShuffleRedo.add(currentTrackId);
                            while (nativeShuffleRedo.size() > MAX_SHUFFLE_HISTORY) {
                                nativeShuffleRedo.remove(0);
                            }
                        }
                    }
                    QueueTrackItem prevItem = findQueueTrackByIdLocked(prevRes.prevId);
                    if (prevItem != null) return prevItem;
                } else {
                    if (!nativeShuffleRedo.isEmpty()) {
                        java.util.HashSet<String> validSet = new java.util.HashSet<>(qIds);
                        for (int idx = nativeShuffleRedo.size() - 1; idx >= 0; idx--) {
                            String redoId = nativeShuffleRedo.get(idx);
                            if (redoId != null && !redoId.isEmpty()
                                    && !redoId.equals(currentTrackId)
                                    && validSet.contains(redoId)) {
                                QueueTrackItem redoItem = findQueueTrackByIdLocked(redoId);
                                if (redoItem != null) {
                                    if (commitRoundTransition) {
                                        recordShuffleHistoryLocked(currentTrackId);
                                        while (nativeShuffleRedo.size() > idx) {
                                            nativeShuffleRedo.remove(nativeShuffleRedo.size() - 1);
                                        }
                                    }
                                    return redoItem;
                                }
                            }
                        }
                        if (commitRoundTransition) nativeShuffleRedo.clear();
                    }
                    int deckIdx = (currentTrackId != null && !currentTrackId.isEmpty())
                            ? nativeShuffleOrder.indexOf(currentTrackId) : -1;
                    String nextId;
                    if (deckIdx >= 0 && deckIdx + 1 < nativeShuffleOrder.size()) {
                        nextId = nativeShuffleOrder.get(deckIdx + 1);
                    } else {
                        List<String> nextRound = pendingNextRoundShuffleOrder;
                        boolean validPending = nextRound != null
                                && nextRound.size() == nativeShuffleOrder.size()
                                && !nextRound.get(0).equals(currentTrackId);
                        if (!validPending) {
                            nextRound = MusicPlayerLogic.buildShuffleOrder(
                                    nativeShuffleOrder, null, currentTrackId, shuffleRng
                            );
                        }
                        if (commitRoundTransition) {
                            nativeShuffleOrder.clear();
                            nativeShuffleOrder.addAll(nextRound);
                            pendingNextRoundShuffleOrder = null;
                            persistShuffleOrderLocked();
                        } else {
                            pendingNextRoundShuffleOrder = new ArrayList<>(nextRound);
                        }
                        nextId = nextRound.isEmpty() ? "" : nextRound.get(0);
                    }
                    QueueTrackItem nextItem = findQueueTrackByIdLocked(nextId);
                    if (nextItem != null) {
                        if (commitRoundTransition && !nextItem.id.equals(currentTrackId)) {
                            recordShuffleHistoryLocked(currentTrackId);
                        }
                        return nextItem;
                    }
                }
            }
            int curIdx = -1;
            if (currentTrackId != null && !currentTrackId.isEmpty()) {
                for (int i = 0; i < size; i++) {
                    if (currentTrackId.equals(nativeQueue.get(i).id)) {
                        curIdx = i;
                        break;
                    }
                }
            }
            int nextIdx = forward
                    ? MusicPlayerLogic.pickNextQueueIndex(size, curIdx, loopMode, autoAdvance, shuffleRng.nextInt(100_000))
                    : MusicPlayerLogic.pickPrevQueueIndex(size, curIdx);
            if (nextIdx < 0 || nextIdx >= size) return null;
            return nativeQueue.get(nextIdx);
        }
    }

    /**
     * 双阶段无缝预取管道（彻底解耦解析池与大文件下载池）：
     * - 阶段 1（resolvePool，<1s）：拿到缓存文件或新鲜直链立刻挂载为 ExoPlayer 下一项，保证哪怕下载来不及也能立刻接力；
     * - 阶段 2（prefetchDownloadPool，独立线程 + 局部 WakeLock）：在屏幕仍亮或刚熄屏的黄金联网窗口内将下一首完整落盘到本地，
     *   落盘后原地无感把 ExoPlayer 第 2 项从远程 URL 升级为本地文件，免疫国产 ROM 熄屏 3–5 分钟后掐断后台网络。
     */
    private void prefetchNextTrackInBackground() {
        if (!desiredPlaying || stopAfterCurrentTrack || exoPlayer == null) return;
        if (!MusicPlayerLogic.shouldKeepPrefetchForPlayback(desiredPlaying, exoPlayer.getPlaybackState())) return;
        final long gen = nativePlaybackGen;
        final long pGen = prefetchGen;
        final QueueTrackItem target = pickQueueTarget(true, true, false);
        if (target == null) return;
        if (queuedNextTrack != null
                && target.id.equals(queuedNextTrack.id)
                && queuedNextForGen == gen
                && queuedNextForPrefetchGen == pGen
                && queuedNextFromLocal) {
            return;
        }

        // 单曲循环直接复用当前音频源，避免与 autoCacheCurrent 并发争抢同一缓存文件
        if (target.id.equals(currentTrackId)) {
            File localHit = cacheStore != null ? cacheStore.findCachedFile(currentTrackId) : null;
            if (localHit == null && cacheStore != null) localHit = cacheStore.findPrefetchedFile(currentTrackId);
            if (localHit != null && localHit.isFile() && localHit.length() > 0) {
                appendNextMediaSourceToExo(
                        target,
                        new ResolvedNativeSource(localHit.getAbsolutePath(), "", Collections.emptyMap(), "mp3"),
                        gen,
                        pGen
                );
                return;
            }
            if (currentStreamUrl != null && !currentStreamUrl.isEmpty()) {
                appendNextMediaSourceToExo(
                        target,
                        new ResolvedNativeSource(null, currentStreamUrl, currentStreamHeaders, currentStreamExt),
                        gen,
                        pGen
                );
                return;
            }
        }

        // 去重：同一曲目在同一代次已有预取/下载在途时不重复占用线程（避免与 ACTION_PRELOAD_NEXT 双发撞锁）
        if (target.id.equals(inflightPrefetchTrackId)
                && inflightPrefetchForGen == gen
                && inflightPrefetchForPGen == pGen) {
            return;
        }
        inflightPrefetchTrackId = target.id;
        inflightPrefetchForGen = gen;
        inflightPrefetchForPGen = pGen;

        final String playingTrackId = currentTrackId;
        acquirePrefetchWakeLock();
        resolvePool.execute(() -> {
            boolean handedToDownloader = false;
            try {
                if (gen != nativePlaybackGen || pGen != prefetchGen || !desiredPlaying) return;
                ResolvedNativeSource resolved = resolveTrackSourceNatively(target, false);
                if (resolved == null) {
                    lastBackgroundDiagnostic = "prefetch:resolve_null:" + target.platform;
                    return;
                }
                if (gen != nativePlaybackGen || pGen != prefetchGen || !desiredPlaying) return;

                // 先记下已解析好的新鲜直链：即使曲目极短或下载中断，也能 0ms 免脚本直接起播
                if (resolved.url != null && !resolved.url.isEmpty()) {
                    nativeResolvedNext = new PreloadedStream(
                            target.id,
                            resolved.url,
                            resolved.headers,
                            resolved.ext,
                            System.currentTimeMillis() + PRELOADED_STREAM_TTL_MS
                    );
                }

                final boolean hasLocalAlready = resolved.localPath != null && !resolved.localPath.isEmpty();
                // 阶段 1：立刻挂载（本地文件或新鲜直链），绝不再因 STATE_BUFFERING 短暂抖动而静默丢弃
                handler.post(() -> {
                    if (gen != nativePlaybackGen || pGen != prefetchGen || exoPlayer == null) return;
                    if (!MusicPlayerLogic.shouldKeepPrefetchForPlayback(desiredPlaying, exoPlayer.getPlaybackState())) return;
                    if (exoPlayer.getCurrentMediaItemIndex() != 0) return;
                    if (queuedNextTrack == null || !target.id.equals(queuedNextTrack.id) || !queuedNextFromLocal) {
                        appendNextMediaSourceToExo(target, resolved, gen, pGen);
                        lastBackgroundDiagnostic = hasLocalAlready
                                ? ("prefetch:local_hit:" + target.id)
                                : ("prefetch:url_queued:" + target.id);
                    }
                });

                // 阶段 2：在独立预下载线程池把下一首完整落盘到本地，完成后原地无感升级 ExoPlayer 队列第 2 项
                if (!hasLocalAlready && cacheStore != null && resolved.url != null && !resolved.url.isEmpty()) {
                    prefetchDownloadPool.execute(() -> {
                        try {
                            if (gen != nativePlaybackGen || pGen != prefetchGen || !desiredPlaying) return;
                            acquirePrefetchWakeLock();
                            String localFilePath;
                            if (autoCacheEnabled) {
                                MusicCacheStore.CachedItem item = cacheStore.downloadToCache(
                                        target.id, resolved.url, resolved.headers, resolved.ext, playingTrackId
                                );
                                localFilePath = item.path;
                            } else {
                                File rolled = cacheStore.downloadToRollingPrefetch(
                                        target.id, resolved.url, resolved.headers, resolved.ext, playingTrackId
                                );
                                localFilePath = rolled.getAbsolutePath();
                            }
                            if (localFilePath == null || localFilePath.isEmpty()) return;
                            final ResolvedNativeSource localSrc = new ResolvedNativeSource(
                                    localFilePath,
                                    resolved.url,
                                    resolved.headers,
                                    resolved.ext
                            );
                            handler.post(() -> {
                                if (gen != nativePlaybackGen || pGen != prefetchGen || exoPlayer == null) return;
                                if (!MusicPlayerLogic.shouldKeepPrefetchForPlayback(desiredPlaying, exoPlayer.getPlaybackState())) return;
                                if (exoPlayer.getCurrentMediaItemIndex() != 0) return;
                                appendNextMediaSourceToExo(target, localSrc, gen, pGen);
                                lastBackgroundDiagnostic = "prefetch:local_ready:" + target.id;
                            });
                        } catch (Exception dlErr) {
                            lastBackgroundDiagnostic = "prefetch:dl_err:" + dlErr.getClass().getSimpleName();
                        } finally {
                            handler.post(() -> {
                                if (target.id.equals(inflightPrefetchTrackId)
                                        && inflightPrefetchForGen == gen
                                        && inflightPrefetchForPGen == pGen) {
                                    inflightPrefetchTrackId = "";
                                }
                            });
                            releasePrefetchWakeLock();
                        }
                    });
                    handedToDownloader = true;
                }
            } finally {
                if (!handedToDownloader) {
                    handler.post(() -> {
                        if (target.id.equals(inflightPrefetchTrackId)
                                && inflightPrefetchForGen == gen
                                && inflightPrefetchForPGen == pGen) {
                            inflightPrefetchTrackId = "";
                        }
                    });
                    releasePrefetchWakeLock();
                }
            }
        });
    }

    private void appendNextMediaSourceToExo(QueueTrackItem target, ResolvedNativeSource src, long forGen, long forPGen) {
        if (exoPlayer == null || stopAfterCurrentTrack) return;
        try {
            clearQueuedNextItems(false);
            MediaSource nextSource = buildMediaSource(target, src.localPath, src.url, src.headers, src.ext);
            exoPlayer.addMediaSource(nextSource);
            queuedNextTrack = target;
            queuedNextFromLocal = src.localPath != null && !src.localPath.isEmpty();
            queuedNextForGen = forGen;
            queuedNextForPrefetchGen = forPGen;
        } catch (Exception ignored) {
            clearQueuedNextItems(false);
        }
    }

    private ResolvedNativeSource resolveTrackSourceNatively(QueueTrackItem track, boolean forceFresh) {
        if (track == null || track.id.isEmpty()) return null;
        // 1. 优先命中永久离线缓存与临时本地预下载槽（0ms 零网络）
        if (!forceFresh && cacheStore != null) {
            File cached = cacheStore.findCachedFile(track.id);
            if (cached != null && cached.isFile() && cached.length() > 0) {
                return new ResolvedNativeSource(cached.getAbsolutePath(), "", Collections.emptyMap(), "mp3");
            }
            File pref = cacheStore.findPrefetchedFile(track.id);
            if (pref != null && pref.isFile() && pref.length() > 0) {
                return new ResolvedNativeSource(pref.getAbsolutePath(), "", Collections.emptyMap(), "mp3");
            }
        }
        // 2. 命中原生已解析或前端预推的新鲜直链
        if (!forceFresh) {
            PreloadedStream nat = nativeResolvedNext;
            if (nat != null && track.id.equals(nat.trackId) && System.currentTimeMillis() < nat.expiresAtMs) {
                return new ResolvedNativeSource(null, nat.url, nat.headers, nat.ext);
            }
            PreloadedStream pre = jsPreloadedNext;
            if (pre != null && track.id.equals(pre.trackId) && System.currentTimeMillis() < pre.expiresAtMs) {
                return new ResolvedNativeSource(null, pre.url, pre.headers, pre.ext);
            }
        }
        // 3. 进程内 QuickJS 沙箱直接执行洛雪脚本（先试原平台，失败自动跨平台静默换源 kw/wy/tx/kg）
        refreshPersistedContextIfStale();
        String code = lxScriptCode;
        if (nativeLxEngine == null || code == null || code.isEmpty()) {
            lastBackgroundDiagnostic = "resolve:no_script:" + track.platform;
            return null;
        }

        String primaryPlat = track.platform != null ? track.platform.trim().toLowerCase(Locale.ROOT) : "";
        if (isLxPlatform(primaryPlat)) {
            try {
                JSONObject musicInfo = buildMusicInfoJson(track);
                NativeLxEngine.ResolvedStream res = nativeLxEngine.resolveMusicUrl(
                        code, primaryPlat, preferredQuality, musicInfo, 7000
                );
                if (res != null && res.url != null) {
                    return new ResolvedNativeSource(null, res.url, res.headers, res.ext);
                }
            } catch (Exception ignored) {
                /* 进入跨平台静默换源 */
            }
        }

        // 原平台无权限或灰歌（常见于 QQ / 网易云导入歌单）：直接原生跨平台搜索同歌名+歌手换源
        List<String> declared = nativeLxEngine.getDeclaredPlatforms();
        int tried = 0;
        for (String fbPlat : CROSS_PLATFORM_PRIORITY) {
            if (tried >= 3) break;
            if (fbPlat.equals(primaryPlat)) continue;
            if (!declared.isEmpty() && !declared.contains(fbPlat)) continue;
            tried++;
            // 跨平台换源期间续租唤醒锁，防止慢网络中途 CPU 休眠
            if (transitionWakeLock != null && transitionWakeLock.isHeld()) {
                acquireTransitionWakeLock();
            }
            NativeCrossPlatformSearch.MatchedCandidate matched =
                    NativeCrossPlatformSearch.findBestMatch(track.title, track.artist, fbPlat);
            if (matched == null) continue;
            NativeLxEngine.ResolvedStream res = nativeLxEngine.resolveMusicUrl(
                    code, fbPlat, preferredQuality, matched.musicInfo, 7000
            );
            if (res != null && res.url != null) {
                return new ResolvedNativeSource(null, res.url, res.headers, res.ext);
            }
        }
        return null;
    }

    /** 后台彻底断网或在线连续失败兜底：扫描队列中已离线缓存的未播曲目，保证熄屏持续发声而不静音卡死 */
    private boolean tryFallbackOfflineCachedTrack(String afterTrackId) {
        if (stopIfSleepTimerExpired(false)) return false;
        if (cacheStore == null) return false;
        List<QueueTrackItem> snapshot;
        synchronized (nativeQueue) {
            if (nativeQueue.size() <= 1) return false;
            snapshot = new ArrayList<>(nativeQueue);
        }
        int n = snapshot.size();
        int startIdx = 0;
        if (afterTrackId != null && !afterTrackId.isEmpty()) {
            for (int i = 0; i < n; i++) {
                if (afterTrackId.equals(snapshot.get(i).id)) {
                    startIdx = (i + 1) % n;
                    break;
                }
            }
        }
        for (int step = 0; step < n; step++) {
            QueueTrackItem cand = snapshot.get((startIdx + step) % n);
            if (cand == null || cand.id.isEmpty() || cand.id.equals(currentTrackId)) continue;
            File cached = cacheStore.findCachedFile(cand.id);
            if (cached != null && cached.isFile() && cached.length() >= 4096) {
                consecutiveAutoErrors = 0;
                lastBackgroundDiagnostic = "fallback:offline_cached:" + cand.id;
                if (!appVisible) pendingTrackSyncOnResume = true;
                startPlayback(
                        cand.id,
                        cand.title,
                        cand.artist,
                        "",
                        cand.coverUrl,
                        cached.getAbsolutePath(),
                        null,
                        true
                );
                emitTrackChanged(cand.id);
                return true;
            }
        }
        return false;
    }

    private void advanceQueueNatively(boolean autoAdvance, boolean forward) {
        if (stopIfSleepTimerExpired(!autoAdvance)) {
            releaseTransitionWakeLock();
            return;
        }
        refreshPersistedContextIfStale();
        QueueTrackItem target = pickQueueTarget(autoAdvance, forward, true);
        if (target == null) {
            releaseTransitionWakeLock();
            lastBackgroundDiagnostic = "advance:empty_queue";
            if (!appVisible && autoAdvance) {
                status = "paused";
                updateMediaSessionState();
                promoteForeground();
                syncPetSharedState("paused");
            }
            emitAction(autoAdvance ? "ended" : (forward ? "next" : "prev"));
            return;
        }

        if (!autoAdvance) {
            // 手动切上一首/下一首时立即拆除已预挂的下一项并暂停旧曲输出，避免旧曲尾声自动触发无缝切歌覆盖本次手动切歌
            handler.removeCallbacks(ticker);
            handler.removeCallbacks(prefetchNextRunnable);
            handler.removeCallbacks(autoCacheCurrentRunnable);
            clearQueuedNextItems();
            if (exoPlayer != null) {
                try {
                    exoPlayer.pause();
                } catch (Exception ignored) {
                    /* ignore */
                }
            }
            status = "loading";
            updateMediaSessionState();
            if (appVisible) emitState(null);
        }

        final QueueTrackItem resolvedTarget = target;
        acquireTransitionWakeLock();
        final long gen = ++nativePlaybackGen;
        currentTrackRetried = false;
        desiredPlaying = true;
        resolvePool.execute(() -> {
            ResolvedNativeSource src = resolveTrackSourceNatively(resolvedTarget, false);
            handler.post(() -> {
                if (gen != nativePlaybackGen || !desiredPlaying) {
                    releaseTransitionWakeLock();
                    return;
                }
                if (stopIfSleepTimerExpired(!autoAdvance)) {
                    return;
                }
                if (src != null) {
                    if (!appVisible) pendingTrackSyncOnResume = true;
                    lastBackgroundDiagnostic = (src.localPath != null && !src.localPath.isEmpty())
                            ? ("advance:local:" + resolvedTarget.id)
                            : ("advance:url:" + resolvedTarget.id);
                    startPlayback(
                            resolvedTarget.id,
                            resolvedTarget.title,
                            resolvedTarget.artist,
                            src.url,
                            resolvedTarget.coverUrl,
                            src.localPath,
                            src.headers,
                            autoAdvance
                    );
                    emitTrackChanged(resolvedTarget.id);
                } else {
                    // 单曲原生解析失败时自动跳过最多 5 首（共 6 次尝试），防止灰歌/限流卡死整晚助眠队列
                    consecutiveAutoErrors++;
                    int qSize;
                    synchronized (nativeQueue) {
                        qSize = nativeQueue.size();
                    }
                    if (autoAdvance && qSize > 1 && consecutiveAutoErrors < MAX_CONSECUTIVE_AUTO_ERRORS) {
                        currentTrackId = resolvedTarget.id;
                        advanceQueueNatively(true, true);
                        return;
                    }
                    // 在线全部失败（常见于国产 ROM 熄屏断网）时自动切换至队列中已离线缓存的曲目兜底续播
                    if (autoAdvance && qSize > 1 && tryFallbackOfflineCachedTrack(resolvedTarget.id)) {
                        return;
                    }
                    releaseTransitionWakeLock();
                    releasePrefetchWakeLock();
                    String diag = getEngineDiagnostic();
                    lastBackgroundDiagnostic = "advance_failed:" + resolvedTarget.platform;
                    if (!appVisible && autoAdvance) {
                        // 熄屏/后台不可把 status 永久卡在 loading 等冻结 WebView：直接落错误态并记录可读诊断
                        desiredPlaying = false;
                        status = "error";
                        lastErrorMessage = "后台切歌失败：" + MusicPlayerLogic.summarizeBackgroundDiagnostic(diag);
                        if (desktopLyric != null) desktopLyric.setPlayingState(false, currentTitle, currentArtist);
                        updateMediaSessionState();
                        promoteForeground();
                        emitState(lastErrorMessage);
                        syncPetSharedState(null);
                    } else {
                        emitAction(autoAdvance ? "ended" : (forward ? "next" : "prev"));
                    }
                }
            });
        });
    }

    private void scheduleAutoCacheCurrent() {
        handler.removeCallbacks(autoCacheCurrentRunnable);
        if (!autoCacheEnabled || cacheStore == null) return;
        if (currentTrackId == null || currentTrackId.isEmpty()) return;
        if (currentStreamUrl == null || currentStreamUrl.isEmpty()) return;
        handler.postDelayed(autoCacheCurrentRunnable, 3500L);
    }

    private void autoCacheCurrentTrackInBackground() {
        if (!autoCacheEnabled || cacheStore == null || !"playing".equals(status)) return;
        final String tid = currentTrackId;
        final String url = currentStreamUrl;
        final Map<String, String> hdrs = currentStreamHeaders;
        final String ext = currentStreamExt;
        if (tid == null || tid.isEmpty() || url == null || url.isEmpty()) return;
        autoCachePool.execute(() -> {
            try {
                if (cacheStore.findCachedFile(tid) != null) return;
                // 同步透传当前在播曲目 ID，避免后台切歌后自动缓存淘汰正在播放的本地文件
                String livePlayingId = currentTrackId;
                cacheStore.downloadToCache(tid, url, hdrs, ext, livePlayingId);
            } catch (Exception ignored) {
                /* 后台静默自动缓存失败不影响播放 */
            }
        });
    }

    private static boolean isLxPlatform(String platform) {
        if (platform == null) return false;
        String p = platform.trim().toLowerCase(Locale.ROOT);
        return "kw".equals(p) || "wy".equals(p) || "tx".equals(p) || "kg".equals(p) || "mg".equals(p);
    }

    private static JSONObject buildMusicInfoJson(QueueTrackItem track) {
        JSONObject info = new JSONObject();
        try {
            if (track.extra != null) {
                Iterator<String> keys = track.extra.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    info.put(k, track.extra.opt(k));
                }
            }
            // M12：保留 QQ 数字 songid（extra.id），仅在缺失或空串时回落 rawId
            if (info.optString("id", "").isEmpty()) info.put("id", track.rawId);
            if (info.optString("songmid", "").isEmpty()) info.put("songmid", track.rawId);
            if (info.optString("hash", "").isEmpty()) info.put("hash", track.rawId);
            info.put("name", track.title);
            info.put("singer", track.artist);
            info.put("albumName", track.album);
        } catch (Exception ignored) {
            /* ignore */
        }
        return info;
    }

    private static String inferExtFromUrl(String url, String quality) {
        String lower = url != null ? url.toLowerCase(Locale.ROOT) : "";
        if (lower.contains(".flac")) return "flac";
        if (lower.contains(".m4a")) return "m4a";
        if (lower.contains(".ogg")) return "ogg";
        if (lower.contains(".wav")) return "wav";
        if (lower.contains(".aac")) return "aac";
        return "flac".equalsIgnoreCase(quality) ? "flac" : "mp3";
    }
}
