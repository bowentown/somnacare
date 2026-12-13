import { createStore } from '../../../shared/store/createStore';
import { registerBackupSlice } from '../../../shared/storage/registry';
import { isStoragePersistFrozen } from '../../../shared/storage/persistGuard';
import { buildTrackDedupeKey } from './musicFormatters';
import type {
  DesktopLyricConfig,
  LoopMode,
  LxPlatformCode,
  MusicLoadFault,
  MusicQuality,
  MusicSourceConfig,
  MusicStoreState,
  MusicTrack,
} from './types';

export const MUSIC_STORAGE_KEY = 'somnacare_music_state_v1';
export const MAX_RECENT_TRACKS = 50;

export const DEFAULT_DESKTOP_LYRIC_CONFIG: DesktopLyricConfig = {
  enabled: false,
  locked: false,
  twoLines: true,
  style: 'stroke',
  fontSp: 17,
};

// 所有在冷启动 loadPersisted() 中间接引用的常量与纯函数必须声明在 loadPersisted() 之前，
// 防止模块顶层同步初始化触发 TDZ / Rollup var 提升未定义（曾导致每次覆盖更新冷启动误清空歌单与音源）。
const VALID_PLATFORMS = new Set<LxPlatformCode>(['wy', 'kw', 'tx', 'kg', 'mg', 'custom']);
const VALID_SOURCE_KINDS = new Set(['lx_script', 'subsonic', 'custom_http']);
const CREDENTIAL_PARAM_KEY_RE =
  /(?:^(?:t|s|u|p|sid|sig|sign|jwt|pwd|key|auth|token|cookie|policy|expires)$|token|pass|secret|auth|apikey|api_?key|signature|credential|cookie|accesskey|x-amz-)/i;

/** 仅允许导出到备份的白名单非敏感曲目扩展字段（M03：杜绝任意嵌套对象/未知令牌字段穿透备份） */
const SAFE_TRACK_EXTRA_KEYS = new Set([
  'id',
  'songmid',
  'strMediaMid',
  'hash',
  'copyrightId',
  'albumId',
  'albumMid',
  'name',
  'singer',
  'albumName',
  'coverArt',
  'lrcUrl',
]);

const SAFE_TEMPLATE_LITERAL_QUERY_KEYS = new Set([
  'limit',
  'page',
  'size',
  'count',
  'offset',
  'format',
  'type',
  'lang',
  'platform',
  'quality',
  'br',
]);

interface PersistedMusicData {
  sources: MusicSourceConfig[];
  activeSourceId: string | null;
  favorites: MusicTrack[];
  recentTracks?: MusicTrack[];
  quality: MusicQuality;
  loopMode: LoopMode;
  autoCacheEnabled?: boolean;
  showTranslation?: boolean;
  desktopLyric?: DesktopLyricConfig;
}

interface LoadedMusicPersisted {
  data: Required<PersistedMusicData>;
  loadFault: MusicLoadFault | null;
}

export function sanitizeDesktopLyricConfig(raw: unknown): DesktopLyricConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_DESKTOP_LYRIC_CONFIG };
  const o = raw as Partial<DesktopLyricConfig>;
  const fontSp =
    typeof o.fontSp === 'number' && Number.isFinite(o.fontSp)
      ? Math.max(14, Math.min(22, Math.round(o.fontSp)))
      : DEFAULT_DESKTOP_LYRIC_CONFIG.fontSp;
  return {
    enabled: Boolean(o.enabled),
    locked: Boolean(o.locked),
    twoLines: o.twoLines === undefined ? true : Boolean(o.twoLines),
    style: o.style === 'capsule' ? 'capsule' : 'stroke',
    fontSp,
  };
}

function isOptionalString(v: unknown): boolean {
  return v === undefined || v === null || typeof v === 'string';
}

/** 剥离可能包含私服 userinfo、鉴权参数或签名参数的 URL，防止收藏或备份泄露可重放凭据（R04 / M03） */
function stripCredentialUrl(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
  if (parsed.username || parsed.password) return undefined;
  for (const [k] of parsed.searchParams.entries()) {
    if (CREDENTIAL_PARAM_KEY_RE.test(k)) return undefined;
  }
  parsed.hash = '';
  return parsed.toString();
}

/**
 * 脱敏音源 URL / URL 模板供备份导出（R2）：
 * - 始终剥离 URL 内嵌 user:pass@ 凭据与 #fragment；
 * - Subsonic serverUrl 剥离全部 query 参数（只保留 origin + pathname）；
 * - custom_http 模板采用严格白名单：只保留含 `{占位符}` 的查询参数，或极少数无敏感语义的结构参数
 *   （limit/page/format/type 等短值），其余所有字面量查询参数（无论命名为何，如 token/key/sig/自定义名）一律剥离。
 */
