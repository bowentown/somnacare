package com.somnacare.usagesignal;

import org.junit.Test;

import java.util.Arrays;
import java.util.Calendar;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;

import static org.junit.Assert.assertEquals;

/**
 * 用眼日报 7 天日期桶边界 JVM 单元测试：
 * 验证独立 nowCal 与 eventCal 绝不互相篡改导致“今天”消失或 7 天整体错位、
 * 单日时长物理上限封顶与 5 秒解锁去重逻辑。
 */
public class UsageSignalDailyHealthTest {

    private static final int EVT_SCREEN_INTERACTIVE = 15;
    private static final int EVT_KEYGUARD_HIDDEN = 18;

    private static long utcMs(int year, int month0, int day, int hour, int minute, int second) {
        Calendar cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
        cal.set(year, month0, day, hour, minute, second);
        cal.set(Calendar.MILLISECOND, 0);
        return cal.getTimeInMillis();
    }

    @Test
    public void buildDailyHealthRows_preservesExact7DayWindowIncludingTodayAndExcludesOlder() {
        TimeZone utc = TimeZone.getTimeZone("UTC");
        // 今天 = 2026-11-28 23:30 UTC；7 天窗口应精确为 [2026-11-22 .. 2026-11-28]
        long nowMs = utcMs(2026, Calendar.NOVEMBER, 28, 23, 30, 0);

        Map<String, Long> screenByDay = new HashMap<>();
        screenByDay.put("2026-11-21", 60 * 60_000L); // 第 8 天（窗口外，必须排除）
        screenByDay.put("2026-11-22", 120 * 60_000L);
        screenByDay.put("2026-11-25", 30 * 60 * 60_000L); // 30h 异常值 → 必须封顶 1440 分钟
        screenByDay.put("2026-11-28", 95 * 60_000L); // 今天必须在末尾

        Map<String, Integer> unlocksByDay = new HashMap<>();
        unlocksByDay.put("2026-11-22", 12);
        unlocksByDay.put("2026-11-25", 4);
        unlocksByDay.put("2026-11-28", 25);

        Set<String> keyguardDays = new HashSet<>(Collections.singletonList("2026-11-28"));

        List<UsageSignalPlugin.DailyHealthRow> rows = UsageSignalPlugin.buildDailyHealthRows(
                nowMs, 7, utc, screenByDay, unlocksByDay, keyguardDays, true);

        assertEquals(3, rows.size());
        assertEquals("2026-11-22", rows.get(0).date);
        assertEquals(120, rows.get(0).screenMinutes);
        assertEquals("screen", rows.get(0).unlockSource);

        assertEquals("2026-11-25", rows.get(1).date);
        assertEquals(1440, rows.get(1).screenMinutes);

        assertEquals("2026-11-28", rows.get(2).date);
        assertEquals(95, rows.get(2).screenMinutes);
        assertEquals(25, rows.get(2).unlocks);
        assertEquals("keyguard", rows.get(2).unlockSource);
    }

