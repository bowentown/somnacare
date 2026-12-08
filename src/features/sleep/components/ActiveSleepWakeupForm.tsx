import React from 'react';
import { Check, CloudFog, CloudSun, Coffee, Sparkles, Sunrise } from 'lucide-react';
import type { WakingMood } from '../../../shared/types/sleep';
import type { ThemeConfig } from '../../../shared/theme/themeStyles';
import { HABIT_OPTIONS } from '../../intervention/utils/habitCatalog';

export interface ActiveSleepWakeupFormProps {
  theme: ThemeConfig;
  /** F07：点击「我醒了」时锁定的醒来时刻（HH:MM），展示给用户确认 */
  wakeTimeLabel?: string;
  selectedMood: WakingMood;
  onSelectMood: (mood: WakingMood) => void;
  wakeCount: number;
  onChangeWakeCount: (count: number) => void;
  latencyMinutes: number;
  onChangeLatency: (minutes: number) => void;
  selectedHabits: string[];
  onToggleHabit: (habitId: string) => void;
  dreamNotes: string;
  onChangeDreamNotes: (text: string) => void;
  onConfirmFinish: () => void;
  onResumeSleep?: () => void;
}

const MOOD_ITEMS = [
  { key: 'refreshed' as const, icon: Sunrise, label: '精力充沛' },
  { key: 'neutral' as const, icon: CloudSun, label: '平稳自然' },
  { key: 'tired' as const, icon: Coffee, label: '略带倦意' },
  { key: 'groggy' as const, icon: CloudFog, label: '昏睡困滞' },
];

/** 醒来晨检表单（从 ActiveSleepModal 拆出，独立维护醒来感受、夜醒、入睡耗时、睡前习惯与梦境记录） */
export const ActiveSleepWakeupForm: React.FC<ActiveSleepWakeupFormProps> = ({
  theme,
  wakeTimeLabel,
  selectedMood,
  onSelectMood,
  wakeCount,
  onChangeWakeCount,
  latencyMinutes,
  onChangeLatency,
  selectedHabits,
  onToggleHabit,
  dreamNotes,
  onChangeDreamNotes,
  onConfirmFinish,
  onResumeSleep,
}) => (
  <div className="relative z-10 flex-1 flex flex-col justify-center my-4 max-w-sm mx-auto w-full">
    <div className="text-center mb-5">
      <div className="inline-flex p-3 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/20 mb-2">
        <Sparkles className="w-6 h-6" />
      </div>
      <h3 className={`text-xl font-bold ${theme.textPrimary}`}>早安！醒来晨检</h3>
      <p className={`text-xs ${theme.textMuted} mt-1`}>
        {wakeTimeLabel ? `已锁定醒来时刻 ${wakeTimeLabel}（填表时间不再计入睡眠）` : '记录清晨主观感受，结合超昼夜节律模型生成睡眠报告（估算参考）'}
      </p>
    </div>

    {/* Mood selection */}
    <div className="mb-4">
      <label className={`block text-xs font-medium ${theme.textSecondary} mb-2`}>醒来状态感受</label>
      <div className="grid grid-cols-4 gap-2">
        {MOOD_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = selectedMood === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelectMood(item.key)}
              className={`p-2.5 rounded-xl border flex flex-col items-center gap-1 text-xs transition-transform transition-colors cursor-pointer ${
                active
                  ? `${theme.navActiveBg} border ${theme.cardInnerBorder} ${theme.accentText}`
                  : `${theme.cardInnerBg} border ${theme.cardInnerBorder} ${theme.textMuted} hover:opacity-80`
              }`}
            >
              <Icon className={`w-5 h-5 ${active ? theme.accentText : theme.textMuted}`} />
              <span className="text-[11px]">{item.label}</span>
            </button>
          );
        })}
      </div>
    </div>

    {/* Awakenings slider */}
    <div className={`mb-4 ${theme.cardInnerBg} border ${theme.cardInnerBorder} rounded-xl p-3`}>
      <div className={`flex justify-between text-xs ${theme.textSecondary} mb-1.5`}>
        <span>夜间醒来次数</span>
        <span className={`font-semibold ${theme.accentText}`}>{wakeCount} 次</span>
      </div>
      <input
        type="range"
        min={0}
        max={6}
        value={wakeCount}
        onChange={(e) => onChangeWakeCount(Number(e.target.value))}
        className="w-full"
        style={{ accentColor: theme.accentHex }}
      />
    </div>

    {/* Sleep latency slider */}
    <div className={`mb-4 ${theme.cardInnerBg} border ${theme.cardInnerBorder} rounded-xl p-3`}>
      <div className={`flex justify-between text-xs ${theme.textSecondary} mb-1.5`}>
        <span>昨晚躺下后大约多久睡着</span>
        <span className={`font-semibold ${theme.accentText}`}>{latencyMinutes} 分钟</span>
      </div>
      <input
        type="range"
        min={5}
        max={60}
        step={5}
        value={latencyMinutes}
        onChange={(e) => onChangeLatency(Number(e.target.value))}
        className="w-full"
        style={{ accentColor: theme.accentHex }}
      />
    </div>

    {/* Pre-sleep habits */}
    <div className={`mb-4 ${theme.cardInnerBg} border ${theme.cardInnerBorder} rounded-xl p-3`}>
      <div className={`text-xs ${theme.textSecondary} mb-2`}>昨晚睡前做了什么（可多选）</div>
      <div className="flex flex-wrap gap-1.5">
        {HABIT_OPTIONS.map((h) => {
          const on = selectedHabits.includes(h.id);
          return (
            <button
              key={h.id}
              type="button"
              onClick={() => onToggleHabit(h.id)}
              style={on ? { backgroundColor: `${theme.accentHex}26`, borderColor: theme.accentHex } : undefined}
              className={`px-2.5 py-1 rounded-full text-[10px] font-bold border transition-transform transition-colors cursor-pointer active:scale-95 ${on ? `${theme.accentText} border` : `${theme.textSecondary} ${theme.cardBg} border-slate-600`}`}
            >
              {h.label}
            </button>
          );
        })}
      </div>
    </div>

    {/* Dream diary input */}
    <div className="mb-4">
      <label className={`block text-xs font-medium ${theme.textSecondary} mb-1.5`}>昨夜梦境记录 (选填)</label>
      <textarea
        value={dreamNotes}
        onChange={(e) => onChangeDreamNotes(e.target.value)}
        placeholder="还记得做过的梦吗？输入几个关键词或画面..."
        rows={2}
        className={`w-full ${theme.cardInnerBg} border ${theme.cardInnerBorder} rounded-xl p-3 text-xs ${theme.textSecondary} placeholder-slate-400 focus:outline-none ${theme.focusRing}`}
      />
    </div>

    {/* Confirm & Save Button */}
    <button
      type="button"
      onClick={onConfirmFinish}
      className={`w-full py-3.5 px-4 rounded-xl ${theme.accentBg} ${theme.accentFg} font-medium text-sm shadow-lg flex items-center justify-center gap-2 active:scale-[0.98] transition-transform transition-colors cursor-pointer`}
    >
      <Check className="w-4 h-4" />
      <span>生成睡眠质量分析报告</span>
    </button>
    {onResumeSleep && (
      <button
        type="button"
        onClick={onResumeSleep}
        className={`w-full mt-2 py-2 rounded-xl text-xs font-medium ${theme.textMuted} hover:text-white transition-colors cursor-pointer`}
      >
        还要再睡一会儿 · 返回继续计时
      </button>
    )}
  </div>
);
