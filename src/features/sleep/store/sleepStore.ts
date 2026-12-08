import { createStore } from '../../../shared/store/createStore';
import { profileStore, updateProfile } from '../../../shared/store/profileStore';
import { isStoragePersistFrozen } from '../../../shared/storage/persistGuard';
import { showToast, uiStore } from '../../../shared/store/uiStore';
import { confirmDialog } from '../../../shared/ui/ConfirmDialogHost';
import type { SleepRecord } from '../../../shared/types/sleep';
import { hapticConfirm } from '../../../shared/utils/haptics';
import { playConfirmChord } from '../../../shared/utils/monumentAudio';
import { getInitialSleepLogs } from '../utils/sleepScore';
import { mergeRecord, nightsOnly, reclassifyForChronotype, type Chronotype } from '../utils/recordFilter';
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
  reconcileTravelKeys,
  reconcileTravelOnBulkReplace,
  relinkLedgerAfterReclassify,
  restoreRecordScore,
} from '../../pet/services/travelService';

const RECORDS_KEY = 'somnacare_sleep_records';
const MAX_RECORDS = 2000;

export interface ChronotypeDesyncInfo {
  recordsChronotype: Chronotype;
  profileChronotype: Chronotype;
  prevRecordsSnapshot: SleepRecord[];
}

export interface SleepState {
  records: SleepRecord[];
  hydrated: boolean;
  undoDeleted: SleepRecord | null;
  pondCelebrateCount: number;
  /** F18：作息切换写盘后若回滚也失败，显式暴露半提交状态，防止继续按不一致口径操作并支持后续无损恢复 */
  chronotypeDesync: ChronotypeDesyncInfo | null;
}

export const sleepStore = createStore<SleepState>({
  records: [],
  hydrated: false,
  undoDeleted: null,
  pondCelebrateCount: 0,
  chronotypeDesync: null,
});

export const useSleepStore = sleepStore.useStore;

type CommitStatus = 'persisted' | 'queued' | 'failed';

interface PreHydrateOp {
  apply: (base: SleepRecord[]) => SleepRecord[];
  mustContainId?: string;
  onPersisted?: (saved: SleepRecord[]) => void;
}

let skipNextPersist = false;
let undoTimer: ReturnType<typeof setTimeout> | null = null;
let undoEnergyLost = 0;
let undoCounted = false;
/** 水合完成前发生的写入操作队列：补水结束后回放到真实磁盘列表并先落盘，落盘成功才触发派生副作用与成功提示 */
let preHydrateOps: PreHydrateOp[] = [];
/** 并发补水去重（防 React StrictMode 或并发触发导致第二次补水把已回放记录冲回旧盘） */
let hydrateInflight: Promise<void> | null = null;

function clearUndoState(): void {
  if (undoTimer !== null) {
    clearTimeout(undoTimer);
    undoTimer = null;
  }
  undoEnergyLost = 0;
  undoCounted = false;
  if (sleepStore.getState().undoDeleted !== null) {
    sleepStore.setState({ undoDeleted: null });
  }
}

function sortByDateDesc(list: SleepRecord[]): SleepRecord[] {
  return [...list].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}

/** 计算某个 (date, kind) 账本桶在当前记录集合下的权威评分（同日多次小睡取最高分，缺席返回 null） */
function computeBucketScore(records: SleepRecord[], date: string, nap: boolean): number | null {
  if (nap) {
    let maxScore: number | null = null;
    for (const r of records) {
      if (r.kind === 'nap' && r.date === date) {
        maxScore = maxScore === null ? r.sleepScore : Math.max(maxScore, r.sleepScore);
      }
    }
    return maxScore;
  }
  const night = records.find((r) => r.kind !== 'nap' && r.date === date);
  return night ? night.sleepScore : null;
}

type PersistResult =
  | { ok: true; saved: SleepRecord[]; trimmed: boolean }
  | { ok: false; reason?: 'frozen' | 'dropped' | 'error' };

