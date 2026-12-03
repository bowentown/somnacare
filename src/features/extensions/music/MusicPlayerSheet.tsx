import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  CheckCircle2,
  Download,
  Heart,
  Languages,
  ListMusic,
  Loader2,
  Lock,
  Music2,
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
import { BottomSheet } from '../../../shared/ui';
import { tapTick } from '../../../shared/utils/haptics';
import { findActiveLyricIndex } from './lrcParser';
import {
  cacheTrackOffline,
  changeMusicQuality,
  nudgeLyricOffset,
  playNextTrack,
  playPrevTrack,
  playTrack,
  removeTrackOfflineCache,
  resetLyricOffset,
  retryFetchLyrics,
  seekMusic,
  setMusicSleepTimer,
  stopAndDismissMusic,
  togglePlayPause,
  toggleTranslationDisplay,
} from './musicController';
import {
  formatBytes,
  formatTimeMs,
  PLATFORM_LABELS,
  QUALITY_LABELS,
  QUALITY_SHORT_LABELS,
} from './musicFormatters';
import {
  cycleLoopMode,
  setDesktopLyricSheetOpen,
  setPlayerSheetOpen,
  setQueueSheetOpen,
  toggleFavoriteTrack,
  useMusicStore,
} from './musicStore';
import { getSupportedQualities } from './sourceAdapters';
import type { LoopMode } from './types';

const LOOP_META: Record<LoopMode, { label: string; icon: React.ElementType }> = {
  list: { label: '列表循环', icon: Repeat },
  single: { label: '单曲循环', icon: Repeat1 },
  shuffle: { label: '随机播放', icon: Shuffle },
};

const TIMER_PRESETS: Array<{ label: string; minutes: number | null }> = [
  { label: '关闭', minutes: null },
  { label: '15分', minutes: 15 },
  { label: '30分', minutes: 30 },
  { label: '45分', minutes: 45 },
  { label: '60分', minutes: 60 },
];

/** 与 ThemeConfig.surfaceElevated 对齐的精确十六进制底色，供影院歌词顶/底无痕羽化遮罩使用 */
const SHEET_SURFACE_HEX: Record<ThemeMode, string> = {
  midnight: '#141927',
  pure_dark: '#141418',
  warm_amber: '#1e1711',
  serene_blue: '#101e2d',
};

