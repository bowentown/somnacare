import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMemoryStorage } from './_helpers';
import {
  deleteSleepRecord,
  hydrateSleepStore,
  previewPruneOldestRecords,
  pruneOldestRecordsWithConfirm,
  readRawSleepRecordsForRecovery,
  replaceSleepRecords,
  resetToDemoData,
  retryHydrateSleepStore,
  saveActiveSleepRecord,
  saveManualSleepRecord,
  sleepStore,
} from '../../src/features/sleep/store/sleepStore';
import {
  CORRUPTED_BACKUP_KEY,
  resetRecordsHydrateForTest,
} from '../../src/features/sleep/utils/recordsHydrate';
import { MIGRATION_KEY } from '../../src/features/sleep/utils/recordDateMigration';
import { SCORE_SCHEMA_KEY } from '../../src/features/sleep/utils/scoreMigration';
import {
  buildFullBackup,
  buildFullBackupWithReport,
  parseBackup,
  restoreFullBackup,
} from '../../src/shared/storage/backup';
import { registerBackupSlice, unregisterBackupSlice } from '../../src/shared/storage/registry';
import { computeSRI, sleepIntervalsOf } from '../../src/features/sleep/utils/sleepRegularity';
import { fitSleepModel, modelWindowStart } from '../../src/features/sleep/utils/sleepModel';
import { buildRecordFromWindow } from '../../src/features/sleep/utils/recordBuilder';
import { calendarDayDiff, localCalendarClockMs } from '../../src/shared/utils/dateUtils';
import {
  getActiveDialogSnapshot,
  resetDialogQueueForTest,
  resolveActiveDialogForTest,
} from '../../src/shared/ui/ConfirmDialogHost';
import { uiStore } from '../../src/shared/store/uiStore';
import {
  __flushMusicControllerTasksForTest,
  __resetMusicControllerCacheForTest,
  playTrack,
} from '../../src/features/extensions/music/musicController';
import { DEFAULT_DESKTOP_LYRIC_CONFIG, musicStore } from '../../src/features/extensions/music/musicStore';
import { musicBridgeCacheLyric, musicBridgeClearCache } from '../../src/features/extensions/music/nativeMusicBridge';
import type { SleepRecord } from '../../src/shared/types/sleep';

function mkNight(id: string, date: string, extra: Partial<SleepRecord> = {}): SleepRecord {
  return {
    id,
    date,
    bedtime: '23:00',
    wakeTime: '07:00',
    durationMinutes: 480,
    deepSleepMinutes: 100,
    lightSleepMinutes: 270,
    remSleepMinutes: 98,
    awakeMinutes: 12,
    sleepScore: 88,
    sleepEfficiency: 97,
    latencyMinutes: 12,
    wakeCount: 0,
    wakingMood: 'refreshed',
    preSleepHabits: [],
    stages: [],
    dateSchema: 'night-v1',
    ...extra,
  };
}

