/**
 * 提议引擎（P3 核心）：把昨晚的手机使用信号转成一条【待确认】的睡眠提议。
 *
 * 铁律（第 20 轮方案 §决策 1）：只预填，不自动写入——lastActive 是行为性
 * 信号（放下手机 ≠ 入睡），误判写库会污染评分/规律度/图鉴能量。
 *
 * 日期口径（第 51 轮口径统一）：targetDate = 夜归属（放下手机那晚的
 * 日历日，nightKeyOfBed 由 bedtime epoch 直接取）。历史包袱说明：
 *  - UsageDay.date 本来就是夜归属键（原生聚合按 −12h 分桶）——此前的
 *    "必须差一天"警告只属于旧口径（醒来那天），旧实现因怕落错晚而从
 *    wakeMs 重建；口径统一后这个坑整个消失，启发式与原生终于同键
 *  - 凌晨放下的夜（00:36→08:31）归 00:36 那天（前一晚），与用户直觉一致
 */
import { SleepRecord } from '../../../shared/types/sleep';
import { circularMedian, shortArc, clockMinutes } from '../../../shared/utils/clockMath';
import { nightsOnly } from './recordFilter';
import { fitSleepModel, modelWindowStart } from './sleepModel';
import { nightKeyOfBed } from '../../../shared/utils/dateUtils';
import { registerUsageClearListener, type UsageDay } from './usageSignal';

export interface Proposal {
  targetDate: string;        // 夜归属：放下手机那晚的日历日（YYYY-MM-DD）
  bedtime: string;           // 'HH:MM' 放下手机
  wakeTime: string;          // 'HH:MM' 第一次拿起
  bedtimeMs: number;         // epoch（构建记录用）
  wakeMs: number;
  windowMinutes: number;
  confidence: 'high' | 'medium' | 'low';
  nightPickups: number;
}

export interface ProposalInput {
  usageDays: UsageDay[];
  chronotype?: 'night' | 'day' | 'irregular';
  records: SleepRecord[];
  sessionActive: boolean;
  handledDate?: string | null;
  now?: Date;
}

/** 单个 HH:mm + 夜归属键 → epoch（凌晨事件归 dateKey 的次一日历日）。 */
export function epochOfEvent(dateKey: string, hhmm: string, kind: 'lastActive' | 'firstActive', isDay = false): number {
  const [y, mo, d] = dateKey.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  // 夜间作息：firstActive 恒在晨窗（04–12 点）→ 日历日 = dateKey + 1；
  // lastActive：18–24 点 = dateKey 当天，0–6 点 = dateKey + 1。
  // 白天作息：原生端按自然日分桶（放下 06–18 / 醒来 12–20 都在 dateKey 当天）→ 不平移
  const dayShift = isDay ? 0 : kind === 'firstActive' ? 1 : h >= 18 ? 0 : 1;
  return new Date(y, mo - 1, d + dayShift, h, mi, 0, 0).getTime();
}

/**
 * computeProposal 的带轨迹版本：模型诊断卡的"自检"需要知道启发式
 * 【被哪道门拦住】——此前整条链路失败是静默的（返回 null 无任何解释），
 * 用户在真机上永远无法区分"没数据"和"被闸门拒绝"（第 42 轮实证的
 * "自动记录提议永不出现"正是这样漏进线上的）。
 */
