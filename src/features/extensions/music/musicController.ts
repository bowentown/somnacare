import { claimAudioFocus, onAudioFocusClaimed } from '../../../shared/utils/audioFocusBus';
import { showToast } from '../../../shared/store/uiStore';
import { countTranslatedLines, isForeignLyricText, mergeBilingualLrc } from './lrcParser';
import { getOrBootLxSandbox } from './lxSandboxRunner';
import { getCachedTrackBytes, PLATFORM_LABELS, toMusicCacheKey } from './musicFormatters';
import {
  buildShuffleOrder,
  mergeNativeShuffleWindow,
  moveTrackAfterCurrentInShuffle,
  NATIVE_QUEUE_WINDOW_SIZE,
  reconcileShuffleOrder,
  selectNativeQueueWindow,
  stepShuffleNext,
  stepShufflePrevWithHistory,
} from './shuffleDeck';
import {
  isNativeMusicAvailable,
  musicBridgeCacheLyric,
  musicBridgeCacheTrack,
  musicBridgeClearCache,
  musicBridgeGetDesktopLyricStatus,
  musicBridgeGetStatus,
  musicBridgeListCache,
  musicBridgeOpenOverlaySettings,
  musicBridgePause,
  musicBridgePlay,
  musicBridgePreloadNext,
  musicBridgeReadCachedLyric,
  musicBridgeRemoveCache,
  musicBridgeResume,
  musicBridgeSeek,
  musicBridgeSetAutoCache,
  musicBridgeSetDesktopLyricConfig,
  musicBridgeSetLyricOffset,
  musicBridgeSetLyrics,
  musicBridgeSetSleepTimer,
  musicBridgeStop,
  musicBridgeSyncFavorites,
  musicBridgeSyncLxScript,
  musicBridgeSyncQueue,
  subscribeDesktopLyricEvents,
  subscribeMusicEvents,
  type DesktopLyricConfigPatch,
  type DesktopLyricStatusResult,
  type MusicStateEvent,
  type NativeFavoriteSummary,
  type NativeQueueTrackItem,
} from './nativeMusicBridge';
import {
  enqueuePlayNext,
  isPrivateMusicTrack,
  musicStore,
  patchDesktopLyric,
  recordRecentTrack,
  resolveBoundSourceForTrack,
  sanitizeTrackForBackup,
  setAutoCacheEnabled,
  setLyricOffsetMs,
  setMusicQuality,
  setShowTranslation,
} from './musicStore';
import {
  fetchTrackLyricBundle,
  resolveTrackStream,
  type ResolvedAudioStream,
} from './sourceAdapters';
import type {
  FetchedLyricBundle,
  LyricLine,
  MusicQuality,
  MusicSleepTimerTarget,
  MusicSourceConfig,
  MusicTrack,
} from './types';

const STREAM_CACHE_TTL_MS = 12 * 60 * 1000; // 12 分钟有效，重听收藏与切歌 0ms 响应
const STREAM_CACHE_MAX = 60;
const LYRIC_CACHE_MAX = 60;

interface CachedStreamEntry {
  stream: ResolvedAudioStream;
  expiresAt: number;
}

const streamUrlCache = new Map<string, CachedStreamEntry>();
const lyricCache = new Map<string, LyricLine[]>();

let initialized = false;
let playSeq = 0;
/** R07：仅在用户主动切歌/停止/取消在途解析时递增，用于区分用户新操作与原生 trackChanged 先行到达 */
let userActionSeq = 0;
let desiredPlaying = false;
/** 记录已真正移交给底层播放器（原生 MediaPlayer / HTML5 Audio）的代次，防止加载中暂停后 resume 误播旧歌 */
let handedOffSeq = 0;
/** 当前在途在线流解析所绑定的音源 ID（F14：删源时立即作废该源的在途解析） */
let activeResolveSourceId: string | null = null;
/** 当前起播是否命中了热缓存（若播放器报解码/过期错则自动失效缓存并静默重试一次） */
let currentPlayedFromStreamCache = false;
let currentStreamCacheKey = '';
let prefetchTimer: ReturnType<typeof setTimeout> | null = null;
let prefetchedSeq = 0;
/** 当前在途后台歌词拉取的取消控制器与句柄（切歌/停止/测试重置时立即中止旧曲歌词网络请求，防止跨曲跨用例泄露） */
let lyricFetchAbort: AbortController | null = null;
let inflightLyricTask: Promise<void> = Promise.resolve();
/** 与原生 MusicPlaybackService 共享同步的 Fisher-Yates 真洗牌牌堆（一轮不重复 + 上一首可回退） */
let shuffleOrder: string[] = [];
/** 跨轮真实已听历史与前进回放栈（M19：跨轮重洗后「上一首」仍精确回到刚听完的那一首） */
const MAX_SHUFFLE_HISTORY = 100;
let shuffleHistory: string[] = [];
let shuffleRedo: string[] = [];
/** 轮末预取下一轮时暂存的新牌堆（避免过早覆盖当前牌堆导致轮末点「上一首」丢失历史） */
let pendingNextRoundShuffleOrder: string[] | null = null;
/** R07：原生 trackChanged 先于 getStatus 到达时保存起止曲目与切歌前历史快照，供状态查询以原生洗牌序权威补齐中间曲目 */
let pendingNativeHistoryReconcile: {
  fromId: string;
  toId: string;
  baseHistory: string[];
} | null = null;
/** 已完成跨平台官方双语词库检索的曲目 ID，避免重复请求并给「译」键提供即时提示 */
const bilingualCheckedTrackIds = new Set<string>();
const inflightPrefetch = new Set<string>();
let batchCacheCancelled = false;
let batchCacheRunning = false;
/** M07 / R09：缓存索引与清空代次，防止旧 listCache 回执复活已删缓存或清空后在途下载回填 */
let cacheIndexEpoch = 0;
let clearCacheEpoch = 0;
/** M14：睡眠定时设置/取消代次，严格保证最后意图优先 */
let sleepTimerSeq = 0;
/** M08：同步确认序列号，仅在原生桥返回成功后再提交去重签名，失败自动重试 */
let lastSyncedQueueSig = '';
let lastSyncedLxSig = '';
let queueSyncSeq = 0;
let lxSyncSeq = 0;
/** M03：超大歌单（>2000首）最近一次确认同步至原生的窗口曲目 ID 序列、队列/牌堆引用与循环模式，供滑动窗口自动推进与重排即时失效 */
let lastSyncedNativeWindowIds: string[] = [];
let lastSyncedWindowLoopMode: string = '';
let lastSyncedQueueRef: readonly MusicTrack[] | null = null;
let lastSyncedFullShuffleRef: readonly string[] | null = null;
const SLIDING_WINDOW_REFILL_HEADROOM = 200;
/** 暂停态切换音质时暂存的续播进度，下次点播放按新音质拉流后自动跳回原进度 */
let pendingQualityResumePos: { trackId: string; positionMs: number } | null = null;
let inflightNativeSync: Promise<void> = Promise.resolve();

function makeStreamCacheKey(sourceId: string, track: MusicTrack, quality: MusicQuality): string {
  return `${sourceId}|${track.platform}|${track.rawId}|${quality}`;
}

function getCachedStream(key: string): ResolvedAudioStream | null {
  const entry = streamUrlCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    streamUrlCache.delete(key);
    return null;
  }
  return entry.stream;
}

function putCachedStream(key: string, stream: ResolvedAudioStream): void {
  if (streamUrlCache.size >= STREAM_CACHE_MAX) {
    const oldest = streamUrlCache.keys().next().value;
    if (oldest !== undefined) streamUrlCache.delete(oldest);
  }
  streamUrlCache.set(key, { stream, expiresAt: Date.now() + STREAM_CACHE_TTL_MS });
}

function clearCachedStreamsForSource(sourceId: string): void {
  const prefix = `${sourceId}|`;
  for (const key of Array.from(streamUrlCache.keys())) {
    if (key.startsWith(prefix)) streamUrlCache.delete(key);
  }
}

/** 校验在途异步解析所依赖的音源在当前 store 中仍然有效且身份未变（F14） */
function isSourceStillValid(source: MusicSourceConfig): boolean {
  const cur = musicStore.getState().sources.find((s) => s.id === source.id);
  if (!cur || cur.kind !== source.kind) return false;
  if (source.kind === 'subsonic') {
    return (cur.serverUrl ?? '') === (source.serverUrl ?? '') && (cur.username ?? '') === (source.username ?? '');
  }
  if (source.kind === 'custom_http') {
    return (
      (cur.playUrlTemplate ?? '') === (source.playUrlTemplate ?? '') &&
      (cur.searchUrlTemplate ?? '') === (source.searchUrlTemplate ?? '')
    );
  }
  return true;
}

function putCachedLyric(trackId: string, lines: LyricLine[]): void {
  if (lines.length === 0) return;
  if (lyricCache.size >= LYRIC_CACHE_MAX) {
    const oldest = lyricCache.keys().next().value;
    if (oldest !== undefined) lyricCache.delete(oldest);
  }
  lyricCache.set(trackId, lines);
}

function serializeLyricsForNative(lines: LyricLine[]): string {
  return JSON.stringify(
    lines.map((l) => ({
      t: Math.round(l.timeSec * 1000),
      x: l.text,
      tr: l.translation || '',
    })),
  );
}

function pushLyricsToNative(trackId: string, lines: LyricLine[], offsetMs: number): void {
  void musicBridgeSetLyrics({
    trackId,
    lyricsJson: serializeLyricsForNative(lines),
    offsetMs,
  });
}

function parseCachedLyricBundle(payload: string): { lines: LyricLine[]; mainRaw: string } {
  const trimmed = payload.trim();
  if (!trimmed) return { lines: [], mainRaw: '' };
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Partial<FetchedLyricBundle>;
      if (typeof parsed.main === 'string') {
        return {
          lines: mergeBilingualLrc(parsed.main, parsed.translation),
          mainRaw: parsed.main,
        };
      }
    } catch {
      /* fall back to raw lrc */
    }
  }
  return { lines: mergeBilingualLrc(trimmed), mainRaw: trimmed };
}

function clearPrefetchTimer(): void {
  if (prefetchTimer !== null) {
    clearTimeout(prefetchTimer);
    prefetchTimer = null;
  }
}

function ensureShuffleDeckForQueue(queue: readonly MusicTrack[], anchorTrackId?: string | null): string[] {
  // M03：基于完整歌单生成 Fisher-Yates 洗牌牌堆，不再截断至前 500 首
  const qIds = queue.map((t) => t.id);
  const reconciled = reconcileShuffleOrder(shuffleOrder, qIds, anchorTrackId);
  if (
    reconciled.length !== shuffleOrder.length ||
    reconciled.some((id, idx) => id !== shuffleOrder[idx])
  ) {
    shuffleOrder = reconciled;
    pendingNextRoundShuffleOrder = null;
  }
  return shuffleOrder;
}

