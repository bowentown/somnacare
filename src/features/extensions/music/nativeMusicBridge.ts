import { nativePlugin } from '../../../shared/native/nativeBridge';
import type { CachedTrackInfo, PlaybackStatus } from './types';

export interface MusicHttpRequestOpts {
  url: string;
  method?: 'GET' | 'POST' | 'PUT' | 'HEAD';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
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
  headers?: Record<string, string>;
  /** 单调递增播放代次，供原生服务丢弃乱序/过期的异步起播 Intent */
  playSeq?: number;
}

export interface MusicStateEvent {
  status: PlaybackStatus;
  trackId: string;
  positionMs: number;
  durationMs: number;
  sleepTimerEndAt: number;
  error?: string;
}

export interface MusicActionEvent {
  action: 'next' | 'prev' | 'ended' | 'sleepTimerEnded';
}

interface NativeMusicPluginApi {
  httpRequest(opts: MusicHttpRequestOpts): Promise<MusicHttpResponse>;
  play(opts: NativePlayOpts): Promise<{ ok: boolean; fromCache?: boolean }>;
  pause(): Promise<{ ok: boolean }>;
  resume(): Promise<{ ok: boolean }>;
  stop(): Promise<{ ok: boolean }>;
  seek(opts: { positionMs: number }): Promise<{ ok: boolean }>;
  setVolume(opts: { volume: number }): Promise<{ ok: boolean }>;
  setSleepTimer(opts: { durationSec: number }): Promise<{ ok: boolean }>;
  getStatus(): Promise<MusicStateEvent>;
  cacheTrack(opts: {
    trackId: string;
    url: string;
    headers?: Record<string, string>;
    ext?: string;
  }): Promise<CachedTrackInfo>;
  removeCachedTrack(opts: { trackId: string }): Promise<{ removed: boolean }>;
  listCachedTracks(): Promise<{ items: CachedTrackInfo[]; totalBytes: number }>;
  clearCache(): Promise<{ ok: boolean }>;
  addListener?(
    eventName: 'musicState' | 'musicAction',
    listener: (data: any) => void,
  ): Promise<{ remove: () => Promise<void> }> | { remove: () => void };
}

function getNativeMusic(): NativeMusicPluginApi | null {
  return nativePlugin<NativeMusicPluginApi>('MusicPlayer');
}

export function isNativeMusicAvailable(): boolean {
  return getNativeMusic() !== null;
}

/** 仅允许 https（自动把 http 升级为 https，遵守 usesCleartextTraffic="false" 安全基线） */
export function normalizeMusicHttpsUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const upgraded = /^http:\/\//i.test(trimmed) ? `https://${trimmed.slice(7)}` : trimmed;
  if (!/^https:\/\//i.test(upgraded)) return null;
  try {
    const u = new URL(upgraded);
    const host = u.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '[::1]' ||
      host.startsWith('127.') ||
      host.startsWith('169.254.')
    ) {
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
let webBaseVolume = 0.85;
let webSleepEndAt = 0;
let webTimerHandle: number | null = null;
const webCacheBlobs = new Map<string, { url: string; sizeBytes: number }>();
const stateListeners = new Set<(e: MusicStateEvent) => void>();
const actionListeners = new Set<(e: MusicActionEvent) => void>();
let nativeListenersBound = false;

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

  const plugin = getNativeMusic();
  if (plugin && !nativeListenersBound && typeof plugin.addListener === 'function') {
    nativeListenersBound = true;
    void plugin.addListener('musicState', (data: MusicStateEvent) => {
      for (const fn of stateListeners) fn(data);
    });
    void plugin.addListener('musicAction', (data: MusicActionEvent) => {
      for (const fn of actionListeners) fn(data);
    });
  }

  return () => {
    stateListeners.delete(onState);
    actionListeners.delete(onAction);
  };
}

export async function musicHttpRequest(opts: MusicHttpRequestOpts): Promise<MusicHttpResponse> {
  const plugin = getNativeMusic();
  if (plugin) {
    return plugin.httpRequest(opts);
  }
  const safeUrl = normalizeMusicHttpsUrl(opts.url);
  if (!safeUrl) {
    throw new Error('仅允许访问合法 HTTPS 音乐源地址');
  }
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    ctrl && typeof setTimeout !== 'undefined'
      ? setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 12000)
      : null;
  try {
    const resp = await fetch(safeUrl, {
      method: opts.method ?? 'GET',
      headers: opts.headers,
      body: opts.body,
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
  webTrackId = opts.trackId;
  webStatus = 'loading';
  emitWebState();
  audio.volume = webBaseVolume;
  audio.src = src;
  try {
    await audio.play();
    webStatus = 'playing';
    emitWebState();
  } catch {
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
  try {
    await webAudio.play();
    webStatus = 'playing';
    emitWebState();
  } catch {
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
  webSleepEndAt = 0;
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

export async function musicBridgeSetSleepTimer(durationSec: number): Promise<void> {
  const plugin = getNativeMusic();
  if (plugin) {
    await plugin.setSleepTimer({ durationSec: Math.max(0, Math.round(durationSec)) });
    return;
  }
  webSleepEndAt = durationSec > 0 ? Date.now() + durationSec * 1000 : 0;
  if (webAudio) webAudio.volume = webBaseVolume;
  startWebSleepWatcher();
  emitWebState();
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

export async function musicBridgeRemoveCache(trackId: string): Promise<void> {
  const plugin = getNativeMusic();
  if (plugin) {
    await plugin.removeCachedTrack({ trackId });
    return;
  }
  const prev = webCacheBlobs.get(trackId);
  if (prev) {
    URL.revokeObjectURL(prev.url);
    webCacheBlobs.delete(trackId);
  }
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

export async function musicBridgeClearCache(): Promise<void> {
  const plugin = getNativeMusic();
  if (plugin) {
    await plugin.clearCache();
    return;
  }
  webCacheBlobs.forEach((v) => URL.revokeObjectURL(v.url));
  webCacheBlobs.clear();
}
