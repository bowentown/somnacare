import { createStore } from '../../../shared/store/createStore';
import { registerBackupSlice } from '../../../shared/storage/registry';
import type {
  LoopMode,
  MusicQuality,
  MusicSourceConfig,
  MusicStoreState,
  MusicTrack,
} from './types';

export const MUSIC_STORAGE_KEY = 'somnacare_music_state_v1';

interface PersistedMusicData {
  sources: MusicSourceConfig[];
  activeSourceId: string | null;
  favorites: MusicTrack[];
  quality: MusicQuality;
  loopMode: LoopMode;
}

function loadPersisted(): PersistedMusicData {
  const empty: PersistedMusicData = {
    sources: [],
    activeSourceId: null,
    favorites: [],
    quality: '320k',
    loopMode: 'list',
  };
  try {
    if (typeof localStorage === 'undefined') return empty;
    const raw = localStorage.getItem(MUSIC_STORAGE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<PersistedMusicData>;
    const sources = Array.isArray(parsed.sources) ? parsed.sources.filter(isValidSource) : [];
    const favorites = Array.isArray(parsed.favorites) ? parsed.favorites.filter(isValidTrack) : [];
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
    return { sources, activeSourceId, favorites, quality, loopMode };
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
      quality: state.quality,
      loopMode: state.loopMode,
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
  queue: persisted.favorites,
  currentTrack: null,
  status: 'idle',
  positionMs: 0,
  durationMs: 0,
  quality: persisted.quality,
  loopMode: persisted.loopMode,
  sleepTimerEndAt: null,
  sleepTimerMinutes: null,
  lyrics: [],
  lyricsLoading: false,
  errorMessage: null,
  cachedMap: {},
  cachingIds: {},
  playerSheetOpen: false,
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

export function setMusicQuality(quality: MusicQuality): void {
  musicStore.setState((prev) => {
    const next: MusicStoreState = { ...prev, quality };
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

// 注册到全量 JSON 备份切片：导出收藏列表与音源配置（剔除私服密码与鉴权头，安全红线与 AI Key 一致！）
registerBackupSlice({
  id: 'music_extension',
  storageKeys: [MUSIC_STORAGE_KEY],
  exportSlice: () => {
    const st = musicStore.getState();
    if (st.sources.length === 0 && st.favorites.length === 0) return undefined;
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
      quality: st.quality,
      loopMode: st.loopMode,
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
      ? obj.favorites.filter(isValidTrack)
      : current.favorites;
    const next: MusicStoreState = {
      ...current,
      sources: incomingSources,
      activeSourceId:
        typeof obj.activeSourceId === 'string' && incomingSources.some((s) => s.id === obj.activeSourceId)
          ? obj.activeSourceId
          : incomingSources[0]?.id ?? null,
      favorites: incomingFavs,
      quality:
        obj.quality === '128k' || obj.quality === '320k' || obj.quality === 'flac'
          ? obj.quality
          : current.quality,
      loopMode:
        obj.loopMode === 'list' || obj.loopMode === 'single' || obj.loopMode === 'shuffle'
          ? obj.loopMode
          : current.loopMode,
    };
    musicStore.setState(next);
    persistMusicState(next);
  },
});
