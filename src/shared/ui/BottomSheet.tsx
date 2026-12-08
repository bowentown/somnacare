import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { ThemeConfig } from '../theme/themeStyles';
import { useModalA11y } from '../utils/modalA11y';
import { hapticStep } from '../utils/haptics';

/** 纯函数：计算跟手拖拽位移（向下 1:1 跟手，向上橡皮筋 0.18 阻尼，零负向脱离） */
export function computeSheetDragOffset(deltaY: number): number {
  if (!Number.isFinite(deltaY)) return 0;
  if (deltaY >= 0) return deltaY;
  return Math.max(-28, deltaY * 0.18);
}

/** 纯函数：判定松手是否关闭抽屉（下拉超过 90px 或向下初速度 > 0.55 px/ms） */
export function shouldDismissSheet(deltaY: number, velocityPxPerMs: number): boolean {
  if (!Number.isFinite(deltaY) || !Number.isFinite(velocityPxPerMs)) return false;
  return deltaY > 90 || (deltaY > 28 && velocityPxPerMs > 0.55);
}

export interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** 可选无障碍弹窗名（默认同 title） */
  ariaLabel?: string;
  subtitle?: string;
  headerIcon?: React.ReactNode;
  headerRight?: React.ReactNode;
  theme: ThemeConfig;
  /** 默认 90，可按层级需要覆盖（如 z-[105] 盖在二级子页与主内容之上） */
  zIndexClass?: string;
  /** 关闭按钮无障碍文案 */
  closeLabel?: string;
  /** 隐藏默认头部（用于需要完全自定义顶栏的抽屉） */
  hideHeader?: boolean;
  /** 底部固定操作区（贴底安全区，不随主体滚出视口） */
  footer?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * 零依赖 Vaul 风格跟手底部抽屉（120Hz Android WebView 专属优化）：
 * - 顶部居中胶囊抓手 + 顶栏/滚顶下拉 1:1 纯 GPU `translate3d` 跟手关闭；
 * - 零 `backdrop-filter: blur()`，避免大面积弹窗下合成器掉帧；
 * - 统一承接 `useModalA11y`（role=dialog / 焦点陷阱 / Escape / Android 物理返回键）。
 */
