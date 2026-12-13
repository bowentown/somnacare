/**
 * 关怀通知矩阵（第 124 轮）：补齐通知面最后两块拼图。
 *
 *  1. 晨间确认提醒（手动档监测）：开始夜间监测时排一条次日 09:00 的
 *     "确认昨晚记录"，记录保存即撤销——手动档此前过夜后无任何召回，
 *     是记录断更的第一大来源；
 *  2. 断记召回：连续 ≥2 晚没记录（petContext 口径）→ 排一条本周 21:00
 *     （入睡决策时刻）的温和提醒，每周至多一条；恢复记录后自动撤销。
 *
 * 诚实边界：
 *  - 只在 native 生效（Web 无过夜监测场景，无通知价值）；
 *  - 召回是"应用最后一次运行时排下的"——App 被杀后通知仍会响（已排入
 *    系统），但内容基于最后打开时的数据，不承诺实时；
 *  - 文案不写具体断记天数（petContext 封顶 14，超报即编造）；
 *  - 权限沿用提议通知的"至多主动请求一次"纪律（复用其 prompted 键）；
 *  - ID 分区：晨间 2_000_000+、召回 3_000_000+（闹钟 <1M、提议 ≥1M，
 *    互不踩）。
 */
import { petContext } from '../../pet/utils/petContext';
import { nativePlugin } from '../../../shared/native/nativeBridge';
import { SleepRecord } from '../../../shared/types/sleep';

const MORNING_ENABLED = 'somnacare_notify_morning';
const RECALL_ENABLED = 'somnacare_notify_recall';
const MORNING_KEY = 'somnacare_morning_notified';
const RECALL_WEEK_KEY = 'somnacare_recall_week';
export const CARE_CHANNEL_ID = 'somnacare-care';
const MORNING_MIN_ID = 2_000_000;
const RECALL_MIN_ID = 3_000_000;

function plugin(): any {
  return nativePlugin('LocalNotifications');
}

function dayId(dateKey: string, min: number): number {
  const t = Date.parse(`${dateKey}T00:00:00`);
  const day = Number.isFinite(t) ? Math.floor(t / 86400000) : 0;
  return min + (((day % 100000) + 100000) % 100000);
}

/** 晨间通知时刻：now 之后最近的 09:00（22:00 开监测 → 明早；07:00 补开 → 今早） */
export function morningAt9From(now: Date): Date {
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0, 0, 0);
  if (now.getHours() < 9) at.setDate(at.getDate() - 1);
  return at;
}

/** 召回通知时刻：now 之后最近的 21:00（20:59 → 今晚；21:00+ → 明晚） */
export function recallAt21From(now: Date): Date {
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 21, 0, 0, 0);
  if (now.getTime() >= at.getTime()) at.setDate(at.getDate() + 1);
  return at;
}

/** 周键（周一为界，与 weekReport 口径一致）：召回每周至多一条的去重依据 */
export function weekKeyOf(now: Date): string {
  const dow = (now.getDay() + 6) % 7;
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dow);
  return `${monday.getFullYear()}-${monday.getMonth() + 1}-${monday.getDate()}`;
}

async function ensureChannelAndPerm(interactive = false): Promise<boolean> {
  const pl = plugin();
  if (!pl) return false;
  try {
    let perm = await pl.checkPermissions?.();
    if (perm?.display !== 'granted') {
      let prompted = false;
      try {
        prompted = localStorage.getItem('somnacare_proposal_notif_prompted') === '1';
      } catch {
        /* 存储不可用时按未申请过权限处理 */
      }
      if (prompted && !interactive) return false;
      try {
        localStorage.setItem('somnacare_proposal_notif_prompted', '1');
      } catch {
        /* 仅记录已提示标记，写盘受限时继续向系统申请权限 */
      }
      perm = await pl.requestPermissions?.();
    }
    if (perm?.display !== 'granted') return false;
    try {
      await pl.createChannel?.({
        id: CARE_CHANNEL_ID,
        name: '睡眠关怀提醒',
        description: '晨间确认与断记召回的温和提醒',
        importance: 3,
        visibility: 1,
      });
    } catch {
      /* 渠道已存在或旧系统不支持时静默跳过，不阻断后续排程 */
    }
    return true;
  } catch {
    return false;
  }
}

let morningSyncSeq = 0;
/** R08：记录晨间提醒最新意图归属，防止旧排程晚到时把随后重新开启的新通知误撤销 */
let morningIntent:
  | { kind: 'schedule'; notifId: number; nightKey: string; seq: number; hadActiveSession: boolean }
  | { kind: 'cancelled'; notifId: number | null; seq: number }
  | null = null;

