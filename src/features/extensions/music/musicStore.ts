import { createStore } from '../../../shared/store/createStore';
import { registerBackupSlice } from '../../../shared/storage/registry';
import { buildTrackDedupeKey } from './musicFormatters';
import type {
  DesktopLyricConfig,
  LoopMode,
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

function loadPersisted(): Required<PersistedMusicData> {
  const empty: Required<PersistedMusicData> = {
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
  try {
    if (typeof localStorage === 'undefined') return empty;
    const raw = localStorage.getItem(MUSIC_STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<PersistedMusicData>;
    const sources = Array.isArray(parsed.sources) ? parsed.sources.filter(isValidSource) : [];
    const favorites = Array.isArray(parsed.favorites) ? parsed.favorites.filter(isValidTrack) : [];
    const recentTracks = Array.isArray(parsed.recentTracks)
      ? parsed.recentTracks.filter(isValidTrack).slice(0, MAX_RECENT_TRACKS)
      : [];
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
      sources,
      activeSourceId,
      favorites,
      recentTracks,
      quality,
      loopMode,
      autoCacheEnabled,
      showTranslation,
      desktopLyric,
    };
  } catch {
    return empty;
  }
}

function isValidSource(v: unknown): v is MusicSourceConfig {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.id === 'string' &&
    typeof o.name === 'string' &&
    (o.kind === 'lx_script' || o.kind === 'subsonic' || o.kind === 'custom_http')
  );
}

function isValidTrack(v: unknown): v is MusicTrack {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.id === 'string' &&
    typeof o.rawId === 'string' &&
    typeof o.sourceId === 'string' &&
    typeof o.title === 'string' &&
    typeof o.artist === 'string'
  );
}

function persistMusicState(state: MusicStoreState): void {
  try {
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
  } catch {
    // 存储满或隐私模式静默忽略
  }
}

const persisted = loadPersisted();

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
  cachedMap: {},
  cachingIds: {},
  batchCacheProgress: null,
  playerSheetOpen: false,
  queueSheetOpen: false,
  desktopLyricSheetOpen: false,
  miniDismissed: false,
};

export const musicStore = createStore<MusicStoreState>(initialMusicState);
export const useMusicStore = musicStore.useStore;

export function addOrUpdateSource(src: MusicSourceConfig): void {
  musicStore.setState((prev) => {
    const idx = prev.sources.findIndex((s) => s.id === src.id);
    const sources = idx >= 0
      ? prev.sources.map((s, i) => (i === idx ? src : s))
      : [src, ...prev.sources];
    const next: MusicStoreState = {
      ...prev,
      sources,
      activeSourceId: src.id,
    };
    persistMusicState(next);
    return next;
  });
}

export function removeSource(id: string): void {
  musicStore.setState((prev) => {
    const sources = prev.sources.filter((s) => s.id !== id);
    const activeSourceId =
      prev.activeSourceId === id ? (sources[0]?.id ?? null) : prev.activeSourceId;
    const next: MusicStoreState = { ...prev, sources, activeSourceId };
    persistMusicState(next);
    return next;
  });
}

export function setActiveSource(id: string): void {
  musicStore.setState((prev) => {
    if (!prev.sources.some((s) => s.id === id)) return prev;
    const next: MusicStoreState = { ...prev, activeSourceId: id };
    persistMusicState(next);
    return next;
  });
}

const CREDENTIAL_PARAM_RE = /(?:^|[?&])(t|s|u|p|token|password|auth|apikey|api_key|key)=/i;

/** 剥离可能包含私服鉴权参数的 URL，防止收藏或备份泄露可重放凭据（R04） */
function stripCredentialUrl(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (CREDENTIAL_PARAM_RE.test(trimmed)) return undefined;
  return trimmed;
}

