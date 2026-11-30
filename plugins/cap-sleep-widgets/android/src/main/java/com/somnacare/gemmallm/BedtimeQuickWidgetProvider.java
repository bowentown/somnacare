package com.somnacare.gemmallm;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.widget.RemoteViews;

import com.somnacare.sleepwidgets.R;

import java.util.Calendar;

/**
 * 2×2 睡前快捷操作桌面小组件（v1.47.0 零 Emoji 矢量图标 + 监测态联动 + 实时入睡倒计时）：
 *  - 顶栏目标就寝 + 实时倒计时徽章 → 点击直达「我的作息与闹钟」(settings/schedule)
 *  - 主按钮「一键入睡 / 正在监测」→ DeepLink sleep/start
 *  - 左下「呼吸」→ DeepLink intervention/wind-down
 *  - 右下「护眼 开/关」→ 显式广播 EyeCareToggleReceiver（不打开 App 直接就地切换；缺权限自动引导至护眼页）
 */
public class BedtimeQuickWidgetProvider extends AppWidgetProvider {

    /** 纯函数：根据当前分钟与目标就寝时刻计算精炼状态徽章（供单测验证） */
    static String computeBedtimeBadge(String bedHHmm, int nowMinutes, boolean isMonitoring) {
        if (isMonitoring) return "监测中";
        if (bedHHmm == null || !bedHHmm.contains(":")) return "待入睡";
        try {
            String[] parts = bedHHmm.split(":");
            int targetMin = Integer.parseInt(parts[0].trim()) * 60 + Integer.parseInt(parts[1].trim());
            int diff = ((targetMin - nowMinutes) % 1440 + 1440) % 1440;
            // 超过就寝时刻 0–180 分钟内提示「已到点」
            if (diff > 1440 - 180) return "已到点";
            if (diff <= 30) return "将就寝";
            int h = diff / 60;
            int m = diff % 60;
            if (h == 0) return diff + "m后";
            return m >= 30 ? ("约" + (h + 1) + "h") : (h + "h后");
        } catch (Exception ignored) {
            return "待入睡";
        }
    }

    public static void updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, BedtimeQuickWidgetProvider.class));
        if (ids == null || ids.length == 0) return;

        String bed = WidgetStore.targetBedtime(context);
        boolean eyeOn = WidgetStore.eyeCareEnabled(context);
        boolean monitoring = WidgetStore.isMonitoring(context);
        WidgetTheme theme = WidgetTheme.of(WidgetStore.themeId(context));

        Calendar cal = Calendar.getInstance();
        int nowMin = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE);
        String badge = computeBedtimeBadge(bed, nowMin, monitoring);

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_bedtime_quick);
        views.setInt(R.id.widget_bedtime_root, "setBackgroundResource", theme.bgDrawableRes);
        views.setTextColor(R.id.widget_bedtime_title, theme.textSecondary);
        views.setTextColor(R.id.widget_bedtime_clock, theme.accent);
        views.setTextViewText(R.id.widget_bedtime_clock, bed);

        views.setInt(R.id.widget_bedtime_badge, "setBackgroundResource",
                monitoring ? theme.accentDrawableRes : theme.surfaceDrawableRes);
        views.setTextColor(R.id.widget_bedtime_badge, monitoring ? 0xFF0B1220 : theme.accent);
        views.setTextViewText(R.id.widget_bedtime_badge, badge);

        // 主按钮：监测中态高亮主题色，常规态走细腻浮雕按钮
        views.setInt(R.id.widget_btn_sleep, "setBackgroundResource",
                monitoring ? theme.accentDrawableRes : theme.surfaceDrawableRes);
        int sleepFg = monitoring ? 0xFF0B1220 : theme.textPrimary;
        views.setInt(R.id.widget_icon_moon, "setColorFilter", monitoring ? 0xFF0B1220 : theme.accent);
        views.setTextColor(R.id.widget_btn_sleep_label, sleepFg);
        views.setTextViewText(R.id.widget_btn_sleep_label, monitoring ? "监测中 · 点击结算" : "一键入睡");

        // 呼吸按钮
        views.setInt(R.id.widget_btn_breathe, "setBackgroundResource", theme.surfaceDrawableRes);
        views.setInt(R.id.widget_icon_wind, "setColorFilter", theme.textSecondary);
        views.setTextColor(R.id.widget_btn_breathe_label, theme.textPrimary);

        // 护眼就地切换按钮
        views.setInt(R.id.widget_btn_eyecare, "setBackgroundResource",
                eyeOn ? theme.accentDrawableRes : theme.surfaceDrawableRes);
        int eyeFg = eyeOn ? 0xFF0B1220 : theme.textSecondary;
        views.setInt(R.id.widget_icon_eye, "setColorFilter", eyeFg);
        views.setTextColor(R.id.widget_btn_eyecare_label, eyeFg);
        views.setTextViewText(R.id.widget_btn_eyecare_label, eyeOn ? "护眼 开" : "护眼 关");

        PendingIntent piSchedule = WidgetTheme.launchDeepLink(context, 4108, "settings/schedule");
        if (piSchedule != null) views.setOnClickPendingIntent(R.id.widget_bedtime_header, piSchedule);

        PendingIntent piSleep = WidgetTheme.launchDeepLink(context, 4102, "sleep/start");
        if (piSleep != null) views.setOnClickPendingIntent(R.id.widget_btn_sleep, piSleep);

        PendingIntent piBreathe = WidgetTheme.launchDeepLink(context, 4103, "intervention/wind-down");
        if (piBreathe != null) views.setOnClickPendingIntent(R.id.widget_btn_breathe, piBreathe);

        // 缺少悬浮窗权限时直接绑定 Activity DeepLink（免疫 Android 14+ BAL 广播拉起限制）；
        // 已授权则继续走零界面显式广播就地秒切
        boolean hasOverlayPerm = android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.M
                || android.provider.Settings.canDrawOverlays(context);
        PendingIntent piEye = hasOverlayPerm
                ? WidgetTheme.toggleEyeCareBroadcast(context, 4104)
                : WidgetTheme.launchDeepLink(context, 4104, "eyecare");
        if (piEye != null) views.setOnClickPendingIntent(R.id.widget_btn_eyecare, piEye);

        PendingIntent piRoot = WidgetTheme.launchDeepLink(context, 4107, "today");
        if (piRoot != null) views.setOnClickPendingIntent(R.id.widget_bedtime_root, piRoot);

        manager.updateAppWidget(ids, views);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        updateAll(context);
    }
}
