import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SleepRecord, UserProfile } from '../../src/shared/types/sleep';
import {
  deleteSleepRecord,
  hydrateSleepStore,
  replaceSleepRecords,
  saveManualSleepRecord,
  sleepStore,
  switchChronotypeAtomic,
  undoDeleteSleepRecord,
} from '../../src/features/sleep/store/sleepStore';
import {
  createDefaultProfile,
  profileStore,
  reloadProfileStore,
  updateProfile,
} from '../../src/shared/store/profileStore';
import { loadTravelState, saveTravelState } from '../../src/features/pet/services/travelService';
import { loadShadowStore, recordEngineRun, shadowStats } from '../../src/features/sleep/utils/modelShadow';
import { buildRecordFromWindow } from '../../src/features/sleep/utils/recordBuilder';
import { buildFullBackup, restoreFullBackup } from '../../src/shared/storage/backup';
import {
  resetPersistGuardForTest,
  setStoragePersistFrozen,
} from '../../src/shared/storage/persistGuard';
import { syncEyeCareFromNative, resetEyeCareDedupCache } from '../../src/features/eyecare/utils/eyeCare';
import { isPetEnabled, syncPetEnabledFromNative } from '../../src/features/pet/utils/petOverlay';
import {
  cancelAllMorningConfirmNotifies,
  cancelRecallNotify,
  scheduleMorningConfirmNotify,
  syncRecallNotify,
  weekKeyOf,
} from '../../src/features/sleep/utils/careNotifications';
import {
  ensureRitualDateCurrent,
  getActiveRitualIds,
  interventionStore,
  resetInterventionStore,
  toggleLessonCompleted,
  toggleRitualItem,
} from '../../src/features/intervention/store/interventionStore';
import { dispatchCoachChat } from '../../src/features/coach/utils/coachChatService';
import { validateCoachReplyFacts } from '../../src/features/coach/utils/coachFactGuard';
import {
  addOrUpdateSource,
  DEFAULT_DESKTOP_LYRIC_CONFIG,
  musicStore,
  removeSource,
  toggleFavoriteTrack,
} from '../../src/features/extensions/music/musicStore';
import { __emitMusicStateForTest } from '../../src/features/extensions/music/nativeMusicBridge';
import {
  __resetMusicControllerCacheForTest,
  changeMusicQuality,
  playTrack,
  togglePlayPause,
  updateDesktopLyricConfig,
} from '../../src/features/extensions/music/musicController';
import { searchTracks } from '../../src/features/extensions/music/sourceAdapters';
import type { MusicSourceConfig, MusicTrack } from '../../src/features/extensions/music/types';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
  };
}

function makeRecord(overrides: Partial<SleepRecord> = {}): SleepRecord {
  return {
    id: overrides.id ?? `rec-${Math.random().toString(36).slice(2, 8)}`,
    date: overrides.date ?? '2026-12-06',
    bedtime: overrides.bedtime ?? '23:30',
    wakeTime: overrides.wakeTime ?? '07:30',
    durationMinutes: overrides.durationMinutes ?? 480,
    deepSleepMinutes: overrides.deepSleepMinutes ?? 108,
    lightSleepMinutes: overrides.lightSleepMinutes ?? 252,
    remSleepMinutes: overrides.remSleepMinutes ?? 100,
    awakeMinutes: overrides.awakeMinutes ?? 20,
    sleepEfficiency: overrides.sleepEfficiency ?? 92,
    sleepScore: overrides.sleepScore ?? 80,
    latencyMinutes: overrides.latencyMinutes ?? 15,
    wakeCount: overrides.wakeCount ?? 1,
    wakingMood: overrides.wakingMood ?? 'refreshed',
    preSleepHabits: overrides.preSleepHabits ?? [],
    recordSource: overrides.recordSource ?? 'manual',
    dateSchema: 'night-v1',
    ...overrides,
  };
}

