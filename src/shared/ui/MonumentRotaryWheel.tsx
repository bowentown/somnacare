import React, { useCallback, useRef, useState } from 'react';
import { hapticStep, tapTick } from '../utils/haptics';
import { playWheelDetent } from '../utils/monumentAudio';

export interface RotaryDeltaInput {
  value: number;
  min: number;
  max: number;
  step: number;
  /** 是否允许首尾环绕（例如 24 小时昼夜表盘 0..1425） */
  wrap?: boolean;
  /** 本次指针转过的角度增量（度，顺时针为正） */
  deltaDeg: number;
  /** 累计尚未换算为格数的剩余角度 */
  residualDeg: number;
  /** 旋转多少度前进 1 格 */
  degPerStep: number;
}

export interface RotaryDeltaResult {
  nextValue: number;
  stepsMoved: number;
  nextResidualDeg: number;
}

/**
 * 纯函数：把连续极角增量换算为离散机械刻度步进（便于单元测试与精确触感同步）
 */
export function applyRotaryAngleDelta({
  value,
  min,
  max,
  step,
  wrap = false,
  deltaDeg,
  residualDeg,
  degPerStep,
}: RotaryDeltaInput): RotaryDeltaResult {
  const safeDegPerStep = Math.max(4, degPerStep);
  const totalDeg = residualDeg + deltaDeg;
  const rawSteps = totalDeg >= 0 ? Math.floor(totalDeg / safeDegPerStep) : Math.ceil(totalDeg / safeDegPerStep);
  if (rawSteps === 0) {
    return { nextValue: value, stepsMoved: 0, nextResidualDeg: totalDeg };
  }

  const nextResidual = totalDeg - rawSteps * safeDegPerStep;
  const spanCount = Math.max(1, Math.round((max - min) / step));
  const curIdx = Math.round((value - min) / step);

  if (wrap) {
    const cycle = spanCount + 1;
    const nextIdx = (((curIdx + rawSteps) % cycle) + cycle) % cycle;
    const nextValue = min + nextIdx * step;
    return {
      nextValue,
      stepsMoved: rawSteps,
      nextResidualDeg: nextResidual,
    };
  }

  const clampedIdx = Math.max(0, Math.min(spanCount, curIdx + rawSteps));
  const nextValue = min + clampedIdx * step;
  const actualMoved = clampedIdx - curIdx;
  return {
    nextValue,
    stepsMoved: actualMoved,
    nextResidualDeg: actualMoved === 0 ? 0 : nextResidual,
  };
}

export interface MonumentRotaryWheelProps {
  value: number;
  min: number;
  max: number;
  step: number;
  /** 24h 表盘等可环绕模式 */
  wrap?: boolean;
  /** 每拨动一格对应的角度，默认线性模式按 270° 分配，环绕模式按 360° 分配 */
  degPerStep?: number;
  /** 轨道与高亮强调色（十六进制） */
  accentHex: string;
  /** 中心读数与自定义建筑意象插槽 */
  children?: React.ReactNode;
  /** 无障碍标签与可读值文本 */
  ariaLabel: string;
  ariaValueText?: string;
  /** 额外弧线起止角（用于 24h 睡眠弧段渲染，0°=12点方向，顺时针） */
  arcRangeDeg?: { startDeg: number; sweepDeg: number };
  /** 尺寸（正方形直径 px，默认 206） */
  size?: number;
  /** 底部提示文案 */
  hint?: string;
  /** 步进回调 */
  onChange: (nextValue: number) => void;
}

