/**
 * 记录日期口径迁移（第 51 轮）：夜睡记录从"醒来那天"整体切换到
 * "夜归属"（放下手机那晚，nightKey 规则）。真机 10-15 实证：凌晨
 * 00:36 放下的觉挂到 10-15，用户视作"昨晚的分数跑到今天"。
 *
 * 迁移规则（旧 date = 醒来日，按就寝/醒来时刻的相对位置反推 bed 所在日）：
 *  - kind=nap：小睡 date=当天，两侧口径一致，不动
 *  - 白天作息（chronotype='day'）：自然日口径两侧一致，不动
 *  - 夜/不规律作息，按 HH:MM 相对位置分三类：
 *      bed ≥12:00（昨晚放下）            → bed 日 = 旧−1 → 新键 = 旧−1
 *      bed <12:00 且 wake > bed（晨醒）   → bed 日 = 旧   → 新键 = 旧−1
 *      bed <12:00 且 wake ≤ bed（凌晨睡到次日凌晨的跨午夜短觉）
 *                                        → bed 日 = 旧−1 → 新键 = 旧−2
 *    规则与 nightKeyOfBed 对旧口径的逆运算完全一致（黄金样本 m3000 即 −2 例）。
 *
 * 幂等由标记保证（somnacare_record_date_schema）——规则本身不幂等，
 * 绝不能在没有标记的情况下重复执行。
 */
import type { SleepRecord } from '../../../shared/types/sleep';

export const MIGRATION_KEY = 'somnacare_record_date_schema';
const CURRENT = 'night-v1' as const;

export function recordDateMigrationDone(): boolean {
  try { return localStorage.getItem(MIGRATION_KEY) === CURRENT; } catch { return false; }
}

export function markRecordDateMigrationDone(): boolean {
  try {
    localStorage.setItem(MIGRATION_KEY, CURRENT);
    return true;
  } catch {
    return false;
  }
}

/** 为已是夜归属口径的记录打上自描述版本标记（幂等），确保与记录本身在同一写入中原子落盘 */
export function stampNightDateSchema(record: SleepRecord): SleepRecord {
  return record.dateSchema === CURRENT ? record : { ...record, dateSchema: CURRENT };
}

/**
 * 旧口径（date=醒日）→ 夜归属键的位移天数（第 90 轮 §2.3：记录与影子档案
 * 必须共用同一判据——此前影子路径留了旧规则，"白天睡下、当天醒"的人群
 * 记录迁对、影子迁错，差一天）。
 *   当天醒（wake>bed，床=醒日）：床≥12 → 0；床<12 → 1（凌晨归前夜）
 *   跨午夜（wake<bed，床=醒日-1）：床≥12 → 1；床<12 → 2
 */
export function migrationShiftDays(bedMin: number, wakeMin: number): number {
  if (wakeMin > bedMin) return bedMin >= 12 * 60 ? 0 : 1;
  return bedMin >= 12 * 60 ? 1 : 2;
}

export function migrateRecordDatesToNightKey(
  records: SleepRecord[],
  chronotype: 'night' | 'day' | 'irregular' = 'night',
): { records: SleepRecord[]; changed: number } {
  let changed = 0;
  const out = records.map((r) => {
    // 原子自描述幂等：单条记录已携带 dateSchema='night-v1'，即使外部标记键丢失也绝不二次迁移
    if (r.dateSchema === CURRENT) return r;
    if (r.kind === 'nap') return { ...r, dateSchema: CURRENT };
    if (chronotype === 'day') return { ...r, dateSchema: CURRENT }; // 自然日口径，两侧一致
    const [bH, bM] = r.bedtime.split(':').map(Number);
    const [wH, wM] = r.wakeTime.split(':').map(Number);
    if (![bH, bM, wH, wM].every(Number.isFinite)) return { ...r, dateSchema: CURRENT };
    const bedMin = bH * 60 + bM;
    const wakeMin = wH * 60 + wM;
    // 与 nightKeyOfBed 全组合对齐（第 88 轮 D12；规则提取为共用函数见
    // migrationShiftDays——影子档案路径必须调用同一个，别再各写一份）
    const shift = migrationShiftDays(bedMin, wakeMin);
    const [y, mo, da] = r.date.split('-').map(Number);
    if (![y, mo, da].every(Number.isFinite)) return { ...r, dateSchema: CURRENT };
    const d = new Date(y, mo - 1, da - shift);
    const next = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (next === r.date) return { ...r, dateSchema: CURRENT };
    changed++;
    return { ...r, date: next, dateSchema: CURRENT };
  });
  // 重排保持"records[0]=最近一晚"的降序契约
  out.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  return { records: out, changed };
}

