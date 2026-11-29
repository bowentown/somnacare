import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMemoryStorage } from './_helpers';
import { updateProfile } from '../../src/shared/store/profileStore';
import {
  hapticConfirm,
  hapticNegate,
  hapticPage,
  hapticStep,
  hapticSwitch,
  hapticThreshold,
  isHapticsEnabled,
  tapTick,
} from '../../src/shared/utils/haptics';
import {
  registerMainStage,
  registerNavPill,
  setMainStageParallax,
  setNavPillProgress,
} from '../../src/shared/utils/subpageParallax';

const storage = installMemoryStorage();

describe('v1.45.0 线性马达触感与视差/胶囊跟手总线', () => {
  const prevWin = (globalThis as any).window;
  const prevNav = (globalThis as any).navigator;

  beforeEach(() => {
    storage.clear();
    updateProfile({ hapticsEnabled: true });
  });

  afterEach(() => {
    (globalThis as any).window = prevWin;
    Object.defineProperty(globalThis, 'navigator', { value: prevNav, configurable: true, writable: true });
    registerMainStage(null);
    registerNavPill(null);
    vi.restoreAllMocks();
  });

  it('原生平台优先派发 SleepCore.hapticFeedback，且受 hapticsEnabled 开关严格控制', () => {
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
    const vibSpy = vi.fn();
    Object.defineProperty(globalThis, 'navigator', {
      value: { vibrate: vibSpy },
      configurable: true,
      writable: true,
    });

    expect(isHapticsEnabled()).toBe(true);
    hapticSwitch();
    tapTick(8);
    hapticConfirm();
    hapticNegate();
    hapticPage();
    hapticThreshold();
    expect(calls).toEqual(['tick', 'click', 'confirm', 'reject', 'tick', 'click']);
    expect(vibSpy).not.toHaveBeenCalled();

    // 关闭开关后：原生与 Web 振动均静默
    updateProfile({ hapticsEnabled: false });
    expect(isHapticsEnabled()).toBe(false);
    calls.length = 0;
    hapticSwitch();
    hapticConfirm();
    hapticStep();
    expect(calls).toEqual([]);
    expect(vibSpy).not.toHaveBeenCalled();
  });

  it('hapticStep 对高频滑杆拖动按 28ms 节流避免糊震', () => {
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

  it('主舞台视差与底栏胶囊跟手总线精确计算 translate3d 与静息复位', () => {
    const stageStyle: Record<string, string> = {};
    const pillStyle: Record<string, string> = {};
    (globalThis as any).window = {
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
      matchMedia: () => ({ matches: false }),
    };

    registerMainStage({ style: stageStyle } as unknown as HTMLElement);
    setMainStageParallax(0, false);
    expect(stageStyle.transform).toBe('translate3d(-16.000%, 0, 0)');
    expect(stageStyle.transition).toBe('none');

    setMainStageParallax(0.5, false);
    expect(stageStyle.transform).toBe('translate3d(-8.000%, 0, 0)');

    setMainStageParallax(1, false);
    expect(stageStyle.transform).toBe('');
    expect(stageStyle.willChange).toBe('');

    registerNavPill({ style: pillStyle } as unknown as HTMLElement);
    setNavPillProgress(1.35, false);
    expect(pillStyle.transform).toBe('translate3d(135.000%, 0, 0)');
    expect(pillStyle.transition).toBe('none');

    setNavPillProgress(2, true, 240);
    expect(pillStyle.transform).toBe('translate3d(200.000%, 0, 0)');
    expect(pillStyle.transition).toContain('240ms');
  });
});
