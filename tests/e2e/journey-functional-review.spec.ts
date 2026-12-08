import { expect, test } from '@playwright/test';
import {
  dstr,
  mkRecord,
  mockNativeUsage,
  navTo,
  NIGHT_SCHEMA,
  openAt,
  seed,
  synthEvents,
  watchErrors,
} from './_journeyHelpers';

test('F01：编辑记录日期冲突时须明确确认，取消后两条记录与梦记均完整保留', async ({ page }) => {
  const errors = watchErrors(page);
  const d1 = '2026-12-06';
  const d2 = '2026-12-07';
  const recA = { ...mkRecord(d1, '22:30', '06:30', 84), id: 'night-a', dreamNotes: 'A 梦记' };
  const recB = { ...mkRecord(d2, '23:30', '07:30', 92), id: 'night-b', dreamNotes: 'B 珍贵梦记' };
  await seed(page, [recB, recA], NIGHT_SCHEMA);
  await openAt(page, 9, 0);

  await navTo(page, '趋势');
  await page.getByRole('button', { name: /历史记录/ }).click();
  await page.waitForTimeout(300);

  // 编辑 A，将日期改为已有夜睡 B 的 2026-12-07
  await page.getByRole('button', { name: `编辑 ${d1} 22:30 的睡眠记录` }).click();
  await page.locator('#ml-date').fill(d2);
  await page.getByRole('button', { name: '保存修改' }).click();

  // 必须弹出覆盖确认弹窗，取消后 B 与梦记完好无损
  await expect(page.getByText('确认覆盖已有记录')).toBeVisible();
  await expect(page.getByText(/包含已写梦境笔记/)).toBeVisible();
  await page.getByRole('button', { name: '取消' }).click();

  const afterCancel = await page.evaluate(() => JSON.parse(localStorage.getItem('somnacare_sleep_records') || '[]'));
  expect(afterCancel).toHaveLength(2);
  expect(afterCancel.find((r: any) => r.id === 'night-b')?.dreamNotes).toBe('B 珍贵梦记');

  // 再次保存并显式点「确认覆盖」，B 才被替换
  await page.getByRole('button', { name: '保存修改' }).click();
  await expect(page.getByText('确认覆盖已有记录')).toBeVisible();
  await page.getByRole('button', { name: '确认覆盖' }).click();
  await page.waitForTimeout(250);

  const afterConfirm = await page.evaluate(() => JSON.parse(localStorage.getItem('somnacare_sleep_records') || '[]'));
  expect(afterConfirm).toHaveLength(1);
  expect(afterConfirm[0].id).toBe('night-a');
  expect(afterConfirm[0].date).toBe(d2);
  expect(errors).toEqual([]);
});

test('F04：自动提议点「改一下」后取消补录，提议保持可见不被提前消费', async ({ page }) => {
  const errors = watchErrors(page);
  const fixed = new Date();
  fixed.setHours(8, 10, 0, 0);
  const events = synthEvents(fixed);
  await mockNativeUsage(page, {
    events,
    usageDays: [{ date: dstr(-1, fixed), lastActive: '23:30', firstActive: '07:10', nightPickups: 0 }],
  });
  await page.clock.install({ time: fixed });
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(4200);

  await expect(page.getByText('昨晚的手机使用')).toBeVisible();
  await page.getByRole('button', { name: '改一下' }).click();
  await expect(page.getByRole('dialog', { name: '手动补录睡眠记录' })).toBeVisible();

  // 关闭弹窗不保存
  await page.getByRole('button', { name: '关闭' }).click();
  await page.waitForTimeout(200);

  // 原提议仍可见且未写入 somnacare_proposal_handled
  await expect(page.getByText('昨晚的手机使用')).toBeVisible();
  const handled = await page.evaluate(() => localStorage.getItem('somnacare_proposal_handled'));
  expect(handled).toBeNull();
  expect(errors).toEqual([]);
});

