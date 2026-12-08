import type { UserTravelState } from '../types/travel';
import { TRIP_POSTCARD_MANIFEST, type PostcardManifestEntry } from '../data/postcardIds';
import { isStoragePersistFrozen } from '../../../shared/storage/persistGuard';

const TRAVEL_STATE_KEY = 'somnacare_travel_state';

/**
 * 单次旅行所需梦境能量：200 分 ≈ 2–3 晚高质量睡眠（单晚评分 70–90）。
 * 此前测试期 80 一晚就能出发，图鉴解锁过快、旅行缺少期待感（第 56 轮
 * 用户定档 200）。展示端一律引用本常量，不要写死数字。
 */
export const TRIP_ENERGY_TARGET = 200;

export function getInitialTravelState(): UserTravelState {
  return {
    currentEnergy: 0,
    targetEnergy: TRIP_ENERGY_TARGET,
    totalTrips: 0,
    unlockedCardIds: [],
    souvenirInventory: [],
    goldStars: {},
    countedScores: {},
    pendingArrival: null,
  };
}

/** counted 键：夜睡=date，小睡=date|nap（分离账本，互不顶替）。 */
function napKey(date: string, nap?: boolean): string {
  return nap ? `${date}|nap` : date;
}

/** 记录删除后的能量回退（第 51 轮审计 P1）：该夜已计入的分差全额扣除，
 *  键移除——"记录是唯一真值源"，删除的夜不能再驱动图鉴进度。 */
export function processRecordRemoval(date: string, nap?: boolean): UserTravelState {
  const state = loadTravelState();
  const key = napKey(date, nap);
  const counted = state.countedScores[key];
  if (counted === undefined) return state;
  state.currentEnergy = Math.max(0, state.currentEnergy - counted);
  delete state.countedScores[key];
  saveTravelState(state);
  return state;
}

function clampScore(score: number): number {
  return Number.isFinite(score) ? Math.max(0, Math.min(100, Math.round(score))) : 0;
}

function applyTripRollIfReady(
  state: UserTravelState,
  energy: number,
): { energy: number; triggered: boolean; newCard?: PostcardManifestEntry } {
  let cur = energy;
  let triggered = false;
  let newCard: PostcardManifestEntry | undefined;
  if (cur >= state.targetEnergy) {
    cur -= state.targetEnergy; // 溢出分数顺延保留至下一轮
    triggered = true;

    const { card, isNew } = rollNextPostcard(state);
    newCard = card;

    state.totalTrips += 1;
    if (isNew) {
      if (!state.unlockedCardIds.includes(card.id)) {
        state.unlockedCardIds.push(card.id);
      }
      if (!state.souvenirInventory.includes(card.souvenirName)) {
        state.souvenirInventory.push(card.souvenirName);
      }
    } else {
      state.goldStars[card.id] = (state.goldStars[card.id] || 0) + 1;
    }
    state.pendingArrival = card.id;
  }
  return { energy: cur, triggered, newCard };
}

/**
 * 恢复一条被删除的记录（第 57 轮撤销）：
 * 删除时能量被扣回并可能被 max(0) 截断，直接把原分加回去会凭空多出能量
 * （例：余额 50、删 92 分夜 → 0；再加 92 变 92）。这里只补"实际扣掉的
 * 差额"，同时恢复 counted 账本。影子诊断条目不回溯（可接受）。
 */
export function restoreRecordScore(
  date: string,
  sleepScore: number,
  nap?: boolean,
  energyLost = 0,
): UserTravelState {
  const state = loadTravelState();
  const nextEnergy = Math.max(0, state.currentEnergy + Math.max(0, energyLost));
  state.countedScores[napKey(date, nap)] = clampScore(sleepScore);
  const rolled = applyTripRollIfReady(state, nextEnergy);
  state.currentEnergy = rolled.energy;
  saveTravelState(state);
  return state;
}

/** 清洗 {cardId: 星级} / {date: 已计分} 形态的映射：只保留有限数值（防坏值串型累加） */
function sanitizeScoreMap(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (typeof v === 'object' && v !== null) {
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (typeof val === 'number' && Number.isFinite(val)) out[k] = val;
    }
  }
  return out;
}

export function loadTravelState(): UserTravelState {
  try {
    const raw = localStorage.getItem(TRAVEL_STATE_KEY);
    if (!raw) return getInitialTravelState();
    const parsed = JSON.parse(raw);
    return {
      currentEnergy: typeof parsed.currentEnergy === 'number' && Number.isFinite(parsed.currentEnergy) ? parsed.currentEnergy : 0,
      targetEnergy: TRIP_ENERGY_TARGET,
      totalTrips: typeof parsed.totalTrips === 'number' && Number.isFinite(parsed.totalTrips) ? parsed.totalTrips : 0,
      unlockedCardIds: Array.isArray(parsed.unlockedCardIds) ? parsed.unlockedCardIds.filter((x: unknown): x is string => typeof x === 'string') : [],
      souvenirInventory: Array.isArray(parsed.souvenirInventory) ? parsed.souvenirInventory.filter((x: unknown): x is string => typeof x === 'string') : [],
      goldStars: sanitizeScoreMap(parsed.goldStars),
      countedScores: sanitizeScoreMap(parsed.countedScores),
      pendingArrival: typeof parsed.pendingArrival === 'string' ? parsed.pendingArrival : null,
    };
  } catch {
    return getInitialTravelState();
  }
}

