import React, { useState } from 'react';
import { Palette, Sparkles, Vibrate, Volume2 } from 'lucide-react';
import { SubpageShell } from '../../shared/ui/SubpageShell';
import { APP_THEMES } from '../../shared/theme/themeStyles';
import { getCurrentTheme, updateProfile, useProfileStore } from '../../shared/store/profileStore';
import { nativePlugin } from '../../shared/native/nativeBridge';
import {
  getHapticStrength,
  hapticPathLock,
  hapticSwitch,
  tapTick,
  triggerHaptic,
  type HapticStrength,
} from '../../shared/utils/haptics';
import {
  playPathConnectChord,
  playSwitchTone,
  playWheelDetent,
} from '../../shared/utils/monumentAudio';
import { AMBIENT_SKIES, getAmbientSkySpec } from '../../shared/utils/ambientLight';

/** 主题切换时同步切换桌面图标（原生 activity-alias 启停；Web 环境跳过） */
function switchLauncherIcon(themeId: string) {
  try {
    const g = nativePlugin('SleepCore');
    if (g) g.setLauncherIcon({ theme: themeId });
  } catch {
    // 图标切换失败不影响主题应用
  }
}

const HAPTIC_OPTIONS: { id: HapticStrength; label: string; desc: string }[] = [
  { id: 'off', label: '关闭', desc: '完全静默' },
  { id: 'light', label: '轻柔', desc: '细微点触' },
  { id: 'medium', label: '清晰', desc: '机械刻度' },
  { id: 'strong', label: '强劲', desc: '扎实落锁' },
];

