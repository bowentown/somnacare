import { nativePlugin } from '../../../shared/native/nativeBridge';
import type { CachedTrackInfo, DesktopLyricConfig, LoopMode, MusicQuality, PlaybackStatus } from './types';

export interface MusicHttpRequestOpts {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'HEAD';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  /** 可选取消信号（仅在当前运行时用于中断过期歌词/检索请求，不序列化传给原生层） */
  signal?: AbortSignal;
}

export interface MusicHttpResponse {
  statusCode: number;
  body: string;
  headers: Record<string, string>;
  finalUrl: string;
}

export interface NativePlayOpts {
  trackId: string;
  title: string;
  artist: string;
  url: string;
  coverUrl?: string;
  headers?: Record<string, string>;
  /** 单调递增播放代次，供原生服务丢弃乱序/过期的异步起播 Intent */
  playSeq?: number;
  /** 可选起始播放进度（毫秒），用于在线切换音质时无缝续接当前位置 */
  startPositionMs?: number;
}

export interface SleepTimerBridgeResult {
  ok: boolean;
  sleepTimerEndAt?: number;
  stopAfterCurrentTrack?: boolean;
}

export interface MusicStateEvent {
  status: PlaybackStatus;
  trackId: string;
  positionMs: number;
  durationMs: number;
  sleepTimerEndAt: number;
  /** 是否开启「播完当前歌曲后自动停止」 */
  stopAfterCurrentTrack?: boolean;
  error?: string;
  engineDiagnostic?: string;
  /** 随机模式下原生服务当前持有的 Fisher-Yates 洗牌顺序，供前后台对齐历史 */
  shuffleOrder?: string[];
}

export interface MusicActionEvent {
  action: 'next' | 'prev' | 'ended' | 'sleepTimerEnded' | 'playFavorites' | 'trackChanged';
  trackId?: string;
}

export interface NativeFavoriteSummary {
  id: string;
  title: string;
  artist: string;
  coverUrl?: string;
}

export interface NativeQueueTrackItem {
  id: string;
  rawId: string;
  sourceId: string;
  platform: string;
  title: string;
  artist: string;
  album?: string;
  coverUrl?: string;
  extra?: Record<string, unknown>;
}

export interface DesktopLyricEvent extends DesktopLyricConfig {
  showTranslation?: boolean;
}

export interface DesktopLyricStatusResult extends DesktopLyricConfig {
  hasPermission: boolean;
  showTranslation: boolean;
  /** 原生状态查询失败时为 false，调用方不得用默认兜底值覆写已持久化配置 */
  ok?: boolean;
}

export interface DesktopLyricConfigPatch extends Partial<DesktopLyricConfig> {
  showTranslation?: boolean;
  accentHex?: string;
}

interface NativeMusicPluginApi {
  httpRequest(opts: MusicHttpRequestOpts): Promise<MusicHttpResponse>;
  play(opts: NativePlayOpts): Promise<{ ok: boolean; fromCache?: boolean }>;
  pause(): Promise<{ ok: boolean }>;
  resume(): Promise<{ ok: boolean }>;
  stop(): Promise<{ ok: boolean }>;
  seek(opts: { positionMs: number }): Promise<{ ok: boolean }>;
  setVolume(opts: { volume: number }): Promise<{ ok: boolean }>;
  setSleepTimer(opts: {
    durationSec: number;
    stopAfterCurrentTrack?: boolean;
  }): Promise<SleepTimerBridgeResult>;
  setLyrics(opts: { trackId: string; lyricsJson: string; offsetMs: number }): Promise<{ ok: boolean }>;
  setLyricOffset(opts: { offsetMs: number }): Promise<{ ok: boolean }>;
  setDesktopLyricConfig(
    opts: DesktopLyricConfigPatch,
  ): Promise<{ ok: boolean; needPermission?: boolean; hasPermission?: boolean }>;
  getDesktopLyricStatus(): Promise<DesktopLyricStatusResult>;
  openOverlaySettings(): Promise<{ ok: boolean }>;
  getStatus(): Promise<MusicStateEvent>;
  cacheTrack(opts: {
    trackId: string;
    url: string;
    headers?: Record<string, string>;
    ext?: string;
  }): Promise<CachedTrackInfo>;
  cacheLyric(opts: { trackId: string; payload: string }): Promise<{ ok: boolean }>;
  readCachedLyric(opts: { trackId: string }): Promise<{ payload: string }>;
  removeCachedTrack(opts: { trackId: string }): Promise<{ removed: boolean }>;
  listCachedTracks(): Promise<{ items: CachedTrackInfo[]; totalBytes: number }>;
  clearCache(): Promise<{ ok: boolean }>;
  syncFavoritesManifest?(opts: {
    favorites: NativeFavoriteSummary[];
    accentHex?: string;
  }): Promise<{ ok: boolean; count: number }>;
  syncPlaybackQueue?(opts: {
    queue: NativeQueueTrackItem[];
    loopMode: LoopMode;
    quality: MusicQuality;
    autoCache: boolean;
    shuffleOrder?: string[];
  }): Promise<{ ok: boolean; count: number }>;
  syncLxScript?(opts: {
    sourceId: string;
    scriptCode: string;
  }): Promise<{ ok: boolean }>;
  preloadNextTrack?(opts: {
    trackId: string;
    url: string;
    headers?: Record<string, string>;
    ext?: string;
  }): Promise<{ ok: boolean }>;
  setAutoCache?(opts: { enabled: boolean }): Promise<{ ok: boolean; enabled?: boolean }>;
  addListener?(
    eventName: 'musicState' | 'musicAction' | 'desktopLyricChanged',
    listener: (data: any) => void,
  ): Promise<{ remove: () => Promise<void> }> | { remove: () => void };
}

