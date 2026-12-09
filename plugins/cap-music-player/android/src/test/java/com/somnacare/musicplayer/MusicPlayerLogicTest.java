package com.somnacare.musicplayer;

import org.junit.Test;

import java.util.HashMap;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

public class MusicPlayerLogicTest {
    @Test
    public void normalizeHttpsUrlUpgradesHttpAndBlocksUnsafeSchemesAndLoopback() {
        assertEquals("https://music.example.com/a.mp3", MusicPlayerLogic.normalizeHttpsUrl("http://music.example.com/a.mp3"));
        assertEquals("https://cdn.example.com/track?id=1", MusicPlayerLogic.normalizeHttpsUrl("  https://cdn.example.com/track?id=1  "));
        assertNull(MusicPlayerLogic.normalizeHttpsUrl("file:///etc/passwd"));
        assertNull(MusicPlayerLogic.normalizeHttpsUrl("javascript:alert(1)"));
        assertNull(MusicPlayerLogic.normalizeHttpsUrl("https://127.0.0.1/secret"));
        assertNull(MusicPlayerLogic.normalizeHttpsUrl("https://localhost:8080/api"));
        assertNull(MusicPlayerLogic.normalizeHttpsUrl("https://169.254.169.254/latest/meta-data"));
        assertNull(MusicPlayerLogic.normalizeHttpsUrl(""));
    }

    @Test
    public void sanitizeHeadersStripsCrlfInjection() {
        Map<String, String> dirty = new HashMap<>();
        dirty.put("Referer\r\nX-Evil", "https://example.com/\r\nInjected: 1");
        dirty.put("User-Agent", "TestAgent/1.0");
        Map<String, String> clean = MusicPlayerLogic.sanitizeHeaders(dirty);
        assertEquals("TestAgent/1.0", clean.get("User-Agent"));
        for (Map.Entry<String, String> e : clean.entrySet()) {
            assertFalse(e.getKey().contains("\r"));
            assertFalse(e.getKey().contains("\n"));
            assertFalse(e.getValue().contains("\r"));
            assertFalse(e.getValue().contains("\n"));
        }
    }

    @Test
    public void sanitizeCacheKeyPreventsPathTraversal() {
        String safe = MusicPlayerLogic.sanitizeCacheKey("../../etc/passwd?a=1");
        assertNotNull(safe);
        assertFalse(safe.contains("/"));
        assertFalse(safe.contains(".."));
        assertEquals("flac", MusicPlayerLogic.sanitizeExt(".FLAC"));
        assertEquals("mp3", MusicPlayerLogic.sanitizeExt("exe"));
    }

    @Test
    public void computeFadeFactorMonotonicallyRampsDownInFinalWindow() {
        assertEquals(1.0f, MusicPlayerLogic.computeFadeFactor(10_000L), 0.0001f);
        assertEquals(0.0f, MusicPlayerLogic.computeFadeFactor(0L), 0.0001f);
        float mid = MusicPlayerLogic.computeFadeFactor(4_000L);
        assertTrue(mid > 0f && mid < 1f);
        assertTrue(MusicPlayerLogic.computeFadeFactor(6_000L) > mid);
    }

    @Test
    public void sameOriginAndSensitiveHeaderStrippingProtectRedirectCredentials() {
        assertTrue(MusicPlayerLogic.isSameOrigin("https://music.example.com/a", "https://music.example.com:443/b"));
        assertFalse(MusicPlayerLogic.isSameOrigin("https://music.example.com/a", "https://cdn.other.com/b"));
        assertFalse(MusicPlayerLogic.isSameOrigin("https://music.example.com:8443/a", "https://music.example.com/b"));

        Map<String, String> hdrs = new HashMap<>();
        hdrs.put("Authorization", "Bearer secret-token");
        hdrs.put("Cookie", "sid=123");
        hdrs.put("X-Api-Key", "k-1");
        hdrs.put("Referer", "https://music.example.com/");
        hdrs.put("User-Agent", "Mozilla/5.0");
        Map<String, String> stripped = MusicPlayerLogic.stripSensitiveHeaders(hdrs);
        assertNull(stripped.get("Authorization"));
        assertNull(stripped.get("Cookie"));
        assertNull(stripped.get("X-Api-Key"));
        assertEquals("https://music.example.com/", stripped.get("Referer"));
        assertEquals("Mozilla/5.0", stripped.get("User-Agent"));
    }

