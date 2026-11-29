import React, { useEffect, useRef } from 'react';
import { hapticPathLock, hapticSwitch } from '../utils/haptics';
import { playPathConnectChord, playPathShift } from '../utils/monumentAudio';

export interface MonumentPathBridgeProps {
  /** 路径是否已连通落锁 */
  connected: boolean;
  /** 中间进度 0..1（用于睡前仪式逐项推进旋转石桥；未传时 connected=true 视为 1、否则 0） */
  progress?: number;
  /** 主题强调色（十六进制） */
  accentHex: string;
  /** compact 适合首页节律卡；hero 适合睡前仪式顶部主视觉 */
  variant: 'compact' | 'hero';
  title: string;
  subtitle: string;
  badgeText?: string;
  /** 额外触发一次落锁庆祝（如刚保存睡眠记录） */
  celebrateSignal?: number;
  /** 点击互动回调（例如首页试演错位 ↔ 连通） */
  onInteract?: () => void;
  interactAriaLabel?: string;
  cardBgClass: string;
  cardBorderClass: string;
  accentTextClass: string;
}

/**
 * 纯函数：根据连通态与进度计算中央石桥的旋转错位角与轴向位移
 */
export function computeBridgePose(connected: boolean, progress?: number): {
  ratio: number;
  rotateDeg: number;
  shiftY: number;
} {
  const ratio = connected ? 1 : Math.max(0, Math.min(0.92, progress ?? 0));
  const remain = 1 - ratio;
  return {
    ratio,
    rotateDeg: Number((-remain * 54).toFixed(1)),
    shiftY: Number((remain * 13).toFixed(1)),
  };
}

/**
 * 纪念碑谷「视觉错位 → 路径连通」等距建筑连桥（v1.46.0）：
 * - 未达标 / 未完成时，中央石桥呈等距错位偏转，光径暗淡断开；
 * - 每完成一步仪式，石桥逐步旋正并奏出石块移位共鸣音 + 轻微触感；
 * - 路径连通瞬间，中央石桥严丝合缝咬合，极光光带贯通左右双塔并奏响纪念碑谷五度/九度落锁和弦 + 双脉冲线性马达落锁反馈。
 */
