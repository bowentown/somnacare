package com.somnacare.musicplayer;

import android.content.Context;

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
import java.util.List;
import java.util.Map;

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

    private final File cacheDir;
    private final File lyricsDir;
    private final File prefetchDir;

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
    }

    public File findCachedFile(String trackId) {
        String key = MusicPlayerLogic.sanitizeCacheKey(trackId);
        File[] files = cacheDir.listFiles();
        if (files == null) return null;
        String prefix = key + ".";
        for (File f : files) {
            if (f.isFile() && f.getName().startsWith(prefix) && !f.getName().endsWith(".part") && f.length() > 0) {
                // 命中缓存时续期 mtime，确保常听收藏在 500MB LRU 淘汰中始终优先保留
                //noinspection ResultOfMethodCallIgnored
                f.setLastModified(System.currentTimeMillis());
                return f;
            }
        }
        return null;
    }

    /** 查找临时滚动预下载槽中的下一首本地音频（不计入用户永久缓存列表） */
    public File findPrefetchedFile(String trackId) {
        String key = MusicPlayerLogic.sanitizeCacheKey(trackId);
        File[] files = prefetchDir.listFiles();
        if (files == null) return null;
        String prefix = key + ".";
        for (File f : files) {
            if (f.isFile() && f.getName().startsWith(prefix) && !f.getName().endsWith(".part") && f.length() > 0) {
                return f;
            }
        }
        return null;
    }

    /** 清理临时滚动预下载目录（单槽位滚存，零额外空间累积） */
    public void clearPrefetchDir() {
        File[] files = prefetchDir.listFiles();
        if (files != null) {
            for (File f : files) {
                if (f.isFile()) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
        }
    }

    /** 当关闭永久自动缓存时，将下一首临时预下载至单槽位本地文件，确保曲终 0ms 零网络依赖无缝接力 */
    public File downloadToRollingPrefetch(
            String trackId,
            String rawUrl,
            Map<String, String> rawHeaders,
            String ext
    ) throws IOException {
        File existing = findPrefetchedFile(trackId);
        if (existing != null) return existing;
        clearPrefetchDir();
        String key = MusicPlayerLogic.sanitizeCacheKey(trackId);
        String safeExt = MusicPlayerLogic.sanitizeExt(ext);
        File target = new File(prefetchDir, key + "." + safeExt);
        File part = new File(prefetchDir, key + "." + safeExt + ".part");
        downloadStreamAtomically(rawUrl, rawHeaders, target, part);
        return target;
    }

    public CachedItem downloadToCache(String trackId, String rawUrl, Map<String, String> rawHeaders, String ext) throws IOException {
        String key = MusicPlayerLogic.sanitizeCacheKey(trackId);
        String safeExt = MusicPlayerLogic.sanitizeExt(ext);
        File target = new File(cacheDir, key + "." + safeExt);
        File part = new File(cacheDir, key + "." + safeExt + ".part");

        // 先清除同曲目旧格式缓存
        remove(trackId);

        long total = downloadStreamAtomically(rawUrl, rawHeaders, target, part);
        enforceLruLimit(DEFAULT_MAX_CACHE_BYTES, key);
        return new CachedItem(key, target.getAbsolutePath(), total);
    }

    private long downloadStreamAtomically(
            String rawUrl,
            Map<String, String> rawHeaders,
            File target,
            File part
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
                if (target.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    target.delete();
                }
                if (!part.renameTo(target)) {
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

    public boolean remove(String trackId) {
        String key = MusicPlayerLogic.sanitizeCacheKey(trackId);
        File[] files = cacheDir.listFiles();
        boolean removed = false;
        String prefix = key + ".";
        if (files != null) {
            for (File f : files) {
                if (f.isFile() && f.getName().startsWith(prefix)) {
                    if (f.delete()) removed = true;
                }
            }
        }
        File lrcFile = new File(lyricsDir, key + ".lrc.json");
        if (lrcFile.isFile()) {
            //noinspection ResultOfMethodCallIgnored
            lrcFile.delete();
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
        File part = new File(lyricsDir, key + ".lrc.json.part");
        try {
            try (FileOutputStream fos = new FileOutputStream(part)) {
                fos.write(bytes);
                fos.flush();
            }
            if (target.exists()) {
                //noinspection ResultOfMethodCallIgnored
                target.delete();
            }
            return part.renameTo(target);
        } catch (IOException e) {
            if (part.exists()) {
                //noinspection ResultOfMethodCallIgnored
                part.delete();
            }
            return false;
        }
    }

    /** 读取本地离线缓存歌词（不存在时返回 null） */
    public String readCachedLyric(String trackId) {
        String key = MusicPlayerLogic.sanitizeCacheKey(trackId);
        File target = new File(lyricsDir, key + ".lrc.json");
        if (!target.isFile() || target.length() <= 0 || target.length() > MAX_LYRIC_BYTES) return null;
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
        for (File f : files) {
            if (!f.isFile() || f.getName().endsWith(".part") || f.length() <= 0) continue;
            String name = f.getName();
            int dot = name.lastIndexOf('.');
            String key = dot > 0 ? name.substring(0, dot) : name;
            list.add(new CachedItem(key, f.getAbsolutePath(), f.length()));
        }
        return list;
    }

    /** 超过容量上限时按最久未播放顺序自动清理旧缓存音频与配套歌词 */
    public synchronized int enforceLruLimit(long maxBytes, String protectedTrackKey) {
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
        List<String> toEvict = MusicPlayerLogic.selectLruEvictionKeys(metas, maxBytes, protectedTrackKey);
        int evicted = 0;
        for (String key : toEvict) {
            if (remove(key)) evicted++;
        }
        return evicted;
    }

    public void clearAll() {
        File[] files = cacheDir.listFiles();
        if (files != null) {
            for (File f : files) {
                if (f.isFile()) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
        }
        File[] lrcFiles = lyricsDir.listFiles();
        if (lrcFiles != null) {
            for (File f : lrcFiles) {
                if (f.isFile()) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
        }
        clearPrefetchDir();
    }
}