function sanitizeSourceUrlForBackup(rawUrl: string | undefined, allowTemplateQuery: boolean): string | undefined {
  if (typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  const placeholders: string[] = [];
  const encoded = trimmed.replace(/\{[^}]+\}/g, (m) => {
    const token = `__SMNCR_PH_${placeholders.length}__`;
    placeholders.push(m);
    return token;
  });
  let parsed: URL;
  try {
    parsed = new URL(encoded);
  } catch {
    return undefined;
  }
  parsed.username = '';
  parsed.password = '';
  parsed.hash = '';
  if (!allowTemplateQuery) {
    parsed.search = '';
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`;
  }
  const kept = new URLSearchParams();
  for (const [k, v] of parsed.searchParams.entries()) {
    const hasPlaceholder = /__SMNCR_PH_\d+__/.test(v);
    const lowerK = k.toLowerCase();
    const isSafeLiteral =
      SAFE_TEMPLATE_LITERAL_QUERY_KEYS.has(lowerK) &&
      v.length > 0 &&
      v.length <= 24 &&
      !/^[a-f0-9]{16,}$/i.test(v);
    if (hasPlaceholder || isSafeLiteral) {
      kept.append(k, v);
    }
  }
  const qs = kept.toString();
  const base = `${parsed.origin}${parsed.pathname}${qs ? `?${qs}` : ''}`;
  return base.replace(/__SMNCR_PH_(\d+)__/g, (_, idx) => placeholders[Number(idx)] ?? '');
}

/** 归一化音源端点身份（origin + pathname，不含查询串与凭据），用于 R1 凭据复用身份校验 */
function normalizeEndpointIdentity(rawUrl: string | undefined): string | null {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  const encoded = rawUrl.trim().replace(/\{[^}]+\}/g, 'placeholder');
  try {
    const u = new URL(encoded);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const cleanPath = u.pathname.replace(/\/+$/, '');
    return `${u.origin.toLowerCase()}${cleanPath}`;
  } catch {
    return null;
  }
}

/**
 * R1 严格凭据绑定校验：只有音源类型、账号及全部端点身份（origin + pathname）与本机原配置完全一致时，
 * 才允许复用本机保留的 password / authHeader；若备份修改了主机/路径或新增了未授权端点，必须清空凭据。
 */
function canReuseLocalCredentials(localSrc: MusicSourceConfig | undefined, incomingSrc: MusicSourceConfig): boolean {
  if (!localSrc || localSrc.kind !== incomingSrc.kind) return false;
  if (incomingSrc.kind === 'subsonic') {
    const localEp = normalizeEndpointIdentity(localSrc.serverUrl);
    const incEp = normalizeEndpointIdentity(incomingSrc.serverUrl);
    const localUser = (localSrc.username ?? '').trim();
    const incUser = (incomingSrc.username ?? '').trim();
    return Boolean(localEp && incEp && localEp === incEp && localUser && localUser === incUser);
  }
  if (incomingSrc.kind === 'custom_http') {
    const localSearch = normalizeEndpointIdentity(localSrc.searchUrlTemplate);
    const incSearch = normalizeEndpointIdentity(incomingSrc.searchUrlTemplate);
    if (!localSearch || !incSearch || localSearch !== incSearch) return false;

    const matchOptionalEndpoint = (localUrl: string | undefined, incUrl: string | undefined): boolean => {
      if (!incUrl || !incUrl.trim()) return true;
      const lEp = normalizeEndpointIdentity(localUrl);
      const iEp = normalizeEndpointIdentity(incUrl);
      return Boolean(lEp && iEp && lEp === iEp);
    };
    return (
      matchOptionalEndpoint(localSrc.playUrlTemplate, incomingSrc.playUrlTemplate) &&
      matchOptionalEndpoint(localSrc.lyricUrlTemplate, incomingSrc.lyricUrlTemplate)
    );
  }
  return false;
}

/** 备份导出白名单：剔除 directUrl、任何含 userinfo/鉴权/签名参数的链接，以及非白名单/嵌套 extra 字段（M03 / M15） */
export function sanitizeTrackForBackup(track: MusicTrack): MusicTrack {
  const safe: MusicTrack = {
    id: track.id,
    rawId: track.rawId,
    sourceId: track.sourceId,
    ...(track.sourceKind ? { sourceKind: track.sourceKind } : {}),
    platform: track.platform,
    title: track.title,
    artist: track.artist,
  };
  if (typeof track.album === 'string' && track.album.trim()) {
    safe.album = track.album;
  }
  if (typeof track.durationSec === 'number' && Number.isFinite(track.durationSec) && track.durationSec > 0) {
    safe.durationSec = track.durationSec;
  }
  if (typeof track.addedAt === 'number' && Number.isFinite(track.addedAt)) {
    safe.addedAt = track.addedAt;
  }
  const safeCover = stripCredentialUrl(track.coverUrl);
  if (safeCover) safe.coverUrl = safeCover;
  if (track.extra && typeof track.extra === 'object' && !Array.isArray(track.extra)) {
    const cleanExtra: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(track.extra)) {
      if (!SAFE_TRACK_EXTRA_KEYS.has(k)) continue;
      if (typeof v === 'number' && Number.isFinite(v)) {
        cleanExtra[k] = v;
      } else if (typeof v === 'string') {
        const trimmedVal = v.trim();
        if (!trimmedVal) continue;
        if (k === 'lrcUrl' || /^https?:\/\//i.test(trimmedVal)) {
          const safeUrl = stripCredentialUrl(trimmedVal);
          if (safeUrl) cleanExtra[k] = safeUrl;
        } else {
          cleanExtra[k] = trimmedVal;
        }
      }
    }
    if (Object.keys(cleanExtra).length > 0) safe.extra = cleanExtra;
  }
  return safe;
}

function isValidSource(v: unknown): v is MusicSourceConfig {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  if (
    typeof o.id !== 'string' ||
    !o.id.trim() ||
    typeof o.name !== 'string' ||
    !o.name.trim() ||
    (o.kind !== 'lx_script' && o.kind !== 'subsonic' && o.kind !== 'custom_http')
  ) {
    return false;
  }
  return (
    isOptionalString(o.description) &&
    isOptionalString(o.version) &&
    isOptionalString(o.author) &&
    isOptionalString(o.scriptCode) &&
    isOptionalString(o.scriptUrl) &&
    isOptionalString(o.customSearchUrl) &&
    isOptionalString(o.serverUrl) &&
    isOptionalString(o.username) &&
    isOptionalString(o.password) &&
    isOptionalString(o.searchUrlTemplate) &&
    isOptionalString(o.playUrlTemplate) &&
    isOptionalString(o.lyricUrlTemplate) &&
    isOptionalString(o.authHeader)
  );
}

function normalizeLoadedSource(src: MusicSourceConfig): MusicSourceConfig {
  const out: MusicSourceConfig = { ...src };
  const optStrKeys: Array<keyof MusicSourceConfig> = [
    'description',
    'version',
    'author',
    'scriptCode',
    'scriptUrl',
    'customSearchUrl',
    'serverUrl',
    'username',
    'password',
    'searchUrlTemplate',
    'playUrlTemplate',
    'lyricUrlTemplate',
    'authHeader',
  ];
  for (const k of optStrKeys) {
    if (out[k] === null) {
      delete out[k];
    }
  }
  return out;
}

/** M15 严格曲目 Schema 校验：拒收缺失 platform 或非字符串 album/coverUrl 等畸形字段，同时兼容旧版持久化中可能出现的 null 可选字段 */
function isValidTrack(v: unknown): v is MusicTrack {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  if (
    typeof o.id !== 'string' ||
    !o.id.trim() ||
    typeof o.rawId !== 'string' ||
    !o.rawId.trim() ||
    typeof o.sourceId !== 'string' ||
    !o.sourceId.trim() ||
    typeof o.title !== 'string' ||
    !o.title.trim() ||
    typeof o.artist !== 'string'
  ) {
    return false;
  }
  if (typeof o.platform !== 'string' || !VALID_PLATFORMS.has(o.platform as LxPlatformCode)) {
    return false;
  }
  if (
    o.sourceKind !== undefined &&
    o.sourceKind !== null &&
    (typeof o.sourceKind !== 'string' || !VALID_SOURCE_KINDS.has(o.sourceKind))
  ) {
    return false;
  }
  if (o.album !== undefined && o.album !== null && typeof o.album !== 'string') return false;
  if (o.coverUrl !== undefined && o.coverUrl !== null && typeof o.coverUrl !== 'string') return false;
  if (o.directUrl !== undefined && o.directUrl !== null && typeof o.directUrl !== 'string') return false;
  if (
    o.durationSec !== undefined &&
    o.durationSec !== null &&
    (typeof o.durationSec !== 'number' || !Number.isFinite(o.durationSec))
  ) {
    return false;
  }
  if (
    o.addedAt !== undefined &&
    o.addedAt !== null &&
    (typeof o.addedAt !== 'number' || !Number.isFinite(o.addedAt))
  ) {
    return false;
  }
  if (
    o.extra !== undefined &&
    o.extra !== null &&
    (typeof o.extra !== 'object' || Array.isArray(o.extra))
  ) {
    return false;
  }
  return true;
}

function normalizeLoadedTrack(track: MusicTrack): MusicTrack {
  const safe = sanitizeTrackForBackup(track);
  const safeDirect = stripCredentialUrl(track.directUrl);
  if (safeDirect) safe.directUrl = safeDirect;
  return safe;
}

/** 逐条容错加载列表：单条异常绝不连带清空其余有效曲目或音源 */
function loadSafeList<T>(
  rawList: unknown,
  validate: (item: unknown) => item is T,
  normalize: (item: T) => T,
  limit?: number,
): T[] {
  if (!Array.isArray(rawList)) return [];
  const out: T[] = [];
  for (const item of rawList) {
    if (limit !== undefined && out.length >= limit) break;
    try {
      if (validate(item)) {
        out.push(normalize(item));
      }
    } catch {
      /* 跳过单条不可规范化脏项，不影响其余有效数据 */
    }
  }
  return out;
}

function createEmptyPersistedData(): Required<PersistedMusicData> {
  return {
    sources: [],
    activeSourceId: null,
    favorites: [],
    recentTracks: [],
    quality: '320k',
    loopMode: 'list',
    autoCacheEnabled: true,
    showTranslation: true,
    desktopLyric: { ...DEFAULT_DESKTOP_LYRIC_CONFIG },
  };
}

function loadPersisted(): LoadedMusicPersisted {
  const empty = createEmptyPersistedData();
  if (typeof localStorage === 'undefined') {
    return { data: empty, loadFault: null };
  }
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(MUSIC_STORAGE_KEY);
  } catch {
    return {
      data: empty,
      loadFault: {
        kind: 'read-error',
        message: '本地音乐数据读取失败，已进入只读保护（原歌单与音源未被覆写），请点「重试加载」或重启应用。',
      },
    };
  }
  if (raw === null) {
    return { data: empty, loadFault: null };
  }
  if (!raw.trim()) {
    return {
      data: empty,
      loadFault: {
        kind: 'corrupted',
        message: '本地音乐数据内容为空或损坏，已进入只读保护（原数据未被覆写），可重试加载或从全量备份恢复。',
      },
    };
  }
  let parsed: Partial<PersistedMusicData>;
  try {
    const obj: unknown = JSON.parse(raw);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return {
        data: empty,
        loadFault: {
          kind: 'corrupted',
          message: '本地音乐数据格式异常，已进入只读保护（原数据未被覆写），可重试加载或从全量备份恢复。',
        },
      };
    }
    parsed = obj as Partial<PersistedMusicData>;
  } catch {
    return {
      data: empty,
      loadFault: {
        kind: 'corrupted',
        message: '本地音乐数据 JSON 解析失败，已进入只读保护（原数据未被覆写），可重试加载或从全量备份恢复。',
      },
    };
  }

  const sources = loadSafeList(parsed.sources, isValidSource, normalizeLoadedSource);
  const favorites = loadSafeList(parsed.favorites, isValidTrack, normalizeLoadedTrack);
  const recentTracks = loadSafeList(parsed.recentTracks, isValidTrack, normalizeLoadedTrack, MAX_RECENT_TRACKS);
  const activeSourceId =
    typeof parsed.activeSourceId === 'string' && sources.some((s) => s.id === parsed.activeSourceId)
      ? parsed.activeSourceId
      : sources[0]?.id ?? null;
  const quality: MusicQuality =
    parsed.quality === '128k' || parsed.quality === '320k' || parsed.quality === 'flac'
      ? parsed.quality
      : '320k';
  const loopMode: LoopMode =
    parsed.loopMode === 'list' || parsed.loopMode === 'single' || parsed.loopMode === 'shuffle'
      ? parsed.loopMode
      : 'list';
  const autoCacheEnabled = parsed.autoCacheEnabled === undefined ? true : Boolean(parsed.autoCacheEnabled);
  const showTranslation = parsed.showTranslation === undefined ? true : Boolean(parsed.showTranslation);
  const desktopLyric = sanitizeDesktopLyricConfig(parsed.desktopLyric);
  return {
    data: {
      sources,
      activeSourceId,
      favorites,
      recentTracks,
      quality,
      loopMode,
      autoCacheEnabled,
      showTranslation,
      desktopLyric,
    },
    loadFault: null,
  };
}

function persistMusicStateStrict(state: MusicStoreState): void {
  if (typeof localStorage === 'undefined') return;
  const payload: PersistedMusicData = {
    sources: state.sources,
    activeSourceId: state.activeSourceId,
    favorites: state.favorites,
    recentTracks: state.recentTracks,
    quality: state.quality,
    loopMode: state.loopMode,
    autoCacheEnabled: state.autoCacheEnabled,
    showTranslation: state.showTranslation,
    desktopLyric: state.desktopLyric,
  };
  localStorage.setItem(MUSIC_STORAGE_KEY, JSON.stringify(payload));
}

/** M04 + 只读保护：写盘返回真实成功/失败结果；当 loadFault 激活时硬拒绝覆写原盘，防止空态覆盖未恢复的歌单与音源 */
function tryPersistMusicState(state: MusicStoreState): boolean {
  if (isStoragePersistFrozen()) return true;
  if (state.loadFault) return false;
  try {
    persistMusicStateStrict(state);
    return true;
  } catch {
    return false;
  }
}

function persistMusicState(state: MusicStoreState): void {
  tryPersistMusicState(state);
}

const initialLoaded = loadPersisted();
const persisted = initialLoaded.data;

const initialMusicState: MusicStoreState = {
  sources: persisted.sources,
  activeSourceId: persisted.activeSourceId,
  favorites: persisted.favorites,
  recentTracks: persisted.recentTracks,
  queue: persisted.favorites,
  currentTrack: null,
  status: 'idle',
  positionMs: 0,
  durationMs: 0,
  quality: persisted.quality,
  loopMode: persisted.loopMode,
  autoCacheEnabled: persisted.autoCacheEnabled,
  sleepTimerEndAt: null,
  sleepTimerMinutes: null,
  lyrics: [],
  lyricsLoading: false,
  lyricOffsetMs: 0,
  showTranslation: persisted.showTranslation,
  desktopLyric: persisted.desktopLyric,
  errorMessage: null,
  engineDiagnostic: null,
  cachedMap: {},
  cachingIds: {},
  batchCacheProgress: null,
  playerSheetOpen: false,
  queueSheetOpen: false,
  desktopLyricSheetOpen: false,
  miniDismissed: false,
  loadFault: initialLoaded.loadFault,
};

export const musicStore = createStore<MusicStoreState>(initialMusicState);
export const useMusicStore = musicStore.useStore;

/** 重新尝试从本地存储加载音乐配置与收藏歌单（供只读保护卡片触发或恢复后刷新） */
export function retryLoadMusicStore(): boolean {
  const reloaded = loadPersisted();
  const prev = musicStore.getState();
  musicStore.setState({
    sources: reloaded.data.sources,
    activeSourceId: reloaded.data.activeSourceId,
    favorites: reloaded.data.favorites,
    recentTracks: reloaded.data.recentTracks,
    queue: prev.currentTrack === null ? reloaded.data.favorites : prev.queue,
    quality: reloaded.data.quality,
    loopMode: reloaded.data.loopMode,
    autoCacheEnabled: reloaded.data.autoCacheEnabled,
    showTranslation: reloaded.data.showTranslation,
    desktopLyric: reloaded.data.desktopLyric,
    loadFault: reloaded.loadFault,
  });
  return reloaded.loadFault === null;
}

export function addOrUpdateSource(src: MusicSourceConfig): boolean {
  const prev = musicStore.getState();
  const idx = prev.sources.findIndex((s) => s.id === src.id);
  const sources = idx >= 0
    ? prev.sources.map((s, i) => (i === idx ? src : s))
    : [src, ...prev.sources];
  const next: MusicStoreState = {
    ...prev,
    sources,
    activeSourceId: src.id,
  };
  if (!tryPersistMusicState(next)) return false;
  musicStore.setState(next);
  return true;
}

export function removeSource(id: string): boolean {
  const prev = musicStore.getState();
  const removed = prev.sources.find((s) => s.id === id);
  const sources = prev.sources.filter((s) => s.id !== id);
  const activeSourceId =
    prev.activeSourceId === id ? (sources[0]?.id ?? null) : prev.activeSourceId;
  // F02/F14：删除音源前把原始 sourceKind 固化到仍引用该源的曲目上，避免私有曲目失源后误判为公开曲目
  const stampKind = (t: MusicTrack): MusicTrack =>
    removed && t.sourceId === id && !t.sourceKind ? { ...t, sourceKind: removed.kind } : t;
  const favorites = removed ? prev.favorites.map(stampKind) : prev.favorites;
  const recentTracks = removed ? prev.recentTracks.map(stampKind) : prev.recentTracks;
  const queue = removed ? prev.queue.map(stampKind) : prev.queue;
  const currentTrack = removed && prev.currentTrack ? stampKind(prev.currentTrack) : prev.currentTrack;
  const next: MusicStoreState = {
    ...prev,
    sources,
    activeSourceId,
    favorites,
    recentTracks,
    queue,
    currentTrack,
  };
  if (!tryPersistMusicState(next)) return false;
  musicStore.setState(next);
  return true;
}

/** 判定曲目是否属于私有曲库（Subsonic / 自定义 HTTP），删除音源配置后私有属性仍不可丢失 */
export function isPrivateMusicTrack(track: MusicTrack, source?: MusicSourceConfig): boolean {
  if (source?.kind === 'subsonic' || source?.kind === 'custom_http') return true;
  if (track.sourceKind === 'subsonic' || track.sourceKind === 'custom_http') return true;
  return track.platform === 'custom';
}

/**
 * 严格按来源绑定解析曲目音源（F02）：
 * - 命中精确 sourceId 直接返回；
 * - 私有曲库来源缺失时绝不自动改绑到其他私服或公共 LX 源，直接返回 undefined；
 * - 公开平台/导入歌单曲目仅允许回退到 lx_script，绝不跨类型回退到私服。
 */
export function resolveBoundSourceForTrack(
  sources: MusicSourceConfig[],
  activeSourceId: string | null,
  track: MusicTrack,
): MusicSourceConfig | undefined {
  const exact = sources.find((s) => s.id === track.sourceId);
  if (exact) return exact;
  if (isPrivateMusicTrack(track)) return undefined;
  const active = sources.find((s) => s.id === activeSourceId);
  if (active?.kind === 'lx_script') return active;
  return sources.find((s) => s.kind === 'lx_script');
}

export function setActiveSource(id: string): boolean {
  const prev = musicStore.getState();
  if (!prev.sources.some((s) => s.id === id)) return false;
  const next: MusicStoreState = { ...prev, activeSourceId: id };
  if (!tryPersistMusicState(next)) return false;
  musicStore.setState(next);
  return true;
}

/** M04 先写盘后提交的收藏切换（返回 ok 供 UI 判断写盘是否真实成功） */
export function toggleFavoriteTrackSafe(track: MusicTrack): { ok: boolean; added: boolean } {
  const cleanTrack: MusicTrack = {
    ...sanitizeTrackForBackup(track),
    directUrl: stripCredentialUrl(track.directUrl),
  };
  const prev = musicStore.getState();
  const exists = prev.favorites.some((f) => f.id === cleanTrack.id);
  const favorites = exists
    ? prev.favorites.filter((f) => f.id !== cleanTrack.id)
    : [{ ...cleanTrack, addedAt: Date.now() }, ...prev.favorites];
  const next: MusicStoreState = { ...prev, favorites };
  if (!tryPersistMusicState(next)) {
    return { ok: false, added: exists };
  }
  musicStore.setState(next);
  return { ok: true, added: !exists };
}

export function toggleFavoriteTrack(track: MusicTrack): boolean {
  const res = toggleFavoriteTrackSafe(track);
  return res.ok ? res.added : false;
}

export function isFavoriteTrack(trackId: string): boolean {
  return musicStore.getState().favorites.some((f) => f.id === trackId);
}

/** 批量导入外部歌单曲目至「我的收藏」（先严格写盘再提交内存，返回 ok 供 UI 判断写盘是否成功） */
export function importFavoriteTracksSafe(
  tracks: MusicTrack[],
): { added: number; skipped: number; ok: boolean } {
  if (!Array.isArray(tracks) || tracks.length === 0) return { added: 0, skipped: 0, ok: true };

  const prev = musicStore.getState();
  const idSet = new Set(prev.favorites.map((f) => f.id));
  const keySet = new Set(prev.favorites.map((f) => buildTrackDedupeKey(f.title, f.artist)));
  const incoming: MusicTrack[] = [];
  let skipped = 0;
  const now = Date.now();

  for (let i = 0; i < tracks.length; i += 1) {
    const raw = tracks[i];
    if (!raw || !raw.id || !raw.title) continue;
    const key = buildTrackDedupeKey(raw.title, raw.artist);
    if (idSet.has(raw.id) || (key !== '|' && keySet.has(key))) {
      skipped += 1;
      continue;
    }
    idSet.add(raw.id);
    if (key !== '|') keySet.add(key);
    incoming.push({
      ...sanitizeTrackForBackup(raw),
      directUrl: stripCredentialUrl(raw.directUrl),
      addedAt: now - i,
    });
  }

  const added = incoming.length;
  if (added === 0) return { added: 0, skipped, ok: true };
  const favorites = [...incoming, ...prev.favorites];
  const next: MusicStoreState = { ...prev, favorites };
  if (!tryPersistMusicState(next)) {
    return { added: 0, skipped, ok: false };
  }
  musicStore.setState(next);
  return { added, skipped, ok: true };
}

/** 批量导入外部歌单曲目至「我的收藏」（按 id 与归一化歌名+歌手双重去重 + R04 凭据脱敏，单次原子落盘） */
export function importFavoriteTracks(tracks: MusicTrack[]): { added: number; skipped: number } {
  const { added, skipped } = importFavoriteTracksSafe(tracks);
  return { added, skipped };
}

/** 批量移出「我的收藏」（先写盘再提交内存，写盘失败返回 ok=false） */
export function removeFavoriteTracksSafe(trackIds: Iterable<string>): { ok: boolean; removed: number } {
  const dropSet = new Set(trackIds);
  if (dropSet.size === 0) return { ok: true, removed: 0 };
  const prev = musicStore.getState();
  const favorites = prev.favorites.filter((f) => !dropSet.has(f.id));
  const removed = prev.favorites.length - favorites.length;
  if (removed === 0) return { ok: true, removed: 0 };
  const next: MusicStoreState = { ...prev, favorites };
  if (!tryPersistMusicState(next)) return { ok: false, removed: 0 };
  musicStore.setState(next);
  return { ok: true, removed };
}

/** 批量移出「我的收藏」（单次原子落盘） */
export function removeFavoriteTracks(trackIds: Iterable<string>): number {
  return removeFavoriteTracksSafe(trackIds).removed;
}

/** 记录最近播放曲目（按 id 去重置顶、上限 50 首、R04 凭据脱敏） */
export function recordRecentTrack(track: MusicTrack): void {
  if (!track || !track.id || !track.title) return;
  const cleanTrack: MusicTrack = {
    ...track,
    coverUrl: stripCredentialUrl(track.coverUrl),
    directUrl: stripCredentialUrl(track.directUrl),
    addedAt: Date.now(),
  };
  musicStore.setState((prev) => {
    const recentTracks = [
      cleanTrack,
      ...prev.recentTracks.filter((t) => t.id !== cleanTrack.id),
    ].slice(0, MAX_RECENT_TRACKS);
    const next: MusicStoreState = { ...prev, recentTracks };
    persistMusicState(next);
    return next;
  });
}

export function clearRecentTracks(): boolean {
  const prev = musicStore.getState();
  if (prev.recentTracks.length === 0) return true;
  const next: MusicStoreState = { ...prev, recentTracks: [] };
  if (!tryPersistMusicState(next)) return false;
  musicStore.setState(next);
  return true;
}

export function setMusicQuality(quality: MusicQuality): void {
  musicStore.setState((prev) => {
    const next: MusicStoreState = { ...prev, quality };
    persistMusicState(next);
    return next;
  });
}

export function setAutoCacheEnabled(enabled: boolean): void {
  musicStore.setState((prev) => {
    if (prev.autoCacheEnabled === enabled) return prev;
    const next: MusicStoreState = { ...prev, autoCacheEnabled: enabled };
    persistMusicState(next);
    return next;
  });
}

export function cycleLoopMode(): LoopMode {
  const order: LoopMode[] = ['list', 'single', 'shuffle'];
  let result: LoopMode = 'list';
  musicStore.setState((prev) => {
    const nextMode = order[(order.indexOf(prev.loopMode) + 1) % order.length];
    result = nextMode;
    const next: MusicStoreState = { ...prev, loopMode: nextMode };
    persistMusicState(next);
    return next;
  });
  return result;
}

export function setPlayerSheetOpen(open: boolean): void {
  musicStore.setState({ playerSheetOpen: open });
}

export function setQueueSheetOpen(open: boolean): void {
  musicStore.setState({ queueSheetOpen: open });
}

export function setDesktopLyricSheetOpen(open: boolean): void {
  musicStore.setState({ desktopLyricSheetOpen: open });
}

/** 插队到「下一首播放」：插在当前播放曲目紧邻之后（去重） */
export function enqueuePlayNext(track: MusicTrack): void {
  musicStore.setState((prev) => {
    if (prev.currentTrack && prev.currentTrack.id === track.id) return prev;
    const cleaned = prev.queue.filter((t) => t.id !== track.id);
    if (!prev.currentTrack) {
      return { ...prev, queue: [track, ...cleaned] };
    }
    const curIdx = cleaned.findIndex((t) => t.id === prev.currentTrack?.id);
    if (curIdx < 0) {
      return { ...prev, queue: [prev.currentTrack, track, ...cleaned] };
    }
    const nextQueue = [...cleaned.slice(0, curIdx + 1), track, ...cleaned.slice(curIdx + 1)];
    return { ...prev, queue: nextQueue };
  });
}

/** 从待播队列移除单首曲目 */
export function removeFromQueue(trackId: string): void {
  musicStore.setState((prev) => ({
    ...prev,
    queue: prev.queue.filter((t) => t.id !== trackId),
  }));
}

/** 清空待播队列（若当前有正在播放曲目则仅保留当前曲目） */
export function clearUpcomingQueue(): void {
  musicStore.setState((prev) => ({
    ...prev,
    queue: prev.currentTrack ? [prev.currentTrack] : [],
  }));
}

export function setLyricOffsetMs(offsetMs: number): void {
  const clamped = Math.max(-10000, Math.min(10000, Math.round(offsetMs)));
  musicStore.setState({ lyricOffsetMs: clamped });
}

export function setShowTranslation(show: boolean): void {
  musicStore.setState((prev) => {
    const next: MusicStoreState = { ...prev, showTranslation: show };
    persistMusicState(next);
    return next;
  });
}

export function patchDesktopLyric(patch: Partial<DesktopLyricConfig>): void {
  musicStore.setState((prev) => {
    const merged = sanitizeDesktopLyricConfig({ ...prev.desktopLyric, ...patch });
    const next: MusicStoreState = { ...prev, desktopLyric: merged };
    persistMusicState(next);
    return next;
  });
}

// 注册到全量 JSON 备份切片：导出收藏列表与音源配置（剔除私服密码、鉴权头及 URL 查询串令牌，安全红线与 AI Key 一致！）
registerBackupSlice({
  id: 'music_extension',
  storageKeys: [MUSIC_STORAGE_KEY],
  exportSlice: () => {
    const st = musicStore.getState();
    if (st.loadFault) {
      throw new Error(`music-state-${st.loadFault.kind}`);
    }
    if (
      st.sources.length === 0 &&
      st.favorites.length === 0 &&
      st.recentTracks.length === 0 &&
      !st.desktopLyric.enabled &&
      st.autoCacheEnabled
    ) {
      return undefined;
    }
    const safeSources = st.sources.map((s) => {
      const copy: MusicSourceConfig = { ...s };
      delete copy.password;
      delete copy.authHeader;
      if (copy.kind === 'subsonic') {
        copy.serverUrl = sanitizeSourceUrlForBackup(copy.serverUrl, false);
      } else if (copy.kind === 'custom_http') {
        copy.searchUrlTemplate = sanitizeSourceUrlForBackup(copy.searchUrlTemplate, true);
        copy.playUrlTemplate = sanitizeSourceUrlForBackup(copy.playUrlTemplate, true);
        copy.lyricUrlTemplate = sanitizeSourceUrlForBackup(copy.lyricUrlTemplate, true);
      } else if (copy.kind === 'lx_script') {
        // M03：洛雪远程脚本链接剥离全部查询参数与 userinfo；自定义搜索模板仅留安全占位符
        copy.scriptUrl = sanitizeSourceUrlForBackup(copy.scriptUrl, false);
        copy.customSearchUrl = sanitizeSourceUrlForBackup(copy.customSearchUrl, true);
      }
      return copy;
    });
    return {
      sources: safeSources,
      activeSourceId: st.activeSourceId,
      favorites: st.favorites.map(sanitizeTrackForBackup),
      recentTracks: st.recentTracks.map(sanitizeTrackForBackup),
      quality: st.quality,
      loopMode: st.loopMode,
      autoCacheEnabled: st.autoCacheEnabled,
      showTranslation: st.showTranslation,
      desktopLyric: st.desktopLyric,
    };
  },
  importSlice: (raw) => {
    if (!raw || typeof raw !== 'object') return;
    const obj = raw as Partial<PersistedMusicData>;
    const current = musicStore.getState();
    const localById = new Map(current.sources.map((s) => [s.id, s]));
    const incomingSources = Array.isArray(obj.sources)
      ? obj.sources.filter(isValidSource).map((s) => {
          const norm = normalizeLoadedSource(s);
          const prevSrc = localById.get(norm.id);
          const reuse = canReuseLocalCredentials(prevSrc, norm);
          const copy: MusicSourceConfig = { ...norm };
          delete copy.password;
          delete copy.authHeader;
          if (reuse && prevSrc) {
            if (prevSrc.password) copy.password = prevSrc.password;
            if (prevSrc.authHeader) copy.authHeader = prevSrc.authHeader;
          }
          return copy;
        })
      : current.sources;
    const incomingFavs = Array.isArray(obj.favorites)
      ? obj.favorites.filter(isValidTrack).map(sanitizeTrackForBackup)
      : current.favorites;
    const incomingRecent = Array.isArray(obj.recentTracks)
      ? obj.recentTracks.filter(isValidTrack).map(sanitizeTrackForBackup).slice(0, MAX_RECENT_TRACKS)
      : current.recentTracks;
    const next: MusicStoreState = {
      ...current,
      sources: incomingSources,
      activeSourceId:
        typeof obj.activeSourceId === 'string' && incomingSources.some((s) => s.id === obj.activeSourceId)
          ? obj.activeSourceId
          : incomingSources[0]?.id ?? null,
      favorites: incomingFavs,
      recentTracks: incomingRecent,
      queue: current.currentTrack === null ? incomingFavs : current.queue,
      quality:
        obj.quality === '128k' || obj.quality === '320k' || obj.quality === 'flac'
          ? obj.quality
          : current.quality,
      loopMode:
        obj.loopMode === 'list' || obj.loopMode === 'single' || obj.loopMode === 'shuffle'
          ? obj.loopMode
          : current.loopMode,
      autoCacheEnabled:
        obj.autoCacheEnabled === undefined ? current.autoCacheEnabled : Boolean(obj.autoCacheEnabled),
      showTranslation:
        obj.showTranslation === undefined ? current.showTranslation : Boolean(obj.showTranslation),
      desktopLyric:
        obj.desktopLyric !== undefined
          ? sanitizeDesktopLyricConfig(obj.desktopLyric)
          : current.desktopLyric,
      loadFault: null,
    };
    // 先严格写盘再提交内存：写盘失败直接抛给 restoreFullBackup 触发全量回滚，绝不假成功或制造内存/磁盘分裂
    persistMusicStateStrict(next);
    musicStore.setState(next);
  },
  snapshotMemory: () => {
    const snap = musicStore.getState();
    return () => {
      musicStore.setState({
        sources: snap.sources,
        activeSourceId: snap.activeSourceId,
        favorites: snap.favorites,
        recentTracks: snap.recentTracks,
        queue: snap.queue,
        quality: snap.quality,
        loopMode: snap.loopMode,
        autoCacheEnabled: snap.autoCacheEnabled,
        showTranslation: snap.showTranslation,
        desktopLyric: snap.desktopLyric,
        loadFault: snap.loadFault ?? null,
      });
    };
  },
});
