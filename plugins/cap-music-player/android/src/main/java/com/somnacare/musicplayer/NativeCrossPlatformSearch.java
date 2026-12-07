package com.somnacare.musicplayer;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * 原生跨平台曲目元数据检索（kw / wy / kg）：
 * 当导入的 QQ 音乐（tx）或其他平台曲目在原平台灰歌/无权限时，
 * 直接在后台前台服务进程内通过受控 MusicHttpClient 搜索同源其他公开平台并严格校验「歌名+歌手」，
 * 避免后台回落冻结 WebView 导致切歌断流。
 */
final class NativeCrossPlatformSearch {
    private NativeCrossPlatformSearch() {}

    static final class MatchedCandidate {
        final String platform;
        final JSONObject musicInfo;

        MatchedCandidate(String platform, JSONObject musicInfo) {
            this.platform = platform;
            this.musicInfo = musicInfo;
        }
    }

    static MatchedCandidate findBestMatch(String targetTitle, String targetArtist, String platform) {
        if (targetTitle == null || targetTitle.trim().isEmpty() || platform == null) return null;
        String plat = platform.trim().toLowerCase(Locale.ROOT);
        String cleanArtist = (targetArtist != null && !"未知艺人".equals(targetArtist.trim()))
                ? targetArtist.trim()
                : "";
        String keyword = (targetTitle.trim() + (cleanArtist.isEmpty() ? "" : (" " + cleanArtist))).trim();
        try {
            List<JSONObject> rawInfos;
            if ("kw".equals(plat)) {
                rawInfos = searchKuwo(keyword);
            } else if ("wy".equals(plat)) {
                rawInfos = searchNetease(keyword);
            } else if ("kg".equals(plat)) {
                rawInfos = searchKugou(keyword);
            } else {
                return null;
            }
            if (rawInfos.isEmpty()) return null;

            List<MusicPlayerLogic.CrossPlatformCandidate> scored = new ArrayList<>(rawInfos.size());
            for (JSONObject o : rawInfos) {
                scored.add(new MusicPlayerLogic.CrossPlatformCandidate(
                        o.optString("name", ""),
                        o.optString("singer", "")
                ));
            }
            int bestIdx = MusicPlayerLogic.pickBestCrossPlatformIndex(targetTitle, targetArtist, scored);
            if (bestIdx < 0 || bestIdx >= rawInfos.size()) return null;
            return new MatchedCandidate(plat, rawInfos.get(bestIdx));
        } catch (Exception ignored) {
            return null;
        }
    }

    private static List<JSONObject> searchKuwo(String keyword) throws Exception {
        String encoded = URLEncoder.encode(keyword, StandardCharsets.UTF_8.name());
        String url = "https://search.kuwo.cn/r.s?all=" + encoded
                + "&ft=music&rformat=json&encoding=utf8&rn=12&pn=0&vipver=1";
        MusicHttpClient.HttpResult res = MusicHttpClient.execute(url, "GET", Collections.emptyMap(), null, 8000);
        if (res.statusCode < 200 || res.statusCode >= 300 || res.body == null) return Collections.emptyList();
        JSONObject json;
        try {
            json = new JSONObject(res.body);
        } catch (Exception ignored) {
            json = new JSONObject(MusicPlayerLogic.normalizeKuwoJson(res.body));
        }
        JSONArray abslist = json.optJSONArray("abslist");
        if (abslist == null) return Collections.emptyList();
        List<JSONObject> out = new ArrayList<>();
        for (int i = 0; i < abslist.length(); i++) {
            JSONObject s = abslist.optJSONObject(i);
            if (s == null) continue;
            String rawId = s.optString("MUSICRID", "").replaceFirst("^MUSIC_", "").trim();
            String rawName = s.optString("SONGNAME", "").trim();
            if (rawName.isEmpty()) rawName = s.optString("NAME", "").trim();
            String name = MusicPlayerLogic.decodeHtmlEntities(rawName).trim();
            if (rawId.isEmpty() || name.isEmpty()) continue;
            String singer = MusicPlayerLogic.decodeHtmlEntities(s.optString("ARTIST", "未知艺人")).trim();
            String album = MusicPlayerLogic.decodeHtmlEntities(s.optString("ALBUM", "")).trim();
            JSONObject info = new JSONObject();
            info.put("id", rawId);
            info.put("songmid", rawId);
            info.put("hash", rawId);
            info.put("name", name);
            info.put("singer", singer);
            info.put("albumName", album);
            out.add(info);
        }
        return out;
    }

