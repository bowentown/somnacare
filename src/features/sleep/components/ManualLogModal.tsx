import React, { useEffect, useState } from 'react';
import { Moon, Clock, Check, Smartphone, Coffee, Bath, Flower2, BookOpen, Dumbbell, Wine, Utensils, Sunrise, CloudSun, CloudFog } from 'lucide-react';
import { HABIT_OPTIONS as HABIT_CATALOG_LIST } from '../../intervention/utils/habitCatalog';
import { buildRecordFromWindow } from '../utils/recordBuilder';
import { isNap } from '../utils/recordFilter';
import { markProposalHandledGlobal } from '../utils/proposalUnlock';
import { cancelProposalNotification } from '../utils/proposalNotify';

const habitCatalogById: Record<string, { id: string; label: string }> = Object.fromEntries(HABIT_CATALOG_LIST.map((h) => [h.id, h]));
import { SleepRecord, WakingMood } from '../../../shared/types/sleep';
import { APP_THEMES, ThemeConfig } from '../../../shared/theme/themeStyles';
import { BottomSheet, confirmDialog } from '../../../shared/ui';
import { tapTick } from '../../../shared/utils/haptics';

interface ManualLogModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaveRecord: (record: SleepRecord) => boolean | void;
  theme?: ThemeConfig;
  targetDurationHours?: number;
  /** 预填（提议式记录的"改一下"通路）：打开时应用到表单 */
  initialDate?: string;
  initialBedtime?: string;
  initialWakeTime?: string;
  /** F04：若来自自动提议「改一下」，仅在保存成功后才标记提议已处理 */
  proposalTargetDate?: string;
  /** 编辑既有记录（第 122 轮）：全字段预填 + 幂等保存（沿用原 id）。
   *  与 initial* 互补：补录走 initial*，编辑走 editing。 */
  editing?: SleepRecord;
  chronotype?: 'night' | 'day' | 'irregular';
  /** 既往记录（第 105 轮）：≥5 晚时打分目标改用个人睡眠需求 */
  records?: SleepRecord[];
}

// id/label 与 ActiveSleepModal 共用 habitCatalog；图标是本文件的展示层
const HABIT_OPTIONS = [
  { id: 'screen_time', label: '睡前玩手机', icon: Smartphone },
  { id: 'caffeine', label: '下午喝咖啡/茶', icon: Coffee },
  { id: 'hot_bath', label: '睡前温水澡', icon: Bath },
  { id: 'meditation', label: '冥想/腹式呼吸', icon: Flower2 },
  { id: 'reading', label: '纸质书阅读', icon: BookOpen },
  { id: 'workout', label: '晚间运动', icon: Dumbbell },
  { id: 'alcohol', label: '睡前饮酒', icon: Wine },
  { id: 'heavy_meal', label: '夜宵饱腹', icon: Utensils },
].map((h) => {
  const catalog = habitCatalogById[h.id];
  // 目录缺 id 时宁可构建期报错，也别静默产出没有文字的空白 chip
  if (!catalog) throw new Error('habitCatalog 缺少 id: ' + h.id);
  return { ...catalog, icon: h.icon };
});