function promotePendingShuffleRoundIfMatched(nextTrackId: string): void {
  if (
    pendingNextRoundShuffleOrder &&
    pendingNextRoundShuffleOrder.length > 0 &&
    pendingNextRoundShuffleOrder[0] === nextTrackId
  ) {
    shuffleOrder = [...pendingNextRoundShuffleOrder];
    pendingNextRoundShuffleOrder = null;
  }
}

function recordShuffleHistory(leavingTrackId: string | null | undefined, loopMode: string): void {
  if (loopMode !== 'shuffle' || !leavingTrackId) return;
  if (shuffleHistory.length > 0 && shuffleHistory[shuffleHistory.length - 1] === leavingTrackId) return;
  shuffleHistory.push(leavingTrackId);
  if (shuffleHistory.length > MAX_SHUFFLE_HISTORY) {
    shuffleHistory.splice(0, shuffleHistory.length - MAX_SHUFFLE_HISTORY);
  }
}

function buildQueueSyncSig(
  st: ReturnType<typeof musicStore.getState>,
  cleanQueue: readonly NativeQueueTrackItem[],
  syncedShuffle: readonly string[],
): string {
  const shufPart = st.loopMode === 'shuffle' ? syncedShuffle.join(',') : '';
  return `${st.loopMode}|${st.quality}|${st.autoCacheEnabled ? 1 : 0}|${cleanQueue
    .map((t) => t.id)
    .join(',')}|${shufPart}`;
}

function pickNextTrackInQueue(st: ReturnType<typeof musicStore.getState>): MusicTrack | null {
  if (st.queue.length <= 1) return null;
  if (st.loopMode === 'single') return null;
  if (st.loopMode === 'shuffle') {
    const curId = st.currentTrack?.id ?? '';
    for (let i = shuffleRedo.length - 1; i >= 0; i -= 1) {
      const redoId = shuffleRedo[i];
      if (redoId && redoId !== curId) {
        const hit = st.queue.find((t) => t.id === redoId);
        if (hit) return hit;
      }
    }
    const deck = ensureShuffleDeckForQueue(st.queue, st.currentTrack?.id);
    if (deck.length <= 1) return null;
    const deckIdx = curId ? deck.indexOf(curId) : -1;
    let nextId = '';
    if (deckIdx >= 0 && deckIdx + 1 < deck.length) {
      nextId = deck[deckIdx + 1];
    } else {
      const validPending =
        pendingNextRoundShuffleOrder &&
        pendingNextRoundShuffleOrder.length === deck.length &&
        pendingNextRoundShuffleOrder[0] !== curId;
      if (!validPending) {
        pendingNextRoundShuffleOrder = buildShuffleOrder(deck, null, curId);
      }
      nextId = pendingNextRoundShuffleOrder?.[0] ?? '';
    }
    const candidate = st.queue.find((t) => t.id === nextId && t.id !== curId);
    return candidate ?? null;
  }
  const curIdx = st.currentTrack ? st.queue.findIndex((t) => t.id === st.currentTrack?.id) : -1;
  const nextIdx = (curIdx + 1) % st.queue.length;
  const candidate = st.queue[nextIdx];
  return candidate && candidate.id !== st.currentTrack?.id ? candidate : null;
}

/** 将脱敏待播队列、循环/音质/自动缓存策略、真洗牌牌堆与激活洛雪脚本同步至原生后台引擎（仅变化时跨桥，返回可 await 同步句柄消除冷启动竞态） */
export function syncNativePlaybackEngine(force = false): Promise<void> {
  const st = musicStore.getState();
  // 只读故障态下绝不用空队列/空脚本覆写原生 SharedPreferences 中保留的播放上下文
  if (st.loadFault) return inflightNativeSync;
  const tasks: Array<Promise<void>> = [];
  const fullShuffle =
    st.loopMode === 'shuffle' && st.queue.length > 0
      ? ensureShuffleDeckForQueue(st.queue, st.currentTrack?.id)
      : [];

  // M03 + M3：≤2000 首全量同步零截断；>2000 首仅当底层队列与牌堆引用均未变动、循环模式一致且余量充足时才复用旧窗口，
  // 任何插队/重排/删曲/切模式立即重锚同步，确保前后台下一首严格一致
  let windowTracks: MusicTrack[];
  let syncedShuffle: string[];
  const isLargeQueue = st.queue.length > NATIVE_QUEUE_WINDOW_SIZE;
  const curId = st.currentTrack?.id ?? '';
  const sameOrderRef =
    st.queue === lastSyncedQueueRef &&
    lastSyncedWindowLoopMode === st.loopMode &&
    (st.loopMode !== 'shuffle' || fullShuffle === lastSyncedFullShuffleRef);
  if (!force && isLargeQueue && sameOrderRef && lastSyncedNativeWindowIds.length > 0) {
    const queueById = new Map(st.queue.map((t) => [t.id, t]));
    const curPosInWindow = curId ? lastSyncedNativeWindowIds.indexOf(curId) : 0;
    const headroom = curPosInWindow >= 0 ? lastSyncedNativeWindowIds.length - 1 - curPosInWindow : -1;
    const allStillInQueue = lastSyncedNativeWindowIds.every((id) => queueById.has(id));
    if (curPosInWindow >= 0 && headroom >= SLIDING_WINDOW_REFILL_HEADROOM && allStillInQueue) {
      windowTracks = lastSyncedNativeWindowIds.map((id) => queueById.get(id)!);
      syncedShuffle = st.loopMode === 'shuffle' ? [...lastSyncedNativeWindowIds] : [];
    } else {
      const win = selectNativeQueueWindow(st.queue, st.loopMode, fullShuffle, st.currentTrack?.id, NATIVE_QUEUE_WINDOW_SIZE);
      windowTracks = win.tracks;
      syncedShuffle = win.shuffleOrder;
    }
  } else {
    const win = selectNativeQueueWindow(st.queue, st.loopMode, fullShuffle, st.currentTrack?.id, NATIVE_QUEUE_WINDOW_SIZE);
    windowTracks = win.tracks;
    syncedShuffle = win.shuffleOrder;
  }

  const cleanQueue: NativeQueueTrackItem[] = windowTracks.map((t) => {
    const safe = sanitizeTrackForBackup(t);
    return {
      id: safe.id,
      rawId: safe.rawId,
      sourceId: safe.sourceId,
      platform: safe.platform,
      title: safe.title,
      artist: safe.artist,
      ...(safe.album ? { album: safe.album } : {}),
      ...(safe.coverUrl ? { coverUrl: safe.coverUrl } : {}),
      ...(safe.extra ? { extra: safe.extra } : {}),
    };
  });
  const queueSig = buildQueueSyncSig(st, cleanQueue, syncedShuffle);
  if (force || queueSig !== lastSyncedQueueSig) {
    const myQueueSeq = ++queueSyncSeq;
    const syncedWindowIds = cleanQueue.map((t) => t.id);
    const syncedMode = st.loopMode;
    const syncedQueueRef = st.queue;
    const syncedShuffleRef = st.loopMode === 'shuffle' ? fullShuffle : null;
    tasks.push(
      musicBridgeSyncQueue({
        queue: cleanQueue,
        loopMode: st.loopMode,
        quality: st.quality,
        autoCache: st.autoCacheEnabled,
        ...(st.loopMode === 'shuffle' ? { shuffleOrder: syncedShuffle } : {}),
      }).then((ok) => {
        // M08：仅原生桥确认成功后才提交去重签名，失败时不锁死签名以便下次自动重试
        if (ok && myQueueSeq === queueSyncSeq) {
          lastSyncedQueueSig = queueSig;
          lastSyncedNativeWindowIds = isLargeQueue ? syncedWindowIds : [];
          lastSyncedWindowLoopMode = isLargeQueue ? syncedMode : '';
          lastSyncedQueueRef = isLargeQueue ? syncedQueueRef : null;
          lastSyncedFullShuffleRef = isLargeQueue ? syncedShuffleRef : null;
        }
      }),
    );
  }

  const isUsableLx = (s: MusicSourceConfig | undefined): s is MusicSourceConfig =>
    Boolean(s && s.kind === 'lx_script' && s.scriptCode);
  const currentTrackSrc = st.currentTrack
    ? st.sources.find((s) => s.id === st.currentTrack?.sourceId)
    : undefined;
  const activeSrc = st.sources.find((s) => s.id === st.activeSourceId);
  const queueLxSrc = st.queue
    .map((t) => st.sources.find((s) => s.id === t.sourceId))
    .find(isUsableLx);
  const chosenLxSrc = isUsableLx(currentTrackSrc)
    ? currentTrackSrc
    : isUsableLx(activeSrc)
      ? activeSrc
      : queueLxSrc ?? st.sources.find(isUsableLx);
  const lxSourceId = chosenLxSrc?.id ?? '';
  const lxScriptCode = chosenLxSrc?.scriptCode ?? '';
  const lxSig = `${lxSourceId}|${lxScriptCode.length}|${lxScriptCode.slice(0, 24)}|${lxScriptCode.slice(-24)}`;
  if (force || lxSig !== lastSyncedLxSig) {
    const myLxSeq = ++lxSyncSeq;
    tasks.push(
      musicBridgeSyncLxScript({ sourceId: lxSourceId, scriptCode: lxScriptCode }).then((ok) => {
        if (ok && myLxSeq === lxSyncSeq) {
          lastSyncedLxSig = lxSig;
        }
      }),
    );
  }

  if (tasks.length > 0) {
    const prev = inflightNativeSync;
    inflightNativeSync = prev
      .catch(() => undefined)
      .then(() => Promise.all(tasks))
      .then(() => undefined);
  }
  return inflightNativeSync;
}