function getNativeMusic(): NativeMusicPluginApi | null {
  return nativePlugin<NativeMusicPluginApi>('MusicPlayer');
}

export function isNativeMusicAvailable(): boolean {
  return getNativeMusic() !== null;
}

/** 阻断回环、链路本地及 IPv4-mapped IPv6（含十六进制 [::ffff:7f00:1] 形式，R05） */
export function isBlockedMusicHost(rawHost: string): boolean {
  const lower = rawHost.trim().toLowerCase().replace(/\.+$/, '');
  if (!lower) return true;
  const bare = lower.startsWith('[') && lower.endsWith(']') ? lower.slice(1, -1) : lower;
  if (
    !bare ||
    bare === 'localhost' ||
    bare.endsWith('.localhost') ||
    bare === '127.0.0.1' ||
    bare === '0.0.0.0' ||
    bare === '::' ||
    bare === '::1' ||
    bare.startsWith('127.') ||
    bare.startsWith('0.') ||
    bare.startsWith('169.254.') ||
    bare.startsWith('fe80:')
  ) {
    return true;
  }
  if (/^(0{1,4}:){7}0{0,3}[01]$/.test(bare)) return true;
  const mappedIdx = bare.indexOf('ffff:');
  if (mappedIdx >= 0) {
    const prefix = bare.slice(0, mappedIdx);
    if (prefix === '::' || /^(0{1,4}:){5}$/.test(prefix)) {
      const tail = bare.slice(mappedIdx + 5);
      if (tail.includes('.')) {
        return tail.startsWith('127.') || tail.startsWith('0.') || tail.startsWith('169.254.');
      }
      const parts = tail.split(':');
      if (parts.length !== 2 || !/^[0-9a-f]{1,4}$/.test(parts[0]) || !/^[0-9a-f]{1,4}$/.test(parts[1])) {
        return true;
      }
      const hi = parseInt(parts[0], 16);
      const b0 = (hi >> 8) & 0xff;
      const b1 = hi & 0xff;
      return b0 === 127 || b0 === 0 || (b0 === 169 && b1 === 254);
    }
  }
  return false;
}

/** 仅允许 https（自动把 http 升级为 https，遵守 usesCleartextTraffic="false" 安全基线） */
export function normalizeMusicHttpsUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const upgraded = /^http:\/\//i.test(trimmed) ? `https://${trimmed.slice(7)}` : trimmed;
  if (!/^https:\/\//i.test(upgraded)) return null;
  try {
    const u = new URL(upgraded);
    if (isBlockedMusicHost(u.hostname)) {
      return null;
    }
    return u.toString();
  } catch {
    return null;
  }
}

