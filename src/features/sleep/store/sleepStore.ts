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
const CORRUPTED_BACKUP_KEY = 'somnacare_sleep_records_backup_corrupted';
/** 与全量备份解析上限一致（单一规则）：常规保存绝不静默截断用户历史记录 */
export const MAX_SLEEP_RECORDS = 50000;

/** 仅在写入核心睡眠记录触发存储配额异常时优先回收的可再生临时缓存键（绝不触碰用户历史或损坏备份） */
const REGENERABLE_CACHE_KEYS = [
  'somnacare_analysis_v1',
  'somnacare_usage_days',
  'somnacare_pet_say_llm',
  'somnacare_pet_say_fail',
  'somnacare_pet_mom_regen_at',
] as const;

export interface RecordsLoadFault {
  kind: 'corrupted' | 'partial-invalid' | 'read-error';
  backupSaved: boolean;
  invalidCount?: number;
  message: string;
}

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
  /** 读取异常或原始记录损坏时的独立只读保护状态：非空时禁止所有常规写入与排队回放，确保原盘逐字节保留 */
  loadFault: RecordsLoadFault | null;
  /** 最近一次写入因本地存储空间不足失败（且清理可再生缓存后仍不足），供数据页展示显式备份/清理入口 */
  lastWriteQuotaError: boolean;
}

