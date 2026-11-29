/**
 * 零重渲染直接 DOM 景深视差与底栏跟手总线（v1.46.0 纪念碑谷景深 + 建筑折页升级）：
 * - 二级页推入时，主舞台同步退入 3D 景深（scale 0.92 + translateX -10% + rotateY 4deg）；
 * - 二级页单手右滑拖回时，1:1 实时驱动主舞台景深回升与子页折页角度；
 * - 五分区横向拖拽时，1:1 驱动底栏激活胶囊与各分区翼板景深折展；
 * - 静息态自动清空 transform / will-change / borderRadius，零常驻 GPU 合成税。
 */

const PARALLAX_SHIFT_PCT = -10;
const DEPTH_SCALE_DROP = 0.08; // 1.0 → 0.92 景深退缩
const DEPTH_ROTATE_DEG = 4;    // 轻微建筑景深侧倾
const PARALLAX_SPRING = 'cubic-bezier(0.22, 1, 0.36, 1)';

let mainStageEl: HTMLElement | null = null;
let mainStageResetTimer: number | null = null;
let navPillEl: HTMLElement | null = null;

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function registerMainStage(el: HTMLElement | null): void {
  mainStageEl = el;
  if (!el && mainStageResetTimer !== null) {
    window.clearTimeout(mainStageResetTimer);
    mainStageResetTimer = null;
  }
}

/**
 * 驱动主舞台景深退缩进度：
 * - progress = 0 → 二级子页完全打开（主舞台退入景深：scale 0.92 / translateX -10% / rotateY 4deg）
 * - progress = 1 → 二级子页完全退出（主舞台回到 1.0 并在动画后清除 transform）
 */
export function setMainStageParallax(progress: number, animate: boolean, durationMs = 250): void {
  const el = mainStageEl;
  if (!el) return;
  if (mainStageResetTimer !== null) {
    window.clearTimeout(mainStageResetTimer);
    mainStageResetTimer = null;
  }

  const p = Math.max(0, Math.min(1, progress));
  const reduced = prefersReducedMotion();

  if (p >= 0.999) {
    if (!animate || reduced) {
      el.style.transition = '';
      el.style.transform = '';
      el.style.transformOrigin = '';
      el.style.borderRadius = '';
      el.style.willChange = '';
      return;
    }
    el.style.willChange = 'transform';
    el.style.transformOrigin = 'center center';
    el.style.transition = `transform ${durationMs}ms ${PARALLAX_SPRING}, border-radius ${durationMs}ms ease`;
    el.style.transform = 'perspective(1200px) translate3d(0, 0, 0) scale(1) rotateY(0deg)';
    el.style.borderRadius = '0px';
    mainStageResetTimer = window.setTimeout(() => {
      mainStageResetTimer = null;
      if (mainStageEl === el) {
        el.style.transition = '';
        el.style.transform = '';
        el.style.transformOrigin = '';
        el.style.borderRadius = '';
        el.style.willChange = '';
      }
    }, durationMs + 30);
    return;
  }

  if (reduced) {
    el.style.transition = '';
    el.style.transform = '';
    el.style.transformOrigin = '';
    el.style.borderRadius = '';
    el.style.willChange = '';
    return;
  }

  const depth = 1 - p;
  const shift = PARALLAX_SHIFT_PCT * depth;
  const scale = 1 - DEPTH_SCALE_DROP * depth;
  const rotY = DEPTH_ROTATE_DEG * depth;
  const radius = Math.round(18 * depth);

  el.style.willChange = 'transform';
  el.style.transformOrigin = 'center center';
  el.style.transition = animate
    ? `transform ${durationMs}ms ${PARALLAX_SPRING}, border-radius ${durationMs}ms ease`
    : 'none';
  el.style.transform = `perspective(1200px) translate3d(${shift.toFixed(3)}%, 0, 0) scale(${scale.toFixed(4)}) rotateY(${rotY.toFixed(2)}deg)`;
  el.style.borderRadius = `${radius}px`;
}

export function registerNavPill(el: HTMLElement | null): void {
  navPillEl = el;
}

/**
 * 五分区横向拖拽时 1:1 驱动底栏高亮胶囊实时滑动（fractionalIndex 范围 0..4），
 * 拖拽结束或切 Tab 时传 animate=true 让弹性曲线平滑吸附到位。
 */
export function setNavPillProgress(fractionalIndex: number, animate: boolean, durationMs?: number): void {
  const el = navPillEl;
  if (!el) return;
  if (animate) {
    el.style.transition = durationMs
      ? `transform ${durationMs}ms cubic-bezier(0.22, 1.22, 0.36, 1)`
      : '';
  } else {
    el.style.transition = 'none';
  }
  el.style.transform = `translate3d(${(fractionalIndex * 100).toFixed(3)}%, 0, 0)`;
}
