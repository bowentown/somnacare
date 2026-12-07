/**
 * 使用行为信号（P3）：原生 UsageStatsManager 的聚合结果存取与权限引导。
 *
 * 隐私边界（护栏与文案共同执行）：
 *  - 原生回传每日聚合信号 + 原始亮屏时间戳（SensibleSleep 模型输入，第 26 轮）——
 *    事件流只进内存参与模型计算，不落盘、不进备份、不上传，全程留在本机
 *  - localStorage 只存聚合缓存（somnacare_usage_days），不写入导出备份
 *  - 权限被拒后记一次性标记，不再反复弹引导；功能可跳过，跳过即一切照旧
 *
 * 文案红线：数据来自手机使用记录——能说"放下手机/拿起手机"，
 * 不得声称对睡眠本身进行了监测（行为性 ≠ 生理性，禁语见 verify-no-claims）。
 */
import { clockMinutes, circularDev, deviationToScore } from '../../../shared/utils/clockMath';
import { nativePlugin } from '../../../shared/native/nativeBridge';

export interface UsageDay {
  date: string;       // 该夜"日期"（跨午夜归前一天）
  lastActive: string; // 'HH:MM' 放下手机
  firstActive: string; // 'HH:MM' 行为性醒来
  nightPickups: number;
}

export interface UsageRegularity {
  score: number;
  bedDev: number;
  wakeDev: number;
}

const CACHE_KEY = 'somnacare_usage_days';
const PROMPTED_KEY = 'somnacare_usage_prompted';

// 第 42 轮教训：原生查询失败此前被完全吞掉（"失败静默——提议消失"），
// 权限已授予但查询一直失败时，用户看到的是"已开启自动记录"却永远没有提议，
// 且无任何线索。这里留痕最近一次失败/成功，供模型诊断卡自检显示。
let lastUsageError: string | null = null;
let lastUsageOkAt = 0;
export function getLastUsageQueryState(): { error: string | null; okAt: number } {
  return { error: lastUsageError, okAt: lastUsageOkAt };
}

function usage(): any {
  return nativePlugin('UsageSignal');
}

export async function usageHasPermission(): Promise<boolean> {
  const pl = usage();
  if (!pl) return false;
  try {
    const res = await pl.hasPermission?.();
    return res?.granted === true;
  } catch {
    return false;
  }
}

export async function usageOpenSettings(): Promise<void> {
  try {
    localStorage.setItem(PROMPTED_KEY, '1');
  } catch { /* ignore */ }
  const pl = usage();
  if (!pl) return;
  try {
    await pl.openPermissionSettings?.();
  } catch { /* 打不开授权页就静默，UI 引导手动前往 */ }
}

export function usagePrompted(): boolean {
  try {
    return localStorage.getItem(PROMPTED_KEY) === '1';
  } catch {
    return false;
  }
}

/** 查询并缓存聚合结果（原生失败时回退上次缓存，静默降级）。 */
export async function refreshUsageDays(days = 7, chronotype: 'night' | 'day' | 'irregular' = 'night'): Promise<UsageDay[]> {
  const pl = usage();
  if (!pl) return cachedUsageDays();
  if (chronotype === 'irregular') return cachedUsageDays();   // 不规律：不做自动采样
  const epoch = eventsCacheEpoch;
  let list: UsageDay[] | null = null;
  try {
    const res = await pl.queryDailyUsage?.({ days, chronotype });
    if (res?.days) {
      list = (res.days as any[])
        .filter((d) => d && typeof d.date === 'string')
        .map((d) => ({
          date: d.date,
          lastActive: typeof d.lastActive === 'string' ? d.lastActive : '',
          firstActive: typeof d.firstActive === 'string' ? d.firstActive : '',
          nightPickups: typeof d.nightPickups === 'number' ? d.nightPickups : 0,
        }));
    }
  } catch (err) {
    lastUsageError = `每日聚合查询失败：${err instanceof Error ? err.message : String(err)}`;
    /* 权限/内核问题：回退缓存 */
  }
  if (epoch !== eventsCacheEpoch) {
    // 查询在途期间用户触发了 clearUsageData()，丢弃过期结果，禁止回写脏缓存
    return [];
  }
  if (list) {
    lastUsageError = null;
    lastUsageOkAt = Date.now();
    // 空结果也是"成功"（原生对配不成整夜的天窗直接跳过），但绝不能拿它
    // 覆盖磁盘缓存——否则一次夜间空查询 + 之后任何查询失败，提议引擎和
    // 趋势对照卡会一直"没有手机使用数据"（与 usageStore 的内存策略对齐）
    if (list.length > 0) {
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(list));
      } catch { /* ignore */ }
    }
    return list;
  }
  return cachedUsageDays();
}

