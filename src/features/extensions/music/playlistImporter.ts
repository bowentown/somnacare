import { buildTrackDedupeKey, decodeHtmlEntities, normalizeTrackText } from './musicFormatters';
import { musicHttpRequest, normalizeMusicHttpsUrl } from './nativeMusicBridge';
import { computeTxSign } from './platformSearch';
import type { MusicTrack } from './types';

export { buildTrackDedupeKey, normalizeTrackText };

export type PlaylistPlatform = 'tx' | 'wy';

export interface ParsedPlaylistRef {
  platform: PlaylistPlatform;
  id?: string;
  shortUrl?: string;
}

export interface ImportedPlaylistResult {
  platform: PlaylistPlatform;
  playlistId: string;
  name: string;
  creator?: string;
  coverUrl?: string;
  totalDeclared: number;
  truncated: boolean;
  tracks: MusicTrack[];
}

export const MAX_IMPORT_TRACKS = 500;

/** 剥离 QQ 音乐老接口偶发返回的 JSONP 包装，如 jsonCallback({...}) */
function parseJsonOrJsonp(raw: string): any {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    return null;
  }
}

function extractQqIdFromUrl(urlStr: string): string | null {
  const patterns = [
    /\/playlist\/(\d{5,15})/i,
    /\/playsquare\/(\d{5,15})/i,
    /[?&]disstid=(\d{5,15})/i,
    /\/details\/(?:taoge|playlist)[^#?]*\?[^#]*\bid=(\d{5,15})/i,
    /[?&]id=(\d{5,15})/i,
  ];
  for (const re of patterns) {
    const m = re.exec(urlStr);
    if (m?.[1]) return m[1];
  }
  return null;
}

function extractWyIdFromUrl(urlStr: string): string | null {
  const patterns = [
    /playlist(?:\?[^#]*&|\?)(?:id=)(\d{5,15})/i,
    /\/playlist\/(\d{5,15})/i,
    /[?&]id=(\d{5,15})/i,
  ];
  for (const re of patterns) {
    const m = re.exec(urlStr);
    if (m?.[1]) return m[1];
  }
  return null;
}

/**
 * 智能解析用户粘贴的歌单分享文案、短链、长链或纯数字 ID。
 * 兼容：
 * - QQ 音乐手机 App 分享整段文案（含 c6.y.qq.com 短链）
 * - QQ 音乐网页端 / 移动端长链（y.qq.com / i.y.qq.com）
 * - 网易云音乐短链（163cn.tv）与长链（music.163.com / y.music.163.com）
 * - 纯数字歌单 ID（默认按 preferredPlatform 或 tx 识别）
 */
export function parsePlaylistInput(
  raw: string,
  preferredPlatform?: PlaylistPlatform,
): ParsedPlaylistRef | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const urlMatch = /https?:\/\/[^\s"'<>，。！？）】》]+/i.exec(trimmed);
  if (urlMatch) {
    const rawUrl = urlMatch[0].replace(/[.,;!?，。；！？]+$/, '');
    const safeUrl = normalizeMusicHttpsUrl(rawUrl);
    if (!safeUrl) return null;
    let host = '';
    try {
      host = new URL(safeUrl).hostname.toLowerCase();
    } catch {
      return null;
    }

    if (host === 'qq.com' || host.endsWith('.qq.com')) {
      const id = extractQqIdFromUrl(safeUrl);
      if (id) return { platform: 'tx', id };
      return { platform: 'tx', shortUrl: safeUrl };
    }
    if (host === '163.com' || host.endsWith('.163.com') || host === '163cn.tv' || host.endsWith('.163cn.tv')) {
      const id = extractWyIdFromUrl(safeUrl);
      if (id) return { platform: 'wy', id };
      return { platform: 'wy', shortUrl: safeUrl };
    }
    return null;
  }

  const pureId = /^(\d{5,15})$/.exec(trimmed);
  if (pureId) {
    return {
      platform: preferredPlatform ?? 'tx',
      id: pureId[1],
    };
  }

  return null;
}

function mapQqSongToTrack(s: any, sourceId: string): MusicTrack | null {
  if (!s || typeof s !== 'object') return null;
  const mid = String(s.mid || s.songmid || s.id || s.songid || '').trim();
  const title = decodeHtmlEntities(String(s.name || s.title || s.songname || '')).trim();
  if (!mid || !title) return null;

  const artist = Array.isArray(s.singer)
    ? s.singer
        .map((a: any) => (a?.name ? decodeHtmlEntities(String(a.name)).trim() : ''))
        .filter(Boolean)
        .join(' / ')
    : decodeHtmlEntities(String(s.singer || '')).trim();
  const albumName = decodeHtmlEntities(String(s.album?.name || s.albumname || '')).trim();
  const albumMid = String(s.album?.mid || s.albummid || '').trim();
  const interval = Number(s.interval);
  const durationSec = Number.isFinite(interval) && interval > 0 ? Math.round(interval) : undefined;
  const coverUrl = albumMid
    ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${albumMid}.jpg`
    : undefined;

  return {
    id: `${sourceId}:tx:${mid}`,
    rawId: mid,
    sourceId,
    platform: 'tx',
    title,
    artist: artist || '未知艺人',
    album: albumName || undefined,
    durationSec,
    coverUrl,
    extra: {
      songmid: mid,
      strMediaMid: s.file?.media_mid || s.strMediaMid || mid,
      id: String(s.id || s.songid || mid),
      name: title,
      singer: artist || '未知艺人',
      albumName,
    },
  };
}

function mapWySongToTrack(s: any, sourceId: string): MusicTrack | null {
  if (!s || typeof s !== 'object') return null;
  const rawId = String(s.id || '').trim();
  const title = String(s.name || '').trim();
  if (!rawId || !title) return null;

  const arList = Array.isArray(s.ar) ? s.ar : Array.isArray(s.artists) ? s.artists : [];
  const artist = arList.map((a: any) => a?.name).filter(Boolean).join(' / ');
  const albumObj = s.al || s.album;
  const album = albumObj?.name ? String(albumObj.name).trim() : undefined;
  const picRaw = typeof albumObj?.picUrl === 'string' ? albumObj.picUrl : '';
  const coverUrl = picRaw ? (normalizeMusicHttpsUrl(picRaw) ?? undefined) : undefined;
  const dt = Number(s.dt ?? s.duration);
  const durationSec = Number.isFinite(dt) && dt > 0 ? Math.round(dt > 10000 ? dt / 1000 : dt) : undefined;

  return {
    id: `${sourceId}:wy:${rawId}`,
    rawId,
    sourceId,
    platform: 'wy',
    title,
    artist: artist || '未知艺人',
    album,
    durationSec,
    coverUrl,
    extra: {
      id: rawId,
      songmid: rawId,
      name: title,
      singer: artist || '未知艺人',
      albumName: album || '',
    },
  };
}

async function resolveShortLinkPlaylistId(ref: ParsedPlaylistRef): Promise<string> {
  if (ref.id) return ref.id;
  if (!ref.shortUrl) throw new Error('未能识别歌单链接，请检查后重试');

  const res = await musicHttpRequest({
    url: ref.shortUrl,
    timeoutMs: 10000,
  });
  const finalUrl = res.finalUrl || ref.shortUrl;
  const fromUrl = ref.platform === 'tx' ? extractQqIdFromUrl(finalUrl) : extractWyIdFromUrl(finalUrl);
  if (fromUrl) return fromUrl;

  const body = res.body || '';
  if (ref.platform === 'tx') {
    const bodyPatterns = [
      /"disstid"\s*:\s*"?(\d{5,15})"?/i,
      /taoge\.html\?[^"'<>]*\bid=(\d{5,15})/i,
      /\/playlist\/(\d{5,15})/i,
      /[?&]disstid=(\d{5,15})/i,
    ];
    for (const re of bodyPatterns) {
      const m = re.exec(body);
      if (m?.[1]) return m[1];
    }
  } else {
    const bodyPatterns = [
      /playlist\?[^"'<>]*\bid=(\d{5,15})/i,
      /\/playlist\/(\d{5,15})/i,
      /"playlistId"\s*:\s*"?(\d{5,15})"?/i,
    ];
    for (const re of bodyPatterns) {
      const m = re.exec(body);
      if (m?.[1]) return m[1];
    }
  }

  throw new Error('未能从短链中解析出歌单 ID，请尝试直接复制歌单页链接或数字 ID');
}

async function fetchQqDissPageViaMusicu(
  playlistId: string,
  begin: number,
  num: number,
): Promise<{
  name?: string;
  creator?: string;
  coverUrl?: string;
  total: number;
  songs: any[];
} | null> {
  const payload = {
    comm: {
      ct: 24,
      cv: 0,
      format: 'json',
      inCharset: 'utf-8',
      outCharset: 'utf-8',
      notice: 0,
      platform: 'yqq.json',
      needNewCode: 1,
      uin: 0,
    },
    req_0: {
      module: 'music.srfDissInfo.aiDissInfo',
      method: 'uniform_get_Dissinfo',
      param: {
        disstid: Number(playlistId),
        enc_host_uin: '',
        tag: 1,
        userinfo: 1,
        song_begin: begin,
        song_num: num,
        onlysonglist: 0,
      },
    },
  };
  const bodyStr = JSON.stringify(payload);
  const sign = await computeTxSign(bodyStr);
  const res = await musicHttpRequest({
    url: `https://u.y.qq.com/cgi-bin/musics.fcg?sign=${sign}`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Referer: `https://y.qq.com/n/ryqq/playlist/${playlistId}`,
      Origin: 'https://y.qq.com',
    },
    body: bodyStr,
    timeoutMs: 12000,
  });
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(`QQ 音乐歌单接口异常（HTTP ${res.statusCode}）`);
  }
  const json = parseJsonOrJsonp(res.body);
  const reqCode = typeof json?.req_0?.code === 'number' ? json.req_0.code : 0;
  const data = json?.req_0?.data;
  if (!data || typeof data !== 'object') {
    if (reqCode !== 0) {
      throw new Error(`QQ 音乐歌单接口返回异常（code ${reqCode}）`);
    }
    return null;
  }
  const dir = data.dirinfo || {};
  const songs: any[] = Array.isArray(data.songlist) ? data.songlist : [];
  const total = Number(data.total_song_num ?? dir.songnum ?? songs.length) || songs.length;
  const logo =
    typeof dir.picurl === 'string' && dir.picurl
      ? (normalizeMusicHttpsUrl(dir.picurl) ?? undefined)
      : undefined;
  return {
    name: dir.title ? decodeHtmlEntities(String(dir.title)).trim() : undefined,
    creator: dir.creator?.nick ? decodeHtmlEntities(String(dir.creator.nick)).trim() : undefined,
    coverUrl: logo,
    total,
    songs,
  };
}

