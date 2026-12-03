package com.somnacare.musicplayer;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.TextPaint;
import android.text.TextUtils;
import android.util.DisplayMetrics;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.Collections;
import java.util.List;

/**
 * 原生 Android 悬浮桌面歌词管理器（由 MusicPlaybackService 直驱，切后台零 WebView 耗电）：
 * - 双样式：默认「纯字细描边」（无底框，深色描边+微投影在亮/暗 App 均清晰可读）与「极光暗胶囊」；
 * - 单/双行：默认双行（当前句高亮 + 译文或下句预告淡显），支持切单行与字号 14–22sp；
 * - 交互：未锁定时纵向自由拖动定位并持久保存、轻点浮现 4 秒自动收起的迷你控制条；
 * - 锁定穿透：开启后叠加 FLAG_NOT_TOUCHABLE，点击直接穿透下方 App，可通过通知栏或应用内一键解锁；
 * - 自动显隐：播放中且处于其他 App 时浮现；暂停/停播/回到极光睡眠前台时自动隐去防重影。
 */
public final class DesktopLyricOverlay {
    private static final String PREFS = "somnacare_music_desktop_lyric";
    private static final String K_ENABLED = "enabled";
    private static final String K_LOCKED = "locked";
    private static final String K_TWO_LINES = "two_lines";
    private static final String K_STYLE = "style";
    private static final String K_FONT_SP = "font_sp";
    private static final String K_SHOW_TRANS = "show_trans";
    private static final String K_ACCENT = "accent_hex";
    private static final String K_Y_RATIO = "y_ratio";
    private static final long TOOLBAR_AUTO_HIDE_MS = 4000L;

    public interface Listener {
        void onControlAction(String action);
        void onConfigChanged(boolean enabled, boolean locked, boolean twoLines, String style, int fontSp, boolean showTrans);
    }

    private final Context ctx;
    private final WindowManager wm;
    private final SharedPreferences prefs;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Listener listener;
    private final int touchSlop;

    private boolean enabled;
    private boolean locked;
    private boolean twoLines;
    private String style; // "stroke" | "capsule"
    private int fontSp;
    private boolean showTranslation;
    private int accentColor = 0xFF818CF8;
    private String accentHex = "#818cf8";
    private float yRatio;

    private boolean appInForeground = true;
    private boolean playing = false;
    private long lyricOffsetMs = 0L;
    private String currentTitle = "";
    private String currentArtist = "";
    private List<MusicPlayerLogic.LyricEntry> lyrics = Collections.emptyList();
    private String lastPrimary = "";
    private String lastSecondary = "";

    private LinearLayout rootView;
    private LinearLayout lyricBox;
    private StrokeTextView primaryView;
    private StrokeTextView secondaryView;
    private LinearLayout toolbarView;
    private TextView playPauseBtn;
    private TextView lineToggleBtn;
    private WindowManager.LayoutParams layoutParams;
    private boolean attached = false;
    private boolean toolbarVisible = false;

    private final Runnable hideToolbarRunnable = () -> setToolbarVisible(false);

    public DesktopLyricOverlay(Context context, Listener listener) {
        this.ctx = context.getApplicationContext();
        this.wm = (WindowManager) this.ctx.getSystemService(Context.WINDOW_SERVICE);
        this.prefs = this.ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        this.listener = listener;
        this.touchSlop = ViewConfiguration.get(this.ctx).getScaledTouchSlop();

        this.enabled = prefs.getBoolean(K_ENABLED, false);
        this.locked = prefs.getBoolean(K_LOCKED, false);
        this.twoLines = prefs.getBoolean(K_TWO_LINES, true);
        this.style = MusicPlayerLogic.normalizeDesktopLyricStyle(prefs.getString(K_STYLE, "stroke"));
        this.fontSp = MusicPlayerLogic.clampDesktopLyricFontSp(prefs.getInt(K_FONT_SP, 17));
        this.showTranslation = prefs.getBoolean(K_SHOW_TRANS, true);
        this.accentHex = prefs.getString(K_ACCENT, "#818cf8");
        this.accentColor = parseColorSafe(this.accentHex, 0xFF818CF8);
        this.yRatio = MusicPlayerLogic.clampDesktopLyricYRatio(prefs.getFloat(K_Y_RATIO, 0.14f));
    }

