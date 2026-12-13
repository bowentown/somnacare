package com.somnacare.musicplayer;

import android.content.Context;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

/**
 * 收藏音乐离线本地缓存存储（应用私有 files/music_cache 目录，音频与 LRC 歌词原子落盘）。
 */
public final class MusicCacheStore {
    private static final String CACHE_DIR_NAME = "music_cache";
    private static final long MAX_TRACK_BYTES = 80L * 1024L * 1024L; // 单首上限 80 MB
    public static final long DEFAULT_MAX_CACHE_BYTES = 500L * 1024L * 1024L; // 离线缓存池 500 MB LRU 自动淘汰上限
    private static final int MAX_LYRIC_BYTES = 256 * 1024; // 单首歌词 256 KB 上限
    private static final int MAX_REDIRECTS = 5;

    public static final class CachedItem {
        public final String trackId;
        public final String path;
        public final long sizeBytes;

        public CachedItem(String trackId, String path, long sizeBytes) {
            this.trackId = trackId;
            this.path = path;
            this.sizeBytes = sizeBytes;
        }
    }

    private static final Object INDEX_LOCK = new Object();
    private static final Object LRU_LOCK = new Object();
    private static final Object PREFETCH_LOCK = new Object();
    private static final ConcurrentHashMap<String, Object> KEY_LOCKS = new ConcurrentHashMap<>();
    /** R09：清空缓存代次，清空期间在途下载禁止回写覆盖空目录 */
    private static final AtomicLong CLEAR_GEN = new AtomicLong(0L);

    /** POSIX 下优先直接原子替换，避免先删后改产生可见空窗；仅在首次重命名失败时降级删旧重试 */
    private static boolean atomicReplace(File part, File target) {
        if (part.renameTo(target)) return true;
        if (target.exists()) {
            //noinspection ResultOfMethodCallIgnored
            target.delete();
        }
        return part.renameTo(target);
    }

    private final File cacheDir;
    private final File lyricsDir;
    private final File prefetchDir;
    private final File metaDir;
    private final File indexFile;

    public MusicCacheStore(Context context) {
        this.cacheDir = new File(context.getFilesDir(), CACHE_DIR_NAME);
        if (!this.cacheDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            this.cacheDir.mkdirs();
        }
        this.lyricsDir = new File(this.cacheDir, "lyrics");
        if (!this.lyricsDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            this.lyricsDir.mkdirs();
        }
        this.prefetchDir = new File(this.cacheDir, "prefetch");
        if (!this.prefetchDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            this.prefetchDir.mkdirs();
        }
        // 索引文件独立存于子目录，绝不与 cacheDir 下的音频文件混淆（listAll/enforceLruLimit 仅扫描 isFile）
        this.metaDir = new File(this.cacheDir, "meta");
        if (!this.metaDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            this.metaDir.mkdirs();
        }
        this.indexFile = new File(this.metaDir, "track_index.json");
    }

    private static Object lockForKey(String key) {
        Object existing = KEY_LOCKS.get(key);
        if (existing != null) return existing;
        Object created = new Object();
        Object prev = KEY_LOCKS.putIfAbsent(key, created);
        return prev != null ? prev : created;
    }

    private Map<String, String> readIndexSnapshot() {
        synchronized (INDEX_LOCK) {
            return readIndexLocked();
        }
    }

