import { describe, it, expect, beforeEach } from 'vitest';
import { installMemoryStorage } from './_helpers';
import {
  hydrateSleepStore,
  saveActiveSleepRecord,
  sleepStore,
} from '../../src/features/sleep/store/sleepStore';
import {
  CHAT_KEY,
  persistChatState,
  suspendChatPersist,
} from '../../src/features/coach/utils/chatStore';
import type { SleepRecord } from '../../src/shared/types/sleep';

installMemoryStorage();

const mkRecord = (id: string, date: string, score = 88): SleepRecord => ({
  id,
  date,
  bedtime: '23:15',
  wakeTime: '07:15',
  durationMinutes: 480,
  deepSleepMinutes: 100,
  lightSleepMinutes: 280,
  remSleepMinutes: 100,
  awakeMinutes: 12,
  sleepScore: score,
  sleepEfficiency: 97,
  latencyMinutes: 12,
  wakeCount: 0,
  wakingMood: 'refreshed',
  preSleepHabits: [],
  stages: [],
});

describe('P0 数据防丢失：冷启动水合前写入回放与备份恢复防覆盖', () => {
  beforeEach(() => {
    localStorage.clear();
    suspendChatPersist(false);
    sleepStore.setState({ records: [], hydrated: false, undoDeleted: null, pondCelebrateCount: 0 });
  });

  it('未完成水合前保存活跃睡眠记录，水合结束后与磁盘历史合并落盘而不蒸发', async () => {
    const oldRec = mkRecord('old-night', '2026-11-28', 82);
    localStorage.setItem('somnacare_sleep_records', JSON.stringify([oldRec]));
    localStorage.setItem('somnacare_record_date_v2', '1');
    localStorage.setItem('somnacare_score_schema', '2');

    // 模拟冷启动尚未 hydrated 时用户直接结束并保存新记录
    const freshRec = mkRecord('fresh-night', '2026-11-29', 94);
    saveActiveSleepRecord(freshRec);

    await hydrateSleepStore();

    const state = sleepStore.getState();
    expect(state.hydrated).toBe(true);
    expect(state.records.map((r) => r.id)).toEqual(expect.arrayContaining(['old-night', 'fresh-night']));
    const persisted = JSON.parse(localStorage.getItem('somnacare_sleep_records') || '[]') as SleepRecord[];
    expect(persisted.map((r) => r.id)).toEqual(expect.arrayContaining(['old-night', 'fresh-night']));
  });

  it('suspendChatPersist 开启后，pagehide 不会用旧内存覆盖刚恢复的聊天记录', () => {
    const restoredJson = JSON.stringify({
      v: 1,
      activeId: 'restored-1',
      sessions: [{ id: 'restored-1', title: '恢复的会话', createdAt: 1, updatedAt: 1, messages: [] }],
    });
    localStorage.setItem(CHAT_KEY, restoredJson);

    suspendChatPersist(true);
    const ok = persistChatState({
      activeId: 'stale-old',
      sessions: [{ id: 'stale-old', title: '旧内存脏态', createdAt: 2, updatedAt: 2, messages: [] }],
    });
    expect(ok).toBe(true);
    expect(localStorage.getItem(CHAT_KEY)).toBe(restoredJson);
    suspendChatPersist(false);
  });
});
