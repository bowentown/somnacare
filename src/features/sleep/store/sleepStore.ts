import { createStore } from '../../../shared/store/createStore';
import { profileStore, updateProfile } from '../../../shared/store/profileStore';
import { showToast, uiStore } from '../../../shared/store/uiStore';
import { confirmDialog } from '../../../shared/ui/ConfirmDialogHost';
import type { SleepRecord } from '../../../shared/types/sleep';
import { hapticConfirm } from '../../../shared/utils/haptics';
import { playConfirmChord } from '../../../shared/utils/monumentAudio';
import { getInitialSleepLogs } from '../utils/sleepScore';
import { mergeRecord, nightsOnly, reclassifyForChronotype } from '../utils/recordFilter';
import {
  markRecordDateMigrationDone,
  migrateRecordDatesToNightKey,
  migrateShadowDateKeys,
  stampNightDateSchema,
} from '../utils/recordDateMigration';
import { cancelMorningConfirmNotify } from '../utils/careNotifications';
import { clearShadowOutcomes, dropShadowEntry, pruneShadowEntries, recordOutcome } from '../utils/modelShadow';
import {
  loadTravelState,
  processDailySleepScore,
  processRecordRemoval,
  relinkLedgerAfterReclassify,
  restoreRecordScore,
} from '../../pet/services/travelService';

const RECORDS_KEY = 'somnacare_sleep_records';
const MAX_RECORDS = 2000;

export interface SleepState {
  records: SleepRecord[];
  hydrated: boolean;
  undoDeleted: SleepRecord | null;
  pondCelebrateCount: number;
}

export const sleepStore = createStore<SleepState>({
  records: [],
  hydrated: false,
  undoDeleted: null,
  pondCelebrateCount: 0,
});

export const useSleepStore = sleepStore.useStore;

type CommitStatus = 'persisted' | 'queued' | 'failed';

interface PreHydrateOp {
  apply: (base: SleepRecord[]) => SleepRecord[];
  onPersisted?: () => void;
}

let skipNextPersist = false;
let undoTimer: ReturnType<typeof setTimeout> | null = null;
let undoEnergyLost = 0;
let undoCounted = false;
/** 水合完成前发生的写入操作队列：补水结束后回放到真实磁盘列表并先落盘，落盘成功才触发派生副作用与成功提示 */
let preHydrateOps: PreHydrateOp[] = [];
/** 并发补水去重（防 React StrictMode 或并发触发导致第二次补水把已回放记录冲回旧盘） */
let hydrateInflight: Promise<void> | null = null;

function sortByDateDesc(list: SleepRecord[]): SleepRecord[] {
  return [...list].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}

type PersistResult =
  | { ok: true; saved: SleepRecord[]; trimmed: boolean }
  | { ok: false };

function persistRecordsList(list: SleepRecord[]): PersistResult {
  const sortedList = sortByDateDesc(list).slice(0, MAX_RECORDS);
  try {
    localStorage.setItem(RECORDS_KEY, JSON.stringify(sortedList));
    return { ok: true, saved: sortedList, trimmed: sortedList.length < list.length };
  } catch (e) {
    console.warn('[storage] 记录写入失败，裁剪后重试', e);
    const trimmed = sortedList.slice(0, Math.floor(MAX_RECORDS / 2));
    try {
      localStorage.setItem(RECORDS_KEY, JSON.stringify(trimmed));
      showToast('本地存储已满，已保留最近的记录，建议在【偏好】中导出备份', 6000);
      return { ok: true, saved: trimmed, trimmed: true };
    } catch (e2) {
      console.warn('[storage] 裁剪后仍写入失败', e2);
      showToast('本地存储写入失败，请导出备份后清理空间', 6000);
      return { ok: false };
    }
  }
}

