import React, { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getCurrentTheme, useProfileStore } from '../shared/store/profileStore';
import { popSubpage, useUIStore, type SubpageEntry, type SubpageId } from '../shared/store/uiStore';
import type { NavTab } from '../shared/ui/BottomNavBar';
import { MOTION } from '../shared/utils/motionTokens';
import { setGestureLive } from '../shared/utils/gestureGate';
import { hapticThreshold, tapTick } from '../shared/utils/haptics';
import { playFoldTransition } from '../shared/utils/monumentAudio';
import { setMainStageParallax } from '../shared/utils/subpageParallax';
import { getAmbientSkySpec } from '../shared/utils/ambientLight';
import { PaneErrorBoundary } from '../shared/ui/PaneErrorBoundary';

// 统一子页模块加载器：lazy() 与按 Tab 空闲预热共用同一份 import，零首屏包体增长且点开 0ms 就绪
const SUBPAGE_LOADERS = {
  'settings/appearance': () => import('../settings/subpages/AppearanceSubpage'),
  'settings/schedule': () => import('../settings/subpages/ScheduleSubpage'),
  'settings/pet': () => import('../settings/subpages/PetSubpage'),
  'settings/data': () => import('../settings/subpages/DataSubpage'),
  'settings/extensions': () => import('../features/extensions/ad-skip/AdSkipSubpage'),
  'settings/music': () => import('../features/extensions/music/MusicSubpage'),
  'settings/widgets': () => import('../settings/subpages/WidgetsSubpage'),
  'intervention/wind-down': () => import('../features/intervention/WindDownSubpage'),
  'trends/history': () => import('../features/trends/subpages/TrendsHistorySubpage'),
  'trends/calendar': () => import('../features/trends/subpages/TrendsCalendarSubpage'),
  'trends/usage': () => import('../features/trends/subpages/TrendsUsageSubpage'),
  'eyecare/schedule': () => import('../features/eyecare/subpages/EyeCareScheduleSubpage'),
  'eyecare/health': () => import('../features/eyecare/subpages/EyeCareHealthSubpage'),
} as const;

const TAB_SUBPAGES: Partial<Record<NavTab, readonly SubpageId[]>> = {
  today: ['intervention/wind-down', 'settings/schedule'],
  trends: ['trends/history', 'trends/calendar', 'trends/usage'],
  eyecare: ['eyecare/schedule', 'eyecare/health'],
  settings: [
    'settings/appearance',
    'settings/schedule',
    'settings/pet',
    'settings/extensions',
    'settings/music',
    'settings/widgets',
    'settings/data',
  ],
};

const prefetchedSubpages = new Set<SubpageId>();

function prefetchSubpagesForTab(tab: NavTab): void {
  const ids = TAB_SUBPAGES[tab];
  if (!ids) return;
  for (const id of ids) {
    if (prefetchedSubpages.has(id)) continue;
    prefetchedSubpages.add(id);
    void SUBPAGE_LOADERS[id]().catch(() => {
      prefetchedSubpages.delete(id);
    });
  }
}

const AppearanceSubpage = lazy(() =>
  SUBPAGE_LOADERS['settings/appearance']().then((m) => ({ default: m.AppearanceSubpage })),
);
const ScheduleSubpage = lazy(() =>
  SUBPAGE_LOADERS['settings/schedule']().then((m) => ({ default: m.ScheduleSubpage })),
);
const PetSubpage = lazy(() =>
  SUBPAGE_LOADERS['settings/pet']().then((m) => ({ default: m.PetSubpage })),
);
const DataSubpage = lazy(() =>
  SUBPAGE_LOADERS['settings/data']().then((m) => ({ default: m.DataSubpage })),
);
const AdSkipSubpage = lazy(() =>
  SUBPAGE_LOADERS['settings/extensions']().then((m) => ({ default: m.AdSkipSubpage })),
);
const MusicSubpage = lazy(() =>
  SUBPAGE_LOADERS['settings/music']().then((m) => ({ default: m.MusicSubpage })),
);
const WidgetsSubpage = lazy(() =>
  SUBPAGE_LOADERS['settings/widgets']().then((m) => ({ default: m.WidgetsSubpage })),
);
const WindDownSubpage = lazy(() =>
  SUBPAGE_LOADERS['intervention/wind-down']().then((m) => ({ default: m.WindDownSubpage })),
);
const TrendsHistorySubpage = lazy(() =>
  SUBPAGE_LOADERS['trends/history']().then((m) => ({ default: m.TrendsHistorySubpage })),
);
const TrendsCalendarSubpage = lazy(() =>
  SUBPAGE_LOADERS['trends/calendar']().then((m) => ({ default: m.TrendsCalendarSubpage })),
);
const TrendsUsageSubpage = lazy(() =>
  SUBPAGE_LOADERS['trends/usage']().then((m) => ({ default: m.TrendsUsageSubpage })),
);
const EyeCareScheduleSubpage = lazy(() =>
  SUBPAGE_LOADERS['eyecare/schedule']().then((m) => ({ default: m.EyeCareScheduleSubpage })),
);
const EyeCareHealthSubpage = lazy(() =>
  SUBPAGE_LOADERS['eyecare/health']().then((m) => ({ default: m.EyeCareHealthSubpage })),
);

