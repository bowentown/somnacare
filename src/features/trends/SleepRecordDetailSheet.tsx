import React from 'react';
import { Clock, Moon, Pencil, Sparkles, Sun, Trash2, Volume2 } from 'lucide-react';
import type { SleepRecord, WakingMood } from '../../shared/types/sleep';
import type { ThemeConfig } from '../../shared/theme/themeStyles';
import { BottomSheet, confirmDialog } from '../../shared/ui';
import { formatDurationChinese } from '../sleep/utils/sleepScore';
import { HABIT_OPTIONS } from '../intervention/utils/habitCatalog';
import { tapTick } from '../../shared/utils/haptics';

const HABIT_LABEL_MAP: Record<string, string> = Object.fromEntries(
  HABIT_OPTIONS.map((h) => [h.id, h.label]),
);

const MOOD_LABEL_MAP: Record<WakingMood, string> = {
  refreshed: '精力充沛',
  neutral: '平淡一般',
  tired: '略微疲劳',
  groggy: '昏沉困倦',
};

const SOURCE_LABEL_MAP: Record<string, string> = {
  onetap: '实时监测',
  usage: '自动提议采纳',
  manual: '手动记录',
};

export interface SleepRecordDetailSheetProps {
  record: SleepRecord | null;
  theme: ThemeConfig;
  onClose: () => void;
  onEdit?: (record: SleepRecord) => void;
  onDelete?: (id: string) => void;
  /** 可选：若记录位于趋势近 7 晚夜睡内，允许在趋势月晷中定位该晚 */
  onLocateInTrends?: (date: string) => void;
}

/**
 * 统一单条睡眠记录详情抽屉（F05 / F06）：
 * 支持任意历史夜睡（不限近 7 晚）及单次小睡的完整查看，展示起卧时刻、时长、评分、
 * 模型估算分期明细（含非实测说明）、入睡耗时、夜醒、睡前习惯、梦境笔记与枕边声事件。
 */