export function computeProposalTraced(input: ProposalInput): { proposal: Proposal | null; block: string } {
  const now = input.now ?? new Date();
  if (input.chronotype === 'irregular') return { proposal: null, block: '作息类型=不规律：自动提议整体关闭（设计内）' };
  if (input.sessionActive) return { proposal: null, block: '有进行中的监测会话：不出提议' };
  if (input.usageDays.length === 0) return { proposal: null, block: '没有手机使用数据（未授权 / 原生查询失败 / 内核过旧）' };

  // 只提议最近一晚（决策 2）：取最后一晚（时间序末尾）
  const day = input.usageDays[input.usageDays.length - 1];
  if (!day) return { proposal: null, block: '使用数据为空' };

  if (!day.lastActive || !day.firstActive) return { proposal: null, block: `最近一夜（${day.date}）信号不全：放下/拿起时刻缺失，不编数字` };

  // gate 7（防御性复验，Java 已保证；缓存数据可能陈旧畸形）。
  // 窗口必须跟原生端 UsageSignalPlugin 的采样窗口同源——day 作息此前被
  // 硬编码的夜间窗口整段拒绝，设置页宣称的"白天为主自动提议"实际从不触发
  const isDay = input.chronotype === 'day';
  const bedH = parseInt(day.lastActive.split(':')[0], 10);
  const wakeH = parseInt(day.firstActive.split(':')[0], 10);
  const bedOk = isDay ? bedH >= 6 && bedH < 18 : bedH >= 18 || bedH < 6;
  const wakeOk = isDay ? wakeH >= 12 && wakeH < 20 : wakeH >= 4 && wakeH < 12;
  if (!bedOk || !wakeOk) return { proposal: null, block: `最近一夜（${day.date}）信号 ${day.lastActive}→${day.firstActive} 不在采样窗口内（防御性拒绝）` };

  const bedtimeMs = epochOfEvent(day.date, day.lastActive, 'lastActive', isDay);
  const wakeMs = epochOfEvent(day.date, day.firstActive, 'firstActive', isDay);
  if (!(wakeMs > bedtimeMs)) return { proposal: null, block: '时序异常（拿起早于放下），防御性拒绝' };

  const windowMinutes = Math.round((wakeMs - bedtimeMs) / 60000);
  if (windowMinutes < 240 || windowMinutes > 960) return { proposal: null, block: `窗口 ${Math.floor(windowMinutes / 60)}h${windowMinutes % 60}m 不在 4h–16h 内` };

  // ★ targetDate = 夜归属（第 51 轮口径统一）：属于"放下手机那晚"。
  //   此前是醒来那天——凌晨放下的夜猫子每天会把昨晚的分数挂到今天
  //   （真机 10-15 实证）。由 bedtimeMs 的夜归属直接取。
  const targetDate = nightKeyOfBed(bedtimeMs, isDay ? 'day' : 'night');

  // 陈旧防御（第 37 轮）：usage 缓存长期未刷新时（久不开 App/查询失败回退
  // 旧缓存），提议可能指向好几天前的那晚——"补发旧账"没有确认价值。
  // 超过 3 天的目标夜直接不提议（模型路径的窗口本身锚定 now，无此问题）
  const today0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target0 = new Date(targetDate + 'T00:00:00').getTime();   // 夜归属锚
  if ((today0 - target0) / 86400000 > 3) return { proposal: null, block: `目标夜 ${targetDate} 已超过 3 天（陈旧缓存），不补发旧账` };

  // gate 4：已有夜睡记录 → 不提议。必须只看夜睡——小睡与夜睡共存是合法状态
  // （mergeRecord 契约），下午记了午睡不该把"昨晚还没确认"的提议挡掉
  if (nightsOnly(input.records).some((r) => r.date === targetDate)) return { proposal: null, block: `目标夜 ${targetDate} 已有夜睡记录（尊重用户）` };
  if (input.handledDate === targetDate) return { proposal: null, block: `目标夜 ${targetDate} 已被你处理过（确认/改一下/忽略）` };


  // gate 8：置信度 = 与历史就寝中位数（近 14 晚）的偏差（用你自己的历史判据）
  // 置信度判据用【夜睡】历史（小睡是资产不是作息）。中位数必须用【圆周】口径——
  // 第 42 轮实证：就寝横跨午夜（23:4x / 00:3x 混合）时线性中位会落到中午
  // （如 12:05），与 00:33 的短弧偏差 692 分钟 → 恒判"低置信" → 永不出卡。
  // 模型路径（computeModelProposal）一直是圆周中位，这条回退路径漏修了
  const history = nightsOnly(input.records)
    .slice(0, 14)
    .map((r) => clockMinutes(r.bedtime));
  let confidence: 'high' | 'medium' | 'low';
  if (history.length < 3) {
    confidence = 'medium';
  } else {
    const med = circularMedian(history);
    const diff = shortArc(clockMinutes(day.lastActive), med);
    confidence = diff <= 90 ? 'high' : diff <= 180 ? 'medium' : 'low';
  }
  if (confidence === 'low') return { proposal: null, block: `与历史就寝中位数的偏差超过 3 小时（低置信，不预填错值）` };

  return {
    proposal: {
      targetDate,
      bedtime: day.lastActive,
      wakeTime: day.firstActive,
      bedtimeMs,
      wakeMs,
      windowMinutes,
      confidence,
      nightPickups: day.nightPickups,
    },
    block: '',
  };
}

export function computeProposal(input: ProposalInput): Proposal | null {
  return computeProposalTraced(input).proposal;
}

