package com.somnacare.gemmallm;

import org.junit.Test;

import static org.junit.Assert.assertEquals;

/**
 * 桌面小组件核心纯逻辑 JVM 单元测试（v1.47.0）：
 * 覆盖 2×1 副行排版、2×2 入睡倒计时与监测中态、大肥鱼动态神情选择及 7 晚单字胶囊符号。
 */
public class WidgetLogicTest {

    @Test
    public void sleepWidgetSubLine_prioritizesMonitoringThenSleepWindowThenStreak() {
        assertEquals("正在监测睡眠 · 点击查看",
                SleepWidgetProvider.buildSubLine(true, "01:00", "08:21", 3, "01:00"));
        assertEquals("01:00–08:21 · 3晚",
                SleepWidgetProvider.buildSubLine(false, "01:00", "08:21", 3, "01:00"));
        assertEquals("01:00 – 08:21",
                SleepWidgetProvider.buildSubLine(false, "01:00", "08:21", 1, "01:00"));
        assertEquals("目标 23:30",
                SleepWidgetProvider.buildSubLine(false, "", "", 0, "23:30"));
    }

    @Test
    public void bedtimeBadge_handlesMonitoringCountdownImminentAndOverdue() {
        assertEquals("监测中", BedtimeQuickWidgetProvider.computeBedtimeBadge("01:00", 22 * 60, true));
        assertEquals("3h后", BedtimeQuickWidgetProvider.computeBedtimeBadge("01:00", 22 * 60, false));
        assertEquals("将就寝", BedtimeQuickWidgetProvider.computeBedtimeBadge("01:00", 0 * 60 + 40, false));
        assertEquals("已到点", BedtimeQuickWidgetProvider.computeBedtimeBadge("01:00", 1 * 60 + 30, false));
    }

    @Test
    public void petAvatarMood_switchesBetweenSleepHappyAndIdle() {
        // 监测中或深夜 → sleep(0)
        assertEquals(0, PetEnergyWidgetProvider.pickWhaleMoodKind(95, 92, true, 14));
        assertEquals(0, PetEnergyWidgetProvider.pickWhaleMoodKind(95, 92, false, 23));
        // 高能量或高分 → happy(1)
        assertEquals(1, PetEnergyWidgetProvider.pickWhaleMoodKind(90, 75, false, 14));
        assertEquals(1, PetEnergyWidgetProvider.pickWhaleMoodKind(40, 88, false, 14));
        // 常规态 → idle(2)
        assertEquals(2, PetEnergyWidgetProvider.pickWhaleMoodKind(50, 78, false, 14));
    }

    @Test
    public void rhythmDotSymbol_isSingleCharToPreventNarrowColumnWrap() {
        assertEquals("优", WeekRhythmWidgetProvider.dotSymbol("G"));
        assertEquals("良", WeekRhythmWidgetProvider.dotSymbol("Y"));
        assertEquals("低", WeekRhythmWidgetProvider.dotSymbol("R"));
        assertEquals("–", WeekRhythmWidgetProvider.dotSymbol("N"));
    }
}
