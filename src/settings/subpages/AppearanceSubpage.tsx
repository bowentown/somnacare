import React from 'react';
import { Palette, Sparkles, Vibrate, Volume2 } from 'lucide-react';
import { SubpageShell } from '../../shared/ui/SubpageShell';
import { APP_THEMES } from '../../shared/theme/themeStyles';
import { getCurrentTheme, updateProfile, useProfileStore } from '../../shared/store/profileStore';
import { nativePlugin } from '../../shared/native/nativeBridge';
import {
  getHapticStrength,
  hapticSwitch,
  tapTick,
  triggerHaptic,
  type HapticStrength,
} from '../../shared/utils/haptics';
import {
  playConfirmChord,
  playGentleTap,
  playSwitchTone,
} from '../../shared/utils/monumentAudio';
import { getAmbientSkySpec } from '../../shared/utils/ambientLight';

/** 主题切换时同步切换桌面图标（原生 activity-alias 启停；Web 环境跳过） */
function switchLauncherIcon(themeId: string) {
  try {
    const g = nativePlugin('SleepCore');
    if (g) g.setLauncherIcon({ theme: themeId });
  } catch {
    // 图标切换失败不影响主题应用
  }
}

const HAPTIC_OPTIONS: { id: HapticStrength; label: string }[] = [
  { id: 'off', label: '关闭' },
  { id: 'light', label: '轻柔' },
  { id: 'medium', label: '清晰' },
  { id: 'strong', label: '强劲' },
];

