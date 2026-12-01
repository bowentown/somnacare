import React from 'react';
import { ChevronRight } from 'lucide-react';
import type { ThemeConfig } from '../theme/themeStyles';

export interface BentoTileProps {
  theme: ThemeConfig;
  icon?: React.ReactNode;
  label: string;
  value?: React.ReactNode;
  meta?: React.ReactNode;
  onClick?: () => void;
  ariaLabel?: string;
  showChevron?: boolean;
  className?: string;
  children?: React.ReactNode;
}

/**
 * Oura / Linear 风格 2 列 Bento 瓷砖基座：
 * - 统一低饱和深墨表面 + 1px 顶部镜面微光发丝线（零重边框）；
 * - 上方静默图标与小标签，下方突出展示数值或直观状态，克制留白。
 */
export const BentoTile: React.FC<BentoTileProps> = ({
  theme,
  icon,
  label,
  value,
  meta,
  onClick,
  ariaLabel,
  showChevron = false,
  className = '',
  children,
}) => {
  const baseClass = `w-full rounded-[22px] p-4 ${theme.cardBg} border ${theme.cardBorder} surface-specular text-left flex flex-col justify-between gap-2.5 min-h-[104px] ${className}`;

  const content = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 min-w-0">
          {icon && <span className={`${theme.accentText} shrink-0`}>{icon}</span>}
          <span className="text-[11px] font-medium text-slate-400 truncate">{label}</span>
        </span>
        {showChevron && <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />}
      </div>
      {children ? (
        children
      ) : (
        <div className="min-w-0">
          {value !== undefined && (
            <div className="text-[17px] leading-snug font-semibold font-display tabular-nums text-white truncate">
              {value}
            </div>
          )}
          {meta && (
            <p className="text-[11px] font-medium text-slate-400 truncate mt-0.5">{meta}</p>
          )}
        </div>
      )}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel}
        className={`${baseClass} cursor-pointer hover:bg-white/[0.03] active:scale-[0.98] transition-transform transition-colors focus:outline-none ${theme.focusRing}`}
      >
        {content}
      </button>
    );
  }

  return <div className={baseClass}>{content}</div>;
};