function isBedtimeSessionActive(): boolean {
  try {
    const raw = Number(localStorage.getItem('somnacare_bedtime_start'));
    return Number.isFinite(raw) && raw > 0;
  } catch {
    return false;
  }
}

function isMorningSwitchEnabled(): boolean {
  try {
    return localStorage.getItem(MORNING_ENABLED) !== '0';
  } catch {
    return true;
  }
}

function isOwnedByNewerMorningSchedule(notifId: number, mySeq: number): boolean {
  if (!morningIntent || morningIntent.kind !== 'schedule') return false;
  if (morningIntent.seq <= mySeq || morningIntent.notifId !== notifId) return false;
  if (!isMorningSwitchEnabled()) return false;
  if (morningIntent.hadActiveSession && !isBedtimeSessionActive()) return false;
  return true;
}

/**
 * 晨间确认提醒：nightKey = 监测开始时刻的夜归属键（nightKeyOfBed(now)）。
 * 幂等（每夜至多一条）；用户开关关闭 / Web / 权限拒绝 → false 静默降级。
 * N1 + R08：权限检查或原生排程期间若开关关闭、记录保存或取消监测，立即作废并在未被新排程接管时补撤销，
 * 既不留幽灵通知，也不误撤「关闭后立即重开」的新通知与去重键。
 */
export async function scheduleMorningConfirmNotify(
  nightKey: string,
  now: Date = new Date(),
  interactive = false,
): Promise<boolean> {
  const pl = plugin();
  if (!pl) return false;
  const mySeq = ++morningSyncSeq;
  const hadActiveSession = isBedtimeSessionActive();
  const notifId = dayId(nightKey, MORNING_MIN_ID);
  morningIntent = { kind: 'schedule', notifId, nightKey, seq: mySeq, hadActiveSession };
  const isStillValid = (): boolean => {
    if (mySeq !== morningSyncSeq) return false;
    if (!isMorningSwitchEnabled()) return false;
    if (hadActiveSession && !isBedtimeSessionActive()) return false;
    return true;
  };
  try {
    if (!isStillValid()) {
      if (mySeq === morningSyncSeq) {
        morningIntent = { kind: 'cancelled', notifId, seq: mySeq };
      }
      return false;
    }
    if (localStorage.getItem(MORNING_KEY) === nightKey) return true;
    if (!(await ensureChannelAndPerm(interactive))) {
      if (mySeq === morningSyncSeq) {
        morningIntent = { kind: 'cancelled', notifId, seq: mySeq };
        try {
          await pl.cancel?.({ notifications: [{ id: notifId }] });
        } catch {
          /* 无权限或系统队列为空时无需额外处理 */
        }
      }
      return false;
    }
    if (!isStillValid()) return false;
    await pl.schedule?.({
      notifications: [{
        id: notifId,
        title: '昨晚睡得怎么样？',
        body: '夜间监测已结束——打开确认一下再开始新的一天',
        schedule: { at: morningAt9From(now), allowWhileIdle: true },
        channelId: CARE_CHANNEL_ID,
        extra: { kind: 'morning-confirm', nightKey },
      }],
    });
    if (!isStillValid()) {
      // R08：若同 ID 已被更新的开启请求接管，禁止补撤销新通知或擦除新去重键；仅在未被接管时补撤销
      if (!isOwnedByNewerMorningSchedule(notifId, mySeq)) {
        try {
          await pl.cancel?.({ notifications: [{ id: notifId }] });
        } catch {
          /* 原生通知可能已被先行撤销，取消接口异常时不再向外抛错 */
        }
        if (!isOwnedByNewerMorningSchedule(notifId, mySeq)) {
          try {
            if (localStorage.getItem(MORNING_KEY) === nightKey) {
              localStorage.removeItem(MORNING_KEY);
            }
          } catch {
            /* 清理去重标记受限时不影响原生撤销结果 */
          }
        }
      }
      return false;
    }
    try {
      localStorage.setItem(MORNING_KEY, nightKey);
    } catch {
      /* 去重键落盘受限时不影响已生效的系统通知 */
    }
    return true;
  } catch {
    if (mySeq === morningSyncSeq) {
      morningIntent = { kind: 'cancelled', notifId, seq: mySeq };
    }
    return false;
  }
}