/** 稳定播放 0.35 秒后立即静默预解析队列下一首直链并推给原生预备（抢在用户点歌后立刻熄屏前把下一首交接给原生预下载） */
function schedulePrefetchNextTrack(expectedSeq: number): void {
  if (prefetchedSeq === expectedSeq || prefetchTimer !== null) return;
  if (typeof setTimeout === 'undefined') return;
  prefetchTimer = setTimeout(() => {
    prefetchTimer = null;
    if (expectedSeq !== playSeq || !desiredPlaying) return;
    const st = musicStore.getState();
    if (st.status !== 'playing' || st.sleepTimerStopAfterTrack) return;
    prefetchedSeq = expectedSeq;
    const next = pickNextTrackInQueue(st);
    if (!next || getCachedTrackBytes(st.cachedMap, next.id) > 0) return;
    const source = resolveSourceForTrack(st.sources, st.activeSourceId, next);
    if (!source) return;
    const key = makeStreamCacheKey(source.id, next, st.quality);
    const existing = getCachedStream(key);
    if (existing) {
      void musicBridgePreloadNext({
        trackId: next.id,
        url: existing.url,
        headers: existing.headers,
        ext: existing.ext,
      });
      return;
    }
    if (inflightPrefetch.has(key)) return;
    inflightPrefetch.add(key);
    void resolveTrackStream(source, next, st.quality)
      .then((stream) => {
        if (!isSourceStillValid(source)) return;
        putCachedStream(key, stream);
        // R07：回执到达时重新核对队列下一首仍为 next（队列已删该曲或切换模式时绝不向桥推送过时预取）
        const latestSt = musicStore.getState();
        const stillNext = pickNextTrackInQueue(latestSt);
        if (expectedSeq === playSeq && desiredPlaying && stillNext?.id === next.id) {
          void musicBridgePreloadNext({
            trackId: next.id,
            url: stream.url,
            headers: stream.headers,
            ext: stream.ext,
          });
        }
      })
      .catch(() => {
        /* 后台预热静默忽略 */
      })
      .finally(() => {
        inflightPrefetch.delete(key);
      });
  }, 350);
}

function resolveSourceForTrack(
  sources: MusicSourceConfig[],
  activeSourceId: string | null,
  track: MusicTrack,
): MusicSourceConfig | undefined {
  return resolveBoundSourceForTrack(sources, activeSourceId, track);
}

/** 提前预热当前激活的洛雪沙箱 Worker 并同步原生后台 V8 音源脚本（消除首次点歌与后台切歌冷启动等待） */
export async function prewarmActiveSource(): Promise<void> {
  ensureControllerInitialized();
  syncNativePlaybackEngine(false);
  const st = musicStore.getState();
  const src = st.sources.find((s) => s.id === st.activeSourceId) ?? st.sources[0];
  if (!src || src.kind !== 'lx_script' || !src.scriptCode) return;
  try {
    await getOrBootLxSandbox(src.id, src.scriptCode);
  } catch {
    /* 预热失败静默，真正点歌时再按流程提示 */
  }
}

function cancelInflightLyricFetch(): void {
  if (lyricFetchAbort) {
    lyricFetchAbort.abort();
    lyricFetchAbort = null;
  }
}

function startTrackLyricFetch(
  source: MusicSourceConfig | undefined,
  track: MusicTrack,
  seq: number,
  isCached: boolean,
  cachedLyrics: LyricLine[] | undefined,
): void {
  cancelInflightLyricFetch();
  const isPrivateSource = isPrivateMusicTrack(track, source);
  if (cachedLyrics) {
    pushLyricsToNative(track.id, cachedLyrics, 0);
    return;
  }
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  lyricFetchAbort = ctrl;
  const signal = ctrl?.signal;
  const task = (async () => {
    try {
      if (isCached) {
        const localPayload = await musicBridgeReadCachedLyric(track.id);
        if (seq !== playSeq || signal?.aborted) return;
        const { lines: localLines, mainRaw } = parseCachedLyricBundle(localPayload);
        if (localLines.length > 0) {
          putCachedLyric(track.id, localLines);
          musicStore.setState({ lyrics: localLines, lyricsLoading: false });
          pushLyricsToNative(track.id, localLines, musicStore.getState().lyricOffsetMs);
          // 兼容旧版已缓存的无译文外语歌词：在线时后台静默补拉官方双语并回写离线歌词包
          if (
            !isPrivateSource &&
            countTranslatedLines(localLines) === 0 &&
            isForeignLyricText(mainRaw) &&
            !bilingualCheckedTrackIds.has(track.id)
          ) {
            bilingualCheckedTrackIds.add(track.id);
            const enriched = await fetchTrackLyricBundle(source, track, { isCached: false, signal });
            if (seq !== playSeq || signal?.aborted) return;
            const enrichedLines = mergeBilingualLrc(enriched.main, enriched.translation);
            if (countTranslatedLines(enrichedLines) > 0) {
              putCachedLyric(track.id, enrichedLines);
              musicStore.setState({ lyrics: enrichedLines });
              pushLyricsToNative(track.id, enrichedLines, musicStore.getState().lyricOffsetMs);
              void musicBridgeCacheLyric(track.id, JSON.stringify(enriched));
            }
          }
          return;
        }
      }
      if (seq !== playSeq || signal?.aborted) return;
      const bundle = await fetchTrackLyricBundle(source, track, { isCached, signal });
      if (seq !== playSeq || signal?.aborted) return;
      if (!isPrivateSource) bilingualCheckedTrackIds.add(track.id);
      const lines = mergeBilingualLrc(bundle.main, bundle.translation);
      putCachedLyric(track.id, lines);
      musicStore.setState({
        lyrics: lines,
        lyricsLoading: false,
      });
      pushLyricsToNative(track.id, lines, musicStore.getState().lyricOffsetMs);
      if (isCached && bundle.main) {
        void musicBridgeCacheLyric(track.id, JSON.stringify(bundle));
      }
    } finally {
      if (lyricFetchAbort === ctrl) lyricFetchAbort = null;
    }
  })();
  inflightLyricTask = task;
  void task;
}

/** R07：按给定洗牌序计算后台从 fromId 前进到 toId 真实跨过的已听曲目列表（同轮严格截区间，跨轮保留起曲+新轮已播前缀） */
function computeBackgroundPlayedTrackIds(
  order: readonly string[],
  fromId: string,
  toId: string,
): string[] {
  if (!toId || fromId === toId) return [];
  const prevIdx = fromId ? order.indexOf(fromId) : -1;
  const newIdx = order.indexOf(toId);
  if (prevIdx >= 0 && newIdx > prevIdx) {
    return order.slice(prevIdx, newIdx);
  }
  if (newIdx > 0) {
    const newPrefix = order.slice(0, newIdx);
    return fromId && !newPrefix.includes(fromId) ? [fromId, ...newPrefix] : newPrefix;
  }
  return fromId ? [fromId] : [];
}

/** 接管原生服务在息屏/后台完成的无缝切歌，同步曲目元数据、最近播放、歌词与自动缓存角标 */
function adoptNativeTrackSwitch(
  trackId: string,
  stateSnap?: MusicStateEvent,
  opts?: { skipHistoryRecord?: boolean },
): void {
  if (!trackId) return;
  const st = musicStore.getState();
  const found =
    st.queue.find((t) => t.id === trackId) ??
    st.favorites.find((t) => t.id === trackId) ??
    st.recentTracks.find((t) => t.id === trackId);
  if (!found) {
    void refreshOfflineCacheIndex();
    return;
  }
  if (st.currentTrack?.id === found.id) {
    if (stateSnap) {
      if (handedOffSeq === playSeq) {
        if (stateSnap.status === 'playing') {
          desiredPlaying = true;
        } else if (
          stateSnap.status === 'paused' ||
          stateSnap.status === 'idle' ||
          stateSnap.status === 'error'
        ) {
          desiredPlaying = false;
          clearPrefetchTimer();
        }
      }
      musicStore.setState((prev) => ({
        ...prev,
        status: stateSnap.status,
        positionMs: stateSnap.positionMs,
        durationMs: stateSnap.durationMs > 0 ? stateSnap.durationMs : prev.durationMs,
        sleepTimerEndAt: stateSnap.sleepTimerEndAt > 0 ? stateSnap.sleepTimerEndAt : null,
        sleepTimerStopAfterTrack:
          typeof stateSnap.stopAfterCurrentTrack === 'boolean'
            ? stateSnap.stopAfterCurrentTrack
            : prev.sleepTimerStopAfterTrack,
        errorMessage: stateSnap.error ?? (stateSnap.status === 'playing' ? null : prev.errorMessage),
        engineDiagnostic: stateSnap.engineDiagnostic ?? prev.engineDiagnostic,
      }));
    }
    void refreshOfflineCacheIndex();
    return;
  }

  clearPrefetchTimer();
  prefetchedSeq = 0;
  if (!opts?.skipHistoryRecord && st.currentTrack && st.currentTrack.id !== found.id) {
    if (st.loopMode === 'shuffle') {
      const prevId = st.currentTrack.id;
      const anchorFromId = pendingNativeHistoryReconcile ? pendingNativeHistoryReconcile.fromId : prevId;
      const anchorBaseHistory = pendingNativeHistoryReconcile
        ? pendingNativeHistoryReconcile.baseHistory
        : [...shuffleHistory];
      // R07：即使 trackChanged 先于 getStatus 到达，也先按本地已知洗牌序补齐中间曲目，并保留锚点待 getStatus 以原生顺序权威校准
      const localPlayed = computeBackgroundPlayedTrackIds(shuffleOrder, prevId, found.id);
      for (const tid of localPlayed) {
        recordShuffleHistory(tid, 'shuffle');
      }
      pendingNativeHistoryReconcile = {
        fromId: anchorFromId,
        toId: found.id,
        baseHistory: anchorBaseHistory,
      };
    } else {
      pendingNativeHistoryReconcile = null;
      recordShuffleHistory(st.currentTrack.id, st.loopMode);
    }
    shuffleRedo = [];
  }
  promotePendingShuffleRoundIfMatched(found.id);
  const seq = ++playSeq;
  handedOffSeq = seq;
  const nextStatus = stateSnap?.status ?? 'playing';
  desiredPlaying = nextStatus === 'playing' || nextStatus === 'loading';
  currentPlayedFromStreamCache = false;
  currentStreamCacheKey = '';

  const isCached = getCachedTrackBytes(st.cachedMap, found.id) > 0;
  const cachedLyrics = lyricCache.get(found.id);
  const source = resolveSourceForTrack(st.sources, st.activeSourceId, found);

  musicStore.setState({
    currentTrack: found,
    status: nextStatus,
    positionMs: stateSnap?.positionMs ?? 0,
    durationMs:
      stateSnap?.durationMs && stateSnap.durationMs > 0
        ? stateSnap.durationMs
        : (found.durationSec ?? 0) * 1000,
    sleepTimerEndAt: stateSnap
      ? stateSnap.sleepTimerEndAt > 0
        ? stateSnap.sleepTimerEndAt
        : null
      : st.sleepTimerEndAt,
    sleepTimerStopAfterTrack:
      stateSnap && typeof stateSnap.stopAfterCurrentTrack === 'boolean'
        ? stateSnap.stopAfterCurrentTrack
        : st.sleepTimerStopAfterTrack,
    errorMessage: stateSnap?.error ?? (nextStatus === 'error' ? st.errorMessage : null),
    engineDiagnostic: stateSnap?.engineDiagnostic ?? st.engineDiagnostic,
    lyrics: cachedLyrics ?? [],
    lyricsLoading: !cachedLyrics,
    lyricOffsetMs: 0,
    miniDismissed: false,
  });

  recordRecentTrack(found);
  startTrackLyricFetch(source, found, seq, isCached, cachedLyrics);
  if (st.queue.length > NATIVE_QUEUE_WINDOW_SIZE) {
    void syncNativePlaybackEngine(false);
  }
  void refreshOfflineCacheIndex();
}

