import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { useMinuteTick } from '../../../shared/hooks/useMinuteTick';
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Hourglass,
  ListMusic,
  MoonStar,
  Music2,
  Pause,
  Plus,
  Play,
  ShieldAlert,
  Wind,
} from 'lucide-react';
import { BentoTile, EmptyState, PageHeader } from '../../../shared/ui';
import { computeSleepDebt, computeSleepNeed, formatDurationChinese } from '../utils/sleepScore';
import { OneTapSleepTracker } from './OneTapSleepTracker';
import { nightsOnly, napsOnly } from '../utils/recordFilter';
import { nightKeyOfBed, toLocalDateString, localDateOffset } from '../../../shared/utils/dateUtils';
import { isNativePlatform } from '../utils/nativeAlarmScheduler';
import { queryWindDownApps, type WindDownResult } from '../utils/usageSignal';
import { subscribeAppResume } from '../../../shared/utils/appResume';
import { getDayPhase } from '../../../shared/utils/dayPhase';
import { computeWeekReport } from '../../trends/utils/weekReport';
import { getTravelProgress, loadTravelState, TRIP_ENERGY_TARGET } from '../../pet/services/travelService';
import { scheduleMorningConfirmNotify } from '../utils/careNotifications';
import { getCurrentTheme, updateProfile, useProfileStore } from '../../../shared/store/profileStore';
import { saveManualSleepRecord, useSleepStore } from '../store/sleepStore';
import {
  openActiveSleepModal,
  openAutoCheckSubpage,
  openManualLogModal,
  openTrendsForDate,
  pushSubpage,
  setActiveTab,
  uiStore,
  useUIStore,
} from '../../../shared/store/uiStore';
import { PondCard } from './PondCard';
import { SleepDial } from './SleepDial';
import { MoonEnergy } from './MoonEnergy';
import { musicStore, useMusicStore } from '../../extensions/music/musicStore';
import { tapTick } from '../../../shared/utils/haptics';

// 助眠音景弹窗含 730 行 Web Audio 合成器，仅点击打开时懒加载
const SoundscapePlayer = lazy(() =>
  import('../../intervention/SoundscapePlayer').then((m) => ({ default: m.SoundscapePlayer })),
);

