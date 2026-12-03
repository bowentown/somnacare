import { getOrBootLxSandbox } from './lxSandboxRunner';
import { musicHttpRequest, normalizeMusicHttpsUrl } from './nativeMusicBridge';
import {
  buildQualityFallbackOrder,
  buildSubsonicAuthParams,
  fillUrlTemplate,
  getSupportedQualities,
  inferExtFromUrl,
  md5Hex,
  normalizeTrackList,
  searchPublicMetadataForPlatform,
} from './platformSearch';
import {
  decodeBase64Utf8,
  decodeHtmlEntities,
  fetchTrackLyric,
  fetchTrackLyricBundle,
  formatKuwoLrclistToLrc,
  type FetchLyricOptions,
} from './lyricFetchers';
import type { LxPlatformCode, MusicQuality, MusicSourceConfig, MusicTrack } from './types';

export {
  buildQualityFallbackOrder,
  decodeBase64Utf8,
  decodeHtmlEntities,
  fetchTrackLyric,
  fetchTrackLyricBundle,
  fillUrlTemplate,
  formatKuwoLrclistToLrc,
  getSupportedQualities,
  md5Hex,
  type FetchLyricOptions,
};

export interface ResolvedAudioStream {
  url: string;
  headers?: Record<string, string>;
  quality: MusicQuality;
  ext: string;
}

/** 统一曲目搜索入口（支持洛雪脚本 / Subsonic / 自定义 HTTP 接口） */
export async function searchTracks(
  source: MusicSourceConfig,
  query: string,
  platform?: LxPlatformCode,
): Promise<MusicTrack[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  if (source.kind === 'subsonic') {
    const base = normalizeMusicHttpsUrl(source.serverUrl || '');
    if (!base) throw new Error('Subsonic 服务器地址需为有效 HTTPS 地址');
    const cleanBase = base.replace(/\/+$/, '');
    const params = buildSubsonicAuthParams(source);
    params.set('query', trimmed);
    params.set('songCount', '25');
    params.set('albumCount', '0');
    params.set('artistCount', '0');
    const res = await musicHttpRequest({ url: `${cleanBase}/rest/search3.view?${params.toString()}` });
    const json = JSON.parse(res.body);
    const resp = json?.['subsonic-response'];
    if (resp?.status === 'failed') {
      throw new Error(resp?.error?.message || 'Subsonic 鉴权或查询失败');
    }
    const songs: any[] = resp?.searchResult3?.song || [];
    return songs.map((s) => {
      const rawId = String(s.id);
      // 安全边界（R04）：绝不把含用户名/salt/md5(password+salt) 的签权 URL 写入 Track 对象，
      // 防止收藏与 JSON 备份携带可重放凭据；播放时由 resolveTrackStream 实时签名。
      return {
        id: `${source.id}:custom:${rawId}`,
        rawId,
        sourceId: source.id,
        platform: 'custom',
        title: String(s.title || '未知曲目'),
        artist: String(s.artist || '未知艺人'),
        album: s.album ? String(s.album) : undefined,
        durationSec: s.duration ? Number(s.duration) : undefined,
        extra: s.coverArt ? { coverArt: String(s.coverArt) } : undefined,
      };
    });
  }

  if (source.kind === 'custom_http') {
    if (!source.searchUrlTemplate) throw new Error('请先配置自定义搜索接口模板 URL');
    const url = fillUrlTemplate(source.searchUrlTemplate, {
      query: trimmed,
      platform: platform || 'custom',
    });
    const headers: Record<string, string> = {};
    if (source.authHeader) headers.Authorization = source.authHeader;
    const res = await musicHttpRequest({ url, headers });
    const json = JSON.parse(res.body);
    const list: unknown[] = Array.isArray(json)
      ? json
      : Array.isArray(json?.data)
        ? json.data
        : Array.isArray(json?.list)
          ? json.list
          : Array.isArray(json?.songs)
            ? json.songs
            : Array.isArray(json?.result?.songs)
              ? json.result.songs
              : [];
    return normalizeTrackList(list, source.id, 'custom');
  }

  // lx_script 模式
  if (!source.scriptCode) throw new Error('洛雪音源脚本内容为空');
  const declaredKeys = Object.keys(source.lxSources || {}) as LxPlatformCode[];
  const targetPlatform: LxPlatformCode = platform && declaredKeys.includes(platform)
    ? platform
    : declaredKeys[0] || 'wy';

  if (source.customSearchUrl) {
    const url = fillUrlTemplate(source.customSearchUrl, { query: trimmed, platform: targetPlatform });
    const res = await musicHttpRequest({ url });
    const json = JSON.parse(res.body);
    const list = Array.isArray(json) ? json : json?.data || json?.list || json?.songs || [];
    if (Array.isArray(list)) return normalizeTrackList(list, source.id, targetPlatform);
  }

  const declaredMeta = source.lxSources?.[targetPlatform];
  if (declaredMeta?.actions?.includes('search')) {
    const sandbox = await getOrBootLxSandbox(source.id, source.scriptCode);
    const raw = await sandbox.invokeRequest<any>({
      source: targetPlatform,
      action: 'search',
      info: { keyword: trimmed, page: 1, limit: 20 },
    });
    const list = Array.isArray(raw) ? raw : raw?.list || raw?.data || [];
    if (Array.isArray(list)) return normalizeTrackList(list, source.id, targetPlatform);
  }

  return searchPublicMetadataForPlatform(trimmed, source.id, targetPlatform);
}

