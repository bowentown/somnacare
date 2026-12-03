import { getOrBootLxSandbox } from './lxSandboxRunner';
import { musicHttpRequest, normalizeMusicHttpsUrl } from './nativeMusicBridge';
import { buildSubsonicAuthParams, fillUrlTemplate } from './platformSearch';
import type { FetchedLyricBundle, MusicSourceConfig, MusicTrack } from './types';

export interface FetchLyricOptions {
  /** 是否正从本地离线缓存播放：私有源缓存播放不触发外部网络请求 */
  isCached?: boolean;
  /** 是否允许跨平台公开词库兜底（私有源默认关闭，仅公开洛雪源或用户主动点击匹配时允许） */
  allowPublicFallback?: boolean;
}

/** 将 Base64 字符串安全解码为 UTF-8 文本（支持中文 LRC，避免 atob 乱码） */
export function decodeBase64Utf8(b64: string): string {
  const clean = b64.replace(/\s+/g, '');
  if (!clean) return '';
  try {
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return '';
  }
}

/** 解码 QQ 音乐等接口返回的常见 HTML 字符实体 */
export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#(\d+);/g, (_, num: string) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** 将酷我 lrclist（[{ time: "12.34", lineLyric: "..." }]）转换为标准 LRC 文本 */
export function formatKuwoLrclistToLrc(
  lrclist: Array<{ time?: string | number; lineLyric?: string }> | null | undefined,
): string {
  if (!Array.isArray(lrclist) || lrclist.length === 0) return '';
  const lines: string[] = [];
  for (const item of lrclist) {
    if (!item || typeof item !== 'object') continue;
    const text = String(item.lineLyric ?? '').trim();
    if (!text) continue;
    const secNum = Number(item.time);
    if (!Number.isFinite(secNum) || secNum < 0) continue;
    const mins = Math.floor(secNum / 60);
    const secs = secNum - mins * 60;
    const wholeSec = Math.floor(secs);
    const centis = Math.round((secs - wholeSec) * 100);
    const mm = String(mins).padStart(2, '0');
    const ss = String(wholeSec).padStart(2, '0');
    const cc = String(Math.min(99, centis)).padStart(2, '0');
    lines.push(`[${mm}:${ss}.${cc}]${text}`);
  }
  return lines.join('\n');
}

async function fetchKuwoLyric(rawId: string): Promise<FetchedLyricBundle | null> {
  const cleanId = rawId.replace(/^MUSIC_/i, '').trim();
  if (!cleanId) return null;
  const endpoints = [
    `https://kuwo.cn/openapi/v1/www/lyric/getlyric?musicId=${encodeURIComponent(cleanId)}`,
    `https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${encodeURIComponent(cleanId)}&httpsStatus=1`,
  ];
  for (const url of endpoints) {
    try {
      const res = await musicHttpRequest({
        url,
        headers: { Referer: 'https://www.kuwo.cn/' },
        timeoutMs: 8000,
      });
      if (res.statusCode < 200 || res.statusCode >= 300 || !res.body) continue;
      const json = JSON.parse(res.body.trim());
      const lrc = formatKuwoLrclistToLrc(json?.data?.lrclist);
      if (lrc) return { main: lrc };
    } catch {
      // try next endpoint
    }
  }
  return null;
}

async function fetchNeteaseLyric(rawId: string): Promise<FetchedLyricBundle | null> {
  if (!rawId) return null;
  try {
    const res = await musicHttpRequest({
      url: `https://music.163.com/api/song/lyric?os=pc&id=${encodeURIComponent(rawId)}&lv=-1&kv=-1&tv=-1`,
      headers: { Referer: 'https://music.163.com/' },
      timeoutMs: 8000,
    });
    if (res.statusCode < 200 || res.statusCode >= 300 || !res.body) return null;
    const json = JSON.parse(res.body);
    const main = String(json?.lrc?.lyric || '').trim();
    const translation = String(json?.tlyric?.lyric || '').trim() || undefined;
    if (!main) return null;
    return { main, translation };
  } catch {
    return null;
  }
}

