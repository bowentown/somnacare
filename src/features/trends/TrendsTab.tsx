import React, { useEffect, useState } from 'react';
import { CalendarDays, History, Smartphone, Stethoscope } from 'lucide-react';
import { getCurrentTheme, updateProfile, useProfileStore } from '../../shared/store/profileStore';
import { deleteSleepRecord, useSleepStore } from '../sleep/store/sleepStore';
import {
  clearTrendsDetailRecordId,
  clearTrendsFocusDate,
  openEditRecordModal,
  pushSubpage,
  useUIStore,
} from '../../shared/store/uiStore';
import { tapTick } from '../../shared/utils/haptics';
import { napsOnly, nightsOnly } from '../sleep/utils/recordFilter';
import { isNativePlatform } from '../sleep/utils/nativeAlarmScheduler';
import { GroupedList, GroupedRow, PageHeader } from '../../shared/ui';
import { ShareCardModal } from './ShareCardModal';
import { ClinicalSummaryModal } from './ClinicalSummaryModal';
import { SleepRecordDetailSheet } from './SleepRecordDetailSheet';
import { TrendsChartsSection } from './TrendsChartsSection';
import { TrendsSummarySection } from './TrendsSummarySection';

/**
 * 趋势主屏（Oura / Linear 精密数据布局）：
 * Editorial 大标题 + 近 7 晚核心图表 + 近期睡眠小结（大均分与 2×2 Bento 指标格）+ 无框分组目录。
 */
const TrendsTabInner: React.FC = () => {
  const records = useSleepStore((s) => s.records);
  const userProfile = useProfileStore((s) => s.profile);
  const theme = getCurrentTheme(userProfile);
  const chronotype = userProfile.chronotype ?? 'night';
  const native = isNativePlatform();

  const [focusDate, setFocusDate] = useState<string | null>(null);
  const [detailRecordId, setDetailRecordId] = useState<string | null>(null);
  const pendingFocusDate = useUIStore((s) => s.trendsFocusDate);
  const pendingDetailRecordId = useUIStore((s) => s.trendsDetailRecordId);
  useEffect(() => {
    if (!pendingFocusDate) return;
    setFocusDate(pendingFocusDate);
    clearTrendsFocusDate();
  }, [pendingFocusDate]);
  useEffect(() => {
    if (!pendingDetailRecordId) return;
    setDetailRecordId(pendingDetailRecordId);
    clearTrendsDetailRecordId();
  }, [pendingDetailRecordId]);
  const [showShare, setShowShare] = useState(false);
  const [showClinical, setShowClinical] = useState(false);

  const detailRecord = detailRecordId
    ? records.find((r) => r.id === detailRecordId) ?? null
    : null;
  const nightCount = nightsOnly(records).length;
  const napCount = napsOnly(records).length;

  return (
    <div className={`space-y-4 pb-28 ${theme.textPrimary}`}>
      <PageHeader
        eyebrow={nightCount > 0 ? `已记录 ${nightCount} 晚夜睡` : '睡眠与节律洞察'}
        title="趋势"
      />

      <TrendsChartsSection
        records={records}
        theme={theme}
        focusDate={focusDate}
        onFocusDate={setFocusDate}
        targetBedtime={userProfile.targetBedtime}
        targetWakeTime={userProfile.targetWakeTime}
      />

      <TrendsSummarySection
        records={records}
        theme={theme}
        chronotype={chronotype}
        targetBedtime={userProfile.targetBedtime}
        targetWakeTime={userProfile.targetWakeTime}
        targetDurationHours={userProfile.targetDurationHours}
        onUpdateProfile={updateProfile}
        onOpenShare={() => setShowShare(true)}
      />

      {/* 无框分组目录：苹果级文案减法，仅留标题与右侧实时状态 */}
      <GroupedList theme={theme} label="明细与报告">
        <GroupedRow
          theme={theme}
          icon={<History className="w-4 h-4" />}
          title="历史记录"
          value={`${nightCount} 夜${napCount > 0 ? ` · ${napCount} 小睡` : ''}`}
          onClick={() => pushSubpage('trends/history')}
        />
        <GroupedRow
          theme={theme}
          icon={<CalendarDays className="w-4 h-4" />}
          title="睡眠日历"
          value="月视图"
          onClick={() => pushSubpage('trends/calendar')}
        />
        {native && (
          <GroupedRow
            theme={theme}
            icon={<Smartphone className="w-4 h-4" />}
            title="手机使用对照"
            value="仅存本机"
            onClick={() => pushSubpage('trends/usage')}
          />
        )}
        <GroupedRow
          theme={theme}
          icon={<Stethoscope className="w-4 h-4" />}
          title="就诊摘要"
          value="导出图片"
          ariaLabel="生成就诊摘要"
          onClick={() => {
            tapTick();
            setShowClinical(true);
          }}
        />
      </GroupedList>

      <ShareCardModal
        open={showShare}
        onClose={() => setShowShare(false)}
        records={records}
        theme={theme}
      />
      <ClinicalSummaryModal
        open={showClinical}
        onClose={() => setShowClinical(false)}
        records={records}
        theme={theme}
      />
      <SleepRecordDetailSheet
        record={detailRecord}
        theme={theme}
        onClose={() => setDetailRecordId(null)}
        onEdit={openEditRecordModal}
        onDelete={deleteSleepRecord}
      />
    </div>
  );
};

export const TrendsTab = React.memo(TrendsTabInner);