    @Test
    public void desktopLyricLookupRespectsOffsetAndBilingualDisplay() {
        java.util.List<MusicPlayerLogic.LyricEntry> lines = java.util.Arrays.asList(
                new MusicPlayerLogic.LyricEntry(2_000L, "Hello moon", "你好月亮"),
                new MusicPlayerLogic.LyricEntry(8_000L, "Sleep tight", "")
        );
        // 常规位置查找
        assertEquals(0, MusicPlayerLogic.findLyricIndexAtMs(lines, 3_000L, 0L));
        assertEquals(1, MusicPlayerLogic.findLyricIndexAtMs(lines, 8_200L, 0L));
        // 正向 +1000ms 偏移提前命中下一行
        assertEquals(1, MusicPlayerLogic.findLyricIndexAtMs(lines, 7_200L, 1_000L));
        // 负向 -1000ms 偏移留在上一行
        assertEquals(0, MusicPlayerLogic.findLyricIndexAtMs(lines, 8_200L, -1_000L));

        // 双行开启译文：副行优先展示译文
        MusicPlayerLogic.DesktopLyricDisplay d1 = MusicPlayerLogic.buildDesktopLyricDisplay(
                lines, 3_000L, 0L, true, true, "Title", "Artist"
        );
        assertEquals("Hello moon", d1.primary);
        assertEquals("你好月亮", d1.secondary);

        // 关闭译文：副行平滑预告下一句
        MusicPlayerLogic.DesktopLyricDisplay d2 = MusicPlayerLogic.buildDesktopLyricDisplay(
                lines, 3_000L, 0L, true, false, "Title", "Artist"
        );
        assertEquals("Hello moon", d2.primary);
        assertEquals("Sleep tight", d2.secondary);

        // 单行模式副行为空
        MusicPlayerLogic.DesktopLyricDisplay d3 = MusicPlayerLogic.buildDesktopLyricDisplay(
                lines, 3_000L, 0L, false, true, "Title", "Artist"
        );
        assertEquals("Hello moon", d3.primary);
        assertEquals("", d3.secondary);

        // 字号与位置钳制
        assertEquals(14, MusicPlayerLogic.clampDesktopLyricFontSp(9));
        assertEquals(22, MusicPlayerLogic.clampDesktopLyricFontSp(36));
        assertEquals("capsule", MusicPlayerLogic.normalizeDesktopLyricStyle("CAPSULE"));
        assertEquals("stroke", MusicPlayerLogic.normalizeDesktopLyricStyle("other"));
    }

    @Test
    public void petMusicFavoriteNavigationAndBubbleFormattingWorkCleanly() {
        java.util.List<MusicPlayerLogic.FavoriteRef> favs = java.util.Arrays.asList(
                new MusicPlayerLogic.FavoriteRef("t1", "月光水宫", "极光", ""),
                new MusicPlayerLogic.FavoriteRef("t2", "星尘摇篮曲", "深空", ""),
                new MusicPlayerLogic.FavoriteRef("t3", "潮汐呼吸", "北境", "")
        );
        assertEquals(0, MusicPlayerLogic.findNextFavoriteIndex(favs, ""));
        assertEquals(1, MusicPlayerLogic.findNextFavoriteIndex(favs, "t1"));
        assertEquals(2, MusicPlayerLogic.findNextFavoriteIndex(favs, "t2"));
        assertEquals(0, MusicPlayerLogic.findNextFavoriteIndex(favs, "t3"));
        assertEquals(0, MusicPlayerLogic.findNextFavoriteIndex(favs, "unknown"));
        assertEquals(-1, MusicPlayerLogic.findNextFavoriteIndex(java.util.Collections.emptyList(), "t1"));

        assertEquals("♪ 月光水宫", MusicPlayerLogic.formatPetMusicBubble("月光水宫"));
        assertEquals("♪ 正在播放收藏歌曲", MusicPlayerLogic.formatPetMusicBubble("   "));
        String longBubble = MusicPlayerLogic.formatPetMusicBubble("这是一首名字非常非常非常长的极光助眠摇篮曲目");
        assertTrue(longBubble.startsWith("♪ "));
        assertTrue(longBubble.endsWith("…"));
        assertTrue(longBubble.length() <= 20);
    }

