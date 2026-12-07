import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DownloadCloud,
  Fish,
  LayoutGrid,
  Moon,
  MousePointerClick,
  Music2,
  Palette,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import type { CustomAIConfig } from '../shared/types/sleep';
import { APP_THEMES } from '../shared/theme/themeStyles';
import { getCurrentTheme, updateProfile, useProfileStore } from '../shared/store/profileStore';
import { useSleepStore } from '../features/sleep/store/sleepStore';
import { pushSubpage, useUIStore, type SubpageId } from '../shared/store/uiStore';
import { CustomAISettingsModal } from '../features/coach/CustomAISettingsModal';
import { isPetEnabled, isPetNative, syncPetEnabledFromNative } from '../features/pet/utils/petOverlay';
import { isNativePlatform } from '../features/sleep/utils/nativeAlarmScheduler';
import { getAdSkipStatus, type AdSkipStatus } from '../features/extensions/ad-skip/adSkip';
import { useMusicStore } from '../features/extensions/music/musicStore';
import { subscribeAppResume } from '../shared/utils/appResume';
import { tapTick } from '../shared/utils/haptics';
import { GroupedList, GroupedRow, PageHeader } from '../shared/ui';

const CHRONOTYPE_LABEL: Record<string, string> = {
  night: '夜间为主',
  day: '白天为主',
  irregular: '不规律',
};

function readLastBackupAt(): number {
  try {
    return Number(localStorage.getItem('somnacare_last_backup_at')) || 0;
  } catch {
    return 0;
  }
}

