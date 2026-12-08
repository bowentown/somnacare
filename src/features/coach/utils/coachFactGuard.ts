import type { SleepRecord } from '../../../shared/types/sleep';
import { nightsOnly } from '../../sleep/utils/recordFilter';

export interface CoachFactCheckResult {
  ok: boolean;
  reason?: string;
}

const CN_DIGIT_MAP: Record<string, number> = {
  零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 半: 0.5,
};

function normalizeDigits(text: string): string {
  return text.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

function normalizeUnit(unit: string): string {
  if (unit === '钟头' || unit === 'h' || unit === 'H') return '小时';
  if (unit === '％') return '%';
  if (unit === '日' || unit === '晚') return '天';
  return unit;
}

function addAllowed(map: Map<string, Set<number>>, unit: string, value: number): void {
  if (!Number.isFinite(value)) return;
  const u = normalizeUnit(unit);
  const set = map.get(u) ?? new Set<number>();
  set.add(Number(value.toFixed(1)));
  set.add(Math.round(value));
  map.set(u, set);
}

/**
 * 从真实睡眠记录与 personalCtx 提取用户个人睡眠事实白名单（F17）：
 * 仅允许云端回复在陈述用户个人睡眠数据时引用这里能核对的数值，杜绝零记录幻觉或编造评分/时长/深睡占比。
 */
export function buildAllowedCoachFacts(
  records: SleepRecord[],
  personalCtx = '',
): {
  hasRecords: boolean;
  allowedByUnit: Map<string, Set<number>>;
  allowedClocks: Set<string>;
} {
  const nights = nightsOnly(records);
  const recent = nights.slice(0, 7);
  const allowedByUnit = new Map<string, Set<number>>();
  const allowedClocks = new Set<string>();

  if (recent.length > 0) {
    addAllowed(allowedByUnit, '天', recent.length);
    addAllowed(allowedByUnit, '天', nights.length);

    const avg = (f: (r: SleepRecord) => number) =>
      recent.reduce((sum, r) => sum + f(r), 0) / recent.length;
    const avgScore = Math.round(avg((r) => r.sleepScore));
    const avgDurMin = Math.round(avg((r) => r.durationMinutes));
    const avgDeepMin = Math.round(avg((r) => r.deepSleepMinutes));
    const avgEff = Math.round(avg((r) => r.sleepEfficiency));
    const avgDeepPct = Math.round((avgDeepMin / Math.max(1, avgDurMin)) * 100);

    addAllowed(allowedByUnit, '分', avgScore);
    addAllowed(allowedByUnit, '分钟', avgDurMin);
    addAllowed(allowedByUnit, '分', avgDurMin);
    addAllowed(allowedByUnit, '小时', avgDurMin / 60);
    addAllowed(allowedByUnit, '分钟', avgDeepMin);
    addAllowed(allowedByUnit, '分', avgDeepMin);
    addAllowed(allowedByUnit, '%', avgDeepPct);
    addAllowed(allowedByUnit, '%', avgEff);

    for (const r of recent) {
      addAllowed(allowedByUnit, '分', r.sleepScore);
      addAllowed(allowedByUnit, '分钟', r.durationMinutes);
      addAllowed(allowedByUnit, '分', r.durationMinutes);
      addAllowed(allowedByUnit, '小时', r.durationMinutes / 60);
      addAllowed(allowedByUnit, '小时', Math.floor(r.durationMinutes / 60));
      addAllowed(allowedByUnit, '分钟', r.durationMinutes % 60);
      addAllowed(allowedByUnit, '分', r.durationMinutes % 60);
      addAllowed(allowedByUnit, '分钟', r.deepSleepMinutes);
      addAllowed(allowedByUnit, '分', r.deepSleepMinutes);
      addAllowed(allowedByUnit, '分钟', r.remSleepMinutes);
      addAllowed(allowedByUnit, '分钟', r.lightSleepMinutes);
      addAllowed(allowedByUnit, '分钟', r.awakeMinutes);
      addAllowed(allowedByUnit, '%', r.sleepEfficiency);
      addAllowed(allowedByUnit, '%', Math.round((r.deepSleepMinutes / Math.max(1, r.durationMinutes)) * 100));
      addAllowed(allowedByUnit, '%', Math.round((r.remSleepMinutes / Math.max(1, r.durationMinutes)) * 100));
      if (typeof r.latencyMinutes === 'number') {
        addAllowed(allowedByUnit, '分钟', r.latencyMinutes);
        addAllowed(allowedByUnit, '分', r.latencyMinutes);
      }
      if (typeof r.wakeCount === 'number') {
        addAllowed(allowedByUnit, '次', r.wakeCount);
      }
      if (/^\d{2}:\d{2}$/.test(r.bedtime)) allowedClocks.add(r.bedtime);
      if (/^\d{2}:\d{2}$/.test(r.wakeTime)) allowedClocks.add(r.wakeTime);
    }
  }

  // 同时吸收 personalCtx 明确传给模型的数值与时刻（保持 prompt 与校验口径一致）
  const normCtx = normalizeDigits(personalCtx);
  for (const m of normCtx.matchAll(/(\d+(?:\.\d+)?)\s*(小时|钟头|分钟|分|次|%|％|天|日|晚|h|H)/g)) {
    const val = Number(m[1]);
    if (Number.isFinite(val)) addAllowed(allowedByUnit, m[2], val);
  }
  for (const m of normCtx.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g)) {
    allowedClocks.add(`${m[1].padStart(2, '0')}:${m[2]}`);
  }

  return { hasRecords: recent.length > 0, allowedByUnit, allowedClocks };
}

