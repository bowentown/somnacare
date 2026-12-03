import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import type { SleepRecord } from '../../shared/types/sleep';
import type { ThemeConfig } from '../../shared/theme/themeStyles';
import { useUIStore } from '../../shared/store/uiStore';
import { nightsOnly } from '../sleep/utils/recordFilter';
import { hapticStep } from '../../shared/utils/haptics';
import { playSanctuaryChime } from '../../shared/utils/monumentAudio';
import { EmptyState } from '../../shared/ui';
import {
  buildSanctuarySlots,
  createSanctuaryAnimState,
  formatShortDateWithWeekday,
  formatShortDuration,
  renderSanctuaryFrame,
  SANCTUARY_PALETTES,
  SCENE_H,
  SCENE_W,
  stepSanctuaryAnim,
  type PlatformHitRect,
  type SanctuaryAnimState,
  type SanctuarySceneInput,
} from './monumentSanctuaryEngine';

interface TrendsChartsSectionProps {
  records: SleepRecord[];
  theme: ThemeConfig;
  focusDate: string | null;
  onFocusDate: (date: string) => void;
  targetBedtime?: string;
  targetWakeTime?: string;
}

/**
 * 趋势主卡 —— 纪念碑谷「月晷水宫」单卡交互视图：
 * 将原「起卧时段 / 得分曲线 / 分期估算」三张图融合为一幅实时渲染的水上圣殿：
 * - 上半月蚀日晷时钟：珠光月相盈亏映射睡眠评分，液态弧带与双指针映射起卧时段与目标参照；
 * - 下半单体水上圣殿：盘旋长阶与动态银瀑环绕，1~7 晚化作可升降机关月台与暖金/珊瑚灯龛；
 * - 切离趋势页、推入子页、退入后台或处于主屏横向拖拽闸门（gesture-live）时自动停帧省电。
 */
