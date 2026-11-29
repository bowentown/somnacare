import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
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
 * 纯函数：把连续极角增量换算为离散机械刻度步进（便于单元测试与精确声触同步）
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
  const safeDegPerStep = Math.max(2, degPerStep);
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

/** 计算最短路径旋转增量，避免跨 00:00 时从 356° 倒转一整圈回 0° */
export function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  let diff = ((toDeg - fromDeg) % 360 + 540) % 360 - 180;
  if (diff === -180) diff = 180;
  return diff;
}

export interface MonumentRotaryWheelProps {
  value: number;
  min: number;
  max: number;
  step: number;
  /** 24h 表盘等可环绕模式 */
  wrap?: boolean;
  /** 每拨动一格对应的角度，默认 1:1 匹配真实圆周角（环绕模式 360/格数） */
  degPerStep?: number;
  /** 轨道与高亮强调色（十六进制） */
  accentHex: string;
  /** 中心读数插槽 */
  children?: React.ReactNode;
  /** 无障碍标签与可读值文本 */
  ariaLabel: string;
  ariaValueText?: string;
  /** 额外弧线起止角（用于 24h 睡眠弧段渲染，0°=12点方向，顺时针） */
  arcRangeDeg?: { startDeg: number; sweepDeg: number };
  /** 四个象限刻度文字（例如 ['00', '06', '12', '18']） */
  cardinalLabels?: readonly [string, string, string, string];
  /** 判断某刻度是否为石槽重音锚点（触发纯五度低鸣共鸣） */
  isAnchorValue?: (v: number) => boolean;
  /** 尺寸（正方形直径 px，默认 206） */
  size?: number;
  /** 拖拽实时回调（建议仅更新本地草稿态，保持 120Hz 零卡顿） */
  onChange: (nextValue: number) => void;
  /** 松手或键盘/按钮步进完成后的持久化提交回调（零高频原生 IPC 抖动） */
  onCommit?: (finalValue: number) => void;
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
 * 纪念碑谷「旋转机关」式 24h 天文转轮（v1.46.1 根治卡退 + 1:1 极角连续追踪）：
 * - 全区域隔离二级页右滑手势与滚动（pointerdown 无条件 stopPropagation + preventDefault + touch-action: none）；
 * - 拖拽期通过 onChange 驱动纯本地草稿态，松手再触发 onCommit 落库与原生同步，彻底消除卡顿与误退；
 * - 连续展开角（unwrapped angle）追踪，跨过 00:00 零倒转跳变；
 * - 每格同步触发线性马达微刻度 + 方向感知空谷五声音符（整点四象限叠石槽五度共鸣）。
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
  cardinalLabels,
  isAnchorValue,
  size = 204,
  onChange,
  onCommit,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    lastAngleDeg: number;
    residualDeg: number;
    latestValue: number;
    moved: boolean;
  } | null>(null);

  const [dragging, setDragging] = useState(false);

  const spanCount = Math.max(1, Math.round((max - min) / step));
  const stepIndex = Math.max(0, Math.round((value - min) / step));
  const ratio = wrap ? stepIndex / (spanCount + 1) : stepIndex / spanCount;
  const computedDegPerStep = degPerStep ?? (wrap ? 360 / (spanCount + 1) : Math.max(10, 270 / spanCount));
  const targetAngleDeg = wrap ? ratio * 360 : -135 + ratio * 270;

  // 连续展开角：跨午夜（356.25° → 0°）按最短路径推进，杜绝倒转一整圈跳变
  const [visualAngleDeg, setVisualAngleDeg] = useState<number>(targetAngleDeg);
  const visualAngleRef = useRef<number>(targetAngleDeg);

  useLayoutEffect(() => {
    const next = wrap
      ? visualAngleRef.current + shortestAngleDelta(visualAngleRef.current, targetAngleDeg)
      : targetAngleDeg;
    visualAngleRef.current = next;
    setVisualAngleDeg(next);
  }, [targetAngleDeg, wrap]);

  const emitStep = useCallback(
    (nextValue: number, nextStepIdx: number, dir: 1 | -1, commitNow: boolean) => {
      hapticStep();
      playWheelDetent(nextStepIdx, {
        direction: dir,
        anchor: isAnchorValue ? isAnchorValue(nextValue) : false,
      });
      onChange(nextValue);
      if (commitNow) {
        onCommit?.(nextValue);
      }
    },
    [onChange, onCommit, isAnchorValue],
  );

  const angleFromPointer = (clientX: number, clientY: number): number | null => {
    const el = svgRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    if (dx * dx + dy * dy < 121) return null;
    return (Math.atan2(dy, dx) * 180) / Math.PI;
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    // 无论触点在圆环还是圆心，均立即阻断冒泡，杜绝二级页单手右滑返回误触发
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
    const ang = angleFromPointer(e.clientX, e.clientY);
    if (ang === null) return;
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
      moved: false,
    };
    setDragging(true);
    tapTick(5);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const st = dragRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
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
      st.moved = true;
      const idx = Math.round((res.nextValue - min) / step);
      emitStep(res.nextValue, idx, res.stepsMoved > 0 ? 1 : -1, false);
    }
  };

  const endDrag = (e: React.PointerEvent<SVGSVGElement>) => {
    const st = dragRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    e.stopPropagation();
    dragRef.current = null;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (st.moved) {
      onCommit?.(st.latestValue);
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
      emitStep(res.nextValue, idx, dir, true);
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
  const trackR = 80;
  const pegR = 80;
  const hubR = 54;

  const ticks = Array.from({ length: 24 }, (_, i) => {
    const deg = i * 15;
    const major = i % 6 === 0;
    const p1 = polarToXY(cx, cy, outerR - (major ? 7 : 4.5), deg);
    const p2 = polarToXY(cx, cy, outerR, deg);
    return { i, p1, p2, major };
  });

  const activeArcPath = arcRangeDeg
    ? describeArc(cx, cy, trackR, arcRangeDeg.startDeg, arcRangeDeg.sweepDeg)
    : !wrap && ratio > 0.005
      ? describeArc(cx, cy, trackR, -135, ratio * 270)
      : null;

  const baseTrackPath = wrap ? null : describeArc(cx, cy, trackR, -135, 270);

  return (
    <div
      data-no-swipe
      data-no-subpage-swipe
      className="flex flex-col items-center select-none"
      style={{ touchAction: 'none' }}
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
          {/* 外圈微光环 */}
          <circle
            cx={cx}
            cy={cy}
            r={outerR + 5}
            fill="none"
            stroke={accentHex}
            strokeOpacity={dragging ? 0.3 : 0.12}
            strokeWidth={1.5}
          />
          <circle
            cx={cx}
            cy={cy}
            r={outerR}
            fill="rgba(15, 23, 42, 0.45)"
            stroke="rgba(226, 232, 240, 0.14)"
            strokeWidth={1.2}
          />

          {/* 24 道刻度线 */}
          <g aria-hidden="true">
            {ticks.map((t) => (
              <line
                key={t.i}
                x1={t.p1.x}
                y1={t.p1.y}
                x2={t.p2.x}
                y2={t.p2.y}
                stroke={t.major ? accentHex : 'rgba(148, 163, 184, 0.32)'}
                strokeOpacity={t.major ? 0.85 : 0.55}
                strokeWidth={t.major ? 2 : 1}
                strokeLinecap="round"
              />
            ))}
          </g>

          {/* 可选四象限极简时钟刻度（00 / 06 / 12 / 18） */}
          {cardinalLabels && (
            <g aria-hidden="true" fill="rgba(203, 213, 225, 0.55)" fontSize="9" fontWeight="700" textAnchor="middle">
              <text x={cx} y={cy - hubR - 9} dominantBaseline="middle">{cardinalLabels[0]}</text>
              <text x={cx + hubR + 10} y={cy} dominantBaseline="middle">{cardinalLabels[1]}</text>
              <text x={cx} y={cy + hubR + 10} dominantBaseline="middle">{cardinalLabels[2]}</text>
              <text x={cx - hubR - 10} y={cy} dominantBaseline="middle">{cardinalLabels[3]}</text>
            </g>
          )}

          {/* 轨道底环 */}
          {wrap ? (
            <circle
              cx={cx}
              cy={cy}
              r={trackR}
              fill="none"
              stroke="rgba(148, 163, 184, 0.16)"
              strokeWidth={6.5}
            />
          ) : (
            baseTrackPath && (
              <path
                d={baseTrackPath}
                fill="none"
                stroke="rgba(148, 163, 184, 0.16)"
                strokeWidth={6.5}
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
              strokeWidth={6.5}
              strokeLinecap="round"
              strokeOpacity={0.92}
            />
          )}

          {/* 纪念碑谷四钉转轮（连续展开角，跨午夜零跳变） */}
          <g
            style={{
              transform: `rotate(${visualAngleDeg.toFixed(2)}deg)`,
              transformOrigin: `${cx}px ${cy}px`,
              transition: dragging ? 'none' : 'transform 200ms cubic-bezier(0.22, 1.06, 0.36, 1)',
            }}
            aria-hidden="true"
          >
            <line
              x1={cx}
              y1={cy - pegR}
              x2={cx}
              y2={cy + pegR}
              stroke="rgba(241, 245, 249, 0.16)"
              strokeWidth={2}
              strokeLinecap="round"
            />
            <line
              x1={cx - pegR}
              y1={cy}
              x2={cx + pegR}
              y2={cy}
              stroke="rgba(241, 245, 249, 0.16)"
              strokeWidth={2}
              strokeLinecap="round"
            />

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
                      fillOpacity={dragging ? 0.36 : 0.2}
                    />
                  )}
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={isPointer ? 8.2 : 5.8}
                    fill={isPointer ? '#f8fafc' : '#1e293b'}
                    stroke={isPointer ? accentHex : 'rgba(226, 232, 240, 0.5)'}
                    strokeWidth={isPointer ? 2.5 : 1.5}
                  />
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={isPointer ? 2.8 : 1.8}
                    fill={isPointer ? accentHex : 'rgba(226, 232, 240, 0.65)'}
                  />
                </g>
              );
            })}
          </g>

          {/* 中心圆台 */}
          <circle
            cx={cx}
            cy={cy}
            r={hubR}
            fill="rgba(12, 18, 34, 0.88)"
            stroke="rgba(255, 255, 255, 0.12)"
            strokeWidth={1.3}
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

        <div
          className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center"
          aria-hidden="true"
        >
          {children}
        </div>
      </div>

      {/* 极简微调双键（无多余提示废话） */}
      <div className="mt-1.5 flex items-center gap-6">
        <button
          type="button"
          onClick={() => nudgeStep(-1)}
          aria-label={`${ariaLabel}减一格`}
          className="w-8 h-7 rounded-full bg-slate-900/75 border border-white/15 text-slate-200 text-sm font-black flex items-center justify-center cursor-pointer active:scale-90 transition-transform"
        >
          −
        </button>
        <button
          type="button"
          onClick={() => nudgeStep(1)}
          aria-label={`${ariaLabel}加一格`}
          className="w-8 h-7 rounded-full bg-slate-900/75 border border-white/15 text-slate-200 text-sm font-black flex items-center justify-center cursor-pointer active:scale-90 transition-transform"
        >
          +
        </button>
      </div>
    </div>
  );
};
