import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMemoryStorage } from './_helpers';
import { updateProfile } from '../../src/shared/store/profileStore';
import {
  getHapticStrength,
  hapticConfirm,
  hapticNegate,
  hapticPage,
  hapticPathLock,
  hapticStep,
  hapticSwitch,
  hapticThreshold,
  isHapticsEnabled,
  tapTick,
  triggerHaptic,
} from '../../src/shared/utils/haptics';
import {
  __resetMonumentAudioForTest,
  getNightAcousticScale,
  getPentatonicScaleHz,
  isMonumentSoundEnabled,
  playBreathingCue,
  playConfirmChord,
  playFoldTransition,
  playGentleTap,
  playSanctuaryChime,
  playSwitchTone,
  playTabStep,
  playWheelDetent,
} from '../../src/shared/utils/monumentAudio';
import { getAmbientSkyPhase, getAmbientSkySpec } from '../../src/shared/utils/ambientLight';
import {
  registerMainStage,
  registerNavPill,
  setMainStageParallax,
  setNavPillProgress,
} from '../../src/shared/utils/subpageParallax';
import { applyRotaryAngleDelta, shortestAngleDelta } from '../../src/shared/ui/MonumentRotaryWheel';

const storage = installMemoryStorage();

describe('v1.46.1 纪念碑谷空谷音效、主题和谐环境光、四档触感与天文盘防卡退引擎', () => {
  const prevWin = (globalThis as any).window;
  const prevNav = (globalThis as any).navigator;

  beforeEach(() => {
    storage.clear();
    __resetMonumentAudioForTest();
    updateProfile({ hapticsEnabled: true, hapticStrength: 'medium', monumentSoundEnabled: true });
  });

  afterEach(() => {
    (globalThis as any).window = prevWin;
    Object.defineProperty(globalThis, 'navigator', { value: prevNav, configurable: true, writable: true });
    registerMainStage(null);
    registerNavPill(null);
    __resetMonumentAudioForTest();
    vi.restoreAllMocks();
  });

  it('原生平台按四档强度派发 SleepCore.hapticFeedback({ style, strength })，关闭时彻底静默', () => {
    const calls: { style: string; strength: string }[] = [];
    (globalThis as any).window = {
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          SleepCore: {
            hapticFeedback: (payload: { style: string; strength: string }) => {
              calls.push(payload);
              return Promise.resolve();
            },
          },
        },
      },
    };
    const vibSpy = vi.fn();
    Object.defineProperty(globalThis, 'navigator', {
      value: { vibrate: vibSpy },
      configurable: true,
      writable: true,
    });

    expect(isHapticsEnabled()).toBe(true);
    expect(getHapticStrength()).toBe('medium');

    hapticSwitch();
    tapTick(8);
    hapticConfirm();
    hapticPathLock();
    hapticNegate();
    hapticPage();
    hapticThreshold();
    expect(calls).toEqual([
      { style: 'tick', strength: 'medium' },
      { style: 'click', strength: 'medium' },
      { style: 'confirm', strength: 'medium' },
      { style: 'lock', strength: 'medium' },
      { style: 'reject', strength: 'medium' },
      { style: 'tick', strength: 'medium' },
      { style: 'click', strength: 'medium' },
    ]);
    expect(vibSpy).not.toHaveBeenCalled();

    calls.length = 0;
    updateProfile({ hapticStrength: 'strong', hapticsEnabled: true });
    expect(getHapticStrength()).toBe('strong');
    hapticPathLock();
    expect(calls).toEqual([{ style: 'lock', strength: 'strong' }]);

    calls.length = 0;
    updateProfile({ hapticStrength: 'off', hapticsEnabled: false });
    expect(isHapticsEnabled()).toBe(false);
    hapticSwitch();
    hapticConfirm();
    hapticStep();
    expect(calls).toEqual([]);
    triggerHaptic('lock', [14, 48, 22], 'light');
    expect(calls).toEqual([{ style: 'lock', strength: 'light' }]);
    expect(vibSpy).not.toHaveBeenCalled();
  });

  it('hapticStep 对高频旋转/滑杆按 28ms 节流避免糊震', () => {
    const calls: string[] = [];
    (globalThis as any).window = {
      Capacitor: {
        isNativePlatform: () => true,
        Plugins: {
          SleepCore: {
            hapticFeedback: ({ style }: { style: string }) => {
              calls.push(style);
              return Promise.resolve();
            },
          },
        },
      },
    };
    let t = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => t);
    hapticStep();
    t += 10;
    hapticStep();
    t += 20;
    hapticStep();
    expect(calls).toEqual(['tick', 'tick']);
  });

  it('纪念碑谷空谷立体声动态音效合成器支持微混响、五分区琴键、锚点共鸣、呼吸颂钵且受开关管控', () => {
    const scale = getPentatonicScaleHz();
    expect(scale.length).toBe(10);
    expect(scale[0]).toBeCloseTo(293.66, 2); // D4
    expect(getNightAcousticScale(23)).toBeLessThan(getNightAcousticScale(14));

    const freqs: number[] = [];
    const makeNode = () => ({
      type: 'sine',
      frequency: {
        setValueAtTime: (f: number) => freqs.push(f),
        exponentialRampToValueAtTime: (f: number) => freqs.push(f),
      },
      gain: {
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      delayTime: { setValueAtTime: vi.fn() },
      pan: { setValueAtTime: vi.fn() },
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    });
    const fakeCtx = {
      state: 'running',
      currentTime: 0,
      destination: {},
      createOscillator: vi.fn(() => makeNode()),
      createGain: vi.fn(() => makeNode()),
      createDelay: vi.fn(() => makeNode()),
      createStereoPanner: vi.fn(() => makeNode()),
      resume: vi.fn().mockResolvedValue(undefined),
    };
    function FakeAudioContext() {
      return fakeCtx;
    }
    (globalThis as any).window = { AudioContext: FakeAudioContext };
    Object.defineProperty(globalThis, 'navigator', {
      value: { userActivation: { hasBeenActive: true } },
      configurable: true,
      writable: true,
    });

    expect(isMonumentSoundEnabled()).toBe(true);
    playWheelDetent(2, { direction: 1, anchor: true, bypassSwitch: true });
    playTabStep(3);
    playGentleTap(1);
    playConfirmChord(true);
    playFoldTransition('in');
    playSwitchTone(true);
    playBreathingCue('inhale');
    playBreathingCue('exhale');
    __resetMonumentAudioForTest();
    playSanctuaryChime(4, true, 1);

    expect(fakeCtx.createDelay).toHaveBeenCalled(); // L/R 立体声空谷微混响
    expect(fakeCtx.createStereoPanner).toHaveBeenCalled();
    expect(fakeCtx.createOscillator).toHaveBeenCalled();
    expect(freqs).toContain(369.99); // F#4
    expect(freqs).toContain(493.88); // B4 水宫月台主音
    expect(freqs).toContain(659.25); // E5 金碑双音泛音和弦
    expect(freqs).toContain(739.99); // F#5 和弦九度泛音

    fakeCtx.createOscillator.mockClear();
    updateProfile({ monumentSoundEnabled: false });
    expect(isMonumentSoundEnabled()).toBe(false);
    playWheelDetent(3);
    playTabStep(1);
    playConfirmChord();
    playFoldTransition('out');
    playSwitchTone(false);
    playBreathingCue('hold');
    playSanctuaryChime(2, true, -1);
    expect(fakeCtx.createOscillator).not.toHaveBeenCalled();
  });

  it('主题和谐环境光按主题色系与早/午/暮/夜四时段准确映射', () => {
    expect(getAmbientSkyPhase(6)).toBe('morning');
    expect(getAmbientSkyPhase(13)).toBe('day');
    expect(getAmbientSkyPhase(19)).toBe('dusk');
    expect(getAmbientSkyPhase(23)).toBe('night');

    // 暖琥珀暮色走暖橙琥珀，不再混入冷粉紫
    const warmDusk = getAmbientSkySpec(18, 'warm_amber');
    expect(warmDusk.label).toBe('暮光');
    expect(warmDusk.topGlow).toContain('rgba(251, 146, 60');
    expect(warmDusk.auroraGradient).toContain('#fb923c');

    // 极光午夜保持蓝紫极光
    const midNight = getAmbientSkySpec(22, 'midnight');
    expect(midNight.label).toBe('静夜');
    expect(midNight.topGlow).toContain('rgba(129, 140, 248');
  });

  it('主舞台纯 2D 视差与底栏胶囊跟手总线仅改 translate3d（零 borderRadius/perspective 重绘）', () => {
    const stageStyle: Record<string, string> = {};
    const pillStyle: Record<string, string> = {};
    (globalThis as any).window = {
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
      matchMedia: () => ({ matches: false }),
    };

    registerMainStage({ style: stageStyle } as unknown as HTMLElement);
    setMainStageParallax(0, false);
    expect(stageStyle.transform).toBe('translate3d(-14.000%, 0, 0)');
    expect(stageStyle.borderRadius).toBeUndefined();
    expect(stageStyle.transition).toBe('none');

    setMainStageParallax(1, false);
    expect(stageStyle.transform).toBe('');
    expect(stageStyle.willChange).toBe('');

    registerNavPill({ style: pillStyle } as unknown as HTMLElement);
    setNavPillProgress(1.35, false);
    expect(pillStyle.transform).toBe('translate3d(135.000%, 0, 0)');
    setNavPillProgress(2, true, 240);
    expect(pillStyle.transform).toBe('translate3d(200.000%, 0, 0)');
    expect(pillStyle.transition).toContain('240ms');
  });

  it('昼夜天文盘步进与最短路径展开角支持跨午夜平滑过渡零跳变', () => {
    // 24h 环绕模式（23:45 + 30min → 00:15）
    const rWrap = applyRotaryAngleDelta({
      value: 23 * 60 + 45,
      min: 0,
      max: 1425,
      step: 15,
      wrap: true,
      deltaDeg: 8,
      residualDeg: 0,
      degPerStep: 3.75,
    });
    expect(rWrap.nextValue).toBe(15);
    expect(rWrap.stepsMoved).toBe(2);

    // 跨 00:00 最短角度增量：356.25° → 0° 应正向推进 +3.75° 而非倒转 -356.25°
    expect(shortestAngleDelta(356.25, 0)).toBeCloseTo(3.75, 2);
    expect(shortestAngleDelta(0, 356.25)).toBeCloseTo(-3.75, 2);
  });
});
