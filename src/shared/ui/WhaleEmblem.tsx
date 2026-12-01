import React, { useId } from 'react';

export type WhaleMood = 'idle' | 'happy' | 'sleep';

export interface WhaleEmblemProps {
  /** 外框边长（px），默认 36 */
  size?: number;
  /** 当前主题强调色（hex），徽章极光与轮廓自动同步 */
  accentHex?: string;
  /** 微神情：日常守护 / 高能量开心 / 伴眠安睡 */
  mood?: WhaleMood;
  /** 可选无障碍标签；省略时按纯装饰图标隐藏读屏 */
  ariaLabel?: string;
  className?: string;
}

/**
 * 原创极简几何「极光月鲸」矢量徽章（Web 端与 Android 原生小组件 VectorDrawable 1:1 同源）：
 * - 柔和黑曜石底盘 + 1px 极细月晕外环；
 * - 流线型新月鲸身与上扬分叉尾鳍剪影，拒绝廉价卡通描边与模糊像素图；
 * - 支持 idle / happy / sleep 三态微神情并自适应四套暗夜主题强调色。
 */
export const WhaleEmblem: React.FC<WhaleEmblemProps> = React.memo(function WhaleEmblem({
  size = 36,
  accentHex = '#818cf8',
  mood = 'idle',
  ariaLabel,
  className = '',
}) {
  const uid = useId().replace(/:/g, '');
  const bgId = `we-bg-${uid}`;
  const bodyId = `we-body-${uid}`;
  const glowId = `we-glow-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      role={ariaLabel ? 'img' : undefined}
      aria-label={ariaLabel}
      aria-hidden={ariaLabel ? undefined : true}
      className={`shrink-0 ${className}`}
    >
      <defs>
        <linearGradient id={bgId} x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={accentHex} stopOpacity="0.22" />
          <stop offset="55%" stopColor="#121c2e" stopOpacity="0.96" />
          <stop offset="100%" stopColor="#080d18" stopOpacity="1" />
        </linearGradient>
        <radialGradient id={glowId} cx="38%" cy="32%" r="60%">
          <stop offset="0%" stopColor={accentHex} stopOpacity="0.34" />
          <stop offset="100%" stopColor={accentHex} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={bodyId} x1="14" y1="22" x2="52" y2="44" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f8fafc" stopOpacity="0.96" />
          <stop offset="46%" stopColor={accentHex} stopOpacity="0.92" />
          <stop offset="100%" stopColor={accentHex} stopOpacity="0.58" />
        </linearGradient>
      </defs>

      {/* 黑曜石徽章底盘与 1px 极细月晕外环 */}
      <rect x="1.5" y="1.5" width="61" height="61" rx="18" fill={`url(#${bgId})`} />
      <rect x="1.5" y="1.5" width="61" height="61" rx="18" fill={`url(#${glowId})`} />
      <rect
        x="1.5"
        y="1.5"
        width="61"
        height="61"
        rx="18"
        stroke={accentHex}
        strokeOpacity="0.22"
        strokeWidth="1"
      />

      {/* 顶部极简夜空星月细节点缀（按三态区分） */}
      {mood === 'sleep' ? (
        <>
          {/* 宁静弯月 */}
          <path
            d="M44.5 13.8A4.8 4.8 0 1 0 49.5 19.6A3.7 3.7 0 1 1 44.5 13.8Z"
            fill={accentHex}
            fillOpacity="0.82"
          />
          <circle cx="35.5" cy="15.5" r="1.05" fill="#f8fafc" fillOpacity="0.6" />
          <circle cx="51.2" cy="13.8" r="0.85" fill="#f8fafc" fillOpacity="0.45" />
        </>
      ) : mood === 'happy' ? (
        <>
          {/* 双星闪烁 + 微澜星尘 */}
          <path
            d="M41 12.2L41.8 14.7L44.3 15.5L41.8 16.3L41 18.8L40.2 16.3L37.7 15.5L40.2 14.7Z"
            fill="#f8fafc"
            fillOpacity="0.9"
          />
          <path
            d="M48.5 16.8L49 18.2L50.4 18.7L49 19.2L48.5 20.6L48 19.2L46.6 18.7L48 18.2Z"
            fill={accentHex}
            fillOpacity="0.9"
          />
          <circle cx="32.5" cy="16.2" r="1.05" fill="#f8fafc" fillOpacity="0.55" />
        </>
      ) : (
        <>
          {/* 静谧单星与远空微光 */}
          <path
            d="M44.2 13L44.9 15.1L47 15.8L44.9 16.5L44.2 18.6L43.5 16.5L41.4 15.8L43.5 15.1Z"
            fill="#f8fafc"
            fillOpacity="0.82"
          />
          <circle cx="36.2" cy="17" r="0.95" fill={accentHex} fillOpacity="0.65" />
        </>
      )}

      {/* 极简几何新月鲸主体 + 上扬优雅分叉尾鳍 */}
      <path
        d="M16.2 39.2C12.8 35.4 14.2 25.2 24.4 23.2C33.4 21.4 40.2 25.2 43.4 32.1C45.8 28.2 50.1 25.6 52.8 26.2C51.0 29.4 49.0 32.0 47.3 33.7C50.0 34.8 52.0 37.1 52.8 39.7C49.3 39.6 45.7 38.0 43.1 35.8C39.0 41.3 31.2 44.0 23.4 43.5C19.2 43.2 17.3 41.5 16.2 39.2Z"
        fill={`url(#${bodyId})`}
      />

      {/* 腹部柔和流光新月切面 */}
      <path
        d="M17.2 38.6C21.8 41.5 31.4 41.8 38.8 37.7C34.4 42.4 25.2 43.8 18.8 41.2C17.9 40.5 17.4 39.6 17.2 38.6Z"
        fill="#ffffff"
        fillOpacity="0.28"
      />

      {/* 极简胸鳍光痕 */}
      <path
        d="M26.2 36.2C28.0 38.7 31.2 39.2 33.4 38.0"
        stroke="#ffffff"
        strokeOpacity="0.42"
        strokeWidth="1.4"
        strokeLinecap="round"
      />

      {/* 极简眼部微神情 */}
      {mood === 'sleep' ? (
        <path
          d="M19.5 32.5Q21.4 34.3 23.3 32.5"
          stroke="#0a101d"
          strokeWidth="1.65"
          strokeLinecap="round"
        />
      ) : mood === 'happy' ? (
        <>
          <path
            d="M19.5 33.0Q21.4 30.8 23.3 33.0"
            stroke="#0a101d"
            strokeWidth="1.65"
            strokeLinecap="round"
          />
          <circle cx="24.8" cy="35.3" r="1.5" fill="#ffffff" fillOpacity="0.34" />
        </>
      ) : (
        <>
          <circle cx="21.4" cy="32.6" r="1.55" fill="#0a101d" />
          <circle cx="20.9" cy="32.0" r="0.5" fill="#ffffff" fillOpacity="0.88" />
        </>
      )}

      {/* 底部柔和星海微涟漪 */}
      <path
        d="M19 49.5Q32 51.8 45 49.5"
        stroke={accentHex}
        strokeOpacity="0.32"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </svg>
  );
});