export const AppearanceSubpage: React.FC = () => {
  const userProfile = useProfileStore((s) => s.profile);
  const theme = getCurrentTheme(userProfile);

  const ambientOn = userProfile.ambientLightEnabled !== false;
  const soundOn = userProfile.monumentSoundEnabled !== false;
  const hapticStrength = getHapticStrength();
  const currentSky = getAmbientSkySpec(new Date().getHours());
  const [wheelDemoStep, setWheelDemoStep] = useState(0);

  return (
    <SubpageShell title="外观与主题" subtitle="主题配色、建筑天光、线性马达与动态音效" theme={theme}>
      {/* 1. 界面主题 */}
      <div className={`${theme.cardBg} rounded-3xl p-5 border ${theme.cardBorder} shadow-xl space-y-4`}>
        <div className="flex items-center gap-2.5 pb-2.5 border-b border-slate-700/60">
          <div className={`w-8 h-8 rounded-xl ${theme.cardInnerBg} ${theme.accentText} flex items-center justify-center border ${theme.cardBorder}`}>
            <Palette className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white tracking-wide">界面主题</h3>
            <p className="text-[10px] text-slate-400">切换主题将同步调整应用配色与桌面图标</p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {Object.values(APP_THEMES).map((t) => {
            const isSelected = (userProfile.themeColor || 'midnight') === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  tapTick(8);
                  playSwitchTone(true);
                  updateProfile({ themeColor: t.id });
                  switchLauncherIcon(t.id);
                }}
                className={`p-3.5 rounded-2xl border text-left transition-transform transition-colors duration-150 active:scale-[0.97] relative cursor-pointer ${
                  isSelected
                    ? `${theme.accentBorder} ${theme.cardInnerBg} shadow-lg`
                    : `${theme.cardInnerBg} border-slate-700/70 hover:border-slate-500`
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

      {/* 2. 建筑天光环境光（开启/关闭肉眼立判 + 四时段色卡实时预览） */}
      <div className={`${theme.cardBg} rounded-3xl p-5 border ${theme.cardBorder} shadow-xl space-y-3.5`}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`w-8 h-8 rounded-xl ${theme.cardInnerBg} ${theme.accentText} flex items-center justify-center border ${theme.cardBorder} shrink-0`}>
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white">建筑天光环境光</h3>
              <p className="text-[10px] text-slate-400">
                当前时段：{currentSky.label}（{currentSky.hoursLabel}）· 关闭即彻底归零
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
            className="relative inline-flex items-center cursor-pointer shrink-0 active:scale-95 transition-transform duration-150"
          >
            <span
              className="block w-10 h-5 rounded-full transition-colors duration-200 relative"
              style={{ background: ambientOn ? theme.accentHex : '#475569' }}
            >
              <span
                className="absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow-sm will-change-transform switch-thumb"
                style={{
                  transform: ambientOn ? 'translate3d(20px, 0, 0)' : 'translate3d(0, 0, 0)',
                }}
              />
            </span>
          </button>
        </div>

        {/* 实时建筑天光预览窗：开关瞬间立判视觉差异 */}
        <div
          className={`relative rounded-2xl border ${theme.cardInnerBorder} overflow-hidden px-4 py-3 transition-colors duration-300`}
          style={{
            background: ambientOn
              ? `${currentSky.topGlow}, ${currentSky.bottomGlow}, #070b18`
              : '#070b18',
          }}
        >
          <div className="relative z-10 flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-black text-white">
                {ambientOn ? `${currentSky.label} · 天光已点亮` : '已关闭 · 纯粹静谧暗夜'}
              </p>
              <p className="text-[10px] text-slate-300/80 mt-0.5">
                {ambientOn ? currentSky.accentHint : '整屏光幕与顶部极光带完全退场'}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {Object.values(AMBIENT_SKIES).map((sky) => (
                <span
                  key={sky.id}
                  title={`${sky.label} ${sky.hoursLabel}`}
                  className="w-3 h-3 rounded-full border border-white/25 transition-opacity duration-300"
                  style={{
                    background: sky.swatchHex,
                    opacity: !ambientOn ? 0.18 : sky.id === currentSky.id ? 1 : 0.45,
                  }}
                />
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* 3. 线性马达触感强度 + 纪念碑谷五声音阶动态音效 + 实时试震试听 */}
      <div className={`${theme.cardBg} rounded-3xl p-5 border ${theme.cardBorder} shadow-xl space-y-4`}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`w-8 h-8 rounded-xl ${theme.cardInnerBg} ${theme.accentText} flex items-center justify-center border ${theme.cardBorder} shrink-0`}>
              <Vibrate className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white">触感反馈（线性马达）</h3>
              <p className="text-[10px] text-slate-400">硬件波形直驱 · 切换档位即时试震感知差异</p>
            </div>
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
            className="relative inline-flex items-center cursor-pointer shrink-0 active:scale-95 transition-transform duration-150"
          >
            <span
              className="block w-10 h-5 rounded-full transition-colors duration-200 relative"
              style={{ background: hapticStrength !== 'off' ? theme.accentHex : '#475569' }}
            >
              <span
                className="absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow-sm will-change-transform switch-thumb"
                style={{
                  transform: hapticStrength !== 'off' ? 'translate3d(20px, 0, 0)' : 'translate3d(0, 0, 0)',
                }}
              />
            </span>
          </button>
        </div>

        {/* 四档强度选择 */}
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
                className={`py-2 px-1.5 rounded-xl border text-center cursor-pointer active:scale-95 transition-transform transition-colors duration-150 ${
                  active
                    ? `${theme.accentBorder} ${theme.cardInnerBg} text-white`
                    : `${theme.cardInnerBg} ${theme.cardInnerBorder} text-slate-400 hover:text-slate-200`
                }`}
                style={active ? { boxShadow: `0 0 0 1px ${theme.accentHex}80` } : undefined}
              >
                <span className="text-xs font-black block">{opt.label}</span>
                <span className="text-[9px] opacity-75 block mt-0.5">{opt.desc}</span>
              </button>
            );
          })}
        </div>

        {/* 纪念碑谷动态音效开关 */}
        <div className={`flex items-center justify-between gap-3 ${theme.cardInnerBg} border ${theme.cardInnerBorder} rounded-2xl p-3.5`}>
          <div className="flex items-center gap-2.5 min-w-0">
            <Volume2 className={`w-4 h-4 ${theme.accentText} shrink-0`} />
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-200">纪念碑谷动态音效</p>
              <p className="text-[10px] text-slate-400">旋转机关五声音阶、路径连通和弦与折页气韵微音</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              const next = !soundOn;
              updateProfile({ monumentSoundEnabled: next });
              hapticSwitch();
              if (next) playPathConnectChord(true);
            }}
            aria-pressed={soundOn}
            aria-label="纪念碑谷动态音效"
            className="relative inline-flex items-center cursor-pointer shrink-0 active:scale-95 transition-transform duration-150"
          >
            <span
              className="block w-10 h-5 rounded-full transition-colors duration-200 relative"
              style={{ background: soundOn ? theme.accentHex : '#475569' }}
            >
              <span
                className="absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow-sm will-change-transform switch-thumb"
                style={{
                  transform: soundOn ? 'translate3d(20px, 0, 0)' : 'translate3d(0, 0, 0)',
                }}
              />
            </span>
          </button>
        </div>

        {/* 三枚实时试震试听体验按钮 */}
        <div className="space-y-1.5">
          <p className="text-[10px] font-bold text-slate-400">实时手感与音效试玩（遵循上方开关与强度）</p>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => {
                hapticSwitch();
                playSwitchTone(true);
              }}
              className={`py-2.5 px-2 rounded-xl ${theme.cardInnerBg} border ${theme.cardInnerBorder} text-[11px] font-bold text-slate-200 active:scale-95 transition-transform cursor-pointer`}
            >
              微刻度
            </button>
            <button
              type="button"
              onClick={() => {
                const next = wheelDemoStep + 1;
                setWheelDemoStep(next);
                triggerHaptic('tick', 10);
                playWheelDetent(next);
              }}
              className={`py-2.5 px-2 rounded-xl ${theme.cardInnerBg} border ${theme.cardInnerBorder} text-[11px] font-bold text-slate-200 active:scale-95 transition-transform cursor-pointer`}
            >
              旋转机关
            </button>
            <button
              type="button"
              onClick={() => {
                hapticPathLock();
                playPathConnectChord();
              }}
              className={`py-2.5 px-2 rounded-xl ${theme.cardInnerBg} border ${theme.accentBorder} text-[11px] font-bold ${theme.accentText} active:scale-95 transition-transform cursor-pointer`}
            >
              路径落锁
            </button>
          </div>
        </div>
      </div>
    </SubpageShell>
  );
};