/** 解析可播放音频流地址（带音质自动降级） */
export async function resolveTrackStream(
  source: MusicSourceConfig,
  track: MusicTrack,
  preferredQuality: MusicQuality,
): Promise<ResolvedAudioStream> {
  if (source.kind === 'subsonic') {
    const base = normalizeMusicHttpsUrl(source.serverUrl || '');
    if (!base) throw new Error('Subsonic 服务器地址无效');
    const cleanBase = base.replace(/\/+$/, '');
    const params = buildSubsonicAuthParams(source);
    params.set('id', track.rawId);
    if (preferredQuality === '128k') {
      params.set('maxBitRate', '128');
      params.set('format', 'mp3');
    } else if (preferredQuality === '320k') {
      params.set('maxBitRate', '320');
      params.set('format', 'mp3');
    }
    const url = `${cleanBase}/rest/stream.view?${params.toString()}`;
    return {
      url,
      quality: preferredQuality,
      ext: preferredQuality === 'flac' ? 'flac' : 'mp3',
    };
  }

  if (source.kind === 'custom_http') {
    if (track.directUrl) {
      const safe = normalizeMusicHttpsUrl(track.directUrl);
      if (safe) {
        return {
          url: safe,
          headers: source.authHeader ? { Authorization: source.authHeader } : undefined,
          quality: preferredQuality,
          ext: inferExtFromUrl(safe, preferredQuality),
        };
      }
    }
    if (!source.playUrlTemplate) throw new Error('请配置自定义播放解析模板 URL');
    const endpoint = fillUrlTemplate(source.playUrlTemplate, {
      id: track.rawId,
      quality: preferredQuality,
      platform: track.platform,
    });
    const headers: Record<string, string> = {};
    if (source.authHeader) headers.Authorization = source.authHeader;
    const res = await musicHttpRequest({ url: endpoint, headers });
    let resolvedUrl = '';
    try {
      const json = JSON.parse(res.body);
      resolvedUrl = String(json?.url ?? json?.data?.url ?? json?.playUrl ?? '');
    } catch {
      resolvedUrl = res.body.trim();
    }
    const safe = normalizeMusicHttpsUrl(resolvedUrl);
    if (!safe) throw new Error('自定义接口未返回合法 HTTPS 音频链接');
    return {
      url: safe,
      headers: source.authHeader ? { Authorization: source.authHeader } : undefined,
      quality: preferredQuality,
      ext: inferExtFromUrl(safe, preferredQuality),
    };
  }

  // lx_script：通过隔离沙箱调用 action: 'musicUrl'，音质逐级回退
  if (!source.scriptCode) throw new Error('洛雪音源脚本缺失');
  const sandbox = await getOrBootLxSandbox(source.id, source.scriptCode);
  const supported = getSupportedQualities(source, track.platform);
  const order = buildQualityFallbackOrder(preferredQuality, supported);

  let lastErr = '音源未能解析播放链接';
  for (const q of order) {
    try {
      const result = await sandbox.invokeRequest<unknown>({
        source: track.platform,
        action: 'musicUrl',
        info: {
          type: q,
          musicInfo: {
            ...(track.extra || {}),
            id: track.rawId,
            songmid: track.extra?.songmid ?? track.rawId,
            hash: track.extra?.hash ?? track.rawId,
            name: track.title,
            singer: track.artist,
            albumName: track.album || '',
          },
        },
      });
      const urlStr =
        typeof result === 'string'
          ? result
          : result && typeof result === 'object' && typeof (result as any).url === 'string'
            ? String((result as any).url)
            : '';
      const safe = normalizeMusicHttpsUrl(urlStr);
      if (safe) {
        const hdrs =
          result && typeof result === 'object' && (result as any).headers && typeof (result as any).headers === 'object'
            ? ((result as any).headers as Record<string, string>)
            : undefined;
        return {
          url: safe,
          headers: hdrs,
          quality: q,
          ext: inferExtFromUrl(safe, q),
        };
      }
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
    }
  }
  throw new Error(lastErr);
}
