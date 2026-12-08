import React, { Suspense, lazy, useEffect, useState } from 'react';
import { DEFAULT_EYE_CARE } from '../shared/types/sleep';
import { getCurrentTheme, profileStore, updateProfile, useProfileStore } from '../shared/store/profileStore';
import { hydrateSleepStore, useSleepStore } from '../features/sleep/store/sleepStore';
import {
  openActiveSleepModal,
  setActiveTab,
  showToast,
  uiStore,
  useUIStore,
} from '../shared/store/uiStore';
import { TodayTab } from '../features/sleep/components/TodayTab';
import { BottomNavBar } from '../shared/ui/BottomNavBar';
import { LaunchSplash } from '../shared/ui/LaunchSplash';
import { PaneErrorBoundary } from '../shared/ui/PaneErrorBoundary';
import { hasRecoverableActiveSleepSession } from '../features/sleep/utils/activeSleepSession';
import { SubpageHost } from './SubpageHost';
import { AppOverlays } from './AppOverlays';
import { MiniMusicBar } from '../features/extensions/music/MiniMusicBar';
import { TAB_ORDER, useTabSwipe } from './hooks/useTabSwipe';
import {
  useAdSkipSystemGuardToast,
  useAndroidBackButton,
  useBedtimeNativeSync,
  useBedtimeReminderWatch,
  usePetTabLaunch,
  useResumeUsageRefresh,
  useStartupAlarmSync,
  useTimezoneAlarmResync,
} from './hooks/useAppWatchers';
import { isNativePlatform } from '../features/sleep/utils/nativeAlarmScheduler';
import { syncRecallNotify } from '../features/sleep/utils/careNotifications';
import { initProposalNotify } from '../features/sleep/utils/proposalNotify';
import { applyEyeCare, syncEyeCareFromNative } from '../features/eyecare/utils/eyeCare';
import { syncWidgetsDebounced } from '../features/widgets/syncWidgets';
import { subscribeAppResume } from '../shared/utils/appResume';
import { registerMainStage } from '../shared/utils/subpageParallax';
import { getAmbientSkySpec } from '../shared/utils/ambientLight';
import { isStoragePersistFrozen } from '../shared/storage/persistGuard';

// 非首屏分区与仅首次启动展示的引导页统一按需懒加载，压低首包体积与冷启动解析开销
const OnboardingCard = lazy(() =>
  import('../features/sleep/components/OnboardingCard').then((m) => ({ default: m.OnboardingCard })),
);
const TrendsTab = lazy(() => import('../features/trends/TrendsTab').then((m) => ({ default: m.TrendsTab })));
const CoachTab = lazy(() => import('../features/coach/CoachTab').then((m) => ({ default: m.CoachTab })));
const EyeCareTab = lazy(() => import('../features/eyecare/EyeCareTab').then((m) => ({ default: m.EyeCareTab })));
const SettingsTab = lazy(() => import('../settings/SettingsTab').then((m) => ({ default: m.SettingsTab })));

const PANE_LABELS: Record<string, string> = {
  today: '睡眠',
  trends: '趋势',
  coach: 'AI 顾问',
  eyecare: '护眼',
  settings: '偏好',
};

