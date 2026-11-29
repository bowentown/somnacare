import { profileStore } from '../store/profileStore';

/**
 * 纪念碑谷（Monument Valley）风格过程式动态音效合成器（v1.46.0）：
 * - 零外部音频文件（0 KB APK 增量），纯 Web Audio API 正弦/三角泛音叠加；
 * - 刻意不使用 BiquadFilterNode，确保与助眠白噪音合成器完全隔离且不碰 verify-bundle 护栏；
 * - 五声 D 大调宫调式（D4, E4, F#4, A4, B4, D5, E5, F#5, A5, B5），
 *   任何连续拨动旋转机关或触发连通和弦都永远和谐空灵，绝不刺耳；
 * - 严格遵守用户手势激活守卫与 UserProfile.monumentSoundEnabled（默认开启）开关。
 */

const PENTATONIC_HZ = [
  293.66, // D4
  329.63, // E4
  369.99, // F#4
  440.0,  // A4
  493.88, // B4
  587.33, // D5
  659.25, // E5
  739.99, // F#5
  880.0,  // A5
  987.77, // B5
] as const;

let sharedCtx: AudioContext | null = null;
let lastDetentAt = 0;

export function isMonumentSoundEnabled(): boolean {
  try {
    return profileStore.getState().profile.monumentSoundEnabled !== false;
  } catch {
    return true;
  }
}

function canPlayAudio(bypassSwitch = false): boolean {
  if (!bypassSwitch && !isMonumentSoundEnabled()) return false;
  if (typeof window === 'undefined') return false;
  try {
    const ua = (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } }).userActivation;
    if (ua && ua.hasBeenActive === false) return false;
  } catch {
    /* ignore */
  }
  return true;
}

function ensureAudioContext(): AudioContext | null {
  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!sharedCtx || sharedCtx.state === 'closed') {
      sharedCtx = new Ctor();
    }
    if (sharedCtx.state === 'suspended') {
      void sharedCtx.resume().catch(() => {
        /* ignore */
      });
    }
    return sharedCtx;
  } catch {
    return null;
  }
}

/** 播放一颗水晶木琴/石磬泛音（基频正弦 + 柔和二倍泛音 + 指数平滑包络） */
function strikeHarmonic(
  ctx: AudioContext,
  freqHz: number,
  startAt: number,
  durationSec: number,
  peakGain: number,
  wave: OscillatorType = 'sine',
): void {
  const osc1 = ctx.createOscillator();
  const osc2 = ctx.createOscillator();
  const gain1 = ctx.createGain();
  const gain2 = ctx.createGain();

  osc1.type = wave;
  osc1.frequency.setValueAtTime(freqHz, startAt);

  // 柔和八度泛音营造空灵石殿回响感
  osc2.type = 'triangle';
  osc2.frequency.setValueAtTime(freqHz * 2, startAt);

  gain1.gain.setValueAtTime(0.0001, startAt);
  gain1.gain.linearRampToValueAtTime(peakGain, startAt + 0.008);
  gain1.gain.exponentialRampToValueAtTime(0.0001, startAt + durationSec);

  gain2.gain.setValueAtTime(0.0001, startAt);
  gain2.gain.linearRampToValueAtTime(peakGain * 0.22, startAt + 0.006);
  gain2.gain.exponentialRampToValueAtTime(0.0001, startAt + durationSec * 0.55);

  osc1.connect(gain1);
  gain1.connect(ctx.destination);
  osc2.connect(gain2);
  gain2.connect(ctx.destination);

  osc1.start(startAt);
  osc2.start(startAt);
  osc1.stop(startAt + durationSec + 0.02);
  osc2.stop(startAt + durationSec * 0.6 + 0.02);
}

/**
 * 1) 旋转机关每格步进音：沿五声音阶递增奏出清透木琴/石磬音符
 */