/** 返回前台时主动对齐原生服务当前曲目、进度、后台洗牌历史与自动缓存清单 */
export async function syncPlaybackStateFromNative(): Promise<void> {
  ensureControllerInitialized();
  // M06 + R07：若查询挂起期间用户发起了新操作则丢弃过时快照；若仅收到同目标曲目的原生 trackChanged 则继续以原生洗牌序权威校准历史
  const querySeq = playSeq;
  const queryUserSeq = userActionSeq;
  const nativeSt = await musicBridgeGetStatus();
  if (!nativeSt || queryUserSeq !== userActionSeq) return;
  const matchedPendingNativeSwitch = Boolean(
    pendingNativeHistoryReconcile &&
      nativeSt.trackId &&
      pendingNativeHistoryReconcile.toId === nativeSt.trackId,
  );
  if (querySeq !== playSeq && !matchedPendingNativeSwitch) return;
  const st = musicStore.getState();
  let syncedShuffleFromNative = false;
  if (
    st.loopMode === 'shuffle' &&
    Array.isArray(nativeSt.shuffleOrder) &&
    nativeSt.shuffleOrder.length > 0 &&
    st.queue.length > 0
  ) {
    // M03 + M4 + R07：合并原生窗口洗牌顺序回完整歌单牌堆，绝不丢弃窗口外曲目；
    // 统一处理「查询先到」与「切歌事件先到」两种时序，严格按「后台前曲 → 当前原生曲」真实跨过的曲目权威补齐播放历史，
    // 未切歌时绝不把窗口预留前缀误当已听历史
    const qIds = st.queue.map((t) => t.id);
    const prevTrackId = st.currentTrack?.id ?? '';
    const activeId = nativeSt.trackId || prevTrackId;
    const prevDeck = shuffleOrder;
    shuffleOrder = mergeNativeShuffleWindow(shuffleOrder, nativeSt.shuffleOrder, qIds, activeId);
    const trackActuallyChanged = Boolean(nativeSt.trackId && nativeSt.trackId !== prevTrackId);
    const pendingReconcile =
      pendingNativeHistoryReconcile && nativeSt.trackId === pendingNativeHistoryReconcile.toId
        ? pendingNativeHistoryReconcile
        : null;
    if (trackActuallyChanged || pendingReconcile) {
      const fromId = pendingReconcile ? pendingReconcile.fromId : prevTrackId;
      const playedInBg = computeBackgroundPlayedTrackIds(nativeSt.shuffleOrder, fromId, nativeSt.trackId);
      if (pendingReconcile) {
        // 以切歌前的历史基线和原生真实洗牌序重放，避免重复记录或漏记跨轮中间曲目
        shuffleHistory = [...pendingReconcile.baseHistory];
        pendingNativeHistoryReconcile = null;
      }
      if (playedInBg.length > 0) {
        for (const tid of playedInBg) {
          recordShuffleHistory(tid, 'shuffle');
        }
        shuffleRedo = [];
        syncedShuffleFromNative = true;
      }
    }
    if (shuffleOrder !== prevDeck) {
      pendingNextRoundShuffleOrder = null;
    }
    if (st.queue.length <= NATIVE_QUEUE_WINDOW_SIZE) {
      const cleanQueueIds = qIds.map((id) => ({ id }) as NativeQueueTrackItem);
      lastSyncedQueueSig = buildQueueSyncSig(st, cleanQueueIds, shuffleOrder);
    } else {
      lastSyncedNativeWindowIds = [...nativeSt.shuffleOrder];
      lastSyncedWindowLoopMode = st.loopMode;
      lastSyncedQueueRef = st.queue;
      lastSyncedFullShuffleRef = shuffleOrder;
      void syncNativePlaybackEngine(false);
    }
  } else if (
    pendingNativeHistoryReconcile &&
    (!nativeSt.trackId || nativeSt.trackId === pendingNativeHistoryReconcile.toId)
  ) {
    pendingNativeHistoryReconcile = null;
  }
  if (!nativeSt.trackId) {
    if (
      nativeSt.status === 'idle' &&
      handedOffSeq === playSeq &&
      (st.status === 'playing' || st.status === 'paused' || st.status === 'loading')
    ) {
      sleepTimerSeq += 1;
      desiredPlaying = false;
      clearPrefetchTimer();
      musicStore.setState((prev) => ({
        ...prev,
        status: 'idle',
        positionMs: 0,
        sleepTimerEndAt: null,
        sleepTimerMinutes: null,
        sleepTimerStopAfterTrack: false,
      }));
      void refreshOfflineCacheIndex();
    }
    return;
  }
  if (!st.currentTrack || st.currentTrack.id !== nativeSt.trackId) {
    if (
      nativeSt.status === 'playing' ||
      nativeSt.status === 'paused' ||
      nativeSt.status === 'loading' ||
      nativeSt.status === 'error'
    ) {
      adoptNativeTrackSwitch(nativeSt.trackId, nativeSt, { skipHistoryRecord: syncedShuffleFromNative });
    }
    return;
  }
  if (handedOffSeq === playSeq) {
    if (nativeSt.status === 'playing') {
      desiredPlaying = true;
    } else if (
      nativeSt.status === 'paused' ||
      nativeSt.status === 'idle' ||
      nativeSt.status === 'error'
    ) {
      desiredPlaying = false;
    }
  }
  musicStore.setState((prev) => ({
    ...prev,
    status: nativeSt.status,
    positionMs: nativeSt.positionMs,
    durationMs: nativeSt.durationMs > 0 ? nativeSt.durationMs : prev.durationMs,
    sleepTimerEndAt: nativeSt.sleepTimerEndAt > 0 ? nativeSt.sleepTimerEndAt : null,
    sleepTimerStopAfterTrack:
      typeof nativeSt.stopAfterCurrentTrack === 'boolean'
        ? nativeSt.stopAfterCurrentTrack
        : prev.sleepTimerStopAfterTrack,
    errorMessage: nativeSt.error ?? (nativeSt.status === 'playing' ? null : prev.errorMessage),
    engineDiagnostic: nativeSt.engineDiagnostic ?? prev.engineDiagnostic,
  }));
  void refreshOfflineCacheIndex();
}

