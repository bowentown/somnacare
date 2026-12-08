import { nativePlugin } from '../native/nativeBridge';
import { profileStore } from '../store/profileStore';

/**
 * 旗舰级原生线性马达触感引擎（v1.46.0 硬件波形直驱 + 四档强度）：
 * - 直接传递 { style, strength } 给 SleepCore.hapticFeedback，原生层使用 Android
 *   Vibrator 硬件直驱（API 30+ VibrationEffect.Composition / PRIMITIVE_CLICK / TICK / THUD），
 *   彻底解决国产 ROM 上 WebView CLOCK_TICK 几乎无感的问题；
 * - 支持四档强度：off / light（轻柔） / medium（清晰，默认） / strong（强劲）；
 * - 兼容旧版 hapticsEnabled 布尔字段。
 */
export type HapticStyle = 'tick' | 'click' | 'confirm' | 'reject' | 'heavy' | 'lock';
export type HapticStrength = 'off' | 'light' | 'medium' | 'strong';

const MIN_STEP_GAP_MS = 28;
let lastStepAt = 0;

export function getHapticStrength(): HapticStrength {
  try {
    const p = profileStore.getState().profile;
    if (p.hapticStrength) return p.hapticStrength;
    if (p.hapticsEnabled === false) return 'off';
    return 'medium';
  } catch {
    return 'medium';
  }
}

export function isHapticsEnabled(): boolean {
  return getHapticStrength() !== 'off';
}

function webVibrate(pattern: number | number[]): void {
  try {
    if (typeof navigator === 'undefined' || !('vibrate' in navigator)) return;
    const ua = (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } }).userActivation;
    if (ua && ua.hasBeenActive === false) return;
    navigator.vibrate(pattern);
  } catch {
    /* 不支持即无感 */
  }
}

function scalePattern(pattern: number | number[], strength: Exclude<HapticStrength, 'off'>): number | number[] {
  const k = strength === 'light' ? 0.7 : strength === 'strong' ? 1.45 : 1;
  if (Array.isArray(pattern)) {
    return pattern.map((v, i) => (i % 2 === 0 ? Math.max(5, Math.round(v * k)) : v));
  }
  return Math.max(5, Math.round(pattern * k));
}

export function triggerHaptic(
  style: HapticStyle,
  fallbackPattern: number | number[] = 12,
  overrideStrength?: Exclude<HapticStrength, 'off'>,
): void {
  const strength = overrideStrength ?? getHapticStrength();
  if (strength === 'off') return;
  try {
    const core = nativePlugin('SleepCore');
    if (core && typeof core.hapticFeedback === 'function') {
      void Promise.resolve(core.hapticFeedback({ style, strength })).catch(() => {
        /* 原生异常静默降级 */
      });
      return;
    }
  } catch {
    /* 降级到 Web Vibration */
  }
  webVibrate(scalePattern(fallbackPattern, strength));
}

/** 通用轻按落章（按钮点击、开启子页、确认动作） */
export function tapTick(ms = 10): void {
  triggerHaptic(ms <= 6 ? 'tick' : 'click', ms);
}

/** 开关拨动 / 轻量选档（清脆机械微刻度） */
export function hapticSwitch(): void {
  triggerHaptic('tick', 10);
}

/** 确认记录 / 保存成功（双脉冲落章感） */
export function hapticConfirm(): void {
  triggerHaptic('confirm', [12, 42, 18]);
}

/** 纪念碑谷「路径连通落锁」双脉冲震感 */
export function hapticPathLock(): void {
  triggerHaptic('lock', [14, 48, 22]);
}

/** 否定 / 撤回 / 删除提醒 */
export function hapticNegate(): void {
  triggerHaptic('reject', [10, 36, 10]);
}

/** 旋转机关每格 / 滑杆步进（带 28ms 节流，快速旋转输出均匀清脆机械咔哒） */
export function hapticStep(): void {
  if (!isHapticsEnabled()) return;
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (now >= lastStepAt && now - lastStepAt < MIN_STEP_GAP_MS) return;
  lastStepAt = now;
  triggerHaptic('tick', 9);
}

/** 分区翻页 / 吸附到位 */
export function hapticPage(): void {
  triggerHaptic('tick', 10);
}

/** 拖拽越过提交阈值时的干脆点按 */
export function hapticThreshold(): void {
  triggerHaptic('click', 14);
}
