import React, { useEffect, useMemo, useState } from 'react';
import { useMinuteTick } from '../../shared/hooks/useMinuteTick';
import { subscribeAppResume } from '../../shared/utils/appResume';
import { toLocalDateString } from '../../shared/utils/dateUtils';
import {
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ListMusic,
  Moon,
  Music2,
  Pause,
  Play,
  Sparkles,
} from 'lucide-react';
import { SubpageShell } from '../../shared/ui/SubpageShell';
import { getCurrentTheme, useProfileStore } from '../../shared/store/profileStore';
import { hapticConfirm, hapticSwitch, tapTick } from '../../shared/utils/haptics';
import { playConfirmChord, playGentleTap } from '../../shared/utils/monumentAudio';
import { useSleepStore } from '../sleep/store/sleepStore';
import { openActiveSleepModal, popSubpage, pushSubpage } from '../../shared/store/uiStore';
import { musicStore, useMusicStore } from '../extensions/music/musicStore';
import { BreathingExercise } from './BreathingExercise';
import { TomorrowNoteCard } from './tomorrow/TomorrowNoteCard';
import { SoundscapePlayer } from './SoundscapePlayer';
import { CBTI_LESSONS } from './data/cbtiCatalog';
import { computeCbtiPrescription } from './utils/cbtiEngine';
import {
  ensureRitualDateCurrent,
  getActiveRitualIds,
  RITUAL_ITEMS,
  toggleLessonCompleted,
  toggleRitualItem,
  useInterventionStore,
} from './store/interventionStore';

/**
 * 睡前仪式与 CBT-I 行为干预子页（精简版，独立懒加载 chunk）：
 * ① 3 模式呼吸引导 + 白噪音混音器；
 * ② 今晚睡前仪式打卡清单；
 * ③ CBT-I 动态行为建议与 6 节科普微课。
 */