async function fetchQqPlaylist(playlistId: string, sourceId: string): Promise<ImportedPlaylistResult> {
  let name = `QQ 音乐歌单 #${playlistId}`;
  let creator: string | undefined;
  let coverUrl: string | undefined;
  let totalDeclared = 0;
  const seen = new Set<string>();
  const tracks: MusicTrack[] = [];

  const appendSongs = (rawList: any[]) => {
    for (const raw of rawList) {
      if (tracks.length >= MAX_IMPORT_TRACKS) break;
      const track = mapQqSongToTrack(raw, sourceId);
      if (!track || seen.has(track.rawId)) continue;
      seen.add(track.rawId);
      tracks.push(track);
    }
  };

  let lastHttpStatus: number | null = null;
  let lastErrorMsg: string | null = null;
  let gotValidChannelResponse = false;

  // 通道 1：经典 fcg_ucc_getcdinfo_byids_cp 接口（单次返回快、稳定）
  try {
    const url =
      `https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg` +
      `?type=1&json=1&utf8=1&onlysong=0&new_format=1&disstid=${encodeURIComponent(playlistId)}` +
      `&loginUin=0&hostUin=0&format=json&inCharset=utf8&outCharset=utf-8&notice=0&platform=yqq.json&needNewCode=0`;
    const res = await musicHttpRequest({
      url,
      headers: {
        Referer: `https://y.qq.com/n/ryqq/playlist/${playlistId}.html`,
        Origin: 'https://y.qq.com',
      },
      timeoutMs: 12000,
    });
    if (res.statusCode >= 200 && res.statusCode < 300) {
      const json = parseJsonOrJsonp(res.body);
      const cd = Array.isArray(json?.cdlist) ? json.cdlist[0] : null;
      if (cd && typeof cd === 'object') {
        gotValidChannelResponse = true;
        if (cd.dissname) name = decodeHtmlEntities(String(cd.dissname)).trim();
        if (cd.nickname) creator = decodeHtmlEntities(String(cd.nickname)).trim();
        if (typeof cd.logo === 'string' && cd.logo) {
          coverUrl = normalizeMusicHttpsUrl(cd.logo) ?? undefined;
        }
        const songlist: any[] = Array.isArray(cd.songlist) ? cd.songlist : [];
        totalDeclared = Number(cd.total_song_num ?? cd.songnum ?? songlist.length) || songlist.length;
        appendSongs(songlist);
      } else if (typeof json?.code === 'number' && json.code !== 0) {
        lastErrorMsg = `QQ 音乐歌单接口返回异常（code ${json.code}）`;
      } else {
        gotValidChannelResponse = true;
      }
    } else {
      lastHttpStatus = res.statusCode;
      lastErrorMsg = `QQ 音乐歌单服务异常（HTTP ${res.statusCode}）`;
    }
  } catch (err) {
    lastErrorMsg = err instanceof Error ? err.message : '网络请求失败';
  }

  // 通道 2：u.y.qq.com 聚合网关分页兜底 / 大歌单补全
  const targetCount = totalDeclared > 0 ? Math.min(totalDeclared, MAX_IMPORT_TRACKS) : MAX_IMPORT_TRACKS;
  if (tracks.length === 0 || tracks.length < targetCount) {
    let begin = tracks.length;
    for (let page = 0; page < 5 && tracks.length < MAX_IMPORT_TRACKS; page += 1) {
      try {
        const res = await fetchQqDissPageViaMusicu(playlistId, begin, 100);
        if (!res) break;
        gotValidChannelResponse = true;
        if (res.name && name.startsWith('QQ 音乐歌单 #')) name = res.name;
        if (!creator && res.creator) creator = res.creator;
        if (!coverUrl && res.coverUrl) coverUrl = res.coverUrl;
        if (res.total > totalDeclared) totalDeclared = res.total;
        if (res.songs.length === 0) break;
        const before = tracks.length;
        appendSongs(res.songs);
        begin += res.songs.length;
        if (tracks.length === before || begin >= Math.min(totalDeclared || MAX_IMPORT_TRACKS, MAX_IMPORT_TRACKS)) {
          break;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        const httpMatch = msg.match(/HTTP\s+(\d{3})/);
        if (httpMatch) lastHttpStatus = Number(httpMatch[1]);
        if (msg) lastErrorMsg = msg;
        break;
      }
    }
  }

  if (tracks.length === 0) {
    // M18：服务端故障（5xx/429/网络异常）与私密/空歌单明确分开；仅存在有效 2xx 空结果时才提示私密，且仅建议建独立公开歌单
    if (!gotValidChannelResponse) {
      if (lastHttpStatus === 429) {
        throw new Error('获取 QQ 音乐歌单请求过于频繁（HTTP 429），请稍后再试');
      }
      if (lastHttpStatus && lastHttpStatus >= 500) {
        throw new Error(`QQ 音乐歌单服务暂时不可用（HTTP ${lastHttpStatus}），请稍后重试`);
      }
      if (lastHttpStatus === 401 || lastHttpStatus === 403) {
        throw new Error(`QQ 音乐歌单访问被拒绝（HTTP ${lastHttpStatus}），请确认歌单已设为公开或稍后重试`);
      }
      if (lastErrorMsg) {
        throw new Error(`获取 QQ 音乐歌单失败：${lastErrorMsg}`);
      }
    }
    throw new Error(
      '未读取到歌单歌曲：该歌单为空或已被设为私密。建议在 QQ 音乐中将喜欢的歌曲复制到新建的公开歌单，再复制该公开歌单链接导入。',
    );
  }

  const finalTotal = Math.max(totalDeclared, tracks.length);
  return {
    platform: 'tx',
    playlistId,
    name,
    creator,
    coverUrl,
    totalDeclared: finalTotal,
    truncated: finalTotal > tracks.length,
    tracks,
  };
}

async function fetchNeteasePlaylist(playlistId: string, sourceId: string): Promise<ImportedPlaylistResult> {
  const res = await musicHttpRequest({
    url: 'https://music.163.com/api/v6/playlist/detail',
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: 'https://music.163.com/',
    },
    body: `id=${encodeURIComponent(playlistId)}&n=1000&s=0`,
    timeoutMs: 12000,
  });
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(`获取网易云歌单失败（HTTP ${res.statusCode}）`);
  }
  const json = parseJsonOrJsonp(res.body);
  const pl = json?.playlist;
  if (!pl || typeof pl !== 'object') {
    throw new Error('未读取到网易云歌单，请确认歌单已公开且链接无误');
  }

  const name = String(pl.name || `网易云歌单 #${playlistId}`).trim();
  const creator = pl.creator?.nickname ? String(pl.creator.nickname).trim() : undefined;
  const coverUrl =
    typeof pl.coverImgUrl === 'string' && pl.coverImgUrl
      ? (normalizeMusicHttpsUrl(pl.coverImgUrl) ?? undefined)
      : undefined;

  const byId = new Map<string, MusicTrack>();
  const initialOrder: string[] = [];
  const rawTracks: any[] = Array.isArray(pl.tracks) ? pl.tracks : [];
  for (const s of rawTracks) {
    if (byId.size >= MAX_IMPORT_TRACKS) break;
    const t = mapWySongToTrack(s, sourceId);
    if (!t || byId.has(t.rawId)) continue;
    byId.set(t.rawId, t);
    initialOrder.push(t.rawId);
  }

  // 若 trackIds 比 tracks 多，分批拉取剩余歌曲详情（解决 v6 接口默认仅返前 10 首问题）
  const trackIds: string[] = [];
  const seenDeclaredIds = new Set<string>();
  if (Array.isArray(pl.trackIds)) {
    for (const it of pl.trackIds) {
      const id = String(it?.id || '').trim();
      if (id && !seenDeclaredIds.has(id)) {
        seenDeclaredIds.add(id);
        trackIds.push(id);
      }
    }
  }
  const totalDeclared = Math.max(Number(pl.trackCount) || 0, trackIds.length, byId.size);
  const targetTrackIds = trackIds.slice(0, MAX_IMPORT_TRACKS);
  const missingIds = targetTrackIds.filter((id) => !byId.has(id));

  for (let i = 0; i < missingIds.length; i += 200) {
    const batch = missingIds.slice(i, i + 200);
    try {
      const cParam = JSON.stringify(batch.map((id) => ({ id: Number(id) || id })));
      const detailRes = await musicHttpRequest({
        url: 'https://music.163.com/api/v3/song/detail',
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: 'https://music.163.com/',
        },
        body: `c=${encodeURIComponent(cParam)}`,
        timeoutMs: 12000,
      });
      if (detailRes.statusCode >= 200 && detailRes.statusCode < 300) {
        const detailJson = parseJsonOrJsonp(detailRes.body);
        const songs: any[] = Array.isArray(detailJson?.songs) ? detailJson.songs : [];
        for (const s of songs) {
          const t = mapWySongToTrack(s, sourceId);
          if (!t || byId.has(t.rawId)) continue;
          byId.set(t.rawId, t);
        }
      }
    } catch {
      break;
    }
  }

  // M21：详情补全后按原歌单 trackIds 顺序重建曲序，避免首/中间缺项被错误追加至末尾
  const tracks: MusicTrack[] = [];
  const emitted = new Set<string>();
  for (const id of targetTrackIds) {
    if (tracks.length >= MAX_IMPORT_TRACKS) break;
    const t = byId.get(id);
    if (t && !emitted.has(id)) {
      emitted.add(id);
      tracks.push(t);
    }
  }
  for (const id of initialOrder) {
    if (tracks.length >= MAX_IMPORT_TRACKS) break;
    const t = byId.get(id);
    if (t && !emitted.has(id)) {
      emitted.add(id);
      tracks.push(t);
    }
  }

  if (tracks.length === 0) {
    throw new Error('未读取到歌单歌曲，请确认该网易云歌单为公开状态');
  }

  return {
    platform: 'wy',
    playlistId,
    name,
    creator,
    coverUrl,
    totalDeclared,
    truncated: totalDeclared > tracks.length,
    tracks,
  };
}

/** 一键免登录拉取 QQ 音乐 / 网易云公开歌单 */
export async function fetchExternalPlaylist(
  rawInput: string,
  sourceId: string,
  opts?: { preferredPlatform?: PlaylistPlatform },
): Promise<ImportedPlaylistResult> {
  const parsed = parsePlaylistInput(rawInput, opts?.preferredPlatform);
  if (!parsed) {
    throw new Error('未能识别链接或歌单 ID：请粘贴 QQ 音乐 / 网易云分享文案、链接或纯数字歌单 ID');
  }
  const playlistId = await resolveShortLinkPlaylistId(parsed);
  if (parsed.platform === 'wy') {
    return fetchNeteasePlaylist(playlistId, sourceId);
  }
  return fetchQqPlaylist(playlistId, sourceId);
}