    public boolean canDrawOverlays() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(ctx);
    }

    public boolean isEnabled() {
        return enabled;
    }

    public boolean isLocked() {
        return locked;
    }

    public boolean isTwoLines() {
        return twoLines;
    }

    public String getStyle() {
        return style;
    }

    public int getFontSp() {
        return fontSp;
    }

    public boolean isShowTranslation() {
        return showTranslation;
    }

    public boolean isAttached() {
        return attached;
    }

    public void setAppInForeground(boolean foreground) {
        if (this.appInForeground == foreground) return;
        this.appInForeground = foreground;
        syncVisibility();
    }

    public void setPlayingState(boolean isPlaying, String title, String artist) {
        this.playing = isPlaying;
        if (title != null) this.currentTitle = title;
        if (artist != null) this.currentArtist = artist;
        if (playPauseBtn != null) {
            playPauseBtn.setText(isPlaying ? "暂停" : "播放");
        }
        syncVisibility();
    }

    public void setLyrics(List<MusicPlayerLogic.LyricEntry> entries, long offsetMs) {
        this.lyrics = entries != null ? entries : Collections.emptyList();
        this.lyricOffsetMs = offsetMs;
        this.lastPrimary = "";
        this.lastSecondary = "";
    }

    public void setLyricOffsetMs(long offsetMs) {
        this.lyricOffsetMs = offsetMs;
        this.lastPrimary = "";
        this.lastSecondary = "";
    }

    public void updateConfig(
            Boolean nextEnabled,
            Boolean nextLocked,
            Boolean nextTwoLines,
            String nextStyle,
            Integer nextFontSp,
            Boolean nextShowTrans,
            String nextAccentHex
    ) {
        if (nextEnabled != null) this.enabled = nextEnabled;
        if (nextLocked != null) this.locked = nextLocked;
        if (nextTwoLines != null) this.twoLines = nextTwoLines;
        if (nextStyle != null) this.style = MusicPlayerLogic.normalizeDesktopLyricStyle(nextStyle);
        if (nextFontSp != null) this.fontSp = MusicPlayerLogic.clampDesktopLyricFontSp(nextFontSp);
        if (nextShowTrans != null) this.showTranslation = nextShowTrans;
        if (nextAccentHex != null && !nextAccentHex.trim().isEmpty()) {
            this.accentHex = nextAccentHex.trim();
            this.accentColor = parseColorSafe(this.accentHex, 0xFF818CF8);
        }
        persistPrefs();
        if (this.locked) setToolbarVisible(false);
        this.lastPrimary = "";
        this.lastSecondary = "";
        applyVisualStyle();
        updateWindowFlags();
        syncVisibility();
        emitConfigChanged();
    }

    public void toggleLocked() {
        updateConfig(null, !this.locked, null, null, null, null, null);
    }

    public void updatePosition(long positionMs) {
        if (!attached || primaryView == null) return;
        MusicPlayerLogic.DesktopLyricDisplay display = MusicPlayerLogic.buildDesktopLyricDisplay(
                lyrics,
                positionMs,
                lyricOffsetMs,
                twoLines,
                showTranslation,
                currentTitle,
                currentArtist
        );
        if (!display.primary.equals(lastPrimary)) {
            lastPrimary = display.primary;
            primaryView.setText(display.primary.isEmpty() ? currentTitle : display.primary);
        }
        if (secondaryView != null) {
            if (!twoLines || display.secondary.isEmpty()) {
                if (secondaryView.getVisibility() != View.GONE) {
                    secondaryView.setVisibility(View.GONE);
                }
                lastSecondary = "";
            } else {
                if (secondaryView.getVisibility() != View.VISIBLE) {
                    secondaryView.setVisibility(View.VISIBLE);
                }
                if (!display.secondary.equals(lastSecondary)) {
                    lastSecondary = display.secondary;
                    secondaryView.setText(display.secondary);
                }
            }
        }
    }

    public void destroy() {
        handler.removeCallbacks(hideToolbarRunnable);
        detach();
    }

    private void syncVisibility() {
        boolean shouldShow = enabled && playing && !appInForeground && canDrawOverlays();
        if (shouldShow) {
            attach();
        } else {
            setToolbarVisible(false);
            detach();
        }
    }

    private void attach() {
        if (attached || wm == null) return;
        if (!canDrawOverlays()) return;
        ensureViewCreated();
        if (rootView == null || layoutParams == null) return;
        applyVisualStyle();
        updateWindowFlags();
        try {
            wm.addView(rootView, layoutParams);
            attached = true;
        } catch (Exception ignored) {
            attached = false;
        }
    }

    private void detach() {
        if (!attached || wm == null || rootView == null) return;
        try {
            wm.removeView(rootView);
        } catch (Exception ignored) {
            // ignore
        }
        attached = false;
    }

    private void ensureViewCreated() {
        if (rootView != null) return;

        DisplayMetrics dm = ctx.getResources().getDisplayMetrics();
        int screenH = Math.max(800, dm.heightPixels);

        rootView = new LinearLayout(ctx);
        rootView.setOrientation(LinearLayout.VERTICAL);
        rootView.setGravity(Gravity.CENTER_HORIZONTAL);
        rootView.setPadding(dp(12), dp(4), dp(12), dp(4));

        lyricBox = new LinearLayout(ctx);
        lyricBox.setOrientation(LinearLayout.VERTICAL);
        lyricBox.setGravity(Gravity.CENTER_HORIZONTAL);
        lyricBox.setPadding(dp(14), dp(8), dp(14), dp(8));

        primaryView = new StrokeTextView(ctx);
        primaryView.setGravity(Gravity.CENTER);
        primaryView.setMaxLines(1);
        primaryView.setEllipsize(TextUtils.TruncateAt.END);
        primaryView.setTypeface(Typeface.DEFAULT_BOLD);
        primaryView.setText(currentTitle);

        secondaryView = new StrokeTextView(ctx);
        secondaryView.setGravity(Gravity.CENTER);
        secondaryView.setMaxLines(1);
        secondaryView.setEllipsize(TextUtils.TruncateAt.END);
        secondaryView.setPadding(0, dp(3), 0, 0);

        lyricBox.addView(primaryView, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        ));
        lyricBox.addView(secondaryView, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        ));

        // 未锁定时点按浮现的极简调节工具条（4 秒自动收起）
        toolbarView = new LinearLayout(ctx);
        toolbarView.setOrientation(LinearLayout.HORIZONTAL);
        toolbarView.setGravity(Gravity.CENTER);
        toolbarView.setPadding(dp(8), dp(5), dp(8), dp(5));
        toolbarView.setVisibility(View.GONE);
        GradientDrawable barBg = new GradientDrawable();
        barBg.setColor(0xE60B0F1A);
        barBg.setCornerRadius(dp(18));
        barBg.setStroke(dp(1), 0x26FFFFFF);
        toolbarView.setBackground(barBg);

        addToolBtn("上首", () -> {
            resetToolbarTimer();
            if (listener != null) listener.onControlAction("prev");
        });
        playPauseBtn = addToolBtn(playing ? "暂停" : "播放", () -> {
            resetToolbarTimer();
            if (listener != null) listener.onControlAction("toggle");
        });
        addToolBtn("下首", () -> {
            resetToolbarTimer();
            if (listener != null) listener.onControlAction("next");
        });
        lineToggleBtn = addToolBtn(twoLines ? "双行" : "单行", () -> {
            resetToolbarTimer();
            updateConfig(null, null, !twoLines, null, null, null, null);
        });
        addToolBtn("A-", () -> {
            resetToolbarTimer();
            updateConfig(null, null, null, null, fontSp - 1, null, null);
        });
        addToolBtn("A+", () -> {
            resetToolbarTimer();
            updateConfig(null, null, null, null, fontSp + 1, null, null);
        });
        addToolBtn("锁词", () -> updateConfig(null, true, null, null, null, null, null));
        addToolBtn("关", () -> updateConfig(false, null, null, null, null, null, null));

        rootView.addView(lyricBox, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        ));
        LinearLayout.LayoutParams tbLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        tbLp.topMargin = dp(6);
        rootView.addView(toolbarView, tbLp);

        int overlayType = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE;

        layoutParams = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.WRAP_CONTENT,
                overlayType,
                computeFlags(),
                PixelFormat.TRANSLUCENT
        );
        layoutParams.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
        layoutParams.x = 0;
        layoutParams.y = Math.round(screenH * yRatio);

        bindTouchHandlers(lyricBox);
    }

    private TextView addToolBtn(String label, Runnable onClick) {
        TextView tv = new TextView(ctx);
        tv.setText(label);
        tv.setTextColor(0xFFE2E8F0);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f);
        tv.setPadding(dp(8), dp(4), dp(8), dp(4));
        tv.setOnClickListener(v -> onClick.run());
        toolbarView.addView(tv);
        return tv;
    }

    private void bindTouchHandlers(View dragTarget) {
        dragTarget.setOnTouchListener(new View.OnTouchListener() {
            private float downRawY;
            private int startY;
            private boolean dragging;

            @Override
            public boolean onTouch(View v, MotionEvent event) {
                if (locked || layoutParams == null || wm == null) return false;
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        downRawY = event.getRawY();
                        startY = layoutParams.y;
                        dragging = false;
                        return true;
                    case MotionEvent.ACTION_MOVE: {
                        float dy = event.getRawY() - downRawY;
                        if (!dragging && Math.abs(dy) > touchSlop) {
                            dragging = true;
                        }
                        if (dragging) {
                            int screenH = Math.max(800, ctx.getResources().getDisplayMetrics().heightPixels);
                            int minY = Math.round(screenH * 0.05f);
                            int maxY = Math.round(screenH * 0.84f);
                            layoutParams.y = Math.max(minY, Math.min(maxY, Math.round(startY + dy)));
                            if (attached && rootView != null) {
                                try {
                                    wm.updateViewLayout(rootView, layoutParams);
                                } catch (Exception ignored) { /* ignore */ }
                            }
                        }
                        return true;
                    }
                    case MotionEvent.ACTION_UP:
                    case MotionEvent.ACTION_CANCEL:
                        if (dragging) {
                            int screenH = Math.max(800, ctx.getResources().getDisplayMetrics().heightPixels);
                            yRatio = MusicPlayerLogic.clampDesktopLyricYRatio((float) layoutParams.y / (float) screenH);
                            persistPrefs();
                        } else if (event.getActionMasked() == MotionEvent.ACTION_UP) {
                            setToolbarVisible(!toolbarVisible);
                        }
                        return true;
                    default:
                        return false;
                }
            }
        });
    }

    private void setToolbarVisible(boolean visible) {
        toolbarVisible = visible && !locked;
        handler.removeCallbacks(hideToolbarRunnable);
        if (toolbarView != null) {
            toolbarView.setVisibility(toolbarVisible ? View.VISIBLE : View.GONE);
        }
        if (toolbarVisible) {
            resetToolbarTimer();
        }
    }

    private void resetToolbarTimer() {
        handler.removeCallbacks(hideToolbarRunnable);
        handler.postDelayed(hideToolbarRunnable, TOOLBAR_AUTO_HIDE_MS);
    }

    private int computeFlags() {
        int base = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL;
        if (locked) {
            base |= WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
        }
        return base;
    }

    private void updateWindowFlags() {
        if (layoutParams == null) return;
        layoutParams.flags = computeFlags();
        if (attached && wm != null && rootView != null) {
            try {
                wm.updateViewLayout(rootView, layoutParams);
            } catch (Exception ignored) { /* ignore */ }
        }
    }

    private void applyVisualStyle() {
        if (primaryView == null || secondaryView == null || lyricBox == null) return;
        boolean isCapsule = "capsule".equals(style);

        primaryView.setTextSize(TypedValue.COMPLEX_UNIT_SP, fontSp);
        primaryView.setTextColor(accentColor);
        primaryView.setStroke(isCapsule ? 0f : dpFloat(2.8f), 0xCC06080F);

        secondaryView.setTextSize(TypedValue.COMPLEX_UNIT_SP, Math.max(12, fontSp - 3));
        secondaryView.setTextColor(0xE0E2E8F0);
        secondaryView.setStroke(isCapsule ? 0f : dpFloat(2.2f), 0xBB06080F);

        if (isCapsule) {
            GradientDrawable bg = new GradientDrawable();
            bg.setColor(0xD80B0F1A);
            bg.setCornerRadius(dp(18));
            bg.setStroke(dp(1), 0x24FFFFFF);
            lyricBox.setBackground(bg);
        } else {
            lyricBox.setBackground(null);
        }

        if (lineToggleBtn != null) {
            lineToggleBtn.setText(twoLines ? "双行" : "单行");
        }
    }

    private void persistPrefs() {
        prefs.edit()
                .putBoolean(K_ENABLED, enabled)
                .putBoolean(K_LOCKED, locked)
                .putBoolean(K_TWO_LINES, twoLines)
                .putString(K_STYLE, style)
                .putInt(K_FONT_SP, fontSp)
                .putBoolean(K_SHOW_TRANS, showTranslation)
                .putString(K_ACCENT, accentHex)
                .putFloat(K_Y_RATIO, yRatio)
                .apply();
    }

    private void emitConfigChanged() {
        if (listener != null) {
            listener.onConfigChanged(enabled, locked, twoLines, style, fontSp, showTranslation);
        }
    }

    private int dp(int v) {
        return Math.round(v * ctx.getResources().getDisplayMetrics().density);
    }

    private float dpFloat(float v) {
        return v * ctx.getResources().getDisplayMetrics().density;
    }

    private static int parseColorSafe(String hex, int fallback) {
        try {
            return Color.parseColor(hex);
        } catch (Exception e) {
            return fallback;
        }
    }

    /** 带深色外描边的轻量文本视图：确保无底框模式下在亮白/纯黑第三方应用上均清晰锐利 */
    private static final class StrokeTextView extends TextView {
        private float strokeWidthPx = 0f;
        private int strokeColor = 0xCC06080F;
        private boolean drawingStroke = false;

        StrokeTextView(Context context) {
            super(context);
            setShadowLayer(4f, 0f, 1.5f, 0x99000000);
        }

        void setStroke(float widthPx, int color) {
            this.strokeWidthPx = widthPx;
            this.strokeColor = color;
            invalidate();
        }

        @Override
        public void invalidate() {
            if (!drawingStroke) {
                super.invalidate();
            }
        }

        @Override
        protected void onDraw(Canvas canvas) {
            if (strokeWidthPx > 0f) {
                drawingStroke = true;
                try {
                    int originalColor = getCurrentTextColor();
                    TextPaint paint = getPaint();
                    paint.setStyle(Paint.Style.STROKE);
                    paint.setStrokeJoin(Paint.Join.ROUND);
                    paint.setStrokeWidth(strokeWidthPx);
                    setTextColor(strokeColor);
                    super.onDraw(canvas);

                    paint.setStyle(Paint.Style.FILL);
                    setTextColor(originalColor);
                } finally {
                    drawingStroke = false;
                }
            }
            super.onDraw(canvas);
        }
    }
}
