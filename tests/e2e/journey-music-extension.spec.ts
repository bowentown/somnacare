import { expect, test } from '@playwright/test';

/** 构造 0.25s 静音单声道 PCM WAV（零外部网络依赖，Web Audio / HTML5 Audio 可真解码播放） */
function makeSilentWavBuffer(): Buffer {
  const sampleRate = 8000;
  const numSamples = 2000;
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

const MOCK_LX_SCRIPT = `
/**
 * @name 极光测试音源
 * @description 隔离沙箱端到端验证音源
 * @version 1.2.0
 * @author SomnaTest
 */
const { EVENT_NAMES, on, send } = globalThis.lx;
on(EVENT_NAMES.request, async ({ action, info }) => {
  if (action === 'search') {
    return [
      { id: 'moon_1', name: '月光水宫', singer: '极光乐团', albumName: '静夜集', duration: 185 },
      { id: 'star_2', name: '星尘摇篮曲', singer: '深空弦乐', albumName: '静夜集', duration: 210 },
    ];
  }
  if (action === 'musicUrl') {
    return 'https://mock.music.example/' + info.musicInfo.id + '.wav';
  }
  if (action === 'lyric') {
    return '[00:00.00]月光洒落在水宫台阶\\n[00:06.50]呼吸随潮汐缓缓沉降\\n[00:14.00]今夜好眠';
  }
  return null;
});
send(EVENT_NAMES.inited, {
  sources: {
    wy: { name: '网易云', actions: ['search', 'musicUrl', 'lyric'], qualitys: ['128k', '320k', 'flac'] },
    kw: { name: '酷我', actions: ['search', 'musicUrl', 'lyric'], qualitys: ['128k', '320k'] },
  },
});
`;

test('自由音乐全链路：导入洛雪音源 → 搜索 → 收藏 → 播放与全局 Mini 胶囊 → 歌词与助眠定时', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  const wavBytes = makeSilentWavBuffer();
  await page.route('https://mock.music.example/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'audio/wav',
      body: wavBytes,
    });
  });

  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  await page.evaluate(() => {
    localStorage.setItem('somnacare_onboarded_v1', '1');
    localStorage.removeItem('somnacare_music_state_v1');
    sessionStorage.clear();
  });
  await page.reload();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(4200);

  // 1. 进入偏好 → 自由音乐
  await page.getByRole('navigation', { name: '主标签栏' }).getByRole('button', { name: '偏好', exact: true }).click();
  await expect(page.getByText('自由音乐')).toBeVisible({ timeout: 8000 });
  await page.getByText('自由音乐').click();
  await expect(page.getByRole('heading', { name: '自由音乐' })).toBeVisible({ timeout: 8000 });

  // 2. 粘贴并导入洛雪自定义音源（自动在隔离 Web Worker 沙箱验证）
  const codeArea = page.getByLabel('洛雪音源脚本源码');
  await expect(codeArea).toBeVisible();
  await codeArea.fill(MOCK_LX_SCRIPT);
  await page.getByRole('button', { name: '验证并导入洛雪音源' }).click();

  // 导入成功后自动进入搜索栏并显示音源名称
  await expect(page.getByRole('button', { name: '极光测试音源' })).toBeVisible({ timeout: 8000 });

  // 3. 搜索曲目并收藏第一首
  await page.getByLabel('搜索歌曲或歌手').fill('月光');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(page.getByText('月光水宫')).toBeVisible({ timeout: 8000 });
  await expect(page.getByText('星尘摇篮曲')).toBeVisible();

  await page.getByRole('button', { name: '收藏「月光水宫」' }).click();
  await page.getByRole('tab', { name: /收藏 \(1\)/ }).click();
  await expect(page.getByText('月光水宫', { exact: true })).toBeVisible();

  // 4. 点击播放 → 全局 Mini 胶囊条浮出
  await page.getByRole('button', { name: /月光水宫/ }).first().click();
  const miniBar = page.getByTestId('mini-music-bar');
  await expect(miniBar).toBeVisible({ timeout: 8000 });
  await expect(miniBar).toContainText('月光水宫');

  // 5. 返回并切至「趋势」主 Tab → Mini 胶囊条跨页常驻
  await page.getByRole('button', { name: '返回' }).click();
  await page.waitForTimeout(300);
  await page.getByRole('navigation', { name: '主标签栏' }).getByRole('button', { name: '趋势', exact: true }).click();
  await expect(miniBar).toBeVisible();

  // 6. 展开底部播放面板 → 设定 30 分钟助眠淡出 + 查看滚动歌词
  await page.getByRole('button', { name: '展开播放器：月光水宫' }).click();
  await expect(page.getByRole('dialog', { name: '音乐播放控制面板' })).toBeVisible({ timeout: 5000 });
  await page.getByRole('button', { name: '30分' }).click();
  await expect(page.getByText(/剩余 \d{2}:\d{2}/)).toBeVisible();

  await page.getByRole('tab', { name: '歌词' }).click();
  await expect(page.getByText('月光洒落在水宫台阶')).toBeVisible({ timeout: 5000 });

  // 7. 停止并关闭播放器 → Mini 胶囊完全隐藏
  await page.getByRole('button', { name: '停止并关闭播放器' }).click();
  await expect(miniBar).toHaveCount(0);

  expect(pageErrors).toEqual([]);
});