function persistRecordsList(list: SleepRecord[], mustContainId?: string): PersistResult {
  if (isStoragePersistFrozen()) {
    return { ok: false, reason: 'frozen' };
  }
  const sortedList = sortByDateDesc(list).slice(0, MAX_RECORDS);
  // F08：若本次提交的旧记录因超过 2000 条保留上限已被裁出最终结果，绝不静默假成功
  if (mustContainId && !sortedList.some((r) => r.id === mustContainId)) {
    showToast(`该记录日期早于当前保留范围，未能保存（最多保留最近 ${MAX_RECORDS} 条记录）`, 6000);
    return { ok: false, reason: 'dropped' };
  }
  try {
    localStorage.setItem(RECORDS_KEY, JSON.stringify(sortedList));
    return { ok: true, saved: sortedList, trimmed: sortedList.length < list.length };
  } catch (e) {
    console.warn('[storage] 记录写入失败，裁剪后重试', e);
    const trimmed = sortedList.slice(0, Math.floor(MAX_RECORDS / 2));
    // F08：配额不足降级为最近 1000 条时，若新提交的旧记录本身不在裁剪后结果内，不破坏原盘也不报假成功
    if (mustContainId && !trimmed.some((r) => r.id === mustContainId)) {
      showToast('本地存储已满且该旧记录不在最近保留范围内，未能保存，建议先导出备份', 6000);
      return { ok: false, reason: 'dropped' };
    }
    try {
      localStorage.setItem(RECORDS_KEY, JSON.stringify(trimmed));
      showToast('本地存储已满，已保留最近的记录，建议在【偏好】中导出备份', 6000);
      return { ok: true, saved: trimmed, trimmed: true };
    } catch (e2) {
      console.warn('[storage] 裁剪后仍写入失败', e2);
      showToast('本地存储写入失败，请导出备份后清理空间', 6000);
      return { ok: false, reason: 'error' };
    }
  }
}

function commitRecords(
  next: SleepRecord[],
  deferredOp?: (base: SleepRecord[]) => SleepRecord[],
  onPersisted?: (saved: SleepRecord[]) => void,
  mustContainId?: string,
): CommitStatus {
  if (isStoragePersistFrozen()) return 'failed';
  if (!sleepStore.getState().hydrated) {
    // 尚未水合时只排队等待回放落盘，不提前宣称已持久化，避免磁盘写失败造成内存/磁盘分裂与假成功
    preHydrateOps.push({ apply: deferredOp ?? (() => next), mustContainId, onPersisted });
    return 'queued';
  }
  const prev = sleepStore.getState().records;
  if (skipNextPersist) {
    skipNextPersist = false;
    const capped = sortByDateDesc(next).slice(0, MAX_RECORDS);
    if (mustContainId && !capped.some((r) => r.id === mustContainId)) {
      showToast(`该记录日期早于当前保留范围，未能保存（最多保留最近 ${MAX_RECORDS} 条记录）`, 6000);
      return 'failed';
    }
    sleepStore.setState({ records: capped });
    return 'persisted';
  }
  const res = persistRecordsList(next, mustContainId);
  if (!res.ok) {
    // 写盘失败或新记录被保留策略裁掉时保持原内存态，保证页面与磁盘一致，避免假成功
    sleepStore.setState({ records: prev });
    return 'failed';
  }
  // R5：内存态严格对齐实际落盘集合（含 2000 上限与配额裁剪后的 1000 条），消除磁盘与内存不一致
  sleepStore.setState({ records: res.saved });
  return 'persisted';
}