/**
 * 模型化提议（第 26 轮）：用 SensibleSleep 贝叶斯切换点模型替代
 * "固定窗内最后一次熄屏"的启发式（起夜会把就寝顶到后半夜的结构性缺陷）。
 *
 * 回退策略（关键设计，第 42 轮真机自检后按拒绝原因细化）：
 *  - fallbackAllowed=true 当【模型跑不了】（数据不足/非 native）或【拒绝原因是
 *    先验错位】——先验中心偏差 >3h 只说明"先验猜错了作息"（晚睡用户 + 记录
 *    <3 晚时先验是缺省 23:30/07:00），不是"没睡"的证据；对它放行启发式回退，
 *    用户才有确认通路让先验学会真实作息。启发式自己的 4–16h 窗口与置信门
 *    仍然兜底（真通宵的"假窗"普遍 <4h，过不了）。
 *  - 其余拒绝（λ 对比度不足 / Δ 不足 / 未检出可信睡眠段）= 证据本身不支持
 *    存在睡眠 → proposal=null 且 fallbackAllowed=false——绝不回退，否则旧
 *    算法会把"通宵没睡"报成一次睡眠，正是本方案要根治的场景
 *
 * 先验中心（模型的命门，§4.2）：优先用用户确认的夜睡记录中位数（近 14 晚），
 * 其次用作息类型默认值。模型推断中位数偏离先验 >3h 会在模型层直接拒绝
 * （不静默改先验——错误会自我强化）。
 */
export interface ModelProposalInput {
  events: number[];
  offEvents?: number[];
  rawOnEvents?: number[];
  observedUntil: number;
  chronotype: 'night' | 'day' | 'irregular';
  records: SleepRecord[];
  sessionActive: boolean;
  handledDate?: string | null;
  now?: Date;
}

export interface ModelProposalResult {
  proposal: Proposal | null;
  fallbackAllowed: boolean;
  /** 第 42 轮诊断：模型原始状态与原因（不改变任何决策语义，仅供自检显示） */
  fit?: { status: 'ok' | 'insufficient' | 'rejected' | 'skipped'; reason: string };
  /** fit=ok 但提议仍为 null 时的事由（gate 2/4/6/置信），fit 未跑时缺省 */
  block?: string;
}

// 拟合结果缓存（单条）：键见 computeModelProposal 内注释；
// observedUntil 按 5 分钟时间桶归一进 fitKey，同时留存原始毫秒值与事件计数供近似命中判定
const OBSERVED_BUCKET_MS = 5 * 60_000;
const MIN_MODEL_EVENTS_THRESHOLD = 30;
let fitCache: {
  events: number[];
  key: string;
  outcome: ReturnType<typeof fitSleepModel>;
  observedUntil: number;
  eventCount: number;
  offCount: number;
  rawOnCount: number;
} | null = null;

/** 清空单条拟合缓存（测试或清理使用数据时调用）。 */
export function clearProposalFitCache(): void {
  fitCache = null;
}
registerUsageClearListener(clearProposalFitCache);