export const TrendsChartsSection: React.FC<TrendsChartsSectionProps> = React.memo(function TrendsChartsSection({
  records,
  theme,
  focusDate,
  onFocusDate,
  targetBedtime,
  targetWakeTime,
}) {
  const activeTab = useUIStore((s) => s.activeTab);
  const subpageDepth = useUIStore((s) => s.subpageStack.length);
  const isVisible = activeTab === 'trends' && subpageDepth === 0;

  const nights = useMemo(() => nightsOnly(records), [records]);
  const last7Records = useMemo(() => nights.slice(0, 7).reverse(), [nights]);

  const { slots, targetBedRad, targetWakeRad } = useMemo(
    () => buildSanctuarySlots(last7Records, targetBedtime, targetWakeTime),
    [last7Records, targetBedtime, targetWakeTime],
  );

  const activeIndex = useMemo(() => {
    if (slots.length === 0) return -1;
    if (focusDate) {
      const idx = slots.findIndex((s) => s.record.date === focusDate);
      if (idx >= 0) return idx;
    }
    return slots.length - 1;
  }, [slots, focusDate]);

  const activeSlot = activeIndex >= 0 ? slots[activeIndex] : null;
  const palette = SANCTUARY_PALETTES[theme.id] ?? SANCTUARY_PALETTES.midnight;

  const sceneInput: SanctuarySceneInput = useMemo(
    () => ({
      slots,
      activeRecordIndex: Math.max(0, activeIndex),
      targetBedRad,
      targetWakeRad,
      themeMode: theme.id,
    }),
    [slots, activeIndex, targetBedRad, targetWakeRad, theme.id],
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animRef = useRef<SanctuaryAnimState | null>(null);
  const hitRectsRef = useRef<PlatformHitRect[]>([]);
  const sceneInputRef = useRef<SanctuarySceneInput>(sceneInput);
  sceneInputRef.current = sceneInput;

  const lastHapticIdRef = useRef<string | null>(null);
  const lastSelectedIdxRef = useRef<number>(-1);
  const lastChimeAtRef = useRef<number>(0);

  const selectIndex = useCallback(
    (nextIdx: number, forceChime = false) => {
      if (slots.length === 0) return;
      const clamped = Math.max(0, Math.min(slots.length - 1, nextIdx));
      const target = slots[clamped]?.record;
      if (!target) return;
      const changed = lastHapticIdRef.current !== target.id;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (changed || (forceChime && now - lastChimeAtRef.current > 220)) {
        const direction: 1 | -1 =
          lastSelectedIdxRef.current >= 0 && clamped < lastSelectedIdxRef.current ? -1 : 1;
        lastHapticIdRef.current = target.id;
        lastSelectedIdxRef.current = clamped;
        lastChimeAtRef.current = now;
        hapticStep();
        playSanctuaryChime(clamped, target.sleepScore >= 90, direction);
      }
      onFocusDate(target.date);
    },
    [slots, onFocusDate],
  );

  const hasSlots = slots.length > 0;

  // 初始化画布尺寸、立即绘出首帧，并在趋势页可见时驱动平滑 60/120fps rAF 循环
  useEffect(() => {
    if (!hasSlots) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const syncDpr = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const targetW = Math.round(SCENE_W * dpr);
      const targetH = Math.round(SCENE_H * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    syncDpr();

    if (!animRef.current) {
      animRef.current = createSanctuaryAnimState(sceneInputRef.current);
    }

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const drawStatic = () => {
      if (!animRef.current) return;
      stepSanctuaryAnim(animRef.current, sceneInputRef.current, 0.016, true);
      hitRectsRef.current = renderSanctuaryFrame(ctx, animRef.current, sceneInputRef.current, 0);
    };

    if (!isVisible || reducedMotion) {
      drawStatic();
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      if (document.hidden) {
        rafId = 0;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      // 主分区横向跟手拖拽期间（gesture-live）暂停重绘，保证 120Hz 滑动零掉帧
      if (!document.documentElement.classList.contains('gesture-live') && animRef.current) {
        stepSanctuaryAnim(animRef.current, sceneInputRef.current, dt, false);
        hitRectsRef.current = renderSanctuaryFrame(ctx, animRef.current, sceneInputRef.current, now / 1000);
      }
      rafId = requestAnimationFrame(tick);
    };

    // 先同步绘制当前帧，确保首帧挂载即可见且不闪黑
    if (animRef.current) {
      hitRectsRef.current = renderSanctuaryFrame(ctx, animRef.current, sceneInputRef.current, performance.now() / 1000);
    }
    rafId = requestAnimationFrame(tick);

    const onVisibility = () => {
      if (document.hidden) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (!rafId) {
        lastTs = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };
    const onResize = () => {
      syncDpr();
      if (animRef.current) {
        hitRectsRef.current = renderSanctuaryFrame(ctx, animRef.current, sceneInputRef.current, performance.now() / 1000);
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('resize', onResize);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('resize', onResize);
    };
  }, [isVisible, hasSlots]);

  // 减少动画或静帧模式下，数据/焦点/主题变更立即重绘最新静帧
  useEffect(() => {
    if (slots.length === 0) return;
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (isVisible && !reducedMotion) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    if (!animRef.current) {
      animRef.current = createSanctuaryAnimState(sceneInput);
    } else {
      stepSanctuaryAnim(animRef.current, sceneInput, 0.016, true);
    }
    hitRectsRef.current = renderSanctuaryFrame(ctx, animRef.current, sceneInput, 0);
  }, [sceneInput, isVisible, slots.length]);

  // 画布内仅响应原地轻点月台（不拦截横向滑屏，确保五分区左右滑屏丝滑无阻）
  const canvasDownRef = useRef<{ x: number; y: number } | null>(null);
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    canvasDownRef.current = { x: e.clientX, y: e.clientY };
  };
  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const start = canvasDownRef.current;
    canvasDownRef.current = null;
    if (!start) return;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * SCENE_W;
    const sy = ((e.clientY - rect.top) / Math.max(1, rect.height)) * SCENE_H;

    const rects = hitRectsRef.current;
    for (let i = rects.length - 1; i >= 0; i -= 1) {
      const b = rects[i];
      if (sx >= b.x && sx <= b.x + b.w && sy >= b.y && sy <= b.y + b.h) {
        selectIndex(b.recordIndex, true);
        return;
      }
    }

    // 轻点天穹月蚀日晷表盘也回应一声空灵石磬共鸣
    if (Math.hypot(sx - SCENE_W * 0.5, sy - 108) <= 78 && slots.length > 0) {
      hapticStep();
      playSanctuaryChime(Math.max(0, activeIndex), true, 1);
    }
  };

  // 底部 7 晚步进微轨：支持点击任意格与连续横向拖拽（data-no-swipe 防触发分区滑屏）
  const railScrubRef = useRef(false);
  const pickRailAt = (clientX: number, el: HTMLElement) => {
    if (slots.length === 0) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(0.9999, (clientX - rect.left) / Math.max(1, rect.width)));
    const idx = Math.floor(ratio * slots.length);
    selectIndex(idx);
  };

  if (nights.length === 0 || !activeSlot) {
    return (
      <div
        data-testid="monument-sanctuary-card"
        className={`${theme.cardBg} rounded-3xl p-4 border ${theme.cardBorder} surface-specular`}
      >
        <EmptyState
          theme={theme}
          illustration="no-data"
          title="暂无睡眠数据"
          hint="记录第一晚后这里就会出现月晷水宫"
          className="animate-tab-fade-in"
        />
      </div>
    );
  }

  const activeRec = activeSlot.record;
  const dateLabel = formatShortDateWithWeekday(activeRec.date);
  const durationLabel = formatShortDuration(activeRec.durationMinutes);
  const canvasAriaLabel = `近 ${slots.length} 晚月晷水宫：当前 ${dateLabel}，评分 ${activeRec.sleepScore} 分，${activeRec.bedtime} 至 ${activeRec.wakeTime}，共睡 ${durationLabel}${activeSlot.offTarget ? '，入睡偏晚' : ''}`;

  return (
    <div
      data-testid="monument-sanctuary-card"
      className="rounded-3xl overflow-hidden surface-specular select-none"
      style={{
        background: palette.footerBg,
        border: `1px solid ${palette.borderColor}`,
      }}
    >
      {/* 高精 Retina 实时物理画布 */}
      <div className="relative w-full" style={{ aspectRatio: `${SCENE_W} / ${SCENE_H}` }}>
        <canvas
          ref={canvasRef}
          data-testid="monument-canvas"
          role="img"
          aria-label={canvasAriaLabel}
          className="w-full h-full block cursor-pointer"
          style={{ touchAction: 'pan-y' }}
          onPointerDown={handleCanvasPointerDown}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={() => {
            canvasDownRef.current = null;
          }}
        />

        {/* 顶部静谧角标（日期与评分） */}
        <div className="pointer-events-none absolute inset-x-0 top-0 px-5 pt-4 flex items-baseline justify-between">
          <span
            data-testid="sanctuary-date"
            className="text-[11px] font-medium tracking-[0.06em] tabular-nums opacity-85"
            style={{ color: palette.textMute }}
          >
            {dateLabel}
          </span>
          <span
            data-testid="sanctuary-score"
            className="text-[15px] font-normal tracking-tight tabular-nums opacity-95"
            style={{ color: palette.textMain }}
          >
            {activeRec.sleepScore}
          </span>
        </div>
      </div>

      {/* 极简底部读数 + 7 晚步进微轨 */}
      <div
        data-no-swipe
        className="px-5 pt-3.5 pb-4 space-y-2.5"
        style={{
          background: palette.footerBg,
          borderTop: `1px solid ${palette.borderColor}`,
        }}
      >
        <div className="flex items-baseline justify-between gap-2">
          <div
            data-testid="sanctuary-time"
            className="text-[19px] font-medium tracking-[-0.02em] leading-none tabular-nums"
            style={{ color: palette.textMain }}
          >
            {activeRec.bedtime}{' '}
            <span style={{ color: palette.textMute, opacity: 0.65, fontWeight: 300 }}>–</span>{' '}
            {activeRec.wakeTime}
          </div>
          <div
            data-testid="sanctuary-dur"
            className="flex items-center gap-1.5 text-[11.5px] tracking-wide tabular-nums"
            style={{ color: palette.textMute }}
          >
            {activeSlot.offTarget && (
              <span
                className="inline-block w-1.5 h-1.5 rounded-full shrink-0"
                style={{ background: palette.lateAccent }}
                aria-hidden="true"
              />
            )}
            <span>{durationLabel}</span>
          </div>
        </div>

        {/* 1~7 晚交互步进滑轨：支持连续横向拖选与轻点任意晚 */}
        <div
          data-testid="sanctuary-rail"
          data-no-swipe
          role="group"
          aria-label={`近 ${slots.length} 晚作息切换轨，可轻点或左右拖动查看每一晚`}
          className="relative h-8 flex items-center justify-between gap-2 touch-none cursor-ew-resize"
          onPointerDown={(e) => {
            railScrubRef.current = true;
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              /* ignore */
            }
            pickRailAt(e.clientX, e.currentTarget);
          }}
          onPointerMove={(e) => {
            if (railScrubRef.current) {
              pickRailAt(e.clientX, e.currentTarget);
            }
          }}
          onPointerUp={(e) => {
            if (railScrubRef.current) {
              pickRailAt(e.clientX, e.currentTarget);
            }
            railScrubRef.current = false;
            try {
              e.currentTarget.releasePointerCapture(e.pointerId);
            } catch {
              /* ignore */
            }
          }}
          onPointerCancel={() => {
            railScrubRef.current = false;
          }}
        >
          {slots.map((slot, idx) => {
            const isAct = idx === activeIndex;
            const col = isAct
              ? slot.offTarget
                ? palette.lateAccent
                : palette.moonLit
              : slot.offTarget
                ? palette.lateAccent
                : palette.clockRing;
            return (
              <button
                key={slot.record.id}
                type="button"
                aria-label={`${slot.record.date} ${slot.record.bedtime} 至 ${slot.record.wakeTime}，评分 ${slot.record.sleepScore} 分`}
                aria-pressed={isAct}
                onClick={(e) => {
                  e.stopPropagation();
                  selectIndex(idx, true);
                }}
                className="flex-1 h-full flex items-center justify-center cursor-pointer bg-transparent border-0 p-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/40 rounded-full"
              >
                <span
                  className="block rounded-full transition-[width,background-color,opacity] duration-300"
                  style={{
                    width: isAct ? 26 : 11,
                    height: isAct ? 4.5 : 3,
                    background: col,
                    opacity: isAct ? 0.96 : slot.offTarget ? 0.56 : 0.3,
                  }}
                />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
});
