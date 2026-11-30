package com.somnacare.gemmallm;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.widget.RemoteViews;

import com.somnacare.sleepwidgets.R;

/**
 * 4×2 近 7 晚睡眠节律桌面小组件（v1.47.0 单字防换行胶囊 + 星期刻度 + 一键补录直达）：
 * 点击主体直达趋势页（DeepLink → trends），点击右下「补录」直达手动补录弹窗（DeepLink → sleep/log）。
 */
public class WeekRhythmWidgetProvider extends AppWidgetProvider {

    private static final int[] DAY_IDS = {
            R.id.widget_day_0,
            R.id.widget_day_1,
            R.id.widget_day_2,
            R.id.widget_day_3,
            R.id.widget_day_4,
            R.id.widget_day_5,
            R.id.widget_day_6,
    };

    private static final int[] LABEL_IDS = {
            R.id.widget_day_label_0,
            R.id.widget_day_label_1,
            R.id.widget_day_label_2,
            R.id.widget_day_label_3,
            R.id.widget_day_label_4,
            R.id.widget_day_label_5,
            R.id.widget_day_label_6,
    };

    private static final String[] FALLBACK_LABELS = {"一", "二", "三", "四", "五", "六", "昨"};

    private static int dotDrawable(String code) {
        if ("G".equals(code)) return R.drawable.widget_dot_green;
        if ("Y".equals(code)) return R.drawable.widget_dot_yellow;
        if ("R".equals(code)) return R.drawable.widget_dot_red;
        return R.drawable.widget_dot_none;
    }

    /** 单字紧凑标识，杜绝在窄列里折行挤出胶囊 */
    static String dotSymbol(String code) {
        if ("G".equals(code)) return "优";
        if ("Y".equals(code)) return "良";
        if ("R".equals(code)) return "低";
        return "–";
    }

    public static void updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, WeekRhythmWidgetProvider.class));
        if (ids == null || ids.length == 0) return;

        int sri = WidgetStore.sriScore(context);
        int debtMin = WidgetStore.sleepDebtMin(context);
        int streak = WidgetStore.streakNights(context);
        String[] dots = WidgetStore.weekDots(context).split(",");
        String[] labels = WidgetStore.weekLabels(context).split(",");
        WidgetTheme theme = WidgetTheme.of(WidgetStore.themeId(context));

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_week_rhythm);
        views.setInt(R.id.widget_rhythm_root, "setBackgroundResource", theme.bgDrawableRes);
        views.setInt(R.id.widget_icon_rhythm, "setColorFilter", theme.accent);
        views.setTextColor(R.id.widget_rhythm_title, theme.textPrimary);

        views.setInt(R.id.widget_rhythm_sri, "setBackgroundResource", theme.surfaceDrawableRes);
        views.setTextColor(R.id.widget_rhythm_sri, theme.accent);
        views.setTextViewText(R.id.widget_rhythm_sri, sri >= 0 ? ("SRI " + sri) : "SRI --");

        views.setTextColor(R.id.widget_rhythm_footer, theme.textSecondary);
        views.setInt(R.id.widget_rhythm_btn_log, "setBackgroundResource", theme.surfaceDrawableRes);
        views.setTextColor(R.id.widget_rhythm_btn_log, theme.textPrimary);

        for (int i = 0; i < DAY_IDS.length; i++) {
            String code = i < dots.length ? dots[i].trim() : "N";
            String label = (i < labels.length && !labels[i].trim().isEmpty())
                    ? labels[i].trim()
                    : FALLBACK_LABELS[i];
            views.setInt(DAY_IDS[i], "setBackgroundResource", dotDrawable(code));
            views.setTextViewText(DAY_IDS[i], dotSymbol(code));
            boolean isColored = "G".equals(code) || "Y".equals(code);
            views.setTextColor(DAY_IDS[i], isColored ? 0xFF0B1220 : theme.textPrimary);
            views.setTextViewText(LABEL_IDS[i], label);
            views.setTextColor(LABEL_IDS[i], i == DAY_IDS.length - 1 ? theme.textSecondary : theme.textMuted);
        }

        String debtText = debtMin > 0
                ? ("近 7 晚缺觉 " + WidgetStore.formatDuration(debtMin))
                : "近 7 晚睡眠债平衡";
        String footer = streak > 0
                ? (debtText + " · 连续达标 " + streak + " 晚")
                : debtText;
        views.setTextViewText(R.id.widget_rhythm_footer, footer);

        PendingIntent piTrends = WidgetTheme.launchDeepLink(context, 4105, "trends");
        if (piTrends != null) {
            views.setOnClickPendingIntent(R.id.widget_rhythm_root, piTrends);
        }

        PendingIntent piLog = WidgetTheme.launchDeepLink(context, 4110, "sleep/log");
        if (piLog != null) {
            views.setOnClickPendingIntent(R.id.widget_rhythm_btn_log, piLog);
        }

        manager.updateAppWidget(ids, views);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        updateAll(context);
    }
}
