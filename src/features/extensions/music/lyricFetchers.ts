import {
  countTranslatedLines,
  isForeignLyricText,
  isPlaceholderTranslation,
  mergeBilingualLrc,
  parseLrc,
} from './lrcParser';
import { getOrBootLxSandbox } from './lxSandboxRunner';
import { decodeHtmlEntities } from './musicFormatters';
import { musicHttpRequest, normalizeMusicHttpsUrl } from './nativeMusicBridge';
import {
  buildSubsonicAuthParams,
  fillUrlTemplate,
  rankCrossPlatformMatches,
  searchPublicMetadataForPlatform,
} from './platformSearch';
import { isPrivateMusicTrack } from './musicStore';
import type { FetchedLyricBundle, MusicSourceConfig, MusicTrack } from './types';

export { decodeHtmlEntities };

export interface FetchLyricOptions {
  /** 是否正从本地离线缓存播放：私有源缓存播放不触发外部网络请求 */
  isCached?: boolean;
  /** 是否允许跨平台公开词库兜底（私有源默认关闭，仅公开洛雪源或用户主动点击匹配时允许） */
  allowPublicFallback?: boolean;
  /** 用户显式点击「译」时强制向网易云/QQ 官方双语词库补拉一次 */
  forceBilingualLookup?: boolean;
  /** 切歌或停止时的取消信号，立即中止未完成的在线歌词回退链路 */
  signal?: AbortSignal;
}

function cleanUsableTranslationLrc(raw: string | undefined): string | undefined {
  if (!raw || !raw.trim()) return undefined;
  const lines = parseLrc(raw).filter((l) => !isPlaceholderTranslation(l.text));
  return lines.length > 0 ? raw.trim() : undefined;
}

function parseJsonOrJsonpBody(body: string): any {
  const trimmed = body.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return JSON.parse(trimmed);
  }
  const m = trimmed.match(/^[\w.$]+\(([\s\S]*)\)\s*;?$/);
  if (m?.[1]) return JSON.parse(m[1]);
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1));
  return JSON.parse(trimmed);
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

async function fetchKuwoLyric(rawId: string, signal?: AbortSignal): Promise<FetchedLyricBundle | null> {
  if (signal?.aborted) return null;
  const cleanId = rawId.replace(/^MUSIC_/i, '').trim();
  if (!cleanId) return null;
  const endpoints = [
    `https://kuwo.cn/openapi/v1/www/lyric/getlyric?musicId=${encodeURIComponent(cleanId)}`,
    `https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${encodeURIComponent(cleanId)}&httpsStatus=1`,
  ];
  for (const url of endpoints) {
    if (signal?.aborted) return null;
    try {
      const res = await musicHttpRequest({
        url,
        headers: { Referer: 'https://www.kuwo.cn/' },
        timeoutMs: 8000,
        signal,
      });
      if (res.statusCode < 200 || res.statusCode >= 300 || !res.body) continue;
      const json = JSON.parse(res.body.trim());
      const lrc = formatKuwoLrclistToLrc(json?.data?.lrclist);
      if (lrc) return { main: lrc };
    } catch {
      if (signal?.aborted) return null;
      // try next endpoint
    }
  }
  return null;
}

async function fetchNeteaseLyric(rawId: string, signal?: AbortSignal): Promise<FetchedLyricBundle | null> {
  if (!rawId || signal?.aborted) return null;
  try {
    const res = await musicHttpRequest({
      url: `https://music.163.com/api/song/lyric?os=pc&id=${encodeURIComponent(rawId)}&lv=-1&kv=-1&tv=-1`,
      headers: { Referer: 'https://music.163.com/' },
      timeoutMs: 8000,
      signal,
    });
    if (res.statusCode < 200 || res.statusCode >= 300 || !res.body) return null;
    const json = JSON.parse(res.body);
    const main = String(json?.lrc?.lyric || '').trim();
    const translation = cleanUsableTranslationLrc(String(json?.tlyric?.lyric || ''));
    if (!main) return null;
    return { main, translation };
  } catch {
    return null;
  }
}