// ── 每日屏幕健康（第 77 轮，Phase 2）：真实测量的前台分钟数与解锁次数 ──

export interface DailyHealthDay {
  /** 解锁计数来源（第 90 轮）：keyguard=真解锁；screen=亮屏次数回退（老设备/无锁屏） */
  unlockSource?: 'keyguard' | 'screen';
  date: string;
  screenMinutes: number;
  unlocks: number;
}

/** 单日亮屏的物理上限（分钟）：一天只有这么长。系统桶在时钟变更/对齐后
 *  可能跨日重叠双计（第 102 轮用户实测单日 34.6 小时）——那是测量错误，
 *  不是真实使用，展示前必须钳住。 */
export const MAX_DAILY_SCREEN_MINUTES = 1440;

/**
 * 用眼日报的形状与物理边界清洗（queryDailyHealth 透传前用）。
 * 系统聚合不可信：日期无格式、分钟/次数为任意值都可能抵达这里。
 * 抽成纯函数的原因：verify-eye-health 的行为护栏必须把【未钳制的透传】
 * 喂进同一判据证明其不合法，而不是同义反复。
 */
export function sanitizeDailyHealth(raw: unknown): DailyHealthDay[] {
  if (!Array.isArray(raw)) return [];
  return (raw as unknown[])
    .filter((d): d is Record<string, unknown> => {
      if (!d) return false;
      const date = (d as Record<string, unknown>).date;
      // 日期必须是 yyyy-MM-dd 形状：图表用 d.date.slice(5) 当横轴标签，
      // "not-a-date" 这类坏键会渲染成乱码（第 102 轮护栏断言抓出）
      return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date);
    })
    .map((d) => {
      const m = typeof d.screenMinutes === 'number' && Number.isFinite(d.screenMinutes) ? d.screenMinutes : 0;
      const u = typeof d.unlocks === 'number' && Number.isFinite(d.unlocks) ? d.unlocks : 0;
      const out: DailyHealthDay = {
        date: d.date as string,
        screenMinutes: Math.max(0, Math.min(MAX_DAILY_SCREEN_MINUTES, Math.round(m))),
        unlocks: Math.max(0, Math.round(u)),
      };
      if (d.unlockSource === 'keyguard' || d.unlockSource === 'screen') {
        out.unlockSource = d.unlockSource as 'keyguard' | 'screen';
      }
      return out;
    });
}

export async function queryDailyHealth(days = 7): Promise<DailyHealthDay[]> {
  const pl = usage();
  if (!pl?.queryDailyHealth) return [];
  try {
    const res = await pl.queryDailyHealth({ days });
    return sanitizeDailyHealth(res?.days);
  } catch {
    return [];
  }
}

export function cachedUsageDays(): UsageDay[] {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((d: any) =>
      d && typeof d.date === 'string' && typeof d.lastActive === 'string');
  } catch {
    return [];
  }
}

// ── 放下手机前的一小时（第 82 轮，取代数字健康台）──
// 只看与最后一次熄屏直接相邻的最后一段：系统"屏幕使用时间"给全天 totals，
// 这里给"放下前 60 分钟你在刷什么"——行为信号视角（放下手机 ≠ 生理就寝）。

export interface WindDownApp {
  pkg: string;
  label: string;
  minutes: number;
}

export interface WindDownResult {
  apps: WindDownApp[];
  /** 放下时刻 epoch ms（-1 = 该夜找不到放下事件） */
  windowEnd: number;
}

export async function queryWindDownApps(
  nightKey: string,
  chronotype: 'night' | 'day' | 'irregular' = 'night',
  windowMinutes = 60,
): Promise<WindDownResult | null> {
  const pl = usage();
  if (!pl?.queryWindDownApps) return null;
  try {
    const res = await pl.queryWindDownApps({ nightKey, chronotype, windowMinutes });
    if (!Array.isArray(res?.apps)) return null;
    return {
      apps: res.apps
        .filter((a: any) => a && typeof a.pkg === 'string' && typeof a.label === 'string' && a.label)
        .map((a: any) => ({
          pkg: a.pkg,
          label: a.label,
          minutes: typeof a.minutes === 'number' ? a.minutes : 0,
        })),
      windowEnd: typeof res.windowEnd === 'number' ? res.windowEnd : -1,
    };
  } catch {
    return null;
  }
}

const usageClearListeners = new Set<() => void>();
export function registerUsageClearListener(fn: () => void): () => void {
  usageClearListeners.add(fn);
  return () => usageClearListeners.delete(fn);
}

/** 一键清除（设置页/趋势页入口）：同时清理本地缓存、亮屏事件缓存与上游内存订阅池。 */
export function clearUsageData(): void {
  try {
    localStorage.removeItem(CACHE_KEY);
  } catch { /* ignore */ }
  eventsCacheEpoch += 1;
  eventsCache = null;   // 亮屏事件缓存一并失效
  eventsInFlight.clear();
  for (const fn of usageClearListeners) {
    try { fn(); } catch { /* ignore */ }
  }
}

