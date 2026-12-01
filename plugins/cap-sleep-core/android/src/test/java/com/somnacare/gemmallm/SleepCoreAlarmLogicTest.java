package com.somnacare.gemmallm;

import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Calendar;
import java.util.Collections;
import java.util.List;
import java.util.TimeZone;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

/**
 * 睡眠核心闹钟与更新校验纯逻辑 JVM 单元测试：
 * 覆盖一次性闹钟 triggerAtMs 计算与不误删明天闹钟、已消费 ID 合并、
 * 贪睡分钟数边界与 AppUpdateManager 校验 outcome 分类。
 */
public class SleepCoreAlarmLogicTest {

    private static long utcMs(int year, int month0, int day, int hour, int minute, int second) {
        Calendar cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
        cal.set(year, month0, day, hour, minute, second);
        cal.set(Calendar.MILLISECOND, 0);
        return cal.getTimeInMillis();
    }

    @Test
    public void computeOneShotTriggerAtMs_schedulesTodayIfFutureOtherwiseTomorrow() {
        TimeZone utc = TimeZone.getTimeZone("UTC");
        long morning6 = utcMs(2026, Calendar.NOVEMBER, 28, 6, 0, 0);
        long expectedToday = utcMs(2026, Calendar.NOVEMBER, 28, 7, 30, 0);
        assertEquals(expectedToday, SleepCorePlugin.computeOneShotTriggerAtMs(7, 30, morning6, utc));

        // 晚间 22:00 设置 07:30 一次性闹钟 → 必须排到明天 07:30
        long night22 = utcMs(2026, Calendar.NOVEMBER, 28, 22, 0, 0);
        long expectedTomorrow = utcMs(2026, Calendar.NOVEMBER, 29, 7, 30, 0);
        assertEquals(expectedTomorrow, SleepCorePlugin.computeOneShotTriggerAtMs(7, 30, night22, utc));

        // 同分钟但已过 1 秒 → 严格大于 nowMs，排到明天
        long pastBy1Sec = utcMs(2026, Calendar.NOVEMBER, 28, 7, 30, 1);
        assertEquals(expectedTomorrow, SleepCorePlugin.computeOneShotTriggerAtMs(7, 30, pastBy1Sec, utc));
    }

    @Test
    public void isConsumedOneShot_neverDeletesTomorrowsMorningAlarmWhenNightAlarmFires() {
        long night22 = utcMs(2026, Calendar.NOVEMBER, 28, 22, 0, 0);
        long tomorrow0700 = utcMs(2026, Calendar.NOVEMBER, 29, 7, 0, 0);

        // 晚间 22:00 闹钟响铃时，明天早 07:00 的一次性闹钟必须保留
        assertFalse(SleepCorePlugin.isConsumedOneShot("morning-0700", tomorrow0700, "night-2200", night22));
        // 刚刚响过的自身必须清理
        assertTrue(SleepCorePlugin.isConsumedOneShot("night-2200", night22, "night-2200", night22));
        // 已过期的 triggerAtMs 必须清理
        assertTrue(SleepCorePlugin.isConsumedOneShot("old-alarm", night22 - 60_000L, null, night22));
        // 兼容旧版未存 triggerAtMs（0）的数据：绝不猜测删除非 firedId 闹钟
        assertFalse(SleepCorePlugin.isConsumedOneShot("legacy-0700", 0L, "night-2200", night22));
    }

    @Test
    public void updateConsumedOneShotIds_mergesReactivatesAndCapsHistoryAt50() {
        List<String> updated = SleepCorePlugin.updateConsumedOneShotIds(
                Arrays.asList("a1", "a2"),
                Collections.singletonList("a3"),
                Collections.singletonList("a1"));
        assertEquals(Arrays.asList("a2", "a3"), updated);

        List<String> many = new ArrayList<>();
        for (int i = 1; i <= 60; i++) {
            many.add("id-" + i);
        }
        List<String> capped = SleepCorePlugin.updateConsumedOneShotIds(null, many, null);
        assertEquals(50, capped.size());
        assertEquals("id-11", capped.get(0));
        assertEquals("id-60", capped.get(49));
    }