function guardChronotypeConsistent(): boolean {
  if (!sleepStore.getState().chronotypeDesync) return true;
  showToast('检测到上次作息切换未完成且回滚失败，请先到【我的作息】重试切换以恢复数据口径一致', 6000);
  return false;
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
          if (op.mustContainId && !res.saved.some((rec) => rec.id === op.mustContainId)) {
            showToast('部分排队中的旧记录超出保留上限，未能保存', 5000);
            continue;
          }
          op.onPersisted?.(res.saved);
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
    // 补水本身异常时绝不用空数组回放覆写原磁盘数据，保留只读空壳防止历史记录被抹空
    preHydrateOps = [];
    skipNextPersist = true;
    sleepStore.setState({ hydrated: true });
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

function applyRecordMutationDerivedEffects(
  stamped: SleepRecord,
  prevSameId: SleepRecord | undefined,
  savedRecords: SleepRecord[],
): void {
  const newIsNap = stamped.kind === 'nap';
  const affected: Array<{ date: string; nap: boolean; targetScore: number | null }> = [
    {
      date: stamped.date,
      nap: newIsNap,
      targetScore: computeBucketScore(savedRecords, stamped.date, newIsNap),
    },
  ];
  if (prevSameId) {
    const oldIsNap = prevSameId.kind === 'nap';
    if (prevSameId.date !== stamped.date || oldIsNap !== newIsNap) {
      // F20：编辑改日期或切换 night↔nap 时同步重算旧归属键（消除双计与孤儿账）
      affected.push({
        date: prevSameId.date,
        nap: oldIsNap,
        targetScore: computeBucketScore(savedRecords, prevSameId.date, oldIsNap),
      });
      // F20：原夜睡移走或改小睡后，若旧日期已无夜睡则清理旧日期诊断标注
      if (!oldIsNap && computeBucketScore(savedRecords, prevSameId.date, false) === null) {
        dropShadowEntry(prevSameId.date);
      }
    }
  }
  const travelRes = reconcileTravelKeys(affected);
  if (travelRes.triggeredTrip && travelRes.newCard) {
    uiStore.setState({ pendingPostcardId: travelRes.newCard.id });
  }
  // 若待撤销条目与本次新保存记录同 ID 或同夜冲突，自动失效撤销条，避免 5 秒内撤销反手吞掉新记录
  const pendingUndo = sleepStore.getState().undoDeleted;
  if (
    pendingUndo &&
    (pendingUndo.id === stamped.id ||
      (!newIsNap && pendingUndo.kind !== 'nap' && pendingUndo.date === stamped.date))
  ) {
    clearUndoState();
  }
}

export function saveActiveSleepRecord(newRecord: SleepRecord): boolean {
  if (!guardChronotypeConsistent()) return false;
  const stamped = stampNightDateSchema(newRecord);
  const current = sleepStore.getState().records;
  let prevSameId = current.find((r) => r.id === stamped.id);
  const merged = sortByDateDesc(mergeRecord(current, stamped));
  skipNextPersist = false;
  const applyEffects = (savedRecords: SleepRecord[]) => {
    cancelMorningConfirmNotify(stamped.date);
    markRecordDateMigrationDone();
    applyRecordMutationDerivedEffects(stamped, prevSameId, savedRecords);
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
  const status = commitRecords(
    merged,
    (base) => {
      prevSameId = base.find((r) => r.id === stamped.id) ?? prevSameId;
      return mergeRecord(base, stamped);
    },
    applyEffects,
    stamped.id,
  );
  if (status === 'failed') return false;
  if (status === 'queued') {
    showToast('本地数据正在加载，记录已排队等待保存…');
    return false;
  }
  applyEffects(sleepStore.getState().records);
  return true;
}

export function saveManualSleepRecord(newRecord: SleepRecord): boolean {
  if (!guardChronotypeConsistent()) return false;
  const stamped = stampNightDateSchema(newRecord);
  const current = sleepStore.getState().records;
  let prevSameId = current.find((r) => r.id === stamped.id);
  const merged = sortByDateDesc(mergeRecord(current, stamped));
  skipNextPersist = false;
  const applyEffects = (savedRecords: SleepRecord[]) => {
    cancelMorningConfirmNotify(stamped.date);
    // F23：夜睡诊断仅接收主睡反馈，补录或编辑小睡绝不覆写该夜主睡诊断真值
    if (stamped.kind !== 'nap') {
      recordOutcome(
        stamped.date,
        stamped.bedtime,
        stamped.wakeTime,
        stamped.recordSource === 'usage' ? 'confirmed' : 'manual',
      );
    }
    markRecordDateMigrationDone();
    applyRecordMutationDerivedEffects(stamped, prevSameId, savedRecords);
    sleepStore.setState((s) => ({ pondCelebrateCount: s.pondCelebrateCount + 1 }));
    playConfirmChord();
    showToast(`睡眠记录已保存，综合得分 ${stamped.sleepScore} 分`);
  };
  const status = commitRecords(
    merged,
    (base) => {
      prevSameId = base.find((r) => r.id === stamped.id) ?? prevSameId;
      return mergeRecord(base, stamped);
    },
    applyEffects,
    stamped.id,
  );
  if (status === 'failed') return false;
  if (status === 'queued') {
    showToast('本地数据正在加载，记录已排队等待保存…');
    return false;
  }
  applyEffects(sleepStore.getState().records);
  return true;
}

export function deleteSleepRecord(id: string): boolean {
  if (!guardChronotypeConsistent()) return false;
  const prev = sleepStore.getState().records;
  let removedVictim = prev.find((r) => r.id === id);
  if (sleepStore.getState().hydrated && !removedVictim) return false;
  const next = prev.filter((r) => r.id !== id);
  const applyRemovalEffects = (savedRecords: SleepRecord[]) => {
    const target = removedVictim;
    if (target) {
      const stateBefore = loadTravelState();
      const isNapTarget = target.kind === 'nap';
      const ledgerKey = isNapTarget ? `${target.date}|nap` : target.date;
      undoCounted = stateBefore.countedScores[ledgerKey] !== undefined;
      // F21：按剩余记录集合重算该日小睡最高分（无剩余则 null 清除键），消除删除高分小睡后仍残留旧高分
      const nextBucketScore = computeBucketScore(savedRecords, target.date, isNapTarget);
      const res = reconcileTravelKeys([
        { date: target.date, nap: isNapTarget, targetScore: nextBucketScore },
      ]);
      undoEnergyLost = res.energyLost;
      if (!isNapTarget) dropShadowEntry(target.date);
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
  applyRemovalEffects(sleepStore.getState().records);
  return true;
}

export function undoDeleteSleepRecord(): boolean {
  if (!guardChronotypeConsistent()) return false;
  const restored = sleepStore.getState().undoDeleted;
  if (!restored) return false;
  const stamped = stampNightDateSchema(restored);
  const merged = sortByDateDesc(mergeRecord(sleepStore.getState().records, stamped));
  const savedUndoCounted = undoCounted;
  const savedUndoEnergyLost = undoEnergyLost;
  const applyRestoreEffects = (savedRecords: SleepRecord[]) => {
    hapticConfirm();
    clearUndoState();
    if (savedUndoCounted) {
      const isNapTarget = stamped.kind === 'nap';
      const bucketScore = computeBucketScore(savedRecords, stamped.date, isNapTarget) ?? stamped.sleepScore;
      const prevPending = loadTravelState().pendingArrival;
      const after = restoreRecordScore(stamped.date, bucketScore, isNapTarget, savedUndoEnergyLost);
      if (after.pendingArrival && after.pendingArrival !== prevPending) {
        uiStore.setState({ pendingPostcardId: after.pendingArrival });
      }
    }
    showToast('已恢复这条记录');
  };
  skipNextPersist = false;
  const status = commitRecords(
    merged,
    (base) => mergeRecord(base, stamped),
    applyRestoreEffects,
    stamped.id,
  );
  if (status === 'failed') return false;
  if (status === 'queued') {
    showToast('本地数据正在加载，恢复操作已排队等待保存…');
    return false;
  }
  applyRestoreEffects(sleepStore.getState().records);
  return true;
}

export function replaceSleepRecords(next: SleepRecord[]): boolean {
  if (!sleepStore.getState().hydrated) {
    showToast('本地数据正在加载，请稍后再试');
    return false;
  }
  const stamped = next.map(stampNightDateSchema);
  const applyEffects = (persisted: SleepRecord[]) => {
    clearUndoState();
    sleepStore.setState({ chronotypeDesync: null });
    reconcileTravelOnBulkReplace();
    clearShadowOutcomes();
    pruneShadowEntries(new Set(nightsOnly(persisted).map((r) => r.date)));
  };
  skipNextPersist = false;
  const status = commitRecords(stamped, undefined, applyEffects);
  if (status !== 'persisted') return false;
  applyEffects(sleepStore.getState().records);
  return true;
}

/**
 * R3 / F03 / F18 原子作息切换：
 * - 将「记录重归类、个人档案 chronotype 持久化、旅行能量账本（按 ID 重链）与影子档案裁剪」视为整体操作；
 * - 若档案写盘失败后回滚记录本身也因持续存储故障失败（F18），绝不静默忽略：显式暴露 chronotypeDesync
 *   半提交状态、保持内存与磁盘真实内容一致、给出明确告警，并在下次可写切换时按真实口径无损自愈。
 */
export function switchChronotypeAtomic(nextChronotype: Chronotype): boolean {
  if (isStoragePersistFrozen()) return false;
  const prevProfileChronotype = (profileStore.getState().profile.chronotype ?? 'night') as Chronotype;
  const desync = sleepStore.getState().chronotypeDesync;
  if (!desync && nextChronotype === prevProfileChronotype) return true;
  if (!sleepStore.getState().hydrated) {
    showToast('本地数据正在加载，请稍后再切换作息类型');
    return false;
  }

  // 若上次切换发生回滚失败半提交，磁盘记录已处于 desync.recordsChronotype 口径
  const effectivePrevChronotype = desync ? desync.recordsChronotype : prevProfileChronotype;
  const prevRecords = sleepStore.getState().records;
  const reclassified =
    effectivePrevChronotype === nextChronotype
      ? prevRecords
      : reclassifyForChronotype(prevRecords, nextChronotype, effectivePrevChronotype).map(stampNightDateSchema);
  const changed = JSON.stringify(reclassified) !== JSON.stringify(prevRecords);

  if (changed) {
    skipNextPersist = false;
    const recStatus = commitRecords(reclassified);
    if (recStatus !== 'persisted') {
      return false;
    }
  }
  const savedAfterRecWrite = sleepStore.getState().records;

  const profileOk =
    nextChronotype === prevProfileChronotype
      ? true
      : updateProfile({ chronotype: nextChronotype });
  if (!profileOk) {
    if (changed) {
      skipNextPersist = false;
      const rbStatus = commitRecords(prevRecords);
      if (rbStatus !== 'persisted') {
        // F18：回滚同样失败——显式记录半提交恢复信息、保持内存与当前磁盘一致并明确告警
        sleepStore.setState({
          records: savedAfterRecWrite,
          chronotypeDesync: {
            recordsChronotype: nextChronotype,
            profileChronotype: prevProfileChronotype,
            prevRecordsSnapshot: desync ? desync.prevRecordsSnapshot : prevRecords,
          },
        });
        showToast('作息切换未完成且回滚失败：记录口径已变更但作息设置未写入，请清理存储空间后重试', 6000);
        return false;
      }
      sleepStore.setState({ chronotypeDesync: null });
    }
    return false;
  }

  const ledgerBefore = desync ? desync.prevRecordsSnapshot : prevRecords;
  const saved = sleepStore.getState().records;
  clearUndoState();
  sleepStore.setState({ chronotypeDesync: null });
  if (changed || desync) {
    relinkLedgerAfterReclassify(ledgerBefore, saved);
    pruneShadowEntries(new Set(nightsOnly(saved).map((r) => r.date)));
  }
  return true;
}

export async function importLegacyRecords(imported: SleepRecord[]): Promise<boolean> {
  if (!sleepStore.getState().hydrated) {
    showToast('本地数据正在加载，请稍后再导入');
    return false;
  }
  const chronotype = profileStore.getState().profile.chronotype ?? 'night';
  const currentCount = sleepStore.getState().records.length;
  const migratedImport = migrateRecordDatesToNightKey(imported, chronotype).records;
  const byNight = new Map<string, SleepRecord>();
  const napById = new Map<string, SleepRecord>();
  for (const r of migratedImport) {
    if (r.kind === 'nap') {
      napById.set(r.id, r);
      continue;
    }
    byNight.set(r.date, r);
  }
  // 防止小睡与夜睡撞同一 id
  const nightIds = new Set([...byNight.values()].map((r) => r.id));
  const naps = [...napById.values()].filter((r) => !nightIds.has(r.id));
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
    (mergedCount > 0
      ? `导入将替换当前的 ${currentCount} 条记录（共导入 ${sorted.length} 条，其中 ${mergedCount} 条重复已合并）。`
      : `导入将替换当前的 ${currentCount} 条记录（共导入 ${sorted.length} 条）。`) +
    '已解锁的旅行图鉴会保留，未出发的旧梦境能量与贡献账将重置归零，继续？';
  const confirmed = await confirmDialog({
    title: '确认导入记录',
    message: confirmMsg,
    confirmText: '覆盖导入',
    danger: true,
  });
  if (!confirmed) return false;

  const { rescoreRecords, markScoreSchemaDone } = await import('../utils/scoreMigration');
  const rescored = rescoreRecords(sorted, chronotype).map(stampNightDateSchema);
  const applyEffects = (persisted: SleepRecord[]) => {
    markRecordDateMigrationDone();
    markScoreSchemaDone();
    clearUndoState();
    sleepStore.setState({ chronotypeDesync: null });
    reconcileTravelOnBulkReplace();
    clearShadowOutcomes();
    pruneShadowEntries(new Set(nightsOnly(persisted).map((r) => r.date)));
    showToast(
      mergedCount > 0
        ? `已导入 ${persisted.length} 条记录（合并 ${mergedCount} 条重复）`
        : `已成功导入 ${persisted.length} 条睡眠记录`,
    );
  };
  skipNextPersist = false;
  const status = commitRecords(rescored, undefined, applyEffects);
  if (status !== 'persisted') return false;
  applyEffects(sleepStore.getState().records);
  return true;
}

export async function resetToDemoData(): Promise<boolean> {
  if (!sleepStore.getState().hydrated) {
    showToast('本地数据正在加载，请稍后再试');
    return false;
  }
  const currentCount = sleepStore.getState().records.length;
  const confirmed = await confirmDialog({
    title: '恢复示例数据',
    message: `将用 7 天演示数据替换当前全部 ${currentCount} 条真实记录（不可恢复）。已解锁的旅行图鉴会保留，未出发的旧梦境能量与贡献账将重置归零，继续？`,
    confirmText: '确认替换',
    danger: true,
  });
  if (!confirmed) return false;
  const { markScoreSchemaDone } = await import('../utils/scoreMigration');
  const initial = getInitialSleepLogs().map(stampNightDateSchema);
  const applyEffects = (persisted: SleepRecord[]) => {
    markRecordDateMigrationDone();
    markScoreSchemaDone();
    clearUndoState();
    sleepStore.setState({ chronotypeDesync: null });
    reconcileTravelOnBulkReplace();
    clearShadowOutcomes();
    pruneShadowEntries(new Set(nightsOnly(persisted).map((r) => r.date)));
    showToast('已载入 7 天演示数据（原记录已被替换）');
  };
  skipNextPersist = false;
  const status = commitRecords(initial, undefined, applyEffects);
  if (status !== 'persisted') return false;
  applyEffects(sleepStore.getState().records);
  return true;
}