function ensureControllerInitialized(): void {
  if (initialized) return;
  initialized = true;

  syncNativePlaybackEngine(true);
  // 仅在队列/循环/音质/自动缓存/音源或当前曲目所属音源变化时同步原生引擎，避免 500ms 播放进度心跳重复遍历 300 首曲目
  let prevSyncSlice = (() => {
    const s = musicStore.getState();
    return {
      queue: s.queue,
      loopMode: s.loopMode,
      quality: s.quality,
      autoCacheEnabled: s.autoCacheEnabled,
      sources: s.sources,
      activeSourceId: s.activeSourceId,
      currentTrackId: s.currentTrack?.id ?? null,
      currentTrackSourceId: s.currentTrack?.sourceId ?? null,
    };
  })();
  musicStore.subscribe(() => {
    const s = musicStore.getState();
    const curTrackId = s.currentTrack?.id ?? null;
    const curTrackSourceId = s.currentTrack?.sourceId ?? null;
    const largeTrackMoved =
      s.queue.length > NATIVE_QUEUE_WINDOW_SIZE && curTrackId !== prevSyncSlice.currentTrackId;
    if (
      s.queue !== prevSyncSlice.queue ||
      s.loopMode !== prevSyncSlice.loopMode ||
      s.quality !== prevSyncSlice.quality ||
      s.autoCacheEnabled !== prevSyncSlice.autoCacheEnabled ||
      s.sources !== prevSyncSlice.sources ||
      s.activeSourceId !== prevSyncSlice.activeSourceId ||
      curTrackSourceId !== prevSyncSlice.currentTrackSourceId ||
      largeTrackMoved
    ) {
      const enteredShuffle = s.loopMode === 'shuffle' && prevSyncSlice.loopMode !== 'shuffle';
      const loopModeChanged = s.loopMode !== prevSyncSlice.loopMode;
      const prevSources = prevSyncSlice.sources;
      prevSyncSlice = {
        queue: s.queue,
        loopMode: s.loopMode,
        quality: s.quality,
        autoCacheEnabled: s.autoCacheEnabled,
        sources: s.sources,
        activeSourceId: s.activeSourceId,
        currentTrackId: curTrackId,
        currentTrackSourceId: curTrackSourceId,
      };
      if (loopModeChanged) {
        pendingNativeHistoryReconcile = null;
      }
      // F14：删除音源时立即清理该源热缓存并作废其尚未移交的在途解析，阻止迟到响应携旧凭据起播
      if (s.sources !== prevSources) {
        const curIds = new Set(s.sources.map((src) => src.id));
        const removedIds = prevSources.filter((src) => !curIds.has(src.id)).map((src) => src.id);
        for (const rid of removedIds) {
          clearCachedStreamsForSource(rid);
        }
        if (
          activeResolveSourceId &&
          removedIds.includes(activeResolveSourceId) &&
          handedOffSeq !== playSeq
        ) {
          playSeq += 1;
          userActionSeq += 1;
          activeResolveSourceId = null;
          desiredPlaying = false;
          clearPrefetchTimer();
          if (s.status === 'loading') {
            musicStore.setState({
              status: 'error',
              errorMessage: '该曲目对应的音源已被移除',
              lyricsLoading: false,
            });
          }
        }
      }
      if (enteredShuffle && s.queue.length > 0) {
        shuffleOrder = buildShuffleOrder(
          s.queue.map((t) => t.id),
          s.currentTrack?.id,
        );
        pendingNextRoundShuffleOrder = null;
      }
      syncNativePlaybackEngine(false);
    }
  });

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        void syncPlaybackStateFromNative();
      }
    });
  }

  // 白噪音开启时自动互斥暂停音乐
  onAudioFocusClaimed((channel) => {
    if (channel === 'soundscape') {
      const st = musicStore.getState();
      if (desiredPlaying || st.status === 'playing' || st.status === 'loading') {
        void pauseMusic();
      }
    }
  });

  subscribeMusicEvents(
    (ev) => {
      const st = musicStore.getState();
      // 冷启动或后台桌宠起播后尚未加载前端 currentTrack 时，直接接管原生当前曲目，防止出现 status=playing 但 currentTrack=null 导致暂停失效
      if (ev.trackId && !st.currentTrack) {
        if (
          ev.status === 'playing' ||
          ev.status === 'paused' ||
          ev.status === 'loading' ||
          ev.status === 'error'
        ) {
          adoptNativeTrackSwitch(ev.trackId, ev);
        }
        return;
      }
      // 忽略来自已被切走的旧曲目的迟到事件，彻底消除「切到下一首却被上一首状态覆写」
      if (ev.trackId && st.currentTrack && ev.trackId !== st.currentTrack.id) {
        return;
      }
      // F12：新代次尚在解析中未移交底层时，忽略旧播放流迟到心跳，防止把 loading 覆写回 playing 或触发脏预取
      if (handedOffSeq !== playSeq && st.status === 'loading') {
        return;
      }
      // 若热缓存直链失效导致播放器报解码/加载错，自动清掉该条缓存并静默重新解析一次
      if (
        ev.status === 'error' &&
        currentPlayedFromStreamCache &&
        currentStreamCacheKey &&
        st.currentTrack &&
        desiredPlaying
      ) {
        streamUrlCache.delete(currentStreamCacheKey);
        currentPlayedFromStreamCache = false;
        currentStreamCacheKey = '';
        void playTrack(st.currentTrack, st.queue, { bypassStreamCache: true });
        return;
      }

      // 与原生远程播控（锁屏/通知栏/蓝牙耳机/桌面歌词/桌宠）保持 desiredPlaying 同步：
      // 仅在当前没有更新的在途解析（handedOffSeq === playSeq）时接受外部播放/暂停态回写，
      // 修复通知栏恢复播放后 App 内点暂停误触发重播的同步错位；若解析失败但底层旧流仍在发声，亦同步 playing 态确保暂停按钮可立刻止音。
      if (handedOffSeq === playSeq) {
        if (ev.status === 'playing') {
          desiredPlaying = true;
        } else if (ev.status === 'paused' || ev.status === 'idle' || ev.status === 'error') {
          desiredPlaying = false;
          clearPrefetchTimer();
        }
      } else if (ev.status === 'playing' && st.status === 'error') {
        desiredPlaying = true;
      }

      musicStore.setState((prev) => ({
        ...prev,
        status: ev.status,
        positionMs: ev.positionMs,
        durationMs: ev.durationMs > 0 ? ev.durationMs : prev.durationMs,
        sleepTimerEndAt: ev.sleepTimerEndAt > 0 ? ev.sleepTimerEndAt : null,
        sleepTimerStopAfterTrack:
          typeof ev.stopAfterCurrentTrack === 'boolean'
            ? ev.stopAfterCurrentTrack
            : prev.sleepTimerStopAfterTrack,
        errorMessage: ev.error ?? (ev.status === 'playing' ? null : prev.errorMessage),
        engineDiagnostic: ev.engineDiagnostic ?? prev.engineDiagnostic,
      }));

      if (ev.status === 'playing' && desiredPlaying) {
        schedulePrefetchNextTrack(playSeq);
      }
    },
    (act) => {
      if (act.action === 'next') {
        void playNextTrack();
      } else if (act.action === 'prev') {
        void playPrevTrack();
      } else if (act.action === 'ended') {
        const curSt = musicStore.getState();
        if (curSt.sleepTimerStopAfterTrack) {
          sleepTimerSeq += 1;
          clearPrefetchTimer();
          prefetchedSeq = 0;
          desiredPlaying = false;
          musicStore.setState((prev) => ({
            ...prev,
            status: 'paused',
            lyricsLoading: false,
            sleepTimerEndAt: null,
            sleepTimerMinutes: null,
            sleepTimerStopAfterTrack: false,
          }));
          showToast('本曲播完已自动停止');
          return;
        }
        const mode = curSt.loopMode;
        if (mode === 'single') {
          const cur = curSt.currentTrack;
          if (cur) void playTrack(cur);
        } else {
          void playNextTrack();
        }
      } else if (act.action === 'sleepTimerEnded') {
        // M14 + M05：切歌解析中到期时同步推进 playSeq 与 sleepTimerSeq，作废在途解析和迟到定时回执
        sleepTimerSeq += 1;
        clearPrefetchTimer();
        prefetchedSeq = 0;
        desiredPlaying = false;
        const curSt = musicStore.getState();
        const wasAfterTrack = Boolean(curSt.sleepTimerStopAfterTrack);
        if (curSt.status === 'loading' && handedOffSeq !== playSeq) {
          playSeq += 1;
          userActionSeq += 1;
          activeResolveSourceId = null;
        }
        musicStore.setState((prev) => ({
          ...prev,
          status: prev.status === 'playing' || prev.status === 'loading' ? 'paused' : prev.status,
          lyricsLoading: false,
          sleepTimerEndAt: null,
          sleepTimerMinutes: null,
          sleepTimerStopAfterTrack: false,
        }));
        showToast(wasAfterTrack ? '本曲播完已自动停止' : '助眠音乐已按定时淡出停止');
      } else if (act.action === 'playFavorites') {
        void playFavoritePlaylist();
      } else if (act.action === 'trackChanged' && act.trackId) {
        adoptNativeTrackSwitch(act.trackId);
      }
    },
  );

  subscribeDesktopLyricEvents((ev) => {
    patchDesktopLyric({
      enabled: ev.enabled,
      locked: ev.locked,
      twoLines: ev.twoLines,
      style: ev.style,
      fontSp: ev.fontSp,
    });
    if (typeof ev.showTranslation === 'boolean') {
      setShowTranslation(ev.showTranslation);
    }
  });

  // 冷启动首次初始化时主动拉取一次原生状态，接管 App 未打开期间已由桌宠/锁屏启动或暂停的后台会话
  if (isNativeMusicAvailable()) {
    void syncPlaybackStateFromNative();
  }
}

export async function refreshOfflineCacheIndex(): Promise<number> {
  ensureControllerInitialized();
  // M07：记录查询发起前的缓存变更代次；若中途发生删/增/清空缓存，丢弃旧列表防止复活已删条目
  const epoch = cacheIndexEpoch;
  try {
    const { items, totalBytes } = await musicBridgeListCache();
    if (epoch !== cacheIndexEpoch) {
      const curMap = musicStore.getState().cachedMap;
      return Object.values(curMap).reduce((sum, n) => sum + n, 0);
    }
    const map: Record<string, number> = {};
    for (const it of items) map[it.trackId] = it.sizeBytes;
    musicStore.setState({ cachedMap: map });
    return totalBytes;
  } catch {
    return 0;
  }
}