export function playWheelDetent(stepIndex = 0, bypassSwitch = false): void {
  if (!canPlayAudio(bypassSwitch)) return;
  const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (!bypassSwitch && nowMs - lastDetentAt < 34) return;
  lastDetentAt = nowMs;

  const ctx = ensureAudioContext();
  if (!ctx) return;
  const idx = ((Math.round(stepIndex) % PENTATONIC_HZ.length) + PENTATONIC_HZ.length) % PENTATONIC_HZ.length;
  strikeHarmonic(ctx, PENTATONIC_HZ[idx], ctx.currentTime, 0.22, 0.075, 'sine');
}

/**
 * 2) 路径石块移位共鸣：单个建筑块旋转 90° 时的低沉温润共鸣滑音
 */
export function playPathShift(stepIndex = 0, bypassSwitch = false): void {
  if (!canPlayAudio(bypassSwitch)) return;
  const ctx = ensureAudioContext();
  if (!ctx) return;
  const t = ctx.currentTime;
  const baseIdx = Math.max(0, Math.min(4, stepIndex));
  const f0 = PENTATONIC_HZ[baseIdx] * 0.65;
  const f1 = PENTATONIC_HZ[baseIdx + 1];

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(f0, t);
  osc.frequency.exponentialRampToValueAtTime(f1, t + 0.14);

  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.linearRampToValueAtTime(0.065, t + 0.014);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.36);

  // 落位瞬间叠一颗轻清高音石磬
  strikeHarmonic(ctx, PENTATONIC_HZ[baseIdx + 3], t + 0.09, 0.28, 0.05, 'sine');
}

/**
 * 3) 视觉错位 → 路径连通落锁和弦：纪念碑谷标志性空灵错拍五度/九度琶音
 */
export function playPathConnectChord(bypassSwitch = false): void {
  if (!canPlayAudio(bypassSwitch)) return;
  const ctx = ensureAudioContext();
  if (!ctx) return;
  const t = ctx.currentTime;
  // D4 → A4 → E5 → F#5 错拍 58ms 绽放，空灵绵长 1.1s
  const chord = [293.66, 440.0, 659.25, 739.99];
  chord.forEach((hz, i) => {
    strikeHarmonic(ctx, hz, t + i * 0.058, 1.05 - i * 0.08, 0.062 - i * 0.006, 'sine');
  });
}

/**
 * 4) 建筑折页页面转场气韵音（极克制如轻风拂过石门）
 */
export function playFoldTransition(dir: 'in' | 'out'): void {
  if (!canPlayAudio(false)) return;
  const ctx = ensureAudioContext();
  if (!ctx) return;
  const t = ctx.currentTime;
  if (dir === 'in') {
    strikeHarmonic(ctx, 440.0, t, 0.16, 0.036, 'sine');
    strikeHarmonic(ctx, 587.33, t + 0.045, 0.24, 0.042, 'sine');
  } else {
    strikeHarmonic(ctx, 587.33, t, 0.14, 0.032, 'sine');
    strikeHarmonic(ctx, 440.0, t + 0.04, 0.2, 0.034, 'sine');
  }
}

/**
 * 5) 开关拨动轻音（开：微扬五度；关：轻落）
 */
export function playSwitchTone(on: boolean): void {
  if (!canPlayAudio(false)) return;
  const ctx = ensureAudioContext();
  if (!ctx) return;
  const t = ctx.currentTime;
  if (on) {
    strikeHarmonic(ctx, 440.0, t, 0.12, 0.04, 'sine');
    strikeHarmonic(ctx, 587.33, t + 0.032, 0.18, 0.048, 'sine');
  } else {
    strikeHarmonic(ctx, 493.88, t, 0.13, 0.038, 'sine');
    strikeHarmonic(ctx, 369.99, t + 0.032, 0.16, 0.036, 'sine');
  }
}

/** 仅供单元测试查询当前五声音阶表 */
export function getPentatonicScaleHz(): readonly number[] {
  return PENTATONIC_HZ;
}
