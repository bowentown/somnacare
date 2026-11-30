import React, { useEffect, useId, useState } from 'react';
import { SleepRecord } from '../../../shared/types/sleep';
import { clockMinutes } from '../../../shared/utils/clockMath';

/**
 * 昨夜睡眠时钟（Oura 剧场大表盘 + 紧凑小表盘双态）：
 * - 24 小时钟面（00 在正上方顺时针），实色发光弧标出实际卧床窗；
 * - variant="hero"（156px 主舞台）：增加 24 小时精密微刻度环与柔和径向光晕，
 *   配合轻盈超大 Space Grotesk 展示数字呈现旗舰仪器质感；
 * - variant="compact"（64px–96px）：极简 4 锚点无划痕。
 */
interface Props {
  record: SleepRecord;
  scoreHex: string;
  scoreLabel: string;
  size?: number;
  variant?: 'compact' | 'hero';
}

const CX = 50;
const CY = 50;
const R = 35;

function polar(angle: number, radius = R): { x: number; y: number } {
  const rad = ((angle - 90) * Math.PI) / 180;
  return { x: CX + radius * Math.cos(rad), y: CY + radius * Math.sin(rad) };
}

function arcPath(startMin: number, endMin: number): string {
  let delta = endMin - startMin;
  if (delta <= 0) delta += 1440;
  const a = polar((startMin / 1440) * 360);
  const b = polar(((startMin + delta) / 1440) * 360);
  const large = delta > 720 ? 1 : 0;
  return `M ${a.x.toFixed(2)} ${a.y.toFixed(2)} A ${R} ${R} 0 ${large} 1 ${b.x.toFixed(2)} ${b.y.toFixed(2)}`;
}

function timeToMin(t?: string): number | null {
  if (!t || !/^\d{2}:\d{2}$/.test(t)) return null;
  return clockMinutes(t);
}

const HERO_TICKS = Array.from({ length: 24 }, (_, h) => {
  const angle = (h / 24) * 360;
  const major = h % 6 === 0;
  const p1 = polar(angle, major ? 40.2 : 41.2);
  const p2 = polar(angle, 42.6);
  return { h, major, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
});

export const SleepDial: React.FC<Props> = React.memo(function SleepDial({
  record,
  scoreHex,
  scoreLabel,
  size = 96,
  variant = 'compact',
}) {
  const [displayScore, setDisplayScore] = useState(0);
  const gid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const isHero = variant === 'hero';

  useEffect(() => {
    const target = Math.min(99, Math.max(25, record.sleepScore));
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / 760);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplayScore(Math.round(target * eased));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [record.sleepScore, record.id]);

  const bed = timeToMin(record.bedtime);
  const wake = timeToMin(record.wakeTime);
  const bedPoint = bed !== null ? polar((bed / 1440) * 360) : null;
  let wakePoint: { x: number; y: number } | null = null;
  if (bed !== null && wake !== null) {
    const delta = wake > bed ? wake - bed : wake + 1440 - bed;
    wakePoint = polar(((bed + delta) / 1440) * 360);
  }
  const labels: Array<{ text: string; angle: number }> = [
    { text: '00', angle: 0 },
    { text: '06', angle: 90 },
    { text: '12', angle: 180 },
    { text: '18', angle: 270 },
  ];

  return (
    <div
      className="relative shrink-0"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`昨晚睡眠 ${record.bedtime} 到 ${record.wakeTime}，评分 ${record.sleepScore}`}
    >
      <svg viewBox="0 0 100 100" className="w-full h-full">
        <defs>
          <linearGradient id={`${gid}-arc`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={scoreHex} stopOpacity="0.45" />
            <stop offset="100%" stopColor={scoreHex} />
          </linearGradient>
          {isHero && (
            <radialGradient id={`${gid}-glow`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={scoreHex} stopOpacity="0.16" />
              <stop offset="68%" stopColor={scoreHex} stopOpacity="0.03" />
              <stop offset="100%" stopColor={scoreHex} stopOpacity="0" />
            </radialGradient>
          )}
        </defs>

        {isHero && <circle cx={CX} cy={CY} r="32" fill={`url(#${gid}-glow)`} />}

        {/* 24h 精密微刻度（仅 Hero 态展示） */}
        {isHero &&
          HERO_TICKS.map((tk) => (
            <line
              key={tk.h}
              x1={tk.x1.toFixed(2)}
              y1={tk.y1.toFixed(2)}
              x2={tk.x2.toFixed(2)}
              y2={tk.y2.toFixed(2)}
              stroke={tk.major ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.10)'}
              strokeWidth={tk.major ? '0.9' : '0.6'}
              strokeLinecap="round"
            />
          ))}

        {/* 24h 轨道 */}
        <circle
          cx={CX}
          cy={CY}
          r={R}
          fill="none"
          stroke="rgba(255,255,255,0.09)"
          strokeWidth={isHero ? '4' : '4.5'}
        />

        {/* 睡眠窗弧：底层柔光 + 主弧 */}
        {bed !== null && wake !== null && (
          <>
            <path
              d={arcPath(bed, wake)}
              fill="none"
              stroke={scoreHex}
              strokeWidth={isHero ? '9.5' : '8'}
              strokeLinecap="round"
              opacity={isHero ? '0.16' : '0.14'}
            />
            <path
              d={arcPath(bed, wake)}
              fill="none"
              stroke={`url(#${gid}-arc)`}
              strokeWidth={isHero ? '4.8' : '5.5'}
              strokeLinecap="round"
            />
            {bedPoint && <circle cx={bedPoint.x} cy={bedPoint.y} r={isHero ? '1.8' : '2.2'} fill={scoreHex} />}
            {wakePoint && <circle cx={wakePoint.x} cy={wakePoint.y} r={isHero ? '2.5' : '2.8'} fill="#ffffff" />}
          </>
        )}

        {/* 四个时钟锚点 */}
        {labels.map((l) => {
          const p = polar(l.angle, isHero ? 46.8 : 46);
          return (
            <text
              key={l.text}
              x={p.x}
              y={p.y + 2.2}
              textAnchor="middle"
              fontSize={isHero ? '6.6' : '8.5'}
              fontFamily="ui-monospace, monospace"
              fill={isHero ? 'rgba(226,232,240,0.55)' : 'rgba(148,163,184,0.8)'}
            >
              {l.text}
            </text>
          );
        })}
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
        <span
          className="font-medium font-display text-white tabular-nums leading-none tracking-tight"
          style={{ fontSize: isHero ? size * 0.27 : size * 0.23 }}
        >
          {displayScore}
        </span>
        {isHero ? (
          <span
            className="mt-1.5 px-2 py-0.5 rounded-full text-[10px] font-medium tracking-wider"
            style={{ color: scoreHex, backgroundColor: `${scoreHex}1a` }}
          >
            睡眠 {scoreLabel}
          </span>
        ) : (
          <span className="font-semibold mt-0.5 tracking-wider" style={{ color: scoreHex, fontSize: size * 0.095 }}>
            {scoreLabel}
          </span>
        )}
      </div>
    </div>
  );
});