async function fetchKugouLyric(opts: { hash?: string; keyword?: string; durationMs?: number }): Promise<FetchedLyricBundle | null> {
  try {
    const params = new URLSearchParams({
      ver: '1',
      man: 'yes',
      client: 'mobi',
      keyword: opts.keyword || '',
      duration: opts.durationMs && opts.durationMs > 0 ? String(opts.durationMs) : '',
    });
    if (opts.hash) params.set('hash', opts.hash);
    const searchRes = await musicHttpRequest({
      url: `https://krcs.kugou.com/search?${params.toString()}`,
      timeoutMs: 8000,
    });
    if (searchRes.statusCode < 200 || searchRes.statusCode >= 300 || !searchRes.body) return null;
    const searchJson = JSON.parse(searchRes.body);
    const candidates: any[] = Array.isArray(searchJson?.candidates) ? searchJson.candidates : [];
    const best = candidates[0];
    if (!best?.id || !best?.accesskey) return null;

    const dlRes = await musicHttpRequest({
      url: `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(String(best.id))}&accesskey=${encodeURIComponent(String(best.accesskey))}&fmt=lrc&charset=utf8`,
      timeoutMs: 8000,
    });
    if (dlRes.statusCode < 200 || dlRes.statusCode >= 300 || !dlRes.body) return null;
    const dlJson = JSON.parse(dlRes.body);
    const content = String(dlJson?.content || '');
    if (!content) return null;
    const decoded = decodeBase64Utf8(content).trim();
    return decoded ? { main: decoded } : null;
  } catch {
    return null;
  }
}

function decodeQqLrcField(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.includes('[')) return decodeHtmlEntities(trimmed).trim();
  const decoded = decodeBase64Utf8(trimmed);
  return decodeHtmlEntities(decoded || trimmed).trim();
}

async function fetchQqLyric(songmid: string): Promise<FetchedLyricBundle | null> {
  if (!songmid) return null;
  try {
    const res = await musicHttpRequest({
      url: `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(songmid)}&format=json&nobase64=1`,
      headers: { Referer: 'https://y.qq.com/' },
      timeoutMs: 8000,
    });
    if (res.statusCode < 200 || res.statusCode >= 300 || !res.body) return null;
    const json = JSON.parse(res.body);
    const main = decodeQqLrcField(String(json?.lyric || ''));
    if (!main) return null;
    const translation = decodeQqLrcField(String(json?.trans || '')) || undefined;
    return { main, translation };
  } catch {
    return null;
  }
}

async function fetchLrclibFallback(title: string, artist: string): Promise<FetchedLyricBundle | null> {
  if (!title.trim()) return null;
  try {
    const params = new URLSearchParams({ track_name: title.trim() });
    if (artist.trim() && artist.trim() !== '未知艺人') {
      params.set('artist_name', artist.trim());
    }
    const res = await musicHttpRequest({
      url: `https://lrclib.net/api/search?${params.toString()}`,
      timeoutMs: 8000,
    });
    if (res.statusCode < 200 || res.statusCode >= 300 || !res.body) return null;
    const list = JSON.parse(res.body);
    if (!Array.isArray(list) || list.length === 0) return null;
    const withSynced = list.find((item: any) => typeof item?.syncedLyrics === 'string' && item.syncedLyrics.trim());
    if (withSynced) return { main: String(withSynced.syncedLyrics).trim() };
    const withPlain = list.find((item: any) => typeof item?.plainLyrics === 'string' && item.plainLyrics.trim());
    return withPlain ? { main: String(withPlain.plainLyrics).trim() } : null;
  } catch {
    return null;
  }
}