export const SleepRecordDetailSheet: React.FC<SleepRecordDetailSheetProps> = ({
  record,
  theme,
  onClose,
  onEdit,
  onDelete,
  onLocateInTrends,
}) => {
  if (!record) return null;

  const isNapRec = record.kind === 'nap';
  const totalStage =
    Math.max(
      1,
      record.deepSleepMinutes +
        record.lightSleepMinutes +
        record.remSleepMinutes +
        record.awakeMinutes,
    );
  const pct = (m: number) => Math.round((m / totalStage) * 100);
  const titleText = isNapRec ? `${record.date} 小睡详情` : `${record.date} 睡眠详情`;
  const sourceLabel = SOURCE_LABEL_MAP[record.recordSource ?? 'manual'] ?? '手动记录';

  return (
    <BottomSheet
      open={!!record}
      onClose={onClose}
      title={titleText}
      subtitle={`${record.bedtime} – ${record.wakeTime} · ${sourceLabel}`}
      ariaLabel={titleText}
      closeLabel="关闭记录详情"
      theme={theme}
      zIndexClass="z-[105]"
      headerIcon={
        <div className={`w-8 h-8 rounded-xl ${theme.cardInnerBg} border ${theme.cardInnerBorder} ${theme.accentText} flex items-center justify-center`}>
          {isNapRec ? <Sun className="w-4 h-4 text-sky-300" /> : <Moon className="w-4 h-4" />}
        </div>
      }
      footer={
        <div className="flex items-center gap-2">
          {onLocateInTrends && !isNapRec && (
            <button
              type="button"
              onClick={() => {
                tapTick();
                onClose();
                onLocateInTrends(record.date);
              }}
              className={`flex-1 py-2.5 px-3 rounded-xl ${theme.cardInnerBg} border ${theme.cardInnerBorder} text-xs font-semibold ${theme.accentText} cursor-pointer active:scale-[0.98] transition-transform`}
            >
              在月晷中定位
            </button>
          )}
          {onEdit && (
            <button
              type="button"
              onClick={() => {
                tapTick();
                onClose();
                onEdit(record);
              }}
              className={`flex-1 py-2.5 px-3 rounded-xl ${theme.accentBg} ${theme.accentFg} text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] transition-transform`}
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>编辑记录</span>
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              aria-label={`删除 ${record.date} ${record.bedtime} 的睡眠记录`}
              onClick={async () => {
                tapTick();
                const ok = await confirmDialog({
                  title: '删除睡眠记录',
                  message: `确认删除 ${record.date}（${record.bedtime} – ${record.wakeTime}）的${isNapRec ? '小睡' : '睡眠'}记录？`,
                  confirmText: '删除',
                  danger: true,
                });
                if (ok) {
                  onDelete(record.id);
                  onClose();
                }
              }}
              className="py-2.5 px-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer active:scale-[0.98] transition-transform"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>删除</span>
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-4" data-testid="record-detail-sheet">
        {/* 1. 核心摘要卡片 */}
        <div className={`${theme.cardInnerBg} border ${theme.cardInnerBorder} rounded-2xl p-4 space-y-3`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className={`text-[10.5px] font-bold px-2 py-0.5 rounded-full border ${
                  isNapRec
                    ? 'bg-sky-500/15 border-sky-400/35 text-sky-300'
                    : `${theme.cardBg} ${theme.accentBorder} ${theme.accentText}`
                }`}
              >
                {isNapRec ? '小睡记录' : '夜间主睡'}
              </span>
              <span className="text-[11px] font-mono text-slate-400">{record.date}</span>
            </div>
            <div className="text-right">
              <span className={`text-2xl font-bold font-display tabular-nums ${theme.accentText}`}>
                {record.sleepScore}
              </span>
              <span className="text-[11px] text-slate-400 ml-0.5">分</span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/[0.06] text-center">
            <div className="min-w-0">
              <span className="text-[10px] text-slate-400 block">起卧时段</span>
              <span
                data-testid="record-detail-time"
                className="text-[12.5px] font-semibold font-display tabular-nums text-white mt-0.5 block whitespace-nowrap"
              >
                {record.bedtime} – {record.wakeTime}
              </span>
            </div>
            <div className="min-w-0">
              <span className="text-[10px] text-slate-400 block">总时长</span>
              <span className="text-[12.5px] font-semibold font-display tabular-nums text-white mt-0.5 block">
                {formatDurationChinese(record.durationMinutes)}
              </span>
            </div>
            <div className="min-w-0">
              <span className="text-[10px] text-slate-400 block">效率估算</span>
              <span className="text-[12.5px] font-semibold font-display tabular-nums text-emerald-400 mt-0.5 block">
                {record.sleepEfficiency}%
              </span>
            </div>
          </div>
        </div>

        {/* 2. 分期模型估算明细 */}
        <div className={`${theme.cardInnerBg} border ${theme.cardInnerBorder} rounded-2xl p-4 space-y-2.5`}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white flex items-center gap-1.5">
              <Sparkles className={`w-3.5 h-3.5 ${theme.accentText}`} />
              睡眠分期估算
            </span>
            <span className="text-[10px] text-slate-400">基于节律模型，非传感器实测</span>
          </div>
          <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-white/[0.06]">
            <div style={{ width: `${pct(record.deepSleepMinutes)}%` }} className="bg-indigo-400 h-full" />
            <div style={{ width: `${pct(record.remSleepMinutes)}%` }} className="bg-violet-400 h-full" />
            <div style={{ width: `${pct(record.lightSleepMinutes)}%` }} className="bg-sky-400/80 h-full" />
            <div style={{ width: `${pct(record.awakeMinutes)}%` }} className="bg-amber-400/80 h-full" />
          </div>
          <div className="grid grid-cols-4 gap-1.5 text-center pt-1">
            <div>
              <span className="text-[10px] text-indigo-300 block">深睡</span>
              <span className="text-xs font-mono font-semibold text-white">{record.deepSleepMinutes}m</span>
            </div>
            <div>
              <span className="text-[10px] text-violet-300 block">REM</span>
              <span className="text-xs font-mono font-semibold text-white">{record.remSleepMinutes}m</span>
            </div>
            <div>
              <span className="text-[10px] text-sky-300 block">浅睡</span>
              <span className="text-xs font-mono font-semibold text-white">{record.lightSleepMinutes}m</span>
            </div>
            <div>
              <span className="text-[10px] text-amber-300 block">清醒</span>
              <span className="text-xs font-mono font-semibold text-white">{record.awakeMinutes}m</span>
            </div>
          </div>
        </div>

        {/* 3. 入睡耗时 / 夜醒 / 晨起感受 */}
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className={`${theme.cardInnerBg} border ${theme.cardInnerBorder} rounded-2xl p-3`}>
            <span className="text-[10px] text-slate-400 block">
              入睡耗时{record.latencyEstimated ? '（估）' : ''}
            </span>
            <span className="text-xs font-semibold font-mono text-white mt-0.5 block">
              {record.latencyMinutes ?? 15} 分钟
            </span>
          </div>
          <div className={`${theme.cardInnerBg} border ${theme.cardInnerBorder} rounded-2xl p-3`}>
            <span className="text-[10px] text-slate-400 block">夜醒次数</span>
            <span className="text-xs font-semibold font-mono text-white mt-0.5 block">
              {record.wakeCount ?? 0} 次
            </span>
          </div>
          <div className={`${theme.cardInnerBg} border ${theme.cardInnerBorder} rounded-2xl p-3`}>
            <span className="text-[10px] text-slate-400 block">醒来感受</span>
            <span className="text-xs font-semibold text-white mt-0.5 block">
              {record.wakingMood ? MOOD_LABEL_MAP[record.wakingMood] ?? '—' : '—'}
            </span>
          </div>
        </div>

        {/* 4. 睡前习惯 */}
        {record.preSleepHabits && record.preSleepHabits.length > 0 && (
          <div className={`${theme.cardInnerBg} border ${theme.cardInnerBorder} rounded-2xl p-3.5 space-y-2`}>
            <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              睡前行为习惯
            </span>
            <div className="flex flex-wrap gap-1.5">
              {record.preSleepHabits.map((hid) => (
                <span
                  key={hid}
                  className="px-2.5 py-1 rounded-full text-[11px] bg-white/[0.05] border border-white/[0.08] text-slate-200"
                >
                  {HABIT_LABEL_MAP[hid] ?? hid}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* 5. 梦境笔记 */}
        {record.dreamNotes && (
          <div className={`${theme.cardInnerBg} border ${theme.cardInnerBorder} rounded-2xl p-3.5 space-y-1.5`}>
            <span className={`text-[11px] font-medium ${theme.accentText}`}>梦境与醒来体验</span>
            <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
              {record.dreamNotes}
            </p>
          </div>
        )}

        {/* 6. 枕边声事件 */}
        {record.soundEvents && record.soundEvents.length > 0 && (
          <div className={`${theme.cardInnerBg} border ${theme.cardInnerBorder} rounded-2xl p-3.5 space-y-2`}>
            <span className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5">
              <Volume2 className="w-3.5 h-3.5" />
              枕边环境声事件（{record.soundEvents.length} 次）
            </span>
            <div className="flex flex-wrap gap-1.5">
              {record.soundEvents.slice(0, 8).map((ev, i) => (
                <span
                  key={`${ev.time}-${i}`}
                  className="px-2 py-0.5 rounded-lg text-[10.5px] font-mono bg-white/[0.05] text-slate-300"
                >
                  {ev.time} · {ev.decibel}dB {ev.label}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </BottomSheet>
  );
};