describe('2026-12-12 审查报告专项回归（P0–P2）', () => {
  beforeEach(async () => {
    installMemoryStorage();
    resetRecordsHydrateForTest();
    uiStore.setState({ toastMessage: null });
    resetDialogQueueForTest();
    sleepStore.setState({
      records: [],
      hydrated: false,
      undoDeleted: null,
      pondCelebrateCount: 0,
      chronotypeDesync: null,
      loadFault: null,
      lastWriteQuotaError: false,
    });
    await __flushMusicControllerTasksForTest({ cancelLyrics: true });
    __resetMusicControllerCacheForTest();
    await musicBridgeClearCache();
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
      autoCacheEnabled: true,
      sleepTimerEndAt: null,
      sleepTimerMinutes: null,
      lyrics: [],
      lyricsLoading: false,
      lyricOffsetMs: 0,
      showTranslation: true,
      desktopLyric: { ...DEFAULT_DESKTOP_LYRIC_CONFIG },
      errorMessage: null,
      cachedMap: {},
      cachingIds: {},
      batchCacheProgress: null,
      playerSheetOpen: false,
      queueSheetOpen: false,
      desktopLyricSheetOpen: false,
      miniDismissed: false,
    });
  });

  afterEach(async () => {
    resetDialogQueueForTest();
    unregisterBackupSlice('__test_broken_ext');
    await __flushMusicControllerTasksForTest({ cancelLyrics: true });
    __resetMusicControllerCacheForTest();
    vi.restoreAllMocks();
  });

  describe('1. P0 · 加载异常只读保护，原磁盘数据逐字节不变', () => {
    it('损坏 JSON：加载期间排队保存 + 加载后新增/替换/重置均被拦截，原盘逐字节不变', async () => {
      const brokenRaw = '[{"id":"recoverable-1","date":"2026-12-01"';
      localStorage.setItem('somnacare_sleep_records', brokenRaw);

      // 模拟冷启动未水合时用户提交了一条排队保存
      saveActiveSleepRecord(mkNight('pre-hydrate-new', '2026-12-12'));

      await hydrateSleepStore();

      const st = sleepStore.getState();
      expect(st.hydrated).toBe(true);
      expect(st.loadFault?.kind).toBe('corrupted');
      expect(st.loadFault?.backupSaved).toBe(true);
      expect(localStorage.getItem('somnacare_sleep_records')).toBe(brokenRaw);
      expect(localStorage.getItem(CORRUPTED_BACKUP_KEY)).toBe(brokenRaw);
      expect(readRawSleepRecordsForRecovery()).toEqual({
        sourceKey: 'somnacare_sleep_records',
        raw: brokenRaw,
      });

      // 加载完成后尝试所有写入入口，原盘必须逐字节不变
      expect(saveActiveSleepRecord(mkNight('after-active', '2026-12-12'))).toBe(false);
      expect(saveManualSleepRecord(mkNight('after-manual', '2026-12-12'))).toBe(false);
      expect(deleteSleepRecord('recoverable-1')).toBe(false);
      expect(replaceSleepRecords([mkNight('after-replace', '2026-12-12')])).toBe(false);
      expect(await resetToDemoData()).toBe(false);

      expect(localStorage.getItem('somnacare_sleep_records')).toBe(brokenRaw);
      expect(sleepStore.getState().records).toEqual([]);
    });

    it('损坏 JSON 且备份键写入失败：如实提示未另存备份且仍锁定只读，原盘不变', async () => {
      const brokenRaw = '{corrupted_no_quota';
      localStorage.setItem('somnacare_sleep_records', brokenRaw);

      const origSet = localStorage.setItem.bind(localStorage);
      vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation((k: string, v: string) => {
        if (k === CORRUPTED_BACKUP_KEY) {
          const err = new Error('QuotaExceededError');
          err.name = 'QuotaExceededError';
          throw err;
        }
        origSet(k, v);
      });

      await hydrateSleepStore();

      const st = sleepStore.getState();
      expect(st.loadFault?.kind).toBe('corrupted');
      expect(st.loadFault?.backupSaved).toBe(false);
      expect(uiStore.getState().toastMessage).toContain('未能另存备份');
      expect(uiStore.getState().toastMessage).not.toContain('已另存备份');
      expect(localStorage.getItem(CORRUPTED_BACKUP_KEY)).toBeNull();

      expect(saveManualSleepRecord(mkNight('blocked', '2026-12-12'))).toBe(false);
      expect(localStorage.getItem('somnacare_sleep_records')).toBe(brokenRaw);
    });

    it('读取异常时进入只读保护并拒绝排队/后续写入；存储恢复后重试加载成功解除只读', async () => {
      const intact = JSON.stringify([mkNight('intact-1', '2026-12-10')]);
      localStorage.setItem('somnacare_sleep_records', intact);
      localStorage.setItem(MIGRATION_KEY, 'night-v1');
      localStorage.setItem(SCORE_SCHEMA_KEY, 'v2');

      const origGet = localStorage.getItem.bind(localStorage);
      const getSpy = vi.spyOn(globalThis.localStorage, 'getItem').mockImplementation((k: string) => {
        if (k === 'somnacare_sleep_records') {
          throw new Error('SecurityError: storage temporarily unavailable');
        }
        return origGet(k);
      });

      saveActiveSleepRecord(mkNight('pre-read-err', '2026-12-12'));
      await hydrateSleepStore();

      expect(sleepStore.getState().loadFault?.kind).toBe('read-error');
      expect(saveManualSleepRecord(mkNight('post-read-err', '2026-12-12'))).toBe(false);

      // 恢复可读并验证原数据逐字节未受影响
      getSpy.mockRestore();
      expect(localStorage.getItem('somnacare_sleep_records')).toBe(intact);

      const ok = await retryHydrateSleepStore();
      expect(ok).toBe(true);
      expect(sleepStore.getState().loadFault).toBeNull();
      expect(sleepStore.getState().records.map((r) => r.id)).toEqual(['intact-1']);
    });
  });

  describe('2. P1 · 写入失败不自动裁剪历史 & 2,001 条记录全链路一致', () => {
    it('首次写入抛出瞬态非配额异常（第二次可成功）：绝不自动裁剪原 1,900 条记录', () => {
      const existing = Array.from({ length: 1900 }, (_, i) => {
        const d = new Date(2020, 0, 1 + i);
        const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        return mkNight(`r-${i}`, ds);
      });
      localStorage.setItem('somnacare_sleep_records', JSON.stringify(existing));
      sleepStore.setState({ records: existing, hydrated: true });

      const origSet = localStorage.setItem.bind(localStorage);
      let failOnce = true;
      vi.spyOn(globalThis.localStorage, 'setItem').mockImplementation((k: string, v: string) => {
        if (k === 'somnacare_sleep_records' && failOnce) {
          failOnce = false;
          throw new Error('TransientIOError');
        }
        origSet(k, v);
      });

      const saved = saveManualSleepRecord(mkNight('new-1901', '2026-12-12'));
      expect(saved).toBe(false);
      expect(sleepStore.getState().records).toHaveLength(1900);
      expect(JSON.parse(localStorage.getItem('somnacare_sleep_records') || '[]')).toHaveLength(1900);
    });

    it('2,001 条有效记录：全量导入 → 重启补水 → 编辑单条 → 再次导出，全链路保持 2,001 条无静默截断', async () => {
      const records2001 = Array.from({ length: 2001 }, (_, i) => {
        const d = new Date(2020, 0, 1 + i);
        const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        return mkNight(`rec-${i}`, ds);
      });
      const rawBackup = JSON.stringify({
        app: 'somnacare',
        schema: 3,
        exportedAt: '2026-12-12T00:00:00.000Z',
        dateSchema: 'night-v1',
        records: records2001,
        profile: null,
        travel: null,
        moments: [],
        chat: [],
        petPrefs: {},
        slices: {},
      });
      const parsed = parseBackup(rawBackup);
      expect(parsed.kind).toBe('full');
      if (parsed.kind !== 'full') throw new Error('expected full');

      const restored = restoreFullBackup(parsed.data);
      expect(restored.records).toBe(2001);
      localStorage.setItem(SCORE_SCHEMA_KEY, 'v2');

      // 模拟重启补水
      resetRecordsHydrateForTest();
      sleepStore.setState({ records: [], hydrated: false, loadFault: null });
      await hydrateSleepStore();
      expect(sleepStore.getState().records).toHaveLength(2001);

      // 编辑最新一条记录并保存
      const latest = sleepStore.getState().records[0];
      expect(saveManualSleepRecord({ ...latest, sleepScore: 95 })).toBe(true);
      expect(sleepStore.getState().records).toHaveLength(2001);

      // 再次导出并解析核对数量
      const reExport = buildFullBackupWithReport();
      expect(reExport.status).toBe('complete');
      expect(reExport.backup?.records).toHaveLength(2001);
      const reparsed = parseBackup(JSON.stringify(reExport.backup));
      expect(reparsed.kind === 'full' ? reparsed.data.records.length : 0).toBe(2001);
    });

    it('显式清理旧记录：预览准确展示受影响条数与日期范围，确认后才删除', async () => {
      const list = [
        mkNight('n5', '2026-12-05'),
        mkNight('n4', '2026-12-04'),
        mkNight('n3', '2026-12-03'),
        mkNight('n2', '2026-12-02'),
        mkNight('n1', '2026-12-01'),
      ];
      localStorage.setItem('somnacare_sleep_records', JSON.stringify(list));
      sleepStore.setState({ records: list, hydrated: true });

      const preview = previewPruneOldestRecords(3);
      expect(preview).toEqual({
        totalCount: 5,
        keepCount: 3,
        removeCount: 2,
        oldestRemovedDate: '2026-12-01',
        newestRemovedDate: '2026-12-02',
      });

      // 取消确认：数据零变化
      const cancelPromise = pruneOldestRecordsWithConfirm(3);
      const reqCancel = getActiveDialogSnapshot();
      expect(reqCancel?.message).toContain('2 条记录');
      expect(reqCancel?.message).toContain('2026-12-01 至 2026-12-02');
      resolveActiveDialogForTest(false);
      expect(await cancelPromise).toBe(false);
      expect(sleepStore.getState().records).toHaveLength(5);

      // 确认后精确保留最近 3 条
      const okPromise = pruneOldestRecordsWithConfirm(3);
      resolveActiveDialogForTest(true);
      expect(await okPromise).toBe(true);
      expect(sleepStore.getState().records.map((r) => r.date)).toEqual(['2026-12-05', '2026-12-04', '2026-12-03']);
    });
  });

  describe('3. P1 · 漏记夜不参与睡眠规律度 SRI 评分', () => {
    const REF_NOW = new Date(2026, 11, 9); // 2026-12-09
    const dec = (day: number, bed = '23:00', wake = '07:00', kind?: 'night' | 'nap') =>
      mkNight(`d-${day}-${kind ?? 'night'}`, `2026-12-${String(day).padStart(2, '0')}`, {
        bedtime: bed,
        wakeTime: wake,
        ...(kind ? { kind } : {}),
      });

    it('审查报告三组基准样本：连续 7 晚=100、单晚漏记不扣分=100、隔天记录缺乏相邻对照返回 null', () => {
      const full7 = [1, 2, 3, 4, 5, 6, 7].map((d) => dec(d));
      const resFull = computeSRI(full7, 'night', REF_NOW, 14);
      expect(resFull).toEqual({ sri: 100, nights: 7, pairs: 7 });

      const missOne = [1, 2, 3, 5, 6, 7].map((d) => dec(d));
      const resMissOne = computeSRI(missOne, 'night', REF_NOW, 14);
      expect(resMissOne).not.toBeNull();
      expect(resMissOne!.sri).toBe(100);
      expect(resMissOne!.nights).toBe(6);
      expect(resMissOne!.pairs).toBe(6);

      const everyOther = [1, 3, 5, 7].map((d) => dec(d));
      expect(computeSRI(everyOther, 'night', REF_NOW, 14)).toBeNull();
    });

    it('对照组：真实作息大幅漂移正确降分，固定午睡保持满分且漏记夜上的孤立午睡不制造假清醒', () => {
      const shifted = [
        dec(1, '23:00', '07:00'),
        dec(2, '02:00', '10:00'),
        dec(3, '23:00', '07:00'),
        dec(4, '02:00', '10:00'),
        dec(5, '23:00', '07:00'),
        dec(6, '02:00', '10:00'),
        dec(7, '23:00', '07:00'),
      ];
      const resShift = computeSRI(shifted, 'night', REF_NOW, 14);
      expect(resShift).not.toBeNull();
      expect(resShift!.sri).toBeLessThan(65);

      // 漏记 12-04 夜睡但 12-04 下午记了固定午睡：不因漏记 12-04 夜睡而降分
      const napWithMiss = [
        ...[1, 2, 3, 5, 6, 7].map((d) => dec(d)),
        ...[1, 2, 3, 4, 5, 6, 7].map((d) => dec(d, '13:00', '13:30', 'nap')),
      ];
      expect(computeSRI(napWithMiss, 'night', REF_NOW, 14)?.sri).toBe(100);
    });
  });

  describe('4. P1 · 全量备份完整性分级（complete / partial / failed）', () => {
    it('空库（首次使用）→ complete；核心记录损坏或读取异常 → failed 阻止产出空备份', () => {
      const fresh = buildFullBackupWithReport();
      expect(fresh.status).toBe('complete');
      expect(fresh.backup?.records).toEqual([]);
      expect(fresh.issues).toEqual([]);

      localStorage.setItem('somnacare_sleep_records', '{broken json');
      const corruptedRes = buildFullBackupWithReport();
      expect(corruptedRes.status).toBe('failed');
      expect(corruptedRes.backup).toBeNull();
      expect(corruptedRes.affectedModules).toEqual(['睡眠记录']);
      expect(() => buildFullBackup()).toThrow('backup-core-records-failed');

      const origGet = localStorage.getItem.bind(localStorage);
      vi.spyOn(globalThis.localStorage, 'getItem').mockImplementation((k: string) => {
        if (k === 'somnacare_sleep_records') throw new Error('IO read error');
        return origGet(k);
      });
      const readErrRes = buildFullBackupWithReport();
      expect(readErrRes.status).toBe('failed');
      expect(readErrRes.backup).toBeNull();
      expect(readErrRes.issues[0]?.status).toBe('read-error');
    });

    it('次要域或扩展切片异常 → partial，明确列出受影响模块且核心记录完整可解析', () => {
      const rec = mkNight('ok-1', '2026-12-11');
      localStorage.setItem('somnacare_sleep_records', JSON.stringify([rec]));
      localStorage.setItem('somnacare_chat_history', '{corrupt-chat');
      localStorage.setItem('somnacare_intervention_v1', '{corrupt-intervention');
      registerBackupSlice({
        id: '__test_broken_ext',
        storageKeys: [],
        exportSlice: () => {
          throw new Error('ext-boom');
        },
        importSlice: () => {},
      });

      const res = buildFullBackupWithReport();
      expect(res.status).toBe('partial');
      expect(res.backup).not.toBeNull();
      expect(res.backup!.records).toHaveLength(1);
      expect(res.affectedModules).toEqual(
        expect.arrayContaining(['AI 聊天记录', '睡前仪式进度', '__test_broken_ext']),
      );

      const reparsed = parseBackup(JSON.stringify(res.backup));
      expect(reparsed.kind).toBe('full');
      if (reparsed.kind === 'full') {
        expect(reparsed.data.records).toHaveLength(1);
      }
    });
  });

  describe('5. P2 · 音乐后台歌词取消信号隔离，杜绝跨曲/跨用例 fetch 串味', () => {
    it('前曲在途歌词拉取在重置/切歌时立即收到 abort，后曲离线播放保持严格零网络请求', async () => {
      let aborted = false;
      const slowFetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
        (_input, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              aborted = true;
              reject(new Error('Aborted'));
            });
          }),
      );

      const t1 = { id: 'leak:wy:1', rawId: '1', sourceId: 'leak', platform: 'wy' as const, title: '曲一', artist: '甲' };
      musicStore.setState({ cachedMap: { [t1.id]: 1024 } });
      await playTrack(t1);
      // 触发取消并等待后台任务收敛
      await __flushMusicControllerTasksForTest({ cancelLyrics: true });
      __resetMusicControllerCacheForTest();
      expect(aborted).toBe(true);
      slowFetchSpy.mockRestore();

      // 后一曲具备本地离线歌词：零网络请求
      const t2 = { id: 'offline:kw:2', rawId: '2', sourceId: 'offline', platform: 'kw' as const, title: '离线夜航', artist: '极光' };
      await musicBridgeCacheLyric(t2.id, JSON.stringify({ main: '[00:01.00]离线夜航' }));
      musicStore.setState({ cachedMap: { [t2.id]: 4096 } });
      const zeroNetSpy = vi.spyOn(globalThis, 'fetch');
      await playTrack(t2);
      await __flushMusicControllerTasksForTest();
      expect(zeroNetSpy).not.toHaveBeenCalled();
      expect(musicStore.getState().lyrics).toEqual([{ timeSec: 1, text: '离线夜航' }]);
    });
  });

  describe('6. P2 · 跨日计算口径统一（自然日移动 vs 实际经过时长，覆盖春秋夏令时切换夜）', () => {
    it('春季与秋季跨夜：手动构造窗口、sleepIntervalsOf 与 SRI 在任意时区均保持预期本地钟点', () => {
      // 2026-03-07（北美 3/8 春季跳夏令时 23h 日）与 2026-10-31（北美 11/1 秋季回标准时 25h 日）
      for (const dateKey of ['2026-03-07', '2026-10-31']) {
        const [y, mo, da] = dateKey.split('-').map(Number);
        const bedDate = new Date(y, mo - 1, da, 23, 0, 0, 0);
        const wakeDate = new Date(y, mo - 1, da + 1, 7, 0, 0, 0);

        const built = buildRecordFromWindow({
          sleepStartMs: bedDate.getTime(),
          wakeMs: wakeDate.getTime(),
          id: `dst-${dateKey}`,
          chronotype: 'night',
        });
        expect(built.record.date).toBe(dateKey);
        expect(built.record.bedtime).toBe('23:00');
        expect(built.record.wakeTime).toBe('07:00');

        const [iv] = sleepIntervalsOf([built.record], 'night');
        expect(iv.start).toBe(bedDate.getTime());
        expect(iv.end).toBe(wakeDate.getTime());
        expect(new Date(iv.start).getHours()).toBe(23);
        expect(new Date(iv.end).getHours()).toBe(7);
        expect(new Date(iv.end).getMinutes()).toBe(0);
      }

      // 跨春季与秋季切换周的稳定 23:00–07:00 记录，SRI 始终为 100
      for (const refNow of [new Date(2026, 2, 11), new Date(2026, 10, 4)]) {
        const week = Array.from({ length: 7 }, (_, i) => {
          const d = new Date(refNow.getFullYear(), refNow.getMonth(), refNow.getDate() - 7 + i);
          const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          return mkNight(`w-${ds}`, ds);
        });
        expect(computeSRI(week, 'night', refNow, 14)?.sri).toBe(100);
      }

      // 自然日差在春秋切换周恒等于精确天数
      expect(calendarDayDiff('2026-03-06', '2026-03-09')).toBe(3);
      expect(calendarDayDiff('2026-10-30', '2026-11-02')).toBe(3);
    });

    it('模型窗口起点与拟合在春季/秋季夏令时切换晨均保持精确本地钟点（不偏 ±1h）', () => {
      for (const morning of [new Date(2026, 2, 8, 7, 30, 0, 0), new Date(2026, 10, 1, 7, 30, 0, 0)]) {
        const ws = modelWindowStart(morning.getTime(), 'night', 23 * 60, 7 * 60);
        const wsDate = new Date(ws);
        expect(wsDate.getHours()).toBe(15);
        expect(wsDate.getMinutes()).toBe(0);

        // 生成跨切换夜的 14 天规整 23:00–07:00 屏幕活跃事件，验证拟合起床时刻保持 ~07:00
        const events: number[] = [];
        for (let di = 0; di < 14; di++) {
          // 白天活跃：15:00–22:45 每 10 分钟 1 次；次日 07:05–14:45 每 10 分钟 1 次
          const eveStart = localCalendarClockMs(wsDate, -di, 15, 0);
          const bedMs = localCalendarClockMs(wsDate, -di, 23, 0);
          const wakeMs = localCalendarClockMs(wsDate, -di + 1, 7, 0);
          const nextWin = localCalendarClockMs(wsDate, -di + 1, 15, 0);
          for (let t = eveStart; t < bedMs; t += 10 * 60000) {
            if (t <= morning.getTime()) events.push(t);
          }
          for (let t = wakeMs; t < nextWin; t += 10 * 60000) {
            if (t <= morning.getTime()) events.push(t);
          }
        }
        events.sort((a, b) => a - b);

        const fit = fitSleepModel({
          events,
          observedUntil: morning.getTime(),
          chronotype: 'night',
          habitBedMin: 23 * 60,
          habitWakeMin: 7 * 60,
          now: morning.getTime(),
        });
        expect(fit.status).toBe('ok');
        if (fit.status === 'ok') {
          expect(fit.bedtime).toBe('23:00');
          expect(fit.wakeTime).toBe('07:00');
        }
      }
    });
  });
});
