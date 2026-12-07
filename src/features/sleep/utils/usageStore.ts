/**
 * 使用行为数据的共享 store（P3）：幂等加载 + 订阅，
 * 首页（提议）与趋势页（对照卡）共用一份原生查询结果，
 * 调用次数不因多处挂载而增加。失败静默——提议消失，其他功能不受影响。
 */
import { refreshUsageDays, cachedUsageDays, registerUsageClearListener, type UsageDay } from './usageSignal';
import { isNativePlatform } from './nativeAlarmScheduler';

// 缓存必须会过期：App 常驻过夜的用户第二天早上要能查到新一晚的信号，
// 否则提议永远不出现（此前必须杀进程才刷新）。半小时足够去重多处挂载。
const CACHE_TTL_MS = 30 * 60 * 1000;

// 按 key（days|chronotype）独立分槽缓存，防止首页 2|night 与趋势页 7|night 互相顶掉
const cacheByKey = new Map<string, { list: UsageDay[]; at: number }>();
let latestCache: UsageDay[] | null = null;
// 在途查询按 key 分开登记（第 54 轮）：单槽 loading 会被 2 天/7 天两个
// 并发请求互相顶掉——A resolve 时清掉 B 的登记，重复查询且短暂旧数据
const loadingByKey = new Map<string, Promise<UsageDay[]>>();
const subscribers = new Set<(days: UsageDay[]) => void>();
// 单调代次：clearUsageStoreCache() 递增，确保在途旧查询返回时不会把清库前的数据回写进缓存或删掉新请求
let clearEpoch = 0;

export function clearUsageStoreCache(): void {
  clearEpoch += 1;
  cacheByKey.clear();
  latestCache = null;
  loadingByKey.clear();
  for (const fn of subscribers) fn([]);
}
registerUsageClearListener(clearUsageStoreCache);

function keyOf(days: number, chronotype: 'night' | 'day' | 'irregular'): string {
  return `${days}|${chronotype}`;
}

function emit(list?: UsageDay[]) {
  const payload = list ?? latestCache;
  if (payload) for (const fn of subscribers) fn(payload);
}

function load(days: number, chronotype: 'night' | 'day' | 'irregular'): Promise<UsageDay[]> {
  const key = keyOf(days, chronotype);
  // 在途查询按参数去重：首页 2 天与趋势页 7 天是两个不同的请求，
  // 不能互相复用对方的 promise（否则趋势卡会拿到 2 天的数据）
  const inflight = loadingByKey.get(key);
  if (inflight) return inflight;
  const epoch = clearEpoch;
  let p!: Promise<UsageDay[]>;
  p = refreshUsageDays(days, chronotype)
    .then((list) => {
      if (loadingByKey.get(key) === p) loadingByKey.delete(key);
      if (epoch !== clearEpoch) return [];
      // 空结果不入缓存（第 42 轮授权流 e2e 实证）：授权前的查询被原生拒绝时
      // refreshUsageDays 静默回退空数组——把它连同 30min TTL 一起缓存，会让
      // 授权后的重跑继续拿到空数据，卡片直到 TTL 过期或重启才可能出现。
      // 空 = "此刻没有数据"，不是"数据就是这么空"
      if (list.length > 0) {
        cacheByKey.set(key, { list, at: Date.now() });
        latestCache = list;
      }
      emit(list.length > 0 ? list : undefined);
      return list;
    })
    .catch(() => {
      if (loadingByKey.get(key) === p) loadingByKey.delete(key);
      if (epoch !== clearEpoch) return [];
      return cachedUsageDays();
    });
  loadingByKey.set(key, p);
  return p;
}

/** 幂等加载：同参数且未过期直接复用；仅 native 且未加载才真的查。 */
export function ensureUsageLoaded(days = 2, chronotype: 'night' | 'day' | 'irregular' = 'night'): Promise<UsageDay[]> {
  if (!isNativePlatform() || chronotype === 'irregular') return Promise.resolve([]);
  const entry = cacheByKey.get(keyOf(days, chronotype));
  if (entry && Date.now() - entry.at < CACHE_TTL_MS) {
    return Promise.resolve(entry.list);
  }
  return load(days, chronotype);
}

/** 强制重查（趋势页"刷新"入口）：成功后回流共享缓存，提议侧同步拿到新数据。 */
export function forceRefreshUsage(days: number, chronotype: 'night' | 'day' | 'irregular'): Promise<UsageDay[]> {
  if (!isNativePlatform() || chronotype === 'irregular') return Promise.resolve([]);
  return load(days, chronotype);
}

export function subscribeUsage(fn: (days: UsageDay[]) => void): () => void {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

export function getCachedUsageDays(): UsageDay[] {
  return latestCache ?? cachedUsageDays();
}
