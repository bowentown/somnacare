import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Disc3,
  Download,
  Heart,
  Loader2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Timer,
  X,
} from 'lucide-react';
import type { ThemeConfig } from '../../../shared/theme/themeStyles';
import { BottomSheet } from '../../../shared/ui';
import { tapTick } from '../../../shared/utils/haptics';
import { findActiveLyricIndex } from './lrcParser';
import {
  cacheTrackOffline,
  changeMusicQuality,
  playNextTrack,
  playPrevTrack,
  playTrack,
  removeTrackOfflineCache,
  retryFetchLyrics,
  seekMusic,
  setMusicSleepTimer,
  stopAndDismissMusic,
  togglePlayPause,
} from './musicController';
import {
  cycleLoopMode,
  setPlayerSheetOpen,
  toggleFavoriteTrack,
  useMusicStore,
} from './musicStore';
import { getSupportedQualities } from './sourceAdapters';
import type { LoopMode, MusicQuality } from './types';

function formatTimeMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '00:00';
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const LOOP_META: Record<LoopMode, { label: string; icon: React.ElementType }> = {
  list: { label: '列表循环', icon: Repeat },
  single: { label: '单曲循环', icon: Repeat1 },
  shuffle: { label: '随机播放', icon: Shuffle },
};

const QUALITY_LABELS: Record<MusicQuality, string> = {
  '128k': '标准 128k',
  '320k': '高清 320k',
  flac: '无损 FLAC',
};

const TIMER_PRESETS: Array<{ label: string; minutes: number | null }> = [
  { label: '关闭', minutes: null },
  { label: '15分', minutes: 15 },
  { label: '30分', minutes: 30 },
  { label: '45分', minutes: 45 },
  { label: '60分', minutes: 60 },
];

export interface MusicPlayerSheetProps {
  theme: ThemeConfig;
}

