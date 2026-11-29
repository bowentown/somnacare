import { nativePlugin } from '../native/nativeBridge';
import { profileStore } from '../store/profileStore';

/**
 * 旗舰级微触感反馈（v1.45.0 升级 Android 原生 X 轴线性马达）：
 * - Android 原生 APK 优先调用 SleepCore.hapticFeedback({ style })，直接走系统
 *   HapticFeedbackConstants（CLOCK_TICK / CONTEXT_CLICK / CONFIRM / REJECT）与
 *   API 29+ 线性马达预置波形（EFFECT_TICK / EFFECT_CLICK / EFFECT_DOUBLE_CLICK），
 *   消除 WebView navigator.vibrate() 发闷延迟感；
 * - Web 预览回退标准 Vibration API；
 * - 受 UserProfile.hapticsEnabled（默认开启，外观与主题可随时关闭）统一控制。
 */
export type HapticStyle = 'tick' | 'click' | 'confirm' | 'reject' | 'heavy';

const MIN_STEP_GAP_MS = 28;
let lastStepAt = 0;

export function isHapticsEnabled(): boolean {
  try {
    return profileStore.getState().profile.hapticsEnabled !== false;
  } catch {
    return true;
  }
}

function webVibrate(pattern: number | number[]): void {
  try {
    if (typeof navigator === 'undefined' || !('vibrate' in navigator)) return;
    // Chromium 干预守卫：冷启动 DeepLink 等非用户手势触发时跳过 Web 振动，避免控制台报错
    const ua = (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } }).userActivation;
    if (ua && ua.hasBeenActive === false) return;
    navigator.vibrate(pattern);
  } catch {
    /* 不支持即无感 */
  }
}

function triggerHaptic(style: HapticStyle, fallbackPattern: number | number[]): void {
  if (!isHapticsEnabled()) return;
  try {
    const core = nativePlugin('SleepCore');
    if (core && typeof core.hapticFeedback === 'function') {
      void Promise.resolve(core.hapticFeedback({ style })).catch(() => {
        /* 原生异常静默降级 */
      });
      return;
    }
  } catch {
    /* 降级到 Web Vibration */
  }
  webVibrate(fallbackPattern);
}

/** 通用轻按落章（按钮点击、开启子页、确认动作） */
export function tapTick(ms = 8): void {
  triggerHaptic(ms <= 6 ? 'tick' : 'click', ms);
}

/** 开关拨动 / 轻量选档（极清脆机械微刻度） */
export function hapticSwitch(): void {
  triggerHaptic('tick', 5);
}

/** 确认记录 / 保存成功（双脉冲落章感） */
export function hapticConfirm(): void {
  triggerHaptic('confirm', [10, 35, 10]);
}

/** 否定 / 撤回 / 删除提醒 */
export function hapticNegate(): void {
  triggerHaptic('reject', 6);
}

/** 滑杆步进 / 图表跨点（带 28ms 节流，快速拖动输出均匀清脆刻度而非糊震） */
export function hapticStep(): void {
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (now - lastStepAt < MIN_STEP_GAP_MS) return;
  lastStepAt = now;
  triggerHaptic('tick', 4);
}

/** 分区翻页 / 拖拽过阈吸附提示 */
export function hapticPage(): void {
  triggerHaptic('tick', 5);
}

/** 重要落位 / 拖拽越过提交阈值时的干脆点按 */
export function hapticThreshold(): void {
  triggerHaptic('click', 7);
}