    private static List<JSONObject> searchNetease(String keyword) throws Exception {
        String encoded = URLEncoder.encode(keyword, StandardCharsets.UTF_8.name());
        String url = "https://music.163.com/api/search/get/web?s=" + encoded + "&type=1&offset=0&limit=12";
        Map<String, String> headers = Collections.singletonMap("Referer", "https://music.163.com/");
        MusicHttpClient.HttpResult res = MusicHttpClient.execute(url, "GET", headers, null, 8000);
        if (res.statusCode < 200 || res.statusCode >= 300 || res.body == null) return Collections.emptyList();
        JSONObject json = new JSONObject(res.body);
        JSONObject result = json.optJSONObject("result");
        JSONArray songs = result != null ? result.optJSONArray("songs") : null;
        if (songs == null) return Collections.emptyList();
        List<JSONObject> out = new ArrayList<>();
        for (int i = 0; i < songs.length(); i++) {
            JSONObject s = songs.optJSONObject(i);
            if (s == null) continue;
            long idNum = s.optLong("id", 0L);
            String name = s.optString("name", "").trim();
            if (idNum <= 0L || name.isEmpty()) continue;
            String rawId = String.valueOf(idNum);
            StringBuilder artists = new StringBuilder();
            JSONArray ar = s.optJSONArray("artists");
            if (ar != null) {
                for (int j = 0; j < ar.length(); j++) {
                    JSONObject a = ar.optJSONObject(j);
                    if (a == null) continue;
                    String an = a.optString("name", "").trim();
                    if (!an.isEmpty()) {
                        if (artists.length() > 0) artists.append(" / ");
                        artists.append(an);
                    }
                }
            }
            JSONObject al = s.optJSONObject("album");
            String album = al != null ? al.optString("name", "").trim() : "";
            JSONObject info = new JSONObject();
            info.put("id", rawId);
            info.put("songmid", rawId);
            info.put("hash", rawId);
            info.put("name", name);
            info.put("singer", artists.length() > 0 ? artists.toString() : "未知艺人");
            info.put("albumName", album);
            out.add(info);
        }
        return out;
    }

    private static List<JSONObject> searchKugou(String keyword) throws Exception {
        String encoded = URLEncoder.encode(keyword, StandardCharsets.UTF_8.name());
        String url = "https://songsearch.kugou.com/song_search_v2?keyword=" + encoded
                + "&page=1&pagesize=12&platform=WebFilter";
        MusicHttpClient.HttpResult res = MusicHttpClient.execute(url, "GET", Collections.emptyMap(), null, 8000);
        if (res.statusCode < 200 || res.statusCode >= 300 || res.body == null) return Collections.emptyList();
        JSONObject json = new JSONObject(res.body);
        JSONObject data = json.optJSONObject("data");
        JSONArray lists = data != null ? data.optJSONArray("lists") : null;
        if (lists == null) return Collections.emptyList();
        List<JSONObject> out = new ArrayList<>();
        for (int i = 0; i < lists.length(); i++) {
            JSONObject s = lists.optJSONObject(i);
            if (s == null) continue;
            String hash = s.optString("FileHash", "").trim();
            if (hash.isEmpty()) hash = s.optString("HQFileHash", "").trim();
            String name = s.optString("SongName", "").replaceAll("</?em>", "").trim();
            if (hash.isEmpty() || name.isEmpty()) continue;
            String singer = s.optString("SingerName", "未知艺人").replaceAll("</?em>", "").trim();
            String album = s.optString("AlbumName", "").trim();
            JSONObject info = new JSONObject();
            info.put("id", hash);
            info.put("songmid", hash);
            info.put("hash", hash);
            info.put("name", name);
            info.put("singer", singer);
            info.put("albumName", album);
            out.add(info);
        }
        return out;
    }
}