    @Test
    public void qualityFallbackQueueNavigationAndLruEvictionBehaveDeterministically() {
        assertEquals(
                java.util.Arrays.asList("320k", "128k"),
                MusicPlayerLogic.buildQualityFallbackOrder("flac", java.util.Arrays.asList("128k", "320k"))
        );
        assertEquals(
                java.util.Arrays.asList("flac", "320k", "128k"),
                MusicPlayerLogic.buildQualityFallbackOrder("flac", java.util.Collections.emptyList())
        );

        // 单曲循环自动播完留在当前首；手动切下一首推进到下一首
        assertEquals(1, MusicPlayerLogic.pickNextQueueIndex(3, 1, "single", true, 0));
        assertEquals(2, MusicPlayerLogic.pickNextQueueIndex(3, 1, "single", false, 0));
        assertEquals(0, MusicPlayerLogic.pickNextQueueIndex(3, 2, "list", true, 0));
        int shuffled = MusicPlayerLogic.pickNextQueueIndex(3, 1, "shuffle", true, 7);
        assertTrue(shuffled >= 0 && shuffled < 3 && shuffled != 1);
        assertEquals(2, MusicPlayerLogic.pickPrevQueueIndex(3, 0));

        // 500MB LRU 自动淘汰：先删最旧，严禁淘汰受保护的当前曲目
        java.util.List<MusicPlayerLogic.CacheEntryMeta> metas = java.util.Arrays.asList(
                new MusicPlayerLogic.CacheEntryMeta("oldest", 200L, 1000L),
                new MusicPlayerLogic.CacheEntryMeta("playing_protected", 200L, 500L),
                new MusicPlayerLogic.CacheEntryMeta("mid", 200L, 2000L),
                new MusicPlayerLogic.CacheEntryMeta("newest", 200L, 3000L)
        );
        java.util.List<String> evicted = MusicPlayerLogic.selectLruEvictionKeys(metas, 500L, "playing_protected");
        assertEquals(java.util.Arrays.asList("oldest", "mid"), evicted);

        // 原生跨平台换源严格拒收翻唱/Live/致敬乐队，精准命中同歌手专辑变体（M20）
        java.util.List<MusicPlayerLogic.CrossPlatformCandidate> cands = java.util.Arrays.asList(
                new MusicPlayerLogic.CrossPlatformCandidate("晴天", "翻唱路人"),
                new MusicPlayerLogic.CrossPlatformCandidate("晴天 (Live 版)", "周杰伦"),
                new MusicPlayerLogic.CrossPlatformCandidate("晴天 (专辑版)", "周杰伦")
        );
        assertEquals(2, MusicPlayerLogic.pickBestCrossPlatformIndex("晴天", "周杰伦", cands));
        assertEquals(-1, MusicPlayerLogic.pickBestCrossPlatformIndex(
                "晴天",
                "周杰伦",
                java.util.Collections.singletonList(new MusicPlayerLogic.CrossPlatformCandidate("晴天", "无关歌手"))
        ));
        assertEquals(-1, MusicPlayerLogic.pickBestCrossPlatformIndex(
                "Synthetic Song",
                "Fixture Singer",
                java.util.Collections.singletonList(
                        new MusicPlayerLogic.CrossPlatformCandidate("Synthetic Song (Live)", "Fixture Singer Tribute Band")
                )
        ));
        assertEquals(0, MusicPlayerLogic.pickBestCrossPlatformIndex(
                "Synthetic Song (Live)",
                "Fixture Singer",
                java.util.Collections.singletonList(
                        new MusicPlayerLogic.CrossPlatformCandidate("Synthetic Song (Live 版)", "Fixture Singer")
                )
        ));
    }

