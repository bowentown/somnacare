import React, { useMemo } from 'react';
import {
  Activity,
  BookOpen,
  Eye,
  LayoutGrid,
  Moon,
  Plus,
  PlusCircle,
  Sparkles,
  Wind,
} from 'lucide-react';
import { SubpageShell } from '../../shared/ui/SubpageShell';
import { getCurrentTheme, updateProfile, useProfileStore } from '../../shared/store/profileStore';
import { useSleepStore } from '../../features/sleep/store/sleepStore';
import { handleDeepLink, showToast, useUIStore } from '../../shared/store/uiStore';
import { DEFAULT_EYE_CARE } from '../../shared/types/sleep';
import { loadTravelState } from '../../features/pet/services/travelService';
import { hasRecoverableActiveSleepSession } from '../../features/sleep/utils/activeSleepSession';
import { buildWidgetSnapshot, type WeekDotStatus, type WidgetKind } from '../../features/widgets/widgetSnapshot';
import { requestPinNativeWidget } from '../../features/widgets/syncWidgets';
import { isNativePlatform } from '../../shared/native/nativeBridge';

function dotBgClass(status: WeekDotStatus): string {
  switch (status) {
    case 'G':
      return 'bg-emerald-500/85 text-slate-950';
    case 'Y':
      return 'bg-amber-400/85 text-slate-950';
    case 'R':
      return 'bg-rose-500/85 text-white';
    default:
      return 'bg-slate-800/80 text-slate-400';
  }
}

function dotChar(status: WeekDotStatus): string {
  if (status === 'G') return '优';
  if (status === 'Y') return '良';
  if (status === 'R') return '低';
  return '–';
}

