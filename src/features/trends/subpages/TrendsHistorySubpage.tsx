import React, { useMemo, useState } from 'react';
import { SubpageShell } from '../../../shared/ui/SubpageShell';
import { getCurrentTheme, useProfileStore } from '../../../shared/store/profileStore';
import { deleteSleepRecord, useSleepStore } from '../../sleep/store/sleepStore';
import {
  openEditRecordModal,
  openTrendsForDate,
  setTrendsFocusDate,
} from '../../../shared/store/uiStore';
import { napsOnly, nightsOnly } from '../../sleep/utils/recordFilter';
import { TrendsHistoryList } from '../TrendsHistoryList';
import { SleepRecordDetailSheet } from '../SleepRecordDetailSheet';

export const TrendsHistorySubpage: React.FC = () => {
  const userProfile = useProfileStore((s) => s.profile);
  const records = useSleepStore((s) => s.records);
  const theme = getCurrentTheme(userProfile);
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);

  const selectedRecord = useMemo(
    () => (selectedRecordId ? records.find((r) => r.id === selectedRecordId) ?? null : null),
    [records, selectedRecordId],
  );
  const recent7NightIds = useMemo(
    () => new Set(nightsOnly(records).slice(0, 7).map((r) => r.id)),
    [records],
  );

  return (
    <SubpageShell
      title="历史记录"
      subtitle={`共 ${nightsOnly(records).length} 晚夜睡 · ${napsOnly(records).length} 次小睡`}
      theme={theme}
    >
      <TrendsHistoryList
        records={records}
        theme={theme}
        focusDate={selectedRecord?.date ?? null}
        selectedRecordId={selectedRecordId}
        onFocusDate={(d) => setTrendsFocusDate(d)}
        onSelectRecord={(r) => {
          // F05：点按任意记录打开完整详情抽屉；若为近 7 晚夜睡同时同步底层趋势月晷焦点
          setSelectedRecordId(r.id);
          if (r.kind !== 'nap' && recent7NightIds.has(r.id)) {
            setTrendsFocusDate(r.date);
          }
        }}
        onEditRecord={openEditRecordModal}
        onDeleteRecord={deleteSleepRecord}
        defaultExpanded
      />
      <SleepRecordDetailSheet
        record={selectedRecord}
        theme={theme}
        onClose={() => setSelectedRecordId(null)}
        onEdit={openEditRecordModal}
        onDelete={deleteSleepRecord}
        onLocateInTrends={
          selectedRecord && selectedRecord.kind !== 'nap' && recent7NightIds.has(selectedRecord.id)
            ? (date) => openTrendsForDate(date)
            : undefined
        }
      />
    </SubpageShell>
  );
};