export const MonumentPathBridge: React.FC<MonumentPathBridgeProps> = ({
  connected,
  progress,
  accentHex,
  variant,
  title,
  subtitle,
  badgeText,
  celebrateSignal = 0,
  onInteract,
  interactAriaLabel,
  cardBgClass,
  cardBorderClass,
  accentTextClass,
}) => {
  const pose = computeBridgePose(connected, progress);
  const prevConnectedRef = useRef<boolean>(connected);
  const prevRatioRef = useRef<number>(pose.ratio);
  const prevCelebrateRef = useRef<number>(celebrateSignal);

  // 仅在状态真实变化时触发声触反馈（首次挂载保持绝对静默，避免冷启动告警）
  useEffect(() => {
    const wasConnected = prevConnectedRef.current;
    const prevRatio = prevRatioRef.current;
    const prevCelebrate = prevCelebrateRef.current;

    prevConnectedRef.current = connected;
    prevRatioRef.current = pose.ratio;
    prevCelebrateRef.current = celebrateSignal;

    if ((!wasConnected && connected) || (celebrateSignal > prevCelebrate && connected)) {
      hapticPathLock();
      playPathConnectChord();
      return;
    }

    if (Math.abs(pose.ratio - prevRatio) >= 0.05) {
      hapticSwitch();
      playPathShift(Math.round(pose.ratio * 5));
    }
  }, [connected, pose.ratio, celebrateSignal]);

  const svgScene = (
    <svg
      viewBox="0 0 260 116"
      className={variant === 'hero' ? 'w-full max-w-[300px] h-auto mx-auto block' : 'w-[126px] h-[64px] shrink-0 block'}
      aria-hidden="true"
    >
      {/* 柔和极光背景天穹 */}
      <ellipse
        cx="130"
        cy="56"
        rx="108"
        ry="42"
        fill={accentHex}
        fillOpacity={connected ? 0.16 : 0.05}
        style={{ transition: 'fill-opacity 480ms ease' }}
      />

      {/* 左侧「暮色塔」等距建筑 */}
      <g>
        {/* 底座投影 */}
        <polygon points="56,96 24,80 56,64 88,80" fill="#090f1e" fillOpacity="0.6" />
        {/* 左侧暗面 */}
        <polygon points="28,76 56,90 56,42 28,28" fill="#1e293b" stroke="rgba(148,163,184,0.2)" strokeWidth="0.8" />
        {/* 右侧受光面 */}
        <polygon points="56,90 84,76 84,28 56,42" fill="#334155" stroke="rgba(226,232,240,0.18)" strokeWidth="0.8" />
        {/* 塔顶平台 */}
        <polygon points="56,14 28,28 56,42 84,28" fill="#cbd5e1" fillOpacity="0.85" />
        {/* 拱门洞 */}
        <path
          d="M39,72 L39,55 A5.5,5.5 0 0 1 50,55 L50,77 Z"
          fill="#0b1120"
          stroke={connected ? accentHex : 'rgba(148,163,184,0.3)'}
          strokeOpacity={connected ? 0.7 : 0.4}
          strokeWidth="1"
        />
        {/* 左侧引桥石阶 */}
        <polygon points="84,56 100,48 100,58 84,66" fill="#475569" />
        <polygon points="84,56 76,52 92,44 100,48" fill="#94a3b8" fillOpacity="0.85" />
      </g>

      {/* 右侧「晨光圣殿塔」等距建筑 */}
      <g>
        <polygon points="204,96 172,80 204,64 236,80" fill="#090f1e" fillOpacity="0.6" />
        <polygon points="176,76 204,90 204,36 176,22" fill="#273549" stroke="rgba(148,163,184,0.22)" strokeWidth="0.8" />
        <polygon points="204,90 232,76 232,22 204,36" fill="#3f4e68" stroke="rgba(226,232,240,0.2)" strokeWidth="0.8" />
        <polygon points="204,8 176,22 204,36 232,22" fill="#e2e8f0" fillOpacity="0.9" />
        {/* 右侧圣殿拱门（连通时点亮微光） */}
        <path
          d="M210,75 L210,54 A5.5,5.5 0 0 1 221,54 L221,70 Z"
          fill={connected ? accentHex : '#0b1120'}
          fillOpacity={connected ? 0.55 : 0.9}
          stroke={connected ? accentHex : 'rgba(148,163,184,0.3)'}
          strokeWidth="1"
        />
        {/* 右侧引桥石阶 */}
        <polygon points="160,48 176,56 176,66 160,58" fill="#334155" />
        <polygon points="160,48 168,44 184,52 176,56" fill="#cbd5e1" fillOpacity="0.85" />
      </g>

      {/* 中心转轴支柱 */}
      <line
        x1="130"
        y1="62"
        x2="130"
        y2="104"
        stroke={connected ? accentHex : 'rgba(148,163,184,0.28)'}
        strokeOpacity={connected ? 0.65 : 0.45}
        strokeWidth="2.2"
        strokeDasharray={connected ? 'none' : '3 3'}
      />

      {/* 可旋转中央石桥（错位 ↔ 咬合连通核心机关） */}
      <g
        data-bridge-slab="true"
        style={{
          transform: `translateY(${pose.shiftY}px) rotate(${pose.rotateDeg}deg)`,
          transformOrigin: '130px 53px',
          transition: 'transform 520ms cubic-bezier(0.22, 1.12, 0.36, 1)',
        }}
      >
        {/* 石桥侧面 */}
        <polygon
          points="98,51 162,51 162,62 98,62"
          fill={connected ? '#334155' : '#1e293b'}
          stroke={connected ? accentHex : 'rgba(148,163,184,0.35)'}
          strokeOpacity={connected ? 0.85 : 0.5}
          strokeWidth="1"
        />
        {/* 石桥步道顶面 */}
        <polygon
          points="98,51 106,44 154,44 162,51"
          fill={connected ? '#f1f5f9' : '#94a3b8'}
          fillOpacity={connected ? 0.95 : 0.65}
        />
        {/* 石桥中心黄铜转轴铆钉 */}
        <circle
          cx="130"
          cy="56.5"
          r="3.2"
          fill={connected ? accentHex : '#64748b'}
          stroke="#0f172a"
          strokeWidth="1"
        />
      </g>

      {/* 路径连通极光流光带（仅连通时从左塔流向右塔圣殿） */}
      <path
        d="M 56,28 L 92,48 L 130,48 L 168,48 L 204,22"
        fill="none"
        stroke={accentHex}
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="190"
        strokeDashoffset={connected ? 0 : 190}
        strokeOpacity={connected ? 0.95 : 0}
        style={{ transition: 'stroke-dashoffset 620ms cubic-bezier(0.22, 1, 0.36, 1), stroke-opacity 300ms ease' }}
      />

      {/* 圣殿悬浮菱形光灯（连通时点亮） */}
      <polygon
        points="204,0 209,6 204,12 199,6"
        fill={accentHex}
        fillOpacity={connected ? 1 : 0.2}
        style={{
          transform: connected ? 'translateY(-1px)' : 'translateY(3px)',
          transformOrigin: '204px 6px',
          transition: 'transform 450ms ease, fill-opacity 450ms ease',
        }}
      />
    </svg>
  );

  if (variant === 'hero') {
    const pct = Math.round(pose.ratio * 100);
    return (
      <div
        data-monument-bridge="hero"
        data-bridge-connected={connected ? 'true' : 'false'}
        className={`${cardBgClass} rounded-3xl p-5 border ${cardBorderClass} shadow-xl space-y-3`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm font-black text-white">{title}</h3>
            <p className="text-[10px] text-slate-400 mt-0.5">{subtitle}</p>
          </div>
          {badgeText && (
            <span
              className={`px-2.5 py-1 rounded-full text-[10px] font-black border shrink-0 ${
                connected
                  ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                  : 'bg-slate-900/70 text-slate-300 border-white/10'
              }`}
            >
              {badgeText}
            </span>
          )}
        </div>

        <div className="py-1">{svgScene}</div>

        {/* 连通进度细轨 */}
        <div className="space-y-1">
          <div className="h-1.5 rounded-full bg-slate-900/80 overflow-hidden border border-white/5">
            <div
              className="h-full rounded-full"
              style={{
                width: `${pct}%`,
                background: connected
                  ? `linear-gradient(90deg, ${accentHex}, #34d399)`
                  : accentHex,
                transition: 'width 420ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            />
          </div>
          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span>{connected ? '双塔石桥已咬合连通 · 今夜节律就绪' : '逐项完成下方仪式，旋转中央石桥连通双塔'}</span>
            <span className={`font-mono font-bold ${connected ? 'text-emerald-300' : accentTextClass}`}>{pct}%</span>
          </div>
        </div>
      </div>
    );
  }

  // compact 形态（睡眠首页节律连桥）
  const body = (
    <div className="flex items-center gap-3">
      {svgScene}
      <div className="flex-1 min-w-0 space-y-1">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-black text-white truncate">{title}</p>
          {badgeText && (
            <span
              className={`text-[10px] font-black px-2 py-0.5 rounded-full shrink-0 ${
                connected
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-slate-800/80 text-slate-300'
              }`}
            >
              {badgeText}
            </span>
          )}
        </div>
        <p className="text-[10px] text-slate-400 leading-relaxed line-clamp-2">{subtitle}</p>
      </div>
    </div>
  );

  if (onInteract) {
    return (
      <button
        type="button"
        onClick={onInteract}
        aria-label={interactAriaLabel ?? `${title}：点击切换错位与连通演示`}
        data-monument-bridge="compact"
        data-bridge-connected={connected ? 'true' : 'false'}
        className={`w-full text-left ${cardBgClass} rounded-3xl px-4 py-3 border ${cardBorderClass} shadow-md cursor-pointer active:scale-[0.99] transition-transform`}
      >
        {body}
      </button>
    );
  }

  return (
    <div
      data-monument-bridge="compact"
      data-bridge-connected={connected ? 'true' : 'false'}
      className={`${cardBgClass} rounded-3xl px-4 py-3 border ${cardBorderClass} shadow-md`}
    >
      {body}
    </div>
  );
};
