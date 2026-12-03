import { profileStore } from '../store/profileStore';

/**
 * 纪念碑谷（Monument Valley）风格过程式动态音效引擎 v2（v1.46.1 特色化升级）：
 * - 零外部音频资源（0 KB APK 增量），纯 Web Audio API 实时物理声学合成；
 * - 刻意不使用 BiquadFilterNode，确保与助眠白噪音合成器严格隔离且满足主包门禁；
 * - 内置「空谷石殿立体声微混响总线」（双通道 148ms/232ms 错拍乒乓回响 + StereoPanner），
 *   让每一声木琴/石磬都在温和石殿空间里余韵飘散，绝非干涩电子滴声；
 * - 三泛音有机音色（纯正弦基频 + 三角波二倍空灵泛音 + 24ms 木槌轻叩瞬态）+ 夜间轻柔模式（22:00–05:59 自动降噪柔化）；
 * - D 大调五声宫调式（D4–B5），配合方向感知、整点锚点五度共鸣、五分区琴键音与呼吸引导颂钵长音。
 */

const PENTATONIC_HZ = [
  293.66, // D4 宫
  329.63, // E4 商
  369.99, // F#4 角
  440.0,  // A4 徵
  493.88, // B4 羽
  587.33, // D5 高宫
  659.25, // E5 高商
  739.99, // F#5 高角
  880.0,  // A5 高徵
  987.77, // B5 高羽
] as const;

interface AcousticBus {
  ctx: AudioContext;
  input: AudioNode;
}

let sharedBus: AcousticBus | null = null;
let lastDetentAt = 0;
let idleSuspendTimer: ReturnType<typeof setTimeout> | null = null;

/** 音符余韵散尽 4 秒后自动挂起 AudioContext，避免 Android 音频混音器长期常驻耗电 */
function scheduleIdleSuspend(delayMs = 4200): void {
  if (idleSuspendTimer !== null) {
    clearTimeout(idleSuspendTimer);
    idleSuspendTimer = null;
  }
  if (typeof window === 'undefined') return;
  idleSuspendTimer = setTimeout(() => {
    idleSuspendTimer = null;
    const ctx = sharedBus?.ctx;
    if (ctx && ctx.state === 'running' && typeof ctx.suspend === 'function') {
      void ctx.suspend().catch(() => { /* ignore */ });
    }
  }, delayMs);
}

export function isMonumentSoundEnabled(): boolean {
  try {
    return profileStore.getState().profile.monumentSoundEnabled !== false;
  } catch {
    return true;
  }
}

/** 22:00–05:59 深夜自动进入柔声护眠模式，力度与高频亮度略收，静室卧床绝不惊耳 */
export function getNightAcousticScale(hour = new Date().getHours()): number {
  return hour >= 22 || hour < 6 ? 0.78 : 1.0;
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

/**
 * 构建空谷石殿立体声微混响总线：
 * input → dry(0.84) → destination
 *       → delayL(148ms) → panL(-0.42) → wetL(0.24) → destination
 *       → delayR(232ms) → panR(+0.42) → wetR(0.18) → destination
 *       (L ↔ R 轻量 0.24 交叉反馈，自然余韵约 0.8s 消散)
 */
function ensureAcousticBus(): AcousticBus | null {
  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;

    if (!sharedBus || sharedBus.ctx.state === 'closed') {
      const ctx = new Ctor();
      const input = ctx.createGain();
      input.gain.setValueAtTime(1, ctx.currentTime);

      const dry = ctx.createGain();
      dry.gain.setValueAtTime(0.84, ctx.currentTime);
      input.connect(dry);
      dry.connect(ctx.destination);

      // 立体声乒乓延迟空谷微混响（兼容精简测试环境：无 createDelay 时无缝直通 dry）
      if (typeof ctx.createDelay === 'function') {
        try {
          const delayL = ctx.createDelay(0.5);
          const delayR = ctx.createDelay(0.5);
          delayL.delayTime.setValueAtTime(0.148, ctx.currentTime);
          delayR.delayTime.setValueAtTime(0.232, ctx.currentTime);

          const fbLR = ctx.createGain();
          const fbRL = ctx.createGain();
          fbLR.gain.setValueAtTime(0.24, ctx.currentTime);
          fbRL.gain.setValueAtTime(0.22, ctx.currentTime);

          const wetL = ctx.createGain();
          const wetR = ctx.createGain();
          wetL.gain.setValueAtTime(0.23, ctx.currentTime);
          wetR.gain.setValueAtTime(0.18, ctx.currentTime);

          input.connect(delayL);
          input.connect(delayR);

          delayL.connect(fbLR);
          fbLR.connect(delayR);
          delayR.connect(fbRL);
          fbRL.connect(delayL);

          if (typeof ctx.createStereoPanner === 'function') {
            const panL = ctx.createStereoPanner();
            const panR = ctx.createStereoPanner();
            panL.pan.setValueAtTime(-0.42, ctx.currentTime);
            panR.pan.setValueAtTime(0.42, ctx.currentTime);
            delayL.connect(panL);
            panL.connect(wetL);
            delayR.connect(panR);
            panR.connect(wetR);
          } else {
            delayL.connect(wetL);
            delayR.connect(wetR);
          }

          wetL.connect(ctx.destination);
          wetR.connect(ctx.destination);
        } catch {
          /* 部分旧 WebView 延迟节点不支持时回退纯干声 */
        }
      }

      sharedBus = { ctx, input };
    }

    if (sharedBus.ctx.state === 'suspended') {
      void sharedBus.ctx.resume().catch(() => {
        /* ignore */
      });
    }
    return sharedBus;
  } catch {
    return null;
  }
}