export const ManualLogModal: React.FC<ManualLogModalProps> = ({
  isOpen,
  onClose,
  onSaveRecord,
  theme,
  targetDurationHours,
  records,
  initialDate,
  initialBedtime,
  initialWakeTime,
  proposalTargetDate,
  editing,
  chronotype = 'night',
}) => {
  const [date, setDate] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const [bedtime, setBedtime] = useState('23:30');
  const [wakeTime, setWakeTime] = useState('07:30');
  // 打开时应用预填（无预填则回默认值）——组件常挂，useState 初始值只跑一次，
  // 且顺带修掉"上次打开的表单残留"漏到下一次的问题。
  // ★ 无预填时的默认值 = "昨晚"（夜归属=今天−1）而不是今天：晨起补录
  //   昨夜的觉是唯一常见场景，默认今天会让用户补出"今晚还没睡的觉"
  //   （date 语义 = 哪一晚，第 51 轮口径统一）
  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    if (editing) {
      // 编辑模式：全字段按旧记录回填（含日期本身，不再默认覆盖为昨晚）
      setDate(editing.date);
      setBedtime(editing.bedtime);
      setWakeTime(editing.wakeTime);
      setWakeCount(editing.wakeCount ?? 1);
      setLatencyMinutes(editing.latencyMinutes ?? 15);
      setSelectedMood(editing.wakingMood ?? 'refreshed');
      setSelectedHabits(editing.preSleepHabits ?? []);
      setDreamNotes(editing.dreamNotes ?? '');
    } else {
      if (initialDate) {
        setDate(initialDate);
      } else {
        const d = new Date();
        d.setDate(d.getDate() - 1);
        setDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
      }
      setBedtime(initialBedtime ?? '23:30');
      setWakeTime(initialWakeTime ?? '07:30');
      setWakeCount(1);
      setLatencyMinutes(15);
      setSelectedMood('refreshed');
      setSelectedHabits(['reading', 'hot_bath']);
      setDreamNotes('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialDate, initialBedtime, initialWakeTime, editing]);
  const [wakeCount, setWakeCount] = useState(1);
  const [latencyMinutes, setLatencyMinutes] = useState(15);
  const [selectedMood, setSelectedMood] = useState<WakingMood>('refreshed');
  const [selectedHabits, setSelectedHabits] = useState<string[]>(['reading', 'hot_bath']);
  const [dreamNotes, setDreamNotes] = useState('');
  // 表单校验的内联错误（替代原生 alert 阻塞弹窗）；必须在 isOpen 早退之前声明
  const [error, setError] = useState<string | null>(null);

  const activeTheme = theme ?? APP_THEMES.midnight;
  const innerBg = activeTheme.cardInnerBg;
  const innerBorder = activeTheme.cardInnerBorder;
  const accentBg = activeTheme.accentBg;
  const accentFg = activeTheme.accentFg;

  const isEditing = !!editing;
  // 文案随所选日期走（第 54 轮）：补录更早的夜时"昨晚"自相矛盾
  const nightWord = (() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return '这一晚';
    const d = new Date();
    d.setDate(d.getDate() - 1);
    const y = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (date === y) return '昨晚';
    const [yy, mm, dd] = date.split('-').map(Number);
    return Number.isFinite(yy) ? `${mm}月${dd}日那晚` : '这一晚';
  })();
  if (!isOpen) return null;

  const toggleHabit = (id: string) => {
    setSelectedHabits((prev) =>
      prev.includes(id) ? prev.filter((h) => h !== id) : [...prev, id]
    );
  };

  const handleSave = async () => {
    // 清空的 <input type="time"> 会让 setHours 产出 NaN（落库成 null、
    // 首页渲染「NaN小时」）；清空的日期会被清洗丢弃——先挡住并提示
    setError(null);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setError('请选择有效的睡眠日期');
      return;
    }
    const [y, mo, da] = date.split('-').map(Number);
    const anchor = new Date(y, mo - 1, da);
    if (
      !Number.isFinite(y) || !Number.isFinite(mo) || !Number.isFinite(da) ||
      anchor.getFullYear() !== y || anchor.getMonth() !== mo - 1 || anchor.getDate() !== da
    ) {
      setError('请选择有效的睡眠日期');
      return;
    }
    if (!bedtime || !wakeTime) {
      setError('请填写就寝和起床时间');
      return;
    }
    if (bedtime === wakeTime) {
      setError('就寝与起床时间不能相同');
      return;
    }
    // 统一走共享 recordBuilder（第 51 轮审计 P0）：此前手写 record 对象缺
    // 16h 截断+就寝回推（>16h 时分期总和 ≈1380 ≠ 截后 960，自相矛盾）、
    // 缺 latencyEstimated、短窗（<90min）不重建分期——三个入口两条规则。
    // 窗口 epoch 按"所选哪一晚 + 夜归属"构造：bed ≥12:00 → 当晚；bed <12:00
    // → 次日凌晨（date=bed 那晚的夜归属键，与 builder 的 date 推导对齐）。
    const [bH, bM] = bedtime.split(':').map(Number);
    const [wH, wM] = wakeTime.split(':').map(Number);
    const bedAhead = chronotype === 'day' ? 0 : bH >= 12 ? 0 : 1; // 夜间口径下凌晨放下 = date 次一日历日
    const bedDate = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + bedAhead, bH, bM, 0, 0);
    const startMs = bedDate.getTime();
    // 跨日直接用日历字段 +1 天构造，避免 DST 切换日 +86400000ms 产生 ±1h 偏移
    let wakeDate = new Date(bedDate.getFullYear(), bedDate.getMonth(), bedDate.getDate(), wH, wM, 0, 0);
    if (wakeDate.getTime() <= startMs) {
      wakeDate = new Date(bedDate.getFullYear(), bedDate.getMonth(), bedDate.getDate() + 1, wH, wM, 0, 0);
    }
    const wakeMs = wakeDate.getTime();

    // F23 延伸：用户编辑原本自动采纳（usage）的记录且修改了日期或起卧时刻，应归为 manual 独立真值，不再冒充一键采纳
    const editedTimeChanged =
      !!editing &&
      (date !== editing.date || bedtime !== editing.bedtime || wakeTime !== editing.wakeTime);
    const resolvedSource =
      editing && editing.recordSource === 'usage' && editedTimeChanged
        ? 'manual'
        : editing?.recordSource ?? 'manual';

    const built = buildRecordFromWindow({
      sleepStartMs: startMs,
      wakeMs,
      targetDurationHours,
      priorRecords: records,
      id: editing?.id ?? `manual-${Date.now()}`,
      recordSource: resolvedSource,
      chronotype,
      userLatencyMinutes: latencyMinutes,
      userWakeCount: wakeCount,
      userWakingMood: selectedMood,
      userPreSleepHabits: selectedHabits,
      userDreamNotes: dreamNotes.trim() || undefined,
      userSoundEvents: editing?.soundEvents,
    });
    const record: SleepRecord = { ...built.record, date };   // date = 用户所选"哪一晚"（夜归属语义下与 builder 推导一致，显式保留选择权）

    // F01：目标日期已存在另一条不同 ID 的夜睡记录时，必须经用户明确确认后才允许覆盖（防止静默丢失另一晚与梦记）
    if (!isNap(record)) {
      const conflict = (records ?? []).find(
        (r) => r.id !== record.id && r.date === record.date && !isNap(r),
      );
      if (conflict) {
        const dreamHint = conflict.dreamNotes ? '（包含已写梦境笔记）' : '';
        const ok = await confirmDialog({
          title: '确认覆盖已有记录',
          message: `${record.date} 已有另一条夜睡记录（${conflict.bedtime} – ${conflict.wakeTime}，${conflict.sleepScore} 分）${dreamHint}。继续保存将用当前记录替换它，原记录无法恢复，确定覆盖？`,
          confirmText: '确认覆盖',
          danger: true,
        });
        if (!ok) return;
      }
    }

    tapTick();
    const saved = onSaveRecord(record);
    if (saved === false) return;
    // F04：仅当补录保存真正落盘成功后，才标记来源自动提议已处理并撤销通知
    if (proposalTargetDate) {
      markProposalHandledGlobal(proposalTargetDate);
      cancelProposalNotification(proposalTargetDate);
    }
    onClose();
  };

  const latencyPct = Math.max(0, Math.min(100, Math.round(((latencyMinutes - 5) / (60 - 5)) * 100)));
  const wakePct = Math.max(0, Math.min(100, Math.round((wakeCount / 6) * 100)));

  return (
    <BottomSheet
      open={isOpen}
      onClose={onClose}
      title={isEditing ? '编辑记录' : '补录睡眠'}
      ariaLabel={isEditing ? '编辑睡眠记录' : '手动补录睡眠记录'}
      closeLabel="关闭"
      headerIcon={
        <div className={`w-8 h-8 rounded-xl bg-white/[0.05] ${activeTheme.accentText} flex items-center justify-center`}>
          <Moon className="w-4 h-4" />
        </div>
      }
      theme={activeTheme}
      footer={
        <div className="space-y-2.5">
          {error && (
            <div role="alert" className="px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-medium">
              {error}
            </div>
          )}
          <button
            type="button"
            onClick={() => void handleSave()}
            aria-label={isEditing ? '保存修改' : '保存记录并更新睡眠趋势'}
            className={`w-full py-3 rounded-2xl ${accentBg} ${accentFg} font-semibold text-sm flex items-center justify-center gap-2 active:scale-[0.98] transition-transform transition-colors cursor-pointer`}
          >
            <Check className="w-4 h-4 stroke-[2.4]" />
            <span>{isEditing ? '保存修改' : '保存记录'}</span>
          </button>
        </div>
      }
    >
      {/* Body inputs */}
      <div className="space-y-4">
        {/* Date Selector */}
        <div>
          <label htmlFor="ml-date" className="block text-[11px] font-medium text-slate-400 mb-1.5">记录哪一晚</label>
          <input
            id="ml-date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className={`w-full ${innerBg} border ${innerBorder} rounded-2xl px-4 py-2.5 text-[13px] text-white focus:outline-none ${activeTheme.focusRing} font-mono cursor-pointer`}
          />
        </div>

        {/* Times */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className={`${innerBg} border ${innerBorder} rounded-2xl px-3.5 py-3`}>
            <label htmlFor="ml-bedtime" className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5 mb-1 cursor-pointer">
              <Clock className={`w-3.5 h-3.5 ${activeTheme.accentText}`} />
              入睡时间
            </label>
            <input
              id="ml-bedtime"
              type="time"
              aria-label="入睡时间"
              value={bedtime}
              onChange={(e) => setBedtime(e.target.value)}
              className={`w-full bg-transparent text-[22px] leading-tight font-semibold text-white font-display tabular-nums focus:outline-none ${activeTheme.focusRing} cursor-pointer`}
            />
          </div>

          <div className={`${innerBg} border ${innerBorder} rounded-2xl px-3.5 py-3`}>
            <label htmlFor="ml-wake" className="text-[11px] font-medium text-slate-400 flex items-center gap-1.5 mb-1 cursor-pointer">
              <Clock className="w-3.5 h-3.5 text-amber-400" />
              醒来时间
            </label>
            <input
              id="ml-wake"
              type="time"
              aria-label="醒来时间"
              value={wakeTime}
              onChange={(e) => setWakeTime(e.target.value)}
              className={`w-full bg-transparent text-[22px] leading-tight font-semibold text-white font-display tabular-nums focus:outline-none ${activeTheme.focusRing} cursor-pointer`}
            />
          </div>
        </div>

        {/* Latency & Wake count — 定制精密胶囊滑条，彻底告别丑陋原生浏览器滑块 */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className={`${innerBg} border ${innerBorder} rounded-2xl px-3.5 py-3 space-y-2.5`}>
            <div className="flex items-baseline justify-between gap-1">
              <label htmlFor="ml-latency" className="text-[11px] font-medium text-slate-400 cursor-pointer">入睡耗时</label>
              <span className={`text-[13px] font-semibold font-display tabular-nums ${activeTheme.accentText}`}>
                {latencyMinutes} 分钟
              </span>
            </div>
            <div
              className="relative h-7 flex items-center rounded-xl px-1 -mx-1 focus-within:ring-2 focus-within:ring-white/75 focus-within:bg-white/[0.04] transition-shadow"
              data-no-sheet-drag
            >
              <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${latencyPct}%`,
                    background: `linear-gradient(90deg, ${activeTheme.accentHex}70, ${activeTheme.accentHex})`,
                  }}
                />
              </div>
              <div className="pointer-events-none absolute inset-x-3 top-1/2 -mt-2 h-4">
                <span
                  className="absolute top-0 w-4 h-4 rounded-full bg-white shadow-md"
                  style={{ left: `calc(${latencyPct}% - 8px)` }}
                />
              </div>
              <input
                id="ml-latency"
                type="range"
                aria-label="入睡耗时"
                min={5}
                max={60}
                step={5}
                value={latencyMinutes}
                onChange={(e) => setLatencyMinutes(Number(e.target.value))}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
            </div>
          </div>

          <div className={`${innerBg} border ${innerBorder} rounded-2xl px-3.5 py-3 space-y-2.5`}>
            <div className="flex items-baseline justify-between gap-1">
              <label htmlFor="ml-wake-count" className="text-[11px] font-medium text-slate-400 cursor-pointer">夜醒次数</label>
              <span className="text-[13px] font-semibold font-display tabular-nums text-amber-300">
                {wakeCount} 次
              </span>
            </div>
            <div
              className="relative h-7 flex items-center rounded-xl px-1 -mx-1 focus-within:ring-2 focus-within:ring-amber-300/80 focus-within:bg-white/[0.04] transition-shadow"
              data-no-sheet-drag
            >
              <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${wakePct}%`,
                    background: 'linear-gradient(90deg, rgba(251,191,36,0.5), #fbbf24)',
                  }}
                />
              </div>
              <div className="pointer-events-none absolute inset-x-3 top-1/2 -mt-2 h-4">
                <span
                  className="absolute top-0 w-4 h-4 rounded-full bg-white shadow-md"
                  style={{ left: `calc(${wakePct}% - 8px)` }}
                />
              </div>
              <input
                id="ml-wake-count"
                type="range"
                aria-label="夜醒次数"
                min={0}
                max={6}
                value={wakeCount}
                onChange={(e) => setWakeCount(Number(e.target.value))}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              />
            </div>
          </div>
        </div>

        {/* Morning Mood — 克制半透明色调高亮，无刺眼白框 */}
        <div>
          <span id="ml-mood-label" className="block text-[11px] font-medium text-slate-400 mb-2">晨起状态感受</span>
          <div className="grid grid-cols-4 gap-2" role="group" aria-labelledby="ml-mood-label">
            {(
              [
                { key: 'refreshed', label: '精力充沛', icon: Sunrise },
                { key: 'neutral', label: '平淡一般', icon: CloudSun },
                { key: 'tired', label: '略微疲劳', icon: Coffee },
                { key: 'groggy', label: '昏沉困倦', icon: CloudFog },
              ] as const
            ).map((m) => {
              const MoodIcon = m.icon;
              const active = selectedMood === m.key;
              return (
                <button
                  type="button"
                  key={m.key}
                  aria-pressed={active}
                  onClick={() => setSelectedMood(m.key)}
                  style={
                    active
                      ? {
                          backgroundColor: `${activeTheme.accentHex}1c`,
                          borderColor: `${activeTheme.accentHex}66`,
                        }
                      : undefined
                  }
                  className={`py-2.5 px-1.5 rounded-2xl border flex flex-col items-center gap-1.5 transition-colors cursor-pointer active:scale-[0.97] ${
                    active
                      ? 'text-white font-semibold'
                      : `${innerBg} ${innerBorder} text-slate-300 font-medium hover:bg-white/[0.04]`
                  }`}
                >
                  <MoodIcon
                    className={`w-[18px] h-[18px] ${active ? activeTheme.accentText : 'text-slate-400'}`}
                    aria-hidden="true"
                  />
                  <span className="text-[11px] leading-none">{m.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Pre-sleep Habits tags — 规整 2 列对称网格，告别参差 4 行堆叠 */}
        <div>
          <label className="block text-[11px] font-medium text-slate-400 mb-2">{nightWord}睡前行为习惯</label>
          <div className="grid grid-cols-2 gap-2">
            {HABIT_OPTIONS.map((h) => {
              const active = selectedHabits.includes(h.id);
              return (
                <button
                  type="button"
                  key={h.id}
                  aria-pressed={active}
                  onClick={() => toggleHabit(h.id)}
                  style={
                    active
                      ? {
                          backgroundColor: `${activeTheme.accentHex}1a`,
                          borderColor: `${activeTheme.accentHex}58`,
                        }
                      : undefined
                  }
                  className={`px-3 py-2.5 rounded-xl border text-[12px] flex items-center gap-2 text-left transition-colors cursor-pointer active:scale-[0.98] ${
                    active
                      ? 'text-white font-medium'
                      : `${innerBg} text-slate-300 ${innerBorder} font-normal hover:bg-white/[0.04]`
                  }`}
                >
                  <h.icon className={`w-3.5 h-3.5 shrink-0 ${active ? activeTheme.accentText : 'text-slate-400'}`} />
                  <span className="truncate">{h.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Dream diary notes */}
        <div>
          <label className="block text-[11px] font-medium text-slate-400 mb-1.5">梦境与醒来体验（选填）</label>
          <textarea
            value={dreamNotes}
            onChange={(e) => setDreamNotes(e.target.value)}
            placeholder={`记录${nightWord}梦境场景、心情或特别的细节...`}
            rows={2}
            className={`w-full ${innerBg} border ${innerBorder} rounded-2xl px-3.5 py-2.5 text-[12px] text-white placeholder-slate-400 focus:outline-none ${activeTheme.focusRing}`}
          />
        </div>
        {isEditing && (
          <p className="text-[11px] text-slate-400 leading-relaxed">
            编辑将按新时刻重算分期与评分（原记录会被这一晚的新记录替换）。
          </p>
        )}
      </div>
    </BottomSheet>
  );
};
