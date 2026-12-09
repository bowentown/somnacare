package com.somnacare.musicplayer;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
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
            if (isBlockedHost(lower)) {
                return null;
            }
            return uri.toASCIIString();
        } catch (Exception e) {
            return null;
        }
    }

    /** 阻断回环、链路本地及 IPv4-mapped IPv6（含十六进制 [::ffff:7f00:1] 形式），纯语法解析零 DNS 触发 */
    public static boolean isBlockedHost(String rawHost) {
        if (rawHost == null) return true;
        String lower = rawHost.trim().toLowerCase(Locale.ROOT);
        while (lower.endsWith(".")) {
            lower = lower.substring(0, lower.length() - 1);
        }
        if (lower.isEmpty()) return true;
        String bare = (lower.startsWith("[") && lower.endsWith("]") && lower.length() >= 2)
                ? lower.substring(1, lower.length() - 1)
                : lower;
        if (bare.isEmpty()
                || BLOCKED_HOSTS.contains(lower)
                || BLOCKED_HOSTS.contains(bare)
                || bare.endsWith(".localhost")
                || bare.startsWith("127.")
                || bare.startsWith("0.")
                || bare.startsWith("169.254.")
                || bare.equals("::")
                || bare.equals("::1")
                || bare.startsWith("fe80:")) {
            return true;
        }
        // IPv6 全零 / 回环完整写法（含前导零）
        if (bare.indexOf(':') >= 0 && bare.matches("^(0{1,4}:){7}0{0,3}[01]$")) {
            return true;
        }
        // IPv4-mapped IPv6：::ffff:127.0.0.1 / ::ffff:7f00:1 / 0:0:0:0:0:ffff:7f00:0001
        int mappedIdx = bare.indexOf("ffff:");
        if (mappedIdx >= 0) {
            String prefix = bare.substring(0, mappedIdx);
            boolean validMappedPrefix = "::".equals(prefix)
                    || prefix.matches("^(0{1,4}:){5}$");
            if (validMappedPrefix) {
                String tail = bare.substring(mappedIdx + 5);
                if (tail.indexOf('.') >= 0) {
                    return tail.startsWith("127.") || tail.startsWith("0.") || tail.startsWith("169.254.");
                }
                String[] parts = tail.split(":", -1);
                if (parts.length != 2 || parts[0].isEmpty() || parts[1].isEmpty()
                        || parts[0].length() > 4 || parts[1].length() > 4) {
                    return true;
                }
                try {
                    int hi = Integer.parseInt(parts[0], 16);
                    int lo = Integer.parseInt(parts[1], 16);
                    if (hi < 0 || hi > 0xFFFF || lo < 0 || lo > 0xFFFF) return true;
                    int b0 = (hi >> 8) & 0xFF;
                    int b1 = hi & 0xFF;
                    return b0 == 127 || b0 == 0 || (b0 == 169 && b1 == 254);
                } catch (NumberFormatException ignored) {
                    return true;
                }
            }
        }
        return false;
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

    /** 旧版 80 字符清洗键（仅用于只读迁移兼容老缓存，且受 track_index 原始 ID 二次校验） */
    public static String legacySanitizeCacheKey(String trackId) {
        if (trackId == null) return "track_unknown";
        String cleaned = trackId.replaceAll("[^a-zA-Z0-9_-]", "_");
        if (cleaned.isEmpty()) return "track_unknown";
        return cleaned.length() > 80 ? cleaned.substring(0, 80) : cleaned;
    }

    /**
     * 抗碰撞缓存文件名主键（M10）：
     * - 严格限定 [a-zA-Z0-9_-]，彻底杜绝路径穿越；
     * - 前缀截断至 48 位并追加完整原始 trackId 的 64-bit SHA-256 十六进制摘要，
     *   消除 private:a/b vs private:a_b、中文 ID 与超长 ID 前缀碰撞串歌问题。
     */
    public static String sanitizeCacheKey(String trackId) {
        if (trackId == null) return "track_unknown";
        String raw = trackId.trim();
        if (raw.isEmpty()) return "track_unknown";
        String cleaned = raw.replaceAll("[^a-zA-Z0-9_-]", "_");
        if (cleaned.isEmpty()) cleaned = "track";
        String prefix = cleaned.length() > 48 ? cleaned.substring(0, 48) : cleaned;
        String suffix = shortSha256Hex(raw);
        return prefix + "_" + suffix;
    }

    private static String shortSha256Hex(String raw) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(raw.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(16);
            for (int i = 0; i < 8 && i < digest.length; i++) {
                int v = digest[i] & 0xFF;
                if (v < 16) sb.append('0');
                sb.append(Integer.toHexString(v));
            }
            return sb.toString();
        } catch (Exception ignored) {
            // 极端环境下退化为 64-bit FNV-1a
            long h = 0xcbf29ce484222325L;
            byte[] bytes = raw.getBytes(StandardCharsets.UTF_8);
            for (byte b : bytes) {
                h ^= (b & 0xFFL);
                h *= 0x100000001b3L;
            }
            return String.format(Locale.ROOT, "%016x", h);
        }
    }

    /** 校验音频扩展名白名单 */
    public static String sanitizeExt(String ext) {
        if (ext == null) return "mp3";
        String lower = ext.trim().toLowerCase(Locale.ROOT).replace(".", "");
        return ALLOWED_EXTS.contains(lower) ? lower : "mp3";
    }

    /** 判断单调睡眠定时截止时刻是否已到期（M02：跨切歌/缓冲/无缝接力统一判定） */
    public static boolean isSleepTimerExpired(long deadlineElapsedMs, long nowElapsedMs) {
        return deadlineElapsedMs > 0L && nowElapsedMs >= deadlineElapsedMs;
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

    /** 真洗牌带跨轮真实播放历史回退结果（M19） */
    public static final class ShufflePrevResult {
        public final String prevId;
        public final List<String> remainingHistory;
        public final boolean fromHistory;

        public ShufflePrevResult(String prevId, List<String> remainingHistory, boolean fromHistory) {
            this.prevId = prevId != null ? prevId : "";
            this.remainingHistory = remainingHistory != null ? remainingHistory : Collections.<String>emptyList();
            this.fromHistory = fromHistory;
        }
    }

    /**
     * 跨轮随机「上一首」（M19）：
     * 优先从真实播放历史栈逆序弹出仍在当前队列内且非当前曲的曲目，保证跨轮重洗后上一首仍精准回到刚刚听完的一首；
     * 历史栈为空时才退化为牌堆内逆序 stepShufflePrev。
     */
    public static ShufflePrevResult stepShufflePrevWithHistory(
            List<String> historyStack,
            List<String> deck,
            Set<String> validQueueIds,
            String currentId
    ) {
        if (historyStack != null && !historyStack.isEmpty()) {
            java.util.ArrayList<String> copy = new java.util.ArrayList<>(historyStack);
            while (!copy.isEmpty()) {
                String cand = copy.remove(copy.size() - 1);
                if (cand == null || cand.isEmpty()) continue;
                if (currentId != null && currentId.equals(cand)) continue;
                if (validQueueIds != null && !validQueueIds.isEmpty() && !validQueueIds.contains(cand)) continue;
                return new ShufflePrevResult(cand, copy, true);
            }
        }
        String fallback = stepShufflePrev(deck, currentId);
        return new ShufflePrevResult(fallback, Collections.<String>emptyList(), false);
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

    private static final java.util.regex.Pattern VERSION_LIVE_RE =
            java.util.regex.Pattern.compile("(?i)(?:\\blive\\b|\\bconcert\\b|现场|演唱会|实况)");
    private static final java.util.regex.Pattern VERSION_REMIX_RE =
            java.util.regex.Pattern.compile("(?i)(?:\\bremix\\b|\\bdj\\b|电音版|混音)");
    private static final java.util.regex.Pattern VERSION_COVER_RE =
            java.util.regex.Pattern.compile("(?i)(?:\\bcover\\b|\\btribute\\b|翻唱|翻弹|致敬)");
    private static final java.util.regex.Pattern VERSION_INST_RE =
            java.util.regex.Pattern.compile("(?i)(?:\\binstrumental\\b|\\bkaraoke\\b|\\bktv\\b|伴奏|纯音乐|消音)");
    private static final java.util.regex.Pattern VERSION_ACOUSTIC_RE =
            java.util.regex.Pattern.compile("(?i)(?:\\bacoustic\\b|\\bunplugged\\b|不插电|木吉他版|钢琴版)");
    private static final java.util.regex.Pattern VERSION_SPEED_RE =
            java.util.regex.Pattern.compile("(?i)(?:\\bsped\\s*up\\b|\\bslowed\\b|\\bnightcore\\b|加速版|降调|升调)");
    private static final java.util.regex.Pattern ARTIST_TRIBUTE_RE =
            java.util.regex.Pattern.compile("(?i)(?:\\btribute\\b|\\bcover\\b|\\bkaraoke\\b|翻唱|致敬|伴奏)");
    private static final java.util.regex.Pattern PAREN_ALIAS_RE =
            java.util.regex.Pattern.compile("[（(]([^）)]+)[）)]");

    /** 提取标题中标识特殊录音版本的标签（M20：防止 Live / Remix / Cover / Tribute 静默冒充原版） */
    public static Set<String> extractRecordingVersionTags(String rawTitle) {
        if (rawTitle == null || rawTitle.trim().isEmpty()) return Collections.emptySet();
        Set<String> tags = new HashSet<>();
        if (VERSION_LIVE_RE.matcher(rawTitle).find()) tags.add("live");
        if (VERSION_REMIX_RE.matcher(rawTitle).find()) tags.add("remix");
        if (VERSION_COVER_RE.matcher(rawTitle).find()) tags.add("cover");
        if (VERSION_INST_RE.matcher(rawTitle).find()) tags.add("instrumental");
        if (VERSION_ACOUSTIC_RE.matcher(rawTitle).find()) tags.add("acoustic");
        if (VERSION_SPEED_RE.matcher(rawTitle).find()) tags.add("speed");
        return tags;
    }

    private static List<String> splitArtistTokens(String raw) {
        java.util.ArrayList<String> out = new java.util.ArrayList<>();
        if (raw == null || raw.trim().isEmpty()) return out;
        String[] parts = raw.split("[/,&、，]|(?i)\\bfeat\\.?|(?i)\\bft\\.?");
        for (String p : parts) {
            String n = normalizeTrackText(p);
            if (!n.isEmpty() && !out.contains(n)) out.add(n);
            java.util.regex.Matcher m = PAREN_ALIAS_RE.matcher(p);
            while (m.find()) {
                String aliasRaw = m.group(1);
                if (aliasRaw != null && !ARTIST_TRIBUTE_RE.matcher(aliasRaw).find()) {
                    String aliasNorm = normalizeTrackText(aliasRaw);
                    if (!aliasNorm.isEmpty() && !out.contains(aliasNorm)) out.add(aliasNorm);
                }
            }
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

    /** 严格挑选跨平台换源最佳候选下标（M20：拒绝未声明的 Live/Remix/Cover/Tribute 变体与致敬乐队，已知歌手要求严格匹配）；无合格项返回 -1 */
    public static int pickBestCrossPlatformIndex(
            String targetTitle,
            String targetArtist,
            List<CrossPlatformCandidate> candidates
    ) {
        String normTargetTitle = normalizeTrackText(targetTitle);
        if (normTargetTitle.isEmpty() || candidates == null || candidates.isEmpty()) return -1;
        Set<String> targetVersionTags = extractRecordingVersionTags(targetTitle);
        boolean targetArtistIsTribute = targetArtist != null && ARTIST_TRIBUTE_RE.matcher(targetArtist).find();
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

            // M20：候选包含目标曲目没有的 Live/Remix/Cover/Tribute/伴奏等版本标记时一律拒收
            Set<String> candVersionTags = extractRecordingVersionTags(cand.title);
            boolean hasUnexpectedVersionTag = false;
            for (String tag : candVersionTags) {
                if (!targetVersionTags.contains(tag)) {
                    hasUnexpectedVersionTag = true;
                    break;
                }
            }
            if (hasUnexpectedVersionTag) continue;

            // M20：拒收带有 Tribute / Cover / Karaoke / 翻唱标识的替代艺人
            if (!targetArtistIsTribute && cand.artist != null && ARTIST_TRIBUTE_RE.matcher(cand.artist).find()) {
                continue;
            }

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
                    if (ca.equals(ta)) {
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

    /**
     * 判断 ExoPlayer 错误码是否属于网络/HTTP 层错误（用于区分「本地第 1 首正在播放时，后台预缓冲第 2 首远程直链出错」）。
     * Media3 PlaybackException IO 错误码区间：2000–2008（排除 2005 FILE_NOT_FOUND）。
     */
    public static boolean isRemoteNetworkExoErrorCode(int errorCode) {
        return errorCode == 2000 // ERROR_CODE_IO_UNSPECIFIED
                || errorCode == 2001 // ERROR_CODE_IO_NETWORK_CONNECTION_FAILED
                || errorCode == 2002 // ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT
                || errorCode == 2003 // ERROR_CODE_IO_INVALID_HTTP_CONTENT_TYPE
                || errorCode == 2004 // ERROR_CODE_IO_BAD_HTTP_STATUS
                || errorCode == 2007; // ERROR_CODE_IO_CLEARTEXT_NOT_PERMITTED
    }

    /**
     * 判断 ExoPlayer 错误码是否指示本地音频文件损坏或不可解码（仅此类错误才应清理永久离线缓存，防止网络/焦点抖动误删好文件）。
     */
    public static boolean isCorruptLocalMediaErrorCode(int errorCode) {
        return errorCode == 2005 // ERROR_CODE_IO_FILE_NOT_FOUND
                || (errorCode >= 3001 && errorCode <= 3004) // ERROR_CODE_PARSING_*
                || (errorCode >= 4001 && errorCode <= 4005); // ERROR_CODE_DECODER_*
    }

    /**
     * 判断是否应保留已有预取并允许挂载下一首（允许 playing 与短暂 STATE_BUFFERING 导致的 loading，仅拒绝空闲/曲终/暂停）。
     */
    public static boolean shouldKeepPrefetchForPlayback(boolean desiredPlaying, int exoPlaybackState) {
        // Player.STATE_IDLE == 1, STATE_BUFFERING == 2, STATE_READY == 3, STATE_ENDED == 4
        return desiredPlaying && (exoPlaybackState == 2 || exoPlaybackState == 3);
    }

    /** 将底层引擎诊断码压缩为对用户可读的中文简短提示（绝不泄露任何 URL 或凭据） */
    public static String summarizeBackgroundDiagnostic(String rawDiag) {
        if (rawDiag == null || rawDiag.trim().isEmpty()) return "后台网络受限或音源超时";
        String lower = rawDiag.toLowerCase(Locale.ROOT);
        if (lower.contains("so_load_failed")) return "原生音源引擎加载失败";
        if (lower.contains("no_script")) return "未同步可用洛雪音源脚本";
        if (lower.contains("boot_failed") || lower.contains("inited_false")) return "音源脚本后台初始化失败";
        if (lower.contains("unsupported_platform")) return "当前音源不支持该歌曲平台";
        if (lower.contains("timeout") || lower.contains("timed out")) return "后台网络超时（请检查电池无限制）";
        if (lower.contains("cleartext")) return "音源链接跳转明文 HTTP 被拦截";
        if (lower.contains("403") || lower.contains("404") || lower.contains("call_err")) return "音源暂未返回可用播放链接";
        return "后台网络受限或音源暂不可用";
    }
}
