/**
 * 全量备份（schema 3，向后无损兼容 schema 2 与旧版 records-only）：
 *
 * - 延续全部安全红线：API 密钥、HF Token、customBaseUrl 永不导出、导入永不覆盖本机值；
 * - 新增可扩展 `slices` 容器，对接 `shared/storage/registry.ts`：任何新业务域
 *   调用 registerBackupSlice 即可自动纳入导出、恢复与失败原子回滚；
 * - 保留顶层字段（records / profile / travel / moments / chat / petPrefs）与 schema 2
 *   形状对齐，老备份文件通过 migrateV2ToV3 无缝迁移导入。
 */
import {
  recordDateMigrationDone,
  markRecordDateMigrationDone,
  migrateRecordDatesToNightKey,
  stampNightDateSchema,
  MIGRATION_KEY,
} from '../../features/sleep/utils/recordDateMigration';
import { inspectSleepRecordsList } from '../../features/sleep/utils/recordSanitize';
import type { SleepRecord } from '../types/sleep';
import { listBackupSlices, type BackupSliceImportOptions } from './registry';
import { markPostRestoreNativeSync } from './persistGuard';

export const BACKUP_SCHEMA = 3;
export const SUPPORTED_FULL_SCHEMAS = [2, 3] as const;

export interface FullBackup {
  app: 'somnacare';
  schema: number;
  /** 仅在运行期经 migrateV2ToV3 升迁时附带，记录原始低版本号供恢复期判断是否需重置评分迁移标记 */
  migratedFromSchema?: number;
  exportedAt: string;
  /** 第 51 轮夜归属口径标记：导出时 records 已迁移则带 'night-v1' */
  dateSchema?: string;
  records: unknown[];
  profile: Record<string, unknown> | null;
  travel: Record<string, unknown> | null;
  moments?: unknown[];
  chat?: unknown;
  petPrefs: { skin?: string; bubbleEvery?: number; enabled?: boolean };
  /** schema 3 起：可扩展注册表切片（如 careNotifications、未来的 CBT-I 进度、自定义标签等） */
  slices?: Record<string, unknown>;
  /** D2：部分备份中因读取或导出异常而被省略的模块标识，恢复时严格跳过以保护目标设备已有数据 */
  omittedModules?: string[];
  /** R09：导出时若跳过格式异常的睡眠记录行，随文件记录过滤汇总供恢复侧如实提示 */
  recordsExportSummary?: {
    rawCount: number;
    validCount: number;
    skippedInvalidCount: number;
  };
}

const KEYS = {
  records: 'somnacare_sleep_records',
  profile: 'somnacare_user_profile',
  travel: 'somnacare_travel_state',
  moments: 'somnacare_pet_moments',
  chat: 'somnacare_chat_history',
  skin: 'somnacare_pet_skin',
  bubble: 'somnacare_pet_bubble_every',
  petEnabled: 'somnacare_pet_enabled',
} as const;

/** 这些字段属于"数据去向"类凭据，永不进备份文件，导入后保留本机值。 */
const SENSITIVE_PROFILE_KEYS = ['deepseekApiKey', 'customApiKey', 'customBaseUrl'];

/**
 * 导入白名单（复审 V13）：profile / aiConfig 只接受下列已知字段。
 * 与 UserProfile / CustomAIConfig 保持双向一致（由 tests/unit/backup.test.ts 守卫）。
 */
const PROFILE_FIELDS = [
  'name', 'age', 'targetBedtime', 'targetWakeTime', 'targetDurationHours',
  'smartAlarmEnabled', 'smartWakeWindowMinutes', 'soundDetectionSensitivity',
  'themeColor', 'brightnessLevel', 'warmthFilter', 'eyeCare', 'chronotype',
  'bedtimeReminderEnabled',
  'alarms', 'sleepRecordMode', 'ambientLightEnabled', 'hapticsEnabled', 'hapticStrength', 'monumentSoundEnabled', 'aiConfig',
] as const;
const AI_CONFIG_FIELDS = [
  'provider', 'deepseekApiKey', 'deepseekModel', 'customBaseUrl',
  'customApiKey', 'customModelName', 'systemPersona',
] as const;

export interface BackupIssue {
  scope: 'core' | 'secondary' | 'slice';
  key: string;
  label: string;
  status: 'read-error' | 'corrupted' | 'export-error';
  detail?: string;
}

