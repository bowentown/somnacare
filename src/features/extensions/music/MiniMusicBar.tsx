import React, { lazy, Suspense, useEffect } from 'react';
import { Loader2, Music2, Pause, Play, SkipForward, X } from 'lucide-react';
import type { ThemeConfig } from '../../../shared/theme/themeStyles';
import { isNativePlatform } from '../../../shared/native/nativeBridge';
import { useUIStore } from '../../../shared/store/uiStore';
import { tapTick } from '../../../shared/utils/haptics';
import { setPlayerSheetOpen, useMusicStore } from './musicStore';

// 仅在展开对应抽屉时按需加载（保持主包极轻，零首屏负担）
const MusicPlayerSheet = lazy(() =>
  import('./MusicPlayerSheet').then((m) => ({ default: m.MusicPlayerSheet })),
);
const MusicQueueSheet = lazy(() =>
  import('./MusicQueueSheet').then((m) => ({ default: m.MusicQueueSheet })),
);
const DesktopLyricConfigSheet = lazy(() =>
  import('./DesktopLyricConfigSheet').then((m) => ({ default: m.DesktopLyricConfigSheet })),
);

const loadController = () => import('./musicController');

export interface MiniMusicBarProps {
  theme: ThemeConfig;
  hidden?: boolean;
}

/**
 * 全局 Mini 音乐播放胶囊条：
 * - 仅在加载了曲目且未手动关闭时展示，不打扰未使用音乐功能的用户；
 * - 主 Tab 界面浮于底栏 Dock 上方；二级子页（含自由音乐页）时贴底安全区轻盈停靠；
 * - 播放时左封面浮现三柱纯 GPU 声波律动；零 backdrop-filter，严格无嵌套交互元素；
 * - 动态按需挂载播放面板、待播队列与桌面歌词配置抽屉，守住主包体预算。
 */
