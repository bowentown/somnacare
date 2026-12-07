import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BedDouble,
  BookOpen,
  CameraOff,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  Gamepad2,
  MoonStar,
  Pipette,
} from 'lucide-react';
import { EyeCareConfig, DEFAULT_EYE_CARE } from '../../shared/types/sleep';
import { getCurrentTheme, profileStore, updateProfile, useProfileStore } from '../../shared/store/profileStore';
import { pushSubpage, showToast, useUIStore } from '../../shared/store/uiStore';
import { useMinuteTick } from '../../shared/hooks/useMinuteTick';
import {
  isEyeCareNative,
  eyeCarePermissionGranted,
  eyeCareOpenPermissionSettings,
  eyeCareInAppStyles,
  isInEyeCareWindow,
  applyEyeCare,
  stopEyeCareNow,
  getEyeRestStatus,
  syncEyeCareFromNative,
  type EyeCareNativeStatus,
} from './utils/eyeCare';
import { subscribeAppResume } from '../../shared/utils/appResume';
import { BottomSheet, GroupedList, GroupedRow, PageHeader, Switch } from '../../shared/ui';
import { hapticStep, tapTick } from '../../shared/utils/haptics';
import { playGentleTap, playWheelDetent } from '../../shared/utils/monumentAudio';

const SCENES: {
  id: Exclude<EyeCareConfig['preset'], 'custom'>;
  name: string;
  desc: string;
  icon: React.ElementType;
  color: string;
  strength: number;
  dim: number;
}[] = [
  { id: 'night', name: '夜间', desc: '暖黄', icon: MoonStar, color: '#FFB35C', strength: 50, dim: 15 },
  { id: 'reading', name: '阅读', desc: '绿纸', icon: BookOpen, color: '#CDE8CE', strength: 30, dim: 0 },
  { id: 'game', name: '游戏', desc: '保真', icon: Gamepad2, color: '#D6E0EA', strength: 15, dim: 10 },
  { id: 'sleep', name: '助眠', desc: '深橙', icon: BedDouble, color: '#FF7A50', strength: 75, dim: 30 },
];

const PALETTE_DOTS = ['#FFE8C2', '#FFC178', '#FF9D57', '#FF7A50', '#CDE8CE', '#D6E0EA', '#C9A0FF', '#9DB4FF'];

const LEGACY_PRESET_MAP: Record<string, EyeCareConfig['preset']> = {
  soft: 'reading',
  amber: 'night',
  maple: 'sleep',
};