    @Test
    public void multiProtectedLruAndKuwoJsonNormalizationWorkSafely() {
        java.util.List<MusicPlayerLogic.CacheEntryMeta> metas = java.util.Arrays.asList(
                new MusicPlayerLogic.CacheEntryMeta("playing_now", 200L, 100L),
                new MusicPlayerLogic.CacheEntryMeta("newly_cached", 200L, 200L),
                new MusicPlayerLogic.CacheEntryMeta("older_other", 200L, 300L),
                new MusicPlayerLogic.CacheEntryMeta("newest_other", 200L, 400L)
        );
        java.util.Set<String> protectedSet = new java.util.HashSet<>(java.util.Arrays.asList("playing_now", "newly_cached"));
        assertEquals(
                java.util.Collections.singletonList("older_other"),
                MusicPlayerLogic.selectLruEvictionKeys(metas, 600L, protectedSet)
        );

        String kuwoSingleQuoted = "{'abslist':[{'SONGNAME':'It\\'s \"Moon\"','ARTIST':'A &amp; B'}]}";
        assertEquals(
                "{\"abslist\":[{\"SONGNAME\":\"It's \\\"Moon\\\"\",\"ARTIST\":\"A &amp; B\"}]}",
                MusicPlayerLogic.normalizeKuwoJson(kuwoSingleQuoted)
        );
        assertEquals(
                "https://cdn.example.com/tracks/Night%20Song.mp3?sig=a%7Cb",
                MusicPlayerLogic.normalizeHttpsUrl("https://cdn.example.com/tracks/Night Song.mp3?sig=a|b")
        );
        assertNull(MusicPlayerLogic.normalizeHttpsUrl("https://localhost./api"));
        assertNull(MusicPlayerLogic.normalizeHttpsUrl("https://[0:0:0:0:0:0:0:1]/api"));
        assertNull(MusicPlayerLogic.normalizeHttpsUrl("https://[::ffff:127.0.0.1]/api"));
        assertEquals("It's \"Moon\" & Star", MusicPlayerLogic.decodeHtmlEntities("It&apos;s &quot;Moon&quot; &amp; Star"));
    }