describe('2026-12-08 系统功能与联动审查修复回归（F02/F03/F08/F09/F11–F26）', () => {
  let memStorage: Storage;
  let memSession: Storage;

  beforeEach(() => {
    memStorage = createMemoryStorage();
    memSession = createMemoryStorage();
    vi.stubGlobal('localStorage', memStorage);
    vi.stubGlobal('sessionStorage', memSession);
    vi.stubGlobal('window', globalThis);
    resetPersistGuardForTest();
    resetEyeCareDedupCache();
    localStorage.setItem('somnacare_user_profile', JSON.stringify(createDefaultProfile()));
    reloadProfileStore();
    sleepStore.setState({
      records: [],
      hydrated: true,
      undoDeleted: null,
      pondCelebrateCount: 0,
      chronotypeDesync: null,
    });
    resetInterventionStore();
    musicStore.setState({
      sources: [],
      activeSourceId: null,
      favorites: [],
      recentTracks: [],
      queue: [],
      currentTrack: null,
      status: 'idle',
      positionMs: 0,
      durationMs: 0,
      quality: '320k',
      loopMode: 'list',
      desktopLyric: { ...DEFAULT_DESKTOP_LYRIC_CONFIG },
      cachedMap: {},
      cachingIds: {},
      errorMessage: null,
    });
    __resetMusicControllerCacheForTest();
    delete (globalThis as any).CapacitorCustomPlatform;
    delete (globalThis as any).Capacitor;
  });

  afterEach(() => {
    resetPersistGuardForTest();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('F03：作息切换后按稳定记录 ID 重链能量账本，不被重排序错配', () => {
    const nap = makeRecord({ id: 'nap-1', date: '2026-12-05', bedtime: '13:30', wakeTime: '14:15', kind: 'nap', sleepScore: 20 });
    const earlyNight = makeRecord({ id: 'night-1', date: '2026-12-05', bedtime: '01:30', wakeTime: '08:30', sleepScore: 80 });
    sleepStore.setState({ records: [nap, earlyNight], hydrated: true });
    localStorage.setItem('somnacare_sleep_records', JSON.stringify([nap, earlyNight]));
    saveTravelState({
      ...loadTravelState(),
      currentEnergy: 100,
      countedScores: { '2026-12-05|nap': 20, '2026-12-05': 80 },
    });

    expect(switchChronotypeAtomic('day')).toBe(true);
    const afterLedger = loadTravelState().countedScores;
    // earlyNight 迁到 2026-12-06（自然日）应带走 80，nap 留 2026-12-05|nap 应带走 20
    expect(afterLedger['2026-12-06']).toBe(80);
    expect(afterLedger['2026-12-05|nap']).toBe(20);
  });

  it('F08：超 2000 条记录不静默截断，配额不足时保留原盘不自动裁剪且不报假成功', () => {
    // 1) 2000+1 条记录统一按上限 50000 保留，补记更早记录完整保存不静默丢弃
    const list2000: SleepRecord[] = Array.from({ length: 2000 }, (_, i) => {
      const d = new Date(2020, 0, 1 + i);
      const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      return makeRecord({ id: `r-${i}`, date, sleepScore: 75 });
    });
    sleepStore.setState({ records: list2000, hydrated: true });
    localStorage.setItem('somnacare_sleep_records', JSON.stringify(list2000));

    const oldest = makeRecord({ id: 'older-2001', date: '2018-01-01', sleepScore: 95 });
    expect(saveManualSleepRecord(oldest)).toBe(true);
    expect(sleepStore.getState().records).toHaveLength(2001);
    expect(sleepStore.getState().records.some((r) => r.id === 'older-2001')).toBe(true);

    // 2) 存储配额不足时（且无可回收缓存）：绝不自动裁剪为 1000 条，原盘完整保留且不报假成功
    const list1000 = list2000.slice(-1000);
    sleepStore.setState({ records: list1000, hydrated: true });
    localStorage.setItem('somnacare_sleep_records', JSON.stringify(list1000));
    const energyBefore = loadTravelState().currentEnergy;
    const origSetItem = memStorage.setItem;
    let firstWrite = true;
    vi.spyOn(memStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === 'somnacare_sleep_records' && firstWrite) {
        firstWrite = false;
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      origSetItem(k, v);
    });
    const oldUnderQuota = makeRecord({ id: 'quota-old', date: '2019-01-01', sleepScore: 88 });
    expect(saveManualSleepRecord(oldUnderQuota)).toBe(false);
    expect(sleepStore.getState().records).toHaveLength(1000);
    expect(sleepStore.getState().records.some((r) => r.id === 'quota-old')).toBe(false);
    expect(loadTravelState().currentEnergy).toBe(energyBefore);
    expect(JSON.parse(localStorage.getItem('somnacare_sleep_records') || '[]')).toHaveLength(1000);
  });

  it('F18：作息切换回滚本身因持续存储故障失败时，显式暴露半提交态、拦截误操作并在恢复可写后无损自愈', () => {
    const rec = makeRecord({ id: 'n1', date: '2026-12-05', bedtime: '01:00', wakeTime: '08:00', sleepScore: 80 });
    sleepStore.setState({ records: [rec], hydrated: true });
    localStorage.setItem('somnacare_sleep_records', JSON.stringify([rec]));

    let allowFirst = true;
    const origSetItem = memStorage.setItem;
    const spy = vi.spyOn(memStorage, 'setItem').mockImplementation((k: string, v: string) => {
      if (k === 'somnacare_sleep_records' && allowFirst) {
        allowFirst = false;
        origSetItem(k, v);
        return;
      }
      throw new Error('PersistentStorageFault');
    });

    expect(switchChronotypeAtomic('day')).toBe(false);
    expect(sleepStore.getState().chronotypeDesync).not.toBeNull();
    expect(sleepStore.getState().chronotypeDesync?.recordsChronotype).toBe('day');
    expect(profileStore.getState().profile.chronotype ?? 'night').toBe('night');
    // 半提交状态下阻止继续按不一致口径写入记录
    expect(saveManualSleepRecord(makeRecord({ id: 'blocked', date: '2026-12-08' }))).toBe(false);

    // 存储恢复可写后再次切换至 day：不二次错移日期，直接完成档案对齐并解除 desync
    spy.mockRestore();
    expect(switchChronotypeAtomic('day')).toBe(true);
    expect(sleepStore.getState().chronotypeDesync).toBeNull();
    expect(profileStore.getState().profile.chronotype).toBe('day');
    expect(sleepStore.getState().records[0].date).toBe('2026-12-06');
  });

  it('F20：普通编辑改日期与主睡改小睡均按净差额协调能量并清理旧诊断，不双计不留孤儿账', () => {
    recordEngineRun({ date: '2026-12-06', model: { bed: '23:30', wake: '07:30' } });
    const r1 = makeRecord({ id: 'edit-1', date: '2026-12-06', sleepScore: 80 });
    expect(saveManualSleepRecord(r1)).toBe(true);
    expect(loadTravelState().currentEnergy).toBe(80);
    expect(loadTravelState().countedScores['2026-12-06']).toBe(80);

    // 改到无冲突新日期 2026-12-07
    expect(saveManualSleepRecord({ ...r1, date: '2026-12-07' })).toBe(true);
    expect(loadTravelState().currentEnergy).toBe(80);
    expect(loadTravelState().countedScores['2026-12-06']).toBeUndefined();
    expect(loadTravelState().countedScores['2026-12-07']).toBe(80);
    expect(loadShadowStore().entries.some((e) => e.date === '2026-12-06')).toBe(false);

    // 同一 ID 主睡改为小睡（60 分）
    expect(saveManualSleepRecord({ ...r1, date: '2026-12-07', kind: 'nap', sleepScore: 60 })).toBe(true);
    expect(loadTravelState().currentEnergy).toBe(60);
    expect(loadTravelState().countedScores['2026-12-07']).toBeUndefined();
    expect(loadTravelState().countedScores['2026-12-07|nap']).toBe(60);

    // 删除该记录后能量归零，无旧账残留
    expect(deleteSleepRecord('edit-1')).toBe(true);
    expect(loadTravelState().currentEnergy).toBe(0);
    expect(Object.keys(loadTravelState().countedScores)).toHaveLength(0);
  });

  it('F21：同日多次小睡删除高分小睡后立即按剩余最高分重算，撤销可准确恢复', () => {
    const b1 = buildRecordFromWindow({
      sleepStartMs: new Date(2026, 11, 7, 12, 30).getTime(),
      wakeMs: new Date(2026, 11, 7, 13, 0).getTime(),
      id: 'nap-a',
      chronotype: 'night',
    }).record;
    const b2 = buildRecordFromWindow({
      sleepStartMs: new Date(2026, 11, 7, 16, 0).getTime(),
      wakeMs: new Date(2026, 11, 7, 17, 10).getTime(),
      id: 'nap-b',
      chronotype: 'night',
    }).record;
    const napLow = { ...b1, sleepScore: 56 };
    const napHigh = { ...b2, sleepScore: 70 };

    expect(saveManualSleepRecord(napLow)).toBe(true);
    expect(saveManualSleepRecord(napHigh)).toBe(true);
    expect(loadTravelState().currentEnergy).toBe(70);
    expect(loadTravelState().countedScores['2026-12-07|nap']).toBe(70);

    // 删除 70 分小睡后能量与账本应立刻回落到剩余 56 分
    expect(deleteSleepRecord('nap-b')).toBe(true);
    expect(loadTravelState().currentEnergy).toBe(56);
    expect(loadTravelState().countedScores['2026-12-07|nap']).toBe(56);

    // 撤销删除恢复回 70
    expect(undoDeleteSleepRecord()).toBe(true);
    expect(loadTravelState().currentEnergy).toBe(70);
    expect(loadTravelState().countedScores['2026-12-07|nap']).toBe(70);
  });

  it('F22：整包替换记录保留已解锁图鉴，同时清空旧贡献账与未发车旧能量', () => {
    const oldRec = makeRecord({ id: 'old-1', date: '2026-12-01', sleepScore: 80 });
    expect(saveManualSleepRecord(oldRec)).toBe(true);
    saveTravelState({
      ...loadTravelState(),
      totalTrips: 2,
      unlockedCardIds: ['card-aurora', 'card-kyoto'],
    });

    const newRec = makeRecord({ id: 'new-1', date: '2026-12-07', sleepScore: 90 });
    expect(replaceSleepRecords([newRec])).toBe(true);
    const travel = loadTravelState();
    expect(travel.unlockedCardIds).toEqual(['card-aurora', 'card-kyoto']);
    expect(travel.totalTrips).toBe(2);
    expect(travel.currentEnergy).toBe(0);
    expect(travel.countedScores).toEqual({});
  });

  it('F23：补录同日小睡绝不覆写主睡诊断真值 outcome', () => {
    recordEngineRun({ date: '2026-12-07', model: { bed: '23:30', wake: '07:30' } });
    const mainSleep = makeRecord({ id: 'main-7', date: '2026-12-07', bedtime: '23:30', wakeTime: '07:30' });
    expect(saveManualSleepRecord(mainSleep)).toBe(true);
    expect(shadowStats(loadShadowStore()).independent.hitRate).toBe(100);

    const nap = makeRecord({
      id: 'nap-7',
      date: '2026-12-07',
      bedtime: '13:00',
      wakeTime: '13:30',
      durationMinutes: 30,
      kind: 'nap',
    });
    expect(saveManualSleepRecord(nap)).toBe(true);
    const entry = loadShadowStore().entries.find((e) => e.date === '2026-12-07');
    expect(entry?.outcome?.bed).toBe('23:30');
    expect(entry?.outcome?.wake).toBe('07:30');
    expect(shadowStats(loadShadowStore()).independent.hitRate).toBe(100);
  });

  it('F24 & F25：备份恢复写入屏障阻断旧内存覆写，且恢复后的关闭开关不被旧原生开启态反盖', async () => {
    // 1) 构造全量备份（护眼关闭、桌宠关闭、档案 B）
    const profileB: UserProfile = {
      ...createDefaultProfile(),
      name: '备份档案 B',
      alarms: [],
      eyeCare: { ...createDefaultProfile().eyeCare!, enabled: false },
    };
    localStorage.setItem('somnacare_user_profile', JSON.stringify(profileB));
    localStorage.setItem('somnacare_pet_enabled', '0');
    localStorage.setItem('somnacare_sleep_records', JSON.stringify([makeRecord({ id: 'b-1', date: '2026-12-06' })]));
    const backup = buildFullBackup();

    // 切回恢复前旧档案 A 与开启态
    const profileA: UserProfile = {
      ...createDefaultProfile(),
      name: '旧档案 A',
      eyeCare: { ...createDefaultProfile().eyeCare!, enabled: true },
    };
    localStorage.setItem('somnacare_user_profile', JSON.stringify(profileA));
    localStorage.setItem('somnacare_pet_enabled', '1');
    reloadProfileStore();

    // F24：恢复期间冻结写入屏障
    setStoragePersistFrozen(true);
    restoreFullBackup(backup);
    // 模拟等待 reload 期间旧闹钟回调 updateProfile
    expect(updateProfile({ name: '旧档案 A 误写回' })).toBe(false);
    expect(JSON.parse(localStorage.getItem('somnacare_user_profile')!).name).toBe('备份档案 B');
    setStoragePersistFrozen(false);

    // F25：原生服务仍在运行（active=true / running=true），但首次同步必须以刚恢复的关闭配置为准
    const eyeStopSpy = vi.fn(async () => ({}));
    const petStopSpy = vi.fn(async () => ({}));
    (globalThis as any).CapacitorCustomPlatform = { name: 'android' };
    (globalThis as any).Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        EyeCare: {
          eyeCareStatus: vi.fn(async () => ({ active: true, enabled: true, nightRead: false })),
          eyeCareStop: eyeStopSpy,
          eyeCareSyncSchedule: vi.fn(async () => ({})),
          eyeCareSaveParams: vi.fn(async () => ({})),
        },
        PetOverlay: {
          getPetState: vi.fn(async () => ({ running: true, enabled: true, anim: 'idle' })),
          petStop: petStopSpy,
        },
      },
    };
    reloadProfileStore();
    const eyeSyncedCb = vi.fn();
    await syncEyeCareFromNative(profileStore.getState().profile.eyeCare!, eyeSyncedCb);
    expect(eyeStopSpy).toHaveBeenCalled();
    expect(eyeSyncedCb).not.toHaveBeenCalled();

    const petAfter = await syncPetEnabledFromNative();
    expect(petAfter).toBe(false);
    expect(petStopSpy).toHaveBeenCalled();
    expect(isPetEnabled()).toBe(false);

    // 消费完一次性恢复标记后，下一次普通前台恢复应重新尊重原生磁贴开启态
    await syncEyeCareFromNative(profileStore.getState().profile.eyeCare!, eyeSyncedCb);
    expect(eyeSyncedCb).toHaveBeenCalledWith(true);
    expect(await syncPetEnabledFromNative()).toBe(true);
  });

  it('F09 & F26：关怀通知关闭即撤销队列并清去重标记，水合后再同步召回不破坏本周去重', async () => {
    const scheduled: any[] = [];
    const cancelled: number[] = [];
    (globalThis as any).CapacitorCustomPlatform = { name: 'android' };
    (globalThis as any).Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        LocalNotifications: {
          checkPermissions: vi.fn(async () => ({ display: 'granted' })),
          requestPermissions: vi.fn(async () => ({ display: 'granted' })),
          createChannel: vi.fn(async () => ({})),
          schedule: vi.fn(async ({ notifications }: any) => {
            scheduled.push(...notifications);
          }),
          cancel: vi.fn(async ({ notifications }: any) => {
            for (const n of notifications) cancelled.push(n.id);
          }),
          getPending: vi.fn(async () => ({
            notifications: scheduled.filter((n) => !cancelled.includes(n.id)),
          })),
        },
      },
    };

    const now = new Date(2026, 11, 8, 22, 0);
    // 晨间确认排程 → 关闭开关立即撤销
    expect(await scheduleMorningConfirmNotify('2026-12-08', now)).toBe(true);
    expect(scheduled.length).toBe(1);
    localStorage.setItem('somnacare_notify_morning', '0');
    await cancelAllMorningConfirmNotifies();
    expect(cancelled).toContain(scheduled[0].id);
    expect(localStorage.getItem('somnacare_morning_notified')).toBeNull();

    // 断记召回排程 → 关闭开关立即撤销并清理周去重标记
    const staleRec = makeRecord({ id: 'old-n', date: '2026-12-04' });
    expect(await syncRecallNotify([staleRec], now)).toBe('scheduled');
    expect(localStorage.getItem('somnacare_recall_week')).toBe(weekKeyOf(now));
    localStorage.setItem('somnacare_notify_recall', '0');
    expect(await syncRecallNotify([staleRec], now)).toBe('cancelled');
    expect(cancelled).toContain(3_000_000);
    expect(localStorage.getItem('somnacare_recall_week')).toBeNull();

    // 重新开启可再次正常排程，且同周不会重复排程
    localStorage.setItem('somnacare_notify_recall', '1');
    await cancelRecallNotify();
    expect(await syncRecallNotify([staleRec], now)).toBe('scheduled');
    expect(await syncRecallNotify([staleRec], now)).toBe('noop');
  });

  it('F11：睡前仪式跨日驻留自动清空昨日打卡且保留微课学习进度', () => {
    const day1 = new Date(2026, 11, 7, 22, 30);
    const day2 = new Date(2026, 11, 8, 22, 0);
    toggleLessonCompleted('stimulus-control');
    toggleRitualItem('phone_down', day1);
    toggleRitualItem('breathing', day1);
    expect(getActiveRitualIds(interventionStore.getState(), day1)).toEqual(['phone_down', 'breathing']);
    expect(getActiveRitualIds(interventionStore.getState(), day2)).toEqual([]);

    expect(ensureRitualDateCurrent(day2)).toBe(true);
    expect(interventionStore.getState().completedRitualIds).toEqual([]);
    expect(interventionStore.getState().completedLessonIds).toEqual(['stimulus-control']);
  });

  it('F17：AI 顾问零记录编造个人数据一律拒收回退，正常睡眠科普建议放行', async () => {
    const hallucinated = '你昨晚睡了9.3小时，睡眠评分97分，深睡占比41%。';
    expect(validateCoachReplyFacts(hallucinated, [], '').ok).toBe(false);

    const normalAdvice = '成年人一般建议每天睡7-9小时，今晚提前20分钟离屏，睡前6小时避免咖啡因。';
    expect(validateCoachReplyFacts(normalAdvice, [], '').ok).toBe(true);

    // 通过 dispatchCoachChat 端到端验证云端编造走事实校验拒收回退本地引擎（fetchJsonWithTimeout 读 res.text()）
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ choices: [{ message: { content: hallucinated } }] }),
      })),
    );
    let messages: any[] = [];
    let providerName = '';
    let cloudErr: string | null = null;
    const profile: UserProfile = {
      ...createDefaultProfile(),
      aiConfig: {
        provider: 'deepseek',
        deepseekApiKey: 'sk-test-key',
        deepseekModel: 'deepseek-chat',
      },
    };
    await dispatchCoachChat({
      text: '我昨晚睡得怎么样？',
      newHistory: [{ id: 'u1', role: 'user', content: '我昨晚睡得怎么样？', timestamp: '08:00' }],
      records: [],
      userProfile: profile,
      personalCtx: '',
      onProviderNameChange: (name) => {
        providerName = name;
      },
      onCloudError: (r) => {
        cloudErr = r;
      },
      updateMessages: (updater) => {
        messages = typeof updater === 'function' ? updater(messages) : updater;
      },
    });
    expect(providerName).toBe('本地临床规则引擎');
    expect(cloudErr).toMatch(/无法核实的个人睡眠数字/);
    expect(messages[0]?.content).not.toContain('9.3小时');
    expect(messages[0]?.content).not.toContain('97分');

    // 正常科普回复经 dispatchCoachChat 必须放行，不误拦
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ choices: [{ message: { content: normalAdvice } }] }),
      })),
    );
    messages = [];
    providerName = '';
    cloudErr = null;
    await dispatchCoachChat({
      text: '怎么改善睡眠质量？',
      newHistory: [{ id: 'u2', role: 'user', content: '怎么改善睡眠质量？', timestamp: '08:01' }],
      records: [],
      userProfile: profile,
      personalCtx: '',
      onProviderNameChange: (name) => {
        providerName = name;
      },
      onCloudError: (r) => {
        cloudErr = r;
      },
      updateMessages: (updater) => {
        messages = typeof updater === 'function' ? updater(messages) : updater;
      },
    });
    expect(providerName).toMatch(/DeepSeek/);
    expect(cloudErr).toBeNull();
    expect(messages[0]?.content).toContain('提前20分钟离屏');
  });

  it('F02 / F12 / F13 / F14 / F15 / F16：音乐隐私不改绑、删源失效在途解析、换音质不扰眠、桌词失败不落盘、401 不吞错', async () => {
    const httpCalls: string[] = [];
    const playCalls: any[] = [];
    const pauseCalls: number[] = [];
    const deferredRef: { resolve: ((v: any) => void) | null } = { resolve: null };

    (globalThis as any).CapacitorCustomPlatform = { name: 'android' };
    (globalThis as any).Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        MusicPlayer: {
          httpRequest: vi.fn(async ({ url }: { url: string }) => {
            httpCalls.push(url);
            if (url.includes('/401-search')) {
              return { statusCode: 401, body: JSON.stringify({ error: 'Unauthorized' }) };
            }
            if (url.includes('/delayed-play')) {
              return new Promise((resolve) => {
                deferredRef.resolve = resolve;
              });
            }
            if (url.includes('/fail-quality')) {
              return { statusCode: 500, body: 'Internal Error' };
            }
            return { statusCode: 200, body: JSON.stringify({ url: 'https://priv.example.com/audio.mp3' }) };
          }),
          play: vi.fn(async (opts: any) => {
            playCalls.push(opts);
            return { ok: true };
          }),
          pause: vi.fn(async () => {
            pauseCalls.push(Date.now());
            return { ok: true };
          }),
          resume: vi.fn(async () => ({ ok: true })),
          stop: vi.fn(async () => ({ ok: true })),
          setLyrics: vi.fn(async () => ({ ok: true })),
          readCachedLyric: vi.fn(async () => ({ payload: '' })),
          syncPlaybackQueue: vi.fn(async () => ({ ok: true, count: 1 })),
          syncLxScript: vi.fn(async () => ({ ok: true })),
          getStatus: vi.fn(async () => ({ status: 'idle', trackId: '', positionMs: 0, durationMs: 0, sleepTimerEndAt: 0 })),
          setDesktopLyricConfig: vi.fn(async () => ({ ok: false })),
          addListener: vi.fn(async () => ({ remove: () => {} })),
        },
      },
    };

    const privSrc: MusicSourceConfig = {
      id: 'priv-a',
      kind: 'custom_http',
      name: '私有源 A',
      enabled: true,
      addedAt: 1,
      searchUrlTemplate: 'https://priv.example.com/401-search?q={query}',
      playUrlTemplate: 'https://priv.example.com/play?id={id}&q={quality}',
      authHeader: 'Bearer secret-token-123',
    };
    const lxSrc: MusicSourceConfig = {
      id: 'lx-b',
      kind: 'lx_script',
      name: '公开源 B',
      enabled: true,
      addedAt: 2,
      scriptCode: '// mock',
    };
    addOrUpdateSource(privSrc);
    addOrUpdateSource(lxSrc);

    // F16：401 JSON 不返回空数组，而是抛出鉴权失败错误且不泄露凭据
    await expect(searchTracks(privSrc, '夜曲')).rejects.toThrow(/鉴权失败.*401/);

    // F15：桌面歌词桥返回 ok:false 时绝不持久化 enabled:true
    const dlRes = await updateDesktopLyricConfig({ enabled: true });
    expect(dlRes.ok).toBe(false);
    expect(musicStore.getState().desktopLyric.enabled).toBe(false);

    // F02：私有曲目已缓存音频、删除私有源 A 后，保留公开源 B，播放缓存曲目绝不向网易/LRCLIB 外发词库请求
    const cachedPrivTrack: MusicTrack = {
      id: 'priv-a:custom:p1',
      rawId: 'p1',
      sourceId: 'priv-a',
      sourceKind: 'custom_http',
      platform: 'custom',
      title: 'Private Memo Recording',
      artist: 'MyPrivateArtist',
    };
    toggleFavoriteTrack(cachedPrivTrack);
    musicStore.setState({ cachedMap: { [cachedPrivTrack.id]: 123456 } });
    removeSource('priv-a');
    httpCalls.length = 0;
    await playTrack(cachedPrivTrack, [cachedPrivTrack]);
    await new Promise((r) => setTimeout(r, 30));
    expect(playCalls.length).toBe(1);
    expect(httpCalls).toEqual([]);

    // F14：挂起中的解析在删除音源后，迟到响应绝不带旧鉴权头调用 play
    const delayedSrc: MusicSourceConfig = {
      ...privSrc,
      id: 'priv-delay',
      playUrlTemplate: 'https://priv.example.com/delayed-play?id={id}',
    };
    addOrUpdateSource(delayedSrc);
    const delayTrack: MusicTrack = {
      id: 'priv-delay:custom:d1',
      rawId: 'd1',
      sourceId: 'priv-delay',
      sourceKind: 'custom_http',
      platform: 'custom',
      title: 'Delay Song',
      artist: 'Artist',
    };
    playCalls.length = 0;
    const inflight = playTrack(delayTrack, [delayTrack]);
    await new Promise((r) => setTimeout(r, 15));
    removeSource('priv-delay');
    deferredRef.resolve?.({
      statusCode: 200,
      body: JSON.stringify({ url: 'https://priv.example.com/secret-stream.mp3' }),
    });
    await inflight;
    expect(playCalls.length).toBe(0);

    // F13：暂停态换音质绝不自动重新播放
    const okSrc: MusicSourceConfig = {
      ...privSrc,
      id: 'priv-ok',
      playUrlTemplate: 'https://priv.example.com/play?id={id}&q={quality}',
    };
    addOrUpdateSource(okSrc);
    const tOk: MusicTrack = {
      id: 'priv-ok:custom:k1',
      rawId: 'k1',
      sourceId: 'priv-ok',
      sourceKind: 'custom_http',
      platform: 'custom',
      title: 'Calm Track',
      artist: 'Artist',
    };
    playCalls.length = 0;
    await playTrack(tOk, [tOk]);
    __emitMusicStateForTest({ status: 'playing', trackId: tOk.id, positionMs: 5000, durationMs: 180000, sleepTimerEndAt: 0 });
    await togglePlayPause();
    expect(musicStore.getState().status).toBe('paused');
    const playsBeforeQuality = playCalls.length;
    await changeMusicQuality('flac');
    expect(musicStore.getState().quality).toBe('flac');
    expect(musicStore.getState().status).toBe('paused');
    expect(playCalls.length).toBe(playsBeforeQuality);

    // F12：换音质解析失败后即便旧流意外上报 playing，点暂停必须走 pause 而不是重新解析
    const failSrc: MusicSourceConfig = {
      ...okSrc,
      id: 'priv-ok',
      playUrlTemplate: 'https://priv.example.com/fail-quality?id={id}&q={quality}',
    };
    await playTrack(tOk, [tOk]);
    __emitMusicStateForTest({ status: 'playing', trackId: tOk.id, positionMs: 6000, durationMs: 180000, sleepTimerEndAt: 0 });
    addOrUpdateSource(failSrc);
    await changeMusicQuality('128k');
    // 模拟极端情况旧流继续心跳 reporting playing
    __emitMusicStateForTest({ status: 'playing', trackId: tOk.id, positionMs: 7000, durationMs: 180000, sleepTimerEndAt: 0 });
    const pausesBefore = pauseCalls.length;
    const playsBefore = playCalls.length;
    await togglePlayPause();
    expect(pauseCalls.length).toBe(pausesBefore + 1);
    expect(playCalls.length).toBe(playsBefore);
  });

  it('F26 / hydrateSleepStore：水合完成前不误覆盖原盘，水合后记录完整还原', async () => {
    const rec = makeRecord({ id: 'h-1', date: '2026-12-06' });
    localStorage.setItem('somnacare_sleep_records', JSON.stringify([rec]));
    sleepStore.setState({ records: [], hydrated: false });
    await hydrateSleepStore();
    expect(sleepStore.getState().hydrated).toBe(true);
    expect(sleepStore.getState().records).toHaveLength(1);
    expect(sleepStore.getState().records[0].id).toBe('h-1');
  });
});