/** 记录保存或取消监测即撤销（id 与调度同规则：以记录的夜归属日期推导，构造上对齐，并同步作废在途晨间排程） */
export function cancelMorningConfirmNotify(nightKey: string): void {
  const mySeq = ++morningSyncSeq;
  const notifId = dayId(nightKey, MORNING_MIN_ID);
  morningIntent = { kind: 'cancelled', notifId, seq: mySeq };
  const pl = plugin();
  try {
    if (localStorage.getItem(MORNING_KEY) === nightKey) {
      localStorage.removeItem(MORNING_KEY);
    }
  } catch {
    /* 清理去重键受限时仍继续通知原生撤销 */
  }
  if (!pl) return;
  try {
    void pl.cancel?.({ notifications: [{ id: notifId }] });
  } catch {
    /* 原生取消接口同步异常时静默降级，避免阻断保存记录主流程 */
  }
}

function hasNewerMorningSchedule(mySeq: number): boolean {
  return (
    morningIntent !== null &&
    morningIntent.kind === 'schedule' &&
    morningIntent.seq > mySeq &&
    isMorningSwitchEnabled()
  );
}

/** F09 + N1 + R08：关闭晨间确认开关时立即作废在途请求、撤销全部待发送晨间通知并清理去重标记，重新开启后可正常重排 */
export async function cancelAllMorningConfirmNotifies(): Promise<void> {
  const mySeq = ++morningSyncSeq;
  morningIntent = { kind: 'cancelled', notifId: null, seq: mySeq };
  const ids = new Set<number>();
  try {
    const savedKey = localStorage.getItem(MORNING_KEY);
    if (savedKey) ids.add(dayId(savedKey, MORNING_MIN_ID));
    localStorage.removeItem(MORNING_KEY);
  } catch {
    /* 清理本地去重键受限时仍继续尝试扫描并撤销系统队列 */
  }
  const pl = plugin();
  if (!pl) return;
  try {
    const pending = await pl.getPending?.();
    if (mySeq !== morningSyncSeq && hasNewerMorningSchedule(mySeq)) {
      return;
    }
    for (const n of pending?.notifications ?? []) {
      const id = Number(n?.id);
      if (
        (Number.isFinite(id) && id >= MORNING_MIN_ID && id < RECALL_MIN_ID) ||
        n?.extra?.kind === 'morning-confirm'
      ) {
        if (Number.isFinite(id)) ids.add(id);
      }
    }
    if (ids.size > 0) {
      await pl.cancel?.({ notifications: [...ids].map((id) => ({ id })) });
    }
  } catch {
    /* 原生查询或取消待发通知失败时静默降级，避免阻塞设置页开关切换 */
  }
}

let recallSyncSeq = 0;
/** R08：记录断记召回最新意图归属，防止旧排程回执晚到时撤掉关闭后重开的新通知 */
let recallIntent:
  | { kind: 'schedule'; weekKey: string; seq: number }
  | { kind: 'cancelled'; seq: number }
  | null = null;
let inflightRecallSchedule: {
  weekKey: string;
  seq: number;
  interactive: boolean;
  promise: Promise<'scheduled' | 'cancelled' | 'noop'>;
} | null = null;

function isRecallSwitchEnabled(): boolean {
  try {
    return localStorage.getItem(RECALL_ENABLED) !== '0';
  } catch {
    return true;
  }
}

function isOwnedByNewerRecallSchedule(mySeq: number): boolean {
  if (!recallIntent || recallIntent.kind !== 'schedule') return false;
  if (recallIntent.seq <= mySeq) return false;
  return isRecallSwitchEnabled();
}

/** F09 + N2 + R08：关闭断记召回开关时立即作废在途排程、撤销已排待发送召回通知并清理周去重标记，重新开启后可按需重排 */
export async function cancelRecallNotify(): Promise<void> {
  const mySeq = ++recallSyncSeq;
  recallIntent = { kind: 'cancelled', seq: mySeq };
  inflightRecallSchedule = null;
  try {
    localStorage.removeItem(RECALL_WEEK_KEY);
  } catch {
    /* 清理周去重标记受限时仍继续向原生发起撤销 */
  }
  const pl = plugin();
  if (!pl) return;
  try {
    await pl.cancel?.({ notifications: [{ id: RECALL_MIN_ID }] });
  } catch {
    /* 原生通知撤销失败时静默降级，避免阻塞设置页操作 */
  }
}

/**
 * 断记召回（App 打开时同步一次）：missedDays ≥2 → 排本周 21:00 一条；
 * 恢复记录（missed <2）或关闭开关 → 撤销。从未记录过的新用户不召回（断更无从谈起）。
 * N2 + R08：同周并发排程共享在途任务且排程成功后再提交周标记；关闭后立即重开时，旧排程迟到回执
 * 仅在当前通知未被新排程接管时才补撤销，确保最后意图生效。
 */