// ── Web 降级播放器与内存离线缓存（桌面预览与 Playwright E2E 使用） ──
let webAudio: HTMLAudioElement | null = null;
let webTrackId = '';
let webStatus: PlaybackStatus = 'idle';
let webPlayGen = 0;
let webBaseVolume = 0.85;
let webSleepEndAt = 0;
let webStopAfterTrack = false;
let webTimerHandle: number | null = null;
const webCacheBlobs = new Map<string, { url: string; sizeBytes: number }>();
const webLyricCache = new Map<string, string>();
let webDesktopLyricState: DesktopLyricStatusResult = {
  enabled: false,
  locked: false,
  twoLines: true,
  style: 'stroke',
  fontSp: 17,
  showTranslation: true,
  hasPermission: true,
};
const stateListeners = new Set<(e: MusicStateEvent) => void>();
const actionListeners = new Set<(e: MusicActionEvent) => void>();
const desktopLyricListeners = new Set<(e: DesktopLyricEvent) => void>();
let nativeListenersBound = false;

function ensureNativeListenersBound(): void {
  const plugin = getNativeMusic();
  if (!plugin || nativeListenersBound || typeof plugin.addListener !== 'function') return;
  nativeListenersBound = true;
  void plugin.addListener('musicState', (data: MusicStateEvent) => {
    for (const fn of stateListeners) fn(data);
  });
  void plugin.addListener('musicAction', (data: MusicActionEvent) => {
    for (const fn of actionListeners) fn(data);
  });
  void plugin.addListener('desktopLyricChanged', (data: DesktopLyricEvent) => {
    for (const fn of desktopLyricListeners) fn(data);
  });
}

function emitWebState(error?: string): void {
  const posMs = webAudio ? Math.round((webAudio.currentTime || 0) * 1000) : 0;
  const durMs =
    webAudio && Number.isFinite(webAudio.duration) && webAudio.duration > 0
      ? Math.round(webAudio.duration * 1000)
      : 0;
  const ev: MusicStateEvent = {
    status: webStatus,
    trackId: webTrackId,
    positionMs: posMs,
    durationMs: durMs,
    sleepTimerEndAt: webSleepEndAt,
    stopAfterCurrentTrack: webStopAfterTrack,
    error,
  };
  for (const fn of stateListeners) fn(ev);
}

function emitWebAction(action: MusicActionEvent['action']): void {
  for (const fn of actionListeners) fn({ action });
}

function ensureWebAudio(): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null;
  if (webAudio) return webAudio;
  const audio = new Audio();
  audio.preload = 'auto';
  audio.volume = webBaseVolume;
  audio.addEventListener('playing', () => {
    webStatus = 'playing';
    emitWebState();
  });
  audio.addEventListener('pause', () => {
    if (webStatus === 'playing' || webStatus === 'loading') {
      webStatus = 'paused';
      emitWebState();
    }
  });
  audio.addEventListener('timeupdate', () => {
    emitWebState();
  });
  audio.addEventListener('loadedmetadata', () => {
    emitWebState();
  });
  audio.addEventListener('ended', () => {
    webStatus = 'paused';
    if (webStopAfterTrack) {
      webStopAfterTrack = false;
      emitWebState();
      emitWebAction('sleepTimerEnded');
      return;
    }
    emitWebState();
    emitWebAction('ended');
  });
  audio.addEventListener('error', () => {
    webStatus = 'error';
    emitWebState('浏览器无法解码或加载该音频链接（部分音源需在 Android 客户端播放）');
  });
  webAudio = audio;
  return audio;
}

function startWebSleepWatcher(): void {
  if (typeof window === 'undefined') return;
  if (webTimerHandle !== null) window.clearInterval(webTimerHandle);
  if (webSleepEndAt <= 0) {
    webTimerHandle = null;
    return;
  }
  webTimerHandle = window.setInterval(() => {
    if (webSleepEndAt <= 0) {
      if (webTimerHandle !== null) window.clearInterval(webTimerHandle);
      webTimerHandle = null;
      return;
    }
    const rem = webSleepEndAt - Date.now();
    if (rem <= 0) {
      webSleepEndAt = 0;
      if (webTimerHandle !== null) window.clearInterval(webTimerHandle);
      webTimerHandle = null;
      if (webAudio) {
        webAudio.pause();
        webAudio.volume = webBaseVolume;
      }
      webStatus = 'paused';
      emitWebState();
      emitWebAction('sleepTimerEnded');
      return;
    }
    if (rem < 8000 && webAudio) {
      const ratio = rem / 8000;
      webAudio.volume = Math.max(0, Math.min(1, webBaseVolume * ratio * ratio));
    }
    emitWebState();
  }, 500);
}