const TodayTabInner: React.FC = () => {
  const records = useSleepStore((s) => s.records);
  const celebrateSignal = useSleepStore((s) => s.pondCelebrateCount);
  const userProfile = useProfileStore((s) => s.profile);
  const theme = getCurrentTheme(userProfile);
  const startSignal = useUIStore((s) => s.sleepStartSignal);
  const chronotype = userProfile.chronotype;
  const musicFavCount = useMusicStore((s) => s.favorites.length);
  const musicTrack = useMusicStore((s) => s.currentTrack);
  const musicStatus = useMusicStore((s) => s.status);
  const musicTimerEndAt = useMusicStore((s) => s.sleepTimerEndAt);
  const musicPlaying = musicStatus === 'playing' || musicStatus === 'loading';

  const onUpdateProfile = updateProfile;
  const onOpenActiveSleep = openActiveSleepModal;
  const onOpenManualLog = useCallback(() => openManualLogModal(), []);
  const onOpenManualLogPrefilled = useCallback(
    (p: { date: string; bedtime: string; wakeTime: string; proposalTargetDate?: string }) =>
      openManualLogModal(p),
    [],
  );
  const onMonitoringStart = useCallback(() => {
    void scheduleMorningConfirmNotify(
      nightKeyOfBed(Date.now(), chronotype === 'day' ? 'day' : 'night'),
    );
  }, [chronotype]);
  const onSaveRecord = saveManualSleepRecord;
  const onOpenAutoCheck = openAutoCheckSubpage;
  const onOpenCodex = useCallback(() => uiStore.setState({ codexOpen: true }), []);

  const phaseNow = useMinuteTick();
  const phaseDate = useMemo(() => toLocalDateString(phaseNow), [phaseNow]);
  const latestRecord = useMemo(() => nightsOnly(records)[0] || null, [records]);
  // F05 补充：首页「昨晚睡眠」卡带明确最近一晚承诺，跳转趋势时必须显式覆盖驻留的旧焦点日期
  const onNavigateToTrends = useCallback(() => {
    if (latestRecord) {
      openTrendsForDate(latestRecord.date);
    } else {
      setActiveTab('trends');
    }
  }, [latestRecord]);
  const todayNaps = useMemo(
    () => napsOnly(records).filter((r) => r.date === phaseDate),
    [records, phaseDate],
  );

  const dayPhase = getDayPhase(phaseNow);
  const isEvening = dayPhase === 'evening' || dayPhase === 'late';
  const [sleepExpanded, setSleepExpanded] = useState(() => !isEvening);
  useEffect(() => {
    setSleepExpanded(!isEvening);
  }, [isEvening]);

  const travel = useMemo(() => loadTravelState(), [records]);
  const travelProgress = useMemo(() => getTravelProgress(), [records]);
  const streak = useMemo(() => computeWeekReport(records).streak, [records]);

  const [windDown, setWindDown] = useState<WindDownResult | null>(null);
  const windDownKey = useMemo(
    () => (userProfile.chronotype === 'day' ? phaseDate : localDateOffset(-1, phaseNow)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [userProfile.chronotype, phaseDate],
  );
  useEffect(() => {
    if (!isNativePlatform()) return;
    let cancelled = false;
    let reqSeq = 0;
    const activeChronotype = userProfile.chronotype ?? 'night';
    const fetchWindDown = () => {
      const mySeq = ++reqSeq;
      const liveKey = activeChronotype === 'day' ? toLocalDateString() : localDateOffset(-1);
      void queryWindDownApps(liveKey, activeChronotype)
        .then((r) => {
          if (!cancelled && mySeq === reqSeq) setWindDown(r);
        })
        .catch(() => {
          /* 无权限/不支持：清空旧夜残留，避免隔夜回前台仍展示昨天榜单 */
          if (!cancelled && mySeq === reqSeq) setWindDown(null);
        });
    };
    fetchWindDown();
    const unsub = subscribeAppResume(fetchWindDown);
    return () => {
      cancelled = true;
      unsub();
    };
  }, [windDownKey, records.length, userProfile.chronotype]);

  const [mixerOpen, setMixerOpen] = useState(false);
  const [proposalPresence, setProposalPresence] = useState(false);

  const nowHour = phaseNow.getHours();
  const autoRescue = (() => {
    if (!onOpenAutoCheck || !isNativePlatform()) return false;
    if ((userProfile.sleepRecordMode ?? 'manual') !== 'auto') return false;
    if ((userProfile.chronotype ?? 'night') !== 'night') return false;
    if (nowHour < 8 || nowHour >= 13) return false;
    if (proposalPresence) return false;
    const lastNight = localDateOffset(-1);
    if (nightsOnly(records).some((r) => r.date === lastNight)) return false;
    try {
      if (localStorage.getItem('somnacare_proposal_handled') === lastNight) return false;
      if (localStorage.getItem('somnacare_bedtime_start')) return false;
    } catch {
      /* ignore */
    }
    return true;
  })();

  const getScoreColor = (score: number) => {
    if (score >= 88) return { text: theme.accentText, stroke: theme.accentHex, label: '优' };
    if (score >= 78) return { text: 'text-emerald-400', stroke: '#34d399', label: '良' };
    if (score >= 68) return { text: 'text-amber-400', stroke: '#fbbf24', label: '平' };
    return { text: 'text-rose-400', stroke: '#f87171', label: '差' };
  };

  const scoreInfo = latestRecord ? getScoreColor(latestRecord.sleepScore) : getScoreColor(85);

  const targetCompare = (() => {
    if (!latestRecord || !userProfile.targetBedtime || !userProfile.targetWakeTime) return null;
    const target = `${userProfile.targetBedtime}–${userProfile.targetWakeTime}`;
    const nightCalibratedDefault =
      userProfile.chronotype === 'day' && userProfile.targetBedtime === '23:30';
    if (nightCalibratedDefault) {
      return { target, text: '目标仍为夜间口径', tone: 'text-slate-400' };
    }
    const [bh, bm] = latestRecord.bedtime.split(':').map(Number);
    const [th, tm] = userProfile.targetBedtime.split(':').map(Number);
    if (![bh, bm, th, tm].every(Number.isFinite)) return null;
    let diff = bh * 60 + bm - (th * 60 + tm);
    if (diff > 720) diff -= 1440;
    if (diff < -720) diff += 1440;
    if (diff === 0) return { target, text: '与目标一致', tone: 'text-emerald-400' };
    return diff > 0
      ? { target, text: `晚于目标 ${diff} 分钟`, tone: 'text-rose-400' }
      : { target, text: `早于目标 ${-diff} 分钟`, tone: theme.accentText };
  })();

  // 晨间自动提议或晚间准备入睡时行动槽前置；常规日间以 Oura 剧场大表盘作为视觉主角
  const prioritizeTracker = isEvening || proposalPresence || !latestRecord;
  const sectionOrder = prioritizeTracker
    ? { tracker: 1, sleep: 2, pond: 3, bento: 4, nap: 5 }
    : { sleep: 1, tracker: 2, pond: 3, bento: 4, nap: 5 };

  const enabledAlarms = (userProfile.alarms || []).filter((a) => a.enabled).length;
  const heroTitle =
    dayPhase === 'morning'
      ? '今日睡眠'
      : dayPhase === 'afternoon'
        ? '今日节律'
        : dayPhase === 'evening'
          ? '夜幕安眠'
          : '深夜守护';
  const todayDateLabel = phaseNow.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric', weekday: 'short' });
  const heroEyebrow = `极光睡眠 · ${todayDateLabel}`;

  return (
    <div className={`flex flex-col gap-3.5 pb-24 ${theme.textPrimary}`}>
      {/* 0. 单层 Editorial 顶栏 */}
      <PageHeader
        as="h1"
        eyebrow={heroEyebrow}
        title={heroTitle}
        rightSlot={
          <button
            type="button"
            onClick={onOpenManualLog}
            aria-label="快速补录"
            className="h-8 px-3 rounded-full bg-white/[0.06] hover:bg-white/[0.1] flex items-center gap-1.5 text-[12px] font-medium text-slate-200 hover:text-white active:scale-95 transition-transform transition-colors cursor-pointer"
          >
            <Plus className={`w-3.5 h-3.5 ${theme.accentText}`} />
            <span>补录</span>
          </button>
        }
      />

      {/* 1. Oura 剧场主舞台：居中大表盘 + 三联精简指标 + 放下手机前的一小时 */}
      <div style={{ order: sectionOrder.sleep }} className="space-y-3.5">
        {latestRecord ? (
          isEvening && !sleepExpanded ? (
            <div className={`rounded-[24px] p-4 ${theme.cardBg} border ${theme.cardBorder} surface-specular`}>
              <button
                type="button"
                onClick={() => setSleepExpanded(true)}
                aria-label="展开昨晚睡眠详情"
                className="w-full flex items-center gap-3.5 text-left cursor-pointer active:scale-[0.99] transition-transform"
              >
                <SleepDial
                  record={latestRecord}
                  scoreHex={scoreInfo.stroke}
                  scoreLabel={scoreInfo.label}
                  size={60}
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-white font-semibold text-[13px]">昨晚睡眠</span>
                    <span className="font-mono text-slate-400 text-[10px]">{latestRecord.date}</span>
                  </div>
                  <p className="font-display text-slate-200 text-[12px] mt-0.5 tabular-nums">
                    {formatDurationChinese(latestRecord.durationMinutes)} · {latestRecord.bedtime} – {latestRecord.wakeTime}
                  </p>
                </div>
                <ChevronDown className={`w-4 h-4 ${theme.accentText}`} />
              </button>
            </div>
          ) : (
            <div
              role="button"
              tabIndex={0}
              aria-label="查看最近一晚睡眠详情，跳转到趋势"
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onNavigateToTrends?.();
                }
              }}
              onClick={() => onNavigateToTrends?.()}
              className={`relative rounded-[28px] p-5 ${theme.cardBg} border ${theme.cardBorder} surface-specular overflow-hidden cursor-pointer hover:border-white/15 active:scale-[0.99] transition-transform transition-colors`}
              style={{
                backgroundImage: `radial-gradient(circle at 50% 34%, ${scoreInfo.stroke}1a 0%, transparent 66%)`,
              }}
            >
              {/* 顶部轻眉标 */}
              <div className="flex items-center justify-between text-[11px] mb-2">
                <span className="text-slate-300 font-medium flex items-center gap-1.5">
                  <span className={`w-1.5 h-1.5 rounded-full ${theme.dot}`} />
                  昨晚睡眠
                </span>
                <span className="flex items-center gap-1 font-mono text-slate-400">
                  <span>{latestRecord.date}</span>
                  <ChevronRight className={`w-3.5 h-3.5 ${theme.accentText}`} />
                </span>
              </div>

              {/* 居中超大睡眠仪表主舞台 */}
              <div className="flex justify-center py-2">
                <SleepDial
                  record={latestRecord}
                  scoreHex={scoreInfo.stroke}
                  scoreLabel={scoreInfo.label}
                  size={156}
                  variant="hero"
                />
              </div>

              {/* 三联极简核心指标条：§11.2 比例列宽避免 320px 窄屏截断入睡/醒来时间 */}
              <div className={`mt-3 pt-3.5 border-t ${theme.cardInnerBorder} grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,0.8fr)] gap-1.5 text-center`}>
                <div className="min-w-0">
                  <span className="text-[10px] font-medium text-slate-400 block">总睡眠时长</span>
                  <span className="text-[13px] sm:text-[14px] font-semibold font-display tabular-nums text-white mt-0.5 block whitespace-nowrap">
                    {formatDurationChinese(latestRecord.durationMinutes)}
                  </span>
                </div>
                <div className="min-w-0">
                  <span className="text-[10px] font-medium text-slate-400 block">入睡 / 醒来</span>
                  <span className="text-[12.5px] sm:text-[13px] font-medium font-display tabular-nums text-slate-100 mt-0.5 block whitespace-nowrap">
                    {latestRecord.bedtime}–{latestRecord.wakeTime}
                  </span>
                </div>
                <div className="min-w-0">
                  <span className="text-[10px] font-medium text-slate-400 block">睡眠效率</span>
                  <span className="text-[13px] sm:text-[14px] font-semibold font-display tabular-nums text-emerald-400 mt-0.5 block whitespace-nowrap">
                    {latestRecord.sleepEfficiency}%
                  </span>
                </div>
              </div>

              {targetCompare && (
                <div className="mt-3 flex items-center justify-between gap-2 text-[11px] px-1">
                  <span className="text-slate-400 font-mono">目标 {targetCompare.target}</span>
                  <span className={`font-medium ${targetCompare.tone}`}>{targetCompare.text}</span>
                </div>
              )}

              {latestRecord.dreamNotes && (
                <div className={`mt-3 pt-3 border-t ${theme.cardInnerBorder} text-[12px] text-slate-300 leading-relaxed`}>
                  <span className={`${theme.accentText} font-medium`}>梦境 · </span>
                  <span className="line-clamp-2 break-words">{latestRecord.dreamNotes}</span>
                </div>
              )}
            </div>
          )
        ) : (
          <EmptyState
            theme={theme}
            illustration="no-data"
            title="暂无睡眠记录"
            hint="点下方「晨起手动补录」记下第一晚"
          />
        )}

        {windDown && windDown.apps.length > 0 && (() => {
          const totalMin = windDown.apps.reduce((a, x) => a + x.minutes, 0);
          const wNeed = computeSleepNeed(
            records,
            Math.round(userProfile.targetDurationHours * 60),
            userProfile.chronotype ?? 'night',
          );
          const wDebt =
            wNeed.basis === 'personal'
              ? computeSleepDebt(records, wNeed.baselineMinutes, userProfile.chronotype ?? 'night')
              : null;
          const debtNudge =
            wDebt && wDebt.debtMinutes >= 60
              ? `近 7 晚欠下 ${formatDurationChinese(wDebt.debtMinutes)} 睡债——今晚建议提前 30 分钟放下手机。`
              : null;
          const hasPutDown = Number.isFinite(windDown.windowEnd) && windDown.windowEnd > 0;
          const putDown = hasPutDown ? new Date(windDown.windowEnd) : null;
          const hm = putDown
            ? `${String(putDown.getHours()).padStart(2, '0')}:${String(putDown.getMinutes()).padStart(2, '0')}`
            : null;
          return (
            <div
              className={`${theme.cardBg} rounded-[24px] p-4 border ${theme.cardBorder} surface-specular space-y-2.5`}
              data-testid="winddown-card"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Hourglass className={`w-3.5 h-3.5 ${theme.accentText}`} />
                  <h3 className="text-[13px] font-medium text-slate-200">放下手机前的一小时</h3>
                </div>
                {hm && <span className="text-[11px] text-slate-400 font-mono shrink-0">{hm} 放下</span>}
              </div>
              <div className="flex items-baseline gap-2">
                <span className={`text-[30px] leading-none font-medium font-display tabular-nums ${theme.accentText}`}>
                  {totalMin}
                </span>
                <span className="text-[12px] text-slate-400">分钟还在亮屏</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {windDown.apps.slice(0, 4).map((a) => (
                  <span
                    key={a.pkg}
                    className={`${theme.cardInnerBg} border ${theme.cardInnerBorder} rounded-full px-2.5 py-1 text-[11px] text-slate-200 font-medium`}
                  >
                    {a.label}
                    <span className={`ml-1 font-mono ${theme.accentText}`}>{a.minutes}m</span>
                  </span>
                ))}
              </div>
              {totalMin >= 55 && (
                <p className="text-[11px] text-amber-300 leading-relaxed">
                  放下前手机几乎没停过，入睡前留 20 分钟暗屏缓冲会更易入眠。
                </p>
              )}
              {debtNudge && (
                <p className={`text-[11px] ${theme.accentText} leading-relaxed`} data-testid="winddown-debt">
                  {debtNudge}
                </p>
              )}
            </div>
          );
        })()}
      </div>

      {/* 2. 一键就寝与自动记录提议 */}
      <div style={{ order: sectionOrder.tracker }} className="space-y-3">
        {onSaveRecord && (
          <OneTapSleepTracker
            onSaveRecord={onSaveRecord}
            startSignal={startSignal}
            onMonitoringStart={onMonitoringStart}
            theme={theme}
            targetDurationHours={userProfile.targetDurationHours}
            records={records}
            userProfile={userProfile}
            onOpenManualLogPrefilled={onOpenManualLogPrefilled}
            onUpdateProfile={onUpdateProfile}
            onProposalPresenceChange={setProposalPresence}
          />
        )}

        {autoRescue && (
          <button
            type="button"
            onClick={onOpenAutoCheck}
            aria-label="检查自动记录链路"
            className={`w-full ${theme.cardBg} rounded-[20px] px-4 py-3 border ${theme.cardBorder} surface-specular flex items-center justify-between gap-3 text-left cursor-pointer active:scale-[0.99] transition-transform`}
          >
            <span className="flex items-center gap-2 text-[12px] font-medium text-slate-200">
              <ShieldAlert className={`w-4 h-4 ${theme.accentText}`} />
              自动记录没出现？
            </span>
            <span className={`flex items-center gap-0.5 text-[12px] font-medium ${theme.accentText}`}>
              检查一下 <ChevronRight className="w-3.5 h-3.5" />
            </span>
          </button>
        )}
      </div>

      {/* 3. 低高度宽幅锦鲤氛围带 */}
      <div style={{ order: sectionOrder.pond }}>
        <PondCard
          theme={theme}
          records={records}
          userProfile={userProfile}
          celebrateSignal={celebrateSignal}
          streak={streak}
        />
      </div>

      {/* 4. 2 列紧凑 Bento 瓷砖网格 */}
      <div style={{ order: sectionOrder.bento }} className="grid grid-cols-2 gap-3">
        {onOpenCodex && (
          <BentoTile
            theme={theme}
            label="梦境漫游"
            onClick={onOpenCodex}
            ariaLabel="打开梦境旅行图鉴"
            showChevron
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[17px] leading-snug font-semibold font-display tabular-nums text-white">
                  {travel.currentEnergy}
                  <span className="text-[11px] font-normal text-slate-400"> / {TRIP_ENERGY_TARGET}</span>
                </div>
                <p className={`text-[11px] font-medium ${theme.accentText} mt-0.5`}>
                  图鉴 {travelProgress.unlockedCount}
                </p>
              </div>
              <MoonEnergy value={travel.currentEnergy} target={TRIP_ENERGY_TARGET} size={36} />
            </div>
          </BentoTile>
        )}

        <BentoTile
          theme={theme}
          icon={<Clock className="w-3.5 h-3.5 text-amber-300" />}
          label="作息目标"
          value={
            <span className="text-[13.5px] min-[360px]:text-[17px] tracking-tight">
              {userProfile.targetBedtime} – {userProfile.targetWakeTime}
            </span>
          }
          meta={enabledAlarms > 0 ? `${enabledAlarms} 个闹钟 · 调整与提醒` : `${userProfile.targetDurationHours}h · 调整与提醒`}
          onClick={() => pushSubpage('settings/schedule')}
          ariaLabel={`作息目标 ${userProfile.targetBedtime} – ${userProfile.targetWakeTime}，调整与提醒`}
          showChevron
        />

        <BentoTile
          theme={theme}
          icon={<Wind className="w-3.5 h-3.5" />}
          label="睡前仪式"
          value="呼吸与微课"
          meta="4-7-8 · 盒式"
          onClick={() => pushSubpage('intervention/wind-down')}
          showChevron
        />

        <BentoTile
          theme={theme}
          icon={<Music2 className="w-3.5 h-3.5" />}
          label="助眠音景"
          value="白噪音混音"
          meta="雨声 · 颂钵"
          onClick={() => setMixerOpen(true)}
          showChevron
        />

        <BentoTile
          theme={theme}
          icon={<Plus className="w-3.5 h-3.5" />}
          label="晨起手动补录"
          value="记录睡眠"
          meta="夜睡 / 小睡"
          onClick={onOpenManualLog}
          showChevron
        />

        <BentoTile
          theme={theme}
          icon={<Play className="w-3.5 h-3.5 fill-current" />}
          label="床头夜钟伴眠"
          value="极暗夜钟"
          meta="防烧屏守护"
          onClick={onOpenActiveSleep}
          showChevron
        />

        {/* 精简通栏音乐伴听条：保持上方 2×3 瓷砖严格对称，一键直达收藏播控与歌单导入 */}
        <div
          className={`col-span-2 ${theme.cardBg} rounded-[20px] px-4 py-3 border ${theme.cardBorder} surface-specular flex items-center justify-between gap-3`}
          data-testid="today-music-shortcut"
        >
          <button
            type="button"
            onClick={() => {
              tapTick();
              pushSubpage('settings/music');
            }}
            aria-label="打开睡前歌单与音乐库"
            className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
          >
            <div
              className={`w-9 h-9 rounded-2xl ${theme.cardInnerBg} border ${theme.cardInnerBorder} ${theme.accentText} flex items-center justify-center shrink-0`}
            >
              <ListMusic className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-[13px] font-semibold text-white">睡前歌单伴听</span>
                {musicFavCount > 0 && (
                  <span className={`text-[10.5px] font-mono ${theme.accentText}`}>{musicFavCount} 首</span>
                )}
              </div>
              <p className={`text-[11.5px] ${theme.textMuted} truncate mt-0.5`}>
                {musicTrack && musicPlaying
                  ? `正在播放：${musicTrack.title}${
                      musicTimerEndAt && musicTimerEndAt > phaseNow.getTime()
                        ? ` · ${Math.max(1, Math.ceil((musicTimerEndAt - phaseNow.getTime()) / 60000))}分后停`
                        : ''
                    }`
                  : musicFavCount > 0
                    ? '自动 30 分渐弱淡出 · 点左侧管理'
                    : '导入 QQ / 网易云歌单或自定义音源'}
              </p>
            </div>
          </button>

          {musicPlaying || musicFavCount > 0 ? (
            <button
              type="button"
              onClick={() => {
                tapTick();
                void import('../../extensions/music/musicController').then(async (m) => {
                  if (musicPlaying) {
                    await m.togglePlayPause();
                  } else {
                    const started = await m.playFavoritePlaylist();
                    const curSt = musicStore.getState();
                    const curTimer = curSt.sleepTimerEndAt;
                    if (started && !curSt.sleepTimerStopAfterTrack && (!curTimer || curTimer <= Date.now())) {
                      await m.setMusicSleepTimer(30);
                    }
                  }
                });
              }}
              aria-label={musicPlaying ? '暂停睡前歌单' : '一键播放收藏歌单'}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11.5px] font-semibold shrink-0 active:scale-95 transition-transform cursor-pointer ${
                musicPlaying
                  ? `${theme.cardInnerBg} border ${theme.accentBorder} ${theme.accentText}`
                  : `${theme.accentBg} ${theme.accentFg}`
              }`}
            >
              {musicPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
              <span>{musicPlaying ? '暂停' : '播收藏'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                tapTick();
                pushSubpage('settings/music');
              }}
              className={`inline-flex items-center gap-0.5 text-[11.5px] font-medium ${theme.accentText} shrink-0 cursor-pointer`}
            >
              <span>去导入</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* 5. 当天小睡紧凑条（零 Emoji） */}
      {todayNaps.length > 0 && (
        <div style={{ order: sectionOrder.nap }}>
          <div className={`${theme.cardBg} rounded-[20px] px-4 py-3 border ${theme.cardBorder} surface-specular flex items-center gap-2.5 text-[12px]`}>
            <MoonStar className={`w-4 h-4 ${theme.accentText} shrink-0`} />
            <span className="font-medium text-white">
              今天已小睡 {todayNaps.length} 次 · 共{' '}
              {Math.floor(todayNaps.reduce((a, r) => a + r.durationMinutes, 0) / 60) > 0
                ? `${Math.floor(todayNaps.reduce((a, r) => a + r.durationMinutes, 0) / 60)} 小时 `
                : ''}
              {todayNaps.reduce((a, r) => a + r.durationMinutes, 0) % 60} 分
            </span>
            <span className="text-[11px] text-slate-400 ml-auto">不计入规律度</span>
          </div>
        </div>
      )}

      {mixerOpen && (
        <Suspense fallback={null}>
          <SoundscapePlayer theme={theme} onClose={() => setMixerOpen(false)} />
        </Suspense>
      )}
    </div>
  );
};

export const TodayTab = React.memo(TodayTabInner);