export function saveTravelState(state: UserTravelState): void {
  if (isStoragePersistFrozen()) return;
  try {
    localStorage.setItem(TRAVEL_STATE_KEY, JSON.stringify(state));
  } catch {
    /* ignore storage errors */
  }
}

/**
 * 抽卡去重引擎：
 * 优先从未解锁卡池中抽取（纯保底无重复）；
 * 当卡池已全集齐时，进入二周目，增加该卡片的镀金星级。
 */
export function rollNextPostcard(
  state: UserTravelState,
  pool: readonly PostcardManifestEntry[] = TRIP_POSTCARD_MANIFEST
): { card: PostcardManifestEntry; isNew: boolean } {
  const unlockedSet = new Set(state.unlockedCardIds);
  const unobtained = pool.filter((c) => !unlockedSet.has(c.id));

  if (unobtained.length > 0) {
    const randomIndex = Math.floor(Math.random() * unobtained.length);
    return { card: unobtained[randomIndex], isNew: true };
  }

  const allRandomIndex = Math.floor(Math.random() * pool.length);
  return { card: pool[allRandomIndex], isNew: false };
}

/**
 * 结算睡眠评分并注入旅行能量池（阈值 TRIP_ENERGY_TARGET）。
 * @param sleepScore 睡眠得分 (0~100)
 * @param date 记录日期（YYYY-MM-DD）：同一晚重复保存/补录时按"取更高分"去重，
 *             此前每次保存都全额充能——重跑一次睡眠追踪能量就翻倍
 */
/**
 * 重归类后重链能量账本（F03 修复：彻底按稳定记录 ID 映射，不再依赖排序后的数组下标）：
 * 作息切换会改 kind 与 date 且保存会重新按日期降序排序，按 ID 映射到 afterById 可免疫重排与裁剪。
 */
export function relinkLedgerAfterReclassify(
  before: Array<{ id: string; date: string; kind?: string; sleepScore?: number }>,
  after: Array<{ id: string; date: string; kind?: string; sleepScore?: number }>,
): void {
  const state = loadTravelState();
  const afterById = new Map(after.map((r) => [r.id, r]));
  const next: Record<string, number> = {};
  for (const [key, score] of Object.entries(state.countedScores)) {
    const isNap = key.endsWith('|nap');
    const date = isNap ? key.slice(0, -4) : key;
    const matches = before.filter((r) => r.date === date && (isNap ? r.kind === 'nap' : r.kind !== 'nap'));
    if (matches.length === 0) {
      next[key] = score; // 无主账原样保留
      continue;
    }
    const movedTargets = matches
      .map((orig) => ({ orig, moved: afterById.get(orig.id) }))
      .filter((pair): pair is { orig: (typeof matches)[number]; moved: (typeof after)[number] } => Boolean(pair.moved));
    if (movedTargets.length === 0) {
      next[key] = score;
      continue;
    }
    if (movedTargets.length === 1) {
      const moved = movedTargets[0].moved;
      const newKey = napKey(moved.date, moved.kind === 'nap');
      next[newKey] = Math.max(next[newKey] ?? 0, score);
    } else {
      // 同日多条记录（如多次小睡）：挑最可能贡献该账本值的记录承接，其余仍指向实际新键
      const primary = movedTargets.reduce((best, cur) =>
        (cur.orig.sleepScore ?? -1) > (best.orig.sleepScore ?? -1) ? cur : best,
      );
      const newKey = napKey(primary.moved.date, primary.moved.kind === 'nap');
      next[newKey] = Math.max(next[newKey] ?? 0, score);
    }
  }
  const prevKeys = Object.keys(state.countedScores);
  const nextKeys = Object.keys(next);
  const changed =
    prevKeys.length !== nextKeys.length ||
    nextKeys.some((k) => state.countedScores[k] !== next[k]);
  if (changed) {
    state.countedScores = next;
    saveTravelState(state);
  }
}

/**
 * 统一协调一次记录变更涉及的一个或多个账本键（F20 改日期/改种类 + F21 同日多次小睡聚合与删除重算）：
 * 按「净差额」一次性更新 currentEnergy 与 countedScores，既避免改日期双计或先扣截断，
 * 又保证同日多次小睡增删顺序无关（恒等于当日剩余小睡最高分）。
 */
