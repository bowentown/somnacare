import { expect, test } from '@playwright/test';

/**
 * 运行时冒烟（第 36 轮）：三条最低限度的"真渲染"用例，锁住静态护栏
 * 挡不住的缺陷类别：
 *  1. 五分区同时渲染（滑动轨道常驻，缺一个就是结构性回归）
 *  2. 月晷水宫画布真渲染且支持切晚同步（验证趋势主卡 Canvas 非空白，且
 *     切到不同夜晚后日期与得分即时联动）
 *  3. 生成评估产出结果（云端无 key 时走本地兜底，链路必须活着）
 */

const seed = async (page: import('@playwright/test').Page) => {
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  await page.evaluate(() => {
    const mk = (date: string, score: number, bed: string, wake: string, dur: number) => ({
      id: 'r-' + date, date, bedtime: bed, wakeTime: wake, durationMinutes: dur,
      deepSleepMinutes: 90, lightSleepMinutes: 300, remSleepMinutes: 70, awakeMinutes: 10,
      sleepScore: score, sleepEfficiency: 90, latencyMinutes: 12, wakeCount: 1,
    });
    localStorage.setItem('somnacare_sleep_records', JSON.stringify([
      mk('2026-10-04', 100, '23:10', '07:10', 470),
      mk('2026-10-03', 86, '23:30', '07:20', 460),
      mk('2026-10-02', 74, '00:10', '07:30', 430),
    ]));
    localStorage.setItem('somnacare_onboarded_v1', '1');
    localStorage.removeItem('somnacare_analysis_v1');
    sessionStorage.clear();
  });
  await page.reload();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(4200);   // 开屏动画播完
};

test('分区懒渲染：首帧只渲染当前分区，访问后挂载且常驻', async ({ page }) => {
  // 第 74 轮性能改造：滑动轨道常驻（布局不变），分区内容按需挂载——
  // 首帧只有「今天」，趋势/AI/护眼/偏好在首次访问时挂载并保留
  await seed(page);
  const texts = await page.evaluate(() => document.body.innerText);
  expect(texts).toMatch(/早安|午后小睡|今晚准备入睡|该睡了/);   // 睡眠主卡（时段自适应标题）
  expect(texts).not.toContain('大肥鱼的朋友圈');   // 未访问的分区不渲染

  const visit = async (tab: string, marker: string) => {
    await page.getByRole('navigation', { name: '主标签栏' }).getByRole('button', { name: tab, exact: true }).click();
    // 断言驱动等待（第 88 轮）：分区 React.lazy 后 chunk 加载在高负载下
    // 偶超固定 400ms 窗口（假红）——等 marker 真正可见再读全文
    await expect(page.getByText(marker).first()).toBeVisible({ timeout: 8000 });
    const t = await page.evaluate(() => document.body.innerText);
    expect(t).toContain(marker);
  };
  await visit('AI顾问', '大肥鱼的朋友圈');
  await visit('护眼', '护眼滤镜');
  await visit('偏好', '界面主题');
  // 回到今天：访问过的分区保持挂载，今天的内容仍在；非活动分区必须设置 inert + aria-hidden 退出无障碍树（R14）
  await visit('睡眠', '梦境漫游');
  const paneA11y = await page.evaluate(() =>
    [...document.querySelectorAll('.swipe-pane')].map((el) => ({
      ariaHidden: el.getAttribute('aria-hidden'),
      inert: (el as HTMLElement).inert === true || el.hasAttribute('inert'),
    })),
  );
  expect(paneA11y).toHaveLength(5);
  expect(paneA11y[0]).toEqual({ ariaHidden: null, inert: false });
  for (let i = 1; i < 5; i += 1) {
    expect(paneA11y[i]).toEqual({ ariaHidden: 'true', inert: true });
  }
});

test('趋势月晷水宫真渲染且切晚读数自洽', async ({ page }) => {
  await seed(page);
  await page.getByRole('navigation', { name: '主标签栏' }).getByRole('button', { name: '趋势' }).click();
  await page.waitForTimeout(380);
  const canvas = page.getByTestId('monument-canvas');
  await canvas.waitFor({ state: 'visible', timeout: 10000 });
  await expect(page.getByTestId('sanctuary-score')).toHaveText(/^\d{2,3}$/);
  await expect(page.getByTestId('sanctuary-time')).toContainText('23:10');

  // 确认 Retina Canvas 已真实绘制非透明像素（防止渲染异常白屏/黑屏）
  const painted = await page.evaluate(() => {
    const c = document.querySelector('[data-testid="monument-canvas"]') as HTMLCanvasElement | null;
    if (!c || c.width === 0 || c.height === 0) return false;
    const ctx = c.getContext('2d');
    if (!ctx) return false;
    const px = ctx.getImageData(Math.floor(c.width / 2), Math.floor(c.height / 3), 1, 1).data;
    return px[3] > 200 && (px[0] + px[1] + px[2]) > 20;
  });
  expect(painted).toBe(true);

  // 点击第一晚按钮，起卧时段与日期即时切到最早一晚（00:10）
  const latestDate = await page.getByTestId('sanctuary-date').textContent();
  await page.getByTestId('sanctuary-rail').locator('button').first().click();
  await expect(page.getByTestId('sanctuary-time')).toContainText('00:10');
  await expect(page.getByTestId('sanctuary-date')).not.toHaveText(latestDate || '');
});

test('生成评估产出结果（本地兜底链路存活）', async ({ page }) => {
  await seed(page);
  await page.getByRole('navigation', { name: '主标签栏' }).getByRole('button', { name: 'AI顾问' }).click();
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes('睡眠医学完整评估'));
    btn?.click();
  });
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => /生成评估|刷新评估/.test(b.textContent || ''));
    btn?.click();
  });
  await page.waitForTimeout(2500);
  const texts = await page.evaluate(() => document.body.innerText);
  // 本地兜底结果渲染（评估卡出现内容），且未触发错误边界
  expect(texts).not.toContain('应用界面出现小状况');
  expect(texts.includes('刷新评估') || texts.includes('深睡机能恢复')).toBeTruthy();
});