export async function playTrack(
  track: MusicTrack,
  queue?: MusicTrack[],
  opts?: {
    bypassStreamCache?: boolean;
    preserveShufflePosition?: boolean;
    freshShuffleDeck?: boolean;
    fromShufflePrev?: boolean;
    fromShuffleRedo?: boolean;
    skipLocalCacheCheck?: boolean;
    /** 可选起始播放进度（毫秒），用于在线切换音质时无缝保留播放进度 */
    startPositionMs?: number;
  },
): Promise<void> {
  ensureControllerInitialized();
  clearPrefetchTimer();
  prefetchedSeq = 0;
  pendingQualityResumePos = null;
  pendingNativeHistoryReconcile = null;
  const seq = ++playSeq;
  userActionSeq += 1;
  desiredPlaying = true;
  currentPlayedFromStreamCache = false;
  currentStreamCacheKey = '';
  const startPosMs =
    typeof opts?.startPositionMs === 'number' && Number.isFinite(opts.startPositionMs) && opts.startPositionMs > 0
      ? Math.round(opts.startPositionMs)
      : 0;

  // 先抢占音频焦点：自动停止正在播放的白噪音
  claimAudioFocus('music');

  const st = musicStore.getState();
  const prevTrack = st.currentTrack;
  const wasActive = st.status === 'playing' || st.status === 'loading';
  const nextQueue = queue && queue.length > 0 ? queue : st.queue.length > 0 ? st.queue : [track];
  if (prevTrack && prevTrack.id !== track.id && !opts?.fromShufflePrev) {
    recordShuffleHistory(prevTrack.id, st.loopMode);
    if (!opts?.fromShuffleRedo) {
      shuffleRedo = [];
    }
  }
  if (st.loopMode === 'shuffle' && nextQueue.length > 1) {
    const qIds = nextQueue.map((t) => t.id);
    if (opts?.freshShuffleDeck) {
      shuffleOrder = buildShuffleOrder(qIds, track.id);
      shuffleHistory = [];
      shuffleRedo = [];
      pendingNextRoundShuffleOrder = null;
    } else if (opts?.preserveShufflePosition) {
      promotePendingShuffleRoundIfMatched(track.id);
      ensureShuffleDeckForQueue(nextQueue, track.id);
    } else {
      const sameQueueAsDeck =
        shuffleOrder.length > 0 && qIds.some((id) => shuffleOrder.includes(id));
      if (sameQueueAsDeck) {
        ensureShuffleDeckForQueue(nextQueue, prevTrack?.id ?? track.id);
        if (prevTrack && prevTrack.id !== track.id && shuffleOrder.includes(prevTrack.id)) {
          shuffleOrder = moveTrackAfterCurrentInShuffle(shuffleOrder, prevTrack.id, track.id);
        }
      } else {
        shuffleOrder = buildShuffleOrder(qIds, track.id);
        shuffleHistory = [];
        shuffleRedo = [];
      }
      pendingNextRoundShuffleOrder = null;
    }
  }
  const isCached = !opts?.skipLocalCacheCheck && getCachedTrackBytes(st.cachedMap, track.id) > 0;
  const cachedLyrics = lyricCache.get(track.id);

  musicStore.setState({
    currentTrack: track,
    queue: nextQueue,
    status: 'loading',
    positionMs: startPosMs,
    durationMs:
      prevTrack?.id === track.id && st.durationMs > 0
        ? st.durationMs
        : (track.durationSec ?? 0) * 1000,
    errorMessage: null,
    lyrics: cachedLyrics ?? [],
    lyricsLoading: !cachedLyrics,
    lyricOffsetMs: 0,
    miniDismissed: false,
  });

  // 切歌或同曲重载（如切换音质）前先串行暂停旧流（F12）：避免新流解析期间/失败后旧音流继续出声且污染状态机
  if (wasActive && prevTrack) {
    await musicBridgePause();
    if (seq !== playSeq || !desiredPlaying) return;
  }

  const latestSt = musicStore.getState();
  const source = resolveSourceForTrack(latestSt.sources, latestSt.activeSourceId, track);
  activeResolveSourceId = !isCached ? (source?.id ?? null) : null;

  try {
    let url = '';
    let headers: Record<string, string> | undefined;

    if (!isCached) {
      if (!source) {
        throw new Error(
          isPrivateMusicTrack(track)
            ? '该曲目所属的私有音源已移除，请重新添加原音源后再播'
            : '找不到该曲目对应的自定义音源，请先检查音源配置',
        );
      }
      const cacheKey = makeStreamCacheKey(source.id, track, latestSt.quality);
      const cachedStream = opts?.bypassStreamCache ? null : getCachedStream(cacheKey);
      if (cachedStream) {
        url = cachedStream.url;
        headers = cachedStream.headers;
        currentPlayedFromStreamCache = true;
        currentStreamCacheKey = cacheKey;
      } else {
        const stream = await resolveTrackStream(source, track, latestSt.quality);
        // R08 / F14 防护：解析完成时必须重核代次、期望播放态与音源仍有效，暂停/切歌/删源后绝不再发 play
        if (seq !== playSeq || !desiredPlaying) return;
        if (!isSourceStillValid(source)) {
          throw new Error('该曲目对应的音源已被移除或变更，已取消播放');
        }
        url = stream.url;
        headers = stream.headers;
        putCachedStream(cacheKey, stream);
        currentStreamCacheKey = cacheKey;
        if (stream.matchedPlatform && stream.matchedPlatform !== track.platform) {
          const platName = PLATFORM_LABELS[stream.matchedPlatform] ?? stream.matchedPlatform.toUpperCase();
          showToast(`原平台暂不可用，已自动切换至${platName}源播放`);
        }
      }
    }

    await syncNativePlaybackEngine(false);
    if (seq !== playSeq || !desiredPlaying) return;
    if (!isCached && source && !isSourceStillValid(source)) {
      throw new Error('该曲目对应的音源已被移除或变更，已取消播放');
    }

    activeResolveSourceId = null;
    handedOffSeq = seq;
    recordRecentTrack(track);
    // 音频最高优先级先移交原生播放器起播，随后再并发拉取歌词（避免歌词请求抢占线程/带宽拖慢起播）
    const playPromise = musicBridgePlay({
      trackId: track.id,
      title: track.title,
      artist: track.artist,
      url,
      coverUrl: track.coverUrl,
      headers,
      playSeq: seq,
      ...(startPosMs > 0 ? { startPositionMs: startPosMs } : {}),
    });
    startTrackLyricFetch(source, track, seq, isCached, cachedLyrics);
    const playRes = await playPromise;
    if (seq !== playSeq) return;
    if (playRes && playRes.ok === false) {
      handedOffSeq = 0;
      throw new Error('无法启动后台播放服务，请返回前台重试');
    }
    // M07 兜底自愈：若前端认为已离线缓存而原生发现磁盘文件实际缺失（url 为空且 fromCache===false），
    // 立即清理陈旧缓存索引并按在线音源重解析一次
    if (isCached && !url && playRes && playRes.fromCache === false && !opts?.skipLocalCacheCheck) {
      cacheIndexEpoch += 1;
      musicStore.setState((prev) => {
        const next = { ...prev.cachedMap };
        delete next[track.id];
        delete next[toMusicCacheKey(track.id)];
        return { ...prev, cachedMap: next };
      });
      await playTrack(track, nextQueue, { ...opts, skipLocalCacheCheck: true });
      return;
    }
  } catch (err) {
    if (seq !== playSeq) return;
    if (handedOffSeq === seq) handedOffSeq = 0;
    activeResolveSourceId = null;
    desiredPlaying = false;
    const msg = err instanceof Error ? err.message : '播放解析失败';
    musicStore.setState({
      status: 'error',
      errorMessage: msg,
      lyricsLoading: false,
    });
    showToast(msg);
  }
}

export async function togglePlayPause(): Promise<void> {
  ensureControllerInitialized();
  const st = musicStore.getState();
  if (!st.currentTrack) return;
  // F12：凡当前引擎正在发声（status === 'playing'），点击暂停恒定停音，绝不因内部标志错位误走重播分支
  if (st.status === 'playing' || (desiredPlaying && st.status === 'loading')) {
    await pauseMusic();
  } else if (st.status === 'paused' && handedOffSeq === playSeq) {
    desiredPlaying = true;
    claimAudioFocus('music');
    await musicBridgeResume();
  } else {
    const resumePos =
      pendingQualityResumePos && pendingQualityResumePos.trackId === st.currentTrack.id
        ? pendingQualityResumePos.positionMs
        : 0;
    await playTrack(
      st.currentTrack,
      st.queue,
      resumePos > 0 ? { startPositionMs: resumePos, preserveShufflePosition: true } : undefined,
    );
  }
}

export async function pauseMusic(): Promise<void> {
  ensureControllerInitialized();
  clearPrefetchTimer();
  prefetchedSeq = 0;
  desiredPlaying = false;
  const st = musicStore.getState();
  if (st.status === 'loading' && handedOffSeq !== playSeq) {
    // 正在解析尚未移交底层时暂停：立即递增代次作废在途解析，确保不会稍后突然响起（保留已移交缓冲态的 handedOffSeq）
    playSeq += 1;
    userActionSeq += 1;
    activeResolveSourceId = null;
  }
  if (st.status === 'playing' || st.status === 'loading') {
    musicStore.setState({ status: 'paused', lyricsLoading: false });
  }
  await musicBridgePause();
}

export async function stopAndDismissMusic(): Promise<void> {
  ensureControllerInitialized();
  clearPrefetchTimer();
  cancelInflightLyricFetch();
  prefetchedSeq = 0;
  pendingNextRoundShuffleOrder = null;
  pendingNativeHistoryReconcile = null;
  pendingQualityResumePos = null;
  shuffleHistory = [];
  shuffleRedo = [];
  desiredPlaying = false;
  activeResolveSourceId = null;
  // M05：捕获本次停止代次并同步作废全部在途定时设置，杜绝旧 stop 或延迟返回的 setMusicSleepTimer 污染关闭态
  const stopSeq = ++playSeq;
  userActionSeq += 1;
  sleepTimerSeq += 1;
  handedOffSeq = 0;
  await musicBridgeStop();
  if (stopSeq !== playSeq) return;
  musicStore.setState({
    currentTrack: null,
    status: 'idle',
    positionMs: 0,
    durationMs: 0,
    sleepTimerEndAt: null,
    sleepTimerMinutes: null,
    sleepTimerStopAfterTrack: false,
    lyrics: [],
    lyricsLoading: false,
    lyricOffsetMs: 0,
    errorMessage: null,
    engineDiagnostic: null,
    playerSheetOpen: false,
    queueSheetOpen: false,
    desktopLyricSheetOpen: false,
    miniDismissed: true,
  });
}

export async function seekMusic(positionMs: number): Promise<void> {
  ensureControllerInitialized();
  const curId = musicStore.getState().currentTrack?.id;
  if (pendingQualityResumePos && curId === pendingQualityResumePos.trackId) {
    pendingQualityResumePos = { trackId: curId, positionMs: Math.max(0, Math.round(positionMs)) };
  }
  musicStore.setState({ positionMs });
  await musicBridgeSeek(positionMs);
}

export async function playNextTrack(): Promise<void> {
  ensureControllerInitialized();
  const st = musicStore.getState();
  if (st.queue.length === 0) return;
  if (st.loopMode === 'shuffle' && st.queue.length > 1) {
    const curId = st.currentTrack?.id ?? '';
    // M19：若刚按过「上一首」，优先沿前进回放栈恢复之前离开的曲目
    while (shuffleRedo.length > 0) {
      const redoId = shuffleRedo.pop() ?? '';
      if (!redoId || redoId === curId) continue;
      const redoTrack = st.queue.find((t) => t.id === redoId);
      if (redoTrack) {
        await playTrack(redoTrack, st.queue, { preserveShufflePosition: true, fromShuffleRedo: true });
        return;
      }
    }
    const deck = ensureShuffleDeckForQueue(st.queue, st.currentTrack?.id);
    const deckIdx = curId ? deck.indexOf(curId) : -1;
    let targetId = '';
    if (deckIdx >= 0 && deckIdx + 1 < deck.length) {
      targetId = deck[deckIdx + 1];
    } else {
      const validPending =
        pendingNextRoundShuffleOrder &&
        pendingNextRoundShuffleOrder.length === deck.length &&
        pendingNextRoundShuffleOrder[0] !== curId;
      if (validPending && pendingNextRoundShuffleOrder) {
        shuffleOrder = [...pendingNextRoundShuffleOrder];
        pendingNextRoundShuffleOrder = null;
        targetId = shuffleOrder[0] ?? '';
      } else {
        const step = stepShuffleNext(deck, curId);
        shuffleOrder = step.deck;
        pendingNextRoundShuffleOrder = null;
        targetId = step.nextId;
      }
    }
    const targetTrack = st.queue.find((t) => t.id === targetId) ?? st.queue[0];
    await playTrack(targetTrack, st.queue, { preserveShufflePosition: true });
    return;
  }
  const curIdx = st.currentTrack ? st.queue.findIndex((t) => t.id === st.currentTrack?.id) : -1;
  const nextIdx = (curIdx + 1) % st.queue.length;
  await playTrack(st.queue[nextIdx], st.queue);
}

export async function playPrevTrack(): Promise<void> {
  ensureControllerInitialized();
  const st = musicStore.getState();
  if (st.queue.length === 0) return;
  if (st.loopMode === 'shuffle' && st.queue.length > 1) {
    const deck = ensureShuffleDeckForQueue(st.queue, st.currentTrack?.id);
    const validIds = new Set(st.queue.map((t) => t.id));
    const prevRes = stepShufflePrevWithHistory(shuffleHistory, deck, validIds, st.currentTrack?.id);
    if (prevRes.fromHistory) {
      shuffleHistory = prevRes.remainingHistory;
      if (st.currentTrack?.id) {
        shuffleRedo.push(st.currentTrack.id);
        if (shuffleRedo.length > MAX_SHUFFLE_HISTORY) {
          shuffleRedo.splice(0, shuffleRedo.length - MAX_SHUFFLE_HISTORY);
        }
      }
    }
    const prevTrack = st.queue.find((t) => t.id === prevRes.prevId) ?? st.queue[0];
    await playTrack(prevTrack, st.queue, { preserveShufflePosition: true, fromShufflePrev: true });
    return;
  }
  const curIdx = st.currentTrack ? st.queue.findIndex((t) => t.id === st.currentTrack?.id) : 0;
  const safeIdx = curIdx >= 0 ? curIdx : 0;
  const prevIdx = (safeIdx - 1 + st.queue.length) % st.queue.length;
  await playTrack(st.queue[prevIdx], st.queue);
}