interface StrikeOptions {
  wave?: OscillatorType;
  /** 声像定位 -1（左）.. +1（右），营造横向划过石琴的空间流动感 */
  pan?: number;
  /** 二倍泛音比例 */
  overtoneMix?: number;
  /** 是否附带极短木槌敲击瞬态（旋转刻度与琴键更有温润颗粒感） */
  mallet?: boolean;
}

/** 敲击一颗空谷水晶马林巴 / 石磬音符 */
function strikeStone(
  bus: AcousticBus,
  freqHz: number,
  startAt: number,
  durationSec: number,
  peakGain: number,
  opts: StrikeOptions = {},
): void {
  const { ctx, input } = bus;
  const nightScale = getNightAcousticScale();
  const gain = peakGain * nightScale;
  const wave = opts.wave ?? 'sine';
  const overtoneMix = opts.overtoneMix ?? 0.2;

  let target: AudioNode = input;
  let pannerNode: StereoPannerNode | null = null;
  if (opts.pan && Math.abs(opts.pan) > 0.02 && typeof ctx.createStereoPanner === 'function') {
    try {
      const p = ctx.createStereoPanner();
      p.pan.setValueAtTime(Math.max(-0.85, Math.min(0.85, opts.pan)), startAt);
      p.connect(input);
      pannerNode = p;
      target = p;
    } catch {
      target = input;
    }
  }

  // 1) 基频共鸣体
  const osc1 = ctx.createOscillator();
  const g1 = ctx.createGain();
  osc1.type = wave;
  osc1.frequency.setValueAtTime(freqHz, startAt);
  g1.gain.setValueAtTime(0.0001, startAt);
  g1.gain.linearRampToValueAtTime(gain, startAt + 0.009);
  g1.gain.exponentialRampToValueAtTime(0.0001, startAt + durationSec);
  osc1.connect(g1);
  g1.connect(target);
  osc1.start(startAt);
  osc1.stop(startAt + durationSec + 0.03);
  osc1.onended = () => {
    try {
      osc1.disconnect();
      g1.disconnect();
      pannerNode?.disconnect();
    } catch { /* ignore */ }
  };

  // 2) 柔和八度空灵泛音
  if (overtoneMix > 0) {
    const osc2 = ctx.createOscillator();
    const g2 = ctx.createGain();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(freqHz * 2, startAt);
    g2.gain.setValueAtTime(0.0001, startAt);
    g2.gain.linearRampToValueAtTime(gain * overtoneMix, startAt + 0.006);
    g2.gain.exponentialRampToValueAtTime(0.0001, startAt + durationSec * 0.52);
    osc2.connect(g2);
    g2.connect(target);
    osc2.start(startAt);
    osc2.stop(startAt + durationSec * 0.56 + 0.02);
    osc2.onended = () => {
      try { osc2.disconnect(); g2.disconnect(); } catch { /* ignore */ }
    };
  }

  // 3) 24ms 温润木槌/石粒轻叩瞬态（赋予机械旋转与按键清透颗粒感）
  if (opts.mallet) {
    const osc3 = ctx.createOscillator();
    const g3 = ctx.createGain();
    osc3.type = 'sine';
    osc3.frequency.setValueAtTime(freqHz * 3.01, startAt);
    g3.gain.setValueAtTime(0.0001, startAt);
    g3.gain.linearRampToValueAtTime(gain * 0.14, startAt + 0.003);
    g3.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.028);
    osc3.connect(g3);
    g3.connect(target);
    osc3.start(startAt);
    osc3.stop(startAt + 0.036);
    osc3.onended = () => {
      try { osc3.disconnect(); g3.disconnect(); } catch { /* ignore */ }
    };
  }
  scheduleIdleSuspend(Math.max(4000, Math.round((durationSec + 1.5) * 1000)));
}