test('F05 & F06：历史记录点按弹出完整详情并同步趋势，首页最近一晚覆盖旧焦点', async ({ page }) => {
  const errors = watchErrors(page);
  const dOlder = '2026-12-06';
  const dLatest = '2026-12-07';
  const rLatest = { ...mkRecord(dLatest, '23:30', '07:30', 92), id: 'r-latest' };
  const rOlder = { ...mkRecord(dOlder, '22:30', '06:30', 81), id: 'r-older', dreamNotes: '海上灯塔梦境' };
  const rNap = {
    ...mkRecord(dLatest, '13:30', '14:15', 70),
    id: 'r-nap',
    durationMinutes: 45,
    kind: 'nap',
  };
  await seed(page, [rLatest, rNap, rOlder], NIGHT_SCHEMA);
  await openAt(page, 9, 0);

  // 1) 趋势 → 历史记录 → 点按前一晚，立即打开对应记录详情抽屉
  await navTo(page, '趋势');
  await page.getByRole('button', { name: /历史记录/ }).click();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: new RegExp(`${dOlder}.*夜睡.*详情`) }).click();
  await expect(page.getByTestId('record-detail-sheet')).toBeVisible();
  await expect(page.getByTestId('record-detail-time')).toContainText('22:30 – 06:30');
  await expect(page.getByTestId('record-detail-sheet')).toContainText('海上灯塔梦境');

  // 点「在月晷中定位」返回趋势主屏，底层月晷精准切到 22:30 – 06:30
  await page.getByRole('button', { name: '在月晷中定位' }).click();
  await page.waitForTimeout(300);
  await expect(page.getByTestId('sanctuary-time')).toContainText('22:30');

  // 2) F05 补充：回到首页点击「昨晚睡眠」主卡，必须覆盖趋势残留旧焦点，切回最近一晚 23:30 – 07:30
  await navTo(page, '睡眠');
  await page.getByRole('button', { name: '查看最近一晚睡眠详情，跳转到趋势' }).click();
  await page.waitForTimeout(350);
  await expect(page.getByTestId('sanctuary-time')).toContainText('23:30');

  // 3) F06：历史记录中小睡同样可点开完整详情（不再硬编码夜睡或无响应）
  await page.getByRole('button', { name: /历史记录/ }).click();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: new RegExp(`${dLatest}.*小睡.*详情`) }).click();
  await expect(page.getByTestId('record-detail-sheet')).toBeVisible();
  await expect(page.getByTestId('record-detail-time')).toContainText('13:30 – 14:15');
  expect(errors).toEqual([]);
});

test('F07：床头夜钟点「我醒了」立刻锁定结束时刻，填表等待 30 分钟不计入睡眠时长', async ({ page }) => {
  const errors = watchErrors(page);
  const start = new Date(2026, 11, 7, 23, 30, 0, 0);
  await seed(page, [], {
    ...NIGHT_SCHEMA,
    somnacare_activesleep_start: String(start.getTime()),
  });
  const wakeAt = new Date(2026, 11, 8, 7, 30, 0, 0);
  await page.clock.install({ time: wakeAt });
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(4200);

  // 因存在未结束监测会话，自动打开 ActiveSleepModal
  await expect(page.getByRole('button', { name: /我醒了/ })).toBeVisible();
  await page.getByRole('button', { name: /我醒了/ }).click();
  await expect(page.getByText(/已锁定醒来时刻 07:30/)).toBeVisible();

  // 填写晨检表单耗时 30 分钟（推进到 08:00）再提交
  await page.clock.runFor(30 * 60 * 1000);
  await page.getByRole('button', { name: '生成睡眠质量分析报告' }).click();
  await page.waitForTimeout(250);

  const recs = await page.evaluate(() => JSON.parse(localStorage.getItem('somnacare_sleep_records') || '[]'));
  expect(recs).toHaveLength(1);
  expect(recs[0].bedtime).toBe('23:30');
  expect(recs[0].wakeTime).toBe('07:30');
  // 480m 在床窗口 - 15m 默认入睡耗时 - 5m 默认夜醒 1 次 = 460m；绝不含填表等待的 30 分钟（否则为 490m）
  expect(recs[0].durationMinutes).toBe(460);
  expect(errors).toEqual([]);
});

test('F24：全量备份恢复提示等待刷新期间，旧一次性闹钟绝不覆写已恢复的新档案', async ({ page }) => {
  const errors = watchErrors(page);
  const profileA = {
    name: '恢复前档案 A',
    age: 28,
    targetBedtime: '23:30',
    targetWakeTime: '07:30',
    targetDurationHours: 8,
    themeColor: 'midnight',
    alarms: [
      {
        id: 'one-shot-901',
        time: '09:01',
        label: '旧一次性闹钟',
        enabled: true,
        repeatDays: [],
        tone: 'gentle_chime',
        vibrate: true,
        smartWakeEnabled: false,
        smartWakeWindowMinutes: 20,
      },
    ],
  };
  await seed(page, [mkRecord('2026-12-06', '23:30', '07:30', 85)], {
    ...NIGHT_SCHEMA,
    somnacare_user_profile: JSON.stringify(profileA),
  });
  await openAt(page, 9, 0);

  await navTo(page, '偏好');
  await page.getByRole('button', { name: /数据备份/ }).click();
  await page.waitForTimeout(300);

  const backupB = {
    app: 'somnacare',
    schema: 3,
    exportedAt: '2026-12-08T01:00:00.000Z',
    dateSchema: 'night-v1',
    records: [mkRecord('2026-12-07', '23:00', '07:00', 93)],
    profile: { ...profileA, name: '恢复后档案 B', alarms: [] },
    travel: null,
    moments: [],
    chat: [],
    petPrefs: { enabled: false },
    slices: {},
  };

  await page.locator('input[type="file"][accept=".json"]').setInputFiles({
    name: 'backup-b.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backupB), 'utf-8'),
  });
  await expect(page.getByText('导入全量备份')).toBeVisible();
  await page.getByRole('button', { name: '覆盖导入' }).click();
  await expect(page.getByText('全量备份已恢复')).toBeVisible();

  // 不点「立即刷新」，推进 70 秒跨过旧一次性闹钟 09:01
  await page.clock.runFor(70_000);
  const diskProfile = await page.evaluate(() => JSON.parse(localStorage.getItem('somnacare_user_profile') || '{}'));
  expect(diskProfile.name).toBe('恢复后档案 B');
  expect(diskProfile.alarms).toEqual([]);
  expect(errors).toEqual([]);
});

