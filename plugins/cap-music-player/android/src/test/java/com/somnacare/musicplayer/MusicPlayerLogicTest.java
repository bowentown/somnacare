package com.somnacare.musicplayer;

import org.junit.Test;

import java.util.HashMap;
import java.util.Map;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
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
}