function commitRecords(
  next: SleepRecord[],
  deferredOp?: (base: SleepRecord[]) => SleepRecord[],
  onPersisted?: () => void,
): CommitStatus {
  if (!sleepStore.getState().hydrated) {
    // 尚未水合时只排队等待回放落盘，不提前宣称已持久化，避免磁盘写失败造成内存/磁盘分裂与假成功
    preHydrateOps.push({ apply: deferredOp ?? (() => next), onPersisted });
    return 'queued';
  }
  const prev = sleepStore.getState().records;
  if (skipNextPersist) {
    skipNextPersist = false;
    sleepStore.setState({ records: sortByDateDesc(next).slice(0, MAX_RECORDS) });
    return 'persisted';
  }
  const res = persistRecordsList(next);
  if (!res.ok) {
    // 写盘失败时保持原内存态，保证页面与磁盘一致，避免假成功
    sleepStore.setState({ records: prev });
    return 'failed';
  }
  // R5：内存态严格对齐实际落盘集合（含 2000 上限与配额裁剪后的 1000 条），消除磁盘与内存不一致
  sleepStore.setState({ records: res.saved });
  return 'persisted';
}

/** 二段式补水：首帧空壳渲染后异步加载懒 chunk 执行清洗/迁移/重打分（并发调用共享同一提交过程） */
export function hydrateSleepStore(): Promise<void> {
  if (hydrateInflight) return hydrateInflight;
  const task = hydrateSleepStoreImpl().finally(() => {
    if (hydrateInflight === task) hydrateInflight = null;
  });
  hydrateInflight = task;
  return task;
}

async function hydrateSleepStoreImpl(): Promise<void> {
  try {
    const mod = await import('../utils/recordsHydrate');
    const r = await mod.loadAndMigrateRecords();
    const pending = preHydrateOps;
    preHydrateOps = [];
    let finalRecords = r.records;
    if (pending.length > 0) {
      for (const op of pending) {
        finalRecords = sortByDateDesc(op.apply(finalRecords));
      }
    }
    if (r.needsPersist || pending.length > 0) skipNextPersist = false;
    if ((r.skipFirstPersist || r.corrupted) && pending.length === 0) skipNextPersist = true;
    if (r.corrupted) {
      showToast('检测到本地数据异常，原始数据已备份；本次以空数据启动', 6000);
    }
    const markMigrationsAfterPersist = async () => {
      if (r.corrupted) return;
      if (r.needsDateMigrationMark) {
        // 影子档案写盘失败时不落全局日期标记；因记录已自带 dateSchema='night-v1'，下次冷启动仅安全重试影子迁移而不二次偏移记录
        const shadowOk = migrateShadowDateKeys(r.migrationChronotype ?? 'night');
        if (shadowOk) markRecordDateMigrationDone();
      }
      if (r.needsScoreMigrationMark) {
        const { markScoreSchemaDone } = await import('../utils/scoreMigration');
        markScoreSchemaDone();
      }
    };
    if ((r.needsPersist && !r.corrupted) || pending.length > 0) {
      const res = persistRecordsList(finalRecords);
      if (res.ok) {
        sleepStore.setState({ records: res.saved, hydrated: true });
        await markMigrationsAfterPersist();
        for (const op of pending) {
          op.onPersisted?.();
        }
      } else {
        // 回放落盘失败：回退到磁盘真实已读记录，不保留未落盘记录也不提前置任何迁移标记
        sleepStore.setState({ records: r.records, hydrated: true });
      }
    } else {
      sleepStore.setState({ records: finalRecords, hydrated: true });
      await markMigrationsAfterPersist();
    }
  } catch (e) {
    console.error('[hydrate] 补水失败：', e);
    const pending = preHydrateOps;
    preHydrateOps = [];
    if (pending.length > 0) {
      let recovered = sleepStore.getState().records;
      for (const op of pending) recovered = sortByDateDesc(op.apply(recovered));
      const res = persistRecordsList(recovered);
      if (res.ok) {
        sleepStore.setState({ records: res.saved, hydrated: true });
        for (const op of pending) op.onPersisted?.();
      } else {
        sleepStore.setState({ records: [], hydrated: true });
      }
    } else {
      skipNextPersist = true;
      sleepStore.setState({ hydrated: true });
    }
    showToast('本地数据加载失败，本次以空数据启动（不会覆盖原数据）；重启可重试', 6000);
  }
  try {
    const travel = loadTravelState();
    if (travel.pendingArrival) {
      uiStore.setState({ pendingPostcardId: travel.pendingArrival });
    }
  } catch {
    /* 无旅行状态 */
  }
}