export const MiniMusicBar: React.FC<MiniMusicBarProps> = React.memo(function MiniMusicBar({
  theme,
  hidden = false,
}) {
  const currentTrack = useMusicStore((s) => s.currentTrack);
  const favorites = useMusicStore((s) => s.favorites);
  const loadFault = useMusicStore((s) => s.loadFault);
  const status = useMusicStore((s) => s.status);
  const positionMs = useMusicStore((s) => s.positionMs);
  const durationMs = useMusicStore((s) => s.durationMs);
  const miniDismissed = useMusicStore((s) => s.miniDismissed);
  const playerSheetOpen = useMusicStore((s) => s.playerSheetOpen);
  const queueSheetOpen = useMusicStore((s) => s.queueSheetOpen);
  const desktopLyricSheetOpen = useMusicStore((s) => s.desktopLyricSheetOpen);
  const hasSubpage = useUIStore((s) => s.subpageStack.length > 0);

  // 原生端静默同步脱敏收藏清单与主题强调色，并预注册桌宠远程播控监听（只读故障态绝不用空数组覆写原生偏好）
  useEffect(() => {
    if (!isNativePlatform() || loadFault) return;
    void loadController().then((m) => m.syncFavoritesManifestToNative(theme.accentHex));
  }, [favorites, loadFault, theme.accentHex]);

  if (!currentTrack && !playerSheetOpen && !queueSheetOpen && !desktopLyricSheetOpen) {
    return null;
  }

  const isPlaying = status === 'playing';
  const isLoading = status === 'loading';
  const effectiveDuration = currentTrack
    ? Math.max(durationMs, (currentTrack.durationSec ?? 0) * 1000, 1)
    : 1;
  const progressPct = Math.max(0, Math.min(100, (positionMs / effectiveDuration) * 100));
  const showBar = Boolean(currentTrack) && !miniDismissed && !hidden;

  return (
    <>
      {showBar && currentTrack && (
        <div
          role="region"
          aria-label="迷你音乐播放条"
          data-testid="mini-music-bar"
          className={`fixed left-0 right-0 px-4 pointer-events-none select-none ${
            hasSubpage ? 'z-[65]' : 'z-[51]'
          }`}
          style={{
            bottom: hasSubpage
              ? 'calc(env(safe-area-inset-bottom, 0px) + 12px)'
              : 'calc(env(safe-area-inset-bottom, 0px) + 74px)',
          }}
        >
          <div
            className={`relative overflow-hidden max-w-md mx-auto rounded-[20px] ${theme.surfaceElevated} border ${theme.navBorder} dock-specular pointer-events-auto flex items-center gap-2 pl-2.5 pr-1.5 py-1.5`}
          >
            {/* 左侧曲目信息（点击展开完整播放/歌词面板） */}
            <button
              type="button"
              aria-label={`展开播放器：${currentTrack.title}`}
              onClick={() => {
                tapTick();
                setPlayerSheetOpen(true);
              }}
              className="flex items-center gap-2.5 min-w-0 flex-1 text-left py-0.5 cursor-pointer focus:outline-none"
            >
              <div
                className={`relative w-8 h-8 rounded-xl border ${theme.cardBorder} flex items-center justify-center shrink-0 overflow-hidden`}
                style={{
                  backgroundImage: `radial-gradient(circle at 35% 30%, ${theme.accentHex}38, rgba(15,23,42,0.85))`,
                }}
              >
                {currentTrack.coverUrl ? (
                  <img
                    src={currentTrack.coverUrl}
                    alt=""
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Music2 className={`w-4 h-4 ${theme.accentText}`} />
                )}
                {isPlaying && (
                  <span
                    aria-hidden="true"
                    data-testid="mini-music-eq"
                    className="absolute inset-0 bg-[#050812]/52 flex items-end justify-center gap-[2px] pb-1.5"
                  >
                    <span
                      className="w-[2.5px] h-2.5 rounded-full origin-bottom animate-music-eq-1"
                      style={{ backgroundColor: theme.accentHex }}
                    />
                    <span
                      className="w-[2.5px] h-3.5 rounded-full origin-bottom animate-music-eq-2"
                      style={{ backgroundColor: theme.accentHex }}
                    />
                    <span
                      className="w-[2.5px] h-2 rounded-full origin-bottom animate-music-eq-3"
                      style={{ backgroundColor: theme.accentHex }}
                    />
                  </span>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className={`text-[12.5px] font-semibold leading-tight truncate ${theme.textPrimary}`}>
                  {currentTrack.title}
                </p>
                <p className={`text-[10.5px] leading-tight truncate mt-0.5 ${theme.textMuted}`}>
                  {currentTrack.artist}
                </p>
              </div>
            </button>

            {/* 右侧独立控制键（与左侧按钮平级，避免嵌套交互） */}
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                aria-label={isPlaying ? '暂停音乐' : '继续播放音乐'}
                onClick={() => {
                  tapTick();
                  void loadController().then((m) => m.togglePlayPause());
                }}
                className={`w-8 h-8 rounded-full flex items-center justify-center ${theme.accentBg} ${theme.accentFg} active:scale-90 transition-transform cursor-pointer`}
              >
                {isLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : isPlaying ? (
                  <Pause className="w-3.5 h-3.5" />
                ) : (
                  <Play className="w-3.5 h-3.5" style={{ transform: 'translateX(1px)' }} />
                )}
              </button>

              <button
                type="button"
                aria-label="下一首音乐"
                onClick={() => {
                  tapTick();
                  void loadController().then((m) => m.playNextTrack());
                }}
                className={`w-8 h-8 rounded-full flex items-center justify-center ${theme.textSecondary} hover:bg-white/[0.06] active:scale-90 transition-transform cursor-pointer`}
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                aria-label="关闭迷你播放条"
                onClick={() => {
                  tapTick();
                  void loadController().then((m) => m.stopAndDismissMusic());
                }}
                className={`w-7 h-7 rounded-full flex items-center justify-center ${theme.textMuted} hover:text-white hover:bg-white/[0.06] active:scale-90 transition-transform cursor-pointer`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* 底部极细播放进度线 */}
            <div
              aria-hidden="true"
              className="absolute left-0 right-0 bottom-0 h-[2px] bg-white/[0.06] pointer-events-none"
            >
              <div
                className="h-full transition-all duration-300"
                style={{
                  width: `${progressPct.toFixed(1)}%`,
                  backgroundColor: theme.accentHex,
                }}
              />
            </div>
          </div>
        </div>
      )}

      {playerSheetOpen && currentTrack && (
        <Suspense fallback={null}>
          <MusicPlayerSheet theme={theme} />
        </Suspense>
      )}

      {queueSheetOpen && (
        <Suspense fallback={null}>
          <MusicQueueSheet theme={theme} />
        </Suspense>
      )}

      {desktopLyricSheetOpen && (
        <Suspense fallback={null}>
          <DesktopLyricConfigSheet theme={theme} />
        </Suspense>
      )}
    </>
  );
});