export const App: React.FC = () => {
  const userProfile = useProfileStore((s) => s.profile);
  const currentTheme = getCurrentTheme(userProfile);

  const records = useSleepStore((s) => s.records);
  const hydrated = useSleepStore((s) => s.hydrated);

  const activeTab = useUIStore((s) => s.activeTab);
  const chatTyping = useUIStore((s) => s.chatTyping);
  const bedtimeReminder = useUIStore((s) => s.bedtimeReminder);
  const hasSubpage = useUIStore((s) => s.subpageStack.length > 0);
  const activeSleepOpen = useUIStore((s) => s.activeSleepOpen);
  const sleepStartSignal = useUIStore((s) => s.sleepStartSignal);

  const [firstFrameReady, setFirstFrameReady] = useState(false);
  const [ambientHour, setAmbientHour] = useState(() => new Date().getHours());
  const [onboardingOpen, setOnboardingOpen] = useState(() => {
    try {
      if (localStorage.getItem('somnacare_onboarded_v1') === '1') return false;
      if (sessionStorage.getItem('somnacare_onboarded_v1') === '1') return false;
      return true;
    } catch {
      return false;
    }
  });

  // 首帧就绪（双 rAF）+ 恢复未结束监测 + 二段式数据补水
  useEffect(() => {
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setFirstFrameReady(true));
    });
    if (hasRecoverableActiveSleepSession()) openActiveSleepModal();
    void hydrateSleepStore();
    initProposalNotify();
    const hourTimer = window.setInterval(() => setAmbientHour(new Date().getHours()), 60_000);
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
      window.clearInterval(hourTimer);
    };
  }, []);

  // 一次性旧版午睡覆盖存量体检提示
  useEffect(() => {
    if (!hydrated) return;
    try {
      if (localStorage.getItem('somnacare_nap_overwrite_notice_shown')) return;
      const suspect = records.filter(
        (r) =>
          r.durationMinutes < 180 &&
          (() => {
            const h = parseInt(r.bedtime.split(':')[0], 10);
            return h >= 10 && h < 20;
          })(),
      );
      localStorage.setItem('somnacare_nap_overwrite_notice_shown', '1');
      if (suspect.length > 0) {
        showToast(`发现 ${suspect.length} 条记录像白天小睡。若你的夜间记录曾消失过，可能是被它覆盖了——新版本已修复，可手动补回`);
      }
    } catch {
      /* ignore */
    }
  }, [hydrated, records]);

  // 主题类名挂到 <html> 以便 portal 弹窗共享主题规则
  useEffect(() => {
    const root = document.documentElement;
    const cls = `theme-${userProfile.themeColor || 'midnight'}`;
    root.classList.remove('theme-midnight', 'theme-pure_dark', 'theme-warm_amber', 'theme-serene_blue');
    root.classList.add(cls);
    return () => root.classList.remove(cls);
  }, [userProfile.themeColor]);

  // 原生服务与系统守护副作用
  useStartupAlarmSync(userProfile, updateProfile);
  useTimezoneAlarmResync(userProfile.alarms);
  usePetTabLaunch(TAB_ORDER, setActiveTab);
  useAndroidBackButton();
  useAdSkipSystemGuardToast();
  useResumeUsageRefresh(userProfile?.chronotype ?? 'night');
  useBedtimeReminderWatch(
    userProfile.targetBedtime,
    userProfile.bedtimeReminderEnabled,
    bedtimeReminder,
    (phase) => uiStore.setState({ bedtimeReminder: phase }),
  );
  useBedtimeNativeSync(
    userProfile.targetBedtime,
    userProfile.bedtimeReminderEnabled,
    () => {
      try {
        if (localStorage.getItem('somnacare_bedtime_start')) return;
        const now = Date.now();
        localStorage.setItem('somnacare_bedtime_start', String(now));
        uiStore.setState({ sleepStartSignal: now });
        setActiveTab('today');
        showToast('晚安，已进入伴眠监测');
      } catch {
        /* ignore */
      }
    },
  );

  // 仅订阅桌宠相关字段 + 300ms 防抖；按需动态载入桌宠文案/LLM 模块，避免千行代码落入首屏主包
  const aiCfg = userProfile.aiConfig;
  useEffect(
    () => {
      // F26 延伸：未水合完成前不以空数组向原生桌宠推送错误状态
      if (!hydrated || isStoragePersistFrozen()) return;
      let cancelled = false;
      let cancelDebounce: (() => void) | undefined;
      void import('../features/pet/utils/petOverlay').then((m) => {
        if (cancelled || isStoragePersistFrozen()) return;
        cancelDebounce = m.syncPetDebounced(records, userProfile, 300);
      });
      return () => {
        cancelled = true;
        cancelDebounce?.();
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      hydrated,
      records,
      userProfile.targetBedtime,
      userProfile.targetWakeTime,
      aiCfg?.provider,
      aiCfg?.deepseekModel,
      aiCfg?.deepseekApiKey,
      aiCfg?.customModelName,
      aiCfg?.customApiKey,
      aiCfg?.customBaseUrl,
      aiCfg?.systemPersona,
    ],
  );
  useEffect(
    () => {
      if (!hydrated || isStoragePersistFrozen()) return;
      return syncWidgetsDebounced(records, userProfile);
    },
    // 当睡眠监测开启/结束或开始信号变化时同步刷新桌面小组件实时监测态
    [hydrated, records, userProfile, activeSleepOpen, sleepStartSignal],
  );
  useEffect(() => {
    // F26：冷启动未水合前绝不用空数组触发 syncRecallNotify，防止清除本周召回去重标记导致同周重复排程
    if (!hydrated || isStoragePersistFrozen()) return;
    void syncRecallNotify(records);
  }, [hydrated, records]);

  // 原生端先完成首次双向状态对齐再派发 applyEyeCare，防止冷启动覆盖外部磁贴关闭态或极暗夜读
  const [eyeCareSynced, setEyeCareSynced] = useState(() => !isNativePlatform());

  // 切回前台时反向对齐原生护眼与桌宠的真实开关态（磁贴/通知栏/小组件外部切换即时同步回 UI）
  useEffect(() => {
    if (!isNativePlatform()) return;
    let alive = true;
    let syncSeq = 0;
    const syncNativeStates = () => {
      if (isStoragePersistFrozen()) return;
      const mySeq = ++syncSeq;
      const latestEye = profileStore.getState().profile.eyeCare ?? DEFAULT_EYE_CARE;
      void syncEyeCareFromNative(latestEye, (nextEnabled) => {
        if (!alive || mySeq !== syncSeq || isStoragePersistFrozen()) return;
        updateProfile((prev) => ({
          eyeCare: { ...(prev.eyeCare ?? DEFAULT_EYE_CARE), enabled: nextEnabled },
        }));
      }).finally(() => {
        if (alive && mySeq === syncSeq) setEyeCareSynced(true);
      });
      void import('../features/pet/utils/petOverlay').then((m) => {
        if (!alive || mySeq !== syncSeq || isStoragePersistFrozen()) return;
        return m.syncPetEnabledFromNative();
      });
    };
    syncNativeStates();
    const unsub = subscribeAppResume(syncNativeStates);
    return () => {
      alive = false;
      unsub();
    };
  }, []);

  // 单一权威护眼同步：补齐 auto/autoStart/autoEnd/autoAvoidMedia 依赖，仅在定时/日变开启时才建 60s 定时器
  const eyeCareCfg = userProfile.eyeCare ?? DEFAULT_EYE_CARE;
  useEffect(() => {
    if (!eyeCareSynced) return;
    void applyEyeCare(eyeCareCfg);
    if (!eyeCareCfg.enabled || (!eyeCareCfg.scheduleEnabled && !eyeCareCfg.auto)) return;
    const t = setInterval(() => void applyEyeCare(eyeCareCfg), 60_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    eyeCareSynced,
    eyeCareCfg.enabled,
    eyeCareCfg.scheduleEnabled,
    eyeCareCfg.start,
    eyeCareCfg.end,
    eyeCareCfg.auto,
    eyeCareCfg.autoStart,
    eyeCareCfg.autoEnd,
    eyeCareCfg.warmColor,
    eyeCareCfg.warmStrength,
    eyeCareCfg.dimStrength,
    eyeCareCfg.autoAvoidMedia,
  ]);

  const { trackRef, mountedPanes } = useTabSwipe(activeTab, hydrated);

  const finishOnboarding = () => {
    try { localStorage.setItem('somnacare_onboarded_v1', '1'); } catch {
      try { sessionStorage.setItem('somnacare_onboarded_v1', '1'); } catch { /* ignore */ }
    }
    setOnboardingOpen(false);
  };

  const ambientOn = userProfile.ambientLightEnabled !== false;
  const ambientSky = getAmbientSkySpec(ambientHour, currentTheme.id);

  return (
    <div
      className={`app-shell w-full theme-${currentTheme.id} ${currentTheme.pageBg} ${currentTheme.textPrimary} ${currentTheme.selectionBg} relative flex flex-col overflow-hidden transition-colors duration-300`}
    >
      {/* 主题和谐轻量化顶部环境光（v1.46.2：彻底移除 64px blur-3xl 高斯模糊与全屏过绘，关闭时零渐变渲染） */}
      <div
        aria-hidden="true"
        data-ambient-active={ambientOn ? ambientSky.id : 'off'}
        className="ambient-tint pointer-events-none fixed top-0 left-0 right-0 h-72 z-[1]"
        style={ambientOn ? { backgroundImage: ambientSky.topGlow } : undefined}
      />
      {ambientOn && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-0 right-0 h-44 overflow-hidden"
        >
          <div
            className="absolute -top-20 left-[-10%] w-[120%] h-48 opacity-[0.28] animate-aurora-drift will-change-transform"
            style={{ backgroundImage: ambientSky.topGlow }}
          />
        </div>
      )}

      <LaunchSplash theme={currentTheme} ready={firstFrameReady} />
      {onboardingOpen && (
        <Suspense fallback={null}>
          <OnboardingCard theme={currentTheme} allowAutoRecordStep={isNativePlatform()} onFinish={finishOnboarding} />
        </Suspense>
      )}

      {/* 主舞台：五分区跟手滑动轨道 + 纤细悬浮 Dock（二级页推入/右滑拖回时同步 -16% 景深视差，零重渲染） */}
      <div ref={registerMainStage} className="relative z-[2] w-full flex-1 flex flex-col min-h-0">
        <div
          aria-hidden={hasSubpage || undefined}
          inert={hasSubpage || undefined}
          className="w-full flex-1 max-w-lg mx-auto flex flex-col min-h-0"
        >
          {hydrated && (
            <main className="flex-1 min-h-0 overflow-hidden pt-safe">
              <div ref={trackRef} className="flex h-full swipe-track" style={{ width: `${TAB_ORDER.length * 100}%` }}>
                {TAB_ORDER.map((id) => {
                  const isActivePane = id === activeTab;
                  return (
                    <div
                      key={id}
                      aria-hidden={!isActivePane || undefined}
                      inert={!isActivePane || undefined}
                      className="h-full overflow-y-auto no-scrollbar swipe-pane"
                      style={{ width: `${100 / TAB_ORDER.length}%` }}
                    >
                      <div className="px-4 pt-3 pb-4 space-y-4 min-h-full flex flex-col">
                        {mountedPanes.has(id) && (
                          <PaneErrorBoundary label={PANE_LABELS[id] ?? id}>
                            <Suspense fallback={<PaneSkeleton />}>
                              {id === 'today' && <TodayTab />}
                              {id === 'trends' && <TrendsTab />}
                              {id === 'coach' && <CoachTab />}
                              {id === 'eyecare' && <EyeCareTab />}
                              {id === 'settings' && <SettingsTab />}
                            </Suspense>
                          </PaneErrorBoundary>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </main>
          )}
        </div>

        {/* 底栏随主舞台一起退让视差：子页打开时保持挂载不闪消失，仅隐藏交互与无障碍树 */}
        {!chatTyping && (
          <BottomNavBar
            activeTab={activeTab}
            onChangeTab={setActiveTab}
            theme={currentTheme}
            hidden={hasSubpage}
          />
        )}
      </div>

      {/* 二级子页栈（z-[60] 覆盖在主舞台上方）+ 全局迷你音乐胶囊 + 全局弹窗与状态条 */}
      <SubpageHost />
      <MiniMusicBar theme={currentTheme} hidden={chatTyping || activeSleepOpen} />
      <AppOverlays />
    </div>
  );
};

const PaneSkeleton: React.FC = () => (
  <div className="space-y-3" aria-hidden>
    {[0, 1, 2].map((i) => (
      <div key={i} className="rounded-[24px] border border-white/[0.06] bg-white/[0.03] p-5">
        <div className="h-3 w-24 rounded-full bg-white/[0.08]" />
        <div className="mt-3 h-24 rounded-2xl bg-white/[0.04]" />
      </div>
    ))}
  </div>
);

export default App;