const EXIT_FALLBACK_MS = 230;
const SWIPE_START_PX = 8;
const SWIPE_DIR_BIAS = 1.25;
const DISMISS_RATIO = 0.28;
const DISMISS_FLICK_V = 0.35; // px/ms
const VEL_WINDOW_MS = 90;

interface SwipeBackState {
  id: number;
  x0: number;
  y0: number;
  w: number;
  locked: 'h' | 'y' | null;
  lastDx: number;
  crossedThreshold: boolean;
  samples: { t: number; x: number }[];
}

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/**
 * 全局二级子页宿主（v1.45.0 旗舰 120Hz 视差物理推入 + 单手 1:1 右滑跟手返回）：
 * - 推入时底层主舞台同步左退 -16% 并叠加柔和暗幕，形成原生景深层次；
 * - 内容区任意位置单手向右拖动可 1:1 拖回（自动避让滑杆/输入框/图表/横向滚动），
 *   过阈值即触发线性马达轻震、松手按距离与速度惯性退出或弹性回弹；
 * - 停留在某个 Tab 时在空闲窗口预热下属二级子页 chunk，首次点击 0ms 就绪零闪帧。
 */
export const SubpageHost: React.FC = () => {
  const activeTab = useUIStore((s) => s.activeTab);
  const stack = useUIStore((s) => s.subpageStack);
  const top = stack.length > 0 ? stack[stack.length - 1] : null;
  const userProfile = useProfileStore((s) => s.profile);
  const theme = getCurrentTheme(userProfile);

  const [rendered, setRendered] = useState<SubpageEntry | null>(top);
  const containerRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const exitTimerRef = useRef<number | null>(null);
  const prevTabRef = useRef<NavTab>(activeTab);
  const prevTopIdRef = useRef<SubpageId | null>(top?.id ?? null);
  const interactiveExitRef = useRef(false);
  const lastSwipeAtRef = useRef(-Infinity);
  const dragRef = useRef<SwipeBackState | null>(null);

  // 退场期间若用户立刻切去别的底栏 Tab，直接收尾旧子页，避免旧页从新 Tab 上划过
  useLayoutEffect(() => {
    if (prevTabRef.current !== activeTab) {
      prevTabRef.current = activeTab;
      if (!top && rendered) {
        if (exitTimerRef.current !== null) {
          window.clearTimeout(exitTimerRef.current);
          exitTimerRef.current = null;
        }
        interactiveExitRef.current = false;
        setMainStageParallax(1, false);
        setRendered(null);
      }
    }
  }, [activeTab, top, rendered]);

  // 空闲窗口预热当前分区下属的二级子页 chunk（仅首屏 today 避让开屏动画窗口）
  useEffect(() => {
    const ric = (window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    }).requestIdleCallback;
    const cancelRic = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;

    const kickoff = (): (() => void) => {
      if (ric) {
        const id = ric(() => prefetchSubpagesForTab(activeTab), { timeout: 600 });
        return () => cancelRic?.(id);
      }
      const id = window.setTimeout(() => prefetchSubpagesForTab(activeTab), 80);
      return () => window.clearTimeout(id);
    };

    const waitMs =
      activeTab === 'today' ? Math.max(0, MOTION.splashMinMs + MOTION.splashFadeMs - performance.now()) : 0;
    let cancelInner: (() => void) | null = null;
    let outer = 0;
    if (waitMs > 0) {
      outer = window.setTimeout(() => {
        cancelInner = kickoff();
      }, waitMs);
    } else {
      cancelInner = kickoff();
    }
    return () => {
      if (outer) window.clearTimeout(outer);
      cancelInner?.();
    };
  }, [activeTab]);

  // 同步管理推入、底层视差与退场生命周期
  useLayoutEffect(() => {
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }

    if (top) {
      const isFreshPush = prevTopIdRef.current !== top.id;
      prevTopIdRef.current = top.id;
      interactiveExitRef.current = false;
      setRendered(top);
      // 清除之前手势可能留下的内联样式，交还给推入关键帧
      if (containerRef.current) {
        containerRef.current.style.transition = '';
        containerRef.current.style.transform = '';
      }
      if (scrimRef.current) {
        scrimRef.current.style.transition = 'opacity 250ms cubic-bezier(0.22, 1, 0.36, 1)';
        scrimRef.current.style.opacity = '1';
      }
      setMainStageParallax(0, true, 260);
      if (isFreshPush) {
        tapTick(8);
        playFoldTransition('in');
      }
      return;
    }

    prevTopIdRef.current = null;
    if (!rendered) {
      setMainStageParallax(1, false);
      return;
    }

    if (prefersReducedMotion()) {
      interactiveExitRef.current = false;
      setMainStageParallax(1, false);
      setRendered(null);
      return;
    }

    // 非手势触发的退场（点击返回键 / Escape / 系统返回键）：同步驱动主舞台景深回升与折页退场气韵音
    if (!interactiveExitRef.current) {
      playFoldTransition('out');
      setMainStageParallax(1, true, 200);
      if (scrimRef.current) {
        scrimRef.current.style.transition = 'opacity 200ms cubic-bezier(0.32, 0.72, 0, 1)';
        scrimRef.current.style.opacity = '0';
      }
    }

    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = null;
      interactiveExitRef.current = false;
      setMainStageParallax(1, false);
      setRendered(null);
    }, EXIT_FALLBACK_MS);
  }, [top, rendered]);

  // 单手内容区 1:1 右滑跟手返回手势（自动避让滑杆/输入框/图表/横向滚动条）
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !top) return;

    const releaseGestureGate = () => {
      setGestureLive(false);
      document.documentElement.classList.remove('gesture-live');
    };

    const onDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && (e.button !== 0 || !e.isPrimary)) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('input, textarea, select, [data-no-subpage-swipe], [data-native-hscroll], .recharts-wrapper')) {
        return;
      }
      const w = el.clientWidth || window.innerWidth || 360;
      dragRef.current = {
        id: e.pointerId,
        x0: e.clientX,
        y0: e.clientY,
        w,
        locked: null,
        lastDx: 0,
        crossedThreshold: false,
        samples: [{ t: performance.now(), x: e.clientX }],
      };
    };

    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || d.id !== e.pointerId) return;
      const dx = e.clientX - d.x0;
      const dy = e.clientY - d.y0;

      if (!d.locked) {
        if (Math.abs(dx) < SWIPE_START_PX && Math.abs(dy) < SWIPE_START_PX) return;
        // 只锁定明确向右的滑动，向左或纵向滚动完全不干预
        if (dx <= 0 || dx < Math.abs(dy) * SWIPE_DIR_BIAS) {
          d.locked = 'y';
          return;
        }
        d.locked = 'h';
        setGestureLive(true);
        document.documentElement.classList.add('gesture-live');
        el.style.animation = 'none';
      }
      if (d.locked === 'y') return;

      if (e.cancelable) e.preventDefault();

      const offset = Math.max(0, dx);
      d.lastDx = offset;
      const progress = Math.min(1, offset / d.w);

      // 1:1 同步驱动子页纯 2D 位移、底层主舞台视差与柔和暗幕（零 perspective/rotateY 离屏重光栅化）
      el.style.transition = 'none';
      el.style.transform = `translate3d(${offset.toFixed(1)}px, 0, 0)`;
      setMainStageParallax(progress, false);
      if (scrimRef.current) {
        scrimRef.current.style.transition = 'none';
        scrimRef.current.style.opacity = String(Math.max(0, 1 - progress).toFixed(3));
      }

      // 跨过退出阈值时触发一次清脆线性马达提示
      if (progress >= DISMISS_RATIO && !d.crossedThreshold) {
        d.crossedThreshold = true;
        hapticThreshold();
      } else if (progress < DISMISS_RATIO - 0.06 && d.crossedThreshold) {
        d.crossedThreshold = false;
      }

      d.samples.push({ t: performance.now(), x: e.clientX });
      if (d.samples.length > 10) d.samples.shift();
    };

    const swallowClick = (e: MouseEvent) => {
      if (performance.now() - lastSwipeAtRef.current > 320) return;
      e.stopPropagation();
      e.preventDefault();
    };

    const finish = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || d.id !== e.pointerId) return;
      dragRef.current = null;
      releaseGestureGate();
      if (d.locked !== 'h') return;

      const cancelled = e.type === 'pointercancel';
      if (!cancelled && d.lastDx > 12) {
        lastSwipeAtRef.current = performance.now();
      }

      const now = performance.now();
      const recent = d.samples.filter((s) => now - s.t <= VEL_WINDOW_MS);
      let v = 0;
      if (recent.length >= 2) {
        const a = recent[0];
        const b = recent[recent.length - 1];
        const dt = b.t - a.t;
        if (dt > 0) v = (b.x - a.x) / dt;
      }

      const progress = Math.min(1, d.lastDx / d.w);
      // F27：系统取消手势绝不出栈（避免与 Android 全面屏返回键叠加直接退出应用），稳定回弹保留当前子页
      const shouldDismiss = !cancelled && (progress >= DISMISS_RATIO || v >= DISMISS_FLICK_V);

      if (shouldDismiss) {
        if (!d.crossedThreshold) hapticThreshold();
        playFoldTransition('out');
        const remainRatio = Math.max(0.15, 1 - progress);
        const ms = Math.round(Math.max(120, Math.min(200, remainRatio * 210 - Math.max(0, v) * 45)));
        interactiveExitRef.current = true;
        el.style.animation = 'none';
        el.style.transition = `transform ${ms}ms cubic-bezier(0.22, 1, 0.36, 1)`;
        el.style.transform = 'translate3d(100%, 0, 0)';
        setMainStageParallax(1, true, ms);
        if (scrimRef.current) {
          scrimRef.current.style.transition = `opacity ${ms}ms ease-out`;
          scrimRef.current.style.opacity = '0';
        }
        popSubpage();
      } else {
        // 未过阈值：纯 2D 弹性滑回原位并在落位后清空 transform 释放合成层
        el.style.transition = 'transform 220ms cubic-bezier(0.22, 1.08, 0.36, 1)';
        el.style.transform = 'translate3d(0, 0, 0)';
        setMainStageParallax(0, true, 220);
        if (scrimRef.current) {
          scrimRef.current.style.transition = 'opacity 220ms ease-out';
          scrimRef.current.style.opacity = '1';
        }
        window.setTimeout(() => {
          if (containerRef.current === el && !dragRef.current && !interactiveExitRef.current) {
            el.style.transition = '';
            el.style.transform = '';
          }
        }, 240);
      }
    };

    window.addEventListener('click', swallowClick, { capture: true });
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove, { passive: false });
    el.addEventListener('pointerup', finish);
    el.addEventListener('pointercancel', finish);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    return () => {
      window.removeEventListener('click', swallowClick, { capture: true });
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', finish);
      el.removeEventListener('pointercancel', finish);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      dragRef.current = null;
      releaseGestureGate();
    };
  }, [top]);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
      setMainStageParallax(1, false);
    };
  }, []);

  const displayEntry = top ?? rendered;
  if (!displayEntry) return null;

  const isClosing = !top;
  const ambientOn = userProfile.ambientLightEnabled !== false;
  const subpageAmbient = getAmbientSkySpec(new Date().getHours(), theme.id);

  return (
    <>
      {/* 景深柔和暗幕：随推入/拖拽 1:1 实时过渡（零 backdrop-blur，锁 120Hz） */}
      <div
        ref={scrimRef}
        aria-hidden="true"
        className={`fixed inset-0 z-[59] bg-black/35 pointer-events-none ${isClosing ? '' : 'animate-fadeIn'}`}
        style={{ opacity: isClosing ? 0 : 1 }}
      />
      <div
        ref={containerRef}
        key={displayEntry.id}
        data-no-swipe
        data-subpage-phase={isClosing ? 'out' : 'in'}
        aria-hidden={isClosing || undefined}
        onAnimationEnd={(e) => {
          if (!isClosing || e.target !== e.currentTarget || e.animationName !== 'subpage-push-out') return;
          if (exitTimerRef.current !== null) {
            window.clearTimeout(exitTimerRef.current);
            exitTimerRef.current = null;
          }
          interactiveExitRef.current = false;
          setMainStageParallax(1, false);
          setRendered(null);
        }}
        onTransitionEnd={(e) => {
          if (!isClosing || !interactiveExitRef.current || e.target !== e.currentTarget || e.propertyName !== 'transform') {
            return;
          }
          if (exitTimerRef.current !== null) {
            window.clearTimeout(exitTimerRef.current);
            exitTimerRef.current = null;
          }
          interactiveExitRef.current = false;
          setMainStageParallax(1, false);
          setRendered(null);
        }}
        className={`fixed inset-0 z-[60] ${theme.pageBg} ${theme.textPrimary} border-l border-white/10 flex flex-col overflow-hidden ${
          isClosing
            ? interactiveExitRef.current
              ? 'pointer-events-none'
              : 'animate-subpage-out pointer-events-none'
            : 'animate-subpage-in'
        }`}
      >
        {/* 仅顶部 224px 轻量化天光，关闭时彻底不挂载 DOM（零全屏重绘与显存开销） */}
        {ambientOn && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 right-0 h-56 z-0"
            style={{ backgroundImage: subpageAmbient.topGlow }}
          />
        )}
        <div className="relative z-[1] flex-1 flex flex-col min-h-0">
        <PaneErrorBoundary label={displayEntry.id}>
          <Suspense fallback={<DelayedSubpageFallback />}>
            {displayEntry.id === 'settings/appearance' && <AppearanceSubpage />}
            {displayEntry.id === 'settings/schedule' && <ScheduleSubpage />}
            {displayEntry.id === 'settings/pet' && <PetSubpage />}
            {displayEntry.id === 'settings/widgets' && <WidgetsSubpage />}
            {displayEntry.id === 'settings/data' && (
              <DataSubpage
                autoCheck={
                  typeof displayEntry.params?.autoCheck === 'number' ? displayEntry.params.autoCheck : undefined
                }
              />
            )}
            {displayEntry.id === 'settings/extensions' && <AdSkipSubpage />}
            {displayEntry.id === 'settings/music' && <MusicSubpage />}
            {displayEntry.id === 'intervention/wind-down' && <WindDownSubpage />}
            {displayEntry.id === 'trends/history' && <TrendsHistorySubpage />}
            {displayEntry.id === 'trends/calendar' && <TrendsCalendarSubpage />}
            {displayEntry.id === 'trends/usage' && <TrendsUsageSubpage />}
            {displayEntry.id === 'eyecare/schedule' && <EyeCareScheduleSubpage />}
            {displayEntry.id === 'eyecare/health' && <EyeCareHealthSubpage />}
          </Suspense>
        </PaneErrorBoundary>
        </div>
      </div>
    </>
  );
};

/**
 * 延迟加载占位：外层已是不透明同主题色滑动页，前 220ms 保持纯净底色不闪灰框骨架；
 * 仅在极慢设备上超过 220ms 仍未加载完成时才轻柔呈现旋转指示器。
 */
const DelayedSubpageFallback: React.FC = () => {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setVisible(true), 220);
    return () => window.clearTimeout(t);
  }, []);
  if (!visible) return null;
  return (
    <div aria-hidden className="w-full h-full flex items-center justify-center">
      <div className="w-6 h-6 rounded-full border-2 border-slate-700 border-t-indigo-400 animate-spin" />
    </div>
  );
};
