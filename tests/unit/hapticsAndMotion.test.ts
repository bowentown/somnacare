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
  getPentatonicScaleHz,
  isMonumentSoundEnabled,
  playFoldTransition,
  playPathConnectChord,
  playPathShift,
  playSwitchTone,
  playWheelDetent,
} from '../../src/shared/utils/monumentAudio';
import { getAmbientSkyPhase, getAmbientSkySpec } from '../../src/shared/utils/ambientLight';
import {
  registerMainStage,
  registerNavPill,
  setMainStageParallax,
  setNavPillProgress,
} from '../../src/shared/utils/subpageParallax';
import { applyRotaryAngleDelta } from '../../src/shared/ui/MonumentRotaryWheel';
import { computeBridgePose } from '../../src/shared/ui/MonumentPathBridge';

const storage = installMemoryStorage();

describe('v1.46.0 纪念碑谷线性马达、动态音效、天光环境光与交互数学引擎', () => {
  const prevWin = (globalThis as any).window;
  const prevNav = (globalThis as any).navigator;

  beforeEach(() => {
    storage.clear();
    updateProfile({ hapticsEnabled: true, hapticStrength: 'medium', monumentSoundEnabled: true });
  });

  afterEach(() => {
    (globalThis as any).window = prevWin;
    Object.defineProperty(globalThis, 'navigator', { value: prevNav, configurable: true, writable: true });
    registerMainStage(null);
    registerNavPill(null);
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

    // 切换强劲档
    calls.length = 0;
    updateProfile({ hapticStrength: 'strong', hapticsEnabled: true });
    expect(getHapticStrength()).toBe('strong');
    hapticPathLock();
    expect(calls).toEqual([{ style: 'lock', strength: 'strong' }]);

    // 试震覆写档位可在 off 态仍按指定档位试震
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
    hapticStep(); // < 28ms 被节流
    t += 20;
    hapticStep(); // 累计 30ms 放行
    expect(calls).toEqual(['tick', 'tick']);
  });

  it('纪念碑谷动态音效合成器严格遵守开关、使用五声音阶且不调用 BiquadFilterNode', () => {
    const scale = getPentatonicScaleHz();
    expect(scale.length).toBe(10);
    expect(scale[0]).toBeCloseTo(293.66, 2); // D4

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
    playWheelDetent(2, true);
    playPathShift(1, true);
    playPathConnectChord(true);
    playFoldTransition('in');
    playSwitchTone(true);
    expect(fakeCtx.createOscillator).toHaveBeenCalled();
    expect(freqs).toContain(369.99); // F#4
    expect(freqs).toContain(739.99); // F#5（和弦九度/三度泛音）

    // 关闭动态音效开关后普通调用应完全静默
    fakeCtx.createOscillator.mockClear();
    updateProfile({ monumentSoundEnabled: false });
    expect(isMonumentSoundEnabled()).toBe(false);
    playWheelDetent(3);
    playPathConnectChord();
    playFoldTransition('out');
    playSwitchTone(false);
    expect(fakeCtx.createOscillator).not.toHaveBeenCalled();
  });

  it('建筑天光环境光按早/午/暮/夜四时段准确映射', () => {
    expect(getAmbientSkyPhase(6)).toBe('morning');
    expect(getAmbientSkyPhase(13)).toBe('day');
    expect(getAmbientSkyPhase(19)).toBe('dusk');
    expect(getAmbientSkyPhase(23)).toBe('night');
    expect(getAmbientSkyPhase(2)).toBe('night');

    expect(getAmbientSkySpec(7).label).toBe('晨曦金橘');
    expect(getAmbientSkySpec(14).topGlow).toContain('radial-gradient');
    expect(getAmbientSkySpec(22).auroraGradient).toContain('linear-gradient');
  });

  it('主舞台 3D 景深退缩与底栏胶囊跟手总线精确计算 transform 与静息复位', () => {
    const stageStyle: Record<string, string> = {};
    const pillStyle: Record<string, string> = {};
    (globalThis as any).window = {
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
      matchMedia: () => ({ matches: false }),
    };

    registerMainStage({ style: stageStyle } as unknown as HTMLElement);
    setMainStageParallax(0, false);
    expect(stageStyle.transform).toBe(
      'perspective(1200px) translate3d(-10.000%, 0, 0) scale(0.9200) rotateY(4.00deg)',
    );
    expect(stageStyle.borderRadius).toBe('18px');
    expect(stageStyle.transition).toBe('none');

    setMainStageParallax(0.5, false);
    expect(stageStyle.transform).toBe(
      'perspective(1200px) translate3d(-5.000%, 0, 0) scale(0.9600) rotateY(2.00deg)',
    );

    setMainStageParallax(1, false);
    expect(stageStyle.transform).toBe('');
    expect(stageStyle.borderRadius).toBe('');
    expect(stageStyle.willChange).toBe('');

    registerNavPill({ style: pillStyle } as unknown as HTMLElement);
    setNavPillProgress(1.35, false);
    expect(pillStyle.transform).toBe('translate3d(135.000%, 0, 0)');
    expect(pillStyle.transition).toBe('none');

    setNavPillProgress(2, true, 240);
    expect(pillStyle.transform).toBe('translate3d(200.000%, 0, 0)');
    expect(pillStyle.transition).toContain('240ms');
  });

  it('纪念碑谷旋转机关纯算法支持线性限幅与 24h 环绕跨午夜', () => {
    // 线性限幅（护眼暖度 10..90 step 5）
    const r1 = applyRotaryAngleDelta({
      value: 50,
      min: 10,
      max: 90,
      step: 5,
      deltaDeg: 38,
      residualDeg: 0,
      degPerStep: 15,
    });
    expect(r1.nextValue).toBe(60);
    expect(r1.stepsMoved).toBe(2);
    expect(r1.nextResidualDeg).toBe(8);

    // 越界夹紧
    const rClamp = applyRotaryAngleDelta({
      value: 85,
      min: 10,
      max: 90,
      step: 5,
      deltaDeg: 60,
      residualDeg: 0,
      degPerStep: 15,
    });
    expect(rClamp.nextValue).toBe(90);
    expect(rClamp.stepsMoved).toBe(1);

    // 24h 环绕模式（23:45 + 30min → 00:15）
    const rWrap = applyRotaryAngleDelta({
      value: 23 * 60 + 45,
      min: 0,
      max: 1425,
      step: 15,
      wrap: true,
      deltaDeg: 13,
      residualDeg: 0,
      degPerStep: 6,
    });
    expect(rWrap.nextValue).toBe(15);
    expect(rWrap.stepsMoved).toBe(2);
  });

  it('等距连桥姿态从错位(-54°)平滑推进到完全咬合连通(0°)', () => {
    const start = computeBridgePose(false, 0);
    expect(start.rotateDeg).toBe(-54);
    expect(start.shiftY).toBe(13);

    const mid = computeBridgePose(false, 0.5);
    expect(mid.rotateDeg).toBe(-27);
    expect(mid.shiftY).toBe(6.5);

    const locked = computeBridgePose(true, 1);
    expect(locked.rotateDeg).toBe(0);
    expect(locked.shiftY).toBe(0);
  });
});