export const AppearanceSubpage: React.FC = () => {
  const userProfile = useProfileStore((s) => s.profile);
  const theme = getCurrentTheme(userProfile);

  const ambientOn = userProfile.ambientLightEnabled !== false;
  const soundOn = userProfile.monumentSoundEnabled !== false;
  const hapticStrength = getHapticStrength();
  const currentSky = getAmbientSkySpec(new Date().getHours(), theme.id);
  // 浅高亮轨（纯黑银灰 / 暖琥珀 / 冰川青）开启时配深色圆点，消除纯黑下白点叠浅灰轨 1.44:1 低对比度
  const activeThumbClass = theme.id === 'midnight' ? 'bg-white' : 'bg-slate-950';

  return (
    <SubpageShell title="外观与主题" subtitle="主题配色与声触氛围" theme={theme}>
      {/* 1. 界面主题 */}
      <div className={`${theme.cardBg} rounded-[24px] p-5 border ${theme.cardBorder} surface-specular space-y-4`}>
        <div className="flex items-center gap-2.5 pb-2.5 border-b border-white/[0.06]">
          <div className={`w-8 h-8 rounded-xl ${theme.cardInnerBg} ${theme.accentText} flex items-center justify-center border ${theme.cardBorder}`}>
            <Palette className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white tracking-wide">界面主题</h3>
            <p className="text-[10px] text-slate-400">同步切换配色与桌面图标</p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {Object.values(APP_THEMES).map((t, idx) => {
            const isSelected = (userProfile.themeColor || 'midnight') === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  tapTick(8);
                  playGentleTap(idx);
                  updateProfile({ themeColor: t.id });
                  switchLauncherIcon(t.id);
                }}
                className={`p-3.5 rounded-2xl border text-left transition-transform transition-colors duration-150 active:scale-[0.97] relative cursor-pointer ${
                  isSelected
                    ? `${theme.accentBorder} ${theme.cardInnerBg} shadow-lg`
                    : `${theme.cardInnerBg} border-white/[0.08] hover:border-white/20`
                }`}
                style={isSelected ? { boxShadow: `0 0 0 1px ${theme.accentHex}80` } : undefined}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span className={`w-4 h-4 rounded-full ${t.pageBg} border-2 border-slate-400 shadow-sm flex items-center justify-center`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${t.dot}`} />
                    </span>
                    <span className="text-xs font-black text-white">{t.name}</span>
                  </div>
                  {isSelected ? (
                    <span className={`text-[11px] font-bold ${theme.accentText}`}>
                      ✓ 使用中
                    </span>
                  ) : (
                    <span className="text-[10px] text-slate-400 font-medium">{t.tag}</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. 环境光：极简单行开关（顶部真实天光随当前主题与昼夜实时淡入淡出） */}
      <div className={`${theme.cardBg} rounded-[24px] px-5 py-4 border ${theme.cardBorder} surface-specular`}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`w-8 h-8 rounded-xl ${theme.cardInnerBg} ${theme.accentText} flex items-center justify-center border ${theme.cardBorder} shrink-0`}>
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white">环境光</h3>
              <p className="text-[10px] text-slate-400">
                {ambientOn ? `${currentSky.label}柔光` : '已关闭'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              const next = !ambientOn;
              hapticSwitch();
              playSwitchTone(next);
              updateProfile({ ambientLightEnabled: next });
            }}
            aria-pressed={ambientOn}
            aria-label="环境光"
            className="relative inline-flex items-center cursor-pointer shrink-0 active:scale-95 transition-transform duration-150 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
          >
            <span
              className="block w-10 h-5 rounded-full transition-colors duration-200 relative"
              style={{ background: ambientOn ? theme.accentHex : '#475569' }}
            >
              <span
                className={`absolute top-0.5 left-0.5 w-4 h-4 ${ambientOn ? activeThumbClass : 'bg-white'} rounded-full shadow-sm will-change-transform switch-thumb`}
                style={{
                  transform: ambientOn ? 'translate3d(20px, 0, 0)' : 'translate3d(0, 0, 0)',
                }}
              />
            </span>
          </button>
        </div>
      </div>

      {/* 3. 触感与交互音效：极简四档胶囊（点即试震）+ 交互音效单行开关 */}
      <div className={`${theme.cardBg} rounded-[24px] p-5 border ${theme.cardBorder} surface-specular space-y-4`}>
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className={`w-8 h-8 rounded-xl ${theme.cardInnerBg} ${theme.accentText} flex items-center justify-center border ${theme.cardBorder} shrink-0`}>
                <Vibrate className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-bold text-white">触感反馈</h3>
            </div>
            <button
              type="button"
              onClick={() => {
                const nextOn = hapticStrength === 'off';
                const nextStrength: HapticStrength = nextOn ? 'medium' : 'off';
                updateProfile({ hapticsEnabled: nextOn, hapticStrength: nextStrength });
                if (nextOn) triggerHaptic('click', 14, 'medium');
              }}
              aria-pressed={hapticStrength !== 'off'}
              aria-label="触感反馈（线性马达）"
              className="relative inline-flex items-center cursor-pointer shrink-0 active:scale-95 transition-transform duration-150 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
            >
              <span
                className="block w-10 h-5 rounded-full transition-colors duration-200 relative"
                style={{ background: hapticStrength !== 'off' ? theme.accentHex : '#475569' }}
              >
                <span
                  className={`absolute top-0.5 left-0.5 w-4 h-4 ${hapticStrength !== 'off' ? activeThumbClass : 'bg-white'} rounded-full shadow-sm will-change-transform switch-thumb`}
                  style={{
                    transform: hapticStrength !== 'off' ? 'translate3d(20px, 0, 0)' : 'translate3d(0, 0, 0)',
                  }}
                />
              </span>
            </button>
          </div>

          <div className="grid grid-cols-4 gap-2" data-no-subpage-swipe>
            {HAPTIC_OPTIONS.map((opt) => {
              const active = hapticStrength === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    updateProfile({ hapticsEnabled: opt.id !== 'off', hapticStrength: opt.id });
                    if (opt.id !== 'off') {
                      triggerHaptic('click', 14, opt.id);
                    }
                  }}
                  className={`py-2 rounded-xl border text-xs font-bold cursor-pointer active:scale-95 transition-transform transition-colors duration-150 ${
                    active
                      ? `${theme.accentBorder} ${theme.cardInnerBg} text-white`
                      : `${theme.cardInnerBg} ${theme.cardInnerBorder} text-slate-400 hover:text-slate-200`
                  }`}
                  style={active ? { boxShadow: `0 0 0 1px ${theme.accentHex}80` } : undefined}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`w-8 h-8 rounded-xl ${theme.cardInnerBg} ${theme.accentText} flex items-center justify-center border ${theme.cardBorder} shrink-0`}>
              <Volume2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white">交互音效</h3>
              <p className="text-[10px] text-slate-400">空谷五声微音</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              const next = !soundOn;
              updateProfile({ monumentSoundEnabled: next });
              hapticSwitch();
              if (next) playConfirmChord(true);
            }}
            aria-pressed={soundOn}
            aria-label="纪念碑谷动态音效"
            className="relative inline-flex items-center cursor-pointer shrink-0 active:scale-95 transition-transform duration-150 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
          >
            <span
              className="block w-10 h-5 rounded-full transition-colors duration-200 relative"
              style={{ background: soundOn ? theme.accentHex : '#475569' }}
            >
              <span
                className={`absolute top-0.5 left-0.5 w-4 h-4 ${soundOn ? activeThumbClass : 'bg-white'} rounded-full shadow-sm will-change-transform switch-thumb`}
                style={{
                  transform: soundOn ? 'translate3d(20px, 0, 0)' : 'translate3d(0, 0, 0)',
                }}
              />
            </span>
          </button>
        </div>
      </div>
    </SubpageShell>
  );
};