/** 强个人睡眠结果归因特征：提及用户昨晚/近期真实睡况、评分、深睡占比、效率等 */
const PERSONAL_CLAIM_RE =
  /(?:你|您)(?:昨晚|昨夜|上一晚|昨晚睡|昨夜睡|最近|近\d+[晚天日]|本周|这周|平均|目前|的睡眠|这次|上次|睡了|醒了|评分|得分|深睡|效率)|(?:昨晚|昨夜|上一晚|最近一晚)(?:睡了|共睡|睡眠|评分|得分|深睡|效率|就寝|起床|醒来|夜醒|入睡)|(?:睡眠评分|综合得分|睡眠得分|深睡占比|睡眠效率)(?:为|是|达|达到|约|约莫|只有|高达|仅)?\s*\d/;

/** 通用建议/科普规范语境：不将其中的健康建议数字误判为编造个人记录 */
const ADVICE_OR_NORM_RE =
  /(?:建议|推荐|可以|试试|尝试|尽量|避免|提前|推迟|控制|保持|规律|限制|减少|间隔|离开床|成年人|成人|一般|通常|正常|理想|标准|健康|范围|半衰期|呼吸引导|呼吸法|室温|光线|咖啡因|午睡控制|小睡控制|不超过|至少|左右)/;

/** 传感器实测虚假声称检测（数据诚实底线：无脑电/体动传感器） */
const FALSE_SENSOR_CLAIM_RE = /(?:传感器实测|脑电实测|脑波监测|体动仪测得|实测深睡)/;

function isNumberAllowed(allowedByUnit: Map<string, Set<number>>, unit: string, value: number): boolean {
  const u = normalizeUnit(unit);
  const set = allowedByUnit.get(u);
  if (!set || set.size === 0) return false;
  for (const allowed of set) {
    // 容忍展示层四舍五入的 0.1 误差（如 7.46h → 7.5h）或 1% / 1 分整数舍入
    const tol = u === '小时' ? 0.15 : u === '%' ? 1 : 0.05;
    if (Math.abs(allowed - value) <= tol) return true;
  }
  return false;
}

/**
 * 校验 AI 顾问云端回复是否编造用户个人睡眠事实或虚标传感器实测（F17）：
 * - 对一般科普与可执行建议中的数字（如「提前20分钟离屏」「成年人建议睡7-9小时」「睡前6小时避免咖啡因」）予以放行；
 * - 对声称用户个人睡眠结果的数值（评分、时长、深睡占比、效率、夜醒、时刻）严格核对真实记录白名单；
 * - 零记录时若声称用户昨晚睡了多久、得了多少分或深睡占比多少，直接拒收以便回退本地规则引擎。
 */