async function fetchKugouLyric(
  opts: { hash?: string; keyword?: string; durationMs?: number },
  signal?: AbortSignal,
): Promise<FetchedLyricBundle | null> {
  if (signal?.aborted) return null;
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
      signal,
    });
    if (signal?.aborted) return null;
    if (searchRes.statusCode < 200 || searchRes.statusCode >= 300 || !searchRes.body) return null;
    const searchJson = JSON.parse(searchRes.body);
    const candidates: any[] = Array.isArray(searchJson?.candidates) ? searchJson.candidates : [];
    const best = candidates[0];
    if (!best?.id || !best?.accesskey) return null;

    const dlRes = await musicHttpRequest({
      url: `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(String(best.id))}&accesskey=${encodeURIComponent(String(best.accesskey))}&fmt=lrc&charset=utf8`,
      timeoutMs: 8000,
      signal,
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

async function fetchQqLyric(songmid: string, signal?: AbortSignal): Promise<FetchedLyricBundle | null> {
  if (!songmid || signal?.aborted) return null;
  try {
    const res = await musicHttpRequest({
      url: `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(songmid)}&g_tk=5381&format=json&nobase64=1&pcachetime=${Date.now()}`,
      headers: {
        Referer: 'https://y.qq.com/',
        Origin: 'https://y.qq.com',
      },
      timeoutMs: 8000,
      signal,
    });
    if (res.statusCode < 200 || res.statusCode >= 300 || !res.body) return null;
    const json = parseJsonOrJsonpBody(res.body);
    const main = decodeQqLrcField(String(json?.lyric || ''));
    if (!main) return null;
    const translation = cleanUsableTranslationLrc(decodeQqLrcField(String(json?.trans || '')));
    return { main, translation };
  } catch {
    return null;
  }
}

function hasUsableBilingualPair(bundle: FetchedLyricBundle | null | undefined): boolean {
  if (!bundle?.main || !bundle.translation) return false;
  return countTranslatedLines(mergeBilingualLrc(bundle.main, bundle.translation)) >= 2;
}

/**
 * 跨平台检索网易云（tlyric）与 QQ 音乐（trans）官方人工双语词库：
 * 严格使用歌名+歌手双重打分防翻唱误配，优先查网易云（人工双语覆盖率最高），未命中再查 QQ 音乐。
 */
async function findCrossPlatformBilingualLyric(
  track: MusicTrack,
  alreadyTried?: { platform: 'wy' | 'tx'; rawId: string } | null,
  signal?: AbortSignal,
): Promise<FetchedLyricBundle | null> {
  if (signal?.aborted) return null;
  const cleanTitle = track.title.trim();
  if (!cleanTitle) return null;
  const artistPart = track.artist && track.artist !== '未知艺人' ? track.artist.trim() : '';
  const query = artistPart ? `${cleanTitle} ${artistPart}` : cleanTitle;
  const platforms: Array<'wy' | 'tx'> = ['wy', 'tx'];

  for (const plat of platforms) {
    if (signal?.aborted) return null;
    try {
      const candidates = await searchPublicMetadataForPlatform(
        query,
        track.sourceId || 'lyric-match',
        plat,
        signal,
      );
      if (signal?.aborted) return null;
      const topMatches = rankCrossPlatformMatches(track, candidates, 2);
      for (const matched of topMatches) {
        if (signal?.aborted) return null;
        if (
          alreadyTried &&
          alreadyTried.platform === plat &&
          alreadyTried.rawId &&
          alreadyTried.rawId === matched.rawId
        ) {
          continue;
        }
        const bundle =
          plat === 'wy'
            ? await fetchNeteaseLyric(matched.rawId, signal)
            : await fetchQqLyric(String(matched.extra?.songmid || matched.rawId), signal);
        if (hasUsableBilingualPair(bundle)) {
          return bundle;
        }
      }
    } catch {
      if (signal?.aborted) return null;
      // 单平台失败继续尝试下一个官方双语词库
    }
  }
  return null;
}

/** 将跨平台官方双语译文与当前主歌词择优融合：若时间轴高度契合则保留原主歌词，否则整对采用同源双语保证逐句精准同步 */
function combineWithCrossPlatformBilingual(
  primaryMain: string,
  cross: FetchedLyricBundle,
): FetchedLyricBundle {
  if (!primaryMain.trim()) return cross;
  const crossAlignedCount = countTranslatedLines(mergeBilingualLrc(cross.main, cross.translation));
  const primaryAlignedCount = countTranslatedLines(mergeBilingualLrc(primaryMain, cross.translation));
  if (
    primaryAlignedCount >= 2 &&
    primaryAlignedCount >= Math.floor(crossAlignedCount * 0.65)
  ) {
    return { main: primaryMain, translation: cross.translation };
  }
  return cross;
}

async function fetchLrclibFallback(
  title: string,
  artist: string,
  signal?: AbortSignal,
): Promise<FetchedLyricBundle | null> {
  if (!title.trim() || signal?.aborted) return null;
  try {
    const params = new URLSearchParams({ track_name: title.trim() });
    if (artist.trim() && artist.trim() !== '未知艺人') {
      params.set('artist_name', artist.trim());
    }
    const res = await musicHttpRequest({
      url: `https://lrclib.net/api/search?${params.toString()}`,
      timeoutMs: 8000,
      signal,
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
  const signal = opts.signal;
  if (signal?.aborted) return { main: '' };
  const isPrivateSource = isPrivateMusicTrack(track, source);
  if (isPrivateSource && (opts.isCached || !source) && !opts.allowPublicFallback) {
    return { main: '' };
  }

  const allowCrossBilingual = !isPrivateSource || Boolean(opts.allowPublicFallback);
  let crossBilingualAttempted = false;
  const runCrossBilingualOnce = async (
    tried?: { platform: 'wy' | 'tx'; rawId: string } | null,
  ): Promise<FetchedLyricBundle | null> => {
    if (!allowCrossBilingual || crossBilingualAttempted || signal?.aborted) return null;
    crossBilingualAttempted = true;
    return findCrossPlatformBilingualLyric(track, tried, signal);
  };
  const finalizeWithBilingual = async (
    primary: FetchedLyricBundle | null,
    tried?: { platform: 'wy' | 'tx'; rawId: string } | null,
  ): Promise<FetchedLyricBundle | null> => {
    if (signal?.aborted) return null;
    if (hasUsableBilingualPair(primary)) return primary;
    if (
      allowCrossBilingual &&
      (!primary?.main || isForeignLyricText(primary.main) || opts.forceBilingualLookup)
    ) {
      const cross = await runCrossBilingualOnce(tried);
      if (cross) {
        return combineWithCrossPlatformBilingual(primary?.main ?? '', cross);
      }
    }
    return primary;
  };

  try {
    if (source?.kind === 'subsonic') {
      const base = normalizeMusicHttpsUrl(source.serverUrl || '');
      let subBundle: FetchedLyricBundle | null = null;
      if (base) {
        const cleanBase = base.replace(/\/+$/, '');
        const params = buildSubsonicAuthParams(source);
        params.set('artist', track.artist);
        params.set('title', track.title);
        const res = await musicHttpRequest({ url: `${cleanBase}/rest/getLyrics.view?${params.toString()}`, signal });
        // M16：必须先校验 HTTP 2xx 与 Subsonic 业务状态非 failed，绝不将 500/鉴权失败正文当歌词
        if (res.statusCode >= 200 && res.statusCode < 300 && res.body) {
          const json = JSON.parse(res.body);
          const subResp = json?.['subsonic-response'];
          if (subResp && subResp.status !== 'failed') {
            const subLrc = String(subResp?.lyrics?.value || '').trim();
            if (subLrc) subBundle = { main: subLrc };
          }
        }
      }
      if (!opts.allowPublicFallback) return subBundle ?? { main: '' };
      if (subBundle) {
        const enriched = await finalizeWithBilingual(subBundle, null);
        if (enriched?.main) return enriched;
      }
    } else if (source?.kind === 'custom_http') {
      let customBundle: FetchedLyricBundle | null = null;
      if (source.lyricUrlTemplate) {
        const url = fillUrlTemplate(source.lyricUrlTemplate, {
          id: track.rawId,
          query: `${track.title} ${track.artist}`,
        });
        const headers: Record<string, string> = {};
        if (source.authHeader) headers.Authorization = source.authHeader;
        const res = await musicHttpRequest({ url, headers, signal });
        // M16：拒绝非 2xx 错误页、HTML 错误正文与业务失败 JSON
        if (res.statusCode >= 200 && res.statusCode < 300 && res.body) {
          let customLrc = '';
          let customTrans: string | undefined;
          const trimmedBody = res.body.trim();
          const looksLikeHtml = /^\s*<!doctype\s+html|^\s*<html[\s>]/i.test(trimmedBody);
          if (trimmedBody && !looksLikeHtml) {
            try {
              const json = JSON.parse(trimmedBody);
              const bizFailed =
                json?.status === 'failed' ||
                json?.status === 'error' ||
                json?.ok === false ||
                (typeof json?.code === 'number' && json.code >= 400);
              if (!bizFailed) {
                customLrc = String(json?.lyric ?? json?.lrc ?? json?.data?.lyric ?? '').trim();
                const t = String(json?.tlyric ?? json?.translation ?? json?.trans ?? '').trim();
                if (t) customTrans = cleanUsableTranslationLrc(t);
              }
            } catch {
              customLrc = trimmedBody;
            }
          }
          if (customLrc) customBundle = { main: customLrc, translation: customTrans };
        }
      }
      if (!opts.allowPublicFallback) return customBundle ?? { main: '' };
      if (customBundle) {
        const enriched = await finalizeWithBilingual(customBundle, null);
        if (enriched?.main) return enriched;
      }
    } else if (source?.kind === 'lx_script' && source.scriptCode) {
      // 纵深防御：私有曲目即便被误配到 LX 源也不外发歌词元数据（除非用户显式允许公共兜底）
      if (isPrivateSource && !opts.allowPublicFallback) return { main: '' };
      const declared = source.lxSources?.[track.platform];
      if (declared?.actions?.includes('lyric')) {
        try {
          const sandbox = await getOrBootLxSandbox(source.id, source.scriptCode);
          const extraId =
            track.extra?.id !== undefined && track.extra?.id !== null && String(track.extra.id).trim() !== ''
              ? String(track.extra.id).trim()
              : track.rawId;
          const extraSongmid =
            typeof track.extra?.songmid === 'string' && track.extra.songmid.trim()
              ? track.extra.songmid.trim()
              : track.rawId;
          const extraHash =
            typeof track.extra?.hash === 'string' && track.extra.hash.trim()
              ? track.extra.hash.trim()
              : track.rawId;
          const raw = await sandbox.invokeRequest<any>({
            source: track.platform,
            action: 'lyric',
            info: {
              musicInfo: {
                ...(track.extra || {}),
                // M12：保留 QQ 数字 songid（extra.id），不再被 songmid/rawId 覆写
                id: extraId,
                songmid: extraSongmid,
                hash: extraHash,
                name: track.title,
                singer: track.artist,
              },
            },
          });
          let lxBundle: FetchedLyricBundle | null = null;
          if (typeof raw === 'string' && raw.trim()) lxBundle = { main: raw.trim() };
          else if (raw && typeof raw.lyric === 'string' && raw.lyric.trim()) {
            const tr = typeof raw.tlyric === 'string' ? cleanUsableTranslationLrc(raw.tlyric) : undefined;
            lxBundle = { main: raw.lyric.trim(), translation: tr };
          }
          if (lxBundle) {
            const enriched = await finalizeWithBilingual(lxBundle, null);
            if (enriched?.main) return enriched;
          }
        } catch {
          // fall through to platform lyric
        }
      }
    } else if (!source && track.platform === 'custom' && !opts.allowPublicFallback) {
      return { main: '' };
    }

    if (signal?.aborted) return { main: '' };
    const durationMs = track.durationSec ? Math.round(track.durationSec * 1000) : 0;
    const kwKeyword = `${track.artist && track.artist !== '未知艺人' ? `${track.artist} - ` : ''}${track.title}`.trim();
    let triedDirect: { platform: 'wy' | 'tx'; rawId: string } | null = null;
    let primary: FetchedLyricBundle | null = null;

    if (track.platform === 'kw') {
      primary = await fetchKuwoLyric(track.rawId, signal);
    } else if (track.platform === 'wy') {
      triedDirect = { platform: 'wy', rawId: track.rawId };
      primary = await fetchNeteaseLyric(track.rawId, signal);
    } else if (track.platform === 'kg') {
      const hash = String(track.extra?.hash || track.rawId || '');
      primary = await fetchKugouLyric({ hash, keyword: kwKeyword, durationMs }, signal);
    } else if (track.platform === 'tx') {
      const songmid = String(track.extra?.songmid || track.rawId || '');
      triedDirect = { platform: 'tx', rawId: songmid };
      primary = await fetchQqLyric(songmid, signal);
    } else if (track.platform === 'mg') {
      const lrcUrl = typeof track.extra?.lrcUrl === 'string' ? normalizeMusicHttpsUrl(track.extra.lrcUrl) : null;
      if (lrcUrl) {
        try {
          const res = await musicHttpRequest({ url: lrcUrl, timeoutMs: 8000, signal });
          if (res.statusCode >= 200 && res.statusCode < 300 && res.body.trim()) {
            primary = { main: res.body.trim() };
          }
        } catch {
          // fall through
        }
      }
    }

    if (signal?.aborted) return { main: '' };
    if (primary?.main) {
      const enriched = await finalizeWithBilingual(primary, triedDirect);
      if (enriched?.main) return enriched;
    }

    // 主平台未拿到歌词时，先尝试网易云/QQ 官方双语词库，再依次回退酷狗与 LRCLIB
    if (allowCrossBilingual && !signal?.aborted) {
      const cross = await runCrossBilingualOnce(triedDirect);
      if (cross?.main) return cross;
    }

    if (signal?.aborted) return { main: '' };
    const kgFallback = await fetchKugouLyric({ keyword: kwKeyword, durationMs }, signal);
    if (kgFallback?.main) {
      const enriched = await finalizeWithBilingual(kgFallback, triedDirect);
      if (enriched?.main) return enriched;
    }

    if (signal?.aborted) return { main: '' };
    const lrcLibFallback = await fetchLrclibFallback(track.title, track.artist, signal);
    if (lrcLibFallback?.main) {
      const enriched = await finalizeWithBilingual(lrcLibFallback, triedDirect);
      if (enriched?.main) return enriched;
    }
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