export interface WheelDetentOptions {
  /** 旋转方向：1 顺时针/增大更清亮，-1 逆时针/减小更温润 */
  direction?: 1 | -1;
  /** 是否命中整点 / 关键刻度锚点（叠一颗纯五度低鸣共鸣） */
  anchor?: boolean;
  bypassSwitch?: boolean;
}

/**
 * 1) 旋转机关 / 胶囊滑条步进音：沿五声音阶流动并随音高微移声像；命中关键锚点绽放石槽五度共鸣
 */
export function playWheelDetent(
  stepIndex = 0,
  optionsOrBypass: boolean | WheelDetentOptions = false,
): void {
  const opts: WheelDetentOptions =
    typeof optionsOrBypass === 'boolean' ? { bypassSwitch: optionsOrBypass } : optionsOrBypass;
  if (!canPlayAudio(opts.bypassSwitch)) return;

  const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (!opts.bypassSwitch && nowMs - lastDetentAt < 34) return;
  lastDetentAt = nowMs;

  const bus = ensureAcousticBus();
  if (!bus) return;
  const idx = ((Math.round(stepIndex) % PENTATONIC_HZ.length) + PENTATONIC_HZ.length) % PENTATONIC_HZ.length;
  const freq = PENTATONIC_HZ[idx];
  const pan = -0.26 + (idx / (PENTATONIC_HZ.length - 1)) * 0.52;
  const isDown = opts.direction === -1;
  const t = bus.ctx.currentTime;

  strikeStone(bus, freq, t, isDown ? 0.2 : 0.25, isDown ? 0.06 : 0.072, {
    pan,
    overtoneMix: isDown ? 0.14 : 0.22,
    mallet: true,
  });

  // 命中 00:00 / 06:00 / 12:00 / 18:00 或 50% 等锚点时，叠一颗柔和低五度石槽共鸣
  if (opts.anchor) {
    strikeStone(bus, freq * 0.6667, t + 0.012, 0.42, 0.045, {
      pan: pan * 0.5,
      overtoneMix: 0.12,
    });
  }
}

/**
 * 2) 五分区横滑/切页琴键音：5 个主分区映射宫商角徵羽 + 由左至右立体声像
 */
export function playTabStep(tabIndex: number): void {
  if (!canPlayAudio(false)) return;
  const bus = ensureAcousticBus();
  if (!bus) return;
  const clamped = Math.max(0, Math.min(4, Math.round(tabIndex)));
  const pan = (clamped - 2) * 0.18;
  const t = bus.ctx.currentTime;
  strikeStone(bus, PENTATONIC_HZ[clamped], t, 0.28, 0.062, {
    pan,
    overtoneMix: 0.18,
    mallet: true,
  });
}

/**
 * 3) 建筑折页页面转场气韵音（推入：上行空灵纯五度；退回：温润四度收束）
 */
export function playFoldTransition(dir: 'in' | 'out'): void {
  if (!canPlayAudio(false)) return;
  const bus = ensureAcousticBus();
  if (!bus) return;
  const t = bus.ctx.currentTime;
  if (dir === 'in') {
    strikeStone(bus, 293.66, t, 0.24, 0.036, { pan: -0.18, overtoneMix: 0.16 });
    strikeStone(bus, 440.0, t + 0.048, 0.34, 0.044, { pan: 0.18, overtoneMix: 0.2 });
  } else {
    strikeStone(bus, 440.0, t, 0.18, 0.032, { pan: 0.16, overtoneMix: 0.14 });
    strikeStone(bus, 329.63, t + 0.042, 0.26, 0.036, { pan: -0.16, overtoneMix: 0.14 });
  }
}

/**
 * 4) 开关拨动轻音（开启：清透上扬纯五度；关闭：柔缓回落）
 */
export function playSwitchTone(on: boolean): void {
  if (!canPlayAudio(false)) return;
  const bus = ensureAcousticBus();
  if (!bus) return;
  const t = bus.ctx.currentTime;
  if (on) {
    strikeStone(bus, 440.0, t, 0.16, 0.042, { pan: -0.1, mallet: true });
    strikeStone(bus, 659.25, t + 0.034, 0.26, 0.048, { pan: 0.14, overtoneMix: 0.22 });
  } else {
    strikeStone(bus, 493.88, t, 0.16, 0.038, { pan: 0.1 });
    strikeStone(bus, 369.99, t + 0.034, 0.22, 0.036, { pan: -0.1, overtoneMix: 0.12 });
  }
}

/**
 * 5) 极轻石粒点触音（主题切换、护眼场景预设、睡前微习惯逐项打卡）
 */