export const sleepStore = createStore<SleepState>({
  records: [],
  hydrated: false,
  undoDeleted: null,
  pondCelebrateCount: 0,
  chronotypeDesync: null,
  loadFault: null,
  lastWriteQuotaError: false,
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
  | { ok: false; reason?: 'frozen' | 'readonly' | 'over-limit' | 'quota' | 'error' };

function isQuotaExceededError(err: unknown): boolean {
  if (!err) return false;
  if (typeof DOMException !== 'undefined' && err instanceof DOMException) {
    if (
      err.name === 'QuotaExceededError' ||
      err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      err.code === 22 ||
      err.code === 1014
    ) {
      return true;
    }
  }
  const name = typeof (err as { name?: unknown }).name === 'string' ? (err as { name: string }).name : '';
  const msg = err instanceof Error ? err.message : String(err);
  return /QuotaExceeded|NS_ERROR_DOM_QUOTA_REACHED|\bquota\b/i.test(`${name} ${msg}`);
}

function reclaimRegenerableCaches(): number {
  let freed = 0;
  for (const key of REGENERABLE_CACHE_KEYS) {
    try {
      if (localStorage.getItem(key) !== null) {
        localStorage.removeItem(key);
        freed++;
      }
    } catch {
      /* ignore individual cache key failure */
    }
  }
  return freed;
}

function guardRecordsWritable(): boolean {
  if (sleepStore.getState().loadFault === null) return true;
  showToast('本地记录处于只读保护模式（原数据尚未恢复），暂不可保存；请前往【偏好 → 数据备份】导出原始数据或重试', 6000);
  return false;
}

function persistRecordsList(
  list: SleepRecord[],
  mustContainId?: string,
  opts?: { bypassPartialInvalidGuard?: boolean },
): PersistResult {
  if (isStoragePersistFrozen()) {
    return { ok: false, reason: 'frozen' };
  }
  const allowPartialClean =
    opts?.bypassPartialInvalidGuard === true && sleepStore.getState().loadFault?.kind === 'partial-invalid';
  if (!allowPartialClean && !guardRecordsWritable()) {
    return { ok: false, reason: 'readonly' };
  }
  const sortedList = sortByDateDesc(list);
  if (sortedList.length > MAX_SLEEP_RECORDS) {
    showToast(`记录条数超过上限（${MAX_SLEEP_RECORDS} 条），未能保存，请先导出备份并手动清理较早记录`, 6000);
    return { ok: false, reason: 'over-limit' };
  }
  if (mustContainId && !sortedList.some((r) => r.id === mustContainId)) {
    return { ok: false, reason: 'error' };
  }
  const payload = JSON.stringify(sortedList);
  try {
    localStorage.setItem(RECORDS_KEY, payload);
    if (sleepStore.getState().lastWriteQuotaError) {
      sleepStore.setState({ lastWriteQuotaError: false });
    }
    return { ok: true, saved: sortedList, trimmed: false };
  } catch (e) {
    if (!isQuotaExceededError(e)) {
      console.warn('[storage] 记录写入失败（非配额异常，已保留原数据不裁剪）', e);
      showToast('本地存储写入失败，原记录已保留，请稍后重试', 6000);
      return { ok: false, reason: 'error' };
    }
    // 仅在确认为配额不足时尝试回收可再生临时缓存并重存完整列表；绝不未经用户确认自动裁剪历史记录
    const freed = reclaimRegenerableCaches();
    if (freed > 0) {
      try {
        localStorage.setItem(RECORDS_KEY, payload);
        if (sleepStore.getState().lastWriteQuotaError) {
          sleepStore.setState({ lastWriteQuotaError: false });
        }
        showToast('存储紧张：已自动清理临时缓存并完整保存睡眠记录', 4500);
        return { ok: true, saved: sortedList, trimmed: false };
      } catch (e2) {
        console.warn('[storage] 清理临时缓存后仍配额不足（保留原数据不裁剪）', e2);
      }
    } else {
      console.warn('[storage] 本地存储配额不足（保留原数据不裁剪）', e);
    }
    sleepStore.setState({ lastWriteQuotaError: true });
    showToast('本地存储空间不足，写入失败，原记录已完整保留；请前往【数据备份】导出备份后再清理空间', 6000);
    return { ok: false, reason: 'quota' };
  }
}

function commitRecords(
  next: SleepRecord[],
  deferredOp?: (base: SleepRecord[]) => SleepRecord[],
  onPersisted?: (saved: SleepRecord[]) => void,
  mustContainId?: string,
): CommitStatus {
  if (isStoragePersistFrozen()) return 'failed';
  if (!guardRecordsWritable()) return 'failed';
  if (!sleepStore.getState().hydrated) {
    // 尚未水合时只排队等待回放落盘，不提前宣称已持久化，避免磁盘写失败造成内存/磁盘分裂与假成功
    preHydrateOps.push({ apply: deferredOp ?? (() => next), mustContainId, onPersisted });
    return 'queued';
  }
  const prev = sleepStore.getState().records;
  if (skipNextPersist) {
    skipNextPersist = false;
    const sorted = sortByDateDesc(next);
    if (sorted.length > MAX_SLEEP_RECORDS) {
      showToast(`记录条数超过上限（${MAX_SLEEP_RECORDS} 条），未能保存，请先导出备份并手动清理较早记录`, 6000);
      return 'failed';
    }
    sleepStore.setState({ records: sorted });
    return 'persisted';
  }
  const res = persistRecordsList(next, mustContainId);
  if (!res.ok) {
    // 写盘失败时保持原内存态，保证页面与磁盘一致，避免假成功
    sleepStore.setState({ records: prev });
    return 'failed';
  }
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
    if (r.corrupted) {
      const backupSaved = !!r.corruptedBackupSaved;
      const baseMsg = backupSaved
        ? '检测到本地记录格式异常，原始数据已保留并另存备份；已进入只读保护模式'
        : '检测到本地记录格式异常（未能另存备份），已进入只读保护模式以保留原磁盘数据';
      skipNextPersist = true;
      sleepStore.setState({
        records: [],
        hydrated: true,
        loadFault: { kind: 'corrupted', backupSaved, invalidCount: r.invalidCount, message: baseMsg },
      });
      showToast(
        pending.length > 0
          ? `${baseMsg}，启动期间的待保存操作已取消以防覆盖原数据`
          : `${baseMsg}；可前往【偏好 → 数据备份】导出原始数据或重试`,
        6500,
      );
      return;
    }

    if (r.partialInvalid) {
      const backupSaved = !!r.corruptedBackupSaved;
      const invalidCount = r.invalidCount ?? 1;
      const baseMsg = backupSaved
        ? `检测到 ${invalidCount} 条睡眠记录格式异常，原始数据已保留并另存备份；确认清理前已暂停覆写原盘`
        : `检测到 ${invalidCount} 条睡眠记录格式异常（未能另存备份），确认清理前已暂停覆写原盘`;
      skipNextPersist = true;
      sleepStore.setState({
        records: r.records,
        hydrated: true,
        loadFault: { kind: 'partial-invalid', backupSaved, invalidCount, message: baseMsg },
      });
      showToast(
        pending.length > 0
          ? `${baseMsg}，启动期间的待保存操作已取消以防丢失原始异常行`
          : `${baseMsg}；可前往【偏好 → 数据备份】导出原始数据或确认清理`,
        6500,
      );
      return;
    }

    // 正常读盘后先解除只读故障状态，再执行后续迁移落盘或启动期排队回放
    if (sleepStore.getState().loadFault !== null) {
      sleepStore.setState({ loadFault: null });
    }
    let finalRecords = r.records;
    if (pending.length > 0) {
      for (const op of pending) {
        finalRecords = sortByDateDesc(op.apply(finalRecords));
      }
    }
    if (r.needsPersist || pending.length > 0) skipNextPersist = false;
    if (r.skipFirstPersist && pending.length === 0) skipNextPersist = true;
    const markMigrationsAfterPersist = async () => {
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
    if (r.needsPersist || pending.length > 0) {
      const res = persistRecordsList(finalRecords);
      if (res.ok) {
        sleepStore.setState({ records: res.saved, hydrated: true, loadFault: null });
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
        sleepStore.setState({ records: r.records, hydrated: true, loadFault: null });
      }
    } else {
      sleepStore.setState({ records: finalRecords, hydrated: true, loadFault: null });
      await markMigrationsAfterPersist();
    }
  } catch (e) {
    console.error('[hydrate] 补水失败：', e);
    // 补水本身异常时进入独立只读保护态，绝不用空数组或后续保存覆写原磁盘数据
    const hadPending = preHydrateOps.length > 0;
    preHydrateOps = [];
    skipNextPersist = true;
    const msg = '本地记录读取失败，已进入只读保护模式（不会覆盖原数据）；请稍后重试或前往【数据备份】处理';
    sleepStore.setState({
      records: [],
      hydrated: true,
      loadFault: { kind: 'read-error', backupSaved: false, message: msg },
    });
    showToast(hadPending ? `${msg}，启动期间的待保存操作已取消` : msg, 6500);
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

/** 显式重试加载本地记录（用于只读保护模式下恢复可读状态） */
export async function retryHydrateSleepStore(): Promise<boolean> {
  const mod = await import('../utils/recordsHydrate');
  mod.resetRecordsHydrateCache();
  await hydrateSleepStore();
  const recovered = sleepStore.getState().loadFault === null;
  if (recovered) {
    showToast(`已重新加载本地睡眠记录（共 ${sleepStore.getState().records.length} 条）`);
  }
  return recovered;
}

/** D1 + R02：用户显式确认清理混合数据中的异常行（先复用正常启动的日期迁移与 v2 重打分管线，落盘成功后再落标、迁影子档案、解除只读并移除临时副本） */
export async function confirmCleanInvalidSleepRecords(): Promise<boolean> {
  const st = sleepStore.getState();
  if (st.loadFault?.kind !== 'partial-invalid') return false;
  const hydrateMod = await import('../utils/recordsHydrate');
  const prepared = await hydrateMod.prepareRecordsForCommit(st.records);
  const res = persistRecordsList(prepared.records, undefined, { bypassPartialInvalidGuard: true });
  if (!res.ok) return false;
  skipNextPersist = false;
  if (prepared.needsDateMigrationMark) {
    const shadowOk = migrateShadowDateKeys(prepared.migrationChronotype);
    if (shadowOk) markRecordDateMigrationDone();
  }
  if (prepared.needsScoreMigrationMark) {
    const { markScoreSchemaDone } = await import('../utils/scoreMigration');
    markScoreSchemaDone();
  }
  try {
    localStorage.removeItem(CORRUPTED_BACKUP_KEY);
  } catch {
    /* 清理临时副本失败不回滚已成功提交的有效记录 */
  }
  hydrateMod.resetRecordsHydrateCache();
  sleepStore.setState({ records: res.saved, loadFault: null });
  showToast(`已清理异常行并保留 ${res.saved.length} 条有效睡眠记录`);
  return true;
}

/** 读取未修改的原始睡眠记录字符串（优先主存储键，其次损坏副本键），供用户导出抢救 */
export function readRawSleepRecordsForRecovery(): { sourceKey: string; raw: string } | null {
  try {
    const primary = localStorage.getItem(RECORDS_KEY);
    if (primary !== null) return { sourceKey: RECORDS_KEY, raw: primary };
  } catch {
    /* fall through to backup key */
  }
  try {
    const backup = localStorage.getItem(CORRUPTED_BACKUP_KEY);
    if (backup !== null) return { sourceKey: CORRUPTED_BACKUP_KEY, raw: backup };
  } catch {
    /* ignore */
  }
  return null;
}

export interface PruneRecordsPreview {
  totalCount: number;
  keepCount: number;
  removeCount: number;
  oldestRemovedDate: string | null;
  newestRemovedDate: string | null;
}

/** 预览保留最近 keepCount 条记录时将受影响的旧记录条数与日期范围（纯计算，不改动数据） */
export function previewPruneOldestRecords(
  keepCount: number,
  records: SleepRecord[] = sleepStore.getState().records,
): PruneRecordsPreview {
  const sorted = sortByDateDesc(records);
  const safeKeep = Math.max(0, Math.min(sorted.length, Math.floor(keepCount)));
  const removed = sorted.slice(safeKeep);
  if (removed.length === 0) {
    return {
      totalCount: sorted.length,
      keepCount: sorted.length,
      removeCount: 0,
      oldestRemovedDate: null,
      newestRemovedDate: null,
    };
  }
  return {
    totalCount: sorted.length,
    keepCount: safeKeep,
    removeCount: removed.length,
    oldestRemovedDate: removed[removed.length - 1].date,
    newestRemovedDate: removed[0].date,
  };
}

/** 在明确展示受影响条数与日期范围并经用户确认后，按需清理最早记录以释放本地存储空间 */
export async function pruneOldestRecordsWithConfirm(keepCount: number): Promise<boolean> {
  if (!sleepStore.getState().hydrated) {
    showToast('本地数据正在加载，请稍后再试');
    return false;
  }
  if (!guardRecordsWritable() || !guardChronotypeConsistent()) return false;
  const sorted = sortByDateDesc(sleepStore.getState().records);
  const preview = previewPruneOldestRecords(keepCount, sorted);
  if (preview.removeCount <= 0) {
    showToast('当前记录数量未超出保留目标，无需清理');
    return false;
  }
  const rangeText =
    preview.oldestRemovedDate && preview.newestRemovedDate
      ? preview.oldestRemovedDate === preview.newestRemovedDate
        ? preview.oldestRemovedDate
        : `${preview.oldestRemovedDate} 至 ${preview.newestRemovedDate}`
      : '未知日期范围';
  const confirmed = await confirmDialog({
    title: '确认清理较早睡眠记录',
    message:
      `将永久移除最早 ${preview.removeCount} 条记录（${rangeText}），保留最近 ${preview.keepCount} 条记录。` +
      '建议先导出全量 JSON 备份再继续，确定清理？',
    confirmText: '确认清理',
    danger: true,
  });
  if (!confirmed) return false;

  const kept = sorted.slice(0, preview.keepCount);
  skipNextPersist = false;
  const status = commitRecords(kept);
  if (status !== 'persisted') return false;
  clearUndoState();
  pruneShadowEntries(new Set(nightsOnly(kept).map((r) => r.date)));
  showToast(`已清理最早 ${preview.removeCount} 条记录，当前保留最近 ${kept.length} 条`);
  return true;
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
  if (!guardRecordsWritable()) return false;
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
  if (!guardRecordsWritable()) return false;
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
  if (!guardRecordsWritable()) return false;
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
  if (!guardRecordsWritable()) return false;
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