    @Test
    public void aggregateDailyHealthRaw_keepsTodayBucketIntactAndDedupesUnlocksWithin5s() {
        TimeZone utc = TimeZone.getTimeZone("UTC");
        long nowMs = utcMs(2026, Calendar.NOVEMBER, 28, 23, 50, 0);

        List<long[]> statSpans = Arrays.asList(
                // 前天（11-26）一段 60 分钟前台使用
                new long[]{
                        utcMs(2026, Calendar.NOVEMBER, 26, 10, 0, 0),
                        utcMs(2026, Calendar.NOVEMBER, 26, 12, 0, 0),
                        60 * 60_000L
                },
                // 跨午夜桶（11-27 23:00 → 11-28 03:00，中点在 11-28 01:00 → 归入今天 11-28）
                new long[]{
                        utcMs(2026, Calendar.NOVEMBER, 27, 23, 0, 0),
                        utcMs(2026, Calendar.NOVEMBER, 28, 3, 0, 0),
                        45 * 60_000L
                },
                // 今天（11-28）晚间 15 分钟前台使用
                new long[]{
                        utcMs(2026, Calendar.NOVEMBER, 28, 22, 0, 0),
                        utcMs(2026, Calendar.NOVEMBER, 28, 22, 30, 0),
                        15 * 60_000L
                }
        );

        List<long[]> unlockEvents = Arrays.asList(
                // 11-26 只有 SCREEN_INTERACTIVE（2 次，间隔 >5s）
                new long[]{utcMs(2026, Calendar.NOVEMBER, 26, 10, 0, 0), EVT_SCREEN_INTERACTIVE},
                new long[]{utcMs(2026, Calendar.NOVEMBER, 26, 10, 0, 10), EVT_SCREEN_INTERACTIVE},
                // 11-28 有 KEYGUARD_HIDDEN：前两条相距 2s 合并为 1 次，第三条相距 8s 计第 2 次
                new long[]{utcMs(2026, Calendar.NOVEMBER, 28, 8, 0, 0), EVT_KEYGUARD_HIDDEN},
                new long[]{utcMs(2026, Calendar.NOVEMBER, 28, 8, 0, 2), EVT_KEYGUARD_HIDDEN},
                new long[]{utcMs(2026, Calendar.NOVEMBER, 28, 8, 0, 10), EVT_KEYGUARD_HIDDEN}
        );

        List<UsageSignalPlugin.DailyHealthRow> rows = UsageSignalPlugin.aggregateDailyHealthRaw(
                nowMs, 7, utc, statSpans, unlockEvents);

        assertEquals(2, rows.size());
        assertEquals("2026-11-26", rows.get(0).date);
        assertEquals(60, rows.get(0).screenMinutes);
        assertEquals(2, rows.get(0).unlocks);
        assertEquals("screen", rows.get(0).unlockSource);

        assertEquals("2026-11-28", rows.get(1).date);
        assertEquals(60, rows.get(1).screenMinutes);
        assertEquals(2, rows.get(1).unlocks);
        assertEquals("keyguard", rows.get(1).unlockSource);
    }

    @Test
    public void aggregateWindDownDurations_ignoresRedundantStoppedAfterPausedOnApi29Plus() {
        long windowBegin = utcMs(2026, Calendar.NOVEMBER, 28, 22, 0, 0);
        long windowEnd = utcMs(2026, Calendar.NOVEMBER, 28, 23, 0, 0);

        List<UsageSignalPlugin.WindDownFgEvent> events = Arrays.asList(
                // 1) App A 窗口开始时已在前台，22:05 PAUSED 后紧跟 STOPPED → 只能记 5 分钟，不能因 STOPPED 再记 5 分钟
                new UsageSignalPlugin.WindDownFgEvent("com.demo.preopen", 2, utcMs(2026, Calendar.NOVEMBER, 28, 22, 5, 0)),
                new UsageSignalPlugin.WindDownFgEvent("com.demo.preopen", 3, utcMs(2026, Calendar.NOVEMBER, 28, 22, 5, 1)),
                // 2) App B 在 22:55:00 打开、22:55:05 PAUSED、22:55:06 STOPPED → 只能记 5 秒，绝不能误记成 55 分钟
                new UsageSignalPlugin.WindDownFgEvent("com.demo.brief", 1, utcMs(2026, Calendar.NOVEMBER, 28, 22, 55, 0)),
                new UsageSignalPlugin.WindDownFgEvent("com.demo.brief", 2, utcMs(2026, Calendar.NOVEMBER, 28, 22, 55, 5)),
                new UsageSignalPlugin.WindDownFgEvent("com.demo.brief", 3, utcMs(2026, Calendar.NOVEMBER, 28, 22, 55, 6)),
                // 3) App C 在 22:50:00 打开且一直留到 23:00:00 放下 → 补记 10 分钟
                new UsageSignalPlugin.WindDownFgEvent("com.demo.tail", 1, utcMs(2026, Calendar.NOVEMBER, 28, 22, 50, 0))
        );

        Map<String, Long> totals = UsageSignalPlugin.aggregateWindDownDurations(events, windowBegin, windowEnd);
        assertEquals(Long.valueOf(5 * 60_000L), totals.get("com.demo.preopen"));
        assertEquals(Long.valueOf(5_000L), totals.get("com.demo.brief"));
        assertEquals(Long.valueOf(10 * 60_000L), totals.get("com.demo.tail"));
    }

    private static final int EVT_SCREEN_NON_INTERACTIVE = 16;

