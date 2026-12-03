import { claimAudioFocus, onAudioFocusClaimed } from '../../../shared/utils/audioFocusBus';
import { showToast } from '../../../shared/store/uiStore';
import { parseLrc } from './lrcParser';
import {
  musicBridgeCacheTrack,
  musicBridgeClearCache,
  musicBridgeListCache,
  musicBridgePause,
  musicBridgePlay,
  musicBridgeRemoveCache,
  musicBridgeResume,
  musicBridgeSeek,
  musicBridgeSetSleepTimer,
  musicBridgeStop,
  subscribeMusicEvents,
} from './nativeMusicBridge';
import { musicStore, setMusicQuality } from './musicStore';
import { fetchTrackLyric, resolveTrackStream } from './sourceAdapters';
import type { MusicQuality, MusicTrack } from './types';

let initialized = false;
let playSeq = 0;

function ensureControllerInitialized(): void {
  if (initialized) return;
  initialized = true;

  // 白噪音开启时自动互斥暂停音乐
  onAudioFocusClaimed((channel) => {
    if (channel === 'soundscape') {
      const st = musicStore.getState();
      if (st.status === 'playing' || st.status === 'loading') {
        void pauseMusic();
      }
    }
  });

  subscribeMusicEvents(
    (ev) => {
      musicStore.setState((prev) => ({
        ...prev,
        status: ev.status,
        positionMs: ev.positionMs,
        durationMs: ev.durationMs > 0 ? ev.durationMs : prev.durationMs,
        sleepTimerEndAt: ev.sleepTimerEndAt > 0 ? ev.sleepTimerEndAt : null,
        errorMessage: ev.error ?? (ev.status === 'playing' ? null : prev.errorMessage),
      }));
    },
    (act) => {
      if (act.action === 'next') {
        void playNextTrack();
      } else if (act.action === 'prev') {
        void playPrevTrack();
      } else if (act.action === 'ended') {
        const mode = musicStore.getState().loopMode;
        if (mode === 'single') {
          const cur = musicStore.getState().currentTrack;
          if (cur) void playTrack(cur);
        } else {
          void playNextTrack();
        }
      } else if (act.action === 'sleepTimerEnded') {
        musicStore.setState({ sleepTimerEndAt: null, sleepTimerMinutes: null });
        showToast('助眠音乐已按定时淡出停止');
      }
    },
  );
}

export async function refreshOfflineCacheIndex(): Promise<number> {
  ensureControllerInitialized();
  try {
    const { items, totalBytes } = await musicBridgeListCache();
    const map: Record<string, number> = {};
    for (const it of items) map[it.trackId] = it.sizeBytes;
    musicStore.setState({ cachedMap: map });
    return totalBytes;
  } catch {
    return 0;
  }
}

export async function playTrack(track: MusicTrack, queue?: MusicTrack[]): Promise<void> {
  ensureControllerInitialized();
  const seq = ++playSeq;

  // 先抢占音频焦点：自动停止正在播放的白噪音
  claimAudioFocus('music');

  const st = musicStore.getState();
  const nextQueue = queue && queue.length > 0 ? queue : st.queue.length > 0 ? st.queue : [track];
  const isCached = Boolean(st.cachedMap[track.id]);

  musicStore.setState({
    currentTrack: track,
    queue: nextQueue,
    status: 'loading',
    positionMs: 0,
    durationMs: (track.durationSec ?? 0) * 1000,
    errorMessage: null,
    lyrics: [],
    lyricsLoading: true,
    miniDismissed: false,
  });

  const source = st.sources.find((s) => s.id === track.sourceId) ?? st.sources.find((s) => s.id === st.activeSourceId);

  // 并发拉取歌词（绝不阻塞音频起播）
  void fetchTrackLyric(source, track).then((rawLrc) => {
    if (seq !== playSeq) return;
    musicStore.setState({
      lyrics: parseLrc(rawLrc),
      lyricsLoading: false,
    });
  });

  try {
    let url = '';
    let headers: Record<string, string> | undefined;

    if (!isCached) {
      if (!source) {
        throw new Error('找不到该曲目对应的自定义音源，请先检查音源配置');
      }
      const stream = await resolveTrackStream(source, track, st.quality);
      if (seq !== playSeq) return;
      url = stream.url;
      headers = stream.headers;
    }

    await musicBridgePlay({
      trackId: track.id,
      title: track.title,
      artist: track.artist,
      url,
      headers,
    });
  } catch (err) {
    if (seq !== playSeq) return;
    const msg = err instanceof Error ? err.message : '播放解析失败';
    musicStore.setState({
      status: 'error',
      errorMessage: msg,
    });
    showToast(msg);
  }
}

export async function togglePlayPause(): Promise<void> {
  ensureControllerInitialized();
  const st = musicStore.getState();
  if (!st.currentTrack) return;
  if (st.status === 'playing' || st.status === 'loading') {
    await pauseMusic();
  } else if (st.status === 'paused') {
    claimAudioFocus('music');
    await musicBridgeResume();
  } else {
    await playTrack(st.currentTrack, st.queue);
  }
}

export async function pauseMusic(): Promise<void> {
  ensureControllerInitialized();
  await musicBridgePause();
}

