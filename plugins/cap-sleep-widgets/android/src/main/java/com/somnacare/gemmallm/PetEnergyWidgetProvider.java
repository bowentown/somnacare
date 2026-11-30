package com.somnacare.gemmallm;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.view.View;
import android.widget.RemoteViews;

import com.somnacare.sleepwidgets.R;

import java.util.Calendar;

/**
 * 2×2 大肥鱼旅行能量桌面小组件（v1.47.0 真实大肥鱼动态立绘 + 定制渐变能量轨 + 图鉴/朋友圈双入口联动）：
 * 彻底移除系统 Emoji，依据当前监测态、能量进度、昨晚评分与时段自动切换大肥鱼神情立绘。
 */
public class PetEnergyWidgetProvider extends AppWidgetProvider {

    /** 纯函数：按睡眠与能量状态选择大肥鱼神情（0=sleep, 1=happy, 2=idle，供单测验证） */
    static int pickWhaleMoodKind(int energyPct, int lastScore, boolean isMonitoring, int hour) {
        if (isMonitoring || hour >= 23 || hour < 6) return 0; // 睡眠中 / 深夜犯困
        if (energyPct >= 85 || lastScore >= 85) return 1;      // 满能量 / 睡得好超开心
        return 2;                                              // 日常待机守护
    }

    public static void updateAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(new ComponentName(context, PetEnergyWidgetProvider.class));
        if (ids == null || ids.length == 0) return;

        int pct = WidgetStore.petEnergyPct(context);
        int lastScore = WidgetStore.lastScore(context);
        boolean monitoring = WidgetStore.isMonitoring(context);
        String mood = WidgetStore.petMood(context);
        String themeId = WidgetStore.themeId(context);
        WidgetTheme theme = WidgetTheme.of(themeId);

        int hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY);
        int moodKind = pickWhaleMoodKind(pct, lastScore, monitoring, hour);
        int avatarRes = moodKind == 0
                ? R.drawable.widget_whale_sleep
                : (moodKind == 1 ? R.drawable.widget_whale_happy : R.drawable.widget_whale_idle);

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_pet_energy);
        views.setInt(R.id.widget_pet_root, "setBackgroundResource", theme.bgDrawableRes);
        views.setImageViewResource(R.id.widget_pet_avatar, avatarRes);

        views.setTextColor(R.id.widget_pet_title, theme.textPrimary);
        views.setTextColor(R.id.widget_pet_pct, theme.accent);
        views.setTextColor(R.id.widget_pet_sublabel, theme.textMuted);
        views.setTextViewText(R.id.widget_pet_pct, pct + "%");

        // 匹配暖琥珀与冷色系定制渐变进度条
        boolean isWarm = "warm_amber".equals(themeId);
        views.setViewVisibility(R.id.widget_pet_progress, isWarm ? View.GONE : View.VISIBLE);
        views.setViewVisibility(R.id.widget_pet_progress_warm, isWarm ? View.VISIBLE : View.GONE);
        views.setProgressBar(R.id.widget_pet_progress, 100, pct, false);
        views.setProgressBar(R.id.widget_pet_progress_warm, 100, pct, false);

        // 语录卡片
        views.setInt(R.id.widget_pet_bubble, "setBackgroundResource", theme.surfaceDrawableRes);
        views.setTextColor(R.id.widget_pet_mood, theme.textSecondary);
        views.setTextViewText(R.id.widget_pet_mood, monitoring ? "嘘，本鱼正在床头陪你安睡呢" : mood);

        // 底部双入口：旅行图鉴 + 朋友圈
        views.setInt(R.id.widget_pet_btn_codex, "setBackgroundResource", theme.surfaceDrawableRes);
        views.setInt(R.id.widget_icon_codex, "setColorFilter", theme.accent);
        views.setTextColor(R.id.widget_pet_hint, theme.textPrimary);

        views.setInt(R.id.widget_pet_btn_moments, "setBackgroundResource", theme.surfaceDrawableRes);
        views.setInt(R.id.widget_icon_moments, "setColorFilter", theme.accent);
        views.setTextColor(R.id.widget_pet_moments_label, theme.textPrimary);

        PendingIntent piCodex = WidgetTheme.launchDeepLink(context, 4106, "pet/codex");
        if (piCodex != null) {
            views.setOnClickPendingIntent(R.id.widget_pet_root, piCodex);
            views.setOnClickPendingIntent(R.id.widget_pet_btn_codex, piCodex);
        }

        PendingIntent piMoments = WidgetTheme.launchDeepLink(context, 4109, "pet/moments");
        if (piMoments != null) {
            views.setOnClickPendingIntent(R.id.widget_pet_btn_moments, piMoments);
        }

        manager.updateAppWidget(ids, views);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        updateAll(context);
    }
}