export function validateCoachReplyFacts(
  replyText: string,
  records: SleepRecord[],
  personalCtx = '',
): CoachFactCheckResult {
  const norm = normalizeDigits(replyText).trim();
  if (!norm) return { ok: false, reason: 'empty-reply' };

  if (FALSE_SENSOR_CLAIM_RE.test(norm)) {
    return { ok: false, reason: 'false-sensor-claim' };
  }

  const { hasRecords, allowedByUnit, allowedClocks } = buildAllowedCoachFacts(records, personalCtx);
  const clauses = norm
    .split(/[。！？!?\n；;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const clause of clauses) {
    const isPersonal = PERSONAL_CLAIM_RE.test(clause);
    if (!isPersonal) continue;

    // 若整句是明确建议语境且不含强个人结果断言（如「建议你今晚提前20分钟离屏」），跳过科普数字误拦
    const hasStrongResultAssertion =
      /(?:昨晚|昨夜|上一晚|最近一晚)(?:睡了|共睡|评分|得分|深睡|效率|就寝|起床|醒来|夜醒)|(?:你|您)(?:昨晚|昨夜)?(?:睡了|共睡|平均睡)|(?:睡眠评分|综合得分|睡眠得分|深睡占比|睡眠效率)(?:为|是|达|达到|约|高达|仅)?\s*\d/.test(
        clause,
      );
    if (!hasStrongResultAssertion && ADVICE_OR_NORM_RE.test(clause)) {
      continue;
    }

    // 针对带建议尾部的混合句（如「你昨晚睡了9.3小时，建议提前20分钟离屏」），按逗号拆短语分别评估
    const phrases = clause.split(/[，,]+/).map((p) => p.trim()).filter(Boolean);
    for (const phrase of phrases) {
      const phraseIsAdviceOnly =
        ADVICE_OR_NORM_RE.test(phrase) &&
        !/(?:昨晚|昨夜|上一晚|最近一晚|睡了|共睡|评分|得分|深睡占比|睡眠效率|夜醒|平均)/.test(phrase);
      if (phraseIsAdviceOnly) continue;

      // 1. 阿拉伯数字 + 数据单位核验
      for (const m of phrase.matchAll(/(\d+(?:\.\d+)?)\s*(小时|钟头|分钟|分|次|%|％|天|日|晚|h|H)/g)) {
        const val = Number(m[1]);
        const unit = m[2];
        const before = phrase.slice(Math.max(0, (m.index ?? 0) - 2), m.index ?? 0);
        if (before.endsWith('第')) continue;
        // 豁免「0晚 / 0条」诚实零记录表述
        if (!hasRecords && val === 0 && (unit === '晚' || unit === '天' || unit === '日' || unit === '次')) {
          continue;
        }
        if (!hasRecords) {
          return { ok: false, reason: `unverified-personal-metric-no-records:${m[1]}${unit}` };
        }
        if (!isNumberAllowed(allowedByUnit, unit, val)) {
          return { ok: false, reason: `unverified-personal-metric:${m[1]}${unit}` };
        }
      }

      // 2. 中文数字 + 强睡眠结果单位核验（如「你昨晚睡了九小时」）
      for (const [cn, val] of Object.entries(CN_DIGIT_MAP)) {
        const cnMatch = phrase.match(new RegExp(`(?:睡了|共睡|平均|评分|得分|深睡|夜醒)${cn}\\s*(小时|钟头|分钟|分|次)`));
        if (!cnMatch) continue;
        if (!hasRecords || !isNumberAllowed(allowedByUnit, cnMatch[1], val)) {
          return { ok: false, reason: `unverified-personal-cn-metric:${cn}${cnMatch[1]}` };
        }
      }

      // 3. 个人起卧时刻 HH:MM 核验
      for (const m of phrase.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g)) {
        const clock = `${m[1].padStart(2, '0')}:${m[2]}`;
        if (!hasRecords || !allowedClocks.has(clock)) {
          return { ok: false, reason: `unverified-personal-clock:${clock}` };
        }
      }
    }
  }

  return { ok: true };
}