    @Test
    public void fisherYatesShuffleDeckAvoidsRepeatsAndSupportsPrevHistory() {
        java.util.List<String> ids = java.util.Arrays.asList("t1", "t2", "t3", "t4", "t5", "t6");
        java.util.Random rng = new java.util.Random(42L);
        java.util.List<String> deck = MusicPlayerLogic.buildShuffleOrder(ids, "t3", null, rng);
        assertEquals(6, deck.size());
        assertEquals("t3", deck.get(0));
        assertEquals(new java.util.HashSet<>(ids), new java.util.HashSet<>(deck));

        // 完整推进一轮 6 首，严禁中途出现任何重复，且每一首点上一首均准确退回历史上一曲
        java.util.List<String> visited = new java.util.ArrayList<>();
        String cur = deck.get(0);
        visited.add(cur);
        for (int i = 0; i < 5; i++) {
            MusicPlayerLogic.ShuffleStepResult step = MusicPlayerLogic.stepShuffleNext(deck, cur, rng);
            assertFalse(step.reshuffled);
            assertEquals(cur, MusicPlayerLogic.stepShufflePrev(deck, step.nextId));
            cur = step.nextId;
            visited.add(cur);
        }
        assertEquals(6, new java.util.HashSet<>(visited).size());

        // 到达轮末再推进应触发新一轮重洗，且新轮首曲绝不与旧轮末曲撞歌
        String lastOfRound1 = cur;
        for (int trial = 0; trial < 30; trial++) {
            MusicPlayerLogic.ShuffleStepResult nextRound = MusicPlayerLogic.stepShuffleNext(deck, lastOfRound1, new java.util.Random(trial));
            assertTrue(nextRound.reshuffled);
            assertEquals(6, nextRound.deck.size());
            assertNotEquals(lastOfRound1, nextRound.nextId);
            assertEquals(nextRound.nextId, nextRound.deck.get(0));
        }

        // 队列新增曲目后对齐牌堆：保留已播放前缀顺序，新曲插入当前曲之后
        java.util.List<String> expanded = java.util.Arrays.asList("t1", "t2", "t3", "t4", "t5", "t6", "t7");
        java.util.List<String> reconciled = MusicPlayerLogic.reconcileShuffleOrder(deck, expanded, deck.get(2), new java.util.Random(7L));
        assertEquals(7, reconciled.size());
        assertEquals(deck.get(0), reconciled.get(0));
        assertEquals(deck.get(1), reconciled.get(1));
        assertEquals(deck.get(2), reconciled.get(2));
        assertTrue(reconciled.indexOf("t7") > 2);

        // 下一首插队：将目标移至当前曲紧后
        java.util.List<String> moved = MusicPlayerLogic.moveTrackAfterCurrentInShuffle(deck, deck.get(1), deck.get(5));
        assertEquals(deck.get(5), moved.get(2));

        // 译文占位行判定
        assertTrue(MusicPlayerLogic.isPlaceholderTranslation("//"));
        assertTrue(MusicPlayerLogic.isPlaceholderTranslation("  ///  "));
        assertTrue(MusicPlayerLogic.isPlaceholderTranslation(""));
        assertFalse(MusicPlayerLogic.isPlaceholderTranslation("这是一句真实的中文译文"));
    }

    @Test
    public void backgroundErrorClassificationAndPrefetchGuardsWork() {
        // 远端网络 IO 错误识别（用于区分本地第 1 首播放期间，预缓冲第 2 首远程直链报错）
        assertTrue(MusicPlayerLogic.isRemoteNetworkExoErrorCode(2001));
        assertTrue(MusicPlayerLogic.isRemoteNetworkExoErrorCode(2004));
        assertTrue(MusicPlayerLogic.isRemoteNetworkExoErrorCode(2007));
        assertFalse(MusicPlayerLogic.isRemoteNetworkExoErrorCode(2005));
        assertFalse(MusicPlayerLogic.isRemoteNetworkExoErrorCode(3001));

        // 仅真实文件缺失/解析/解码失败才判定本地缓存损坏
        assertTrue(MusicPlayerLogic.isCorruptLocalMediaErrorCode(2005));
        assertTrue(MusicPlayerLogic.isCorruptLocalMediaErrorCode(3001));
        assertTrue(MusicPlayerLogic.isCorruptLocalMediaErrorCode(4003));
        assertFalse(MusicPlayerLogic.isCorruptLocalMediaErrorCode(2001));
        assertFalse(MusicPlayerLogic.isCorruptLocalMediaErrorCode(2004));

        // STATE_BUFFERING(2) 与 STATE_READY(3) 均保留预取，IDLE(1) 与 ENDED(4) 丢弃
        assertTrue(MusicPlayerLogic.shouldKeepPrefetchForPlayback(true, 2));
        assertTrue(MusicPlayerLogic.shouldKeepPrefetchForPlayback(true, 3));
        assertFalse(MusicPlayerLogic.shouldKeepPrefetchForPlayback(false, 3));
        assertFalse(MusicPlayerLogic.shouldKeepPrefetchForPlayback(true, 1));
        assertFalse(MusicPlayerLogic.shouldKeepPrefetchForPlayback(true, 4));

        // 后台诊断摘要可读且不泄露原始 URL
        assertTrue(MusicPlayerLogic.summarizeBackgroundDiagnostic("quickjs:so_load_failed").contains("加载失败"));
        assertTrue(MusicPlayerLogic.summarizeBackgroundDiagnostic("resolve:no_script:tx").contains("脚本"));
        assertTrue(MusicPlayerLogic.summarizeBackgroundDiagnostic("quickjs:boot_failed:err").contains("初始化失败"));
        assertTrue(MusicPlayerLogic.summarizeBackgroundDiagnostic("SocketTimeoutException: timed out").contains("电池无限制"));
    }