export const WindDownSubpage: React.FC = () => {
  const userProfile = useProfileStore((s) => s.profile);
  const records = useSleepStore((s) => s.records);
  const completedLessonIds = useInterventionStore((s) => s.completedLessonIds);
  const ritualDate = useInterventionStore((s) => s.ritualDate);
  const rawCompletedRitualIds = useInterventionStore((s) => s.completedRitualIds);

  const theme = getCurrentTheme(userProfile);
  const [soundscapeOpen, setSoundscapeOpen] = useState(false);
  const [expandedLessonId, setExpandedLessonId] = useState<string | null>(null);
  const musicFavCount = useMusicStore((s) => s.favorites.length);
  const musicTrack = useMusicStore((s) => s.currentTrack);
  const musicStatus = useMusicStore((s) => s.status);
  const musicTimerEndAt = useMusicStore((s) => s.sleepTimerEndAt);
  const musicPlaying = musicStatus === 'playing' || musicStatus === 'loading';
  const nowTick = useMinuteTick();
  const todayKey = useMemo(() => toLocalDateString(nowTick), [nowTick]);

  // F11：挂载、前台恢复与跨自然日时先归一化当日清单，彻底消除进程驻留跨天显示昨晚进度的问题
  useEffect(() => {
    ensureRitualDateCurrent(new Date());
    return subscribeAppResume(() => {
      ensureRitualDateCurrent(new Date());
    });
  }, [todayKey]);

  const completedRitualIds = useMemo(
    () =>
      getActiveRitualIds(
        {
          completedLessonIds,
          ritualDate,
          completedRitualIds: rawCompletedRitualIds,
          preferredBreathMode: '478',
        },
        nowTick,
      ),
    [completedLessonIds, ritualDate, rawCompletedRitualIds, nowTick],
  );

  const handleToggleBedtimeMusic = async () => {
    tapTick();
    // U2：正在播放时无论收藏是否为空，点击“暂停”一律直接暂停当前曲目
    if (musicPlaying) {
      const ctrl = await import('../extensions/music/musicController');
      await ctrl.togglePlayPause();
      return;
    }
    if (musicFavCount === 0) {
      pushSubpage('settings/music');
      return;
    }
    const ctrl = await import('../extensions/music/musicController');
    const started = await ctrl.playFavoritePlaylist();
    const curSt = musicStore.getState();
    const curTimer = curSt.sleepTimerEndAt;
    if (started && !curSt.sleepTimerStopAfterTrack && (!curTimer || curTimer <= Date.now())) {
      await ctrl.setMusicSleepTimer(30);
    }
  };

  const prescription = useMemo(
    () => computeCbtiPrescription(records, userProfile),
    [records, userProfile],
  );

  const handleRoundComplete = () => {
    if (!completedRitualIds.includes('breathing')) {
      toggleRitualItem('breathing');
    }
  };

  const handleToggleRitual = (itemId: string) => {
    const wasDone = completedRitualIds.includes(itemId);
    const nextCount = wasDone ? completedRitualIds.length - 1 : completedRitualIds.length + 1;
    toggleRitualItem(itemId);
    if (!wasDone && nextCount >= RITUAL_ITEMS.length) {
      hapticConfirm();
      playConfirmChord();
    } else {
      hapticSwitch();
      playGentleTap(Math.max(0, nextCount - 1));
    }
  };

  return (
    <SubpageShell
      title="睡前仪式"
      subtitle={`目标就寝 ${userProfile.targetBedtime} · 放缓节律准备休息`}
      theme={theme}
    >
      {/* 1. 呼吸引导（3 种模式） */}
      <BreathingExercise onRoundComplete={handleRoundComplete} />

      {/* 2. 助眠音景混音器入口 */}
      <div className={`${theme.cardBg} rounded-[24px] p-5 border ${theme.cardBorder} surface-specular space-y-3`}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`w-9 h-9 rounded-2xl ${theme.cardInnerBg} ${theme.accentText} flex items-center justify-center border ${theme.cardBorder} shrink-0`}>
              <Music2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-black text-white">白噪音与自然音景</h3>
              <p className="text-[10px] text-slate-400">9 种实时合成声景 · 支持多层混音与定时关闭</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSoundscapeOpen(true)}
            className={`px-3.5 py-2 rounded-xl ${theme.accentBg} ${theme.accentFg} text-xs font-black shadow-md active:scale-95 transition-transform cursor-pointer shrink-0`}
          >
            打开混音
          </button>
        </div>

        {/* 并列睡前收藏歌单伴眠入口 */}
        <div className={`pt-3 border-t ${theme.cardBorder} flex items-center justify-between gap-3`}>
          <button
            type="button"
            onClick={() => {
              tapTick();
              pushSubpage('settings/music');
            }}
            className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
          >
            <div className={`w-9 h-9 rounded-2xl ${theme.cardInnerBg} ${theme.accentText} flex items-center justify-center border ${theme.cardBorder} shrink-0`}>
              <ListMusic className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-black text-white">睡前收藏歌单</h3>
              <p className={`text-[11px] ${theme.textMuted} truncate`}>
                {musicTrack && musicPlaying
                  ? `正在伴眠：${musicTrack.title}${
                      musicTimerEndAt && musicTimerEndAt > nowTick.getTime()
                        ? ` · ${Math.max(1, Math.ceil((musicTimerEndAt - nowTick.getTime()) / 60000))}分后停`
                        : ''
                    }`
                  : musicFavCount > 0
                    ? `已收藏 ${musicFavCount} 首 · 自动 30 分渐弱淡出`
                    : '去自由音乐导入 QQ / 网易云歌单'}
              </p>
            </div>
          </button>
          <button
            type="button"
            onClick={() => void handleToggleBedtimeMusic()}
            className={`inline-flex items-center gap-1 px-3.5 py-2 rounded-xl text-xs font-black active:scale-95 transition-transform cursor-pointer shrink-0 ${
              musicPlaying
                ? `${theme.cardInnerBg} border ${theme.accentBorder} ${theme.accentText}`
                : `${theme.cardInnerBg} border ${theme.cardBorder} text-white`
            }`}
          >
            {musicPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
            <span>{musicPlaying ? '暂停' : musicFavCount > 0 ? '伴眠播放' : '去导入'}</span>
          </button>
        </div>
      </div>

      {/* 3. 今晚睡前仪式清单 */}
      <div className={`${theme.cardBg} rounded-[24px] p-5 border ${theme.cardBorder} surface-specular space-y-3`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className={`w-4 h-4 ${theme.accentText}`} />
            <h3 className="text-sm font-black text-white">今晚睡前仪式清单</h3>
          </div>
          <span className="text-[11px] font-bold text-slate-400 tabular-nums">
            已完成 {completedRitualIds.length}/{RITUAL_ITEMS.length}
          </span>
        </div>

        <div className="space-y-2">
          {RITUAL_ITEMS.map((item) => {
            const done = completedRitualIds.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={done}
                onClick={() => handleToggleRitual(item.id)}
                className={`w-full text-left rounded-2xl px-3.5 py-3 border flex items-start gap-3 transition-colors cursor-pointer ${
                  done
                    ? 'bg-emerald-500/10 border-emerald-400/35'
                    : `${theme.cardInnerBg} ${theme.cardInnerBorder}`
                }`}
              >
                <span
                  className={`mt-0.5 w-5 h-5 rounded-lg border flex items-center justify-center shrink-0 ${
                    done
                      ? 'bg-emerald-500 border-emerald-400 text-slate-950'
                      : 'border-slate-600 text-transparent'
                  }`}
                >
                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                </span>
                <div className="min-w-0">
                  <p className={`text-xs font-bold ${done ? 'text-emerald-200 line-through' : 'text-slate-100'}`}>
                    {item.label}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">{item.hint}</p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3.5 明早再想：单条本机暂存便签，承接「把待办写下来移出脑海」仪式 */}
      <TomorrowNoteCard theme={theme} />

      {/* 4. CBT-I 行为建议与科普微课 */}
      <div className={`${theme.cardBg} rounded-[24px] p-5 border ${theme.cardBorder} surface-specular space-y-3.5`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className={`w-4 h-4 ${theme.accentText}`} />
            <h3 className="text-sm font-black text-white">CBT-I 行为微课与建议</h3>
          </div>
          <span className="text-[11px] font-bold text-slate-400 tabular-nums">
            已学 {completedLessonIds.length}/{CBTI_LESSONS.length}
          </span>
        </div>

        <div className={`${theme.cardInnerBg} border ${theme.cardInnerBorder} rounded-2xl p-3.5 space-y-2`}>
          <p className="text-xs font-bold text-slate-100">{prescription.headline}</p>
          {prescription.ready ? (
            <div className="space-y-2">
              {prescription.nudges.map((nudge) => (
                <div
                  key={nudge.id}
                  className="rounded-xl bg-slate-950/60 border border-slate-800 px-3 py-2.5 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-slate-200">{nudge.title}</span>
                    <button
                      type="button"
                      onClick={() => setExpandedLessonId(nudge.lessonId)}
                      className={`text-[10px] font-bold ${theme.accentText} underline cursor-pointer shrink-0`}
                    >
                      查看对应微课
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">{nudge.detail}</p>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-slate-400 leading-relaxed">
              你可以先浏览下方 6 节科普微课，连续记录满 3 晚夜睡后，系统会自动对照你的入睡耗时与作息波动给出行为习惯参考。
            </p>
          )}
          <p className="text-[10px] text-slate-400">
            说明：微课与建议均为作息科普与行为习惯参考，基于你的记录统计生成，不构成医疗诊断。
          </p>
        </div>

        <div className="space-y-2">
          {CBTI_LESSONS.map((lesson) => {
            const expanded = expandedLessonId === lesson.id;
            const learned = completedLessonIds.includes(lesson.id);
            return (
              <div
                key={lesson.id}
                className={`${theme.cardInnerBg} border ${
                  learned ? 'border-emerald-500/35' : theme.cardInnerBorder
                } rounded-2xl overflow-hidden`}
              >
                <button
                  type="button"
                  onClick={() => setExpandedLessonId(expanded ? null : lesson.id)}
                  className="w-full px-3.5 py-3 flex items-center justify-between gap-2 text-left cursor-pointer"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="px-1.5 py-0.5 rounded-md bg-slate-800 text-[10px] text-slate-300 font-bold">
                        {lesson.tag}
                      </span>
                      {learned && (
                        <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/20 text-[10px] text-emerald-300 font-bold">
                          已学
                        </span>
                      )}
                      <span className="text-[10px] text-slate-400">约 {lesson.readMinutes} 分钟</span>
                    </div>
                    <p className="text-xs font-bold text-slate-100">{lesson.title}</p>
                  </div>
                  {expanded ? (
                    <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                </button>

                {expanded && (
                  <div className="px-3.5 pb-3.5 pt-1 border-t border-slate-800/70 space-y-2.5">
                    <p className="text-[11px] text-slate-300 leading-relaxed">{lesson.summary}</p>
                    <ul className="space-y-1.5 text-[11px] text-slate-400 leading-relaxed list-disc pl-4">
                      {lesson.keyPoints.map((pt) => (
                        <li key={pt}>{pt}</li>
                      ))}
                    </ul>
                    <div className="rounded-xl bg-slate-950/70 border border-slate-800 px-3 py-2">
                      <p className="text-[10px] text-slate-400 font-bold">今晚行动一步</p>
                      <p className="text-[11px] text-slate-200 mt-0.5">{lesson.tonightAction}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleLessonCompleted(lesson.id)}
                      className={`w-full py-2 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                        learned
                          ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-200'
                          : `${theme.accentBg} ${theme.accentFg} border-transparent`
                      }`}
                    >
                      {learned ? '已完成学习（点击取消标记）' : '标记为已学'}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 5. 仪式收尾：一键进入睡眠监测 */}
      <div className={`${theme.cardBg} rounded-[24px] p-5 border ${theme.cardBorder} surface-specular space-y-3`}>
        <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
          <Sparkles className={`w-4 h-4 ${theme.accentText}`} />
          <span>准备好了吗？</span>
        </div>
        <p className="text-[11px] text-slate-400 leading-relaxed">
          完成呼吸练习与睡前清单后，放下手机即可进入床头睡眠计时，次日醒来一键记录。
        </p>
        <button
          type="button"
          onClick={() => {
            popSubpage();
            openActiveSleepModal();
          }}
          className={`w-full py-3 rounded-2xl ${theme.accentBg} ${theme.accentFg} text-xs font-black flex items-center justify-center gap-2 shadow-lg active:scale-95 transition-transform cursor-pointer`}
        >
          <Moon className="w-4 h-4" />
          <span>开始今夜睡眠监测</span>
        </button>
      </div>

      {soundscapeOpen && (
        <SoundscapePlayer theme={theme} onClose={() => setSoundscapeOpen(false)} />
      )}
    </SubpageShell>
  );
};