/** 静默获取主歌词 + 双语译文包（严格遵守私有源边界：私有曲库默认不向第三方词库外发元信息） */
export async function fetchTrackLyricBundle(
  source: MusicSourceConfig | undefined,
  track: MusicTrack,
  opts: FetchLyricOptions = {},
): Promise<FetchedLyricBundle> {
  const isPrivateSource = source?.kind === 'subsonic' || source?.kind === 'custom_http';
  if (isPrivateSource && opts.isCached && !opts.allowPublicFallback) {
    return { main: '' };
  }

  try {
    if (source?.kind === 'subsonic') {
      const base = normalizeMusicHttpsUrl(source.serverUrl || '');
      if (base) {
        const cleanBase = base.replace(/\/+$/, '');
        const params = buildSubsonicAuthParams(source);
        params.set('artist', track.artist);
        params.set('title', track.title);
        const res = await musicHttpRequest({ url: `${cleanBase}/rest/getLyrics.view?${params.toString()}` });
        const json = JSON.parse(res.body);
        const subLrc = String(json?.['subsonic-response']?.lyrics?.value || '').trim();
        if (subLrc) return { main: subLrc };
      }
      if (!opts.allowPublicFallback) return { main: '' };
    } else if (source?.kind === 'custom_http') {
      if (source.lyricUrlTemplate) {
        const url = fillUrlTemplate(source.lyricUrlTemplate, {
          id: track.rawId,
          query: `${track.title} ${track.artist}`,
        });
        const headers: Record<string, string> = {};
        if (source.authHeader) headers.Authorization = source.authHeader;
        const res = await musicHttpRequest({ url, headers });
        let customLrc = '';
        let customTrans: string | undefined;
        try {
          const json = JSON.parse(res.body);
          customLrc = String(json?.lyric ?? json?.lrc ?? json?.data?.lyric ?? '').trim();
          const t = String(json?.tlyric ?? json?.translation ?? json?.trans ?? '').trim();
          if (t) customTrans = t;
        } catch {
          customLrc = res.body.trim();
        }
        if (customLrc) return { main: customLrc, translation: customTrans };
      }
      if (!opts.allowPublicFallback) return { main: '' };
    } else if (source?.kind === 'lx_script' && source.scriptCode) {
      const declared = source.lxSources?.[track.platform];
      if (declared?.actions?.includes('lyric')) {
        try {
          const sandbox = await getOrBootLxSandbox(source.id, source.scriptCode);
          const raw = await sandbox.invokeRequest<any>({
            source: track.platform,
            action: 'lyric',
            info: { musicInfo: { ...(track.extra || {}), id: track.rawId, name: track.title, singer: track.artist } },
          });
          if (typeof raw === 'string' && raw.trim()) return { main: raw.trim() };
          if (raw && typeof raw.lyric === 'string' && raw.lyric.trim()) {
            const tr = typeof raw.tlyric === 'string' && raw.tlyric.trim() ? raw.tlyric.trim() : undefined;
            return { main: raw.lyric.trim(), translation: tr };
          }
        } catch {
          // fall through to platform lyric
        }
      }
    } else if (!source && track.platform === 'custom' && !opts.allowPublicFallback) {
      return { main: '' };
    }

    const durationMs = track.durationSec ? Math.round(track.durationSec * 1000) : 0;
    const kwKeyword = `${track.artist && track.artist !== '未知艺人' ? `${track.artist} - ` : ''}${track.title}`.trim();

    if (track.platform === 'kw') {
      const b = await fetchKuwoLyric(track.rawId);
      if (b) return b;
    } else if (track.platform === 'wy') {
      const b = await fetchNeteaseLyric(track.rawId);
      if (b) return b;
    } else if (track.platform === 'kg') {
      const hash = String(track.extra?.hash || track.rawId || '');
      const b = await fetchKugouLyric({ hash, keyword: kwKeyword, durationMs });
      if (b) return b;
    } else if (track.platform === 'tx') {
      const songmid = String(track.extra?.songmid || track.rawId || '');
      const b = await fetchQqLyric(songmid);
      if (b) return b;
    } else if (track.platform === 'mg') {
      const lrcUrl = typeof track.extra?.lrcUrl === 'string' ? normalizeMusicHttpsUrl(track.extra.lrcUrl) : null;
      if (lrcUrl) {
        try {
          const res = await musicHttpRequest({ url: lrcUrl, timeoutMs: 8000 });
          if (res.statusCode >= 200 && res.statusCode < 300 && res.body.trim()) {
            return { main: res.body.trim() };
          }
        } catch {
          // fall through
        }
      }
    }

    const kgFallback = await fetchKugouLyric({ keyword: kwKeyword, durationMs });
    if (kgFallback) return kgFallback;

    const lrcLibFallback = await fetchLrclibFallback(track.title, track.artist);
    if (lrcLibFallback) return lrcLibFallback;
  } catch {
    // 歌词获取失败安静留白
  }
  return { main: '' };
}

/** 兼容旧签名：仅返回主 LRC 文本 */
export async function fetchTrackLyric(
  source: MusicSourceConfig | undefined,
  track: MusicTrack,
  opts: FetchLyricOptions = {},
): Promise<string> {
  const bundle = await fetchTrackLyricBundle(source, track, opts);
  return bundle.main;
}
