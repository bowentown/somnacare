import React from 'react';
import { Music2 } from 'lucide-react';
import type { ThemeConfig } from '../../../shared/theme/themeStyles';
import { tapTick } from '../../../shared/utils/haptics';
import type { MusicTrack } from './types';

export interface MusicVinylDiscProps {
  track: MusicTrack;
  isPlaying: boolean;
  theme: ThemeConfig;
  onOpenLyrics: () => void;
}

/** 极光黑胶旋转舞台：纯径向环境微光 + 恒速旋转黑胶，暂停时平滑停驻当前角度，零 backdrop-blur */
export const MusicVinylDisc: React.FC<MusicVinylDiscProps> = ({
  track,
  isPlaying,
  theme,
  onOpenLyrics,
}) => (
  <button
    type="button"
    aria-label="轻触唱片查看歌词"
    onClick={() => {
      tapTick();
      onOpenLyrics();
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
        {track.coverUrl ? (
          <>
            <img
              src={track.coverUrl}
              alt={track.title}
              className="w-full h-full object-cover"
            />
            <span
              aria-hidden="true"
              className="absolute w-3.5 h-3.5 rounded-full bg-[#090c14] border border-white/30"
            />
          </>
        ) : (
          <>
            <span
              aria-hidden="true"
              className="absolute inset-2.5 rounded-full border border-white/[0.14]"
            />
            <span
              aria-hidden="true"
              className="absolute top-[7px] left-1/2 w-1.5 h-1.5 rounded-full"
              style={{ backgroundColor: theme.accentHex, transform: 'translateX(-50%)' }}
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
);
