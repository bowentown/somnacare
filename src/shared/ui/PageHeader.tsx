import React from 'react';

export interface PageHeaderProps {
  /** 极简眉标（日期、状态或短副标题） */
  eyebrow?: string;
  /** 主屏 Editorial 大标题 */
  title: string;
  /** 标题语义层级（首页用 h1，其余主屏用 h2） */
  as?: 'h1' | 'h2';
  /** 右侧轻量操作区（按钮或状态标签） */
  rightSlot?: React.ReactNode;
  className?: string;
}

/**
 * 统一主屏单层 Editorial 大标题栏（Apple / Oura / Things 3 节奏）：
 * 眉标克制低调，主标题清晰沉稳，留出顶部空气感。
 */
export const PageHeader: React.FC<PageHeaderProps> = ({
  eyebrow,
  title,
  as = 'h2',
  rightSlot,
  className = '',
}) => {
  const Heading = as;
  return (
    <div className={`flex items-end justify-between gap-3 pt-1.5 pb-0.5 px-0.5 ${className}`}>
      <div className="min-w-0">
        {eyebrow && (
          <p className="text-[11px] font-medium text-slate-400 tracking-wide truncate mb-0.5">
            {eyebrow}
          </p>
        )}
        <Heading className="text-[23px] leading-tight font-semibold tracking-tight text-white truncate">
          {title}
        </Heading>
      </div>
      {rightSlot && <div className="shrink-0 flex items-center gap-2">{rightSlot}</div>}
    </div>
  );
};