export function playGentleTap(pitchIndex = 0): void {
  if (!canPlayAudio(false)) return;
  const bus = ensureAcousticBus();
  if (!bus) return;
  const idx = ((Math.round(pitchIndex) % 7) + 7) % 7;
  const t = bus.ctx.currentTime;
  strikeStone(bus, PENTATONIC_HZ[idx + 1], t, 0.22, 0.05, {
    pan: (idx - 3) * 0.08,
    overtoneMix: 0.18,
    mallet: true,
  });
}

/**
 * 6) 正向达成和弦（保存睡眠记录 / 完成全部睡前仪式 / 启用交互音效）：
 *    纪念碑谷标志性四音错拍九度琶音（D4 → A4 → E5 → F#5），在立体声空谷回响中缓缓绽放
 */
export function playConfirmChord(bypassSwitch = false): void {
  if (!canPlayAudio(bypassSwitch)) return;
  const bus = ensureAcousticBus();
  if (!bus) return;
  const t = bus.ctx.currentTime;
  const chord = [
    { hz: 293.66, pan: -0.32, gain: 0.058, dur: 1.25 },
    { hz: 440.0, pan: -0.1, gain: 0.056, dur: 1.18 },
    { hz: 659.25, pan: 0.14, gain: 0.052, dur: 1.12 },
    { hz: 739.99, pan: 0.34, gain: 0.048, dur: 1.05 },
  ];
  chord.forEach((n, i) => {
    strikeStone(bus, n.hz, t + i * 0.064, n.dur, n.gain, {
      pan: n.pan,
      overtoneMix: 0.24,
      mallet: i === 0,
    });
  });
}

/** 兼容别名 */
export const playPathConnectChord = playConfirmChord;

/**
 * 7) 趋势页「月晷水宫」机关月台 / 月蚀日晷交互石磬音：
 *    - 1~7 晚沿 D 大调五声音阶由左至右立体声像排布，滑动微轨如拨动空谷石琴；
 *    - 命中 90+ 金色浮空晶碑夜或点击天穹月晷时，叠一颗空灵五度/三度清磬和弦余韵。
 */
export function playSanctuaryChime(
  stepIndex = 0,
  goldenSpire = false,
  direction: 1 | -1 = 1,
): void {
  if (!canPlayAudio(false)) return;

  const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (nowMs - lastDetentAt < 36) return;
  lastDetentAt = nowMs;

  const bus = ensureAcousticBus();
  if (!bus) return;
  const idx = ((Math.round(stepIndex) % 7) + 7) % 7;
  const freq = PENTATONIC_HZ[idx];
  const pan = -0.34 + (idx / 6) * 0.68;
  const t = bus.ctx.currentTime;
  const isDown = direction === -1;

  strikeStone(bus, freq, t, 0.62, isDown ? 0.068 : 0.078, {
    pan,
    overtoneMix: goldenSpire ? 0.24 : 0.18,
    mallet: true,
  });

  if (goldenSpire) {
    const chordHz = PENTATONIC_HZ[Math.min(PENTATONIC_HZ.length - 1, idx + 2)];
    strikeStone(bus, chordHz, t + 0.048, 0.78, 0.056, {
      pan: Math.max(-0.5, Math.min(0.5, pan + 0.14)),
      overtoneMix: 0.26,
    });
  }
}

/**
 * 8) 睡前呼吸引导颂钵长音（吸气柔和微升 / 屏息空灵悬停 / 呼气缓沉释放 / 空息静谧基音）
 */
export function playBreathingCue(phase: 'inhale' | 'hold' | 'exhale' | 'rest'): void {
  if (!canPlayAudio(false)) return;
  const bus = ensureAcousticBus();
  if (!bus) return;
  const t = bus.ctx.currentTime;
  if (phase === 'inhale') {
    strikeStone(bus, 293.66, t, 1.35, 0.044, { pan: -0.15, overtoneMix: 0.14 });
    strikeStone(bus, 440.0, t + 0.12, 1.45, 0.036, { pan: 0.15, overtoneMix: 0.16 });
  } else if (phase === 'hold') {
    strikeStone(bus, 587.33, t, 1.15, 0.034, { pan: 0, overtoneMix: 0.18 });
  } else if (phase === 'exhale') {
    strikeStone(bus, 440.0, t, 1.25, 0.04, { pan: 0.15, overtoneMix: 0.12 });
    strikeStone(bus, 293.66, t + 0.14, 1.6, 0.046, { pan: -0.15, overtoneMix: 0.1 });
  } else {
    strikeStone(bus, 293.66, t, 1.1, 0.032, { pan: 0, overtoneMix: 0.08 });
  }
}

/** 仅供单元测试查询当前五声音阶表与复位总线 */
export function getPentatonicScaleHz(): readonly number[] {
  return PENTATONIC_HZ;
}

export function __resetMonumentAudioForTest(): void {
  sharedBus = null;
  lastDetentAt = 0;
}