/**
 * 纯迁移计算（不写任何 localStorage）：返回迁移后记录、是否发生日期变更以及是否需要写完成标记与迁影子档案。
 * 调用方必须在记录落盘成功后再调用 `migrateShadowDateKeys()` 与 `markRecordDateMigrationDone()`，
 * 且记录与影子条目本身均携带 `dateSchema: 'night-v1'`，即使标记写入失败冷重启也绝不二次偏移。
 */
export function maybeMigrateRecordDatesWithInfo(
  records: SleepRecord[],
  chronotype: 'night' | 'day' | 'irregular' = 'night',
): { records: SleepRecord[]; changed: boolean; needsMark: boolean; migrationChronotype?: 'night' | 'day' | 'irregular' } {
  if (recordDateMigrationDone()) {
    return { records, changed: false, needsMark: false };
  }
  const { records: migrated, changed } = migrateRecordDatesToNightKey(records, chronotype);
  return { records: migrated, changed: changed > 0, needsMark: true, migrationChronotype: chronotype };
}

/** App 加载入口（兼容旧调用点）：未迁移则迁移并写标记 */
export function maybeMigrateRecordDates(
  records: SleepRecord[],
  chronotype: 'night' | 'day' | 'irregular' = 'night',
): SleepRecord[] {
  const res = maybeMigrateRecordDatesWithInfo(records, chronotype);
  if (res.needsMark) {
    migrateShadowDateKeys(chronotype);
    markRecordDateMigrationDone();
  }
  return res.records;
}

/** 影子档案 date 迁移：条目键同为旧口径"目标夜"，随迁同规则；
 *  每条迁移后携带 dateSchema='night-v1'，天然幂等，不会因外部标记丢失而二次偏移。
 *  返回是否成功完成（无须改动或成功写盘返回 true；写盘抛错返回 false，供调用方保留迁移重试机会）。 */
export function migrateShadowDateKeys(chronotype: 'night' | 'day' | 'irregular'): boolean {
  try {
    const raw = localStorage.getItem('somnacare_model_shadow');
    if (!raw) return true;
    const parsed = JSON.parse(raw);
    const entries: any[] | null = Array.isArray(parsed)
      ? parsed
      : (parsed && Array.isArray(parsed.entries) ? parsed.entries : null);
    if (!entries) return true;
    let changed = 0;
    const mapped = entries.map((e: any) => {
      if (!e || typeof e !== 'object') return e;
      if (e.dateSchema === CURRENT) return e;
      if (e.kind === 'nap' || chronotype === 'day') {
        changed++;
        return { ...e, dateSchema: CURRENT };
      }
      const wake = e?.outcome?.wake ?? e?.model?.wake ?? e?.heuristic?.wake;
      const bed = e?.outcome?.bed ?? e?.model?.bed ?? e?.heuristic?.bed;
      if (typeof wake !== 'string' || typeof bed !== 'string') {
        changed++;
        return { ...e, dateSchema: CURRENT };
      }
      const [bH, bM] = bed.split(':').map(Number);
      const [wH, wM] = wake.split(':').map(Number);
      if (![bH, bM, wH, wM].every(Number.isFinite)) {
        changed++;
        return { ...e, dateSchema: CURRENT };
      }
      const bedMin = bH * 60 + bM;
      const wakeMin = wH * 60 + wM;
      const shift = migrationShiftDays(bedMin, wakeMin);   // 与记录路径同判据（第 90 轮 §2.3）
      const [y, mo, da] = String(e?.date ?? '').split('-').map(Number);
      if (![y, mo, da].every(Number.isFinite)) {
        changed++;
        return { ...e, dateSchema: CURRENT };
      }
      const d = new Date(y, mo - 1, da - shift);
      changed++;
      return {
        ...e,
        date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
        dateSchema: CURRENT,
      };
    });
    if (changed > 0) {
      const next = Array.isArray(parsed) ? mapped : { ...parsed, entries: mapped };
      localStorage.setItem('somnacare_model_shadow', JSON.stringify(next));
    }
    return true;
  } catch {
    return false;
  }
}