    @Test
    public void snoozeHelpers_clampMinutesAndFormatTriggerTime() {
        assertEquals(5, SleepCorePlugin.clampSnoozeMinutes(0));
        assertEquals(5, SleepCorePlugin.clampSnoozeMinutes(-10));
        assertEquals(10, SleepCorePlugin.clampSnoozeMinutes(10));
        assertEquals(60, SleepCorePlugin.clampSnoozeMinutes(120));

        long base = utcMs(2026, Calendar.NOVEMBER, 28, 7, 5, 0);
        long snooze5 = SleepCorePlugin.computeSnoozeTriggerAtMs(base, 5);
        assertEquals(base + 5 * 60_000L, snooze5);
        assertEquals("07:10", SleepCorePlugin.formatTimeHHmm(snooze5, TimeZone.getTimeZone("UTC")));
    }

    @Test
    public void appUpdateClassifyVerifyOutcome_prioritizesStaleOverOkAndFailed() {
        assertEquals("ready", AppUpdateManager.classifyVerifyOutcome(true, false));
        assertEquals("stale", AppUpdateManager.classifyVerifyOutcome(false, true));
        assertEquals("stale", AppUpdateManager.classifyVerifyOutcome(true, true));
        assertEquals("failed", AppUpdateManager.classifyVerifyOutcome(false, false));
    }

    @Test
    public void appUpdateUrlWhitelist_allowsGitHubReleaseAndRejectsSpoofingOrHttp() {
        assertTrue(AppUpdateManager.isTrustedUrl(
                "https://github.com/bowentown/somnacare/releases/download/v1.49.2/SomnaCare-v1.49.2.apk"));
        assertTrue(AppUpdateManager.isTrustedUrl(
                "https://github.com/bowentown/somnacare/releases/latest/download/latest.json"));
        assertTrue(AppUpdateManager.isTrustedUrl(
                "https://release-assets.githubusercontent.com/github-production-release-asset/123/abc"));
        assertTrue(AppUpdateManager.isTrustedUrl(
                "https://objects.githubusercontent.com/github-production-release-asset-2e65be/123"));

        // 拒绝明文 HTTP、其它仓库、路径穿越、userinfo 欺骗、非 443 端口与第三方域名
        assertFalse(AppUpdateManager.isTrustedUrl(
                "http://github.com/bowentown/somnacare/releases/download/v1.0.0/a.apk"));
        assertFalse(AppUpdateManager.isTrustedUrl(
                "https://github.com/evil/repo/releases/download/v1.0.0/a.apk"));
        assertFalse(AppUpdateManager.isTrustedUrl(
                "https://github.com/bowentown/somnacare/../../evil/a.apk"));
        assertFalse(AppUpdateManager.isTrustedUrl(
                "https://github.com/bowentown/somnacare/%2e%2e/evil/a.apk"));
        assertFalse(AppUpdateManager.isTrustedUrl(
                "https://github.com@evil.com/bowentown/somnacare/a.apk"));
        assertFalse(AppUpdateManager.isTrustedUrl(
                "https://github.com:8443/bowentown/somnacare/a.apk"));
        assertFalse(AppUpdateManager.isTrustedUrl(
                "https://api.github.com/repos/bowentown/somnacare/releases/latest"));

        // Release API 白名单：允许固定仓库 latest API 与可信 Release 源，拒绝其它 API 路径
        assertTrue(AppUpdateManager.isTrustedReleaseApiUrl(AppUpdateManager.RELEASES_API_URL));
        assertTrue(AppUpdateManager.isTrustedReleaseApiUrl(AppUpdateManager.LATEST_MANIFEST_URL));
        assertFalse(AppUpdateManager.isTrustedReleaseApiUrl("https://api.github.com/repos/other/repo/releases/latest"));

        // 302 相对/绝对 Location 解析
        assertEquals(
                "https://release-assets.githubusercontent.com/asset/1",
                AppUpdateManager.resolveRedirectUrl(
                        AppUpdateManager.LATEST_MANIFEST_URL,
                        "https://release-assets.githubusercontent.com/asset/1"));
        assertEquals(
                "https://github.com/bowentown/somnacare/releases/tag/v1.49.2",
                AppUpdateManager.resolveRedirectUrl(
                        "https://github.com/bowentown/somnacare/releases/latest",
                        "/bowentown/somnacare/releases/tag/v1.49.2"));
    }