export async function stopAndDismissMusic(): Promise<void> {
  ensureControllerInitialized();
  playSeq += 1;
  await musicBridgeStop();
  musicStore.setState({
    currentTrack: null,
    status: 'idle',
    positionMs: 0,
    durationMs: 0,
    sleepTimerEndAt: null,
    sleepTimerMinutes: null,
    lyrics: [],
    errorMessage: null,
    playerSheetOpen: false,
    miniDismissed: true,
  });
}

export async function seekMusic(positionMs: number): Promise<void> {
  ensureControllerInitialized();
  musicStore.setState({ positionMs });
  await musicBridgeSeek(positionMs);
}

export async function playNextTrack(): Promise<void> {
  ensureControllerInitialized();
  const st = musicStore.getState();
  if (st.queue.length === 0) return;
  const curIdx = st.currentTrack ? st.queue.findIndex((t) => t.id === st.currentTrack?.id) : -1;
  let nextIdx = 0;
  if (st.loopMode === 'shuffle' && st.queue.length > 1) {
    do {
      nextIdx = Math.floor(Math.random() * st.queue.length);
    } while (nextIdx === curIdx);
  } else {
    nextIdx = (curIdx + 1) % st.queue.length;
  }
  await playTrack(st.queue[nextIdx], st.queue);
}

export async function playPrevTrack(): Promise<void> {
  ensureControllerInitialized();
  const st = musicStore.getState();
  if (st.queue.length === 0) return;
  const curIdx = st.currentTrack ? st.queue.findIndex((t) => t.id === st.currentTrack?.id) : 0;
  const prevIdx = (curIdx - 1 + st.queue.length) % st.queue.length;
  await playTrack(st.queue[prevIdx], st.queue);
}

export async function changeMusicQuality(quality: MusicQuality): Promise<void> {
  ensureControllerInitialized();
  setMusicQuality(quality);
  const st = musicStore.getState();
  if (st.currentTrack && (st.status === 'playing' || st.status === 'paused')) {
    await playTrack(st.currentTrack, st.queue);
  }
}

export async function setMusicSleepTimer(minutes: number | null): Promise<void> {
  ensureControllerInitialized();
  if (!minutes || minutes <= 0) {
    await musicBridgeSetSleepTimer(0);
    musicStore.setState({ sleepTimerMinutes: null, sleepTimerEndAt: null });
    return;
  }
  await musicBridgeSetSleepTimer(minutes * 60);
  musicStore.setState({
    sleepTimerMinutes: minutes,
    sleepTimerEndAt: Date.now() + minutes * 60 * 1000,
  });
}

export async function cacheTrackOffline(track: MusicTrack): Promise<void> {
  ensureControllerInitialized();
  const st = musicStore.getState();
  if (st.cachingIds[track.id]) return;

  const source = st.sources.find((s) => s.id === track.sourceId) ?? st.sources.find((s) => s.id === st.activeSourceId);
  if (!source) {
    showToast('未找到该曲目对应的音源，无法缓存');
    return;
  }

  musicStore.setState((prev) => ({
    ...prev,
    cachingIds: { ...prev.cachingIds, [track.id]: true },
  }));

  try {
    const stream = await resolveTrackStream(source, track, st.quality);
    const info = await musicBridgeCacheTrack({
      trackId: track.id,
      url: stream.url,
      headers: stream.headers,
      ext: stream.ext,
    });
    musicStore.setState((prev) => {
      const nextCaching = { ...prev.cachingIds };
      delete nextCaching[track.id];
      return {
        ...prev,
        cachingIds: nextCaching,
        cachedMap: { ...prev.cachedMap, [track.id]: info.sizeBytes },
      };
    });
    showToast(`已离线缓存「${track.title}」`);
  } catch (err) {
    musicStore.setState((prev) => {
      const nextCaching = { ...prev.cachingIds };
      delete nextCaching[track.id];
      return { ...prev, cachingIds: nextCaching };
    });
    showToast(err instanceof Error ? err.message : '离线缓存失败');
  }
}

export async function removeTrackOfflineCache(trackId: string): Promise<void> {
  ensureControllerInitialized();
  await musicBridgeRemoveCache(trackId);
  musicStore.setState((prev) => {
    const next = { ...prev.cachedMap };
    delete next[trackId];
    return { ...prev, cachedMap: next };
  });
}

export async function clearAllOfflineMusicCache(): Promise<void> {
  ensureControllerInitialized();
  await musicBridgeClearCache();
  musicStore.setState({ cachedMap: {} });
  showToast('已清空离线音乐缓存');
}

export async function retryFetchLyrics(): Promise<void> {
  ensureControllerInitialized();
  const st = musicStore.getState();
  const track = st.currentTrack;
  if (!track || st.lyricsLoading) return;
  const seq = playSeq;
  const source = st.sources.find((s) => s.id === track.sourceId) ?? st.sources.find((s) => s.id === st.activeSourceId);
  musicStore.setState({ lyricsLoading: true });
  const rawLrc = await fetchTrackLyric(source, track);
  if (seq !== playSeq) return;
  musicStore.setState({
    lyrics: parseLrc(rawLrc),
    lyricsLoading: false,
  });
}