export const MusicPlayerSheet: React.FC<MusicPlayerSheetProps> = ({ theme }) => {
  const open = useMusicStore((s) => s.playerSheetOpen);
  const currentTrack = useMusicStore((s) => s.currentTrack);
  const status = useMusicStore((s) => s.status);
  const positionMs = useMusicStore((s) => s.positionMs);
  const durationMs = useMusicStore((s) => s.durationMs);
  const quality = useMusicStore((s) => s.quality);
  const loopMode = useMusicStore((s) => s.loopMode);
  const sleepTimerEndAt = useMusicStore((s) => s.sleepTimerEndAt);
  const sleepTimerMinutes = useMusicStore((s) => s.sleepTimerMinutes);
  const lyrics = useMusicStore((s) => s.lyrics);
  const lyricsLoading = useMusicStore((s) => s.lyricsLoading);
  const errorMessage = useMusicStore((s) => s.errorMessage);
  const favorites = useMusicStore((s) => s.favorites);
  const sources = useMusicStore((s) => s.sources);
  const cachedMap = useMusicStore((s) => s.cachedMap);
  const cachingIds = useMusicStore((s) => s.cachingIds);

  const [viewMode, setViewMode] = useState<'controls' | 'lyrics'>('controls');
  const [scrubMs, setScrubMs] = useState<number | null>(null);
  const [remainTimerSec, setRemainTimerSec] = useState<number | null>(null);
  const activeLyricRef = useRef<HTMLButtonElement | null>(null);

  const isFav = useMemo(
    () => Boolean(currentTrack && favorites.some((f) => f.id === currentTrack.id)),
    [currentTrack, favorites],
  );
  const trackSource = useMemo(
    () => (currentTrack ? sources.find((s) => s.id === currentTrack.sourceId) : undefined),
    [currentTrack, sources],
  );
  const supportedQualities = useMemo(
    () => getSupportedQualities(trackSource, currentTrack?.platform),
    [trackSource, currentTrack?.platform],
  );
  const activeLyricIdx = useMemo(
    () => findActiveLyricIndex(lyrics, (scrubMs ?? positionMs) / 1000),
    [lyrics, scrubMs, positionMs],
  );

  // 定时淡出倒计时（墙钟对齐）
  useEffect(() => {
    if (!open || !sleepTimerEndAt) {
      setRemainTimerSec(null);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((sleepTimerEndAt - Date.now()) / 1000));
      setRemainTimerSec(rem > 0 ? rem : null);
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [open, sleepTimerEndAt]);

  // 歌词页自动平滑滚动到当前行
  useEffect(() => {
    if (!open || viewMode !== 'lyrics' || activeLyricIdx < 0) return;
    activeLyricRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [open, viewMode, activeLyricIdx]);

  if (!currentTrack) return null;

  const isPlaying = status === 'playing';
  const isLoading = status === 'loading';
  const effectiveDuration = Math.max(durationMs, (currentTrack.durationSec ?? 0) * 1000, 1000);
  const displayPos = Math.min(effectiveDuration, scrubMs ?? positionMs);
  const cachedBytes = cachedMap[currentTrack.id] ?? 0;
  const isCaching = Boolean(cachingIds[currentTrack.id]);
  const LoopIcon = LOOP_META[loopMode].icon;

  return (
    <BottomSheet
      open={open}
      onClose={() => setPlayerSheetOpen(false)}
      title={currentTrack.title}
      subtitle={`${currentTrack.artist}${currentTrack.album ? ` · ${currentTrack.album}` : ''}`}
      theme={theme}
      zIndexClass="z-[105]"
      ariaLabel="音乐播放控制面板"
      headerRight={
        <div
          className={`inline-flex items-center rounded-full p-0.5 border ${theme.cardBorder} ${theme.cardInnerBg}`}
          role="tablist"
          aria-label="视图切换"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'controls'}
            onClick={() => {
              tapTick();
              setViewMode('controls');
            }}
            className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
              viewMode === 'controls' ? `${theme.accentBg} ${theme.accentFg}` : theme.textMuted
            }`}
          >
            播放
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'lyrics'}
            onClick={() => {
              tapTick();
              setViewMode('lyrics');
            }}
            className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
              viewMode === 'lyrics' ? `${theme.accentBg} ${theme.accentFg}` : theme.textMuted
            }`}
          >
            歌词
          </button>
        </div>
      }
      footer={
        <div className="space-y-3" data-no-sheet-drag>
          {/* 进度条 */}
          <div>
            <input
              type="range"
              aria-label="播放进度"
              min={0}
              max={effectiveDuration}
              step={500}
              value={displayPos}
              onChange={(e) => setScrubMs(Number(e.target.value))}
              onMouseUp={(e) => {
                const v = Number((e.target as HTMLInputElement).value);
                setScrubMs(null);
                void seekMusic(v);
              }}
              onTouchEnd={(e) => {
                const v = Number((e.target as HTMLInputElement).value);
                setScrubMs(null);
                void seekMusic(v);
              }}
              onKeyUp={(e) => {
                const v = Number((e.target as HTMLInputElement).value);
                setScrubMs(null);
                void seekMusic(v);
              }}
              className="w-full h-1.5 rounded-full cursor-pointer accent-indigo-400"
              style={{ accentColor: theme.accentHex }}
            />
            <div className={`flex items-center justify-between text-[11px] tabular-nums mt-1 ${theme.textMuted}`}>
              <span>{formatTimeMs(displayPos)}</span>
              <span>{formatTimeMs(effectiveDuration)}</span>
            </div>
          </div>

          {/* 播放主控 */}
          <div className="flex items-center justify-between px-2">
            <button
              type="button"
              aria-label={`循环模式：${LOOP_META[loopMode].label}`}
              onClick={() => {
                tapTick();
                cycleLoopMode();
              }}
              className={`w-10 h-10 rounded-full flex items-center justify-center ${theme.textSecondary} hover:bg-white/[0.06] active:scale-95 transition-transform cursor-pointer`}
            >
              <LoopIcon className="w-[18px] h-[18px]" />
            </button>

            <button
              type="button"
              aria-label="上一首"
              onClick={() => {
                tapTick();
                void playPrevTrack();
              }}
              className={`w-11 h-11 rounded-full flex items-center justify-center ${theme.textPrimary} hover:bg-white/[0.06] active:scale-95 transition-transform cursor-pointer`}
            >
              <SkipBack className="w-5 h-5" />
            </button>

            <button
              type="button"
              aria-label={isPlaying ? '暂停播放' : '开始播放'}
              onClick={() => {
                tapTick();
                void togglePlayPause();
              }}
              className={`w-14 h-14 rounded-full flex items-center justify-center ${theme.accentBg} ${theme.accentFg} active:scale-95 transition-transform cursor-pointer shadow-lg`}
            >
              {isLoading ? (
                <Loader2 className="w-6 h-6 animate-spin" />
              ) : isPlaying ? (
                <Pause className="w-6 h-6" />
              ) : (
                <Play className="w-6 h-6 translate-x-0.5" />
              )}
            </button>

            <button
              type="button"
              aria-label="下一首"
              onClick={() => {
                tapTick();
                void playNextTrack();
              }}
              className={`w-11 h-11 rounded-full flex items-center justify-center ${theme.textPrimary} hover:bg-white/[0.06] active:scale-95 transition-transform cursor-pointer`}
            >
              <SkipForward className="w-5 h-5" />
            </button>

            <button
              type="button"
              aria-label="停止并关闭播放器"
              onClick={() => {
                tapTick();
                void stopAndDismissMusic();
              }}
              className={`w-10 h-10 rounded-full flex items-center justify-center ${theme.textMuted} hover:text-rose-300 hover:bg-white/[0.06] active:scale-95 transition-transform cursor-pointer`}
            >
              <X className="w-[18px] h-[18px]" />
            </button>
          </div>
        </div>
      }
    >
      {viewMode === 'controls' ? (
        <div className="space-y-4 py-1">
          {/* 唱片视觉徽章 + 收藏与缓存操作 */}
          <div className={`rounded-[22px] border ${theme.cardBorder} ${theme.cardInnerBg} p-4 flex items-center gap-4`}>
            <div
              className={`relative w-16 h-16 rounded-2xl border ${theme.cardBorder} flex items-center justify-center shrink-0 overflow-hidden`}
              style={{
                backgroundImage: `radial-gradient(circle at 35% 30%, ${theme.accentHex}33, rgba(15, 23, 42, 0.85))`,
              }}
            >
              {currentTrack.coverUrl ? (
                <img
                  src={currentTrack.coverUrl}
                  alt={currentTrack.title}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Disc3
                  className={`w-8 h-8 ${theme.accentText} ${isPlaying ? 'animate-spin' : ''}`}
                  style={isPlaying ? { animationDuration: '9s' } : undefined}
                />
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/[0.06] ${theme.accentText}`}>
                  {currentTrack.platform.toUpperCase()}
                </span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/[0.05] ${theme.textSecondary}`}>
                  {QUALITY_LABELS[quality]}
                </span>
                {cachedBytes > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/15 text-emerald-300">
                    已离线 {formatBytes(cachedBytes)}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => {
                    tapTick();
                    toggleFavoriteTrack(currentTrack);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                    isFav
                      ? 'bg-rose-500/15 border-rose-400/30 text-rose-300'
                      : `${theme.cardBorder} bg-white/[0.04] ${theme.textSecondary}`
                  }`}
                >
                  <Heart className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
                  <span>{isFav ? '已收藏' : '收藏'}</span>
                </button>

                <button
                  type="button"
                  disabled={isCaching}
                  onClick={() => {
                    tapTick();
                    if (cachedBytes > 0) {
                      void removeTrackOfflineCache(currentTrack.id);
                    } else {
                      void cacheTrackOffline(currentTrack);
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer disabled:opacity-60 ${
                    cachedBytes > 0
                      ? 'bg-emerald-500/12 border-emerald-400/25 text-emerald-300'
                      : `${theme.cardBorder} bg-white/[0.04] ${theme.textSecondary}`
                  }`}
                >
                  {isCaching ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : cachedBytes > 0 ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{isCaching ? '缓存中…' : cachedBytes > 0 ? '移除离线' : '离线缓存'}</span>
                </button>
              </div>
            </div>
          </div>

          {errorMessage && (
            <div className="rounded-2xl border border-rose-500/25 bg-rose-500/10 px-3.5 py-2.5 flex items-center justify-between gap-3">
              <p className="text-[12px] text-rose-200 leading-relaxed">{errorMessage}</p>
              <button
                type="button"
                onClick={() => void playTrack(currentTrack)}
                className="shrink-0 px-2.5 py-1 rounded-full bg-rose-500/25 text-rose-200 text-[11px] font-medium cursor-pointer"
              >
                重试
              </button>
            </div>
          )}

          {/* 音质切换 */}
          <div className={`rounded-[20px] border ${theme.cardBorder} ${theme.cardInnerBg} p-3.5 space-y-2.5`}>
            <div className="flex items-center justify-between">
              <span className={`text-[12px] font-medium ${theme.textSecondary}`}>播放音质</span>
              <span className={`text-[11px] ${theme.textMuted}`}>不支持时自动平滑降级</span>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {supportedQualities.map((q) => {
                const active = quality === q;
                return (
                  <button
                    key={q}
                    type="button"
                    aria-label={`切换音质为 ${QUALITY_LABELS[q]}`}
                    aria-pressed={active}
                    onClick={() => {
                      tapTick();
                      void changeMusicQuality(q);
                    }}
                    className={`px-3 py-1.5 rounded-full text-[12px] font-medium border transition-colors cursor-pointer ${
                      active
                        ? `${theme.accentBg} ${theme.accentFg} border-transparent`
                        : `${theme.cardBorder} bg-white/[0.03] ${theme.textSecondary}`
                    }`}
                  >
                    {QUALITY_LABELS[q]}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 助眠定时淡出 */}
          <div className={`rounded-[20px] border ${theme.cardBorder} ${theme.cardInnerBg} p-3.5 space-y-2.5`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Timer className={`w-3.5 h-3.5 ${theme.accentText}`} />
                <span className={`text-[12px] font-medium ${theme.textSecondary}`}>助眠定时淡出</span>
              </div>
              <span className={`text-[11px] tabular-nums ${remainTimerSec ? theme.accentText : theme.textMuted}`}>
                {remainTimerSec ? `剩余 ${formatTimeMs(remainTimerSec * 1000)} · 尾声 8s 柔淡` : '未开启'}
              </span>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {TIMER_PRESETS.map((p) => {
                const selected = p.minutes === null ? !sleepTimerEndAt : sleepTimerMinutes === p.minutes && Boolean(sleepTimerEndAt);
                return (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => {
                      tapTick();
                      void setMusicSleepTimer(p.minutes);
                    }}
                    className={`py-1.5 rounded-xl text-[11px] font-medium border transition-colors cursor-pointer ${
                      selected
                        ? `${theme.accentBg} ${theme.accentFg} border-transparent`
                        : `${theme.cardBorder} bg-white/[0.03] ${theme.textSecondary}`
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        /* 滚动歌词视图 */
        <div
          className={`rounded-[22px] border ${theme.cardBorder} ${theme.cardInnerBg} px-4 py-5 min-h-[260px] max-h-[340px] overflow-y-auto no-scrollbar`}
          data-no-sheet-drag
        >
          {lyricsLoading ? (
            <div className={`h-[220px] flex flex-col items-center justify-center gap-2 ${theme.textMuted}`}>
              <Loader2 className="w-5 h-5 animate-spin" />
              <span className="text-[12px]">正在获取歌词…</span>
            </div>
          ) : lyrics.length === 0 ? (
            <div className={`h-[220px] flex flex-col items-center justify-center gap-2 ${theme.textMuted}`}>
              <span className="text-[13px]">暂无歌词</span>
              <span className="text-[11px] opacity-70">闭上眼睛，静静聆听旋律</span>
              <button
                type="button"
                onClick={() => {
                  tapTick();
                  void retryFetchLyrics(true);
                }}
                className={`mt-1 px-3 py-1 rounded-full text-[11px] font-medium border ${theme.cardBorder} bg-white/[0.04] ${theme.textSecondary} cursor-pointer`}
              >
                重新获取歌词
              </button>
            </div>
          ) : (
            <div className="space-y-3 py-12 text-center">
              {lyrics.map((line, idx) => {
                const active = idx === activeLyricIdx;
                return (
                  <button
                    key={`${line.timeSec}-${idx}`}
                    ref={active ? activeLyricRef : undefined}
                    type="button"
                    onClick={() => {
                      if (line.timeSec >= 0) void seekMusic(Math.round(line.timeSec * 1000));
                    }}
                    className={`block w-full px-2 py-1 rounded-lg transition-colors cursor-pointer leading-relaxed ${
                      active
                        ? `${theme.textPrimary} text-[15px] font-semibold`
                        : `${theme.textMuted} text-[13px] opacity-70 hover:opacity-100`
                    }`}
                  >
                    {line.text}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </BottomSheet>
  );
};