    @Test
    public void aggregateDailyUsageEvents_handlesNightOverlapWithoutInversion() {
        TimeZone utc = TimeZone.getTimeZone("UTC");
        // 早起用户在 04–06 交叠窗内先醒（05:15），随后 05:30 锁屏、05:45 再亮屏：
        // 绝不能被 05:30 熄屏覆写 lastActive 导致 firstActive < lastActive 倒置丢夜
        List<long[]> earlyRiser = Arrays.asList(
                new long[]{utcMs(2026, Calendar.NOVEMBER, 27, 22, 0, 0), EVT_SCREEN_NON_INTERACTIVE},
                new long[]{utcMs(2026, Calendar.NOVEMBER, 28, 5, 15, 0), EVT_SCREEN_INTERACTIVE},
                new long[]{utcMs(2026, Calendar.NOVEMBER, 28, 5, 30, 0), EVT_SCREEN_NON_INTERACTIVE},
                new long[]{utcMs(2026, Calendar.NOVEMBER, 28, 5, 45, 0), EVT_SCREEN_INTERACTIVE}
        );
        List<UsageSignalPlugin.DailyUsageRow> rows =
                UsageSignalPlugin.aggregateDailyUsageEvents(earlyRiser, false, utc);
        assertEquals(1, rows.size());
        assertEquals("2026-11-27", rows.get(0).date);
        assertEquals("22:00", rows.get(0).lastActive);
        assertEquals("05:15", rows.get(0).firstActive);

        // 熬夜用户在 04:30 才真正放下、11:30 醒来：应取更长的 04:30→11:30 睡眠主段
        List<long[]> nightOwl = Arrays.asList(
                new long[]{utcMs(2026, Calendar.NOVEMBER, 27, 23, 30, 0), EVT_SCREEN_NON_INTERACTIVE},
                new long[]{utcMs(2026, Calendar.NOVEMBER, 28, 4, 10, 0), EVT_SCREEN_INTERACTIVE},
                new long[]{utcMs(2026, Calendar.NOVEMBER, 28, 4, 30, 0), EVT_SCREEN_NON_INTERACTIVE},
                new long[]{utcMs(2026, Calendar.NOVEMBER, 28, 11, 30, 0), EVT_SCREEN_INTERACTIVE}
        );
        List<UsageSignalPlugin.DailyUsageRow> owlRows =
                UsageSignalPlugin.aggregateDailyUsageEvents(nightOwl, false, utc);
        assertEquals(1, owlRows.size());
        assertEquals("2026-11-27", owlRows.get(0).date);
        assertEquals("04:30", owlRows.get(0).lastActive);
        assertEquals("11:30", owlRows.get(0).firstActive);
    }

    @Test
    public void aggregateDailyUsageEvents_handlesDayChronotypeOverlapAndEmptyInput() {
        TimeZone utc = TimeZone.getTimeZone("UTC");
        // 白天作息（放下 06–18 / 醒来 12–20，交叠 12–18）：
        // 08:30 睡下 → 15:30 醒来 → 16:00 锁屏 → 16:20 再看手机，必须保留 08:30→15:30
        List<long[]> dayShift = Arrays.asList(
                new long[]{utcMs(2026, Calendar.NOVEMBER, 28, 8, 30, 0), EVT_SCREEN_NON_INTERACTIVE},
                new long[]{utcMs(2026, Calendar.NOVEMBER, 28, 15, 30, 0), EVT_SCREEN_INTERACTIVE},
                new long[]{utcMs(2026, Calendar.NOVEMBER, 28, 16, 0, 0), EVT_SCREEN_NON_INTERACTIVE},
                new long[]{utcMs(2026, Calendar.NOVEMBER, 28, 16, 20, 0), EVT_SCREEN_INTERACTIVE}
        );
        List<UsageSignalPlugin.DailyUsageRow> rows =
                UsageSignalPlugin.aggregateDailyUsageEvents(dayShift, true, utc);
        assertEquals(1, rows.size());
        assertEquals("2026-11-28", rows.get(0).date);
        assertEquals("08:30", rows.get(0).lastActive);
        assertEquals("15:30", rows.get(0).firstActive);

        // 空事件/null 输入与无配对亮屏均安全返回空列表
        assertEquals(0, UsageSignalPlugin.aggregateDailyUsageEvents(null, false, utc).size());
        assertEquals(0, UsageSignalPlugin.aggregateDailyUsageEvents(Collections.emptyList(), false, utc).size());
        List<long[]> onOnly = Collections.singletonList(
                new long[]{utcMs(2026, Calendar.NOVEMBER, 28, 7, 0, 0), EVT_SCREEN_INTERACTIVE}
        );
        assertEquals(0, UsageSignalPlugin.aggregateDailyUsageEvents(onOnly, false, utc).size());
    }