export async function syncRecallNotify(
  records: SleepRecord[],
  now: Date = new Date(),
  interactive = false,
): Promise<'scheduled' | 'cancelled' | 'noop'> {
  const pl = plugin();
  if (!pl) return 'noop';
  try {
    if (!isRecallSwitchEnabled()) {
      const mySeq = ++recallSyncSeq;
      recallIntent = { kind: 'cancelled', seq: mySeq };
      inflightRecallSchedule = null;
      // F09：开关关闭时必须撤销系统队列中已排的召回通知并清掉周标记，而不是只返回 noop 留着旧通知照响
      await pl.cancel?.({ notifications: [{ id: RECALL_MIN_ID }] });
      if (mySeq === recallSyncSeq || !isRecallSwitchEnabled()) {
        try {
          localStorage.removeItem(RECALL_WEEK_KEY);
        } catch {
          /* 周去重标记清理受限时不影响原生撤销结果 */
        }
      }
      return 'cancelled';
    }
    const hasNights = records.some((r) => r.kind !== 'nap');
    const missed = hasNights ? petContext(records, now).missedDays : 0;
    if (missed < 2) {
      const mySeq = ++recallSyncSeq;
      recallIntent = { kind: 'cancelled', seq: mySeq };
      inflightRecallSchedule = null;
      await pl.cancel?.({ notifications: [{ id: RECALL_MIN_ID }] });
      if (mySeq !== recallSyncSeq) return 'noop';
      try {
        localStorage.removeItem(RECALL_WEEK_KEY);
      } catch {
        /* 恢复记录后清去重键受限时不影响原生撤销结果 */
      }
      return 'cancelled';
    }
    const weekKey = weekKeyOf(now);
    if (localStorage.getItem(RECALL_WEEK_KEY) === weekKey) return 'noop';
    if (
      inflightRecallSchedule &&
      inflightRecallSchedule.weekKey === weekKey &&
      (inflightRecallSchedule.interactive || !interactive)
    ) {
      return inflightRecallSchedule.promise;
    }

    const mySeq = ++recallSyncSeq;
    recallIntent = { kind: 'schedule', weekKey, seq: mySeq };
    const task = (async (): Promise<'scheduled' | 'cancelled' | 'noop'> => {
      try {
        if (!(await ensureChannelAndPerm(interactive))) {
          if (mySeq === recallSyncSeq) {
            recallIntent = { kind: 'cancelled', seq: mySeq };
            try {
              await pl.cancel?.({ notifications: [{ id: RECALL_MIN_ID }] });
            } catch {
              /* 无权限或队列为空时无需额外处理 */
            }
          }
          return 'noop';
        }
        if (mySeq !== recallSyncSeq || !isRecallSwitchEnabled()) {
          return 'noop';
        }
        await pl.schedule?.({
          notifications: [{
            id: RECALL_MIN_ID,
            title: '该回来记录睡眠了',
            body: '断记几天了——今晚的觉，睡前花十秒记一下？',
            schedule: { at: recallAt21From(now), allowWhileIdle: true },
            channelId: CARE_CHANNEL_ID,
            extra: { kind: 'recall', weekKey },
          }],
        });
        if (mySeq !== recallSyncSeq || !isRecallSwitchEnabled()) {
          // R08：若当前通知已由更新的开启排程接管，严禁补撤销或删除周去重键
          if (!isOwnedByNewerRecallSchedule(mySeq)) {
            try {
              await pl.cancel?.({ notifications: [{ id: RECALL_MIN_ID }] });
            } catch {
              /* 原生通知可能已被撤销，取消失败时不向外抛错 */
            }
            if (!isOwnedByNewerRecallSchedule(mySeq)) {
              try {
                localStorage.removeItem(RECALL_WEEK_KEY);
              } catch {
                /* 清理周去重键受限时不影响原生撤销结果 */
              }
            }
          }
          return 'noop';
        }
        try {
          localStorage.setItem(RECALL_WEEK_KEY, weekKey);
        } catch {
          /* 周去重键落盘受限时不影响已生效的系统通知 */
        }
        return 'scheduled';
      } catch {
        if (mySeq === recallSyncSeq) {
          recallIntent = { kind: 'cancelled', seq: mySeq };
        }
        return 'noop';
      } finally {
        if (inflightRecallSchedule?.seq === mySeq) {
          inflightRecallSchedule = null;
        }
      }
    })();

    inflightRecallSchedule = { weekKey, seq: mySeq, interactive, promise: task };
    return task;
  } catch {
    return 'noop';
  }
}