    @Test
    public void reviewRegressionsCacheCollisionIpv6LoopbackSleepDeadlineAndCrossRoundHistory() {
        // M10：缓存键抗碰撞（斜杠 vs 下划线、超长同前缀 ID 绝不碰撞）
        String kSlash = MusicPlayerLogic.sanitizeCacheKey("private:a/b");
        String kUnder = MusicPlayerLogic.sanitizeCacheKey("private:a_b");
        assertNotEquals(kSlash, kUnder);
        assertTrue(kSlash.matches("^[a-zA-Z0-9_-]+$"));
        assertTrue(kUnder.matches("^[a-zA-Z0-9_-]+$"));
        String longPrefix = "private:very_long_server_prefix_0123456789_abcdefghijklmnopqrstuvwxyz_0123456789_";
        assertNotEquals(
                MusicPlayerLogic.sanitizeCacheKey(longPrefix + "track_1"),
                MusicPlayerLogic.sanitizeCacheKey(longPrefix + "track_2")
        );

        // R05：阻断十六进制 IPv4-mapped IPv6 回环与链路本地地址
        assertNull(MusicPlayerLogic.normalizeHttpsUrl("https://[::ffff:7f00:1]/secret"));
        assertNull(MusicPlayerLogic.normalizeHttpsUrl("https://[::ffff:7f00:0001]/secret"));
        assertNull(MusicPlayerLogic.normalizeHttpsUrl("https://[0:0:0:0:0:ffff:7f00:1]/secret"));
        assertNull(MusicPlayerLogic.normalizeHttpsUrl("https://[::ffff:a9fe:a9fe]/latest/meta-data"));
        assertNull(MusicPlayerLogic.normalizeHttpsUrl("https://[::ffff:0:0]/api"));
        assertNull(MusicPlayerLogic.normalizeHttpsUrl("https://[fe80::1]/api"));
        assertNull(MusicPlayerLogic.normalizeHttpsUrl("https://sub.localhost/api"));
        assertNotNull(MusicPlayerLogic.normalizeHttpsUrl("https://[::ffff:808:808]/ok.mp3"));

        // M02：单调睡眠定时截止判定
        assertFalse(MusicPlayerLogic.isSleepTimerExpired(0L, 10_000L));
        assertFalse(MusicPlayerLogic.isSleepTimerExpired(10_001L, 10_000L));
        assertTrue(MusicPlayerLogic.isSleepTimerExpired(10_000L, 10_000L));
        assertTrue(MusicPlayerLogic.isSleepTimerExpired(9_999L, 10_000L));

        // M19：跨轮洗牌后点击「上一首」必须精准返回旧轮刚刚听完的 d，而不是新轮末尾 b
        java.util.List<String> round2Deck = java.util.Arrays.asList("a", "d", "c", "b");
        java.util.List<String> history = java.util.Arrays.asList("a", "c", "b", "d");
        java.util.Set<String> validQueue = new java.util.HashSet<>(round2Deck);
        MusicPlayerLogic.ShufflePrevResult prev1 = MusicPlayerLogic.stepShufflePrevWithHistory(
                history, round2Deck, validQueue, "a"
        );
        assertTrue(prev1.fromHistory);
        assertEquals("d", prev1.prevId);
        MusicPlayerLogic.ShufflePrevResult prev2 = MusicPlayerLogic.stepShufflePrevWithHistory(
                prev1.remainingHistory, round2Deck, validQueue, "d"
        );
        assertTrue(prev2.fromHistory);
        assertEquals("b", prev2.prevId);
    }
}
