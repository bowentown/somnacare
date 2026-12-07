package com.somnacare.musicplayer;

import java.net.URI;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * 纯逻辑与安全校验工具（不依赖 Android 运行时，供 JVM JUnit 直接覆盖）。
 */
public final class MusicPlayerLogic {
    private static final Set<String> ALLOWED_EXTS = Collections.unmodifiableSet(
            new HashSet<>(Arrays.asList("mp3", "m4a", "flac", "ogg", "aac", "wav"))
    );
    private static final Set<String> BLOCKED_HOSTS = Collections.unmodifiableSet(
            new HashSet<>(Arrays.asList("localhost", "127.0.0.1", "0.0.0.0", "::1", "[::1]", "169.254.169.254"))
    );
    private static final Set<String> SENSITIVE_HEADERS = Collections.unmodifiableSet(
            new HashSet<>(Arrays.asList(
                    "authorization",
                    "proxy-authorization",
                    "cookie",
                    "set-cookie",
                    "x-api-key",
                    "x-auth-token"
            ))
    );

    public static final long SLEEP_FADE_WINDOW_MS = 8_000L;

    private MusicPlayerLogic() {}

    /**
     * 校验并规范化远程 URL：
     * - 仅允许 http/https，且为遵守应用 usesCleartextTraffic="false" 安全基线自动升级 http -> https；
     * - 拒绝本机回环与元数据地址（防 SSRF）。
     */
    public static String normalizeHttpsUrl(String raw) {
        if (raw == null) return null;
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) return null;
        if (trimmed.regionMatches(true, 0, "http://", 0, 7)) {
            trimmed = "https://" + trimmed.substring(7);
        }
        if (!trimmed.regionMatches(true, 0, "https://", 0, 8)) {
            return null;
        }
        try {
            // 兼容真实音频 CDN 偶发返回含未编码空格或竖线的 URL，避免 URI.create 直接拒收
            String sanitized = trimmed
                    .replace(" ", "%20")
                    .replace("|", "%7C");
            URI uri = URI.create(sanitized);
            String host = uri.getHost();
            if (host == null || host.trim().isEmpty()) return null;
            String lower = host.toLowerCase(Locale.ROOT);
            while (lower.endsWith(".")) {
                lower = lower.substring(0, lower.length() - 1);
            }
            if (lower.isEmpty()
                    || BLOCKED_HOSTS.contains(lower)
                    || lower.startsWith("127.")
                    || lower.startsWith("169.254.")
                    || lower.equals("[0:0:0:0:0:0:0:1]")
                    || lower.equals("0:0:0:0:0:0:0:1")
                    || lower.startsWith("[::ffff:127.")
                    || lower.startsWith("::ffff:127.")) {
                return null;
            }
            return uri.toASCIIString();
        } catch (Exception e) {
            return null;
        }
    }

    /** 清理请求头：剔除换行符（防 CRLF 注入）并限制数量 */
    public static Map<String, String> sanitizeHeaders(Map<String, String> raw) {
        if (raw == null || raw.isEmpty()) return Collections.emptyMap();
        Map<String, String> out = new HashMap<>();
        int count = 0;
        for (Map.Entry<String, String> entry : raw.entrySet()) {
            if (count >= 16) break;
            String k = entry.getKey();
            String v = entry.getValue();
            if (k == null || v == null) continue;
            String ck = k.replaceAll("[\\r\\n:]", "").trim();
            String cv = v.replaceAll("[\\r\\n]", "").trim();
            if (ck.isEmpty() || cv.isEmpty()) continue;
            out.put(ck, cv);
            count++;
        }
        return out;
    }

    /** 判断两个 URL 是否同源（协议 + 主机名 + 有效端口一致） */
    public static boolean isSameOrigin(String urlA, String urlB) {
        if (urlA == null || urlB == null) return false;
        try {
            URI a = URI.create(urlA.trim());
            URI b = URI.create(urlB.trim());
            String sa = a.getScheme() != null ? a.getScheme().toLowerCase(Locale.ROOT) : "";
            String sb = b.getScheme() != null ? b.getScheme().toLowerCase(Locale.ROOT) : "";
            String ha = a.getHost() != null ? a.getHost().toLowerCase(Locale.ROOT) : "";
            String hb = b.getHost() != null ? b.getHost().toLowerCase(Locale.ROOT) : "";
            if (sa.isEmpty() || ha.isEmpty() || !sa.equals(sb) || !ha.equals(hb)) return false;
            return effectivePort(a) == effectivePort(b);
        } catch (Exception e) {
            return false;
        }
    }

    private static int effectivePort(URI uri) {
        int port = uri.getPort();
        if (port > 0) return port;
        String scheme = uri.getScheme();
        if ("https".equalsIgnoreCase(scheme)) return 443;
        if ("http".equalsIgnoreCase(scheme)) return 80;
        return -1;
    }

    /** 跨源重定向时剥离认证与 Cookie 敏感头，防止向第三方 CDN 泄露原源凭据 */
    public static Map<String, String> stripSensitiveHeaders(Map<String, String> headers) {
        if (headers == null || headers.isEmpty()) return Collections.emptyMap();
        Map<String, String> out = new HashMap<>();
        for (Map.Entry<String, String> entry : headers.entrySet()) {
            String k = entry.getKey();
            if (k == null) continue;
            if (SENSITIVE_HEADERS.contains(k.trim().toLowerCase(Locale.ROOT))) continue;
            out.put(k, entry.getValue());
        }
        return out;
    }

    /** 清洗缓存文件名主键，严格限定 [a-zA-Z0-9_-]，彻底杜绝路径穿越 */
    public static String sanitizeCacheKey(String trackId) {
        if (trackId == null) return "track_unknown";
        String cleaned = trackId.replaceAll("[^a-zA-Z0-9_-]", "_");
        if (cleaned.isEmpty()) return "track_unknown";
        return cleaned.length() > 80 ? cleaned.substring(0, 80) : cleaned;
    }

    /** 校验音频扩展名白名单 */
    public static String sanitizeExt(String ext) {
        if (ext == null) return "mp3";
        String lower = ext.trim().toLowerCase(Locale.ROOT).replace(".", "");
        return ALLOWED_EXTS.contains(lower) ? lower : "mp3";
    }

    /** 计算助眠定时最后 8 秒平滑淡出音量因子（0.0 ~ 1.0） */
    public static float computeFadeFactor(long remainingMs) {
        if (remainingMs <= 0L) return 0f;
        if (remainingMs >= SLEEP_FADE_WINDOW_MS) return 1f;
        float ratio = (float) remainingMs / (float) SLEEP_FADE_WINDOW_MS;
        return Math.max(0f, Math.min(1f, ratio * ratio));
    }

    /** 结构化歌词行（供原生桌面歌词 250ms 实时二分同步） */
    public static final class LyricEntry {
        public final long timeMs;
        public final String text;
        public final String translation;

        public LyricEntry(long timeMs, String text, String translation) {
            this.timeMs = timeMs;
            this.text = text != null ? text : "";
            this.translation = translation != null ? translation : "";
        }
    }

    /** 桌面歌词双行渲染快照 */
    public static final class DesktopLyricDisplay {
        public final String primary;
        public final String secondary;

        public DesktopLyricDisplay(String primary, String secondary) {
            this.primary = primary != null ? primary : "";
            this.secondary = secondary != null ? secondary : "";
        }
    }

    /** 二分查找当前播放位置 + 偏移量对应的歌词行下标；无时间轴返回 -1 */
    public static int findLyricIndexAtMs(List<LyricEntry> lines, long positionMs, long offsetMs) {
        if (lines == null || lines.isEmpty()) return -1;
        if (lines.get(0).timeMs < 0L) return -1;
        long effectiveMs = positionMs + offsetMs;
        if (effectiveMs < lines.get(0).timeMs) return 0;

        int lo = 0;
        int hi = lines.size() - 1;
        int ans = 0;
        while (lo <= hi) {
            int mid = (lo + hi) >>> 1;
            if (lines.get(mid).timeMs <= effectiveMs) {
                ans = mid;
                lo = mid + 1;
            } else {
                hi = mid - 1;
            }
        }
        return ans;
    }

    /**
     * 拼装桌面歌词主/副行文本：
     * - 无歌词时回落展示「歌名 · 艺人」；
     * - 双行模式下优先展示当前行双语译文（若开启且存在），否则平滑预告下一句歌词。
     */
    public static DesktopLyricDisplay buildDesktopLyricDisplay(
            List<LyricEntry> lines,
            long positionMs,
            long offsetMs,
            boolean twoLines,
            boolean showTranslation,
            String fallbackTitle,
            String fallbackArtist
    ) {
        int idx = findLyricIndexAtMs(lines, positionMs, offsetMs);
        if (idx < 0 || idx >= lines.size()) {
            String title = fallbackTitle != null ? fallbackTitle.trim() : "";
            String artist = fallbackArtist != null ? fallbackArtist.trim() : "";
            if (!twoLines) {
                return new DesktopLyricDisplay(artist.isEmpty() ? title : (title + " - " + artist), "");
            }
            return new DesktopLyricDisplay(title, artist);
        }
        LyricEntry cur = lines.get(idx);
        if (!twoLines) {
            return new DesktopLyricDisplay(cur.text, "");
        }
        String secondary = "";
        if (showTranslation && !cur.translation.isEmpty()) {
            secondary = cur.translation;
        } else if (idx + 1 < lines.size()) {
            secondary = lines.get(idx + 1).text;
        }
        return new DesktopLyricDisplay(cur.text, secondary);
    }

    public static int clampDesktopLyricFontSp(int sp) {
        return Math.max(14, Math.min(22, sp));
    }

    public static float clampDesktopLyricYRatio(float ratio) {
        if (Float.isNaN(ratio) || Float.isInfinite(ratio)) return 0.14f;
        return Math.max(0.05f, Math.min(0.84f, ratio));
    }

    public static String normalizeDesktopLyricStyle(String style) {
        return "capsule".equalsIgnoreCase(style) ? "capsule" : "stroke";
    }

    /** 脱敏收藏曲目摘要（仅含展示与离线缓存索引字段，不含任何鉴权凭据） */
    public static final class FavoriteRef {
        public final String id;
        public final String title;
        public final String artist;
        public final String coverUrl;

        public FavoriteRef(String id, String title, String artist, String coverUrl) {
            this.id = id != null ? id : "";
            this.title = title != null ? title : "";
            this.artist = artist != null ? artist : "";
            this.coverUrl = coverUrl != null ? coverUrl : "";
        }
    }

    /** 收藏清单循环下一首索引；空列表返回 -1 */
    public static int findNextFavoriteIndex(List<FavoriteRef> favorites, String currentTrackId) {
        if (favorites == null || favorites.isEmpty()) return -1;
        if (currentTrackId == null || currentTrackId.isEmpty()) return 0;
        for (int i = 0; i < favorites.size(); i++) {
            FavoriteRef ref = favorites.get(i);
            if (ref != null && currentTrackId.equals(ref.id)) {
                return (i + 1) % favorites.size();
            }
        }
        return 0;
    }

    /** 桌宠播放轻气泡格式化（简洁展示 ♪ 歌名，超长截断避免气泡撑宽） */
    public static String formatPetMusicBubble(String title) {
        String clean = title != null ? title.trim() : "";
        if (clean.isEmpty()) return "♪ 正在播放收藏歌曲";
        if (clean.length() > 18) {
            clean = clean.substring(0, 17) + "…";
        }
        return "♪ " + clean;
    }

    /** 按目标音质构造逐级降级顺序（高音质不可用时平滑退回 320k / 128k） */
    public static List<String> buildQualityFallbackOrder(String preferred, List<String> supported) {
        String pref = preferred != null ? preferred.trim().toLowerCase(Locale.ROOT) : "320k";
        List<String> base;
        if ("flac".equals(pref)) {
            base = Arrays.asList("flac", "320k", "128k");
        } else if ("128k".equals(pref)) {
            base = Arrays.asList("128k", "320k");
        } else {
            base = Arrays.asList("320k", "128k", "flac");
        }
        if (supported == null || supported.isEmpty()) {
            return base;
        }
        Set<String> allowed = new HashSet<>();
        for (String s : supported) {
            if (s != null) allowed.add(s.trim().toLowerCase(Locale.ROOT));
        }
        java.util.ArrayList<String> filtered = new java.util.ArrayList<>();
        for (String q : base) {
            if (allowed.contains(q)) filtered.add(q);
        }
        return filtered.isEmpty() ? base : filtered;
    }

    /** 原生有序队列下一首索引计算（支持列表循环 / 单曲循环 / 随机播放） */
    public static int pickNextQueueIndex(int size, int currentIdx, String loopMode, boolean autoAdvance, int randomNonNeg) {
        if (size <= 0) return -1;
        if (size == 1) return 0;
        int cur = (currentIdx >= 0 && currentIdx < size) ? currentIdx : -1;
        if (autoAdvance && "single".equalsIgnoreCase(loopMode)) {
            return cur >= 0 ? cur : 0;
        }
        if ("shuffle".equalsIgnoreCase(loopMode)) {
            int safe = Math.abs(randomNonNeg == Integer.MIN_VALUE ? 0 : randomNonNeg);
            if (cur < 0) return safe % size;
            int step = 1 + (safe % (size - 1));
            return (cur + step) % size;
        }
        return cur < 0 ? 0 : ((cur + 1) % size);
    }

    /** 原生有序队列上一首索引计算 */
    public static int pickPrevQueueIndex(int size, int currentIdx) {
        if (size <= 0) return -1;
        if (size == 1) return 0;
        int cur = (currentIdx >= 0 && currentIdx < size) ? currentIdx : 0;
        return (cur - 1 + size) % size;
    }

    /** 判定译文行是否为 QQ/网易云常见的纯占位标记（如 //、///、-），避免冒充真实中文译文 */
    public static boolean isPlaceholderTranslation(String text) {
        if (text == null) return true;
        String trimmed = text.trim();
        if (trimmed.isEmpty()) return true;
        return trimmed.matches("^[/\\\\\\-—_·•.\\s]+$");
    }

    /** 真洗牌单步推进结果（含是否进入新一轮洗牌与新牌堆） */
    public static final class ShuffleStepResult {
        public final String nextId;
        public final List<String> deck;
        public final boolean reshuffled;

        public ShuffleStepResult(String nextId, List<String> deck, boolean reshuffled) {
            this.nextId = nextId != null ? nextId : "";
            this.deck = deck != null ? deck : Collections.<String>emptyList();
            this.reshuffled = reshuffled;
        }
    }

    /**
     * 构造 Fisher-Yates 真洗牌牌堆：
     * - 若指定 anchorTrackId 且位于队列内，将其固定于牌堆下标 0，其余曲目均匀洗入 1..n-1；
     * - 若指定 avoidFirstId（常用于跨轮重洗防首尾撞歌）且 n > 1，确保下标 0 不等于 avoidFirstId。
     */
    public static List<String> buildShuffleOrder(
            List<String> queueIds,
            String anchorTrackId,
            String avoidFirstId,
            java.util.Random rng
    ) {
        if (queueIds == null || queueIds.isEmpty()) return Collections.emptyList();
        java.util.LinkedHashSet<String> unique = new java.util.LinkedHashSet<>();
        for (String id : queueIds) {
            if (id != null && !id.trim().isEmpty()) unique.add(id.trim());
        }
        if (unique.isEmpty()) return Collections.emptyList();
        java.util.Random r = rng != null ? rng : new java.util.Random();
        String anchor = (anchorTrackId != null && unique.contains(anchorTrackId.trim()))
                ? anchorTrackId.trim() : null;
        java.util.ArrayList<String> rest = new java.util.ArrayList<>(unique.size());
        for (String id : unique) {
            if (anchor != null && anchor.equals(id)) continue;
            rest.add(id);
        }
        for (int i = rest.size() - 1; i > 0; i--) {
            int j = r.nextInt(i + 1);
            String tmp = rest.get(i);
            rest.set(i, rest.get(j));
            rest.set(j, tmp);
        }
        java.util.ArrayList<String> deck = new java.util.ArrayList<>(unique.size());
        if (anchor != null) {
            deck.add(anchor);
            deck.addAll(rest);
        } else {
            deck.addAll(rest);
            if (deck.size() > 1 && avoidFirstId != null && avoidFirstId.equals(deck.get(0))) {
                int swapIdx = 1 + r.nextInt(deck.size() - 1);
                String tmp = deck.get(0);
                deck.set(0, deck.get(swapIdx));
                deck.set(swapIdx, tmp);
            }
        }
        return deck;
    }

    /**
     * 对齐现有牌堆与最新队列：
     * - 保留仍在队列中的原牌堆顺序（不丢失已听历史与未播顺序）；
     * - 新增曲目随机插入当前曲目之后，保证本轮也能听到新加曲目且不打乱上一首历史；
     * - 若与旧牌堆毫无交集则直接重新洗牌。
     */
    public static List<String> reconcileShuffleOrder(
            List<String> existingOrder,
            List<String> queueIds,
            String anchorTrackId,
            java.util.Random rng
    ) {
        if (queueIds == null || queueIds.isEmpty()) return Collections.emptyList();
        java.util.LinkedHashSet<String> validSet = new java.util.LinkedHashSet<>();
        for (String id : queueIds) {
            if (id != null && !id.trim().isEmpty()) validSet.add(id.trim());
        }
        if (validSet.isEmpty()) return Collections.emptyList();
        if (existingOrder == null || existingOrder.isEmpty()) {
            return buildShuffleOrder(queueIds, anchorTrackId, null, rng);
        }

        java.util.ArrayList<String> kept = new java.util.ArrayList<>(validSet.size());
        java.util.HashSet<String> seen = new java.util.HashSet<>();
        for (String id : existingOrder) {
            if (id != null && validSet.contains(id) && seen.add(id)) {
                kept.add(id);
            }
        }
        if (kept.isEmpty()) {
            return buildShuffleOrder(queueIds, anchorTrackId, null, rng);
        }
        if (kept.size() == validSet.size()) {
            return kept;
        }

        java.util.Random r = rng != null ? rng : new java.util.Random();
        java.util.ArrayList<String> added = new java.util.ArrayList<>();
        for (String id : validSet) {
            if (!seen.contains(id)) added.add(id);
        }
        int curIdx = (anchorTrackId != null && !anchorTrackId.isEmpty()) ? kept.indexOf(anchorTrackId) : -1;
        int minInsert = curIdx >= 0 ? (curIdx + 1) : 0;
        for (String id : added) {
            int span = Math.max(1, kept.size() - minInsert + 1);
            int pos = Math.min(kept.size(), minInsert + r.nextInt(span));
            kept.add(pos, id);
        }
        return kept;
    }

    /** 在洗牌牌堆中将指定曲目移动到当前曲目紧后（用于「下一首播放」与手动点选） */
    public static List<String> moveTrackAfterCurrentInShuffle(
            List<String> deck,
            String currentId,
            String targetId
    ) {
        if (deck == null || deck.isEmpty() || targetId == null || targetId.isEmpty()) {
            return deck != null ? new java.util.ArrayList<>(deck) : Collections.<String>emptyList();
        }
        java.util.ArrayList<String> out = new java.util.ArrayList<>(deck);
        if (targetId.equals(currentId)) return out;
        int existingIdx = out.indexOf(targetId);
        if (existingIdx >= 0) {
            out.remove(existingIdx);
        }
        int curIdx = (currentId != null && !currentId.isEmpty()) ? out.indexOf(currentId) : -1;
        int insertAt = curIdx >= 0 ? Math.min(out.size(), curIdx + 1) : 0;
        out.add(insertAt, targetId);
        return out;
    }

    /** 真洗牌推进下一首：轮内严格按牌堆顺推（绝不重复），到达轮末时重洗新一轮并防首尾撞歌 */
    public static ShuffleStepResult stepShuffleNext(
            List<String> deck,
            String currentId,
            java.util.Random rng
    ) {
        if (deck == null || deck.isEmpty()) {
            return new ShuffleStepResult("", Collections.<String>emptyList(), false);
        }
        if (deck.size() == 1) {
            return new ShuffleStepResult(deck.get(0), new java.util.ArrayList<>(deck), false);
        }
        int curIdx = (currentId != null && !currentId.isEmpty()) ? deck.indexOf(currentId) : -1;
        if (curIdx >= 0 && curIdx + 1 < deck.size()) {
            return new ShuffleStepResult(deck.get(curIdx + 1), new java.util.ArrayList<>(deck), false);
        }
        List<String> fresh = buildShuffleOrder(deck, null, currentId, rng);
        String nextId = fresh.isEmpty() ? "" : fresh.get(0);
        return new ShuffleStepResult(nextId, fresh, true);
    }

    /** 真洗牌回退上一首：严格沿当前牌堆逆序回退真实听歌历史 */
    public static String stepShufflePrev(List<String> deck, String currentId) {
        if (deck == null || deck.isEmpty()) return "";
        if (deck.size() == 1) return deck.get(0);
        int curIdx = (currentId != null && !currentId.isEmpty()) ? deck.indexOf(currentId) : -1;
        if (curIdx > 0) {
            return deck.get(curIdx - 1);
        }
        return deck.get(deck.size() - 1);
    }

    /** 离线缓存 LRU 条目元信息（供 500MB 自动淘汰纯逻辑计算） */
    public static final class CacheEntryMeta {
        public final String key;
        public final long sizeBytes;
        public final long lastModifiedMs;

        public CacheEntryMeta(String key, long sizeBytes, long lastModifiedMs) {
            this.key = key != null ? key : "";
            this.sizeBytes = Math.max(0L, sizeBytes);
            this.lastModifiedMs = lastModifiedMs;
        }
    }

    /**
     * 计算超出容量上限时需要按 LRU 淘汰的缓存键列表（按最近访问时间从旧到新排序，保护当前/刚写入曲目）。
     */
    public static List<String> selectLruEvictionKeys(List<CacheEntryMeta> entries, long maxBytes, String protectedKey) {
        if (protectedKey == null || protectedKey.isEmpty()) {
            return selectLruEvictionKeys(entries, maxBytes, Collections.<String>emptySet());
        }
        return selectLruEvictionKeys(entries, maxBytes, Collections.singleton(protectedKey));
    }

    /**
     * 多受保护键版本：同时保护刚写入曲目与当前正在播放曲目，避免 LRU 淘汰正在读取的本地文件。
     */
    public static List<String> selectLruEvictionKeys(
            List<CacheEntryMeta> entries,
            long maxBytes,
            Set<String> protectedKeys
    ) {
        if (entries == null || entries.isEmpty() || maxBytes <= 0L) {
            return Collections.emptyList();
        }
        long total = 0L;
        for (CacheEntryMeta e : entries) {
            if (e != null) total += e.sizeBytes;
        }
        if (total <= maxBytes) {
            return Collections.emptyList();
        }
        java.util.ArrayList<CacheEntryMeta> sorted = new java.util.ArrayList<>();
        for (CacheEntryMeta e : entries) {
            if (e != null && !e.key.isEmpty()) sorted.add(e);
        }
        Collections.sort(sorted, (a, b) -> Long.compare(a.lastModifiedMs, b.lastModifiedMs));
        java.util.ArrayList<String> evict = new java.util.ArrayList<>();
        for (CacheEntryMeta e : sorted) {
            if (total <= maxBytes) break;
            if (protectedKeys != null && protectedKeys.contains(e.key)) continue;
            evict.add(e.key);
            total -= e.sizeBytes;
        }
        return evict;
    }

    /**
     * 引号感知的酷我单引号类 JSON 规整器：
     * 仅将处于 JSON 结构层的单引号字符串转换为标准双引号字符串，并正确转义其中内嵌的双引号，
     * 避免盲目 replace('\'', '"') 在歌名含英文双引号或缩写撇号时破坏 JSON 结构。
     */
    public static String normalizeKuwoJson(String raw) {
        if (raw == null || raw.isEmpty()) return "{}";
        StringBuilder sb = new StringBuilder(raw.length() + 16);
        boolean inSingle = false;
        boolean inDouble = false;
        int len = raw.length();
        for (int i = 0; i < len; i++) {
            char c = raw.charAt(i);
            if (inSingle) {
                if (c == '\\' && i + 1 < len) {
                    char next = raw.charAt(++i);
                    if (next == '\'') {
                        sb.append('\'');
                    } else if (next == '"') {
                        sb.append("\\\"");
                    } else {
                        sb.append('\\').append(next);
                    }
                } else if (c == '"') {
                    sb.append("\\\"");
                } else if (c == '\'') {
                    inSingle = false;
                    sb.append('"');
                } else {
                    sb.append(c);
                }
            } else if (inDouble) {
                if (c == '\\' && i + 1 < len) {
                    sb.append('\\').append(raw.charAt(++i));
                } else if (c == '"') {
                    inDouble = false;
                    sb.append('"');
                } else {
                    sb.append(c);
                }
            } else {
                if (c == '\'') {
                    inSingle = true;
                    sb.append('"');
                } else if (c == '"') {
                    inDouble = true;
                    sb.append('"');
                } else {
                    sb.append(c);
                }
            }
        }
        return sb.toString();
    }

    /** 解码曲目元数据中常见的 HTML 实体（如酷我/QQ 返回的 &apos; / &amp; / &quot; / 数字实体） */
    public static String decodeHtmlEntities(String raw) {
        if (raw == null || raw.isEmpty() || raw.indexOf('&') < 0) {
            return raw != null ? raw : "";
        }
        String s = raw
                .replace("&quot;", "\"")
                .replace("&apos;", "'")
                .replace("&#39;", "'")
                .replace("&#x27;", "'")
                .replace("&#X27;", "'")
                .replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&nbsp;", " ");
        java.util.regex.Matcher dec = java.util.regex.Pattern.compile("&#(\\d+);").matcher(s);
        StringBuffer sb1 = new StringBuffer();
        while (dec.find()) {
            try {
                int cp = Integer.parseInt(dec.group(1));
                if (cp > 0 && cp <= 0x10FFFF) {
                    dec.appendReplacement(sb1, java.util.regex.Matcher.quoteReplacement(new String(Character.toChars(cp))));
                }
            } catch (Exception ignored) {
                /* 保持原样 */
            }
        }
        dec.appendTail(sb1);
        java.util.regex.Matcher hex = java.util.regex.Pattern.compile("&#[xX]([0-9a-fA-F]+);").matcher(sb1.toString());
        StringBuffer sb2 = new StringBuffer();
        while (hex.find()) {
            try {
                int cp = Integer.parseInt(hex.group(1), 16);
                if (cp > 0 && cp <= 0x10FFFF) {
                    hex.appendReplacement(sb2, java.util.regex.Matcher.quoteReplacement(new String(Character.toChars(cp))));
                }
            } catch (Exception ignored) {
                /* 保持原样 */
            }
        }
        hex.appendTail(sb2);
        return sb2.toString().replace("&amp;", "&");
    }

    /** 归一化曲目名/歌手名（去括号版本后缀、标点与空白），供原生后台跨平台换源严格匹配 */
    public static String normalizeTrackText(String raw) {
        if (raw == null) return "";
        String s = raw.trim().toLowerCase(Locale.ROOT);
        s = s.replaceAll("[（(][^）)]*[）)]", " ");
        s = s.replaceAll("[\\[【][^\\]】]*[\\]】]", " ");
        s = s.replaceAll("[\\p{Punct}\\s·•—–-]+", "");
        return s;
    }

    private static List<String> splitArtistTokens(String raw) {
        java.util.ArrayList<String> out = new java.util.ArrayList<>();
        if (raw == null || raw.trim().isEmpty()) return out;
        String[] parts = raw.split("[/,&、，]|(?i)feat\\.?|(?i)ft\\.?");
        for (String p : parts) {
            String n = normalizeTrackText(p);
            if (!n.isEmpty()) out.add(n);
        }
        return out;
    }

    /** 跨平台换源候选曲目摘要 */
    public static final class CrossPlatformCandidate {
        public final String title;
        public final String artist;

        public CrossPlatformCandidate(String title, String artist) {
            this.title = title != null ? title : "";
            this.artist = artist != null ? artist : "";
        }
    }

    /** 严格挑选跨平台换源最佳候选下标（已知歌手时必须同时命中歌手，拒收同名翻唱）；无合格项返回 -1 */
    public static int pickBestCrossPlatformIndex(
            String targetTitle,
            String targetArtist,
            List<CrossPlatformCandidate> candidates
    ) {
        String normTargetTitle = normalizeTrackText(targetTitle);
        if (normTargetTitle.isEmpty() || candidates == null || candidates.isEmpty()) return -1;
        List<String> targetArtists = splitArtistTokens(targetArtist);
        boolean hasKnownArtist = false;
        for (String ta : targetArtists) {
            if (!"未知艺人".equals(ta) && !"unknown".equals(ta)) {
                hasKnownArtist = true;
                break;
            }
        }

        int bestIdx = -1;
        int bestScore = 0;
        for (int i = 0; i < candidates.size(); i++) {
            CrossPlatformCandidate cand = candidates.get(i);
            if (cand == null) continue;
            String normCandTitle = normalizeTrackText(cand.title);
            if (normCandTitle.isEmpty()) continue;

            boolean exactTitle = normCandTitle.equals(normTargetTitle);
            boolean partialTitle = !exactTitle
                    && normTargetTitle.length() >= 2
                    && normCandTitle.length() >= 2
                    && (normCandTitle.contains(normTargetTitle) || normTargetTitle.contains(normCandTitle));
            int score = 0;
            if (exactTitle) score += 60;
            else if (partialTitle) score += 30;
            else continue;

            List<String> candArtists = splitArtistTokens(cand.artist);
            boolean artistMatched = false;
            for (String ca : candArtists) {
                for (String ta : targetArtists) {
                    if (ca.equals(ta) || (ca.length() >= 2 && ta.length() >= 2 && (ca.contains(ta) || ta.contains(ca)))) {
                        artistMatched = true;
                        break;
                    }
                }
                if (artistMatched) break;
            }
            if (artistMatched) score += 40;

            boolean qualified = hasKnownArtist ? (artistMatched && score >= 70) : (exactTitle && score >= 60);
            if (qualified && score > bestScore) {
                bestScore = score;
                bestIdx = i;
            }
        }
        return bestIdx;
    }
}