    @Test
    public void resolveHapticConstant_mapsSemanticStylesAcrossSdkLevels() {
        assertEquals(android.view.HapticFeedbackConstants.CLOCK_TICK,
                SleepCorePlugin.resolveHapticConstant("tick", 34));
        assertEquals(android.view.HapticFeedbackConstants.CLOCK_TICK,
                SleepCorePlugin.resolveHapticConstant("unknown", 34));
        assertEquals(android.view.HapticFeedbackConstants.CONTEXT_CLICK,
                SleepCorePlugin.resolveHapticConstant("click", 34));
        assertEquals(android.view.HapticFeedbackConstants.CONFIRM,
                SleepCorePlugin.resolveHapticConstant("confirm", 30));
        assertEquals(android.view.HapticFeedbackConstants.CONTEXT_CLICK,
                SleepCorePlugin.resolveHapticConstant("confirm", 29));
        assertEquals(android.view.HapticFeedbackConstants.REJECT,
                SleepCorePlugin.resolveHapticConstant("reject", 30));
        assertEquals(android.view.HapticFeedbackConstants.LONG_PRESS,
                SleepCorePlugin.resolveHapticConstant("reject", 29));
        assertEquals(android.view.HapticFeedbackConstants.CONFIRM,
                SleepCorePlugin.resolveHapticConstant("lock", 30));
        assertEquals(android.view.HapticFeedbackConstants.CONTEXT_CLICK,
                SleepCorePlugin.resolveHapticConstant("lock", 29));
        assertEquals(android.view.HapticFeedbackConstants.VIRTUAL_KEY,
                SleepCorePlugin.resolveHapticConstant("heavy", 34));
    }

    @Test
    public void hardwareLinearMotorHelpers_scaleStrengthDurationAndAmplitudeMonotonically() {
        assertEquals(0.42f, SleepCorePlugin.resolveHapticScale("light"), 0.0001f);
        assertEquals(0.74f, SleepCorePlugin.resolveHapticScale("medium"), 0.0001f);
        assertEquals(1.0f, SleepCorePlugin.resolveHapticScale("strong"), 0.0001f);
        assertEquals(0.74f, SleepCorePlugin.resolveHapticScale("unknown"), 0.0001f);

        int msLight = SleepCorePlugin.resolveOneShotMs("lock", "light");
        int msMed = SleepCorePlugin.resolveOneShotMs("lock", "medium");
        int msStrong = SleepCorePlugin.resolveOneShotMs("lock", "strong");
        assertTrue(msLight >= 8 && msLight < msMed && msMed < msStrong && msStrong <= 36);

        int ampLight = SleepCorePlugin.resolveOneShotAmplitude("click", "light");
        int ampMed = SleepCorePlugin.resolveOneShotAmplitude("click", "medium");
        int ampStrong = SleepCorePlugin.resolveOneShotAmplitude("click", "strong");
        assertTrue(ampLight >= 55 && ampLight < ampMed && ampMed < ampStrong && ampStrong <= 255);
    }

    @Test
    public void resolveLauncherTheme_normalizesUnknownValuesToMidnight() {
        assertEquals("midnight", SleepCorePlugin.resolveLauncherTheme("midnight"));
        assertEquals("pure_dark", SleepCorePlugin.resolveLauncherTheme("pure_dark"));
        assertEquals("warm_amber", SleepCorePlugin.resolveLauncherTheme("warm_amber"));
        assertEquals("serene_blue", SleepCorePlugin.resolveLauncherTheme("serene_blue"));
        // 未知/损坏值归一化为 midnight，保证与启用/禁用循环比对一致，绝不清空全部桌面图标
        assertEquals("midnight", SleepCorePlugin.resolveLauncherTheme("unknown_legacy"));
        assertEquals("midnight", SleepCorePlugin.resolveLauncherTheme(null));
        assertEquals("Midnight", SleepCorePlugin.launcherThemeSuffix("unknown_legacy"));
    }
}
