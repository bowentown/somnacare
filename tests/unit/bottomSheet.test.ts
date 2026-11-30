import { describe, expect, it } from 'vitest';
import { computeSheetDragOffset, shouldDismissSheet } from '../../src/shared/ui/BottomSheet';

describe('BottomSheet 手势物理与关闭阈值', () => {
  it('向下拖拽 1:1 跟手，向上拉施加橡皮筋阻尼且限制最大负位移', () => {
    expect(computeSheetDragOffset(0)).toBe(0);
    expect(computeSheetDragOffset(64)).toBe(64);
    expect(computeSheetDragOffset(-50)).toBeCloseTo(-9, 5);
    expect(computeSheetDragOffset(-300)).toBe(-28);
    expect(computeSheetDragOffset(Number.NaN)).toBe(0);
  });

  it('下拉超过 90px 或快速轻扫（>28px 且速度 >0.55px/ms）触发关闭', () => {
    expect(shouldDismissSheet(40, 0.2)).toBe(false);
    expect(shouldDismissSheet(95, 0.1)).toBe(true);
    expect(shouldDismissSheet(35, 0.7)).toBe(true);
    expect(shouldDismissSheet(15, 0.9)).toBe(false);
    expect(shouldDismissSheet(-20, 1.0)).toBe(false);
  });
});
