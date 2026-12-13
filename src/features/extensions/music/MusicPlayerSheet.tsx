import React, { useEffect, useMemo, useState } from 'react';
import {
  Captions,
  CheckCircle2,
  Download,
  Heart,
  ListMusic,
  Loader2,
  Lock,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Timer,
  X,
} from 'lucide-react';
import type { ThemeConfig, ThemeMode } from '../../../shared/theme/themeStyles';
import { showToast } from '../../../shared/store/uiStore';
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
  seekMusic,
  setMusicSleepTimer,
  stopAndDismissMusic,
  togglePlayPause,
} from './musicController';
import {
  formatBytes,
  formatTimeMs,
  getCachedTrackBytes,
  PLATFORM_LABELS,
  QUALITY_LABELS,
  QUALITY_SHORT_LABELS,
} from './musicFormatters';
import {
  cycleLoopMode,
  resolveBoundSourceForTrack,
  setDesktopLyricSheetOpen,
  setPlayerSheetOpen,
  setQueueSheetOpen,
  toggleFavoriteTrackSafe,
  useMusicStore,
} from './musicStore';
import { getSupportedQualities } from './sourceAdapters';
import { MusicLyricsStage } from './MusicLyricsStage';
import { MusicVinylDisc } from './MusicVinylDisc';
import type { LoopMode, MusicSleepTimerTarget } from './types';

const LOOP_META: Record<LoopMode, { label: string; icon: React.ElementType }> = {
  list: { label: '列表循环', icon: Repeat },
  single: { label: '单曲循环', icon: Repeat1 },
  shuffle: { label: '随机播放', icon: Shuffle },
};

const TIMER_PRESETS: Array<{ label: string; target: MusicSleepTimerTarget }> = [
  { label: '关闭', target: null },
  { label: '播完本曲', target: 'after_track' },
  { label: '15分', target: 15 },
  { label: '30分', target: 30 },
  { label: '45分', target: 45 },
  { label: '60分', target: 60 },
];

/** 与 ThemeConfig.surfaceElevated 对齐的精确十六进制底色，供影院歌词顶/底无痕羽化遮罩使用 */
const SHEET_SURFACE_HEX: Record<ThemeMode, string> = {
  midnight: '#141927',
  pure_dark: '#141418',
  warm_amber: '#1e1711',
  serene_blue: '#101e2d',
};

export interface MusicPlayerSheetProps {
  theme: ThemeConfig;
}

/**
 * 沉浸式双舞台音乐播放面板（聆听黑胶舞台 | 影院无框双语歌词）：
 * - 零 backdrop-filter: blur()，纯单层径向主题极光 + 120Hz GPU 恒速黑胶唱片；
 * - 6 键极简工具栏 + 按需展开内联音质/定时胶囊，告别层叠灰框；
 * - 无框渐变羽化双语歌词 + ±0.5s 校准 + 桌词入口。
 */