export function subscribeMusicEvents(
  onState: (e: MusicStateEvent) => void,
  onAction: (e: MusicActionEvent) => void,
): () => void {
  stateListeners.add(onState);
  actionListeners.add(onAction);
  ensureNativeListenersBound();

  return () => {
    stateListeners.delete(onState);
    actionListeners.delete(onAction);
  };
}

export function subscribeDesktopLyricEvents(onChange: (e: DesktopLyricEvent) => void): () => void {
  desktopLyricListeners.add(onChange);
  ensureNativeListenersBound();
  return () => {
    desktopLyricListeners.delete(onChange);
  };
}

export async function musicHttpRequest(opts: MusicHttpRequestOpts): Promise<MusicHttpResponse> {
  if (opts.signal?.aborted) {
    throw new Error('请求已取消');
  }
  const plugin = getNativeMusic();
  if (plugin) {
    const { signal: _signal, ...nativeOpts } = opts;
    return plugin.httpRequest(nativeOpts);
  }
  const safeUrl = normalizeMusicHttpsUrl(opts.url);
  if (!safeUrl) {
    throw new Error('仅允许访问合法 HTTPS 音乐源地址');
  }
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const onExternalAbort = () => ctrl?.abort();
  if (opts.signal && ctrl) {
    if (opts.signal.aborted) {
      ctrl.abort();
    } else {
      opts.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer =
    ctrl && typeof setTimeout !== 'undefined'
      ? setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 12000)
      : null;
  try {
    const method = (opts.method ?? 'GET').toUpperCase();
    const resp = await fetch(safeUrl, {
      method,
      headers: opts.headers,
      body: method !== 'GET' && method !== 'HEAD' ? opts.body : undefined,
      signal: ctrl?.signal,
    });
    const text = await resp.text();
    const hdrs: Record<string, string> = {};
    resp.headers.forEach((v, k) => {
      hdrs[k.toLowerCase()] = v;
    });
    return {
      statusCode: resp.status,
      body: text,
      headers: hdrs,
      finalUrl: resp.url || safeUrl,
    };
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (opts.signal) opts.signal.removeEventListener('abort', onExternalAbort);
  }
}

export async function musicBridgePlay(opts: NativePlayOpts): Promise<{ ok: boolean; fromCache?: boolean }> {
  const plugin = getNativeMusic();
  if (plugin) {
    return plugin.play(opts);
  }
  const audio = ensureWebAudio();
  if (!audio) {
    webTrackId = opts.trackId;
    webStatus = 'playing';
    emitWebState();
    return { ok: true };
  }
  const cached = webCacheBlobs.get(opts.trackId);
  const src = cached ? cached.url : opts.url;
  const gen = ++webPlayGen;
  const startPosSec =
    typeof opts.startPositionMs === 'number' && Number.isFinite(opts.startPositionMs) && opts.startPositionMs > 0
      ? opts.startPositionMs / 1000
      : 0;
  webTrackId = opts.trackId;
  webStatus = 'loading';
  emitWebState();
  audio.volume = webBaseVolume;
  audio.src = src;
  const applyStartSeek = () => {
    if (gen !== webPlayGen || startPosSec <= 0) return;
    try {
      const targetSec =
        Number.isFinite(audio.duration) && audio.duration > 1
          ? Math.min(startPosSec, Math.max(0, audio.duration - 0.5))
          : startPosSec;
      audio.currentTime = targetSec;
    } catch {
      /* 元数据就绪前忽略跳转失败 */
    }
  };
  if (startPosSec > 0) {
    audio.addEventListener('loadedmetadata', applyStartSeek, { once: true });
  }
  try {
    await audio.play();
    // R08：旧 play Promise 晚到时绝不覆盖已经切换/暂停的新播放会话状态
    if (gen !== webPlayGen) return { ok: true, fromCache: Boolean(cached) };
    if (startPosSec > 0 && audio.readyState >= 1 && Math.abs((audio.currentTime || 0) - startPosSec) > 1) {
      applyStartSeek();
    }
    webStatus = 'playing';
    emitWebState();
  } catch {
    if (gen !== webPlayGen) return { ok: true, fromCache: Boolean(cached) };
    // 浏览器无音频流或自动播放拦截时保持可观测状态
    webStatus = 'paused';
    emitWebState();
  }
  return { ok: true, fromCache: Boolean(cached) };
}

export async function musicBridgePause(): Promise<void> {
  const plugin = getNativeMusic();
  if (plugin) {
    await plugin.pause();
    return;
  }
  webPlayGen += 1;
  if (webAudio) webAudio.pause();
  if (webStatus === 'playing' || webStatus === 'loading') {
    webStatus = 'paused';
    emitWebState();
  }
}

export async function musicBridgeResume(): Promise<void> {
  const plugin = getNativeMusic();
  if (plugin) {
    await plugin.resume();
    return;
  }
  if (!webAudio) return;
  const gen = ++webPlayGen;
  try {
    await webAudio.play();
    if (gen !== webPlayGen) return;
    webStatus = 'playing';
    emitWebState();
  } catch {
    if (gen !== webPlayGen) return;
    webStatus = 'paused';
    emitWebState();
  }
}

export async function musicBridgeStop(): Promise<void> {
  const plugin = getNativeMusic();
  if (plugin) {
    await plugin.stop();
    return;
  }
  webPlayGen += 1;
  webSleepEndAt = 0;
  webStopAfterTrack = false;
  startWebSleepWatcher();
  if (webAudio) {
    webAudio.pause();
    webAudio.removeAttribute('src');
    webAudio.load();
  }
  webStatus = 'idle';
  webTrackId = '';
  emitWebState();
}

export async function musicBridgeSeek(positionMs: number): Promise<void> {
  const plugin = getNativeMusic();
  if (plugin) {
    await plugin.seek({ positionMs: Math.max(0, Math.round(positionMs)) });
    return;
  }
  if (webAudio && Number.isFinite(positionMs)) {
    webAudio.currentTime = Math.max(0, positionMs / 1000);
    emitWebState();
  }
}

export async function musicBridgeSetSleepTimer(
  durationSec: number,
  opts?: { stopAfterCurrentTrack?: boolean },
): Promise<SleepTimerBridgeResult> {
  const safeSec = Math.max(0, Math.round(durationSec));
  const stopAfter = Boolean(opts?.stopAfterCurrentTrack);
  const plugin = getNativeMusic();
  if (plugin) {
    try {
      const payload = stopAfter
        ? { durationSec: 0, stopAfterCurrentTrack: true }
        : { durationSec: safeSec, stopAfterCurrentTrack: false };
      const res = await plugin.setSleepTimer(payload);
      // M06：要求原生侧显式确认 ok === true，杜绝服务未运行或指令发送失败时的假成功
      if (res?.ok !== true) {
        return { ok: false };
      }
      return {
        ok: true,
        sleepTimerEndAt: typeof res.sleepTimerEndAt === 'number' ? res.sleepTimerEndAt : undefined,
        stopAfterCurrentTrack:
          typeof res.stopAfterCurrentTrack === 'boolean' ? res.stopAfterCurrentTrack : stopAfter,
      };
    } catch {
      return { ok: false };
    }
  }
  if (stopAfter) {
    webSleepEndAt = 0;
    webStopAfterTrack = true;
    if (webAudio) webAudio.volume = webBaseVolume;
    startWebSleepWatcher();
    emitWebState();
    return { ok: true, sleepTimerEndAt: 0, stopAfterCurrentTrack: true };
  }
  webStopAfterTrack = false;
  webSleepEndAt = safeSec > 0 ? Date.now() + safeSec * 1000 : 0;
  if (webAudio) webAudio.volume = webBaseVolume;
  startWebSleepWatcher();
  emitWebState();
  return { ok: true, sleepTimerEndAt: webSleepEndAt, stopAfterCurrentTrack: false };
}

export async function musicBridgeCacheTrack(opts: {
  trackId: string;
  url: string;
  headers?: Record<string, string>;
  ext?: string;
}): Promise<CachedTrackInfo> {
  const plugin = getNativeMusic();
  if (plugin) {
    return plugin.cacheTrack(opts);
  }
  const safeUrl = normalizeMusicHttpsUrl(opts.url);
  if (!safeUrl && !opts.url.startsWith('data:') && !opts.url.startsWith('blob:')) {
    throw new Error('仅支持缓存 HTTPS 音频地址');
  }
  const resp = await fetch(safeUrl || opts.url);
  if (!resp.ok) throw new Error(`下载失败（HTTP ${resp.status}）`);
  const blob = await resp.blob();
  const prev = webCacheBlobs.get(opts.trackId);
  if (prev) URL.revokeObjectURL(prev.url);
  const blobUrl = URL.createObjectURL(blob);
  webCacheBlobs.set(opts.trackId, { url: blobUrl, sizeBytes: blob.size });
  return { trackId: opts.trackId, sizeBytes: blob.size };
}

export async function musicBridgeRemoveCache(trackId: string): Promise<boolean> {
  const plugin = getNativeMusic();
  if (plugin) {
    try {
      const res = await plugin.removeCachedTrack({ trackId });
      return res?.removed === true;
    } catch {
      return false;
    }
  }
  const prev = webCacheBlobs.get(trackId);
  if (prev) {
    URL.revokeObjectURL(prev.url);
    webCacheBlobs.delete(trackId);
  }
  webLyricCache.delete(trackId);
  return true;
}

export async function musicBridgeListCache(): Promise<{ items: CachedTrackInfo[]; totalBytes: number }> {
  const plugin = getNativeMusic();
  if (plugin) {
    return plugin.listCachedTracks();
  }
  const items: CachedTrackInfo[] = [];
  let totalBytes = 0;
  webCacheBlobs.forEach((v, k) => {
    items.push({ trackId: k, sizeBytes: v.sizeBytes });
    totalBytes += v.sizeBytes;
  });
  return { items, totalBytes };
}

export async function musicBridgeClearCache(): Promise<boolean> {
  const plugin = getNativeMusic();
  if (plugin) {
    try {
      const res = await plugin.clearCache();
      return res?.ok !== false;
    } catch {
      return false;
    }
  }
  webCacheBlobs.forEach((v) => URL.revokeObjectURL(v.url));
  webCacheBlobs.clear();
  webLyricCache.clear();
  return true;
}

export async function musicBridgeSetLyrics(opts: {
  trackId: string;
  lyricsJson: string;
  offsetMs: number;
}): Promise<void> {
  const plugin = getNativeMusic();
  if (plugin && typeof plugin.setLyrics === 'function') {
    try {
      await plugin.setLyrics(opts);
    } catch {
      /* ignore native bridge errors */
    }
  }
}

export async function musicBridgeSetLyricOffset(offsetMs: number): Promise<void> {
  const plugin = getNativeMusic();
  if (plugin && typeof plugin.setLyricOffset === 'function') {
    try {
      await plugin.setLyricOffset({ offsetMs: Math.round(offsetMs) });
    } catch {
      /* ignore */
    }
  }
}

export async function musicBridgeSetDesktopLyricConfig(
  patch: DesktopLyricConfigPatch,
): Promise<{ ok: boolean; needPermission?: boolean; hasPermission?: boolean }> {
  const plugin = getNativeMusic();
  if (plugin && typeof plugin.setDesktopLyricConfig === 'function') {
    try {
      return await plugin.setDesktopLyricConfig(patch);
    } catch {
      return { ok: false };
    }
  }
  webDesktopLyricState = {
    ...webDesktopLyricState,
    ...(typeof patch.enabled === 'boolean' ? { enabled: patch.enabled } : {}),
    ...(typeof patch.locked === 'boolean' ? { locked: patch.locked } : {}),
    ...(typeof patch.twoLines === 'boolean' ? { twoLines: patch.twoLines } : {}),
    ...(patch.style === 'stroke' || patch.style === 'capsule' ? { style: patch.style } : {}),
    ...(typeof patch.fontSp === 'number'
      ? { fontSp: Math.max(14, Math.min(22, Math.round(patch.fontSp))) }
      : {}),
    ...(typeof patch.showTranslation === 'boolean' ? { showTranslation: patch.showTranslation } : {}),
  };
  return { ok: true, hasPermission: true };
}

export async function musicBridgeGetDesktopLyricStatus(): Promise<DesktopLyricStatusResult> {
  const plugin = getNativeMusic();
  if (plugin && typeof plugin.getDesktopLyricStatus === 'function') {
    try {
      const res = await plugin.getDesktopLyricStatus();
      return { ...res, ok: true };
    } catch {
      return { ...webDesktopLyricState, hasPermission: false, ok: false };
    }
  }
  return { ...webDesktopLyricState, ok: true };
}

export async function musicBridgeOpenOverlaySettings(): Promise<boolean> {
  const plugin = getNativeMusic();
  if (plugin && typeof plugin.openOverlaySettings === 'function') {
    try {
      const res = await plugin.openOverlaySettings();
      return Boolean(res?.ok);
    } catch {
      return false;
    }
  }
  return false;
}

export async function musicBridgeCacheLyric(trackId: string, payload: string): Promise<boolean> {
  if (!trackId || !payload) return false;
  const plugin = getNativeMusic();
  if (plugin && typeof plugin.cacheLyric === 'function') {
    try {
      const res = await plugin.cacheLyric({ trackId, payload });
      return Boolean(res?.ok);
    } catch {
      return false;
    }
  }
  webLyricCache.set(trackId, payload);
  return true;
}

export async function musicBridgeReadCachedLyric(trackId: string): Promise<string> {
  if (!trackId) return '';
  const plugin = getNativeMusic();
  if (plugin && typeof plugin.readCachedLyric === 'function') {
    try {
      const res = await plugin.readCachedLyric({ trackId });
      return typeof res?.payload === 'string' ? res.payload : '';
    } catch {
      return '';
    }
  }
  return webLyricCache.get(trackId) ?? '';
}

export async function musicBridgeSyncFavorites(
  favorites: NativeFavoriteSummary[],
  accentHex?: string,
): Promise<void> {
  const plugin = getNativeMusic();
  if (plugin && typeof plugin.syncFavoritesManifest === 'function') {
    try {
      await plugin.syncFavoritesManifest({ favorites, accentHex });
    } catch {
      /* ignore */
    }
  }
}

export async function musicBridgeGetStatus(): Promise<MusicStateEvent | null> {
  const plugin = getNativeMusic();
  if (plugin && typeof plugin.getStatus === 'function') {
    try {
      return await plugin.getStatus();
    } catch {
      return null;
    }
  }
  return {
    status: webStatus,
    trackId: webTrackId,
    positionMs: webAudio ? Math.round((webAudio.currentTime || 0) * 1000) : 0,
    durationMs:
      webAudio && Number.isFinite(webAudio.duration) && webAudio.duration > 0
        ? Math.round(webAudio.duration * 1000)
        : 0,
    sleepTimerEndAt: webSleepEndAt,
    stopAfterCurrentTrack: webStopAfterTrack,
  };
}

export async function musicBridgeSyncQueue(opts: {
  queue: NativeQueueTrackItem[];
  loopMode: LoopMode;
  quality: MusicQuality;
  autoCache: boolean;
  shuffleOrder?: string[];
}): Promise<boolean> {
  const plugin = getNativeMusic();
  if (plugin && typeof plugin.syncPlaybackQueue === 'function') {
    try {
      const res = await plugin.syncPlaybackQueue(opts);
      return res?.ok !== false;
    } catch {
      return false;
    }
  }
  return true;
}

export async function musicBridgeSyncLxScript(opts: {
  sourceId: string;
  scriptCode: string;
}): Promise<boolean> {
  const plugin = getNativeMusic();
  if (plugin && typeof plugin.syncLxScript === 'function') {
    try {
      const res = await plugin.syncLxScript(opts);
      return res?.ok !== false;
    } catch {
      return false;
    }
  }
  return true;
}

export async function musicBridgePreloadNext(opts: {
  trackId: string;
  url: string;
  headers?: Record<string, string>;
  ext?: string;
}): Promise<void> {
  const plugin = getNativeMusic();
  if (plugin && typeof plugin.preloadNextTrack === 'function') {
    try {
      await plugin.preloadNextTrack(opts);
    } catch {
      /* ignore */
    }
  }
}

export async function musicBridgeSetAutoCache(enabled: boolean): Promise<boolean> {
  const plugin = getNativeMusic();
  if (plugin && typeof plugin.setAutoCache === 'function') {
    try {
      const res = await plugin.setAutoCache({ enabled });
      return res?.ok !== false;
    } catch {
      return false;
    }
  }
  return true;
}

/** 仅供单测主动注入状态/动作事件，验证 500ms 心跳与原生后台切歌回调 */
export function __emitMusicStateForTest(ev: MusicStateEvent): void {
  for (const fn of stateListeners) fn(ev);
}

export function __emitMusicActionForTest(ev: MusicActionEvent): void {
  for (const fn of actionListeners) fn(ev);
}