function formatOffsetSec(offsetMs: number): string {
  const sec = offsetMs / 1000;
  if (Math.abs(sec) < 0.05) return '0.0s';
  return `${sec > 0 ? '+' : ''}${sec.toFixed(1)}s`;
}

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
  const lyrics = useMusicStore((s) => s.lyrics);
  const lyricsLoading = useMusicStore((s) => s.lyricsLoading);
  const lyricOffsetMs = useMusicStore((s) => s.lyricOffsetMs);
  const showTranslation = useMusicStore((s) => s.showTranslation);
  const desktopLyric = useMusicStore((s) => s.desktopLyric);
  const errorMessage = useMusicStore((s) => s.errorMessage);
  const favorites = useMusicStore((s) => s.favorites);
  const sources = useMusicStore((s) => s.sources);
  const cachedMap = useMusicStore((s) => s.cachedMap);
  const cachingIds = useMusicStore((s) => s.cachingIds);

  const [viewMode, setViewMode] = useState<'controls' | 'lyrics'>('controls');
  const [activePopover, setActivePopover] = useState<'quality' | 'timer' | null>(null);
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
              <button
                type="button"
                aria-label="轻触唱片查看歌词"
                onClick={() => {
                  tapTick();
                  setViewMode('lyrics');
                }}
                className="relative w-[196px] h-[196px] rounded-full flex items-center justify-center cursor-pointer focus:outline-none group"
              >
                {/* 外层月轨细光环 */}
                <span
                  aria-hidden="true"
                  className="absolute -inset-2 rounded-full border border-white/[0.07] pointer-events-none"
                />

                {/* 恒速旋转黑胶盘本体（暂停时平滑停驻当前角度，不跳回 0deg） */}
                <div
                  data-testid="aurora-vinyl-disc"
                  className="relative w-full h-full rounded-full overflow-hidden flex items-center justify-center animate-music-vinyl border border-white/[0.08]"
                  style={{
                    animationPlayState: isPlaying ? 'running' : 'paused',
                    background:
                      'radial-gradient(circle at 50% 50%, #0a0d16 0%, #101522 52%, #090c14 78%, #151b2b 100%)',
                    boxShadow: `0 18px 40px -16px rgba(0, 0, 0, 0.85), 0 0 28px -12px ${theme.accentHex}55`,
                  }}
                >
                  {/* 精密 SVG 音轨同心细纹 */}
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 200 200"
                    className="absolute inset-0 w-full h-full pointer-events-none"
                  >
                    <circle cx="100" cy="100" r="93" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="0.7" />
                    <circle cx="100" cy="100" r="85" fill="none" stroke="rgba(255,255,255,0.045)" strokeWidth="0.7" />
                    <circle cx="100" cy="100" r="77" fill="none" stroke="rgba(255,255,255,0.05)" strokeWidth="0.7" />
                    <circle cx="100" cy="100" r="69" fill="none" stroke="rgba(255,255,255,0.045)" strokeWidth="0.7" />
                    <circle cx="100" cy="100" r="61" fill="none" stroke={theme.accentHex} strokeOpacity="0.22" strokeWidth="0.8" />
                  </svg>

                  {/* 中心圆形专辑封面 / 极光黑胶中心标 */}
                  <div
                    className="relative w-[104px] h-[104px] rounded-full overflow-hidden border border-white/[0.16] flex items-center justify-center shadow-inner"
                    style={{
                      backgroundImage: `radial-gradient(circle at 32% 28%, ${theme.accentHex}55, #0b1020 75%)`,
                    }}
                  >
                    {currentTrack.coverUrl ? (
                      <>
                        <img
                          src={currentTrack.coverUrl}
                          alt={currentTrack.title}
                          className="w-full h-full object-cover"
                        />
                        {/* 封面模式中心轴孔 */}
                        <span
                          aria-hidden="true"
                          className="absolute w-3.5 h-3.5 rounded-full bg-[#090c14] border border-white/30"
                        />
                      </>
                    ) : (
                      <>
                        {/* 无封面模式：极光黑胶铭牌细环 + 12 点钟轨道星点（旋转清晰可感且不遮挡音符） */}
                        <span
                          aria-hidden="true"
                          className="absolute inset-2.5 rounded-full border border-white/[0.14]"
                        />
                        <span
                          aria-hidden="true"
                          className="absolute top-[7px] left-1/2 -translate-x-1/2 w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: theme.accentHex }}
                        />
                        <Music2 className={`w-8 h-8 ${theme.accentText}`} />
                      </>
                    )}
                  </div>
                </div>

                {/* 静止高光反光层（锚定左上柔光，唱片旋转时产生真实金属光泽） */}
                <span
                  aria-hidden="true"
                  className="absolute inset-0 rounded-full pointer-events-none"
                  style={{
                    background:
                      'linear-gradient(132deg, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0.02) 32%, transparent 56%, rgba(255,255,255,0.06) 100%)',
                  }}
                />
              </button>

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
                  <span className={`text-[10.5px] tabular-nums ${remainTimerSec ? theme.accentText : theme.textMuted}`}>
                    {remainTimerSec ? `剩余 ${formatTimeMs(remainTimerSec * 1000)} · 尾声 8s 柔淡` : '未开启'}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {TIMER_PRESETS.map((p) => {
                    const selected =
                      p.minutes === null
                        ? !sleepTimerEndAt
                        : sleepTimerMinutes === p.minutes && Boolean(sleepTimerEndAt);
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
            )}

            {/* 6 键极简功能行 */}
            <div className="grid grid-cols-6 gap-1 pt-1">
              <button
                type="button"
                aria-label={isFav ? '取消收藏当前歌曲' : '收藏当前歌曲'}
                onClick={() => {
                  tapTick();
                  toggleFavoriteTrack(currentTrack);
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
                  activePopover === 'timer' || remainTimerSec !== null
                    ? `${theme.accentText} bg-white/[0.08]`
                    : `${theme.textMuted} hover:bg-white/[0.05]`
                }`}
              >
                <Timer className="w-[18px] h-[18px]" />
                <span className="text-[10px] font-medium tabular-nums">
                  {remainTimerSec !== null ? `${Math.ceil(remainTimerSec / 60)}分` : '定时'}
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
          /* 影院级无框双语歌词舞台 */
          <div className="space-y-2.5" data-no-sheet-drag>
            <div className="text-center px-4">
              <p className={`text-[13.5px] font-semibold truncate ${theme.textPrimary}`}>
                {currentTrack.title}
              </p>
              <p className={`text-[11px] truncate ${theme.textMuted}`}>{currentTrack.artist}</p>
            </div>

            <div className="relative h-[320px]">
              {/* 顶部柔和羽化渐隐遮罩 */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-0 left-0 right-0 h-10 z-10"
                style={{
                  background: `linear-gradient(to bottom, ${surfaceHex} 0%, transparent 100%)`,
                }}
              />
              {/* 底部柔和羽化渐隐遮罩 */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute bottom-0 left-0 right-0 h-12 z-10"
                style={{
                  background: `linear-gradient(to top, ${surfaceHex} 0%, transparent 100%)`,
                }}
              />

              <div className="h-full overflow-y-auto no-scrollbar px-3 py-2">
                {lyricsLoading ? (
                  <div className={`h-full flex flex-col items-center justify-center gap-2 ${theme.textMuted}`}>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span className="text-[12px]">正在获取双语歌词…</span>
                  </div>
                ) : lyrics.length === 0 ? (
                  <div className={`h-full flex flex-col items-center justify-center gap-2 ${theme.textMuted}`}>
                    <span className="text-[13.5px]">暂无歌词</span>
                    <span className="text-[11px] opacity-70">闭上眼睛，静静聆听旋律</span>
                    <button
                      type="button"
                      onClick={() => {
                        tapTick();
                        void retryFetchLyrics(true);
                      }}
                      className={`mt-1 px-3.5 py-1.5 rounded-full text-[11.5px] font-medium border ${theme.cardBorder} bg-white/[0.04] ${theme.textSecondary} cursor-pointer`}
                    >
                      重新获取歌词
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3.5 py-16 text-center">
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
                          className="block w-full px-2 py-1 rounded-xl transition-opacity cursor-pointer"
                        >
                          <span
                            className={`block leading-relaxed transition-colors ${
                              active
                                ? 'text-[17.5px] font-semibold'
                                : `${theme.textMuted} text-[13.5px] opacity-55 hover:opacity-90`
                            }`}
                            style={active ? { color: theme.accentHex } : undefined}
                          >
                            {line.text}
                          </span>
                          {showTranslation && line.translation && (
                            <span
                              className={`block mt-0.5 leading-snug ${
                                active
                                  ? `${theme.textSecondary} text-[13px]`
                                  : `${theme.textMuted} text-[11.5px] opacity-45`
                              }`}
                            >
                              {line.translation}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* 歌词微调控制条（±0.5s 偏移校准 / 译文开关 / 桌面歌词） */}
            <div
              className={`flex items-center justify-between gap-2 px-3 py-1.5 rounded-full border ${theme.cardBorder} ${theme.cardInnerBg}`}
            >
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="歌词提前 0.5 秒"
                  onClick={() => {
                    tapTick();
                    void nudgeLyricOffset(-500);
                  }}
                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${theme.textSecondary} hover:bg-white/[0.08] cursor-pointer`}
                >
                  -0.5s
                </button>
                <button
                  type="button"
                  aria-label="重置歌词时间偏移"
                  onClick={() => {
                    tapTick();
                    void resetLyricOffset();
                  }}
                  className={`px-2 py-0.5 rounded-full text-[11px] tabular-nums font-medium cursor-pointer ${
                    lyricOffsetMs !== 0 ? theme.accentText : theme.textMuted
                  }`}
                >
                  {formatOffsetSec(lyricOffsetMs)}
                </button>
                <button
                  type="button"
                  aria-label="歌词延后 0.5 秒"
                  onClick={() => {
                    tapTick();
                    void nudgeLyricOffset(500);
                  }}
                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${theme.textSecondary} hover:bg-white/[0.08] cursor-pointer`}
                >
                  +0.5s
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label={showTranslation ? '隐藏双语译文' : '显示双语译文'}
                  aria-pressed={showTranslation}
                  onClick={() => {
                    tapTick();
                    void toggleTranslationDisplay();
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                    showTranslation
                      ? `${theme.accentText} bg-white/[0.09]`
                      : `${theme.textMuted} hover:text-white`
                  }`}
                >
                  <Languages className="w-3 h-3" />
                  <span>{hasAnyTranslation ? '双语' : '译'}</span>
                </button>

                <button
                  type="button"
                  aria-label="桌面歌词设置"
                  onClick={() => {
                    tapTick();
                    setDesktopLyricSheetOpen(true);
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
                    desktopLyric.enabled
                      ? `${theme.accentText} bg-white/[0.09]`
                      : `${theme.textMuted} hover:text-white`
                  }`}
                >
                  <Captions className="w-3 h-3" />
                  <span>桌词</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </BottomSheet>
  );
};