export function saveActiveSleepRecord(newRecord: SleepRecord): boolean {
  const stamped = stampNightDateSchema(newRecord);
  const merged = sortByDateDesc(mergeRecord(sleepStore.getState().records, stamped));
  skipNextPersist = false;
  const applyEffects = () => {
    cancelMorningConfirmNotify(stamped.date);
    markRecordDateMigrationDone();

    const travelRes = processDailySleepScore(stamped.sleepScore, stamped.date, stamped.kind === 'nap');
    if (travelRes.triggeredTrip && travelRes.newCard) {
      uiStore.setState({ pendingPostcardId: travelRes.newCard.id });
    }
    sleepStore.setState((s) => ({ pondCelebrateCount: s.pondCelebrateCount + 1 }));
    playConfirmChord();
    showToast(
      `记录已保存，本次睡眠时长 ${
        stamped.durationMinutes < 60
          ? `${stamped.durationMinutes}分钟`
          : `${(stamped.durationMinutes / 60).toFixed(1)}小时`
      }`,
    );
  };
  const status = commitRecords(merged, (base) => mergeRecord(base, stamped), applyEffects);
  if (status === 'failed') return false;
  if (status === 'queued') {
    showToast('本地数据正在加载，记录已排队等待保存…');
    return false;
  }
  applyEffects();
  return true;
}

export function saveManualSleepRecord(newRecord: SleepRecord): boolean {
  const stamped = stampNightDateSchema(newRecord);
  const merged = sortByDateDesc(mergeRecord(sleepStore.getState().records, stamped));
  skipNextPersist = false;
  const applyEffects = () => {
    cancelMorningConfirmNotify(stamped.date);
    recordOutcome(
      stamped.date,
      stamped.bedtime,
      stamped.wakeTime,
      stamped.recordSource === 'usage' ? 'confirmed' : 'manual',
    );
    markRecordDateMigrationDone();

    const travelRes = processDailySleepScore(stamped.sleepScore, stamped.date, stamped.kind === 'nap');
    if (travelRes.triggeredTrip && travelRes.newCard) {
      uiStore.setState({ pendingPostcardId: travelRes.newCard.id });
    }
    sleepStore.setState((s) => ({ pondCelebrateCount: s.pondCelebrateCount + 1 }));
    playConfirmChord();
    showToast(`睡眠记录已保存，综合得分 ${stamped.sleepScore} 分`);
  };
  const status = commitRecords(merged, (base) => mergeRecord(base, stamped), applyEffects);
  if (status === 'failed') return false;
  if (status === 'queued') {
    showToast('本地数据正在加载，记录已排队等待保存…');
    return false;
  }
  applyEffects();
  return true;
}