const SettingsTabInner: React.FC = () => {
  const userProfile = useProfileStore((s) => s.profile);
  const recordCount = useSleepStore((s) => s.records.length);
  const musicSourcesCount = useMusicStore((s) => s.sources.length);
  const musicFavCount = useMusicStore((s) => s.favorites.length);
  const musicTrackTitle = useMusicStore((s) => s.currentTrack?.title ?? null);
  const musicPlaying = useMusicStore((s) => s.status === 'playing');
  const activeTab = useUIStore((s) => s.activeTab);
  const subpageDepth = useUIStore((s) => s.subpageStack.length);
  const theme = getCurrentTheme(userProfile);

  const [isAIConfigOpen, setIsAIConfigOpen] = useState(false);
  const [adSkip, setAdSkip] = useState<AdSkipStatus | null>(null);
  const [petEnabled, setPetEnabled] = useState<boolean>(() => isPetEnabled());
  const [lastBackupAt, setLastBackupAt] = useState<number>(() => readLastBackupAt());
  const refreshSeqRef = useRef(0);
  const native = isNativePlatform();
  const petNative = isPetNative();

  const refreshBadges = useCallback(() => {
    const seq = ++refreshSeqRef.current;
    setLastBackupAt(readLastBackupAt());
    setPetEnabled(isPetEnabled());
    if (petNative) {
      void syncPetEnabledFromNative()
        .then((enabled) => {
          if (refreshSeqRef.current === seq) setPetEnabled(enabled);
        })
        .catch(() => {
          /* ignore */
        });
    }
    if (native) {
      void getAdSkipStatus()
        .then((status) => {
          if (refreshSeqRef.current === seq) setAdSkip(status);
        })
        .catch(() => {
          /* ignore */
        });
    }
  }, [native, petNative]);

  // 切回偏好 Tab、子页返回（subpageDepth 归零）与 App 回前台时实时刷新徽章
  useEffect(() => {
    if (activeTab === 'settings' && subpageDepth === 0) {
      refreshBadges();
    }
  }, [activeTab, subpageDepth, refreshBadges]);

  useEffect(() => subscribeAppResume(refreshBadges), [refreshBadges]);

  const activeThemeName =
    APP_THEMES[(userProfile.themeColor || 'midnight') as keyof typeof APP_THEMES]?.name ?? '极光午夜';
  const enabledAlarms = (userProfile.alarms || []).filter((a) => a.enabled).length;
  const chronotypeText = CHRONOTYPE_LABEL[userProfile.chronotype ?? 'night'] ?? '夜间为主';

  const petStatus = !petNative ? 'APK 可用' : petEnabled ? '已开启' : '已关闭';

  const backupDays = lastBackupAt ? Math.floor((Date.now() - lastBackupAt) / 86400000) : null;
  const backupWarn = backupDays === null ? recordCount >= 7 : backupDays > 30;
  const backupSummary = `${recordCount} 条 · ${
    backupDays === null ? '未备份' : backupDays === 0 ? '今天已备份' : `${backupDays} 天前`
  }`;

  const adSkipSummary = !native
    ? 'APK 可用'
    : !adSkip
      ? '读取中…'
      : adSkip.enabled
        ? adSkip.serviceEnabled
          ? `已跳过 ${adSkip.hits} 次`
          : '待授权'
        : '已关闭';

  const musicSummary =
    musicPlaying && musicTrackTitle
      ? `播放中 · ${musicTrackTitle}`
      : musicSourcesCount > 0 || musicFavCount > 0
        ? `${musicSourcesCount} 音源 · ${musicFavCount} 收藏`
        : '自定义音源';

  const aiModelLabel =
    userProfile.aiConfig?.provider === 'deepseek'
      ? userProfile.aiConfig.deepseekApiKey
        ? `DeepSeek (${userProfile.aiConfig.deepseekModel || 'deepseek-flash'})`
        : '本地规则引擎'
      : userProfile.aiConfig?.provider === 'custom_openai'
        ? userProfile.aiConfig.customApiKey && userProfile.aiConfig.customBaseUrl
          ? '自建 API'
          : '本地规则引擎'
        : '本地规则引擎';

  const openPage = (id: SubpageId) => {
    pushSubpage(id);
  };

  return (
    <div className={`space-y-4 pb-28 ${theme.textPrimary}`}>
      <PageHeader eyebrow="100% 离线优先" title="偏好" />

      {/* 1. 外观与作息 */}
      <GroupedList theme={theme} label="外观与作息">
        <GroupedRow
          theme={theme}
          icon={<Palette className="w-4 h-4" />}
          title="界面主题"
          value={activeThemeName}
          onClick={() => openPage('settings/appearance')}
        />
        <GroupedRow
          theme={theme}
          icon={<Moon className="w-4 h-4" />}
          title="我的作息与闹钟"
          value={`${chronotypeText} · ${enabledAlarms} 个闹钟`}
          onClick={() => openPage('settings/schedule')}
        />
        <GroupedRow
          theme={theme}
          icon={<LayoutGrid className="w-4 h-4" />}
          title="桌面小组件"
          value="4 款组件"
          onClick={() => openPage('settings/widgets')}
        />
      </GroupedList>

      {/* 2. 智能与扩展 */}
      <GroupedList theme={theme} label="智能与扩展">
        <GroupedRow
          theme={theme}
          icon={<Sliders className="w-4 h-4" />}
          title="AI 顾问"
          subtitle={aiModelLabel}
          rightSlot={
            <button
              type="button"
              onClick={() => {
                tapTick(6);
                setIsAIConfigOpen(true);
              }}
              className={`px-3 py-1.5 rounded-full ${theme.accentBg} ${theme.accentFg} font-semibold text-[11px] active:scale-95 transition-transform cursor-pointer whitespace-nowrap`}
            >
              配置与探查
            </button>
          }
          hideChevron
        />
        <GroupedRow
          theme={theme}
          icon={<Fish className="w-4 h-4" />}
          title="大肥鱼桌宠"
          value={petStatus}
          onClick={() => openPage('settings/pet')}
        />
        <GroupedRow
          theme={theme}
          icon={<MousePointerClick className="w-4 h-4" />}
          title="摇一摇广告跳过"
          value={adSkipSummary}
          onClick={() => openPage('settings/extensions')}
        />
        <GroupedRow
          theme={theme}
          icon={<Music2 className="w-4 h-4" />}
          title="自由音乐"
          value={musicSummary}
          onClick={() => openPage('settings/music')}
        />
      </GroupedList>

      {/* 3. 数据与系统 */}
      <GroupedList theme={theme} label="数据与系统">
        <GroupedRow
          theme={theme}
          icon={<DownloadCloud className="w-4 h-4" />}
          title="检查新版本"
          value="在线更新"
          onClick={() => openPage('settings/data')}
        />
        <GroupedRow
          theme={theme}
          icon={<ShieldCheck className="w-4 h-4" />}
          title="数据备份与诊断"
          value={backupWarn ? `${backupSummary} · 建议备份` : backupSummary}
          valueWarn={backupWarn}
          onClick={() => openPage('settings/data')}
        />
      </GroupedList>

      <CustomAISettingsModal
        isOpen={isAIConfigOpen}
        onClose={() => setIsAIConfigOpen(false)}
        config={userProfile.aiConfig || { provider: 'deepseek' }}
        onSaveConfig={(cfg: CustomAIConfig) => updateProfile({ aiConfig: cfg })}
        theme={theme}
      />
    </div>
  );
};

export const SettingsTab = React.memo(SettingsTabInner);