export async function changeMusicQuality(quality: MusicQuality): Promise<void> {
  ensureControllerInitialized();
  const prevQuality = musicStore.getState().quality;
  if (prevQuality === quality) return;
  setMusicQuality(quality);
  const st = musicStore.getState();
  if (!st.currentTrack) return;
  // 离线缓存音频不受在线音质切换影响，避免无效从头重播
  if (getCachedTrackBytes(st.cachedMap, st.currentTrack.id) > 0) return;
  const resumePosMs = st.positionMs > 0 ? Math.round(st.positionMs) : 0;
  // M13 + 进度无缝衔接：播放中/加载中切换音质保留当前播放进度并按新音质拉流
  if ((st.status === 'playing' || st.status === 'loading') && desiredPlaying) {
    await playTrack(st.currentTrack, st.queue, {
      ...(resumePosMs > 0 ? { startPositionMs: resumePosMs } : {}),
      preserveShufflePosition: true,
    });
  } else if (st.status === 'paused') {
    // F13：暂停态切换音质绝不自动出声，失效移交标记并记录原进度，下次主动续播时按新音质从原位置续播
    handedOffSeq = 0;
    pendingQualityResumePos =
      resumePosMs > 0 ? { trackId: st.currentTrack.id, positionMs: resumePosMs } : null;
  }
}

export async function setMusicSleepTimer(target: MusicSleepTimerTarget): Promise<boolean> {
  ensureControllerInitialized();
  // M14 + M05：按调用序号收敛，防止慢返回的前一次设置覆盖后一次取消/重设/关闭播放器
  const mySeq = ++sleepTimerSeq;
  if (target === 'after_track') {
    const res = await musicBridgeSetSleepTimer(0, { stopAfterCurrentTrack: true });
    if (mySeq !== sleepTimerSeq) {
      if (res.ok && !musicStore.getState().currentTrack) {
        void musicBridgeSetSleepTimer(0, { stopAfterCurrentTrack: false });
      }
      return false;
    }
    if (!res.ok) {
      showToast('定时设置失败，请先开始播放后再试');
      return false;
    }
    clearPrefetchTimer();
    musicStore.setState({
      sleepTimerMinutes: null,
      sleepTimerEndAt: null,
      sleepTimerStopAfterTrack: true,
    });
    return true;
  }
  if (!target || target <= 0) {
    const res = await musicBridgeSetSleepTimer(0, { stopAfterCurrentTrack: false });
    if (mySeq !== sleepTimerSeq) return false;
    if (!res.ok) {
      showToast('取消定时失败，请重试');
      return false;
    }
    musicStore.setState({
      sleepTimerMinutes: null,
      sleepTimerEndAt: null,
      sleepTimerStopAfterTrack: false,
    });
    if (musicStore.getState().status === 'playing' && desiredPlaying) {
      schedulePrefetchNextTrack(playSeq);
    }
    return true;
  }
  const res = await musicBridgeSetSleepTimer(target * 60, { stopAfterCurrentTrack: false });
  if (mySeq !== sleepTimerSeq) {
    if (res.ok && !musicStore.getState().currentTrack) {
      void musicBridgeSetSleepTimer(0, { stopAfterCurrentTrack: false });
    }
    return false;
  }
  if (!res.ok) {
    showToast('定时设置失败，请先开始播放后再试');
    return false;
  }
  const endAt =
    typeof res.sleepTimerEndAt === 'number' && res.sleepTimerEndAt > 0
      ? res.sleepTimerEndAt
      : Date.now() + target * 60 * 1000;
  musicStore.setState({
    sleepTimerMinutes: target,
    sleepTimerEndAt: endAt,
    sleepTimerStopAfterTrack: false,
  });
  return true;
}

export async function cacheTrackOffline(
  track: MusicTrack,
  opts?: { silentToast?: boolean },
): Promise<boolean> {
  ensureControllerInitialized();
  const st = musicStore.getState();
  if (st.cachingIds[track.id]) return false;

  const source = resolveSourceForTrack(st.sources, st.activeSourceId, track);
  if (!source) {
    if (!opts?.silentToast) showToast('未找到该曲目对应的音源，无法缓存');
    return false;
  }

  musicStore.setState((prev) => ({
    ...prev,
    cachingIds: { ...prev.cachingIds, [track.id]: true },
  }));

  const startClearEpoch = clearCacheEpoch;
  try {
    const cacheKey = makeStreamCacheKey(source.id, track, st.quality);
    const stream = getCachedStream(cacheKey) ?? (await resolveTrackStream(source, track, st.quality));
    if (!isSourceStillValid(source)) {
      throw new Error('该曲目对应的音源已被移除，已取消离线缓存');
    }
    if (startClearEpoch !== clearCacheEpoch) {
      throw new Error('缓存已清空，已取消本次下载');
    }
    putCachedStream(cacheKey, stream);
    const info = await musicBridgeCacheTrack({
      trackId: track.id,
      url: stream.url,
      headers: stream.headers,
      ext: stream.ext,
    });
    // R09：若下载期间用户点了「清空缓存」，撤销刚写入条目而不回填 cachedMap
    if (startClearEpoch !== clearCacheEpoch) {
      void musicBridgeRemoveCache(track.id);
      musicStore.setState((prev) => {
        const nextCaching = { ...prev.cachingIds };
        delete nextCaching[track.id];
        return { ...prev, cachingIds: nextCaching };
      });
      return false;
    }
    cacheIndexEpoch += 1;
    musicStore.setState((prev) => {
      const nextCaching = { ...prev.cachingIds };
      delete nextCaching[track.id];
      const nextCached = { ...prev.cachedMap };
      const safeKey = toMusicCacheKey(track.id);
      if (safeKey !== track.id) delete nextCached[safeKey];
      nextCached[track.id] = info.sizeBytes;
      return {
        ...prev,
        cachingIds: nextCaching,
        cachedMap: nextCached,
      };
    });
    // 顺手后台缓存配套双语 LRC 歌词，飞行模式下亦能完整滚动显示
    void fetchTrackLyricBundle(source, track, { isCached: false })
      .then((bundle) => {
        if (bundle.main) {
          void musicBridgeCacheLyric(track.id, JSON.stringify(bundle));
        }
      })
      .catch(() => {
        /* 歌词缓存失败不影响音频离线缓存 */
      });
    if (!opts?.silentToast) showToast(`已离线缓存「${track.title}」`);
    return true;
  } catch (err) {
    musicStore.setState((prev) => {
      const nextCaching = { ...prev.cachingIds };
      delete nextCaching[track.id];
      return {
        ...prev,
        cachingIds: nextCaching,
      };
    });
    if (!opts?.silentToast) showToast(err instanceof Error ? err.message : '离线缓存失败');
    return false;
  }
}

/** 取消进行中的批量离线缓存任务 */
export function cancelBatchOfflineCache(): void {
  batchCacheCancelled = true;
}

/** 串行批量离线缓存所选曲目（自动跳过已缓存项、防音源限流、实时进度回传并支持随时取消） */
export async function cacheTracksBatchOffline(
  tracks: MusicTrack[],
): Promise<{ cached: number; skipped: number; failed: number; cancelled: boolean }> {
  ensureControllerInitialized();
  if (batchCacheRunning) {
    showToast('已有离线缓存任务正在进行中');
    return { cached: 0, skipped: 0, failed: 0, cancelled: false };
  }
  const st0 = musicStore.getState();
  const pending: MusicTrack[] = [];
  let skipped = 0;
  for (const t of tracks) {
    if (getCachedTrackBytes(st0.cachedMap, t.id) > 0) skipped += 1;
    else pending.push(t);
  }
  if (pending.length === 0) {
    showToast('所选歌曲均已离线缓存');
    return { cached: 0, skipped, failed: 0, cancelled: false };
  }

  batchCacheRunning = true;
  batchCacheCancelled = false;
  let cached = 0;
  let failed = 0;
  let wasCancelled = false;

  try {
    for (let i = 0; i < pending.length; i += 1) {
      if (batchCacheCancelled) {
        wasCancelled = true;
        break;
      }
      const track = pending[i];
      musicStore.setState({
        batchCacheProgress: {
          total: pending.length,
          done: i,
          failed,
          currentTitle: track.title,
        },
      });
      const ok = await cacheTrackOffline(track, { silentToast: true });
      if (ok) cached += 1;
      else failed += 1;
      musicStore.setState({
        batchCacheProgress: {
          total: pending.length,
          done: i + 1,
          failed,
          currentTitle: track.title,
        },
      });
    }
  } finally {
    if (batchCacheCancelled) wasCancelled = true;
    batchCacheRunning = false;
    batchCacheCancelled = false;
    musicStore.setState({ batchCacheProgress: null });
    if (wasCancelled) {
      showToast(`已取消批量缓存（已完成 ${cached} 首）`);
    } else if (failed > 0) {
      showToast(`批量缓存完成：成功 ${cached} 首，失败 ${failed} 首`);
    } else {
      showToast(`已完成 ${cached} 首歌曲离线缓存`);
    }
  }

  return { cached, skipped, failed, cancelled: wasCancelled };
}

export async function removeTrackOfflineCache(trackId: string): Promise<boolean> {
  ensureControllerInitialized();
  cacheIndexEpoch += 1;
  const removed = await musicBridgeRemoveCache(trackId);
  cacheIndexEpoch += 1;
  if (removed) {
    musicStore.setState((prev) => {
      const next = { ...prev.cachedMap };
      delete next[trackId];
      delete next[toMusicCacheKey(trackId)];
      return { ...prev, cachedMap: next };
    });
    return true;
  }
  // M04：原生返回 removed=false 或抛错时绝不盲目抹除前端状态，必须回扫真实磁盘文件确认后再决定结果
  await refreshOfflineCacheIndex();
  const stillExists = getCachedTrackBytes(musicStore.getState().cachedMap, trackId) > 0;
  if (stillExists) {
    showToast('移除离线缓存失败，请重试');
    return false;
  }
  return true;
}