const polarToXY = (cx: number, cy: number, r: number, degFromTop: number) => {
  const rad = ((degFromTop - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
};

const describeArc = (cx: number, cy: number, r: number, startDeg: number, sweepDeg: number): string => {
  const clamped = Math.max(0.5, Math.min(359.5, sweepDeg));
  const start = polarToXY(cx, cy, r, startDeg);
  const end = polarToXY(cx, cy, r, startDeg + clamped);
  const largeArc = clamped > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
};

/**
 * 纪念碑谷「旋转机关」式手势旋钮（v1.46.0）：
 * - 四钉黄铜/石雕曲柄轮盘，指尖按住任意轮钉顺/逆时针旋转；
 * - 每跨过 1 格离散刻度，同步触发硬件线性马达清脆微震 + D 大调五声石磬递增音符；
 * - 内置 data-no-swipe / data-no-subpage-swipe 与 touch-action: none，与全屏滑页零冲突；
 * - 完整键盘与无障碍 slider 语义支持。
 */
export const MonumentRotaryWheel: React.FC<MonumentRotaryWheelProps> = ({
  value,
  min,
  max,
  step,
  wrap = false,
  degPerStep,
  accentHex,
  children,
  ariaLabel,
  ariaValueText,
  arcRangeDeg,
  size = 206,
  hint = '顺 / 逆时针转动四钉转轮',
  onChange,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    lastAngleDeg: number;
    residualDeg: number;
    latestValue: number;
    visualDeg: number;
  } | null>(null);

  const [dragging, setDragging] = useState(false);
  // 视觉旋转角度（与 value 联动，同时在拖拽时有极轻微平滑惯性）
  const spanCount = Math.max(1, Math.round((max - min) / step));
  const stepIndex = Math.max(0, Math.round((value - min) / step));
  const ratio = wrap ? stepIndex / (spanCount + 1) : stepIndex / spanCount;
  const computedDegPerStep = degPerStep ?? (wrap ? 360 / (spanCount + 1) : Math.max(10, 270 / spanCount));
  const handleAngleDeg = wrap ? ratio * 360 : -135 + ratio * 270;

  const commitStep = useCallback(
    (nextValue: number, nextStepIdx: number) => {
      hapticStep();
      playWheelDetent(nextStepIdx);
      onChange(nextValue);
    },
    [onChange],
  );

  const angleFromPointer = (clientX: number, clientY: number): number | null => {
    const el = svgRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    // 过贴近圆心时角度易抖动，保持容错
    if (dx * dx + dy * dy < 144) return null;
    return (Math.atan2(dy, dx) * 180) / Math.PI;
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const ang = angleFromPointer(e.clientX, e.clientY);
    if (ang === null) return;
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    dragRef.current = {
      pointerId: e.pointerId,
      lastAngleDeg: ang,
      residualDeg: 0,
      latestValue: value,
      visualDeg: handleAngleDeg,
    };
    setDragging(true);
    tapTick(5);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const st = dragRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    const ang = angleFromPointer(e.clientX, e.clientY);
    if (ang === null) return;
    let delta = ang - st.lastAngleDeg;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    st.lastAngleDeg = ang;

    const res = applyRotaryAngleDelta({
      value: st.latestValue,
      min,
      max,
      step,
      wrap,
      deltaDeg: delta,
      residualDeg: st.residualDeg,
      degPerStep: computedDegPerStep,
    });
    st.residualDeg = res.nextResidualDeg;

    if (res.stepsMoved !== 0 && res.nextValue !== st.latestValue) {
      st.latestValue = res.nextValue;
      const idx = Math.round((res.nextValue - min) / step);
      commitStep(res.nextValue, idx);
    }
  };

  const endDrag = (e: React.PointerEvent<SVGSVGElement>) => {
    const st = dragRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const nudgeStep = (dir: -1 | 1) => {
    const res = applyRotaryAngleDelta({
      value,
      min,
      max,
      step,
      wrap,
      deltaDeg: dir * computedDegPerStep,
      residualDeg: 0,
      degPerStep: computedDegPerStep,
    });
    if (res.nextValue !== value) {
      const idx = Math.round((res.nextValue - min) / step);
      commitStep(res.nextValue, idx);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      nudgeStep(1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      nudgeStep(-1);
    }
  };

  const vb = 220;
  const cx = 110;
  const cy = 110;
  const outerR = 96;
  const trackR = 82;
  const pegR = 82;
  const hubR = 59;

  // 24 道石雕刻度
  const ticks = Array.from({ length: 24 }, (_, i) => {
    const deg = i * 15;
    const major = i % 6 === 0;
    const p1 = polarToXY(cx, cy, outerR - (major ? 8 : 5), deg);
    const p2 = polarToXY(cx, cy, outerR, deg);
    return { i, p1, p2, major };
  });

  // 进度弧线路径
  const activeArcPath = arcRangeDeg
    ? describeArc(cx, cy, trackR, arcRangeDeg.startDeg, arcRangeDeg.sweepDeg)
    : !wrap && ratio > 0.005
      ? describeArc(cx, cy, trackR, -135, ratio * 270)
      : null;

  const baseTrackPath = wrap
    ? null
    : describeArc(cx, cy, trackR, -135, 270);

  return (
    <div
      data-no-swipe
      data-no-subpage-swipe
      className="flex flex-col items-center select-none"
    >
      <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${vb} ${vb}`}
          width={size}
          height={size}
          role="slider"
          tabIndex={0}
          aria-label={ariaLabel}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={value}
          aria-valuetext={ariaValueText ?? String(value)}
          data-rotary-wheel="true"
          data-dragging={dragging ? 'true' : 'false'}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onKeyDown={handleKeyDown}
          className="cursor-grab active:cursor-grabbing focus:outline-none"
          style={{ touchAction: 'none' }}
        >
          {/* 外圈建筑光环 */}
          <circle
            cx={cx}
            cy={cy}
            r={outerR + 6}
            fill="none"
            stroke={accentHex}
            strokeOpacity={dragging ? 0.28 : 0.12}
            strokeWidth={1.5}
          />
          <circle
            cx={cx}
            cy={cy}
            r={outerR}
            fill="rgba(15, 23, 42, 0.55)"
            stroke="rgba(226, 232, 240, 0.14)"
            strokeWidth={1.2}
          />

          {/* 24 道石雕刻度线 */}
          <g aria-hidden="true">
            {ticks.map((t) => (
              <line
                key={t.i}
                x1={t.p1.x}
                y1={t.p1.y}
                x2={t.p2.x}
                y2={t.p2.y}
                stroke={t.major ? accentHex : 'rgba(148, 163, 184, 0.35)'}
                strokeOpacity={t.major ? 0.85 : 0.6}
                strokeWidth={t.major ? 2 : 1}
                strokeLinecap="round"
              />
            ))}
          </g>

          {/* 轨道底环 */}
          {wrap ? (
            <circle
              cx={cx}
              cy={cy}
              r={trackR}
              fill="none"
              stroke="rgba(148, 163, 184, 0.18)"
              strokeWidth={7}
            />
          ) : (
            baseTrackPath && (
              <path
                d={baseTrackPath}
                fill="none"
                stroke="rgba(148, 163, 184, 0.18)"
                strokeWidth={7}
                strokeLinecap="round"
              />
            )
          )}

          {/* 发光激活弧 */}
          {activeArcPath && (
            <path
              d={activeArcPath}
              fill="none"
              stroke={accentHex}
              strokeWidth={7}
              strokeLinecap="round"
              strokeOpacity={0.92}
            />
          )}

          {/* 纪念碑谷标志性四钉转轮（整体随角度旋转，使用 CSS transform 确保 WebView 平滑过渡） */}
          <g
            style={{
              transform: `rotate(${handleAngleDeg.toFixed(1)}deg)`,
              transformOrigin: `${cx}px ${cy}px`,
              transition: dragging ? 'none' : 'transform 220ms cubic-bezier(0.22, 1.08, 0.36, 1)',
            }}
            aria-hidden="true"
          >
            {/* 十字连杆 */}
            <line
              x1={cx}
              y1={cy - pegR}
              x2={cx}
              y2={cy + pegR}
              stroke="rgba(241, 245, 249, 0.18)"
              strokeWidth={2.5}
              strokeLinecap="round"
            />
            <line
              x1={cx - pegR}
              y1={cy}
              x2={cx + pegR}
              y2={cy}
              stroke="rgba(241, 245, 249, 0.18)"
              strokeWidth={2.5}
              strokeLinecap="round"
            />

            {/* 四枚外圈把手钉：顶钉（0°）带宝石高亮作为指针 */}
            {[0, 90, 180, 270].map((deg) => {
              const p = polarToXY(cx, cy, pegR, deg);
              const isPointer = deg === 0;
              return (
                <g key={deg}>
                  {isPointer && (
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={13}
                      fill={accentHex}
                      fillOpacity={dragging ? 0.34 : 0.2}
                    />
                  )}
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={isPointer ? 8.5 : 6.2}
                    fill={isPointer ? '#f8fafc' : '#1e293b'}
                    stroke={isPointer ? accentHex : 'rgba(226, 232, 240, 0.55)'}
                    strokeWidth={isPointer ? 2.6 : 1.6}
                  />
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={isPointer ? 3 : 2}
                    fill={isPointer ? accentHex : 'rgba(226, 232, 240, 0.65)'}
                  />
                </g>
              );
            })}
          </g>

          {/* 中心建筑圆台 */}
          <circle
            cx={cx}
            cy={cy}
            r={hubR}
            fill="#0d1527"
            stroke="rgba(255, 255, 255, 0.12)"
            strokeWidth={1.4}
          />
          <circle
            cx={cx}
            cy={cy}
            r={hubR - 4}
            fill="none"
            stroke={accentHex}
            strokeOpacity={0.22}
            strokeWidth={1}
            strokeDasharray="3 4"
          />
        </svg>

        {/* 中心建筑意象/数值读数插槽（穿透指针事件避免挡住轮盘边缘） */}
        <div
          className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center"
          aria-hidden="true"
        >
          {children}
        </div>
      </div>

      {/* 极简微调控制行（兼容单指轻点 + 清晰提示） */}
      <div className="mt-2 flex items-center gap-3">
        <button
          type="button"
          onClick={() => nudgeStep(-1)}
          aria-label={`${ariaLabel}减一格`}
          className="w-7 h-7 rounded-full bg-slate-900/80 border border-white/15 text-slate-200 text-sm font-black flex items-center justify-center cursor-pointer active:scale-90 transition-transform"
        >
          −
        </button>
        <span className="text-[10px] text-slate-400 font-medium">{hint}</span>
        <button
          type="button"
          onClick={() => nudgeStep(1)}
          aria-label={`${ariaLabel}加一格`}
          className="w-7 h-7 rounded-full bg-slate-900/80 border border-white/15 text-slate-200 text-sm font-black flex items-center justify-center cursor-pointer active:scale-90 transition-transform"
        >
          +
        </button>
      </div>
    </div>
  );
};