test('F27：三大手势收到 pointercancel 时均回弹还原，不切主分区、不出子页栈、不关补录抽屉丢草稿', async ({ page }) => {
  const errors = watchErrors(page);
  await seed(page, [mkRecord('2026-12-07', '23:30', '07:30', 90)], NIGHT_SCHEMA);
  await openAt(page, 10, 0);

  // 1) 主分区横滑超阈值后被系统 pointercancel，必须停留在「睡眠」分区
  await page.evaluate(() => {
    const track = document.querySelector('.swipe-track') as HTMLElement;
    track.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 11, clientX: 300, clientY: 220, isPrimary: true, bubbles: true }));
    track.dispatchEvent(new PointerEvent('pointermove', { pointerId: 11, clientX: 80, clientY: 220, isPrimary: true, bubbles: true, cancelable: true }));
    track.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 11, clientX: 80, clientY: 220, isPrimary: true, bubbles: true }));
  });
  await page.waitForTimeout(350);
  await expect(page.getByRole('navigation', { name: '主标签栏' }).getByRole('button', { name: '睡眠' })).toHaveAttribute('aria-current', 'page');

  // 2) 外观子页右滑超阈值后被 pointercancel，必须仍停留在外观子页
  await navTo(page, '偏好');
  await page.getByRole('button', { name: /界面主题/ }).click();
  await page.waitForTimeout(350);
  await expect(page.getByRole('heading', { name: '外观与主题' })).toBeVisible();
  await page.evaluate(() => {
    const sub = document.querySelector('[data-subpage-phase="in"]') as HTMLElement;
    sub.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 12, clientX: 30, clientY: 240, isPrimary: true, bubbles: true }));
    sub.dispatchEvent(new PointerEvent('pointermove', { pointerId: 12, clientX: 280, clientY: 240, isPrimary: true, bubbles: true, cancelable: true }));
    sub.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 12, clientX: 280, clientY: 240, isPrimary: true, bubbles: true }));
  });
  await page.waitForTimeout(350);
  await expect(page.getByRole('heading', { name: '外观与主题' })).toBeVisible();
  await page.getByRole('button', { name: '返回' }).click();
  await page.waitForTimeout(300);

  // 3) 补录抽屉填写草稿后下拉超阈值触发 pointercancel，抽屉必须保留且草稿不丢失
  await navTo(page, '睡眠');
  await page.getByRole('button', { name: '快速补录' }).click();
  await expect(page.getByTestId('bottom-sheet')).toBeVisible();
  const textarea = page.locator('textarea');
  await textarea.fill('重要梦境草稿');
  await page.evaluate(() => {
    const sheet = document.querySelector('[data-testid="bottom-sheet"]') as HTMLElement;
    const handle = sheet.firstElementChild as HTMLElement;
    handle.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 13, clientX: 160, clientY: 200, isPrimary: true, bubbles: true }));
    sheet.dispatchEvent(new PointerEvent('pointermove', { pointerId: 13, clientX: 160, clientY: 360, isPrimary: true, bubbles: true }));
    sheet.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 13, clientX: 160, clientY: 360, isPrimary: true, bubbles: true }));
  });
  await page.waitForTimeout(350);
  await expect(page.getByTestId('bottom-sheet')).toBeVisible();
  await expect(textarea).toHaveValue('重要梦境草稿');
  expect(errors).toEqual([]);
});

test('§11.2：320px 窄屏首页昨晚入睡/醒来时间完整展示不被截断且零横向溢出', async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 320, height: 740 });
  await seed(page, [mkRecord('2026-12-07', '23:30', '07:30', 98)], NIGHT_SCHEMA);
  await openAt(page, 9, 0);

  const timeEl = page.getByText('23:30–07:30').first();
  await expect(timeEl).toBeVisible();
  const clipped = await timeEl.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  expect(clipped).toBe(false);
  const scheduleEl = page.getByText('23:30 – 07:30').first();
  await expect(scheduleEl).toBeVisible();
  const scheduleClipped = await scheduleEl.evaluate((el) => {
    const parent = el.parentElement;
    return el.scrollWidth > el.clientWidth + 1 || (parent ? parent.scrollWidth > parent.clientWidth + 1 : false);
  });
  expect(scheduleClipped).toBe(false);
  const overflowX = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflowX).toBe(false);
  expect(errors).toEqual([]);
});
