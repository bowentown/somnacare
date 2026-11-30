import React from 'react';
import { hapticSwitch } from '../utils/haptics';
import { playSwitchTone } from '../utils/monumentAudio';

/**
 * 统一开关（v1.45.0 升级纯 GPU 位移 + 弹性弹簧阻尼 + 线性马达微触感）：
 * - 滑块彻底告别触发布局回流的 left: 2px ↔ 22px，改用纯合成层 translate3d(20px, 0, 0)
 *   + iOS/鸿蒙式微过冲弹簧曲线 cubic-bezier(0.34, 1.45, 0.64, 1)；
 * - 保持原生 checkbox（role=checkbox），e2e 的 getByRole('checkbox') 完全兼容。
 */
export const Switch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
  /** 开启态轨道色（语义色，如 bg-indigo-500 / bg-sky-500 / bg-amber-500） */
  onClass?: string;
  disabled?: boolean;
  className?: string;
}> = ({ checked, onChange, ariaLabel, onClass = 'bg-indigo-500', disabled = false, className = '' }) => {
  // 纯黑 OLED 主题下 theme.accentBg 是深灰 bg-zinc-800，直接做开启态轨道反而比关闭态更暗；
  // 自动切换为亮银轨 + 深黑圆点，保证全主题下开启态均有高对比度视觉反馈
  const isPureDarkTrack = onClass.split(/\s+/).includes('bg-zinc-800');
  const resolvedOnClass = isPureDarkTrack ? 'bg-zinc-200' : onClass;
  const thumbClass = checked && isPureDarkTrack ? 'bg-zinc-950' : 'bg-white';
  return (
    <label
      className={`relative inline-flex items-center shrink-0 select-none ${
        disabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer active:scale-95 transition-transform duration-150'
      } ${className}`}
    >
      <input
        type="checkbox"
        aria-label={ariaLabel}
        checked={checked}
        disabled={disabled}
        onChange={(e) => {
          hapticSwitch();
          playSwitchTone(e.target.checked);
          onChange(e.target.checked);
        }}
        className="sr-only peer"
      />
      <div
        className={`relative w-10 h-5 rounded-full transition-colors duration-200 peer-focus-visible:ring-2 peer-focus-visible:ring-white/80 peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-black ${
          checked ? resolvedOnClass : 'bg-slate-600'
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 w-4 h-4 ${thumbClass} rounded-full shadow-sm will-change-transform switch-thumb`}
          style={{
            transform: checked ? 'translate3d(20px, 0, 0)' : 'translate3d(0, 0, 0)',
          }}
        />
      </div>
    </label>
  );
};