// ── 原始亮屏事件（SensibleSleep 模型输入，第 26 轮）──

export interface ScreenOnEvents {
  /** 屏幕活跃事件 epoch ms（含真实亮屏与持续亮屏活跃心跳，纯内存计算不落盘） */
  events: number[];
  /** 近 3 天真实熄屏时刻 epoch ms（用于边界分钟级精准对齐） */
  offEvents?: number[];
  /** 近 3 天真实亮屏起始 epoch ms（用于起床边界对齐与真实拿起次数统计） */
  rawOnEvents?: number[];
  /** 观测截止 epoch（= 查询时刻） */
  observedUntil: number;
}

// 事件查询与聚合查询共用 30 分钟 TTL：提议引擎每处挂载都会要一次，
// 14 天的原始事件不适合反复过桥；并发调用按 days 复用同一条 in-flight Promise，
// 消除回前台时 useResumeUsageRefresh 与 OneTapSleepTracker 并发 2-3 次全量原生扫描
let eventsCache: { at: number; days: number; data: ScreenOnEvents } | null = null;
let eventsCacheEpoch = 0;
const eventsInFlight = new Map<number, Promise<ScreenOnEvents | null>>();
const EVENTS_TTL_MS = 30 * 60 * 1000;

/** 返回最近一次亮屏事件缓存写入时间戳（无缓存返回 0），供回前台协作去重。 */
export function getScreenOnEventsCacheAt(days = 14): number {
  return eventsCache && eventsCache.days === days ? eventsCache.at : 0;
}

/** 拉取最近 N 天的亮屏事件时间戳（非 native / 无权限 / 失败 → null，调用方回退）。
 *  force=true 绕过 30min TTL；若同 days 已有在途原生扫描则直接复用同一 Promise。 */
export async function queryScreenOnEvents(days = 14, force = false): Promise<ScreenOnEvents | null> {
  const pl = usage();
  if (!pl) return null;
  // 优先复用同 days 在途扫描（即使当前调用 force=false，也不应返回旧 TTL 缓存而绕过正在刷新的在途请求）
  const existing = eventsInFlight.get(days);
  if (existing) return existing;
  if (!force && eventsCache && eventsCache.days === days && Date.now() - eventsCache.at < EVENTS_TTL_MS) {
    return eventsCache.data;
  }

  const epoch = eventsCacheEpoch;
  const run = async (): Promise<ScreenOnEvents | null> => {
    try {
      const res = await pl.queryScreenOnEvents?.({ days });
      if (!res || !Array.isArray(res.events)) {
        lastUsageError = '亮屏事件查询返回为空（可能内核不支持或事件日志被系统裁剪）';
        return null;
      }
      const cleanNums = (raw: unknown): number[] | undefined =>
        Array.isArray(raw)
          ? raw.filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
          : undefined;
      const data: ScreenOnEvents = {
        events: (res.events as unknown[]).filter((n): n is number =>
          typeof n === 'number' && Number.isFinite(n)),
        offEvents: cleanNums(res.offEvents),
        rawOnEvents: cleanNums(res.rawOnEvents),
        observedUntil: typeof res.observedUntil === 'number' ? res.observedUntil : Date.now(),
      };
      if (epoch === eventsCacheEpoch) {
        eventsCache = { at: Date.now(), days, data };
      }
      lastUsageError = null;
      lastUsageOkAt = Date.now();
      return data;
    } catch (err) {
      lastUsageError = `亮屏事件查询失败：${err instanceof Error ? err.message : String(err)}`;
      return null;
    }
  };

  let task!: Promise<ScreenOnEvents | null>;
  task = run().finally(() => {
    if (eventsInFlight.get(days) === task) {
      eventsInFlight.delete(days);
    }
  });
  eventsInFlight.set(days, task);
  return task;
}

/**
 * 手机使用规律度：与 P1 作息规律度同一套 MAD 数学，
 * 但口径是"手机使用时刻"——命名与文案必须带"手机使用"限定词。
 * 少于 3 晚返回 null。
 */
export function computeUsageRegularity(days: UsageDay[]): UsageRegularity | null {
  const usable = days.filter((d) => d.lastActive && d.firstActive);
  if (usable.length < 3) return null;
  const bedDev = Math.round(circularDev(usable.map((d) => clockMinutes(d.lastActive))));
  const wakeDev = Math.round(circularDev(usable.map((d) => clockMinutes(d.firstActive))));
  const avgDev = (bedDev + wakeDev) / 2;
  return { score: deviationToScore(avgDev), bedDev, wakeDev };
}