export function reconcileTravelKeys(
  updates: Array<{ date: string; nap: boolean; targetScore: number | null }>,
): {
  state: UserTravelState;
  triggeredTrip: boolean;
  newCard?: PostcardManifestEntry;
  energyLost: number;
} {
  const state = loadTravelState();
  const dedup = new Map<string, { date: string; nap: boolean; targetScore: number | null }>();
  for (const u of updates) {
    if (!u.date) continue;
    dedup.set(napKey(u.date, u.nap), u);
  }
  if (dedup.size === 0) {
    return { state, triggeredTrip: false, energyLost: 0 };
  }
  const energyBefore = state.currentEnergy;
  let netDelta = 0;
  let changed = false;
  for (const [key, u] of dedup.entries()) {
    const prevCounted = state.countedScores[key];
    const oldVal = prevCounted ?? 0;
    const newVal = u.targetScore === null ? 0 : clampScore(u.targetScore);
    if (u.targetScore === null) {
      if (prevCounted !== undefined) {
        netDelta -= oldVal;
        delete state.countedScores[key];
        changed = true;
      }
    } else if (prevCounted !== newVal) {
      netDelta += newVal - oldVal;
      state.countedScores[key] = newVal;
      changed = true;
    }
  }
  if (!changed) {
    return { state, triggeredTrip: false, energyLost: 0 };
  }
  const nextEnergy = Math.max(0, state.currentEnergy + netDelta);
  const rolled = netDelta > 0
    ? applyTripRollIfReady(state, nextEnergy)
    : { energy: nextEnergy, triggered: false, newCard: undefined };
  state.currentEnergy = rolled.energy;
  saveTravelState(state);
  return {
    state,
    triggeredTrip: rolled.triggered,
    newCard: rolled.newCard,
    energyLost: rolled.triggered ? 0 : Math.max(0, energyBefore - state.currentEnergy),
  };
}

/**
 * 整包替换记录集合时协调旅行状态（F22）：
 * - 完整保留不可追溯扣回的永久历史奖励（已解锁图鉴、纪念品、镀金星级、总出行次数、待领明信片）；
 * - 清空指向已不存在旧记录的贡献账 countedScores 并归零未发车的旧能量进度，
 *   防止示例数据或覆盖导入残留旧账或误将演示记录混入真实贡献。
 */
export function reconcileTravelOnBulkReplace(): UserTravelState {
  const state = loadTravelState();
  const hadLedger = Object.keys(state.countedScores).length > 0;
  if (!hadLedger && state.currentEnergy === 0) return state;
  state.countedScores = {};
  state.currentEnergy = 0;
  saveTravelState(state);
  return state;
}

export function processDailySleepScore(sleepScore: number, date?: string, nap?: boolean): {
  state: UserTravelState;
  triggeredTrip: boolean;
  newCard?: PostcardManifestEntry;
} {
  const state = loadTravelState();
  const safeScore = clampScore(sleepScore);
  let energy = state.currentEnergy;
  if (date) {
    // counted 键按记录种类分离：夜睡用 date，小睡用 date|nap——此前同日
    // 先记夜睡再记小睡会共用一个键互相顶替 counted 值（能量账本错乱）
    const key = napKey(date, nap);
    const counted = state.countedScores[key] || 0;
    const delta = safeScore - counted;
    if (delta !== 0) {
      // 正差充能、负差扣回（向下修正/删除后重录低分不再永久虚高——
      // "记录是唯一真值源"，审计第 51 轮 P1：旧实现只有 delta>0 分支）
      energy = Math.max(0, energy + delta);
      state.countedScores[key] = safeScore;
    }
  } else {
    energy += safeScore;   // 无日期（理论不达）：维持旧的逐次累加语义
  }
  const rolled = applyTripRollIfReady(state, energy);
  state.currentEnergy = rolled.energy;
  saveTravelState(state);
  return { state, triggeredTrip: rolled.triggered, newCard: rolled.newCard };
}

export function clearPendingArrival(): void {
  const state = loadTravelState();
  if (state.pendingArrival) {
    state.pendingArrival = null;
    saveTravelState(state);
  }
}

export function getTravelProgress(): {
  unlockedCount: number;
  totalCount: number;
  percentage: number;
} {
  const state = loadTravelState();
  // 进度只统计插画已就绪的大洲（TRIP_POSTCARD_MANIFEST）——不然达成率永远停在 36%
  const poolIds = new Set(TRIP_POSTCARD_MANIFEST.map((c) => c.id));
  const totalCount = TRIP_POSTCARD_MANIFEST.length;
  const unlockedCount = new Set(state.unlockedCardIds.filter((id) => poolIds.has(id))).size;
  const percentage = totalCount > 0 ? Math.min(100, Math.round((unlockedCount / totalCount) * 100)) : 0;
  return { unlockedCount, totalCount, percentage };
}