export function deleteSleepRecord(id: string): boolean {
  const prev = sleepStore.getState().records;
  let removedVictim = prev.find((r) => r.id === id);
  const next = prev.filter((r) => r.id !== id);
  const applyRemovalEffects = () => {
    const target = removedVictim;
    if (target) {
      const stateBefore = loadTravelState();
      const ledgerKey = target.kind === 'nap' ? `${target.date}|nap` : target.date;
      undoCounted = stateBefore.countedScores[ledgerKey] !== undefined;
      const energyBefore = stateBefore.currentEnergy;
      // 同日多段小睡删其中一条时，仅当该日再无其他小睡才扣回小睡能量，防止误清当日全部小睡能量
      const otherNapsSameDay =
        target.kind === 'nap' &&
        sleepStore.getState().records.some((r) => r.id !== id && r.kind === 'nap' && r.date === target.date);
      if (!otherNapsSameDay) {
        processRecordRemoval(target.date, target.kind === 'nap');
        undoEnergyLost = Math.max(0, energyBefore - loadTravelState().currentEnergy);
      } else {
        undoCounted = false;
        undoEnergyLost = 0;
      }
      if (target.kind !== 'nap') dropShadowEntry(target.date);
    }
    showToast('已删除该条睡眠数据');
    if (target) {
      sleepStore.setState({ undoDeleted: target });
      if (undoTimer !== null) clearTimeout(undoTimer);
      undoTimer = setTimeout(() => {
        undoTimer = null;
        sleepStore.setState({ undoDeleted: null });
      }, 5000);
    }
  };
  skipNextPersist = false;
  const status = commitRecords(
    next,
    (base) => {
      removedVictim = base.find((r) => r.id === id) ?? removedVictim;
      return base.filter((r) => r.id !== id);
    },
    applyRemovalEffects,
  );
  if (status === 'failed') return false;
  if (status === 'queued') {
    showToast('本地数据正在加载，删除操作已排队等待保存…');
    return false;
  }
  applyRemovalEffects();
  return true;
}

export function undoDeleteSleepRecord(): boolean {
  const restored = sleepStore.getState().undoDeleted;
  if (!restored) return false;
  const stamped = stampNightDateSchema(restored);
  const merged = sortByDateDesc(mergeRecord(sleepStore.getState().records, stamped));
  const applyRestoreEffects = () => {
    hapticConfirm();
    sleepStore.setState({ undoDeleted: null });
    if (undoTimer !== null) {
      clearTimeout(undoTimer);
      undoTimer = null;
    }
    if (undoCounted) {
      restoreRecordScore(stamped.date, stamped.sleepScore, stamped.kind === 'nap', undoEnergyLost);
    }
    showToast('已恢复这条记录');
  };
  skipNextPersist = false;
  const status = commitRecords(merged, (base) => mergeRecord(base, stamped), applyRestoreEffects);
  if (status === 'failed') return false;
  if (status === 'queued') {
    showToast('本地数据正在加载，恢复操作已排队等待保存…');
    return false;
  }
  applyRestoreEffects();
  return true;
}

export function replaceSleepRecords(next: SleepRecord[]): boolean {
  const stamped = next.map(stampNightDateSchema);
  const applyEffects = () => {
    const persisted = sleepStore.getState().records;
    pruneShadowEntries(new Set(nightsOnly(persisted).map((r) => r.date)));
  };
  skipNextPersist = false;
  const status = commitRecords(stamped, undefined, applyEffects);
  if (status !== 'persisted') return false;
  applyEffects();
  return true;
}

/**
 * R3 原子作息切换：将「记录重归类、个人档案 chronotype 持久化、旅行能量账本与影子档案裁剪」视为整体操作。
 * 任一步写盘失败均回滚至原作息与原记录，绝不出现“档案已切白天但记录仍是夜间口径”导致二次误偏。
 */