export const BottomSheet: React.FC<BottomSheetProps> = ({
  open,
  onClose,
  title,
  ariaLabel,
  subtitle,
  headerIcon,
  headerRight,
  theme,
  zIndexClass = 'z-[100]',
  closeLabel,
  hideHeader = false,
  footer,
  children,
}) => {
  const modalA11y = useModalA11y(open, onClose, ariaLabel ?? title);
  const sheetRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const dismissTimerRef = useRef<number | null>(null);
  const snapResetTimerRef = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [entered, setEntered] = useState(false);

  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    startTs: number;
    lastY: number;
    lastTs: number;
    active: boolean;
  } | null>(null);

  const springBack = () => {
    if (sheetRef.current) {
      sheetRef.current.style.transition = 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)';
      sheetRef.current.style.transform = 'translate3d(0, 0, 0)';
    }
    if (backdropRef.current) {
      backdropRef.current.style.transition = 'opacity 200ms ease-out';
      backdropRef.current.style.opacity = '1';
    }
    if (snapResetTimerRef.current !== null) {
      window.clearTimeout(snapResetTimerRef.current);
    }
    snapResetTimerRef.current = window.setTimeout(() => {
      snapResetTimerRef.current = null;
      if (!dragRef.current && sheetRef.current) {
        sheetRef.current.style.transition = '';
        sheetRef.current.style.transform = '';
      }
      if (!dragRef.current && backdropRef.current) {
        backdropRef.current.style.transition = '';
        backdropRef.current.style.opacity = '';
      }
    }, 250);
  };

  // 打开时重置内联 transform；入场动画仅首次播完后摘除，防止拖拽结束反复重播 sheet-enter；关闭/卸载清理定时器
  useEffect(() => {
    if (!open) {
      setEntered(false);
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
      if (snapResetTimerRef.current !== null) {
        window.clearTimeout(snapResetTimerRef.current);
        snapResetTimerRef.current = null;
      }
      return;
    }
    if (sheetRef.current) {
      sheetRef.current.style.transform = '';
      sheetRef.current.style.transition = '';
    }
    if (backdropRef.current) {
      backdropRef.current.style.opacity = '';
      backdropRef.current.style.transition = '';
    }
    dragRef.current = null;
    setDragging(false);
    const enterTimer = window.setTimeout(() => setEntered(true), 280);
    return () => {
      window.clearTimeout(enterTimer);
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
      if (snapResetTimerRef.current !== null) {
        window.clearTimeout(snapResetTimerRef.current);
        snapResetTimerRef.current = null;
      }
    };
  }, [open]);

  // 兜底监听 window pointerup / pointercancel：手指滑出抽屉区域或系统打断时绝不卡死半屏
  useEffect(() => {
    if (!open) return;
    const onWinEnd = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d || d.pointerId !== e.pointerId) return;
      dragRef.current = null;
      if (!d.active) return;
      setDragging(false);
      if (e.type === 'pointercancel') {
        springBack();
        return;
      }
      const totalDy = e.clientY - d.startY;
      const elapsed = Math.max(16, performance.now() - d.startTs);
      const velocity = totalDy / elapsed;
      if (shouldDismissSheet(totalDy, velocity)) {
        hapticStep();
        if (sheetRef.current) {
          sheetRef.current.style.transition = 'transform 180ms cubic-bezier(0.32, 0.72, 0, 1)';
          sheetRef.current.style.transform = 'translate3d(0, 100%, 0)';
        }
        if (backdropRef.current) {
          backdropRef.current.style.transition = 'opacity 180ms ease-out';
          backdropRef.current.style.opacity = '0';
        }
        if (dismissTimerRef.current !== null) window.clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = window.setTimeout(() => {
          dismissTimerRef.current = null;
          onClose();
        }, 165);
      } else {
        springBack();
      }
    };
    window.addEventListener('pointerup', onWinEnd);
    window.addEventListener('pointercancel', onWinEnd);
    return () => {
      window.removeEventListener('pointerup', onWinEnd);
      window.removeEventListener('pointercancel', onWinEnd);
    };
  }, [open, onClose]);

  if (!open) return null;

  const beginDrag = (e: React.PointerEvent, allowFromBody: boolean) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (allowFromBody && bodyRef.current && bodyRef.current.scrollTop > 2) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [data-no-sheet-drag]')) return;
    dragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startTs: performance.now(),
      lastY: e.clientY,
      lastTs: performance.now(),
      active: false,
    };
  };

  const moveDrag = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const rawDy = e.clientY - d.startY;
    if (!d.active) {
      if (rawDy < 8) return;
      d.active = true;
      setDragging(true);
    }
    const offset = computeSheetDragOffset(rawDy);
    d.lastY = e.clientY;
    d.lastTs = performance.now();
    if (sheetRef.current) {
      sheetRef.current.style.transition = 'none';
      sheetRef.current.style.transform = `translate3d(0, ${offset.toFixed(1)}px, 0)`;
    }
    if (backdropRef.current && offset > 0) {
      const fade = Math.max(0.2, 1 - offset / 420);
      backdropRef.current.style.opacity = fade.toFixed(3);
    }
  };

  const endDrag = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (!d.active) return;
    setDragging(false);

    // F27：系统取消手势只回弹抽屉并保留未保存表单草稿，绝不误触发 onClose()
    if (e.type === 'pointercancel') {
      springBack();
      return;
    }

    const totalDy = e.clientY - d.startY;
    const elapsed = Math.max(16, performance.now() - d.startTs);
    const velocity = totalDy / elapsed;

    if (shouldDismissSheet(totalDy, velocity)) {
      hapticStep();
      if (sheetRef.current) {
        sheetRef.current.style.transition = 'transform 180ms cubic-bezier(0.32, 0.72, 0, 1)';
        sheetRef.current.style.transform = 'translate3d(0, 100%, 0)';
      }
      if (backdropRef.current) {
        backdropRef.current.style.transition = 'opacity 180ms ease-out';
        backdropRef.current.style.opacity = '0';
      }
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
      }
      dismissTimerRef.current = window.setTimeout(() => {
        dismissTimerRef.current = null;
        onClose();
      }, 165);
    } else {
      springBack();
    }
  };

  return createPortal(
    <div
      ref={modalA11y.ref}
      {...modalA11y.dialogProps}
      className={`fixed inset-0 ${zIndexClass} flex items-end sm:items-center justify-center sheet-safe-top sm:p-4`}
    >
      {/* 暗场遮罩（零 backdrop-blur 保 120Hz，点按关闭） */}
      <div
        ref={backdropRef}
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-black/75 animate-fadeIn"
      />

      {/* 抽屉本体 */}
      <div
        ref={sheetRef}
        data-testid="bottom-sheet"
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className={`relative z-10 w-full max-w-lg ${theme.surfaceElevated} border-t sm:border ${theme.cardBorder} rounded-t-[28px] sm:rounded-[28px] sheet-specular max-h-full sheet-max-h flex flex-col overflow-hidden ${
          dragging || entered ? '' : 'animate-sheet-enter'
        }`}
      >
        {/* 顶部手势拖拽抓手 */}
        <div
          onPointerDown={(e) => beginDrag(e, false)}
          className="pt-2.5 pb-1 flex flex-col items-center cursor-grab active:cursor-grabbing select-none shrink-0 touch-none"
        >
          <span className="w-9 h-1 rounded-full bg-white/15" aria-hidden="true" />
        </div>

        {/* 抽屉头部 */}
        {!hideHeader && (
          <div
            onPointerDown={(e) => beginDrag(e, false)}
            className={`px-5 pt-1.5 pb-3.5 flex items-center justify-between gap-3 border-b ${theme.cardInnerBorder} shrink-0 select-none`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {headerIcon && <span className="shrink-0">{headerIcon}</span>}
              <div className="min-w-0">
                <h3 className="text-[15px] font-semibold tracking-tight text-white truncate">{title}</h3>
                {subtitle && <p className="text-[11px] text-slate-400 truncate mt-0.5">{subtitle}</p>}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {headerRight}
              <button
                type="button"
                onClick={onClose}
                aria-label={closeLabel ?? `关闭${title}`}
                className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.1] text-slate-300 hover:text-white flex items-center justify-center cursor-pointer active:scale-90 transition-transform transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* 主体可滚动内容区 */}
        <div
          ref={bodyRef}
          onPointerDown={(e) => beginDrag(e, true)}
          className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-5 py-4"
        >
          {children}
        </div>

        {/* 底部固定区（可选） */}
        {footer && (
          <div className={`px-5 pt-3 pb-5 pb-safe border-t ${theme.cardInnerBorder} shrink-0`}>
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
};
