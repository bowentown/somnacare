package com.somnacare.musicplayer;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.MediaPlayer;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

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
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 原生 Android 息屏后台音乐播放前台服务：
 * - mediaPlayback 前台服务 + MediaSession 锁屏控播与专辑封面；
 * - 进程级墙钟 8 秒渐弱助眠定时；
 * - 组合 DesktopLyricOverlay 驱动原生悬浮桌面歌词（亮屏 250ms 滚词、息屏停刷省电、通知栏一键解锁）。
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
    static final String K_MUSIC_LOOP_MODE = "music_loop_mode";
    static final String K_MUSIC_QUALITY = "music_quality";
    static final String K_MUSIC_AUTO_CACHE = "music_auto_cache";
    static final String K_MUSIC_LX_SOURCE_ID = "music_lx_source_id";
    static final String K_MUSIC_LX_SCRIPT = "music_lx_script";

    private static final String CHANNEL_ID = "somnacare_music_playback";
    private static final int NOTIF_ID = 41088;
    private static final int MAX_COVER_BYTES = 1024 * 1024; // 封面图片 1 MB 上限
    private static final long TRANSITION_WAKELOCK_MS = 20_000L;
    private static final long PRELOADED_STREAM_TTL_MS = 10L * 60L * 1000L;

    public interface Callback {
        void onStateChanged(String status, String trackId, int posMs, int durMs, long timerEndAt, String error);
        void onRemoteAction(String action);
        void onTrackChanged(String trackId);
        void onDesktopLyricChanged(boolean enabled, boolean locked, boolean twoLines, String style, int fontSp, boolean showTrans);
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
            this.id = id;
            this.rawId = rawId;
            this.sourceId = sourceId;
            this.platform = platform;
            this.title = title;
            this.artist = artist;
            this.album = album;
            this.coverUrl = coverUrl;
            this.extra = extra;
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

    private static volatile Callback sCallback;
    private static volatile MusicPlaybackService sInstance;

    public static void setCallback(Callback cb) {
        sCallback = cb;
    }

    public static MusicPlaybackService getInstance() {
        return sInstance;
    }

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService artPool = Executors.newSingleThreadExecutor();
    private final ExecutorService resolvePool = Executors.newSingleThreadExecutor();
    private final ExecutorService autoCachePool = Executors.newSingleThreadExecutor();
    private final java.util.Random shuffleRng = new java.util.Random();
    private MediaPlayer player;
    private MediaPlayer nextPreparedPlayer;
    private QueueTrackItem nextPreparedTrack;
    private String nextPreparedUrl = "";
    private Map<String, String> nextPreparedHeaders = Collections.emptyMap();
    private String nextPreparedExt = "mp3";
    private boolean nextPreparedLinked = false;
    private long nextPreparedForSeq = 0L;
    private MediaSession mediaSession;
    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private PowerManager powerManager;
    private PowerManager.WakeLock transitionWakeLock;
    private DesktopLyricOverlay desktopLyric;
    private MusicCacheStore cacheStore;
    private NativeLxEngine nativeLxEngine;

    private final List<QueueTrackItem> nativeQueue = new ArrayList<>();
    private volatile String loopMode = "list";
    private volatile String preferredQuality = "320k";
    private volatile boolean autoCacheEnabled = true;
    private volatile String lxSourceId = "";
    private volatile String lxScriptCode = "";
    private volatile PreloadedStream jsPreloadedNext = null;
    private volatile boolean appVisible = true;

    private String currentTrackId = "";
    private String currentTitle = "极光睡眠 · 自由音乐";
    private String currentArtist = "";
    private String currentCoverUrl = "";
    private String currentStreamUrl = "";
    private Map<String, String> currentStreamHeaders = Collections.emptyMap();
    private String currentStreamExt = "mp3";
    private Bitmap currentAlbumArt = null;
    private long coverLoadSeq = 0L;
    private String status = "idle"; // idle | loading | playing | paused | error
    private int durationMs = 0;
    private float baseVolume = 0.85f;
    private long sleepTimerEndAt = 0L;
    private boolean isForeground = false;
    private long lastJsPlaySeq = 0L;
    private long nativePlaybackGen = 0L;
    private volatile boolean pendingTrackSyncOnResume = false;
    private boolean desiredPlaying = false;
    private boolean noisyReceiverRegistered = false;
    private long pendingPetBubbleUntilMs = 0L;
    private int tickCounter = 0;
    private final Runnable prefetchNextRunnable = this::prefetchNextTrackInBackground;
    private final Runnable autoCacheCurrentRunnable = this::autoCacheCurrentTrackInBackground;

    /** 耳机拔出或蓝牙音频断开时自动暂停，防止外放突然响起（仅播放态动态注册，零待机耗电） */
    private final BroadcastReceiver noisyReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent != null && AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) {
                if ("playing".equals(status) || desiredPlaying) {
                    pauseInternal();
                }
            }
        }
    };

    private void registerNoisyReceiver() {
        if (noisyReceiverRegistered) return;
        try {
            IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
            if (Build.VERSION.SDK_INT >= 33) {
                registerReceiver(noisyReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(noisyReceiver, filter);
            }
            noisyReceiverRegistered = true;
        } catch (Exception ignored) {
            noisyReceiverRegistered = false;
        }
    }

    private void unregisterNoisyReceiver() {
        if (!noisyReceiverRegistered) return;
        noisyReceiverRegistered = false;
        try {
            unregisterReceiver(noisyReceiver);
        } catch (Exception ignored) {
            /* ignore */
        }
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
            if (player != null && "playing".equals(status)) {
                if (sleepTimerEndAt > 0L) {
                    long rem = sleepTimerEndAt - System.currentTimeMillis();
                    if (rem <= 0L) {
                        sleepTimerEndAt = 0L;
                        pauseInternal();
                        emitAction("sleepTimerEnded");
                        return;
                    }
                    float fade = MusicPlayerLogic.computeFadeFactor(rem);
                    applyPlayerVolume(baseVolume * fade);
                }
                int posMs = getCurrentPositionMs();
                boolean interactive = powerManager == null || powerManager.isInteractive();
                boolean lyricActive = desktopLyric != null && desktopLyric.isAttached() && interactive;
                if (lyricActive) {
                    desktopLyric.updatePosition(posMs);
                }
                tickCounter++;
                // 桌面歌词 250ms 细腻刷新；App 在前台时每 500ms 同步 JS 进度，切后台停止轰炸 WebView 防消息队列积压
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

    private final AudioManager.OnAudioFocusChangeListener focusListener = focusChange -> {
        if (focusChange == AudioManager.AUDIOFOCUS_LOSS) {
            pauseInternal();
        } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            pauseInternal();
        } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
            applyPlayerVolume(baseVolume * 0.25f);
        } else if (focusChange == AudioManager.AUDIOFOCUS_GAIN) {
            if (desiredPlaying) applyPlayerVolume(baseVolume);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        sInstance = this;
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        powerManager = (PowerManager) getSystemService(Context.POWER_SERVICE);
        cacheStore = new MusicCacheStore(this);
        nativeLxEngine = new NativeLxEngine(this);
        loadPersistedPlaybackContext();
        desktopLyric = new DesktopLyricOverlay(this, new DesktopLyricOverlay.Listener() {
            @Override
            public void onControlAction(String action) {
                if ("toggle".equals(action)) {
                    if ("playing".equals(status) || ("loading".equals(status) && desiredPlaying)) pauseInternal();
                    else resumeInternal();
                } else if ("next".equals(action)) {
                    advanceQueueNatively(false, true);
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
        ensureChannel();
        initMediaSession();
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(ticker);
        handler.removeCallbacks(prefetchNextRunnable);
        handler.removeCallbacks(autoCacheCurrentRunnable);
        unregisterNoisyReceiver();
        releaseTransitionWakeLock();
        releaseNextPreparedPlayer();
        artPool.shutdownNow();
        resolvePool.shutdownNow();
        autoCachePool.shutdownNow();
        if (nativeLxEngine != null) {
            nativeLxEngine.close();
            nativeLxEngine = null;
        }
        if (desktopLyric != null) {
            desktopLyric.destroy();
            desktopLyric = null;
        }
        releasePlayer();
        abandonFocus();
        status = "idle";
        currentTrackId = "";
        syncPetSharedState(null);
        if (mediaSession != null) {
            mediaSession.setActive(false);
            mediaSession.release();
            mediaSession = null;
        }
        sInstance = null;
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
                String trackId = intent.getStringExtra("trackId");
                String title = intent.getStringExtra("title");
                String artist = intent.getStringExtra("artist");
                String url = intent.getStringExtra("url");
                String coverUrl = intent.getStringExtra("coverUrl");
                String cachedPath = intent.getStringExtra("cachedPath");
                @SuppressWarnings("unchecked")
                HashMap<String, String> headers = (HashMap<String, String>) intent.getSerializableExtra("headers");
                startPlayback(trackId, title, artist, url, coverUrl, cachedPath, headers);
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
                sleepTimerEndAt = sec > 0 ? System.currentTimeMillis() + sec * 1000L : 0L;
                applyPlayerVolume(baseVolume);
                emitState(null);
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
                appVisible = visible;
                if (desktopLyric != null) {
                    desktopLyric.setAppInForeground(visible);
                    if (!visible && "playing".equals(status)) {
                        desktopLyric.updatePosition(getCurrentPositionMs());
                    }
                }
                // 切回前台瞬间主动对齐后台已切换的曲目与实时进度（后台期间已静默停止 500ms 跨桥轰炸）
                if (visible && currentTrackId != null && !currentTrackId.isEmpty()) {
                    if (pendingTrackSyncOnResume) {
                        pendingTrackSyncOnResume = false;
                        emitTrackChanged(currentTrackId);
                    }
                    emitState(null);
                }
                break;
            }
            case ACTION_SYNC_QUEUE: {
                String queueJson = intent.getStringExtra("queueJson");
                String nextLoop = intent.getStringExtra("loopMode");
                String nextQuality = intent.getStringExtra("quality");
                if (intent.hasExtra("autoCache")) {
                    autoCacheEnabled = intent.getBooleanExtra("autoCache", true);
                }
                applySyncedQueue(queueJson, nextLoop, nextQuality, true);
                break;
            }
            case ACTION_SYNC_LX_SCRIPT: {
                String srcId = intent.getStringExtra("sourceId");
                String code = intent.getStringExtra("scriptCode");
                lxSourceId = srcId != null ? srcId : "";
                lxScriptCode = code != null ? code : "";
                jsPreloadedNext = null;
                getSharedPreferences(SHARED_PREFS, Context.MODE_PRIVATE).edit()
                        .putString(K_MUSIC_LX_SOURCE_ID, lxSourceId)
                        .putString(K_MUSIC_LX_SCRIPT, lxScriptCode)
                        .apply();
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
                    if ("playing".equals(status) && nextPreparedPlayer == null) {
                        scheduleNativePrefetchNext();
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
                advanceQueueNatively(false, true);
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
        try {
            return player != null ? Math.max(0, player.getCurrentPosition()) : 0;
        } catch (Exception e) {
            return 0;
        }
    }

    public int getDurationMs() { return durationMs; }
    public String getStatus() { return status; }
    public String getCurrentTrackId() { return currentTrackId; }
    public long getSleepTimerEndAt() { return sleepTimerEndAt; }
    public DesktopLyricOverlay getDesktopLyric() { return desktopLyric; }

    private void startPlayback(
            String trackId,
            String title,
            String artist,
            String rawUrl,
            String coverUrl,
            String cachedPath,
            Map<String, String> rawHeaders
    ) {
        handler.removeCallbacks(ticker);
        handler.removeCallbacks(prefetchNextRunnable);
        handler.removeCallbacks(autoCacheCurrentRunnable);
        releaseNextPreparedPlayer();
        releasePlayer();

        String nextTrackId = trackId != null ? trackId : "";
        boolean trackChanged = !nextTrackId.equals(currentTrackId);
        currentTrackId = nextTrackId;
        currentTitle = (title != null && !title.isEmpty()) ? title : "自由音乐";
        currentArtist = artist != null ? artist : "";
        currentStreamUrl = "";
        currentStreamHeaders = Collections.emptyMap();
        currentStreamExt = "mp3";
        durationMs = 0;
        desiredPlaying = true;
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

        if (!requestFocus()) {
            releaseTransitionWakeLock();
            desiredPlaying = false;
            status = "error";
            emitState("无法获取系统音频焦点");
            return;
        }

        try {
            MediaPlayer mp = new MediaPlayer();
            mp.setWakeMode(getApplicationContext(), PowerManager.PARTIAL_WAKE_LOCK);
            mp.setAudioAttributes(
                    new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                            .build()
            );

            File cached = (cachedPath != null && !cachedPath.isEmpty()) ? new File(cachedPath) : null;
            if (cached != null && cached.isFile() && cached.length() > 0) {
                mp.setDataSource(cached.getAbsolutePath());
                loadLocalOfflineLyricsForDesktop(currentTrackId);
            } else {
                String safeUrl = MusicPlayerLogic.normalizeHttpsUrl(rawUrl);
                if (safeUrl == null) {
                    mp.release();
                    releaseTransitionWakeLock();
                    status = "error";
                    emitState("音频地址不是有效的 HTTPS 链接");
                    return;
                }
                Map<String, String> headers = MusicPlayerLogic.sanitizeHeaders(rawHeaders);
                currentStreamUrl = safeUrl;
                currentStreamHeaders = headers;
                currentStreamExt = inferExtFromUrl(safeUrl, preferredQuality);
                mp.setDataSource(getApplicationContext(), Uri.parse(safeUrl), headers);
            }

            mp.setOnPreparedListener(prepared -> {
                if (player != prepared) return;
                durationMs = Math.max(0, prepared.getDuration());
                applyPlayerVolume(baseVolume);
                releaseTransitionWakeLock();
                if (!desiredPlaying) {
                    status = "paused";
                    if (desktopLyric != null) desktopLyric.setPlayingState(false, currentTitle, currentArtist);
                    updateMetadata();
                    updateMediaSessionState();
                    promoteForeground();
                    emitState(null);
                    return;
                }
                prepared.start();
                status = "playing";
                registerNoisyReceiver();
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
            });

            attachActivePlayerListeners(mp);

            player = mp;
            mp.prepareAsync();
        } catch (Exception e) {
            releasePlayer();
            releaseTransitionWakeLock();
            status = "error";
            emitState("播放器初始化失败: " + e.getMessage());
        }
    }

    private void attachActivePlayerListeners(MediaPlayer mp) {
        mp.setOnCompletionListener(completed -> {
            if (player != completed) return;
            handler.removeCallbacks(ticker);
            handler.removeCallbacks(prefetchNextRunnable);
            handler.removeCallbacks(autoCacheCurrentRunnable);
            // 优先走 0ms 无缝接力：setNextMediaPlayer 已由底层音频管线直接无缝开播下一首
            if (nextPreparedPlayer != null && nextPreparedLinked && nextPreparedTrack != null) {
                promoteGaplessNextTrack(completed);
                return;
            }
            unregisterNoisyReceiver();
            status = "paused";
            pendingPetBubbleUntilMs = 0L;
            if (desktopLyric != null) desktopLyric.setPlayingState(false, currentTitle, currentArtist);
            updateMediaSessionState();
            if (appVisible) emitState(null);
            syncPetSharedState(null);
            advanceQueueNatively(true, true);
        });

        mp.setOnErrorListener((ep, what, extra) -> {
            if (player != ep) return true;
            handler.removeCallbacks(ticker);
            handler.removeCallbacks(prefetchNextRunnable);
            handler.removeCallbacks(autoCacheCurrentRunnable);
            unregisterNoisyReceiver();
            releaseTransitionWakeLock();
            status = "error";
            pendingPetBubbleUntilMs = 0L;
            if (desktopLyric != null) desktopLyric.setPlayingState(false, currentTitle, currentArtist);
            updateMediaSessionState();
            emitState("音频流解码或加载失败 (" + what + "/" + extra + ")");
            syncPetSharedState(null);
            return true;
        });
    }

    /** setNextMediaPlayer 已无缝开播后，0ms 交接控制权、更新锁屏/桌词并立即为再下一首预热 */
    private void promoteGaplessNextTrack(MediaPlayer finishedOld) {
        MediaPlayer promoted = nextPreparedPlayer;
        QueueTrackItem nextTrack = nextPreparedTrack;
        String promotedUrl = nextPreparedUrl;
        Map<String, String> promotedHeaders = nextPreparedHeaders;
        String promotedExt = nextPreparedExt;

        nextPreparedPlayer = null;
        nextPreparedTrack = null;
        nextPreparedUrl = "";
        nextPreparedHeaders = Collections.emptyMap();
        nextPreparedExt = "mp3";
        nextPreparedLinked = false;
        nextPreparedForSeq = 0L;

        try {
            finishedOld.setOnCompletionListener(null);
            finishedOld.setOnErrorListener(null);
            finishedOld.release();
        } catch (Exception ignored) { /* ignore */ }

        player = promoted;
        nativePlaybackGen++;
        if (!appVisible) pendingTrackSyncOnResume = true;
        currentTrackId = nextTrack.id;
        currentTitle = !nextTrack.title.isEmpty() ? nextTrack.title : "自由音乐";
        currentArtist = nextTrack.artist;
        currentStreamUrl = promotedUrl;
        currentStreamHeaders = promotedHeaders;
        currentStreamExt = promotedExt;
        currentAlbumArt = null;
        currentCoverUrl = "";
        desiredPlaying = true;
        status = "playing";
        try {
            durationMs = Math.max(0, promoted.getDuration());
        } catch (Exception ignored) {
            durationMs = 0;
        }
        applyPlayerVolume(baseVolume);
        attachActivePlayerListeners(promoted);
        registerNoisyReceiver();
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
        syncPetSharedState(null);
        emitTrackChanged(currentTrackId);
        if (appVisible) emitState(null);

        handler.removeCallbacks(ticker);
        handler.postDelayed(ticker, 250L);
        scheduleNativePrefetchNext();
        scheduleAutoCacheCurrent();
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
                conn.setRequestProperty(
                        "User-Agent",
                        "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
                );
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
        unregisterNoisyReceiver();
        releaseTransitionWakeLock();
        if (player != null) {
            try {
                if (player.isPlaying()) player.pause();
            } catch (Exception ignored) {}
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
        if (player == null) return;
        if (!requestFocus()) return;
        desiredPlaying = true;
        try {
            applyPlayerVolume(baseVolume);
            player.start();
            status = "playing";
            registerNoisyReceiver();
            if (desktopLyric != null) {
                desktopLyric.setPlayingState(true, currentTitle, currentArtist);
                desktopLyric.updatePosition(getCurrentPositionMs());
            }
            updateMediaSessionState();
            promoteForeground();
            emitState(null);
            syncPetSharedState(consumePetBubble() ? "started" : null);
            handler.removeCallbacks(ticker);
            handler.postDelayed(ticker, 250L);
            if (nextPreparedPlayer == null) scheduleNativePrefetchNext();
        } catch (Exception e) {
            desiredPlaying = false;
            pendingPetBubbleUntilMs = 0L;
            status = "error";
            emitState("恢复播放失败");
            syncPetSharedState(null);
        }
    }

    private void seekInternal(int posMs) {
        if (player == null) return;
        try {
            int clamped = Math.max(0, durationMs > 0 ? Math.min(durationMs, posMs) : posMs);
            player.seekTo(clamped);
            if (desktopLyric != null) desktopLyric.updatePosition(clamped);
            updateMediaSessionState();
            emitState(null);
        } catch (Exception ignored) {}
    }

    private void stopInternal() {
        desiredPlaying = false;
        pendingPetBubbleUntilMs = 0L;
        nativePlaybackGen++;
        pendingTrackSyncOnResume = false;
        handler.removeCallbacks(ticker);
        handler.removeCallbacks(prefetchNextRunnable);
        handler.removeCallbacks(autoCacheCurrentRunnable);
        unregisterNoisyReceiver();
        releaseTransitionWakeLock();
        releaseNextPreparedPlayer();
        sleepTimerEndAt = 0L;
        if (desktopLyric != null) {
            desktopLyric.setPlayingState(false, currentTitle, currentArtist);
        }
        releasePlayer();
        abandonFocus();
        status = "idle";
        currentTrackId = "";
        durationMs = 0;
        updateMediaSessionState();
        emitState(null);
        syncPetSharedState(null);
        if (isForeground) {
            stopForeground(STOP_FOREGROUND_REMOVE);
            isForeground = false;
        }
        stopSelf();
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
        if (player != null && "paused".equals(status) && currentTrackId != null && !currentTrackId.isEmpty()) {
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

        if (!nativeQueue.isEmpty() && currentTrackId != null && !currentTrackId.isEmpty()) {
            armPetBubble();
            advanceQueueNatively(false, true);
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
        List<MusicPlayerLogic.LyricEntry> trans = parseRawLrcLines(transLrc);
        if (trans.isEmpty()) return main;
        List<MusicPlayerLogic.LyricEntry> merged = new ArrayList<>(main.size());
        for (MusicPlayerLogic.LyricEntry m : main) {
            String bestTr = "";
            long bestDiff = 351L;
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

    private void releasePlayer() {
        if (player != null) {
            try {
                player.reset();
                player.release();
            } catch (Exception ignored) {}
            player = null;
        }
    }

    private void applyPlayerVolume(float v) {
        float clamped = Math.max(0f, Math.min(1f, v));
        if (player != null) {
            try {
                player.setVolume(clamped, clamped);
            } catch (Exception ignored) {}
        }
    }

    private boolean requestFocus() {
        if (audioManager == null) return true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (focusRequest == null) {
                focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                        .setAudioAttributes(
                                new AudioAttributes.Builder()
                                        .setUsage(AudioAttributes.USAGE_MEDIA)
                                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                                        .build()
                        )
                        .setOnAudioFocusChangeListener(focusListener)
                        .build();
            }
            return audioManager.requestAudioFocus(focusRequest) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        }
        //noinspection deprecation
        return audioManager.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN)
                == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
    }

    private void abandonFocus() {
        if (audioManager == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && focusRequest != null) {
            audioManager.abandonAudioFocusRequest(focusRequest);
        } else {
            //noinspection deprecation
            audioManager.abandonAudioFocus(focusListener);
        }
    }

    private void initMediaSession() {
        mediaSession = new MediaSession(this, "SomnaCareMusicSession");
        mediaSession.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { resumeInternal(); }
            @Override public void onPause() { pauseInternal(); }
            @Override public void onSkipToNext() { advanceQueueNatively(false, true); }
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

    private void promoteForeground() {
        boolean playingNow = "playing".equals(status) || "loading".equals(status);
        int iconRes = getApplicationInfo().icon;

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

        // 开启桌面歌词时在通知栏附带一键「解锁歌词 / 锁词」快捷入口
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
            cb.onStateChanged(status, currentTrackId, getCurrentPositionMs(), durationMs, sleepTimerEndAt, error);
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

    // ================= 原生有序队列、独立 V8 音源解析、0ms 无缝预载与 500MB LRU 自动缓存 =================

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

    private void loadPersistedPlaybackContext() {
        try {
            SharedPreferences sp = getSharedPreferences(SHARED_PREFS, Context.MODE_PRIVATE);
            autoCacheEnabled = sp.getBoolean(K_MUSIC_AUTO_CACHE, true);
            lxSourceId = sp.getString(K_MUSIC_LX_SOURCE_ID, "");
            lxScriptCode = sp.getString(K_MUSIC_LX_SCRIPT, "");
            String qJson = sp.getString(K_MUSIC_QUEUE_JSON, "");
            String lm = sp.getString(K_MUSIC_LOOP_MODE, "list");
            String pq = sp.getString(K_MUSIC_QUALITY, "320k");
            applySyncedQueue(qJson, lm, pq, false);
        } catch (Exception ignored) {
            /* ignore */
        }
    }

    private void applySyncedQueue(String queueJson, String nextLoop, String nextQuality, boolean persist) {
        if (nextLoop != null && !nextLoop.isEmpty()) {
            loopMode = nextLoop;
        }
        if (nextQuality != null && !nextQuality.isEmpty()) {
            preferredQuality = nextQuality;
        }
        if (queueJson != null && !queueJson.trim().isEmpty()) {
            List<QueueTrackItem> parsed = parseQueueJson(queueJson);
            synchronized (nativeQueue) {
                nativeQueue.clear();
                nativeQueue.addAll(parsed);
            }
        }
        if (persist) {
            SharedPreferences.Editor ed = getSharedPreferences(SHARED_PREFS, Context.MODE_PRIVATE).edit()
                    .putString(K_MUSIC_LOOP_MODE, loopMode)
                    .putString(K_MUSIC_QUALITY, preferredQuality)
                    .putBoolean(K_MUSIC_AUTO_CACHE, autoCacheEnabled);
            if (queueJson != null) {
                ed.putString(K_MUSIC_QUEUE_JSON, queueJson);
            }
            ed.apply();
            if ("playing".equals(status)) {
                releaseNextPreparedPlayer();
                scheduleNativePrefetchNext();
            }
        }
    }

    private static List<QueueTrackItem> parseQueueJson(String raw) {
        List<QueueTrackItem> out = new ArrayList<>();
        if (raw == null || raw.trim().isEmpty()) return out;
        try {
            JSONArray arr = new JSONArray(raw);
            int cap = Math.min(arr.length(), 300);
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

    private void releaseNextPreparedPlayer() {
        if (nextPreparedLinked && player != null) {
            try {
                player.setNextMediaPlayer(null);
            } catch (Exception ignored) {
                /* ignore */
            }
        }
        nextPreparedLinked = false;
        if (nextPreparedPlayer != null) {
            try {
                nextPreparedPlayer.reset();
                nextPreparedPlayer.release();
            } catch (Exception ignored) {
                /* ignore */
            }
            nextPreparedPlayer = null;
        }
        nextPreparedTrack = null;
        nextPreparedUrl = "";
        nextPreparedHeaders = Collections.emptyMap();
        nextPreparedExt = "mp3";
        nextPreparedForSeq = 0L;
    }

    private void scheduleNativePrefetchNext() {
        handler.removeCallbacks(prefetchNextRunnable);
        if (!desiredPlaying || !"playing".equals(status)) return;
        handler.postDelayed(prefetchNextRunnable, 1200L);
    }

    private QueueTrackItem pickQueueTarget(boolean autoAdvance, boolean forward) {
        synchronized (nativeQueue) {
            int size = nativeQueue.size();
            if (size == 0) return null;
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

    private void prefetchNextTrackInBackground() {
        if (!desiredPlaying || !"playing".equals(status)) return;
        final long gen = nativePlaybackGen;
        final QueueTrackItem target = pickQueueTarget(true, true);
        if (target == null) return;
        if (nextPreparedTrack != null && target.id.equals(nextPreparedTrack.id) && nextPreparedForSeq == gen) {
            return;
        }

        resolvePool.execute(() -> {
            if (gen != nativePlaybackGen || !desiredPlaying) return;
            ResolvedNativeSource src = resolveTrackSourceNatively(target);
            if (src == null) return;
            handler.post(() -> {
                if (gen != nativePlaybackGen || !desiredPlaying || !"playing".equals(status) || player == null) {
                    return;
                }
                prepareNextMediaPlayer(target, src, gen);
            });
        });
    }

    private void prepareNextMediaPlayer(QueueTrackItem track, ResolvedNativeSource src, long forGen) {
        releaseNextPreparedPlayer();
        try {
            MediaPlayer nextMp = new MediaPlayer();
            nextMp.setWakeMode(getApplicationContext(), PowerManager.PARTIAL_WAKE_LOCK);
            nextMp.setAudioAttributes(
                    new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                            .build()
            );
            if (src.cachedPath != null && !src.cachedPath.isEmpty()) {
                nextMp.setDataSource(src.cachedPath);
            } else {
                if (src.url == null || src.url.isEmpty()) {
                    nextMp.release();
                    return;
                }
                nextMp.setDataSource(getApplicationContext(), Uri.parse(src.url), src.headers);
            }
            nextMp.setOnPreparedListener(prepared -> {
                if (nextPreparedPlayer != prepared) {
                    try { prepared.release(); } catch (Exception ignored) {}
                    return;
                }
                if (forGen != nativePlaybackGen || !desiredPlaying || player == null || !"playing".equals(status)) {
                    releaseNextPreparedPlayer();
                    return;
                }
                try {
                    prepared.setVolume(baseVolume, baseVolume);
                    player.setNextMediaPlayer(prepared);
                    nextPreparedLinked = true;
                } catch (Exception ignored) {
                    releaseNextPreparedPlayer();
                }
            });
            nextMp.setOnErrorListener((ep, what, extra) -> {
                if (nextPreparedPlayer == ep) {
                    releaseNextPreparedPlayer();
                }
                return true;
            });

            nextPreparedPlayer = nextMp;
            nextPreparedTrack = track;
            nextPreparedUrl = src.url != null ? src.url : "";
            nextPreparedHeaders = src.headers != null ? src.headers : Collections.emptyMap();
            nextPreparedExt = src.ext != null ? src.ext : "mp3";
            nextPreparedForSeq = forGen;
            nextPreparedLinked = false;
            nextMp.prepareAsync();
        } catch (Exception ignored) {
            releaseNextPreparedPlayer();
        }
    }

    private static final class ResolvedNativeSource {
        final String cachedPath;
        final String url;
        final Map<String, String> headers;
        final String ext;

        ResolvedNativeSource(String cachedPath, String url, Map<String, String> headers, String ext) {
            this.cachedPath = cachedPath;
            this.url = url;
            this.headers = headers != null ? headers : Collections.emptyMap();
            this.ext = ext != null ? ext : "mp3";
        }
    }

    private ResolvedNativeSource resolveTrackSourceNatively(QueueTrackItem track) {
        if (track == null || track.id.isEmpty()) return null;
        // 1. 优先命中本地离线缓存（0ms 零网络）
        if (cacheStore != null) {
            File cached = cacheStore.findCachedFile(track.id);
            if (cached != null && cached.isFile() && cached.length() > 0) {
                return new ResolvedNativeSource(cached.getAbsolutePath(), "", Collections.emptyMap(), "mp3");
            }
        }
        // 2. 命中前端预推直链缓存
        PreloadedStream pre = jsPreloadedNext;
        if (pre != null && track.id.equals(pre.trackId) && System.currentTimeMillis() < pre.expiresAtMs) {
            return new ResolvedNativeSource(null, pre.url, pre.headers, pre.ext);
        }
        // 3. 原生独立 V8 沙箱直接执行洛雪音源脚本（脱离 WebView，后台永不冻结）
        String code = lxScriptCode;
        if (nativeLxEngine != null && code != null && !code.isEmpty() && isLxPlatform(track.platform)) {
            try {
                JSONObject musicInfo = buildMusicInfoJson(track);
                NativeLxEngine.ResolvedStream res = nativeLxEngine.resolveMusicUrl(
                        code,
                        track.platform,
                        preferredQuality,
                        musicInfo,
                        9000
                );
                if (res != null && res.url != null) {
                    return new ResolvedNativeSource(null, res.url, res.headers, res.ext);
                }
            } catch (Exception ignored) {
                /* 交给调用方回落 WebView */
            }
        }
        return null;
    }

    private void advanceQueueNatively(boolean autoAdvance, boolean forward) {
        // 手动或自动切下一首时，若下一首（含随机模式下预先选好的曲目）已预准备完毕，直接 0ms 启动！
        QueueTrackItem target = pickQueueTarget(autoAdvance, forward);
        if (forward && "shuffle".equals(loopMode) && nextPreparedPlayer != null && nextPreparedLinked
                && nextPreparedTrack != null && !nextPreparedTrack.id.equals(currentTrackId)) {
            target = nextPreparedTrack;
        }
        if (target == null) {
            emitAction(autoAdvance ? "ended" : (forward ? "next" : "prev"));
            return;
        }

        if (forward && nextPreparedPlayer != null && nextPreparedTrack != null
                && target.id.equals(nextPreparedTrack.id) && nextPreparedLinked) {
            MediaPlayer ready = nextPreparedPlayer;
            QueueTrackItem nextTrack = nextPreparedTrack;
            String readyUrl = nextPreparedUrl;
            Map<String, String> readyHeaders = nextPreparedHeaders;
            String readyExt = nextPreparedExt;
            nextPreparedPlayer = null;
            nextPreparedTrack = null;
            nextPreparedLinked = false;
            nextPreparedForSeq = 0L;

            handler.removeCallbacks(ticker);
            handler.removeCallbacks(prefetchNextRunnable);
            handler.removeCallbacks(autoCacheCurrentRunnable);
            releasePlayer();
            if (requestFocus()) {
                try {
                    player = ready;
                    nativePlaybackGen++;
                    if (!appVisible) pendingTrackSyncOnResume = true;
                    currentTrackId = nextTrack.id;
                    currentTitle = !nextTrack.title.isEmpty() ? nextTrack.title : "自由音乐";
                    currentArtist = nextTrack.artist;
                    currentStreamUrl = readyUrl;
                    currentStreamHeaders = readyHeaders;
                    currentStreamExt = readyExt;
                    currentAlbumArt = null;
                    currentCoverUrl = "";
                    desiredPlaying = true;
                    durationMs = Math.max(0, ready.getDuration());
                    applyPlayerVolume(baseVolume);
                    attachActivePlayerListeners(ready);
                    ready.start();
                    status = "playing";
                    registerNoisyReceiver();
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
                    handler.postDelayed(ticker, 250L);
                    scheduleNativePrefetchNext();
                    scheduleAutoCacheCurrent();
                    return;
                } catch (Exception ignored) {
                    try { ready.release(); } catch (Exception ignored2) {}
                }
            }
        }

        final QueueTrackItem resolvedTarget = target;
        acquireTransitionWakeLock();
        final long gen = ++nativePlaybackGen;
        desiredPlaying = true;
        resolvePool.execute(() -> {
            ResolvedNativeSource src = resolveTrackSourceNatively(resolvedTarget);
            handler.post(() -> {
                if (gen != nativePlaybackGen || !desiredPlaying) {
                    releaseTransitionWakeLock();
                    return;
                }
                if (src != null) {
                    if (!appVisible) pendingTrackSyncOnResume = true;
                    startPlayback(
                            resolvedTarget.id,
                            resolvedTarget.title,
                            resolvedTarget.artist,
                            src.url,
                            resolvedTarget.coverUrl,
                            src.cachedPath,
                            src.headers
                    );
                    emitTrackChanged(resolvedTarget.id);
                } else {
                    releaseTransitionWakeLock();
                    emitAction(autoAdvance ? "ended" : (forward ? "next" : "prev"));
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
                cacheStore.downloadToCache(tid, url, hdrs, ext);
            } catch (Exception ignored) {
                /* 后台静默自动缓存失败不影响播放 */
            }
        });
    }

    private static boolean isLxPlatform(String platform) {
        if (platform == null) return false;
        String p = platform.trim().toLowerCase(java.util.Locale.ROOT);
        return "kw".equals(p) || "wy".equals(p) || "tx".equals(p) || "kg".equals(p) || "mg".equals(p);
    }

    private static JSONObject buildMusicInfoJson(QueueTrackItem track) {
        JSONObject info = new JSONObject();
        try {
            if (track.extra != null) {
                java.util.Iterator<String> keys = track.extra.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    info.put(k, track.extra.opt(k));
                }
            }
            info.put("id", track.rawId);
            if (!info.has("songmid")) info.put("songmid", track.rawId);
            if (!info.has("hash")) info.put("hash", track.rawId);
            info.put("name", track.title);
            info.put("singer", track.artist);
            info.put("albumName", track.album);
        } catch (Exception ignored) {
            /* ignore */
        }
        return info;
    }

    private static String inferExtFromUrl(String url, String quality) {
        String lower = url != null ? url.toLowerCase(java.util.Locale.ROOT) : "";
        if (lower.contains(".flac")) return "flac";
        if (lower.contains(".m4a")) return "m4a";
        if (lower.contains(".ogg")) return "ogg";
        if (lower.contains(".wav")) return "wav";
        if (lower.contains(".aac")) return "aac";
        return "flac".equalsIgnoreCase(quality) ? "flac" : "mp3";
    }
}
