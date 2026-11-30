package com.somnacare.gemmallm;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.widget.RemoteViews;

import com.somnacare.sleepwidgets.R;

/**
 * 2×1 睡眠速览桌面小组件（v1.47.0 防裁切水平双栏布局 + 监测中实时联动）：
 * 左栏紧凑展示评分与评级，右栏展示时长与起卧/连胜摘要，确保在任何 2×1 桌面格子完整显示绝不裁切。
 */
public class SleepWidgetProvider extends AppWidgetProvider {

    static final String K_WIDGET_SCORE = "widget_last_score";     // 昨晚评分（-1=无记录）
    static final String K_WIDGET_STREAK = "widget_streak";        // 连续达标夜数
    static final String K_WIDGET_BED = "widget_target_bed";       // 今晚目标就寝 'HH:MM'

    /** 纯函数：构建右栏副行文案（优先展示监测中 / 昨晚起卧时段 / 连胜 / 目标就寝） */
    static String buildSubLine(boolean isMonitoring, String lastBed, String lastWake, int streak, String targetBed) {
        if (isMonitoring) {
            return "正在监测睡眠 · 点击查看";
        }
        if (lastBed != null && !lastBed.isEmpty() && lastWake != null && !lastWake.isEmpty()) {
            return streak >= 2
                    ? (lastBed + "–" + lastWake + " · " + streak + "晚")
                    : (lastBed + " – " + lastWake);
        }
        return streak > 0 ? ("连胜 " + streak + " 晚 · " + targetBed) : ("目标 " + targetBed);
    }

    /** 快照落盘后调用：刷新所有已放置的实例（无实例时是安全空操作）。 */
    public static void updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, SleepWidgetProvider.class));
        if (ids == null || ids.length == 0) return;

        int score = WidgetStore.lastScore(context);
        int durationMin = WidgetStore.lastDurationMin(context);
        String lastBed = WidgetStore.lastBedtime(context);
        String lastWake = WidgetStore.lastWakeTime(context);
        int streak = WidgetStore.streakNights(context);
        String bed = WidgetStore.targetBedtime(context);
        boolean monitoring = WidgetStore.isMonitoring(context);
        WidgetTheme theme = WidgetTheme.of(WidgetStore.themeId(context));

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.sleep_widget_layout);
        views.setInt(R.id.widget_root, "setBackgroundResource", theme.bgDrawableRes);
        views.setTextColor(R.id.widget_score, theme.accent);
        views.setTextColor(R.id.widget_score_label, theme.textSecondary);
        views.setTextColor(R.id.widget_duration, theme.textPrimary);
        views.setTextColor(R.id.widget_sub, theme.textMuted);

        // 左栏：昨晚评分（无记录诚实显示 "--"，不冒充 0 分）
        views.setTextViewText(R.id.widget_score, score >= 0 ? String.valueOf(score) : "--");
        views.setTextViewText(R.id.widget_score_label, monitoring ? "监测中" : (score >= 0 ? "昨晚评分" : "暂无记录"));

        // 右栏：时长与起卧/连胜
        String dur = WidgetStore.formatDuration(durationMin);
        views.setTextViewText(R.id.widget_duration, durationMin > 0 ? dur : (monitoring ? "伴眠监测中" : "记下第一晚"));
        views.setTextViewText(R.id.widget_sub, buildSubLine(monitoring, lastBed, lastWake, streak, bed));

        PendingIntent pi = WidgetTheme.launchDeepLink(context, 4101, monitoring ? "sleep/start" : "today");
        if (pi != null) {
            views.setOnClickPendingIntent(R.id.widget_root, pi);
        }
        manager.updateAppWidget(ids, views);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        updateAll(context);
    }
}