    private Map<String, String> readIndexLocked() {
        Map<String, String> map = new HashMap<>();
        if (!indexFile.isFile() || indexFile.length() <= 0 || indexFile.length() > 2 * 1024 * 1024) {
            return map;
        }
        try (FileInputStream fis = new FileInputStream(indexFile); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = fis.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
            JSONObject obj = new JSONObject(out.toString(StandardCharsets.UTF_8.name()));
            Iterator<String> keys = obj.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                String v = obj.optString(k, "").trim();
                if (k != null && !k.isEmpty() && !v.isEmpty()) {
                    map.put(k, v);
                }
            }
        } catch (Exception ignored) {
            /* 索引损坏时退化为空映射，不影响缓存音频读取 */
        }
        return map;
    }

    private void writeIndexLocked(Map<String, String> map) {
        File part = new File(metaDir, "track_index.json.part");
        try {
            JSONObject obj = new JSONObject();
            for (Map.Entry<String, String> e : map.entrySet()) {
                if (e.getKey() != null && !e.getKey().isEmpty()
                        && e.getValue() != null && !e.getValue().isEmpty()) {
                    obj.put(e.getKey(), e.getValue());
                }
            }
            byte[] bytes = obj.toString().getBytes(StandardCharsets.UTF_8);
            try (FileOutputStream fos = new FileOutputStream(part)) {
                fos.write(bytes);
                fos.flush();
            }
            if (!atomicReplace(part, indexFile)) {
                //noinspection ResultOfMethodCallIgnored
                part.delete();
            }
        } catch (Exception ignored) {
            if (part.exists()) {
                //noinspection ResultOfMethodCallIgnored
                part.delete();
            }
        }
    }

    private void recordTrackIdMapping(String key, String originalTrackId) {
        if (key == null || key.isEmpty() || originalTrackId == null || originalTrackId.trim().isEmpty()) return;
        String cleanId = originalTrackId.trim();
        synchronized (INDEX_LOCK) {
            Map<String, String> map = readIndexLocked();
            if (!cleanId.equals(map.get(key))) {
                map.put(key, cleanId);
                writeIndexLocked(map);
            }
        }
    }

    private void removeTrackIdMapping(String key) {
        if (key == null || key.isEmpty()) return;
        synchronized (INDEX_LOCK) {
            Map<String, String> map = readIndexLocked();
            if (map.remove(key) != null) {
                writeIndexLocked(map);
            }
        }
    }

    private void clearTrackIdMappings() {
        synchronized (INDEX_LOCK) {
            if (indexFile.isFile()) {
                //noinspection ResultOfMethodCallIgnored
                indexFile.delete();
            }
            File part = new File(metaDir, "track_index.json.part");
            if (part.isFile()) {
                //noinspection ResultOfMethodCallIgnored
                part.delete();
            }
        }
    }

    private boolean legacyKeyMatchesTrack(String legacyKey, String trackId) {
        if (trackId == null || trackId.trim().isEmpty()) return false;
        String cleanId = trackId.trim();
        Map<String, String> idx = readIndexSnapshot();
        String mapped = idx.get(legacyKey);
        // 若旧键在索引中登记了另一个不同原始 ID，绝不串读/误删另一首歌
        return mapped == null || mapped.isEmpty() || cleanId.equals(mapped);
    }

    private File findAudioByKey(File dir, String key, boolean touchMtime) {
        File[] files = dir.listFiles();
        if (files == null) return null;
        String prefix = key + ".";
        for (File f : files) {
            if (f.isFile() && f.getName().startsWith(prefix) && !f.getName().endsWith(".part") && f.length() > 0) {
                if (touchMtime) {
                    // 命中缓存时续期 mtime，确保常听收藏在 500MB LRU 淘汰中始终优先保留
                    //noinspection ResultOfMethodCallIgnored
                    f.setLastModified(System.currentTimeMillis());
                }
                return f;
            }
        }
        return null;
    }

    public File findCachedFile(String trackId) {
        String key = MusicPlayerLogic.sanitizeCacheKey(trackId);
        File hit = findAudioByKey(cacheDir, key, true);
        if (hit != null) return hit;
        // 兼容升级前旧缓存文件（仅在索引未指向其他原始 ID 时放行，彻底杜绝 M10 碰撞串歌）
        String legacyKey = MusicPlayerLogic.legacySanitizeCacheKey(trackId);
        if (!legacyKey.equals(key) && legacyKeyMatchesTrack(legacyKey, trackId)) {
            return findAudioByKey(cacheDir, legacyKey, true);
        }
        return null;
    }

    /** 查找临时滚动预下载槽中的下一首本地音频（不计入用户永久缓存列表） */
    public File findPrefetchedFile(String trackId) {
        String key = MusicPlayerLogic.sanitizeCacheKey(trackId);
        return findAudioByKey(prefetchDir, key, false);
    }

    /** 清理临时滚动预下载目录（支持保留正在播放或刚落盘的受保护曲目，防止误删当前播放源） */
    public void clearPrefetchDir() {
        clearPrefetchDirExcept(null, null);
    }

    public void clearPrefetchDirExcept(String protectedTrackIdA, String protectedTrackIdB) {
        String prefixA = (protectedTrackIdA != null && !protectedTrackIdA.trim().isEmpty())
                ? (MusicPlayerLogic.sanitizeCacheKey(protectedTrackIdA) + ".")
                : null;
        String prefixB = (protectedTrackIdB != null && !protectedTrackIdB.trim().isEmpty())
                ? (MusicPlayerLogic.sanitizeCacheKey(protectedTrackIdB) + ".")
                : null;
        synchronized (PREFETCH_LOCK) {
            File[] files = prefetchDir.listFiles();
            if (files != null) {
                for (File f : files) {
                    if (!f.isFile()) continue;
                    String name = f.getName();
                    if (name.endsWith(".part")) continue;
                    if (prefixA != null && name.startsWith(prefixA)) continue;
                    if (prefixB != null && name.startsWith(prefixB)) continue;
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
        }
    }

    /** 当关闭永久自动缓存时，将下一首临时预下载至本地滚动槽，确保曲终 0ms 零网络依赖无缝接力 */
    public File downloadToRollingPrefetch(
            String trackId,
            String rawUrl,
            Map<String, String> rawHeaders,
            String ext
    ) throws IOException {
        return downloadToRollingPrefetch(trackId, rawUrl, rawHeaders, ext, null);
    }

    public File downloadToRollingPrefetch(
            String trackId,
            String rawUrl,
            Map<String, String> rawHeaders,
            String ext,
            String playingProtectedTrackId
    ) throws IOException {
        String key = MusicPlayerLogic.sanitizeCacheKey(trackId);
        synchronized (lockForKey("prefetch:" + key)) {
            File existing = findPrefetchedFile(trackId);
            if (existing != null) {
                clearPrefetchDirExcept(trackId, playingProtectedTrackId);
                return existing;
            }
            String safeExt = MusicPlayerLogic.sanitizeExt(ext);
            File target = new File(prefetchDir, key + "." + safeExt);
            File part = new File(prefetchDir, key + "." + safeExt + "." + System.nanoTime() + ".part");
            downloadStreamAtomically(rawUrl, rawHeaders, target, part);
            // 先落盘成功再清理更早的预下载槽，且绝不删正在播放曲目与刚落盘曲目
            clearPrefetchDirExcept(trackId, playingProtectedTrackId);
            return target;
        }
    }

    public CachedItem downloadToCache(String trackId, String rawUrl, Map<String, String> rawHeaders, String ext) throws IOException {
        return downloadToCache(trackId, rawUrl, rawHeaders, ext, null);
    }

    public CachedItem downloadToCache(
            String trackId,
            String rawUrl,
            Map<String, String> rawHeaders,
            String ext,
            String extraProtectedTrackId
    ) throws IOException {
        final long clearGenAtStart = CLEAR_GEN.get();
        String key = MusicPlayerLogic.sanitizeCacheKey(trackId);
        String safeExt = MusicPlayerLogic.sanitizeExt(ext);
        File target = new File(cacheDir, key + "." + safeExt);
        File part = new File(cacheDir, key + "." + safeExt + "." + System.nanoTime() + ".part");
        long total;
        synchronized (lockForKey(key)) {
            if (CLEAR_GEN.get() != clearGenAtStart) {
                throw new IOException("离线缓存已清空，已取消本次写入");
            }
            // 先原子下载并提交，成功后再清理同曲目的旧音频扩展名（绝不提前删除已有缓存与已缓存歌词）
            total = downloadStreamAtomically(rawUrl, rawHeaders, target, part, clearGenAtStart);
            File[] files = cacheDir.listFiles();
            String prefix = key + ".";
            if (files != null) {
                for (File f : files) {
                    if (f.isFile()
                            && f.getName().startsWith(prefix)
                            && !f.getName().equals(target.getName())
                            && !f.getName().endsWith(".part")) {
                        //noinspection ResultOfMethodCallIgnored
                        f.delete();
                    }
                }
            }
            recordTrackIdMapping(key, trackId);
        }

        Set<String> protectedKeys = new HashSet<>();
        protectedKeys.add(key);
        if (extraProtectedTrackId != null && !extraProtectedTrackId.trim().isEmpty()) {
            protectedKeys.add(MusicPlayerLogic.sanitizeCacheKey(extraProtectedTrackId));
            protectedKeys.add(MusicPlayerLogic.legacySanitizeCacheKey(extraProtectedTrackId));
        }
        enforceLruLimit(DEFAULT_MAX_CACHE_BYTES, protectedKeys);
        String canonicalId = (trackId != null && !trackId.trim().isEmpty()) ? trackId.trim() : key;
        return new CachedItem(canonicalId, target.getAbsolutePath(), total);
    }

    private long downloadStreamAtomically(
            String rawUrl,
            Map<String, String> rawHeaders,
            File target,
            File part
    ) throws IOException {
        return downloadStreamAtomically(rawUrl, rawHeaders, target, part, -1L);
    }

    private long downloadStreamAtomically(
            String rawUrl,
            Map<String, String> rawHeaders,
            File target,
            File part,
            long expectedClearGen
    ) throws IOException {
        String currentUrl = MusicPlayerLogic.normalizeHttpsUrl(rawUrl);
        if (currentUrl == null) {
            throw new IOException("仅允许缓存合法 HTTPS 音频链接");
        }
        Map<String, String> headers = MusicPlayerLogic.sanitizeHeaders(rawHeaders);

        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            HttpURLConnection conn = null;
            try {
                URL urlObj = new URL(currentUrl);
                conn = (HttpURLConnection) urlObj.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setRequestProperty(
                        "User-Agent",
                        "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
                );
                for (Map.Entry<String, String> entry : headers.entrySet()) {
                    conn.setRequestProperty(entry.getKey(), entry.getValue());
                }
                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    if (loc == null || loc.isEmpty()) throw new IOException("重定向缺少 Location");
                    String nextSafe = MusicPlayerLogic.normalizeHttpsUrl(new URL(urlObj, loc).toString());
                    if (nextSafe == null) throw new IOException("重定向目标非安全 HTTPS");
                    if (!MusicPlayerLogic.isSameOrigin(currentUrl, nextSafe)) {
                        headers = MusicPlayerLogic.stripSensitiveHeaders(headers);
                    }
                    currentUrl = nextSafe;
                    continue;
                }
                if (code < 200 || code >= 300) {
                    throw new IOException("音频下载失败（HTTP " + code + "）");
                }
                String contentType = conn.getContentType();
                if (contentType != null) {
                    String ctLower = contentType.toLowerCase(java.util.Locale.ROOT);
                    if (ctLower.startsWith("text/")
                            || ctLower.contains("html")
                            || ctLower.contains("json")
                            || ctLower.contains("xml")) {
                        throw new IOException("响应内容非音频流（" + contentType + "）");
                    }
                }
                long total = 0;
                try (InputStream is = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(part)) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        total += n;
                        if (total > MAX_TRACK_BYTES) {
                            throw new IOException("单首音频超过 80MB 上限");
                        }
                        fos.write(buf, 0, n);
                    }
                    fos.flush();
                }
                if (total < 4096) {
                    //noinspection ResultOfMethodCallIgnored
                    part.delete();
                    throw new IOException("下载的音频内容过小或无效");
                }
                if (expectedClearGen >= 0L && CLEAR_GEN.get() != expectedClearGen) {
                    //noinspection ResultOfMethodCallIgnored
                    part.delete();
                    throw new IOException("离线缓存已清空，已取消本次写入");
                }
                if (!atomicReplace(part, target)) {
                    //noinspection ResultOfMethodCallIgnored
                    part.delete();
                    throw new IOException("缓存文件原子提交失败");
                }
                return total;
            } catch (IOException e) {
                if (part.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    part.delete();
                }
                throw e;
            } finally {
                if (conn != null) conn.disconnect();
            }
        }
        throw new IOException("重定向次数过多");
    }

    private boolean removeByCacheKey(String key) {
        synchronized (lockForKey(key)) {
            File[] files = cacheDir.listFiles();
            boolean removed = false;
            boolean anyRemaining = false;
            String prefix = key + ".";
            if (files != null) {
                for (File f : files) {
                    if (f.isFile() && f.getName().startsWith(prefix)) {
                        if (f.delete()) {
                            removed = true;
                        } else if (f.exists()) {
                            anyRemaining = true;
                        }
                    }
                }
            }
            if (!anyRemaining) {
                File lrcFile = new File(lyricsDir, key + ".lrc.json");
                if (lrcFile.isFile()) {
                    //noinspection ResultOfMethodCallIgnored
                    lrcFile.delete();
                }
                removeTrackIdMapping(key);
            }
            return removed && !anyRemaining;
        }
    }

    public boolean remove(String trackId) {
        String key = MusicPlayerLogic.sanitizeCacheKey(trackId);
        boolean removed = removeByCacheKey(key);
        String legacyKey = MusicPlayerLogic.legacySanitizeCacheKey(trackId);
        if (!legacyKey.equals(key) && legacyKeyMatchesTrack(legacyKey, trackId)) {
            if (removeByCacheKey(legacyKey)) removed = true;
        }
        return removed;
    }

    /** 原子落盘离线歌词包（JSON 格式存储主歌词与译文，真断网播缓存曲目 0ms 读回） */
    public boolean saveCachedLyric(String trackId, String payload) {
        if (payload == null || payload.trim().isEmpty()) return false;
        byte[] bytes = payload.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_LYRIC_BYTES) return false;
        String key = MusicPlayerLogic.sanitizeCacheKey(trackId);
        File target = new File(lyricsDir, key + ".lrc.json");
        File part = new File(lyricsDir, key + ".lrc." + System.nanoTime() + ".part");
        synchronized (lockForKey(key)) {
            try {
                try (FileOutputStream fos = new FileOutputStream(part)) {
                    fos.write(bytes);
                    fos.flush();
                }
                boolean ok = atomicReplace(part, target);
                if (!ok && part.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    part.delete();
                }
                return ok;
            } catch (IOException e) {
                if (part.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    part.delete();
                }
                return false;
            }
        }
    }

    /** 读取本地离线缓存歌词（不存在时返回 null） */
    public String readCachedLyric(String trackId) {
        String key = MusicPlayerLogic.sanitizeCacheKey(trackId);
        File target = new File(lyricsDir, key + ".lrc.json");
        if (!target.isFile() || target.length() <= 0 || target.length() > MAX_LYRIC_BYTES) {
            String legacyKey = MusicPlayerLogic.legacySanitizeCacheKey(trackId);
            if (legacyKey.equals(key) || !legacyKeyMatchesTrack(legacyKey, trackId)) return null;
            target = new File(lyricsDir, legacyKey + ".lrc.json");
            if (!target.isFile() || target.length() <= 0 || target.length() > MAX_LYRIC_BYTES) return null;
        }
        try (FileInputStream fis = new FileInputStream(target); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = fis.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
            return out.toString(StandardCharsets.UTF_8.name());
        } catch (IOException e) {
            return null;
        }
    }

    public List<CachedItem> listAll() {
        List<CachedItem> list = new ArrayList<>();
        File[] files = cacheDir.listFiles();
        if (files == null) return list;
        Map<String, String> index = readIndexSnapshot();
        for (File f : files) {
            if (!f.isFile() || f.getName().endsWith(".part") || f.length() <= 0) continue;
            String name = f.getName();
            int dot = name.lastIndexOf('.');
            String key = dot > 0 ? name.substring(0, dot) : name;
            // 优先回传原始 trackId（保留含冒号的三段式 ID），兼容升级前旧缓存回退文件名主键
            String originalId = index.get(key);
            String resolvedId = (originalId != null && !originalId.isEmpty()) ? originalId : key;
            list.add(new CachedItem(resolvedId, f.getAbsolutePath(), f.length()));
        }
        return list;
    }

    /** 超过容量上限时按最久未播放顺序自动清理旧缓存音频与配套歌词 */
    public int enforceLruLimit(long maxBytes, String protectedTrackKey) {
        Set<String> set = (protectedTrackKey != null && !protectedTrackKey.isEmpty())
                ? Collections.singleton(protectedTrackKey)
                : Collections.<String>emptySet();
        return enforceLruLimit(maxBytes, set);
    }

    public int enforceLruLimit(long maxBytes, Set<String> protectedTrackKeys) {
        synchronized (LRU_LOCK) {
            File[] files = cacheDir.listFiles();
            if (files == null || files.length == 0) return 0;
            List<MusicPlayerLogic.CacheEntryMeta> metas = new ArrayList<>();
            for (File f : files) {
                if (!f.isFile() || f.getName().endsWith(".part") || f.length() <= 0) continue;
                String name = f.getName();
                int dot = name.lastIndexOf('.');
                String key = dot > 0 ? name.substring(0, dot) : name;
                metas.add(new MusicPlayerLogic.CacheEntryMeta(key, f.length(), f.lastModified()));
            }
            List<String> toEvict = MusicPlayerLogic.selectLruEvictionKeys(metas, maxBytes, protectedTrackKeys);
            int evicted = 0;
            for (String key : toEvict) {
                if (removeByCacheKey(key)) evicted++;
            }
            return evicted;
        }
    }

    public boolean clearAll() {
        CLEAR_GEN.incrementAndGet();
        boolean allAudioCleared = true;
        synchronized (LRU_LOCK) {
            File[] files = cacheDir.listFiles();
            if (files != null) {
                for (File f : files) {
                    if (f.isFile() && !f.getName().endsWith(".part")) {
                        if (!f.delete() && f.exists()) {
                            allAudioCleared = false;
                        }
                    }
                }
            }
            File[] lrcFiles = lyricsDir.listFiles();
            if (lrcFiles != null) {
                for (File f : lrcFiles) {
                    if (f.isFile() && !f.getName().endsWith(".part")) {
                        //noinspection ResultOfMethodCallIgnored
                        f.delete();
                    }
                }
            }
            synchronized (PREFETCH_LOCK) {
                File[] prefFiles = prefetchDir.listFiles();
                if (prefFiles != null) {
                    for (File f : prefFiles) {
                        if (f.isFile() && !f.getName().endsWith(".part")) {
                            //noinspection ResultOfMethodCallIgnored
                            f.delete();
                        }
                    }
                }
            }
            if (allAudioCleared) {
                clearTrackIdMappings();
            }
        }
        return allAudioCleared;
    }
}