function fmtDuration(min: number | null): string {
  if (min === null || min <= 0) return '暂无记录';
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function computeCountdownLabel(bedHHmm: string, isMonitoring: boolean): string {
  if (isMonitoring) return '监测中';
  const [hh, mm] = bedHHmm.split(':').map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return '待入睡';
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const diff = (((hh * 60 + mm - nowMin) % 1440) + 1440) % 1440;
  if (diff > 1440 - 180) return '已到点';
  if (diff <= 30) return '将就寝';
  const h = Math.floor(diff / 60);
  const m = diff % 60;
  if (h === 0) return `${diff}m后`;
  return m >= 30 ? `约${h + 1}h` : `${h}h后`;
}

/**
 * 桌面小组件中心（v1.47.0 零 Emoji 矢量重制版）：
 * 与原生 4 款 Android 桌面小组件 1:1 同源预览 + 一键固定 + 双向实时联动。
 */
export const WidgetsSubpage: React.FC = () => {
  const userProfile = useProfileStore((s) => s.profile);
  const records = useSleepStore((s) => s.records);
  const activeSleepOpen = useUIStore((s) => s.activeSleepOpen);
  const theme = getCurrentTheme(userProfile);
  const native = isNativePlatform();

  const isMonitoring = useMemo(() => {
    try {
      return activeSleepOpen || hasRecoverableActiveSleepSession() || !!localStorage.getItem('somnacare_bedtime_start');
    } catch {
      return activeSleepOpen;
    }
  }, [activeSleepOpen]);

  const snapshot = useMemo(
    () => buildWidgetSnapshot(records, userProfile, loadTravelState(), new Date(), isMonitoring),
    [records, userProfile, isMonitoring],
  );

  const handlePin = async (kind: WidgetKind, name: string) => {
    const res = await requestPinNativeWidget(kind);
    if (!res.native) {
      showToast(`请在手机桌面长按空白处 → 小组件 → 选择「极光睡眠 · ${name}」`);
      return;
    }
    if (res.requested) {
      showToast(`已发送添加请求，请在系统弹窗确认固定「${name}」`);
    } else if (!res.supported) {
      showToast('当前桌面启动器不支持应用内固定，请长按手机桌面手动添加');
    } else {
      showToast('未能拉起系统固定弹窗，请长按手机桌面手动添加');
    }
  };

  const handleToggleEyeCarePreview = () => {
    const current = userProfile.eyeCare ?? DEFAULT_EYE_CARE;
    const nextEnabled = !current.enabled;
    updateProfile((prev) => ({
      ...prev,
      eyeCare: { ...(prev.eyeCare ?? DEFAULT_EYE_CARE), enabled: nextEnabled },
    }));
    showToast(nextEnabled ? '已开启护眼滤镜' : '已关闭护眼滤镜');
  };

  const latestDur = fmtDuration(snapshot.lastDurationMin);
  const debtLabel =
    snapshot.sleepDebtMin > 0
      ? `近 7 晚缺觉 ${fmtDuration(snapshot.sleepDebtMin)}`
      : '近 7 晚睡眠债平衡';
  const countdown = computeCountdownLabel(snapshot.targetBedtime, snapshot.isMonitoring);
  const scoreSub = snapshot.isMonitoring
    ? '正在监测睡眠 · 点击查看'
    : snapshot.lastBedtime && snapshot.lastWakeTime
      ? snapshot.streakNights >= 2
        ? `${snapshot.lastBedtime}–${snapshot.lastWakeTime} · ${snapshot.streakNights}晚`
        : `${snapshot.lastBedtime} – ${snapshot.lastWakeTime}`
      : `目标 ${snapshot.targetBedtime}`;

  return (
    <SubpageShell title="桌面小组件" subtitle="4 款桌面小组件 · 与应用实时联动" theme={theme}>
      {/* 1. 2×1 睡眠速览卡（防裁切水平双栏） */}
      <div className={`${theme.cardBg} rounded-[24px] p-5 border ${theme.cardBorder} surface-specular space-y-3.5`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`w-8 h-8 rounded-xl ${theme.cardInnerBg} ${theme.accentText} flex items-center justify-center border ${theme.cardBorder} shrink-0`}>
              <LayoutGrid className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-black text-white">2×1 睡眠速览卡</h3>
              <p className="text-[10px] text-slate-400">水平双栏防裁切 · 评分与起卧时段</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handlePin('score', '睡眠评分 (2×1)')}
            className="px-2.5 py-1.5 rounded-xl bg-indigo-500/20 border border-indigo-400/35 text-indigo-200 text-[11px] font-bold flex items-center gap-1 active:scale-95 transition-transform shrink-0 cursor-pointer"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            添加到桌面
          </button>
        </div>

        <button
          type="button"
          onClick={() => handleDeepLink(snapshot.isMonitoring ? 'sleep/start' : 'today')}
          className="w-full text-left rounded-2xl px-4 py-3 border border-white/15 flex items-center gap-3.5 active:scale-[0.98] transition-transform cursor-pointer"
          style={{
            background: `linear-gradient(135deg, rgba(15,23,42,0.92), ${theme.accentHex}24)`,
          }}
        >
          <div className="min-w-[50px] text-center shrink-0">
            <span className={`text-2xl font-black font-display leading-none tabular-nums block ${theme.accentText}`}>
              {snapshot.lastScore !== null ? snapshot.lastScore : '--'}
            </span>
            <span className="text-[10px] text-slate-400 block mt-1">
              {snapshot.isMonitoring ? '监测中' : '最近评分'}
            </span>
          </div>
          <div className="w-px h-8 bg-white/15 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-base font-black font-display text-white tabular-nums truncate">
              {snapshot.lastDurationMin !== null ? latestDur : snapshot.isMonitoring ? '伴眠监测中' : '暂无记录'}
            </p>
            <p className="text-[11px] text-slate-400 truncate">{scoreSub}</p>
          </div>
        </button>
      </div>

      {/* 2. 2×2 睡前快捷操作卡（零 Emoji 矢量图标 + 倒计时 + 监测态联动） */}
      <div className={`${theme.cardBg} rounded-[24px] p-5 border ${theme.cardBorder} surface-specular space-y-3.5`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`w-8 h-8 rounded-xl ${theme.cardInnerBg} ${theme.accentText} flex items-center justify-center border ${theme.cardBorder} shrink-0`}>
              <Wind className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-black text-white">2×2 睡前快捷操作</h3>
              <p className="text-[10px] text-slate-400">入睡倒计时 · 实时监测态 · 护眼就地切</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handlePin('bedtime', '睡前快捷操作 (2×2)')}
            className="px-2.5 py-1.5 rounded-xl bg-indigo-500/20 border border-indigo-400/35 text-indigo-200 text-[11px] font-bold flex items-center gap-1 active:scale-95 transition-transform shrink-0 cursor-pointer"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            添加到桌面
          </button>
        </div>

        <div
          className="rounded-2xl p-4 border border-white/15 space-y-2.5"
          style={{
            background: `linear-gradient(135deg, rgba(15,23,42,0.92), ${theme.accentHex}20)`,
          }}
        >
          <button
            type="button"
            onClick={() => handleDeepLink('settings/schedule')}
            className="w-full text-left flex items-center justify-between gap-2 cursor-pointer"
          >
            <div>
              <span className="text-[10px] text-slate-400 block">目标就寝</span>
              <span className={`text-2xl font-black font-display leading-tight tabular-nums ${theme.accentText}`}>
                {snapshot.targetBedtime}
              </span>
            </div>
            <span
              className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border ${
                snapshot.isMonitoring
                  ? `${theme.accentBg} ${theme.accentFg} border-transparent`
                  : 'bg-white/10 border-white/10 text-slate-200'
              }`}
            >
              {countdown}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleDeepLink('sleep/start')}
            className={`w-full py-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 active:scale-95 transition-transform cursor-pointer ${
              snapshot.isMonitoring
                ? `${theme.accentBg} ${theme.accentFg} border-transparent`
                : 'bg-white/10 border-white/10 text-slate-100'
            }`}
          >
            <Moon className="w-3.5 h-3.5" />
            <span>{snapshot.isMonitoring ? '监测中 · 点击结算' : '一键入睡'}</span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handleDeepLink('intervention/wind-down')}
              className="py-2 rounded-xl bg-white/10 border border-white/10 text-[11px] font-bold text-slate-100 flex items-center justify-center gap-1.5 active:scale-95 transition-transform cursor-pointer"
            >
              <Wind className="w-3.5 h-3.5 text-slate-300" />
              <span>睡前呼吸</span>
            </button>
            <button
              type="button"
              onClick={handleToggleEyeCarePreview}
              className={`py-2 rounded-xl border text-[11px] font-bold flex items-center justify-center gap-1.5 active:scale-95 transition-transform cursor-pointer ${
                snapshot.eyeCareEnabled
                  ? 'bg-amber-500/25 border-amber-400/50 text-amber-200'
                  : 'bg-white/10 border-white/10 text-slate-300'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>{snapshot.eyeCareEnabled ? '护眼 开' : '护眼 关'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* 3. 4×2 近 7 晚节律卡（单字防换行胶囊 + 星期刻度 + 快捷补录） */}
      <div className={`${theme.cardBg} rounded-[24px] p-5 border ${theme.cardBorder} surface-specular space-y-3.5`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`w-8 h-8 rounded-xl ${theme.cardInnerBg} ${theme.accentText} flex items-center justify-center border ${theme.cardBorder} shrink-0`}>
              <Activity className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-black text-white">4×2 7 晚睡眠节律</h3>
              <p className="text-[10px] text-slate-400">7 晚分档、星期刻度、SRI 与快捷补录</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handlePin('rhythm', '7 晚睡眠节律 (4×2)')}
            className="px-2.5 py-1.5 rounded-xl bg-indigo-500/20 border border-indigo-400/35 text-indigo-200 text-[11px] font-bold flex items-center gap-1 active:scale-95 transition-transform shrink-0 cursor-pointer"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            添加到桌面
          </button>
        </div>

        <div
          className="rounded-2xl p-4 border border-white/15 space-y-3"
          style={{
            background: `linear-gradient(135deg, rgba(15,23,42,0.92), ${theme.accentHex}1c)`,
          }}
        >
          <button
            type="button"
            onClick={() => handleDeepLink('trends')}
            className="w-full text-left space-y-3 cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-100 flex items-center gap-1.5">
                <Activity className={`w-3.5 h-3.5 ${theme.accentText}`} />
                近 7 晚节律
              </span>
              <span className={`px-2 py-0.5 rounded-lg bg-white/10 text-[11px] font-black font-display tabular-nums ${theme.accentText}`}>
                {snapshot.sriScore !== null ? `SRI ${snapshot.sriScore}` : 'SRI --'}
              </span>
            </div>
            <div className="grid grid-cols-7 gap-1.5">
              {snapshot.weekDots.map((dot) => (
                <div key={dot.dateKey} className="flex flex-col items-center gap-1">
                  <div
                    className={`w-full h-7 rounded-lg flex items-center justify-center text-[11px] font-bold ${dotBgClass(dot.status)}`}
                    title={`${dot.dateKey}${dot.score !== null ? ` · ${dot.score}分` : ' · 未记录'}`}
                  >
                    {dotChar(dot.status)}
                  </div>
                  <span className="text-[9px] text-slate-400 font-medium">{dot.label}</span>
                </div>
              ))}
            </div>
          </button>

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <p className="text-[11px] text-slate-400 truncate">
              {debtLabel}
              {snapshot.streakNights > 0 ? ` · 连续达标 ${snapshot.streakNights} 晚` : ''}
            </p>
            <button
              type="button"
              onClick={() => handleDeepLink('sleep/log')}
              className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/10 text-[10px] font-bold text-slate-100 flex items-center gap-1 active:scale-95 transition-transform shrink-0 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              补录
            </button>
          </div>
        </div>
      </div>

      {/* 4. 2×2 大肥鱼能量卡（真实大肥鱼立绘 + 定制能量轨 + 图鉴/朋友圈双联动） */}
      <div className={`${theme.cardBg} rounded-[24px] p-5 border ${theme.cardBorder} surface-specular space-y-3.5`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`w-8 h-8 rounded-xl ${theme.cardInnerBg} overflow-hidden flex items-center justify-center border ${theme.cardBorder} shrink-0`}>
              <img src="/whale-selfie.png" alt="大肥鱼头像" className="w-7 h-7 object-contain" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-black text-white">2×2 大肥鱼能量卡</h3>
              <p className="text-[10px] text-slate-400">动态神情立绘 · 能量进度与图鉴/朋友圈</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handlePin('pet', '大肥鱼能量卡 (2×2)')}
            className="px-2.5 py-1.5 rounded-xl bg-indigo-500/20 border border-indigo-400/35 text-indigo-200 text-[11px] font-bold flex items-center gap-1 active:scale-95 transition-transform shrink-0 cursor-pointer"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            添加到桌面
          </button>
        </div>

        <div
          className="rounded-2xl p-4 border border-white/15 space-y-3"
          style={{
            background: `linear-gradient(135deg, rgba(15,23,42,0.92), ${theme.accentHex}24)`,
          }}
        >
          <div className="flex items-center gap-3">
            <img
              src="/whale-selfie.png"
              alt="大肥鱼立绘"
              className="w-11 h-11 object-contain shrink-0"
            />
            <div className="min-w-0 flex-1">
              <span className="text-xs font-bold text-slate-100 block">大肥鱼</span>
              <div className="flex items-baseline gap-1.5 mt-0.5">
                <span className={`text-xl font-black font-display leading-none tabular-nums ${theme.accentText}`}>
                  {snapshot.petEnergyPct}%
                </span>
                <span className="text-[10px] text-slate-400">梦境能量</span>
              </div>
            </div>
          </div>

          <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full"
              style={{
                width: `${snapshot.petEnergyPct}%`,
                background:
                  theme.id === 'warm_amber'
                    ? 'linear-gradient(90deg, #fbbf24, #f97316)'
                    : 'linear-gradient(90deg, #38bdf8, #818cf8)',
              }}
            />
          </div>

          <div className="rounded-xl bg-white/5 border border-white/10 px-3 py-2">
            <p className="text-[11px] text-slate-200 leading-relaxed">{snapshot.petMood}</p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handleDeepLink('pet/codex')}
              className="py-1.5 rounded-xl bg-white/10 border border-white/10 text-[11px] font-bold text-slate-100 flex items-center justify-center gap-1.5 active:scale-95 transition-transform cursor-pointer"
            >
              <BookOpen className={`w-3.5 h-3.5 ${theme.accentText}`} />
              <span>旅行图鉴</span>
            </button>
            <button
              type="button"
              onClick={() => handleDeepLink('pet/moments')}
              className="py-1.5 rounded-xl bg-white/10 border border-white/10 text-[11px] font-bold text-slate-100 flex items-center justify-center gap-1.5 active:scale-95 transition-transform cursor-pointer"
            >
              <Sparkles className={`w-3.5 h-3.5 ${theme.accentText}`} />
              <span>朋友圈</span>
            </button>
          </div>
        </div>
      </div>

      <p className="text-[10px] text-slate-400 leading-relaxed px-1">
        {native
          ? 'Android 8.0+ 点击「添加到桌面」可直接呼出系统固定弹窗；若厂商桌面屏蔽应用内请求，请长按桌面空白处手动添加。'
          : '网页预览可直接点击各模块测试跳转联动；安装 APK 后即可添加到桌面并与监测态/护眼/主题实时同步。'}
      </p>
    </SubpageShell>
  );
};
