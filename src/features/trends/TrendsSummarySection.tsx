import React, { useMemo } from 'react';
import { Share2, Sparkles } from 'lucide-react';
import type { SleepRecord, UserProfile } from '../../shared/types/sleep';
import type { ThemeConfig } from '../../shared/theme/themeStyles';
import { computeSRI, regularityTier } from '../sleep/utils/sleepRegularity';
import { summarizeWeek } from './utils/weekSummary';
import { computeWeekReport } from './utils/weekReport';
import { nightsOnly } from '../sleep/utils/recordFilter';
import { computeMSFsc, computeSleepDebt, computeSleepNeed, formatDurationChinese } from '../sleep/utils/sleepScore';
import { computeSuggestedSchedule } from '../sleep/utils/scheduleSuggestion';
import { SleepRhythmChart } from './SleepRhythmChart';
import { DurationValue } from '../../shared/ui';

interface TrendsSummarySectionProps {
  records: SleepRecord[];
  theme: ThemeConfig;
  chronotype: 'night' | 'day' | 'irregular';
  targetBedtime?: string;
  targetWakeTime?: string;
  targetDurationHours?: number;
  onUpdateProfile: (patch: Partial<UserProfile>) => void;
  onOpenShare: () => void;
}

export const TrendsSummarySection: React.FC<TrendsSummarySectionProps> = React.memo(function TrendsSummarySection({
  records,
  theme,
  chronotype,
  targetBedtime,
  targetWakeTime,
  targetDurationHours,
  onUpdateProfile,
  onOpenShare,
}) {
  const derived = useMemo(() => {
    if (records.length === 0) return null;
    const sum = summarizeWeek(records);
    const weekReport = computeWeekReport(records);
    const sri = computeSRI(records, chronotype);
    const need = computeSleepNeed(records, Math.round((targetDurationHours || 8) * 60), chronotype);
    const msf = computeMSFsc(records, chronotype);
    const debt = computeSleepDebt(records, need.needMinutes, chronotype);
    const scheduleSuggestion = computeSuggestedSchedule(need.needMinutes, msf ? msf.msfMinutes : null, {
      bed: targetBedtime ?? '23:30',
      wake: targetWakeTime ?? '07:30',
      durationHours: targetDurationHours ?? 8,
    });
    const recentNights = nightsOnly(records).slice(0, 7);
    const avgEfficiency = recentNights.length
      ? Math.round(recentNights.reduce((a, r) => a + r.sleepEfficiency, 0) / recentNights.length)
      : null;
    return { sum, weekReport, sri, need, msf, debt, scheduleSuggestion, avgEfficiency };
  }, [records, chronotype, targetDurationHours, targetBedtime, targetWakeTime]);

  if (!derived) return null;

  const innerBg = theme.cardInnerBg;
  const innerBorder = theme.cardInnerBorder;
  const textMuted = theme.textMuted;
  const { sum, weekReport, sri, need, msf, debt, scheduleSuggestion, avgEfficiency } = derived;

  return (
    <div className={`${theme.cardBg} rounded-[26px] p-5 border ${theme.cardBorder} surface-specular space-y-4`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className={`w-4 h-4 ${theme.accentText} shrink-0`} />
          <h3 className="text-[14px] font-semibold text-white tracking-tight">近期睡眠小结</h3>
          <span className={`text-[11px] ${textMuted} font-mono`}>近 {sum.nights} 晚</span>
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenShare();
          }}
          aria-label="生成每周睡眠分享卡"
          className={`flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-9 rounded-full ${theme.accentBg} ${theme.accentFg} text-[11px] font-semibold cursor-pointer active:scale-95 transition-transform shrink-0`}
        >
          <Share2 className="w-3.5 h-3.5" />
          <span>分享周报</span>
        </button>
      </div>

      {sum.avgScore === null || sum.avgDurationMin === null || avgEfficiency === null ? (
        <p className={`text-[12px] ${textMuted} leading-relaxed`}>
          暂无夜睡记录（白天小睡不计入周小结）。
        </p>
      ) : (
        <div className="flex items-end justify-between gap-4 pt-1">
          <div className="min-w-0">
            <span className={`text-[11px] font-medium ${textMuted} block mb-1`}>平均评分</span>
            <span className={`text-[44px] leading-none font-display font-medium tabular-nums tracking-tight ${theme.accentText}`}>
              {sum.avgScore}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-4 pb-1">
            <div className="text-right">
              <span className={`text-[10px] font-medium ${textMuted} block`}>日均时长</span>
              <DurationValue minutes={sum.avgDurationMin} className="text-[16px] font-semibold text-white mt-0.5 block" />
            </div>
            <div className="text-right">
              <span className={`text-[10px] font-medium ${textMuted} block`}>平均效率</span>
              <span className="font-display font-semibold tabular-nums text-[16px] text-emerald-400 mt-0.5 block">
                {avgEfficiency}
                <span className="text-[11px] font-normal ml-0.5">%</span>
              </span>
            </div>
          </div>
        </div>
      )}

      {/* 2×2 精密指标格 */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className={`${innerBg} border ${innerBorder} rounded-2xl p-3.5 flex flex-col justify-between gap-1`}>
          <span className="text-[11px] font-medium text-slate-400">作息规律度</span>
          {sum.regularity ? (
            <>
              <span
                className={`font-display font-semibold tabular-nums text-[22px] leading-tight ${
                  sum.regularity.score >= 80
                    ? 'text-emerald-400'
                    : sum.regularity.score >= 50
                      ? 'text-amber-400'
                      : 'text-rose-400'
                }`}
              >
                {sum.regularity.score}
              </span>
              <span className="text-[10px] text-slate-400 truncate">
                {regularityTier(sum.regularity.score) === 'steady'
                  ? '作息很稳'
                  : regularityTier(sum.regularity.score) === 'ok'
                    ? '基本规律'
                    : '波动偏大'}
                {' · '}±{sum.regularity.bedDev}m
              </span>
            </>
          ) : (
            <span className="text-[11px] text-slate-400 mt-1">满 3 晚解锁</span>
          )}
        </div>

        <div className={`${innerBg} border ${innerBorder} rounded-2xl p-3.5 flex flex-col justify-between gap-1`}>
          <span className="text-[11px] font-medium text-slate-400">睡眠需求</span>
          <span className={`font-display font-semibold tabular-nums text-[20px] leading-tight ${theme.accentText}`}>
            {formatDurationChinese(need.needMinutes)}
          </span>
          <span className="text-[10px] text-slate-400 truncate">
            {need.basis === 'personal' ? '个人基线' : '满 5 晚个性化'}
          </span>
        </div>

        <div className={`${innerBg} border ${innerBorder} rounded-2xl p-3.5 flex flex-col justify-between gap-1`}>
          <span className="text-[11px] font-medium text-slate-400">
            节律稳定度 <span className="font-mono">SRI</span>
          </span>
          <span className="font-display font-semibold tabular-nums text-[20px] leading-tight text-white">
            {sri ? sri.sri : '—'}
          </span>
          <span className="text-[10px] text-slate-400 truncate">
            {sum.regularity ? `起床 ±${sum.regularity.wakeDev}m` : '跨夜节律重合'}
          </span>
        </div>

        <div className={`${innerBg} border ${innerBorder} rounded-2xl p-3.5 flex flex-col justify-between gap-1`}>
          <span className="text-[11px] font-medium text-slate-400">
            生物钟中点 <span className="font-mono">MSFsc</span>
          </span>
          <span className="font-display font-semibold tabular-nums text-[20px] leading-tight text-white">
            {msf ? msf.label : '—'}
          </span>
          <span className="text-[10px] text-slate-400 font-mono truncate">
            {debt.nights >= 3 && debt.debtMinutes >= 30
              ? `睡债 +${formatDurationChinese(debt.debtMinutes)}`
              : '近 7 晚无明显睡债'}
          </span>
        </div>
      </div>

      {sum.regularity && (
        <div className={`${innerBg} border ${innerBorder} rounded-2xl p-3.5`}>
          <SleepRhythmChart records={records} accentHex={theme.accentHex} />
        </div>
      )}

      {scheduleSuggestion && (
        <button
          type="button"
          data-no-swipe
          aria-label={`按科学建议采用作息：${scheduleSuggestion.bed} 入睡，${scheduleSuggestion.wake} 醒来`}
          onClick={() =>
            onUpdateProfile({
              targetBedtime: scheduleSuggestion.bed,
              targetWakeTime: scheduleSuggestion.wake,
              targetDurationHours: scheduleSuggestion.durationHours,
            })
          }
          className={`w-full flex items-center justify-between gap-2 min-h-11 px-3.5 rounded-2xl border ${theme.cardInnerBorder} ${theme.cardInnerBg} hover:border-white/15 cursor-pointer active:scale-[0.98] transition-transform`}
        >
          <span className="text-[12px] font-medium text-slate-200">
            按科学建议采用 <span className="font-display font-semibold text-white">{scheduleSuggestion.bed} – {scheduleSuggestion.wake}</span>
          </span>
          <span className={`text-[11px] font-medium ${theme.accentText} shrink-0`}>
            {scheduleSuggestion.basis === 'msf' ? '生物钟锚定' : '需求推算'}
          </span>
        </button>
      )}

      {(weekReport.streak > 0 || sum.best) && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
          {weekReport.streak > 0 && (
            <p className={`font-medium ${theme.accentText}`}>
              连续达标 {weekReport.streak} 晚{weekReport.graceUsed ? '（今晚续上）' : ''}
            </p>
          )}
          {sum.best && (
            <p className={textMuted}>
              最佳 <span className="text-white font-medium font-mono">{sum.best.date}</span> · {sum.best.sleepScore} 分
            </p>
          )}
        </div>
      )}
    </div>
  );
});