export const MusicPlayerSheet: React.FC<MusicPlayerSheetProps> = ({ theme }) => {
  const open = useMusicStore((s) => s.playerSheetOpen);
  const currentTrack = useMusicStore((s) => s.currentTrack);
  const queue = useMusicStore((s) => s.queue);
  const status = useMusicStore((s) => s.status);
  const positionMs = useMusicStore((s) => s.positionMs);
  const durationMs = useMusicStore((s) => s.durationMs);
  const quality = useMusicStore((s) => s.quality);
  const loopMode = useMusicStore((s) => s.loopMode);
  const sleepTimerEndAt = useMusicStore((s) => s.sleepTimerEndAt);
  const sleepTimerMinutes = useMusicStore((s) => s.sleepTimerMinutes);
  const sleepTimerStopAfterTrack = useMusicStore((s) => Boolean(s.sleepTimerStopAfterTrack));
  const lyrics = useMusicStore((s) => s.lyrics);
  const lyricsLoading = useMusicStore((s) => s.lyricsLoading);
  const lyricOffsetMs = useMusicStore((s) => s.lyricOffsetMs);
  const showTranslation = useMusicStore((s) => s.showTranslation);
  const desktopLyric = useMusicStore((s) => s.desktopLyric);
  const errorMessage = useMusicStore((s) => s.errorMessage);
  const engineDiagnostic = useMusicStore((s) => s.engineDiagnostic);
  const favorites = useMusicStore((s) => s.favorites);
  const sources = useMusicStore((s) => s.sources);
  const activeSourceId = useMusicStore((s) => s.activeSourceId);
  const cachedMap = useMusicStore((s) => s.cachedMap);
  const cachingIds = useMusicStore((s) => s.cachingIds);

  const [viewMode, setViewMode] = useState<'controls' | 'lyrics'>('controls');
  const [activePopover, setActivePopover] = useState<'quality' | 'timer' | null>(null);
  const [scrubMs, setScrubMs] = useState<number | null>(null);
  const [remainTimerSec, setRemainTimerSec] = useState<number | null>(null);

  const isFav = useMemo(
    () => Boolean(currentTrack && favorites.some((f) => f.id === currentTrack.id)),
    [currentTrack, favorites],
  );
  const trackSource = useMemo(
    () =>
      currentTrack
        ? resolveBoundSourceForTrack(sources, activeSourceId, currentTrack)
        : undefined,
    [currentTrack, sources, activeSourceId],
  );
  const supportedQualities = useMemo(
    () => getSupportedQualities(trackSource, currentTrack?.platform),
    [trackSource, currentTrack?.platform],
  );
  const activeLyricIdx = useMemo(
    () => findActiveLyricIndex(lyrics, (scrubMs ?? positionMs) / 1000, lyricOffsetMs / 1000),
    [lyrics, scrubMs, positionMs, lyricOffsetMs],
  );
  const hasAnyTranslation = useMemo(
    () => lyrics.some((l) => Boolean(l.translation)),
    [lyrics],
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

  if (!currentTrack) return null;

  const isPlaying = status === 'playing';
  const isLoading = status === 'loading';
  const effectiveDuration = Math.max(durationMs, (currentTrack.durationSec ?? 0) * 1000, 1000);
  const displayPos = Math.min(effectiveDuration, scrubMs ?? positionMs);
  const cachedBytes = getCachedTrackBytes(cachedMap, currentTrack.id);
  const isCaching = Boolean(cachingIds[currentTrack.id]);
  const LoopIcon = LOOP_META[loopMode].icon;
  const surfaceHex = SHEET_SURFACE_HEX[theme.id] ?? '#141927';
  const platformLabel = PLATFORM_LABELS[currentTrack.platform] ?? currentTrack.platform.toUpperCase();

  const togglePopover = (key: 'quality' | 'timer') => {
    tapTick();
    setActivePopover((prev) => (prev === key ? null : key));
  };

  return (
    <BottomSheet
      open={open}
      onClose={() => setPlayerSheetOpen(false)}
      title={currentTrack.title}
      theme={theme}
      zIndexClass="z-[105]"
      ariaLabel="音乐播放控制面板"
      hideHeader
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
              style={{
                boxShadow: `0 10px 26px -8px ${theme.accentHex}88`,
              }}
            >
              {isLoading ? (
                <Loader2 className="w-6 h-6 animate-spin" />
              ) : isPlaying ? (
                <Pause className="w-6 h-6" />
              ) : (
                <Play className="w-6 h-6" style={{ transform: 'translateX(2px)' }} />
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
      <div className="relative pt-1 pb-2">
        {/* 顶栏：极简居中「聆听 | 歌词」舞台切换 + 右侧桌词快捷键与收起 */}
        <div className="flex items-center justify-between gap-2 mb-3">
          <button
            type="button"
            aria-label="打开桌面歌词设置"
            onClick={() => {
              tapTick();
              setDesktopLyricSheetOpen(true);
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
              desktopLyric.enabled
                ? `${theme.accentBorder} bg-white/[0.08] ${theme.accentText}`
                : `${theme.cardBorder} bg-white/[0.03] ${theme.textMuted}`
            }`}
          >
            {desktopLyric.enabled && desktopLyric.locked ? (
              <Lock className="w-3 h-3" />
            ) : (
              <Captions className="w-3.5 h-3.5" />
            )}
            <span>词</span>
          </button>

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
              className={`px-3.5 py-1 rounded-full text-[11.5px] font-medium transition-colors cursor-pointer ${
                viewMode === 'controls' ? `${theme.accentBg} ${theme.accentFg}` : theme.textMuted
              }`}
            >
              聆听
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'lyrics'}
              onClick={() => {
                tapTick();
                setViewMode('lyrics');
              }}
              className={`px-3.5 py-1 rounded-full text-[11.5px] font-medium transition-colors cursor-pointer ${
                viewMode === 'lyrics' ? `${theme.accentBg} ${theme.accentFg}` : theme.textMuted
              }`}
            >
              歌词
            </button>
          </div>

          <button
            type="button"
            aria-label="收起音乐播放面板"
            onClick={() => {
              tapTick();
              setPlayerSheetOpen(false);
            }}
            className={`w-8 h-8 rounded-full flex items-center justify-center ${theme.textMuted} hover:text-white hover:bg-white/[0.08] cursor-pointer`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {viewMode === 'controls' ? (
          <div className="space-y-4">
            {/* 极光黑胶舞台（纯径向环境微光 + 恒速旋转黑胶，零 backdrop-blur） */}
            <div
              className="relative flex flex-col items-center justify-center pt-2 pb-1"
              style={{
                backgroundImage: `radial-gradient(circle at 50% 44%, ${theme.accentHex}29 0%, transparent 64%)`,
              }}
            >
              <MusicVinylDisc
                track={currentTrack}
                isPlaying={isPlaying}
                theme={theme}
                onOpenLyrics={() => setViewMode('lyrics')}
              />

              {/* 曲目主信息 */}
              <div className="mt-4 w-full text-center px-3 space-y-1">
                <h2 className={`text-[18px] font-semibold tracking-tight leading-snug truncate ${theme.textPrimary}`}>
                  {currentTrack.title}
                </h2>
                <p className={`text-[12.5px] truncate ${theme.textMuted}`}>
                  {currentTrack.artist}
                  {currentTrack.album ? ` · ${currentTrack.album}` : ''}
                </p>

                <div className="flex items-center justify-center gap-1.5 flex-wrap pt-1">
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/[0.06] ${theme.accentText}`}>
                    {platformLabel}
                  </span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/[0.05] ${theme.textSecondary}`}>
                    {QUALITY_LABELS[quality]}
                  </span>
                  {cachedBytes > 0 && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/15 text-emerald-300">
                      已离线 {formatBytes(cachedBytes)}
                    </span>
                  )}
                  {remainTimerSec !== null && (
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium tabular-nums bg-white/[0.07] ${theme.accentText}`}>
                      剩余 {formatTimeMs(remainTimerSec * 1000)}
                    </span>
                  )}
                  {remainTimerSec === null && sleepTimerStopAfterTrack && (
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/[0.07] ${theme.accentText}`}>
                      播完本曲停止
                    </span>
                  )}
                </div>
              </div>
            </div>

            {errorMessage && (
              <div className="rounded-2xl border border-rose-500/25 bg-rose-500/10 px-3.5 py-2.5 flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className="text-[12px] text-rose-200 leading-relaxed">{errorMessage}</p>
                  {engineDiagnostic && !/^quickjs:idle$/i.test(engineDiagnostic) && (
                    <p className="text-[10px] font-mono text-rose-200/90 break-all">
                      后台引擎：{engineDiagnostic}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void playTrack(currentTrack)}
                  className="shrink-0 px-2.5 py-1 rounded-full bg-rose-500/25 text-rose-200 text-[11px] font-medium cursor-pointer"
                >
                  重试
                </button>
              </div>
            )}

            {/* 按需展开的轻盈内联浮层（音质 / 助眠定时） */}
            {activePopover === 'quality' && (
              <div
                data-no-sheet-drag
                className={`rounded-[18px] border ${theme.cardBorder} ${theme.cardInnerBg} px-3.5 py-3 space-y-2`}
              >
                <div className="flex items-center justify-between">
                  <span className={`text-[11.5px] font-medium ${theme.textSecondary}`}>切换播放音质</span>
                  <span className={`text-[10.5px] ${theme.textMuted}`}>不支持时自动平滑降级</span>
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
                        className={`px-3 py-1.5 rounded-full text-[11.5px] font-medium border transition-colors cursor-pointer ${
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
            )}

            {activePopover === 'timer' && (
              <div
                data-no-sheet-drag
                className={`rounded-[18px] border ${theme.cardBorder} ${theme.cardInnerBg} px-3.5 py-3 space-y-2`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-[11.5px] font-medium ${theme.textSecondary}`}>助眠定时淡出</span>
                  <span
                    className={`text-[10.5px] tabular-nums ${
                      remainTimerSec || sleepTimerStopAfterTrack ? theme.accentText : theme.textMuted
                    }`}
                  >
                    {remainTimerSec
                      ? `剩余 ${formatTimeMs(remainTimerSec * 1000)} · 尾声 8s 柔淡`
                      : sleepTimerStopAfterTrack
                        ? '播完当前歌曲后自动停止'
                        : '未开启'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {TIMER_PRESETS.map((p) => {
                    const selected =
                      p.target === null
                        ? !sleepTimerEndAt && !sleepTimerStopAfterTrack
                        : p.target === 'after_track'
                          ? sleepTimerStopAfterTrack
                          : sleepTimerMinutes === p.target && Boolean(sleepTimerEndAt);
                    return (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => {
                          tapTick();
                          void setMusicSleepTimer(p.target);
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
            )}

            {/* 6 键极简功能行 */}
            <div className="grid grid-cols-6 gap-1 pt-1">
              <button
                type="button"
                aria-label={isFav ? '取消收藏当前歌曲' : '收藏当前歌曲'}
                onClick={() => {
                  tapTick();
                  const res = toggleFavoriteTrackSafe(currentTrack);
                  if (!res.ok) {
                    showToast('本地存储空间不足，收藏保存失败');
                  }
                }}
                className={`flex flex-col items-center justify-center gap-1 py-2 rounded-2xl transition-colors active:scale-95 cursor-pointer ${
                  isFav ? 'text-rose-400 bg-rose-500/10' : `${theme.textMuted} hover:bg-white/[0.05]`
                }`}
              >
                <Heart className={`w-[18px] h-[18px] ${isFav ? 'fill-current' : ''}`} />
                <span className="text-[10px] font-medium">{isFav ? '已藏' : '收藏'}</span>
              </button>

              <button
                type="button"
                aria-label="配置桌面歌词"
                onClick={() => {
                  tapTick();
                  setDesktopLyricSheetOpen(true);
                }}
                className={`flex flex-col items-center justify-center gap-1 py-2 rounded-2xl transition-colors active:scale-95 cursor-pointer ${
                  desktopLyric.enabled
                    ? `${theme.accentText} bg-white/[0.07]`
                    : `${theme.textMuted} hover:bg-white/[0.05]`
                }`}
              >
                <Captions className="w-[18px] h-[18px]" />
                <span className="text-[10px] font-medium">桌词</span>
              </button>

              <button
                type="button"
                aria-label="切换播放音质"
                aria-expanded={activePopover === 'quality'}
                onClick={() => togglePopover('quality')}
                className={`flex flex-col items-center justify-center gap-1 py-2 rounded-2xl transition-colors active:scale-95 cursor-pointer ${
                  activePopover === 'quality'
                    ? `${theme.accentText} bg-white/[0.08]`
                    : `${theme.textMuted} hover:bg-white/[0.05]`
                }`}
              >
                <SlidersHorizontal className="w-[18px] h-[18px]" />
                <span className="text-[10px] font-medium">{QUALITY_SHORT_LABELS[quality]}</span>
              </button>

              <button
                type="button"
                aria-label="设置助眠定时淡出"
                aria-expanded={activePopover === 'timer'}
                onClick={() => togglePopover('timer')}
                className={`flex flex-col items-center justify-center gap-1 py-2 rounded-2xl transition-colors active:scale-95 cursor-pointer ${
                  activePopover === 'timer' || remainTimerSec !== null || sleepTimerStopAfterTrack
                    ? `${theme.accentText} bg-white/[0.08]`
                    : `${theme.textMuted} hover:bg-white/[0.05]`
                }`}
              >
                <Timer className="w-[18px] h-[18px]" />
                <span className="text-[10px] font-medium tabular-nums">
                  {remainTimerSec !== null
                    ? `${Math.ceil(remainTimerSec / 60)}分`
                    : sleepTimerStopAfterTrack
                      ? '播完停'
                      : '定时'}
                </span>
              </button>

              <button
                type="button"
                aria-label={cachedBytes > 0 ? '移除离线缓存' : '离线缓存音频与歌词'}
                disabled={isCaching}
                onClick={() => {
                  tapTick();
                  if (cachedBytes > 0) void removeTrackOfflineCache(currentTrack.id);
                  else void cacheTrackOffline(currentTrack);
                }}
                className={`flex flex-col items-center justify-center gap-1 py-2 rounded-2xl transition-colors active:scale-95 cursor-pointer disabled:opacity-55 ${
                  cachedBytes > 0
                    ? 'text-emerald-300 bg-emerald-500/10'
                    : `${theme.textMuted} hover:bg-white/[0.05]`
                }`}
              >
                {isCaching ? (
                  <Loader2 className="w-[18px] h-[18px] animate-spin" />
                ) : cachedBytes > 0 ? (
                  <CheckCircle2 className="w-[18px] h-[18px]" />
                ) : (
                  <Download className="w-[18px] h-[18px]" />
                )}
                <span className="text-[10px] font-medium">
                  {isCaching ? '缓存中' : cachedBytes > 0 ? '已离线' : '缓存'}
                </span>
              </button>

              <button
                type="button"
                aria-label={`打开待播队列，共 ${queue.length} 首`}
                onClick={() => {
                  tapTick();
                  setQueueSheetOpen(true);
                }}
                className={`flex flex-col items-center justify-center gap-1 py-2 rounded-2xl transition-colors active:scale-95 cursor-pointer ${theme.textMuted} hover:bg-white/[0.05]`}
              >
                <ListMusic className="w-[18px] h-[18px]" />
                <span className="text-[10px] font-medium tabular-nums">队列 {queue.length}</span>
              </button>
            </div>
          </div>
        ) : (
          <MusicLyricsStage
            track={currentTrack}
            theme={theme}
            surfaceHex={surfaceHex}
            lyrics={lyrics}
            lyricsLoading={lyricsLoading}
            activeLyricIdx={activeLyricIdx}
            lyricOffsetMs={lyricOffsetMs}
            showTranslation={showTranslation}
            hasAnyTranslation={hasAnyTranslation}
            desktopLyric={desktopLyric}
          />
        )}
      </div>
    </BottomSheet>
  );
};