export interface FullBackupBuildResult {
  /** complete: 全部可读域完整导出；partial: 核心睡眠记录完整（或已跳过异常行）但存在异常项；failed: 核心记录读取失败或全部无效 */
  status: 'complete' | 'partial' | 'failed';
  backup: FullBackup | null;
  issues: BackupIssue[];
  affectedModules: string[];
  /** R09：核心睡眠记录原始条数、有效导出条数与跳过异常条数 */
  recordsSummary: {
    rawCount: number;
    validCount: number;
    skippedInvalidCount: number;
  };
  /** D2 + R09：因读取/导出失败而被整体省略的模块中文名（不含仅过滤异常行的睡眠记录） */
  omittedModuleLabels: string[];
}

const SLICE_LABELS: Record<string, string> = {
  careNotifications: '关怀通知设置',
  intervention: '睡前仪式进度',
  petStimulusGuard: '深夜刷屏提醒',
  adSkip: '开屏跳过白名单',
  music_extension: '自由音乐扩展',
};

const CORE_MODULE_LABELS: Record<string, string> = {
  profile: '个人档案',
  travel: '旅行图鉴',
  moments: '桌宠朋友圈',
  chat: 'AI 聊天记录',
  petPrefs: '桌宠偏好',
};

/** 将部分备份 omittedModules 标识列表转为可读中文模块名 */
export function formatOmittedModuleLabels(omittedModules?: readonly string[]): string[] {
  if (!Array.isArray(omittedModules) || omittedModules.length === 0) return [];
  const labels: string[] = [];
  for (const id of omittedModules) {
    if (typeof id !== 'string' || !id) continue;
    if (id.startsWith('slice:')) {
      const sid = id.slice(6);
      labels.push(SLICE_LABELS[sid] ?? sid);
    } else {
      labels.push(CORE_MODULE_LABELS[id] ?? id);
    }
  }
  return Array.from(new Set(labels));
}

type StrictJsonRead =
  | { status: 'missing' }
  | { status: 'ok'; value: unknown }
  | { status: 'read-error'; detail: string }
  | { status: 'corrupted'; detail: string };

type StrictRawRead =
  | { status: 'missing' }
  | { status: 'ok'; value: string }
  | { status: 'read-error'; detail: string };

function readRawStrict(key: string): StrictRawRead {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return { status: 'missing' };
    return { status: 'ok', value: raw };
  } catch (err) {
    return { status: 'read-error', detail: err instanceof Error ? err.message : String(err) };
  }
}

