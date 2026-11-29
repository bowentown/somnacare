/**
 * 零重渲染直接 DOM 视差与底栏跟手总线（v1.45.0 120Hz 旗舰物理手感）：
 * - 在 120Hz 手指拖拽期间绝不走 React setState，直接驱动主舞台 `.main-stage` 的
 *   translate3d 视差位移与底栏激活胶囊 `[data-testid="nav-pill"]` 的实时滑动；
 * - 静息态自动清空 transform / will-change，避免产生常驻合成层或破坏内部 fixed 定位。
 */

const PARALLAX_SHIFT_PCT = -16; // 二级页覆盖时主舞台同步左退 16%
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
 * 驱动主舞台视差进度：
 * - progress = 0 → 二级子页完全打开（主舞台左退 -16%）
 * - progress = 1 → 二级子页完全退出（主舞台归位 0% 并在动画后清除 transform）
 */
export function setMainStageParallax(progress: number, animate: boolean, durationMs = 240): void {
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
      el.style.willChange = '';
      return;
    }
    el.style.willChange = 'transform';
    el.style.transition = `transform ${durationMs}ms ${PARALLAX_SPRING}`;
    el.style.transform = 'translate3d(0, 0, 0)';
    mainStageResetTimer = window.setTimeout(() => {
      mainStageResetTimer = null;
      if (mainStageEl === el) {
        el.style.transition = '';
        el.style.transform = '';
        el.style.willChange = '';
      }
    }, durationMs + 30);
    return;
  }

  if (reduced) {
    el.style.transition = '';
    el.style.transform = '';
    el.style.willChange = '';
    return;
  }

  const shift = PARALLAX_SHIFT_PCT * (1 - p);
  el.style.willChange = 'transform';
  el.style.transition = animate ? `transform ${durationMs}ms ${PARALLAX_SPRING}` : 'none';
  el.style.transform = `translate3d(${shift.toFixed(3)}%, 0, 0)`;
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
