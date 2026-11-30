import React, { useEffect, useState  } from 'react';
import { X, Moon, Clock, Check, Smartphone, Coffee, Bath, Flower2, BookOpen, Dumbbell, Wine, Utensils, Sunrise, CloudSun, CloudFog } from 'lucide-react';
import { HABIT_OPTIONS as HABIT_CATALOG_LIST } from '../../intervention/utils/habitCatalog';
import { buildRecordFromWindow } from '../utils/recordBuilder';

const habitCatalogById: Record<string, { id: string; label: string }> = Object.fromEntries(HABIT_CATALOG_LIST.map((h) => [h.id, h]));
import { SleepRecord, WakingMood } from '../../../shared/types/sleep';
import { ThemeConfig } from '../../../shared/theme/themeStyles';
import { useModalA11y } from '../../../shared/utils/modalA11y';
import { tapTick } from '../../../shared/utils/haptics';

interface ManualLogModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaveRecord: (record: SleepRecord) => void;
  theme?: ThemeConfig;
  targetDurationHours?: number;
  /** 预填（提议式记录的"改一下"通路）：打开时应用到表单 */
  initialDate?: string;
  initialBedtime?: string;
  initialWakeTime?: string;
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

  const modalBg = theme?.cardBg || 'bg-[#1e293b]';
  const innerBg = theme?.cardInnerBg || 'bg-[#0f172a]';
  const innerBorder = theme?.cardInnerBorder || 'border-slate-700';
  const accentBg = theme?.accentBg || 'bg-indigo-600 hover:bg-indigo-500';
  const accentFg = theme?.accentFg || 'text-white';

  const isEditing = !!editing;
  const { ref: a11yRef, dialogProps } = useModalA11y(isOpen, onClose, isEditing ? '编辑睡眠记录' : '手动补录睡眠记录');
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

  const handleSave = () => {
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
    const bedAhead = bH >= 12 ? 0 : 1;                    // 凌晨放下 = date 的次一日历日
    const bedDate = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + bedAhead, bH, bM, 0, 0);
    const startMs = bedDate.getTime();
    // 跨日直接用日历字段 +1 天构造，避免 DST 切换日 +86400000ms 产生 ±1h 偏移
    let wakeDate = new Date(bedDate.getFullYear(), bedDate.getMonth(), bedDate.getDate(), wH, wM, 0, 0);
    if (wakeDate.getTime() <= startMs) {
      wakeDate = new Date(bedDate.getFullYear(), bedDate.getMonth(), bedDate.getDate() + 1, wH, wM, 0, 0);
    }
    const wakeMs = wakeDate.getTime();

    const built = buildRecordFromWindow({
      sleepStartMs: startMs,
      wakeMs,
      targetDurationHours,
      priorRecords: records,
      id: editing?.id ?? `manual-${Date.now()}`,
      recordSource: editing?.recordSource ?? 'manual',
      chronotype,
      userLatencyMinutes: latencyMinutes,
      userWakeCount: wakeCount,
      userWakingMood: selectedMood,
      userPreSleepHabits: selectedHabits,
      userDreamNotes: dreamNotes.trim() || undefined,
      userSoundEvents: editing?.soundEvents,
    });
    const record: SleepRecord = { ...built.record, date };   // date = 用户所选"哪一晚"（夜归属语义下与 builder 推导一致，显式保留选择权）

    tapTick();
    onSaveRecord(record);
    onClose();
  };

  return (
    <div
      ref={a11yRef}
      {...dialogProps}
      className="fixed inset-0 z-[100] bg-black/85 animate-fadeIn flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto"
    >
      <div className={`w-full max-w-md ${modalBg} border-2 ${theme?.accentBorder} rounded-t-3xl sm:rounded-3xl p-6 shadow-2xl max-h-[90vh] overflow-y-auto no-scrollbar my-auto animate-sheet-spring`}>
        {/* Grab Handle */}
        <div className="w-12 h-1.5 bg-slate-500 rounded-full mx-auto mb-4 sm:hidden" />

        {/* Header */}
        <div className="flex items-center justify-between pb-3.5 border-b border-slate-700/60">
          <div className="flex items-center gap-2.5">
            <div className={`w-9 h-9 rounded-xl ${innerBg} ${theme?.accentText} flex items-center justify-center border ${innerBorder}`}>
              <Moon className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-white">{isEditing ? '编辑记录' : '补录睡眠'}</h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className={`w-8 h-8 rounded-full ${innerBg} hover:opacity-80 text-white flex items-center justify-center cursor-pointer transition-colors border ${innerBorder}`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body inputs */}
        <div className="py-4 space-y-4">
          {/* Date Selector */}
          <div>
            <label htmlFor="ml-date" className="block text-xs font-bold text-white mb-1.5">记录哪一晚</label>
            <input
              id="ml-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={`w-full ${innerBg} border ${innerBorder} rounded-xl px-4 py-2.5 text-xs text-white focus:outline-none ${theme?.focusRing} font-mono shadow-inner cursor-pointer`}
            />
          </div>

          {/* Times */}
          <div className="grid grid-cols-2 gap-3">
            <div className={`${innerBg} border ${innerBorder} rounded-2xl p-3.5 shadow-inner`}>
              <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5 mb-1">
                <Clock className={`w-3.5 h-3.5 ${theme?.accentText}`} />
                入睡时间
              </span>
              <input
                type="time"
                value={bedtime}
                onChange={(e) => setBedtime(e.target.value)}
                className={`w-full bg-transparent text-2xl font-black text-white font-mono focus:outline-none ${theme?.focusRing} cursor-pointer`}
              />
            </div>

            <div className={`${innerBg} border ${innerBorder} rounded-2xl p-3.5 shadow-inner`}>
              <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5 mb-1">
                <Clock className="w-3.5 h-3.5 text-amber-400" />
                醒来时间
              </span>
              <input
                type="time"
                value={wakeTime}
                onChange={(e) => setWakeTime(e.target.value)}
                className={`w-full bg-transparent text-2xl font-black text-white font-mono focus:outline-none ${theme?.focusRing} cursor-pointer`}
              />
            </div>
          </div>

          {/* Latency & Wake count */}
          <div className="grid grid-cols-2 gap-3">
            <div className={`${innerBg} border ${innerBorder} rounded-2xl p-3.5 shadow-inner`}>
              <div className="flex justify-between text-xs text-slate-200 mb-1.5 font-bold">
                <span>入睡耗时</span>
                <span className={`font-display ${theme?.accentText}`}>{latencyMinutes} 分钟</span>
              </div>
              <input
                type="range"
                min={5}
                max={60}
                step={5}
                value={latencyMinutes}
                onChange={(e) => setLatencyMinutes(Number(e.target.value))}
                className="w-full cursor-pointer h-2 bg-slate-700 rounded-lg"
                style={{ accentColor: theme?.accentHex }}
              />
            </div>

            <div className={`${innerBg} border ${innerBorder} rounded-2xl p-3.5 shadow-inner`}>
              <div className="flex justify-between text-xs text-slate-200 mb-1.5 font-bold">
                <span>夜醒次数</span>
                <span className="text-amber-300 font-display">{wakeCount} 次</span>
              </div>
              <input
                type="range"
                min={0}
                max={6}
                value={wakeCount}
                onChange={(e) => setWakeCount(Number(e.target.value))}
                className="w-full cursor-pointer h-2 bg-slate-700 rounded-lg"
                style={{ accentColor: theme?.accentHex }}
              />
            </div>
          </div>

          {/* Morning Mood */}
          <div>
            <span id="ml-mood-label" className="block text-xs font-bold text-white mb-1.5">晨起状态感受</span>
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
                    className={`p-3 rounded-2xl border flex flex-col items-center gap-1.5 text-xs transition-transform transition-colors cursor-pointer ${
                      active
                        ? `${accentBg} border-white ${theme?.accentFg ?? 'text-white'} font-black shadow-lg scale-[1.02]`
                        : `${innerBg} ${innerBorder} text-slate-200 hover:border-slate-400`
                    }`}
                  >
                    <MoodIcon className="w-5 h-5" aria-hidden="true" />
                    <span className="text-xs font-bold">{m.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Pre-sleep Habits tags */}
          <div>
            <label className="block text-xs font-bold text-white mb-1.5">{nightWord}睡前行为习惯</label>
            <div className="flex flex-wrap gap-2">
              {HABIT_OPTIONS.map((h) => {
                const active = selectedHabits.includes(h.id);
                return (
                  <button
                    type="button"
                    key={h.id}
                    onClick={() => toggleHabit(h.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-transform transition-colors cursor-pointer ${
                      active
                        ? `${accentBg} ${accentFg} border border-white shadow-md`
                        : `${innerBg} text-slate-200 border ${innerBorder} hover:border-slate-400`
                    }`}
                  >
                    <h.icon className="w-3.5 h-3.5" />
                    <span>{h.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Dream diary notes */}
          <div>
            <label className="block text-xs font-bold text-white mb-1.5">梦境与醒来体验 (选填)</label>
            <textarea
              value={dreamNotes}
              onChange={(e) => setDreamNotes(e.target.value)}
              placeholder={`记录${nightWord}梦境场景、心情或特别的细节...`}
              rows={2}
              className={`w-full ${innerBg} border ${innerBorder} rounded-xl p-3 text-xs text-white placeholder-slate-400 focus:outline-none ${theme?.focusRing} shadow-inner font-medium`}
            />
          </div>
        </div>
{isEditing && (             <p className="text-[10px] text-slate-400 leading-relaxed">               编辑将按新时刻重算分期与评分（原记录会被这一晚的新记录替换）。             </p>           )} 

        {error && (
          <div role="alert" className="mb-3 px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-bold">
            {error}
          </div>
        )}

        {/* Save button */}
        <button
          type="button"
          onClick={handleSave}
          className={`w-full py-4 rounded-2xl ${accentBg} ${accentFg} font-black text-sm flex items-center justify-center gap-2 shadow-xl active:scale-[0.98] transition-transform transition-colors cursor-pointer`}
        >
          <Check className="w-5 h-5 stroke-[3]" />
          <span>{isEditing ? '保存修改' : '保存记录并更新睡眠趋势'}</span>
        </button>
      </div>
    </div>
  );
};