function readJsonStrict(key: string): StrictJsonRead {
  const rawRes = readRawStrict(key);
  if (rawRes.status !== 'ok') return rawRes;
  if (!rawRes.value.trim()) {
    return { status: 'corrupted', detail: 'empty-json' };
  }
  try {
    return { status: 'ok', value: JSON.parse(rawRes.value) };
  } catch (err) {
    return { status: 'corrupted', detail: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * 构建全量备份并返回完整性报告：
 * - 严格区分首次使用（key 不存在）、存储读取失败与 JSON/结构损坏；
 * - 核心睡眠记录读取失败或格式损坏时直接返回 status='failed' 且 backup=null，绝不静默产出空记录备份；
 * - 次要业务域或扩展切片异常时如实记录到 issues / affectedModules 并标为 status='partial'。
 */
export function buildFullBackupWithReport(): FullBackupBuildResult {
  const issues: BackupIssue[] = [];
  const omittedModules: string[] = [];

  // 1) 核心睡眠记录：与加载/恢复共享同一清洗校验口径（D1），异常或全无效必须中止导出
  const recordsRead = readJsonStrict(KEYS.records);
  let records: unknown[] = [];
  let recordsSummary = { rawCount: 0, validCount: 0, skippedInvalidCount: 0 };
  if (recordsRead.status === 'read-error' || recordsRead.status === 'corrupted') {
    issues.push({
      scope: 'core',
      key: KEYS.records,
      label: '睡眠记录',
      status: recordsRead.status,
      detail: recordsRead.detail,
    });
    return {
      status: 'failed',
      backup: null,
      issues,
      affectedModules: ['睡眠记录'],
      recordsSummary,
      omittedModuleLabels: [],
    };
  }
  if (recordsRead.status === 'ok') {
    if (!Array.isArray(recordsRead.value)) {
      issues.push({
        scope: 'core',
        key: KEYS.records,
        label: '睡眠记录',
        status: 'corrupted',
        detail: 'records-not-array',
      });
      return {
        status: 'failed',
        backup: null,
        issues,
        affectedModules: ['睡眠记录'],
        recordsSummary,
        omittedModuleLabels: [],
      };
    }
    const inspected = inspectSleepRecordsList(recordsRead.value);
    recordsSummary = {
      rawCount: inspected.rawCount,
      validCount: inspected.validCount,
      skippedInvalidCount: inspected.invalidCount,
    };
    if (inspected.allInvalid) {
      issues.push({
        scope: 'core',
        key: KEYS.records,
        label: '睡眠记录',
        status: 'corrupted',
        detail: 'all-records-invalid',
      });
      return {
        status: 'failed',
        backup: null,
        issues,
        affectedModules: ['睡眠记录'],
        recordsSummary,
        omittedModuleLabels: [],
      };
    }
    if (inspected.partialInvalid) {
      issues.push({
        scope: 'core',
        key: KEYS.records,
        label: '睡眠记录（含异常条目）',
        status: 'corrupted',
        detail: `partial-invalid:${inspected.invalidCount}`,
      });
      records = inspected.validRecords;
    } else {
      records = recordsRead.value;
    }
  }

  // 2) 次要业务域：区分首次未配置 / 合法空数组 vs 读取失败/损坏（D2：读取失败绝不编码成空数组覆盖目标端）
  let profile: Record<string, unknown> | null = null;
  const profileRead = readJsonStrict(KEYS.profile);
  if (profileRead.status === 'ok') {
    if (profileRead.value && typeof profileRead.value === 'object' && !Array.isArray(profileRead.value)) {
      profile = JSON.parse(JSON.stringify(profileRead.value)) as Record<string, unknown>;
      const ai = (profile as Record<string, any>).aiConfig;
      if (ai && typeof ai === 'object') {
        for (const k of SENSITIVE_PROFILE_KEYS) delete ai[k];
      }
    } else {
      omittedModules.push('profile');
      issues.push({ scope: 'secondary', key: KEYS.profile, label: '个人档案', status: 'corrupted', detail: 'profile-not-object' });
    }
  } else if (profileRead.status === 'read-error' || profileRead.status === 'corrupted') {
    omittedModules.push('profile');
    issues.push({ scope: 'secondary', key: KEYS.profile, label: '个人档案', status: profileRead.status, detail: profileRead.detail });
  }

  let travel: Record<string, unknown> | null = null;
  const travelRead = readJsonStrict(KEYS.travel);
  if (travelRead.status === 'ok') {
    if (travelRead.value && typeof travelRead.value === 'object' && !Array.isArray(travelRead.value)) {
      travel = travelRead.value as Record<string, unknown>;
    } else {
      omittedModules.push('travel');
      issues.push({ scope: 'secondary', key: KEYS.travel, label: '旅行图鉴', status: 'corrupted', detail: 'travel-not-object' });
    }
  } else if (travelRead.status === 'read-error' || travelRead.status === 'corrupted') {
    omittedModules.push('travel');
    issues.push({ scope: 'secondary', key: KEYS.travel, label: '旅行图鉴', status: travelRead.status, detail: travelRead.detail });
  }

  let moments: unknown[] | undefined = [];
  const momentsRead = readJsonStrict(KEYS.moments);
  if (momentsRead.status === 'ok') {
    if (Array.isArray(momentsRead.value)) {
      moments = momentsRead.value;
    } else {
      moments = undefined;
      omittedModules.push('moments');
      issues.push({ scope: 'secondary', key: KEYS.moments, label: '桌宠朋友圈', status: 'corrupted', detail: 'moments-not-array' });
    }
  } else if (momentsRead.status === 'read-error' || momentsRead.status === 'corrupted') {
    moments = undefined;
    omittedModules.push('moments');
    issues.push({ scope: 'secondary', key: KEYS.moments, label: '桌宠朋友圈', status: momentsRead.status, detail: momentsRead.detail });
  }

  let chat: unknown = [];
  const chatRead = readJsonStrict(KEYS.chat);
  if (chatRead.status === 'ok') {
    const val = chatRead.value;
    const validChat =
      val !== null &&
      (Array.isArray(val) || (typeof val === 'object' && Array.isArray((val as { sessions?: unknown }).sessions)));
    if (validChat) {
      chat = val;
    } else {
      chat = undefined;
      omittedModules.push('chat');
      issues.push({ scope: 'secondary', key: KEYS.chat, label: 'AI 聊天记录', status: 'corrupted', detail: 'chat-invalid-shape' });
    }
  } else if (chatRead.status === 'read-error' || chatRead.status === 'corrupted') {
    chat = undefined;
    omittedModules.push('chat');
    issues.push({ scope: 'secondary', key: KEYS.chat, label: 'AI 聊天记录', status: chatRead.status, detail: chatRead.detail });
  }

  const skinRead = readRawStrict(KEYS.skin);
  const bubbleRead = readRawStrict(KEYS.bubble);
  const petEnabledRead = readRawStrict(KEYS.petEnabled);
  if (skinRead.status === 'read-error' || bubbleRead.status === 'read-error' || petEnabledRead.status === 'read-error') {
    omittedModules.push('petPrefs');
    issues.push({ scope: 'secondary', key: KEYS.skin, label: '桌宠偏好', status: 'read-error' });
  }
  const skin = skinRead.status === 'ok' ? skinRead.value : null;
  const bubbleRaw = bubbleRead.status === 'ok' ? bubbleRead.value : null;
  const bubbleEvery = bubbleRaw !== null ? Number(bubbleRaw) : NaN;
  const petEnabledRaw = petEnabledRead.status === 'ok' ? petEnabledRead.value : null;

  // 3) 注册表扩展切片：异常绝不静默忽略，逐项记录受影响模块与 omittedModules
  const slices: Record<string, unknown> = {};
  for (const slice of listBackupSlices()) {
    try {
      const val = slice.exportSlice();
      if (val !== undefined) slices[slice.id] = val;
    } catch (err) {
      omittedModules.push(`slice:${slice.id}`);
      issues.push({
        scope: 'slice',
        key: slice.id,
        label: SLICE_LABELS[slice.id] ?? slice.id,
        status: 'export-error',
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const hasNightRecords =
    records.length > 0 &&
    records.every((r) => r && typeof r === 'object' && (r as { dateSchema?: unknown }).dateSchema === 'night-v1');

  const backup: FullBackup = {
    app: 'somnacare',
    schema: BACKUP_SCHEMA,
    exportedAt: new Date().toISOString(),
    dateSchema: recordDateMigrationDone() || hasNightRecords ? 'night-v1' : undefined,
    records,
    profile,
    travel,
    ...(moments !== undefined ? { moments } : {}),
    ...(chat !== undefined ? { chat } : {}),
    petPrefs: {
      skin: skin || undefined,
      bubbleEvery: Number.isFinite(bubbleEvery) ? bubbleEvery : undefined,
      enabled: petEnabledRaw === '1' ? true : petEnabledRaw === '0' ? false : undefined,
    },
    slices,
    ...(omittedModules.length > 0 ? { omittedModules } : {}),
    ...(recordsSummary.skippedInvalidCount > 0 ? { recordsExportSummary: { ...recordsSummary } } : {}),
  };

  const affectedModules = Array.from(new Set(issues.map((i) => i.label)));
  return {
    status: issues.length > 0 ? 'partial' : 'complete',
    backup,
    issues,
    affectedModules,
    recordsSummary,
    omittedModuleLabels: formatOmittedModuleLabels(omittedModules),
  };
}

export function buildFullBackup(): FullBackup {
  const res = buildFullBackupWithReport();
  if (res.status === 'failed' || !res.backup) {
    throw new Error('backup-core-records-failed');
  }
  return res.backup;
}

export type ParsedBackup =
  | { kind: 'full'; data: FullBackup }
  | { kind: 'records-only'; records: unknown[] };

export const IMPORT_MAX_BYTES = 20 * 1024 * 1024;
export const IMPORT_MAX_RECORDS = 50000;

/** 将 schema 2 备份结构无损升迁为 schema 3（同时保留原始版本号供恢复期触发旧版评分重算） */
export function migrateV2ToV3(raw: FullBackup): FullBackup {
  const origin =
    typeof raw.migratedFromSchema === 'number'
      ? raw.migratedFromSchema
      : typeof raw.schema === 'number' && raw.schema < BACKUP_SCHEMA
        ? raw.schema
        : undefined;
  return {
    ...raw,
    schema: BACKUP_SCHEMA,
    ...(origin !== undefined ? { migratedFromSchema: origin } : {}),
    slices: raw.slices && typeof raw.slices === 'object' ? raw.slices : {},
  };
}

/** 识别备份类型：schema 2/3 全量 或 旧版纯记录数组。解析失败抛错。 */
export function parseBackup(raw: string): ParsedBackup {
  if (raw.length > IMPORT_MAX_BYTES) throw new Error('too-big');
  const parsed: unknown = JSON.parse(raw);
  if (Array.isArray(parsed)) {
    if (parsed.length > IMPORT_MAX_RECORDS) throw new Error('too-many-records');
    return { kind: 'records-only', records: parsed };
  }
  if (parsed && typeof parsed === 'object') {
    const o = parsed as Record<string, unknown>;
    if (
      o.app === 'somnacare' &&
      (o.schema === 2 || o.schema === BACKUP_SCHEMA)
    ) {
      const data = o as unknown as FullBackup;
      if (!Array.isArray(data.records)) {
        throw new Error('bad-records');
      }
      if (data.records.length > IMPORT_MAX_RECORDS) {
        throw new Error('too-many-records');
      }
      if (o.schema === 2) {
        return { kind: 'full', data: migrateV2ToV3(data) };
      }
      const { migratedFromSchema: _ignored, ...cleanV3 } = data;
      return { kind: 'full', data: cleanV3 };
    }
    throw new Error('unknown-schema');
  }
  throw new Error('not-a-backup');
}

export interface SanitizedBackupRecords {
  validRecords: SleepRecord[];
  rawCount: number;
  invalidCount: number;
}

/** 全量备份记录统一前置清洗与统计（UI 预览确认、加载、导出与恢复共用同一口径） */
export function sanitizeFullBackupRecords(data: FullBackup): SanitizedBackupRecords {
  const incoming = Array.isArray(data.records) ? data.records : [];
  const inspected = inspectSleepRecordsList(incoming);
  return {
    validRecords: inspected.validRecords,
    rawCount: inspected.rawCount,
    invalidCount: inspected.invalidCount,
  };
}

export interface RestoreFullBackupOptions {
  /** R01：在同一个原子快照与回滚事务内向指定扩展切片透传用户显式确认选项（如允许空列表覆盖只读故障态） */
  sliceOptions?: Record<string, BackupSliceImportOptions>;
}

/** 落盘全量恢复（前置统一校验 + 异常先释放新增占用再按优先级回滚快照）。 */
export function restoreFullBackup(
  data: FullBackup,
  opts?: RestoreFullBackupOptions,
): {
  records: number;
  moments: number;
  chat: number;
  travel: boolean;
  profile: boolean;
  slices: string[];
  skippedSlices: string[];
  preservedModules: string[];
  invalidRecordsSkipped: number;
} {
  // 写入任何键前先统一校验：非空数组却全部无效时直接拒绝，防止无效备份清空原库
  const sanitized = sanitizeFullBackupRecords(data);
  if (sanitized.rawCount > 0 && sanitized.validRecords.length === 0) {
    throw new Error('all-records-invalid');
  }

  const sliceKeys = listBackupSlices().flatMap((s) => s.storageKeys);
  const snapshotKeys = Array.from(
    new Set([
      KEYS.records,
      KEYS.profile,
      KEYS.travel,
      KEYS.moments,
      KEYS.chat,
      KEYS.skin,
      KEYS.bubble,
      KEYS.petEnabled,
      MIGRATION_KEY,
      'somnacare_score_schema',
      ...sliceKeys,
    ]),
  );
  const snapshot = snapshotKeys.map((k) => [k, localStorage.getItem(k)] as const);
  const memoryRollbacks: Array<() => void> = [];
  try {
    return restoreFullBackupInner(data, sanitized, memoryRollbacks, opts);
  } catch (err) {
    // R4：只识别本次恢复中真正被修改/新增的键，绝不删除原本完好未动的旧键（避免持续写盘失败时误删完好原数据）
    const dirtyEntries = snapshot.filter(([k, orig]) => {
      try {
        return localStorage.getItem(k) !== orig;
      } catch {
        return true;
      }
    });
    // 阶段 1：先清空本次真正改动过的键，释放新增配额空间（兼容 R01 低配额回滚）
    for (const [k] of dirtyEntries) {
      try {
        localStorage.removeItem(k);
      } catch {
        /* ignore */
      }
    }
    // 阶段 2：按优先级回滚真正被改动的键，并追踪回滚异常
    const rollbackFailures: string[] = [];
    for (const [k, v] of dirtyEntries) {
      if (v === null) continue;
      try {
        localStorage.setItem(k, v);
      } catch {
        rollbackFailures.push(k);
      }
    }
    // 阶段 3（R7）：仅按逆序回滚本次实际提交过的内存切片快照，不碰未参与导入的切片与临时播放队列
    for (let i = memoryRollbacks.length - 1; i >= 0; i--) {
      try {
        memoryRollbacks[i]();
      } catch {
        /* ignore */
      }
    }
    if (rollbackFailures.length > 0) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`${msg} (rollback-incomplete: ${rollbackFailures.join(',')})`);
    }
    throw err;
  }
}

function restoreFullBackupInner(
  data: FullBackup,
  sanitized: SanitizedBackupRecords,
  memoryRollbacks: Array<() => void>,
  opts?: RestoreFullBackupOptions,
): {
  records: number;
  moments: number;
  chat: number;
  travel: boolean;
  profile: boolean;
  slices: string[];
  skippedSlices: string[];
  preservedModules: string[];
  invalidRecordsSkipped: number;
} {
  const omittedSet = new Set(Array.isArray(data.omittedModules) ? data.omittedModules : []);
  const preservedModules = formatOmittedModuleLabels(Array.from(omittedSet));
  const alreadyNight = data.dateSchema === 'night-v1' || recordDateMigrationDone();
  let outRecords: SleepRecord[] = sanitized.validRecords;
  if (data.dateSchema !== 'night-v1' && recordDateMigrationDone()) {
    let chronotype: 'night' | 'day' | 'irregular' = 'night';
    const c = (data.profile as any)?.chronotype;
    if (c === 'day' || c === 'irregular') chronotype = c;
    outRecords = migrateRecordDatesToNightKey(outRecords, chronotype).records;
  } else if (alreadyNight) {
    outRecords = outRecords.map(stampNightDateSchema);
  }
  outRecords = [...outRecords].sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
  );
  localStorage.setItem(KEYS.records, JSON.stringify(outRecords));
  if (alreadyNight) {
    markRecordDateMigrationDone();
  }
  // Schema < 3（早期旧备份，含经 parseBackup/migrateV2ToV3 升迁的 v2 备份）恢复后重置打分迁移标记，重启后自动重算至最新评分口径
  const sourceSchema =
    typeof data.migratedFromSchema === 'number' ? data.migratedFromSchema : data.schema;
  if (typeof sourceSchema === 'number' && sourceSchema < 3) {
    try {
      localStorage.removeItem('somnacare_score_schema');
    } catch {
      /* ignore */
    }
  }

  if (!omittedSet.has('profile') && data.profile && typeof data.profile === 'object' && !Array.isArray(data.profile)) {
    let existing: Record<string, any> = {};
    try {
      const cur = localStorage.getItem(KEYS.profile);
      if (cur) existing = JSON.parse(cur) ?? {};
    } catch {
      /* ignore */
    }
    const currentAi = (existing.aiConfig ?? {}) as Record<string, unknown>;
    const src = data.profile as Record<string, unknown>;
    const merged: Record<string, unknown> = { ...existing };
    for (const k of PROFILE_FIELDS) {
      if (src[k] !== undefined) merged[k] = src[k];
    }
    const rawSrcAi = src.aiConfig;
    const srcAi =
      rawSrcAi && typeof rawSrcAi === 'object' && !Array.isArray(rawSrcAi)
        ? (rawSrcAi as Record<string, unknown>)
        : {};
    const restoredAi: Record<string, unknown> = { ...currentAi };
    const NEVER_FROM_BACKUP = new Set(['deepseekApiKey', 'customApiKey']);
    for (const k of AI_CONFIG_FIELDS) {
      if (srcAi[k] !== undefined && !NEVER_FROM_BACKUP.has(k)) restoredAi[k] = srcAi[k];
    }
    // 兼容历史备份中已下线的端侧模型档位，平滑回退到本地临床规则引擎
    if (
      restoredAi.provider === 'built_in' ||
      restoredAi.provider === 'local_gemma' ||
      restoredAi.provider === 'local_llm'
    ) {
      restoredAi.provider = 'local_rules';
    }
    // 策略级安全：customBaseUrl 永不随备份迁移
    delete restoredAi.customBaseUrl;
    for (const k of SENSITIVE_PROFILE_KEYS) {
      if (!restoredAi[k]) restoredAi[k] = currentAi[k] ?? '';
    }
    merged.aiConfig = restoredAi;
    localStorage.setItem(KEYS.profile, JSON.stringify(merged));
  }

  if (!omittedSet.has('travel') && data.travel && typeof data.travel === 'object' && !Array.isArray(data.travel)) {
    localStorage.setItem(KEYS.travel, JSON.stringify(data.travel));
  }
  if (!omittedSet.has('moments') && Array.isArray(data.moments)) {
    localStorage.setItem(KEYS.moments, JSON.stringify(data.moments));
  }
  if (!omittedSet.has('chat')) {
    const c = data.chat as unknown;
    const ok =
      Array.isArray(c) ||
      (c !== null && typeof c === 'object' && Array.isArray((c as { sessions?: unknown }).sessions));
    if (ok) localStorage.setItem(KEYS.chat, JSON.stringify(c));
  }
  if (!omittedSet.has('petPrefs')) {
    if (data.petPrefs?.skin) localStorage.setItem(KEYS.skin, data.petPrefs.skin);
    if (typeof data.petPrefs?.bubbleEvery === 'number') {
      localStorage.setItem(KEYS.bubble, String(data.petPrefs.bubbleEvery));
    }
    if (typeof data.petPrefs?.enabled === 'boolean') {
      localStorage.setItem(KEYS.petEnabled, data.petPrefs.enabled ? '1' : '0');
    }
  }

  // 恢复已注册的可扩展切片（只接受在注册表中登记的切片，未知字段静默忽略；切片在 omittedModules 中或预检返回 false 时保留本机现有数据）
  const restoredSlices: string[] = [];
  const skippedSlices: string[] = [];
  if (data.slices && typeof data.slices === 'object' && !Array.isArray(data.slices)) {
    for (const slice of listBackupSlices()) {
      if (omittedSet.has(`slice:${slice.id}`)) {
        skippedSlices.push(slice.id);
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(data.slices, slice.id)) {
        const rollbackMem = slice.snapshotMemory?.();
        const applied = slice.importSlice(
          (data.slices as Record<string, unknown>)[slice.id],
          opts?.sliceOptions?.[slice.id],
        );
        if (applied === false) {
          skippedSlices.push(slice.id);
        } else {
          if (rollbackMem) memoryRollbacks.push(rollbackMem);
          restoredSlices.push(slice.id);
        }
      }
    }
  }

  const chatRaw = omittedSet.has('chat') ? undefined : (data.chat as unknown);
  const chatCount = Array.isArray(chatRaw)
    ? chatRaw.length
    : chatRaw !== null &&
        typeof chatRaw === 'object' &&
        Array.isArray((chatRaw as { sessions?: unknown }).sessions)
      ? (chatRaw as { sessions: unknown[] }).sessions.length
      : 0;

  const restoredEyeCare = !!(
    !omittedSet.has('profile') &&
    data.profile &&
    typeof data.profile === 'object' &&
    !Array.isArray(data.profile) &&
    (data.profile as Record<string, unknown>).eyeCare !== undefined
  );
  const restoredPetEnabled = !omittedSet.has('petPrefs') && typeof data.petPrefs?.enabled === 'boolean';
  if (restoredEyeCare || restoredPetEnabled) {
    // F25：显式全量恢复写入的设备开关标记为「恢复配置优先」，下次原生对齐时正向应用而非被旧原生状态反盖
    markPostRestoreNativeSync({
      ...(restoredEyeCare ? { eyeCare: true } : {}),
      ...(restoredPetEnabled ? { pet: true } : {}),
    });
  }

  return {
    records: outRecords.length,
    moments: !omittedSet.has('moments') && Array.isArray(data.moments) ? data.moments.length : 0,
    chat: chatCount,
    travel: !!(!omittedSet.has('travel') && data.travel && typeof data.travel === 'object' && !Array.isArray(data.travel)),
    profile: !!(!omittedSet.has('profile') && data.profile && typeof data.profile === 'object' && !Array.isArray(data.profile)),
    slices: restoredSlices,
    skippedSlices,
    preservedModules,
    invalidRecordsSkipped: sanitized.invalidCount,
  };
}