/** 备份导出白名单：剔除 directUrl 及任何含鉴权参数的链接，仅保留纯曲目元信息 */
export function sanitizeTrackForBackup(track: MusicTrack): MusicTrack {
  const safe: MusicTrack = {
    id: track.id,
    rawId: track.rawId,
    sourceId: track.sourceId,
    platform: track.platform,
    title: track.title,
    artist: track.artist,
  };
  if (track.album) safe.album = track.album;
  if (typeof track.durationSec === 'number') safe.durationSec = track.durationSec;
  if (typeof track.addedAt === 'number') safe.addedAt = track.addedAt;
  const safeCover = stripCredentialUrl(track.coverUrl);
  if (safeCover) safe.coverUrl = safeCover;
  if (track.extra && typeof track.extra === 'object') {
    const cleanExtra: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(track.extra)) {
      if (/token|pass|secret|auth|cookie/i.test(k)) continue;
      if (typeof v === 'string' && CREDENTIAL_PARAM_RE.test(v)) continue;
      cleanExtra[k] = v;
    }
    if (Object.keys(cleanExtra).length > 0) safe.extra = cleanExtra;
  }
  return safe;
}

export function toggleFavoriteTrack(track: MusicTrack): boolean {
  let added = false;
  const cleanTrack: MusicTrack = {
    ...track,
    coverUrl: stripCredentialUrl(track.coverUrl),
    directUrl: stripCredentialUrl(track.directUrl),
  };
  musicStore.setState((prev) => {
    const exists = prev.favorites.some((f) => f.id === cleanTrack.id);
    const favorites = exists
      ? prev.favorites.filter((f) => f.id !== cleanTrack.id)
      : [{ ...cleanTrack, addedAt: Date.now() }, ...prev.favorites];
    added = !exists;
    const next: MusicStoreState = { ...prev, favorites };
    persistMusicState(next);
    return next;
  });
  return added;
}

export function isFavoriteTrack(trackId: string): boolean {
  return musicStore.getState().favorites.some((f) => f.id === trackId);
}

/** 批量导入外部歌单曲目至「我的收藏」（按 id 与归一化歌名+歌手双重去重 + R04 凭据脱敏，单次原子落盘） */
export function importFavoriteTracks(tracks: MusicTrack[]): { added: number; skipped: number } {
  let added = 0;
  let skipped = 0;
  if (!Array.isArray(tracks) || tracks.length === 0) return { added: 0, skipped: 0 };

  musicStore.setState((prev) => {
    const idSet = new Set(prev.favorites.map((f) => f.id));
    const keySet = new Set(prev.favorites.map((f) => buildTrackDedupeKey(f.title, f.artist)));
    const incoming: MusicTrack[] = [];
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
        ...raw,
        coverUrl: stripCredentialUrl(raw.coverUrl),
        directUrl: stripCredentialUrl(raw.directUrl),
        addedAt: now - i,
      });
    }

    added = incoming.length;
    if (added === 0) return prev;
    const favorites = [...incoming, ...prev.favorites];
    const next: MusicStoreState = { ...prev, favorites };
    persistMusicState(next);
    return next;
  });

  return { added, skipped };
}

/** 批量移出「我的收藏」（单次原子落盘） */
export function removeFavoriteTracks(trackIds: Iterable<string>): number {
  const dropSet = new Set(trackIds);
  if (dropSet.size === 0) return 0;
  let removed = 0;
  musicStore.setState((prev) => {
    const favorites = prev.favorites.filter((f) => !dropSet.has(f.id));
    removed = prev.favorites.length - favorites.length;
    if (removed === 0) return prev;
    const next: MusicStoreState = { ...prev, favorites };
    persistMusicState(next);
    return next;
  });
  return removed;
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

export function clearRecentTracks(): void {
  musicStore.setState((prev) => {
    if (prev.recentTracks.length === 0) return prev;
    const next: MusicStoreState = { ...prev, recentTracks: [] };
    persistMusicState(next);
    return next;
  });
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

// 注册到全量 JSON 备份切片：导出收藏列表与音源配置（剔除私服密码与鉴权头，安全红线与 AI Key 一致！）
registerBackupSlice({
  id: 'music_extension',
  storageKeys: [MUSIC_STORAGE_KEY],
  exportSlice: () => {
    const st = musicStore.getState();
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
    const localCreds = new Map(
      current.sources.map((s) => [s.id, { password: s.password, authHeader: s.authHeader }]),
    );
    const incomingSources = Array.isArray(obj.sources)
      ? obj.sources.filter(isValidSource).map((s) => {
          const prevCred = localCreds.get(s.id);
          return {
            ...s,
            password: prevCred?.password,
            authHeader: prevCred?.authHeader,
          };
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
    };
    musicStore.setState(next);
    persistMusicState(next);
  },
});