export function switchChronotypeAtomic(nextChronotype: 'night' | 'day' | 'irregular'): boolean {
  const prevChronotype = profileStore.getState().profile.chronotype ?? 'night';
  if (nextChronotype === prevChronotype) return true;
  if (!sleepStore.getState().hydrated) {
    showToast('本地数据正在加载，请稍后再切换作息类型');
    return false;
  }

  const prevRecords = sleepStore.getState().records;
  const reclassified = reclassifyForChronotype(prevRecords, nextChronotype, prevChronotype).map(stampNightDateSchema);
  const changed = JSON.stringify(reclassified) !== JSON.stringify(prevRecords);

  if (changed) {
    skipNextPersist = false;
    const recStatus = commitRecords(reclassified);
    if (recStatus !== 'persisted') {
      return false;
    }
  }

  const profileOk = updateProfile({ chronotype: nextChronotype });
  if (!profileOk) {
    if (changed) {
      skipNextPersist = false;
      commitRecords(prevRecords);
    }
    return false;
  }

  if (changed) {
    const saved = sleepStore.getState().records;
    relinkLedgerAfterReclassify(prevRecords, saved);
    pruneShadowEntries(new Set(nightsOnly(saved).map((r) => r.date)));
  }
  return true;
}

export async function importLegacyRecords(imported: SleepRecord[]): Promise<boolean> {
  const chronotype = profileStore.getState().profile.chronotype ?? 'night';
  const currentCount = sleepStore.getState().records.length;
  const migratedImport = migrateRecordDatesToNightKey(imported, chronotype).records;
  const byNight = new Map<string, SleepRecord>();
  const naps: SleepRecord[] = [];
  for (const r of migratedImport) {
    if (r.kind === 'nap') {
      naps.push(r);
      continue;
    }
    byNight.set(r.date, r);
  }
  const deduped = [...byNight.values(), ...naps];
  const mergedCount = migratedImport.length - deduped.length;
  if (deduped.length === 0) {
    showToast('备份里没有可导入的记录，已取消（现有记录未改动）');
    return false;
  }
  const sorted = [...deduped].sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
  );
  const confirmMsg =
    mergedCount > 0
      ? `导入将替换当前的 ${currentCount} 条记录（共导入 ${sorted.length} 条，其中 ${mergedCount} 条同夜重复已合并），继续？`
      : `导入将替换当前的 ${currentCount} 条记录（共导入 ${sorted.length} 条），继续？`;
  const confirmed = await confirmDialog({
    title: '确认导入记录',
    message: confirmMsg,
    confirmText: '覆盖导入',
    danger: true,
  });
  if (!confirmed) return false;

  const { rescoreRecords, markScoreSchemaDone } = await import('../utils/scoreMigration');
  const rescored = rescoreRecords(sorted, chronotype).map(stampNightDateSchema);
  const applyEffects = () => {
    markRecordDateMigrationDone();
    markScoreSchemaDone();
    const persisted = sleepStore.getState().records;
    sleepStore.setState({ undoDeleted: null });
    clearShadowOutcomes();
    pruneShadowEntries(new Set(nightsOnly(persisted).map((r) => r.date)));
    showToast(
      mergedCount > 0
        ? `已导入 ${persisted.length} 条记录（合并 ${mergedCount} 条同夜重复）`
        : `已成功导入 ${persisted.length} 条睡眠记录`,
    );
  };
  skipNextPersist = false;
  const status = commitRecords(rescored, undefined, applyEffects);
  if (status !== 'persisted') return false;
  applyEffects();
  return true;
}

export async function resetToDemoData(): Promise<boolean> {
  const currentCount = sleepStore.getState().records.length;
  const confirmed = await confirmDialog({
    title: '恢复示例数据',
    message: `将用 7 天演示数据替换当前全部 ${currentCount} 条真实记录（不可恢复），继续？`,
    confirmText: '确认替换',
    danger: true,
  });
  if (!confirmed) return false;
  const initial = getInitialSleepLogs().map(stampNightDateSchema);
  const applyEffects = () => {
    markRecordDateMigrationDone();
    sleepStore.setState({ undoDeleted: null });
    clearShadowOutcomes();
    pruneShadowEntries(new Set(nightsOnly(initial).map((r) => r.date)));
    showToast('已载入 7 天演示数据（原记录已被替换）');
  };
  skipNextPersist = false;
  const status = commitRecords(initial, undefined, applyEffects);
  if (status !== 'persisted') return false;
  applyEffects();
  return true;
}
