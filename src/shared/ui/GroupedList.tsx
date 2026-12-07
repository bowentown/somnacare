import React from 'react';
import { ChevronRight } from 'lucide-react';
import type { ThemeConfig } from '../theme/themeStyles';

export interface GroupedListProps {
  theme: ThemeConfig;
  /** 可选顶部极简分组眉标 */
  label?: string;
  children: React.ReactNode;
  className?: string;
}

/**
 * Apple HIG / Linear 分组无框圆角列表（Inset Grouped List）：
 * 外部单一大圆角表面 + 顶部 1px 镜面高光，内部极细发丝线分隔，彻底告别"逐项套卡片"。
 */
export const GroupedList: React.FC<GroupedListProps> = ({
  theme,
  label,
  children,
  className = '',
}) => (
  <section className={`space-y-2 ${className}`}>
    {label && (
      <h3 className={`px-2 text-[11px] font-medium tracking-wider ${theme.textMuted}`}>
        {label}
      </h3>
    )}
    <div
      className={`${theme.cardBg} rounded-[22px] border ${theme.cardBorder} surface-specular divide-y ${theme.hairlineDivide} overflow-hidden`}
    >
      {children}
    </div>
  </section>
);

export interface GroupedRowProps {
  theme: ThemeConfig;
  icon: React.ReactNode;
  title: string;
  /** 极简副标题（仅在必要时使用，默认省略保持苹果级克制） */
  subtitle?: string;
  /** 右侧实时状态值 */
  value?: React.ReactNode;
  valueWarn?: boolean;
  onClick?: () => void;
  ariaLabel?: string;
  rightSlot?: React.ReactNode;
  hideChevron?: boolean;
}

export const GroupedRow: React.FC<GroupedRowProps> = ({
  theme,
  icon,
  title,
  subtitle,
  value,
  valueWarn = false,
  onClick,
  ariaLabel,
  rightSlot,
  hideChevron = false,
}) => {
  const inner = (
    <>
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <div
          className={`w-8 h-8 rounded-[10px] bg-white/[0.04] ${theme.accentText} flex items-center justify-center shrink-0`}
        >
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <span className={`text-[14px] font-medium ${theme.textPrimary} block truncate`}>{title}</span>
          {subtitle && (
            <span className={`text-[12px] ${theme.textMuted} block truncate mt-0.5`}>{subtitle}</span>
          )}
        </div>
      </div>
      <div className="flex items-center gap-1.5 shrink-0 ml-2">
        {rightSlot}
        {value !== undefined && (
          <span
            className={`text-[12px] font-medium truncate max-w-[140px] ${
              valueWarn ? 'text-amber-300' : theme.textMuted
            }`}
          >
            {value}
          </span>
        )}
        {onClick && !hideChevron && (
          <ChevronRight className={`w-4 h-4 ${theme.textMuted} opacity-75 shrink-0`} />
        )}
      </div>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel}
        className={`w-full px-4 py-3.5 flex items-center justify-between gap-2 text-left hover:bg-white/[0.025] active:bg-white/[0.05] pressable-row cursor-pointer focus:outline-none ${theme.focusRing}`}
      >
        {inner}
      </button>
    );
  }

  return (
    <div className="w-full px-4 py-3.5 flex items-center justify-between gap-2">
      {inner}
    </div>
  );
};