export async function clearAllOfflineMusicCache(): Promise<boolean> {
  ensureControllerInitialized();
  // R09：清空缓存同步取消在途批量任务并递增清空代次，杜绝刚清空又被在途下载回填
  if (batchCacheRunning) {
    batchCacheCancelled = true;
  }
  clearCacheEpoch += 1;
  cacheIndexEpoch += 1;
  const ok = await musicBridgeClearCache();
  cacheIndexEpoch += 1;
  if (ok) {
    musicStore.setState({ cachedMap: {} });
    showToast('已清空离线音乐缓存');
    return true;
  }
  await refreshOfflineCacheIndex();
  const remaining = Object.keys(musicStore.getState().cachedMap).length;
  if (remaining === 0) {
    showToast('已清空离线音乐缓存');
    return true;
  }
  showToast('部分离线缓存清理失败，请重试');
  return false;
}

export async function toggleAutoCacheEnabled(enabled: boolean): Promise<void> {
  ensureControllerInitialized();
  setAutoCacheEnabled(enabled);
  await musicBridgeSetAutoCache(enabled);
  showToast(enabled ? '已开启听过自动缓存（上限 500MB）' : '已关闭听过自动缓存');
}

export async function retryFetchLyrics(allowPublicFallback = false): Promise<void> {
  ensureControllerInitialized();
  const st = musicStore.getState();
  const track = st.currentTrack;
  if (!track || st.lyricsLoading) return;
  const seq = playSeq;
  const source = resolveSourceForTrack(st.sources, st.activeSourceId, track);
  const isCached = getCachedTrackBytes(st.cachedMap, track.id) > 0;
  musicStore.setState({ lyricsLoading: true });
  const bundle = await fetchTrackLyricBundle(source, track, {
    isCached,
    allowPublicFallback,
  });
  if (seq !== playSeq) return;
  const lines = mergeBilingualLrc(bundle.main, bundle.translation);
  putCachedLyric(track.id, lines);
  musicStore.setState({
    lyrics: lines,
    lyricsLoading: false,
  });
  pushLyricsToNative(track.id, lines, musicStore.getState().lyricOffsetMs);
  if (isCached && bundle.main) {
    void musicBridgeCacheLyric(track.id, JSON.stringify(bundle));
  }
}

export async function nudgeLyricOffset(deltaMs: number): Promise<void> {
  ensureControllerInitialized();
  const next = Math.max(-10000, Math.min(10000, musicStore.getState().lyricOffsetMs + deltaMs));
  setLyricOffsetMs(next);
  await musicBridgeSetLyricOffset(next);
}

export async function resetLyricOffset(): Promise<void> {
  ensureControllerInitialized();
  setLyricOffsetMs(0);
  await musicBridgeSetLyricOffset(0);
}

export async function toggleTranslationDisplay(): Promise<void> {
  ensureControllerInitialized();
  const st = musicStore.getState();
  const hasTrans = countTranslatedLines(st.lyrics) > 0;
  if (hasTrans) {
    const next = !st.showTranslation;
    setShowTranslation(next);
    await musicBridgeSetDesktopLyricConfig({ showTranslation: next });
    return;
  }
  const track = st.currentTrack;
  if (!track || st.lyrics.length === 0) {
    showToast('当前曲目暂无歌词');
    return;
  }
  if (st.lyricsLoading) return;
  if (!st.showTranslation) {
    setShowTranslation(true);
    await musicBridgeSetDesktopLyricConfig({ showTranslation: true });
  }
  if (bilingualCheckedTrackIds.has(track.id)) {
    showToast('暂未找到该曲官方中文译文');
    return;
  }
  const seq = playSeq;
  const source = resolveSourceForTrack(st.sources, st.activeSourceId, track);
  const isCached = getCachedTrackBytes(st.cachedMap, track.id) > 0;
  musicStore.setState({ lyricsLoading: true });
  const bundle = await fetchTrackLyricBundle(source, track, {
    isCached: false,
    allowPublicFallback: true,
    forceBilingualLookup: true,
  });
  if (seq !== playSeq) return;
  bilingualCheckedTrackIds.add(track.id);
  const lines = mergeBilingualLrc(bundle.main, bundle.translation);
  if (countTranslatedLines(lines) > 0) {
    putCachedLyric(track.id, lines);
    musicStore.setState({ lyrics: lines, lyricsLoading: false });
    pushLyricsToNative(track.id, lines, musicStore.getState().lyricOffsetMs);
    if (isCached && bundle.main) {
      void musicBridgeCacheLyric(track.id, JSON.stringify(bundle));
    }
    showToast('已匹配官方中文译文');
  } else {
    musicStore.setState({ lyricsLoading: false });
    showToast('暂未找到该曲官方中文译文');
  }
}

export async function updateDesktopLyricConfig(
  patch: DesktopLyricConfigPatch,
): Promise<{ ok: boolean; needPermission?: boolean; hasPermission?: boolean }> {
  ensureControllerInitialized();
  const res = await musicBridgeSetDesktopLyricConfig(patch);
  // F15：权限未授或原生桥失败（ok === false）时一律不落盘，避免设置与真实运行态分裂
  if (res.needPermission || !res.ok) {
    return res;
  }
  const { showTranslation, accentHex: _accent, ...cfgPatch } = patch;
  void _accent;
  if (Object.keys(cfgPatch).length > 0) {
    patchDesktopLyric(cfgPatch);
  }
  if (typeof showTranslation === 'boolean') {
    setShowTranslation(showTranslation);
  }
  if (patch.enabled) {
    const st = musicStore.getState();
    if (st.currentTrack && st.lyrics.length > 0) {
      pushLyricsToNative(st.currentTrack.id, st.lyrics, st.lyricOffsetMs);
    }
  }
  return res;
}

export async function syncDesktopLyricFromNative(): Promise<DesktopLyricStatusResult> {
  ensureControllerInitialized();
  const res = await musicBridgeGetDesktopLyricStatus();
  if (res.ok === false || !isNativeMusicAvailable()) {
    return res;
  }
  patchDesktopLyric({
    enabled: res.enabled,
    locked: res.locked,
    twoLines: res.twoLines,
    style: res.style,
    fontSp: res.fontSp,
  });
  if (typeof res.showTranslation === 'boolean') {
    setShowTranslation(res.showTranslation);
  }
  return res;
}

export async function openDesktopLyricPermission(): Promise<boolean> {
  ensureControllerInitialized();
  return musicBridgeOpenOverlaySettings();
}

export function playNextInQueue(track: MusicTrack): void {
  ensureControllerInitialized();
  enqueuePlayNext(track);
  shuffleRedo = [];
  const st = musicStore.getState();
  if (st.loopMode === 'shuffle' && st.queue.length > 1) {
    ensureShuffleDeckForQueue(st.queue, st.currentTrack?.id);
    if (st.currentTrack) {
      shuffleOrder = moveTrackAfterCurrentInShuffle(shuffleOrder, st.currentTrack.id, track.id);
      pendingNextRoundShuffleOrder = null;
      syncNativePlaybackEngine(false);
    }
  }
  showToast(`已将「${track.title}」设为下一首播放`);
}

/** 播放收藏歌单（供悬浮桌宠一键音乐键及冷唤醒自动播放调用） */
export async function playFavoritePlaylist(): Promise<boolean> {
  ensureControllerInitialized();
  const { favorites, loopMode } = musicStore.getState();
  if (favorites.length === 0) {
    showToast('还没有收藏的歌曲，先去自由音乐搜索添加几首吧');
    return false;
  }
  if (loopMode === 'shuffle' && favorites.length > 1) {
    shuffleOrder = buildShuffleOrder(favorites.map((t) => t.id));
    pendingNextRoundShuffleOrder = null;
    const first = favorites.find((t) => t.id === shuffleOrder[0]) ?? favorites[0];
    await playTrack(first, favorites, { preserveShufflePosition: true });
  } else {
    await playTrack(favorites[0], favorites);
  }
  const after = musicStore.getState();
  return after.status === 'playing' || after.status === 'loading';
}

/** 将脱敏收藏摘要与当前主题强调色同步至原生共享偏好（严守 R04 不含任何凭据） */
export async function syncFavoritesManifestToNative(accentHex?: string): Promise<NativeFavoriteSummary[]> {
  const st = musicStore.getState();
  if (st.loadFault) return [];
  ensureControllerInitialized();
  const { favorites } = musicStore.getState();
  const clean: NativeFavoriteSummary[] = favorites.map((t) => {
    const safe = sanitizeTrackForBackup(t);
    return {
      id: safe.id,
      title: safe.title,
      artist: safe.artist,
      ...(safe.coverUrl ? { coverUrl: safe.coverUrl } : {}),
    };
  });
  await musicBridgeSyncFavorites(clean, accentHex);
  return clean;
}

/** 仅供单测清理内存直链、歌词热缓存、取消在途后台歌词拉取并重置洗牌牌堆 */
export function __resetMusicControllerCacheForTest(): void {
  clearPrefetchTimer();
  cancelInflightLyricFetch();
  playSeq += 1;
  userActionSeq += 1;
  prefetchedSeq = 0;
  activeResolveSourceId = null;
  shuffleOrder = [];
  shuffleHistory = [];
  shuffleRedo = [];
  pendingNextRoundShuffleOrder = null;
  pendingNativeHistoryReconcile = null;
  bilingualCheckedTrackIds.clear();
  lastSyncedQueueSig = '';
  lastSyncedLxSig = '';
  queueSyncSeq = 0;
  lxSyncSeq = 0;
  lastSyncedNativeWindowIds = [];
  lastSyncedWindowLoopMode = '';
  lastSyncedQueueRef = null;
  lastSyncedFullShuffleRef = null;
  pendingQualityResumePos = null;
  cacheIndexEpoch = 0;
  clearCacheEpoch = 0;
  sleepTimerSeq = 0;
  inflightNativeSync = Promise.resolve();
  streamUrlCache.clear();
  lyricCache.clear();
  inflightPrefetch.clear();
  desiredPlaying = false;
  handedOffSeq = 0;
  currentPlayedFromStreamCache = false;
  currentStreamCacheKey = '';
  batchCacheCancelled = false;
  batchCacheRunning = false;
}

/** 仅供单测确定性等待在途后台歌词与原生同步任务收敛（可替代易漂移的固定 sleep） */
export async function __flushMusicControllerTasksForTest(opts?: { cancelLyrics?: boolean }): Promise<void> {
  if (opts?.cancelLyrics) {
    cancelInflightLyricFetch();
  }
  await Promise.allSettled([inflightLyricTask, inflightNativeSync]);
}

/** 仅供单测读取当前洗牌牌堆顺序 */
export function __getShuffleOrderForTest(): string[] {
  return [...shuffleOrder];
}

/** 仅供单测读取当前真实已播随机历史栈 */
export function __getShuffleHistoryForTest(): string[] {
  return [...shuffleHistory];
}