const hslToHex = (h: number, s: number, l: number): string => {
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`.toUpperCase();
};

const hexToHue = (hex: string): number => {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 28;
  const d = max - min;
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return ((h * 60) % 360 + 360) % 360;
};

const EyeCareTabInner: React.FC = () => {
  const userProfile = useProfileStore((s) => s.profile);
  const theme = getCurrentTheme(userProfile);
  const onUpdateProfile = updateProfile;
  const onToast = showToast;
  const rawCfg = userProfile.eyeCare ?? DEFAULT_EYE_CARE;
  const cfg: EyeCareConfig = LEGACY_PRESET_MAP[rawCfg.preset]
    ? { ...rawCfg, preset: LEGACY_PRESET_MAP[rawCfg.preset] }
    : rawCfg;

  const native = isEyeCareNative();
  const activeTab = useUIStore((s) => s.activeTab);
  const subpageDepth = useUIStore((s) => s.subpageStack.length);
  const [granted, setGranted] = useState<boolean>(true);
  const [restEnabled, setRestEnabled] = useState<boolean>(false);
  const [nativeStatus, setNativeStatus] = useState<EyeCareNativeStatus | null>(null);
  const syncSeqRef = useRef(0);
  const now = useMinuteTick();
  const [hue, setHue] = useState<number>(() => hexToHue(cfg.warmColor));
  const [pickerOpen, setPickerOpen] = useState(false);

  // 函数式更新基于最新 profileStore，避免快速拖滑杆或切预设时旧闭包覆写刚改的字段
  const patch = useCallback(
    (p: Partial<EyeCareConfig>) =>
      onUpdateProfile((prev) => ({
        eyeCare: { ...(prev.eyeCare ?? DEFAULT_EYE_CARE), ...p },
      })),
    [onUpdateProfile],
  );

  // 仅负责权限、远眺与原生真实状态反同步；滤镜应用与定时轮询已收敛到 App.tsx + 原生 AlarmManager，消除重复轮询
  const syncNative = useCallback(() => {
    if (!native) return;
    const seq = ++syncSeqRef.current;
    void eyeCarePermissionGranted()
      .then((ok) => {
        if (syncSeqRef.current === seq) setGranted(ok);
      })
      .catch(() => { /* ignore */ });
    void getEyeRestStatus()
      .then((r) => {
        if (syncSeqRef.current === seq) setRestEnabled(r.enabled);
      })
      .catch(() => { /* ignore */ });
    const latestCfg = profileStore.getState().profile.eyeCare ?? DEFAULT_EYE_CARE;
    void syncEyeCareFromNative(latestCfg, (nextEnabled) => {
      if (syncSeqRef.current !== seq) return;
      onUpdateProfile((prev) => ({
        eyeCare: { ...(prev.eyeCare ?? DEFAULT_EYE_CARE), enabled: nextEnabled },
      }));
    }).then((st) => {
      if (st && syncSeqRef.current === seq) setNativeStatus(st);
    });
  }, [native, onUpdateProfile]);

  // 切回护眼 Tab、子页返回（例如从用眼日报开关 20-20-20 返回）与 App 回前台时实时刷新徽章
  useEffect(() => {
    if (!native || activeTab !== 'eyecare' || subpageDepth !== 0) return;
    syncNative();
  }, [native, activeTab, subpageDepth, syncNative]);

  useEffect(() => {
    if (!native) return;
    return subscribeAppResume(syncNative);
  }, [native, syncNative]);

  const inWindow = isInEyeCareWindow(cfg, now);
  const active = cfg.enabled && inWindow;
  const styles = eyeCareInAppStyles(cfg);

  const handleToggle = async (next: boolean) => {
    if (next && native) {
      const ok = await eyeCarePermissionGranted();
      setGranted(ok);
      if (!ok) {
        await eyeCareOpenPermissionSettings();
        onToast('请在系统设置中允许"显示在其他应用上层"，返回后再次开启');
        return;
      }
    }
    const latest = { ...(profileStore.getState().profile.eyeCare ?? DEFAULT_EYE_CARE), enabled: next };
    patch({ enabled: next });
    if (next) {
      if (!native) {
        if (latest.scheduleEnabled && !isInEyeCareWindow(latest)) {
          onToast('护眼滤镜将在定时窗口内自动生效');
        } else {
          onToast('护眼滤镜已开启（应用内生效）');
        }
        return;
      }
      // 显式 force=true，等待真实原生启停结果而非节流乐观返回值
      const applied = await applyEyeCare(latest, true);
      setNativeStatus((prev) => (prev ? { ...prev, active: applied, nightRead: false } : prev));
      if (applied) {
        onToast('护眼滤镜已开启，全局生效');
      } else if (latest.scheduleEnabled && !isInEyeCareWindow(latest)) {
        onToast('护眼滤镜将在定时窗口内自动生效');
      } else {
        onToast('护眼滤镜未能立即启动，请检查悬浮窗权限');
      }
    } else {
      await stopEyeCareNow();
      setNativeStatus((prev) => (prev ? { ...prev, active: false, nightRead: false, autoPaused: false } : prev));
      onToast('护眼滤镜已关闭');
    }
  };

  const statusLine = nativeStatus?.nightRead
    ? '极暗夜读生效中（磁贴独立档位）'
    : nativeStatus?.autoPaused
      ? '滤镜自动暂避中（退出相机/视频即恢复）'
      : active
        ? '滤镜生效中'
        : cfg.enabled
          ? '等待定时窗口自动开启'
          : '已关闭';

  const scheduleBadge = [
    cfg.scheduleEnabled ? `${cfg.start}–${cfg.end}` : '全天可开',
    cfg.auto ? '日变开' : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className={`space-y-4 pb-28 ${theme.textPrimary}`}>
      <PageHeader
        eyebrow={active ? `${statusLine} · 滤镜已生效` : statusLine}
        title="护眼"
      />

      {/* 1. 精密主控台：总开关 + 光谱预览 + 场景预设 + 粗轨胶囊滑条 */}
      <div className={`${theme.cardBg} rounded-[26px] p-5 border ${theme.cardBorder} surface-specular space-y-4`}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-orange-500/15 text-orange-300 flex items-center justify-center border border-orange-400/25 shrink-0">
              <Eye className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-[14px] font-semibold text-white">护眼滤镜</h3>
              <p className="text-[11px] text-slate-400 flex items-center gap-1 truncate" aria-live="polite">
                {active ? <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" /> : null}
                <span>
                  {statusLine}
                  {cfg.enabled && cfg.scheduleEnabled ? ` · ${cfg.start}–${cfg.end}` : ''}
                </span>
              </p>
            </div>
          </div>
          <Switch
            checked={cfg.enabled}
            onChange={(next) => void handleToggle(next)}
            ariaLabel="开启或关闭护眼滤镜"
            onClass="bg-orange-500"
          />
        </div>

        {cfg.enabled && (
          <div
            className="h-1.5 rounded-full border border-white/[0.06]"
            style={{ background: `linear-gradient(90deg, rgba(255,255,255,0.06), ${styles.warm})` }}
            aria-hidden
          />
        )}

        {native && cfg.enabled && !granted && (
          <button
            type="button"
            onClick={() => {
              void eyeCareOpenPermissionSettings();
              onToast('授权后返回本页，再次打开护眼开关即可');
            }}
            className="w-full py-2.5 rounded-xl bg-orange-500/15 border border-orange-400/40 text-orange-200 text-xs font-medium cursor-pointer active:scale-[0.98] transition-transform"
          >
            需要悬浮窗权限 · 前往授权
          </button>
        )}

        <div className="grid grid-cols-5 gap-2">
          {SCENES.map((s, idx) => {
            const Icon = s.icon;
            const selected = cfg.preset === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  tapTick(5);
                  playGentleTap(idx);
                  patch({ preset: s.id, warmColor: s.color, warmStrength: s.strength, dimStrength: s.dim });
                  setHue(hexToHue(s.color));
                }}
                className={`flex flex-col items-center gap-1.5 rounded-2xl py-2.5 px-1 border transition-transform transition-colors cursor-pointer active:scale-95 ${
                  selected
                    ? 'border-orange-400/60 bg-orange-500/10'
                    : `${theme.cardInnerBg} ${theme.cardInnerBorder} hover:border-white/15`
                }`}
              >
                <div
                  className="w-8 h-8 rounded-xl flex items-center justify-center border border-white/10"
                  style={{ background: `linear-gradient(135deg, ${s.color}, ${s.color}55)` }}
                >
                  <Icon className="w-4 h-4 text-white/95" />
                </div>
                <span className={`text-[11px] font-medium ${selected ? 'text-orange-200' : 'text-white'}`}>{s.name}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => patch({ preset: 'custom' })}
            className={`flex flex-col items-center gap-1.5 rounded-2xl py-2.5 px-1 border transition-transform transition-colors cursor-pointer active:scale-95 ${
              cfg.preset === 'custom'
                ? 'border-orange-400/60 bg-orange-500/10'
                : `${theme.cardInnerBg} ${theme.cardInnerBorder} hover:border-white/15`
            }`}
          >
            <div
              className="w-8 h-8 rounded-xl flex items-center justify-center border border-white/15"
              style={{ background: `linear-gradient(135deg, ${cfg.warmColor}, ${cfg.warmColor}66)` }}
              aria-label={`当前颜色 ${cfg.warmColor}`}
            >
              <Pipette className="w-4 h-4 text-white/95" />
            </div>
            <span className={`text-[11px] font-medium ${cfg.preset === 'custom' ? 'text-orange-200' : 'text-white'}`}>
              自定义
            </span>
          </button>
        </div>

        {cfg.preset === 'custom' && (
          <div className={`${theme.cardInnerBg} border ${theme.cardInnerBorder} rounded-2xl p-3.5 space-y-3`}>
            <div data-no-swipe className="flex items-center justify-between gap-1.5">
              {PALETTE_DOTS.map((c) => {
                const selected = cfg.warmColor.toUpperCase() === c;
                return (
                  <button
                    key={c}
                    type="button"
                    aria-label={`选择颜色 ${c}`}
                    aria-pressed={selected}
                    onClick={() => {
                      setHue(hexToHue(c));
                      patch({ preset: 'custom', warmColor: c });
                    }}
                    className={`w-8 h-8 rounded-full cursor-pointer transition-transform active:scale-90 border flex items-center justify-center ${
                      selected ? 'border-white scale-110 ring-2 ring-white/40' : 'border-white/15'
                    }`}
                    style={{ background: c }}
                  >
                    {selected && <Check className="w-4 h-4 text-slate-950 stroke-[2.8]" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="w-full py-2.5 rounded-xl bg-white/[0.04] border border-white/10 text-slate-200 text-xs font-medium cursor-pointer active:scale-[0.98] transition-transform flex items-center justify-center gap-2"
            >
              <Pipette className="w-3.5 h-3.5" />
              打开调色盘
            </button>
          </div>
        )}

        {/* 极简粗轨胶囊滑条：滤镜强度 + 屏幕减光 */}
        <div className="space-y-2.5" data-no-swipe>
          {(() => {
            const warmPct = ((cfg.warmStrength - 10) / 80) * 100;
            const dimPct = (cfg.dimStrength / 60) * 100;
            return (
              <>
                <div
                  className={`relative h-12 rounded-2xl overflow-hidden border ${theme.cardInnerBg} ${theme.cardInnerBorder} select-none`}
                >
                  <div
                    aria-hidden="true"
                    className="absolute inset-y-0 left-0 pointer-events-none"
                    style={{
                      width: `${warmPct}%`,
                      background: `linear-gradient(90deg, ${cfg.warmColor}24, ${cfg.warmColor}66)`,
                      borderRight: `2px solid ${cfg.warmColor}`,
                      transition: 'width 80ms linear',
                    }}
                  />
                  <div
                    aria-hidden="true"
                    className="relative z-10 h-full px-4 flex items-center justify-between pointer-events-none"
                  >
                    <span className="text-[12px] font-medium text-slate-100">滤镜强度</span>
                    <span className="text-[15px] font-semibold font-display tabular-nums" style={{ color: cfg.warmColor }}>
                      {cfg.warmStrength}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={90}
                    step={5}
                    value={cfg.warmStrength}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      const dir = v >= cfg.warmStrength ? 1 : -1;
                      hapticStep();
                      playWheelDetent(Math.round((v - 10) / 5), { direction: dir, anchor: v === 50 });
                      patch({ warmStrength: v });
                    }}
                    className="absolute inset-0 z-20 w-full h-full opacity-0 cursor-pointer"
                    aria-label="滤镜强度"
                  />
                </div>

                <div
                  className={`relative h-12 rounded-2xl overflow-hidden border ${theme.cardInnerBg} ${theme.cardInnerBorder} select-none`}
                >
                  <div
                    aria-hidden="true"
                    className="absolute inset-y-0 left-0 pointer-events-none"
                    style={{
                      width: `${dimPct}%`,
                      background: 'linear-gradient(90deg, rgba(129, 140, 248, 0.16), rgba(129, 140, 248, 0.42))',
                      borderRight: cfg.dimStrength > 0 ? '2px solid #a5b4fc' : 'none',
                      transition: 'width 80ms linear',
                    }}
                  />
                  <div
                    aria-hidden="true"
                    className="relative z-10 h-full px-4 flex items-center justify-between pointer-events-none"
                  >
                    <span className="text-[12px] font-medium text-slate-100">屏幕减光</span>
                    <span className="text-[15px] font-semibold font-display text-indigo-300 tabular-nums">
                      {cfg.dimStrength}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={60}
                    step={5}
                    value={cfg.dimStrength}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      const dir = v >= cfg.dimStrength ? 1 : -1;
                      hapticStep();
                      playWheelDetent(Math.round(v / 5), { direction: dir, anchor: v === 0 || v === 30 });
                      patch({ dimStrength: v });
                    }}
                    className="absolute inset-0 z-20 w-full h-full opacity-0 cursor-pointer"
                    aria-label="屏幕减光"
                  />
                </div>
              </>
            );
          })()}
        </div>
      </div>

      {/* 2. 无框分组策略列表 */}
      <GroupedList theme={theme} label="自动化与守护">
        <GroupedRow
          theme={theme}
          icon={<Clock className="w-4 h-4" />}
          title="定时开启与自动日变"
          value={scheduleBadge}
          onClick={() => pushSubpage('eyecare/schedule')}
        />
        <GroupedRow
          theme={theme}
          icon={<CameraOff className="w-4 h-4" />}
          title="相机 / 相册 / 视频自动暂避"
          rightSlot={
            <Switch
              checked={cfg.autoAvoidMedia !== false}
              onChange={(next) => patch({ autoAvoidMedia: next })}
              ariaLabel="相机相册与全屏视频自动暂避护眼滤镜"
              onClass="bg-orange-500"
            />
          }
          hideChevron
        />
        <GroupedRow
          theme={theme}
          icon={<Eye className="w-4 h-4" />}
          title="用眼日报与 20-20-20"
          value={native ? (restEnabled ? '远眺已开' : '远眺与日报') : '查看详情'}
          onClick={() => pushSubpage('eyecare/health')}
        />
      </GroupedList>

      {/* 调色盘跟手底部抽屉 */}
      <BottomSheet
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title="调色盘"
        headerIcon={<Pipette className="w-4 h-4 text-orange-300" />}
        theme={theme}
        zIndexClass="z-[150]"
      >
        <div className="space-y-5 pb-2" data-no-swipe data-no-sheet-drag>
          <div
            className="w-full h-20 rounded-2xl border border-white/10"
            style={{ background: `linear-gradient(135deg, ${cfg.warmColor}, ${cfg.warmColor}66)` }}
          />

          <div className="space-y-2">
            <div className="flex justify-between text-xs font-medium">
              <span className="text-slate-300">色相</span>
              <span className="text-orange-300 font-display tabular-nums">{Math.round(hue)}°</span>
            </div>
            <input
              type="range"
              min={0}
              max={359}
              step={1}
              value={Math.round(hue)}
              onChange={(e) => {
                const h = Number(e.target.value);
                setHue(h);
                patch({ preset: 'custom', warmColor: hslToHex(h, 0.68, 0.6) });
              }}
              className="w-full accent-orange-500 cursor-pointer h-3 rounded-lg"
              style={{
                background:
                  'linear-gradient(90deg,#ff8080,#ffc780,#f5ff80,#96ff80,#80ffe0,#80b3ff,#c280ff,#ff80d5,#ff8080)',
              }}
              aria-label="色相"
            />
          </div>

          <div className="grid grid-cols-8 gap-2">
            {PALETTE_DOTS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`选择颜色 ${c}`}
                onClick={() => {
                  setHue(hexToHue(c));
                  patch({ preset: 'custom', warmColor: c });
                }}
                className={`w-8 h-8 rounded-xl cursor-pointer transition-transform active:scale-90 border mx-auto ${
                  cfg.warmColor.toUpperCase() === c ? 'border-white scale-105' : 'border-white/10'
                }`}
                style={{ background: c }}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={() => setPickerOpen(false)}
            className={`w-full py-3 rounded-2xl ${theme.accentBg} ${theme.accentFg} text-[13px] font-semibold cursor-pointer active:scale-[0.98] transition-transform`}
          >
            使用此颜色
          </button>
        </div>
      </BottomSheet>
    </div>
  );
};

export const EyeCareTab = React.memo(EyeCareTabInner);