export function computeModelProposal(input: ModelProposalInput): ModelProposalResult {
  if (input.chronotype === 'irregular') return { proposal: null, fallbackAllowed: false, fit: { status: 'skipped', reason: '作息类型=不规律：自动提议整体关闭（设计内）' } };  // gate 0
  if (input.sessionActive) return { proposal: null, fallbackAllowed: false, fit: { status: 'skipped', reason: '有进行中的监测会话：不出提议' } };               // gate 5

  // 先验中心：确认夜睡中位数（≥3 晚）→ 作息类型默认。
  // ★ 必须用圆周中位数——就寝横跨午夜时线性中位会偏 ~2.5h（模型命门）
  const nights = nightsOnly(input.records).slice(0, 14);
  const hasHabit = nights.length >= 3;
  const habitBedMin = hasHabit ? circularMedian(nights.map((r) => clockMinutes(r.bedtime))) : undefined;
  const habitWakeMin = hasHabit ? circularMedian(nights.map((r) => clockMinutes(r.wakeTime))) : undefined;

  // 拟合缓存：events 数组在 usageSignal 的 30min TTL 内是同一引用，而
  // records/handledDate 的每次变化都会触发 effect 重跑——坐标上升不必重跑。
  // 1) observedUntil 按 5 分钟桶归一，否则毫秒级推进会让 fitKey 每次变化、导致 approximateHit 恒假；
  // 2) offEvents / rawOnEvents 在 fitKey 中只记存在位（而非精确长度），允许同 5 分钟桶内少量新亮灭屏
  //    依然命中 approximateHit，同时在从无到有或大跨度变化时精准失效；
  // 3) 缓存命中后 gate 4/6/窗口闸仍全量复查（它们不进缓存键，语义不变）
  const observedBucket = Math.floor(input.observedUntil / OBSERVED_BUCKET_MS);
  const offCount = input.offEvents?.length ?? 0;
  const rawOnCount = input.rawOnEvents?.length ?? 0;
  const fitKey = `${input.chronotype === 'day' ? 'day' : 'night'}|${habitBedMin ?? ''}|${habitWakeMin ?? ''}|${observedBucket}|${modelWindowStart((input.now ?? new Date()).getTime(), input.chronotype === 'day' ? 'day' : 'night', habitBedMin, habitWakeMin)}|${offCount > 0 ? 1 : 0}|${rawOnCount > 0 ? 1 : 0}`;
  let fit: ReturnType<typeof fitSleepModel>;
  const exactHit =
    !!fitCache &&
    fitCache.events === input.events &&
    fitCache.key === fitKey &&
    fitCache.offCount === offCount &&
    fitCache.rawOnCount === rawOnCount;
  // 近似命中（第 51 轮审计 P1 + v1.44 M3 真正生效）：后台恢复的 force 刷新总换出新数组引用，
  // 同一 5 分钟桶且数据量级未剧变（且不跨越 0 / MIN_EVENTS 下界）时直接复用
  const approximateHit =
    !!fitCache &&
    fitCache.key === fitKey &&
    input.events.length > 0 &&
    fitCache.eventCount > 0 &&
    (input.events.length < MIN_MODEL_EVENTS_THRESHOLD) === (fitCache.eventCount < MIN_MODEL_EVENTS_THRESHOLD) &&
    Math.abs(input.observedUntil - fitCache.observedUntil) < 30 * 60_000 &&
    Math.abs(input.events.length - fitCache.eventCount) < 50 &&
    Math.abs(offCount - fitCache.offCount) < 10 &&
    Math.abs(rawOnCount - fitCache.rawOnCount) < 10;
  if (fitCache && (exactHit || approximateHit)) {
    fit = fitCache.outcome;
  } else {
    fit = fitSleepModel({
      events: input.events,
      offEvents: input.offEvents,
      rawOnEvents: input.rawOnEvents,
      observedUntil: input.observedUntil,
      chronotype: input.chronotype === 'day' ? 'day' : 'night',
      habitBedMin,
      habitWakeMin,
      now: (input.now ?? new Date()).getTime(),
    });
    fitCache = {
      events: input.events,
      key: fitKey,
      outcome: fit,
      observedUntil: input.observedUntil,
      eventCount: input.events.length,
      offCount,
      rawOnCount,
    };
  }
  if (fit.status === 'insufficient') {
    return { proposal: null, fallbackAllowed: true, fit: { status: 'insufficient', reason: fit.reason } };   // 跑不了模型 → 旧算法顶上
  }
  if (fit.status === 'rejected') {
    // 按拒绝原因分流：先验错位（晚睡作息/记录不足）放行回退，证据型拒绝不放行
    return {
      proposal: null,
      fallbackAllowed: fit.code === 'prior-mismatch',
      fit: { status: 'rejected', reason: fit.reason },
    };
  }

  const targetDate = fit.targetDate;
  if (nightsOnly(input.records).some((r) => r.date === targetDate)) {
    return { proposal: null, fallbackAllowed: false, fit: { status: 'ok', reason: `Δ=${fit.delta} · ${fit.nightsFitted} 夜` }, block: `目标夜 ${targetDate} 已有夜睡记录（尊重用户）` };  // gate 4：已有记录
  }
  if (input.handledDate === targetDate) {
    return { proposal: null, fallbackAllowed: false, fit: { status: 'ok', reason: `Δ=${fit.delta} · ${fit.nightsFitted} 夜` }, block: `目标夜 ${targetDate} 已被你处理过` };  // gate 6：已处理过
  }

  const windowMinutes = Math.round((fit.wakeMs - fit.bedtimeMs) / 60000);
  if (windowMinutes < 240 || windowMinutes > 960) {
    return { proposal: null, fallbackAllowed: false, fit: { status: 'ok', reason: `Δ=${fit.delta} · ${fit.nightsFitted} 夜` }, block: `窗口 ${Math.floor(windowMinutes / 60)}h${windowMinutes % 60}m 不在 4h–16h 内` };  // gate 2（比模型 [3,14]h 更紧）
  }

  // 置信度：Δ 映射（实测正常夜 710–830、真实用户 865–1573）
  const confidence = fit.delta >= 800 ? 'high' : fit.delta >= 300 ? 'medium' : null;
  if (!confidence) return { proposal: null, fallbackAllowed: false, fit: { status: 'ok', reason: `Δ=${fit.delta} · ${fit.nightsFitted} 夜` }, block: `似然比 Δ=${fit.delta} 不足以支撑提议（<300）` };

  return {
    proposal: {
      targetDate,
      bedtime: fit.bedtime,
      wakeTime: fit.wakeTime,
      bedtimeMs: fit.bedtimeMs,
      wakeMs: fit.wakeMs,
      windowMinutes,
      confidence,
      nightPickups: fit.sleepEventsInTarget,
    },
    fallbackAllowed: false,
    fit: { status: 'ok', reason: `Δ=${fit.delta} · λ比=${fit.lambdaRatio.toFixed(1)} · ${fit.nightsFitted} 夜` },
  };
}