    @Test
    public void aggregateDailyUsageEvents_preservesNightKeyAcrossDstFallBackDay() {
        // 2026-11-01 为 America/New_York 夏令时回拨日（25 小时日）：
        // 11:30 EST 若按旧实现 -12h 会落回 11-01 00:30 EDT 导致错桶；按 DAY_OF_YEAR -1 正确归属 10-31
        TimeZone ny = TimeZone.getTimeZone("America/New_York");
        Calendar cBed = Calendar.getInstance(ny);
        cBed.set(2026, Calendar.OCTOBER, 31, 23, 30, 0);
        cBed.set(Calendar.MILLISECOND, 0);
        Calendar cWake = Calendar.getInstance(ny);
        cWake.set(2026, Calendar.NOVEMBER, 1, 11, 30, 0);
        cWake.set(Calendar.MILLISECOND, 0);

        List<long[]> dstEvents = Arrays.asList(
                new long[]{cBed.getTimeInMillis(), EVT_SCREEN_NON_INTERACTIVE},
                new long[]{cWake.getTimeInMillis(), EVT_SCREEN_INTERACTIVE}
        );
        List<UsageSignalPlugin.DailyUsageRow> rows =
                UsageSignalPlugin.aggregateDailyUsageEvents(dstEvents, false, ny);
        assertEquals(1, rows.size());
        assertEquals("2026-10-31", rows.get(0).date);
        assertEquals("23:30", rows.get(0).lastActive);
        assertEquals("11:30", rows.get(0).firstActive);
    }

    @Test
    public void resolveWindDownWindowEnd_prefersPairedBedOffForEarlyRiserAndFallsBackBeforeWake() {
        TimeZone utc = TimeZone.getTimeZone("UTC");
        long bedTs = utcMs(2026, Calendar.NOVEMBER, 27, 22, 0, 0);
        long wakeTs = utcMs(2026, Calendar.NOVEMBER, 28, 5, 15, 0);
        long relockTs = utcMs(2026, Calendar.NOVEMBER, 28, 5, 30, 0);

        // 早起 05:15 醒来并在 05:30 再次锁屏：睡前一小时窗口终点必须锚定 22:00 而非 05:30
        List<long[]> earlyRiser = Arrays.asList(
                new long[]{bedTs, EVT_SCREEN_NON_INTERACTIVE},
                new long[]{wakeTs, EVT_SCREEN_INTERACTIVE},
                new long[]{relockTs, EVT_SCREEN_NON_INTERACTIVE}
        );
        assertEquals(bedTs, UsageSignalPlugin.resolveWindDownWindowEnd(earlyRiser, "2026-11-27", false, utc));

        // 尚未醒来的进行中夜晚：回退到最近一次放下时刻 pendingBedOff
        List<long[]> inProgress = Collections.singletonList(
                new long[]{bedTs, EVT_SCREEN_NON_INTERACTIVE}
        );
        assertEquals(bedTs, UsageSignalPlugin.resolveWindDownWindowEnd(inProgress, "2026-11-27", false, utc));
    }

    @Test
    public void aggregateDailyUsageEvents_handlesUnsortedEventsDeterministically() {
        TimeZone utc = TimeZone.getTimeZone("UTC");
        List<long[]> unsorted = Arrays.asList(
                new long[]{utcMs(2026, Calendar.NOVEMBER, 28, 7, 10, 0), EVT_SCREEN_INTERACTIVE},
                new long[]{utcMs(2026, Calendar.NOVEMBER, 27, 23, 20, 0), EVT_SCREEN_NON_INTERACTIVE}
        );
        List<UsageSignalPlugin.DailyUsageRow> rows =
                UsageSignalPlugin.aggregateDailyUsageEvents(unsorted, false, utc);
        assertEquals(1, rows.size());
        assertEquals("2026-11-27", rows.get(0).date);
        assertEquals("23:20", rows.get(0).lastActive);
        assertEquals("07:10", rows.get(0).firstActive);
    }
}
