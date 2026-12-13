import { expect, test } from '@playwright/test';

/** 构造 3s 静音单声道 PCM WAV（零外部网络依赖，Web Audio / HTML5 Audio 可真解码播放且不会在步骤中途播完切歌） */
function makeSilentWavBuffer(): Buffer {
  const sampleRate = 8000;
  const numSamples = 24000;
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
const { EVENT_NAMES, on, send, request, utils } = globalThis.lx;
on(EVENT_NAMES.request, async ({ action, info }) => {
  if (action === 'search') {
    return [
      { id: 'moon_1', name: '月光水宫', singer: '极光乐团', albumName: '静夜集', duration: 185 },
      { id: 'star_2', name: '星尘摇篮曲', singer: '深空弦乐', albumName: '静夜集', duration: 210 },
    ];
  }
  if (action === 'musicUrl') {
    const sig = utils.crypto.md5(info.musicInfo.id);
    const tag = utils.buffer.bufToString(utils.buffer.from('5pyI5YWJ===', 'base64'));
    return new Promise((resolve, reject) => {
      request('https://mock.music.example/resolve', {
        method: 'POST',
        form: { id: info.musicInfo.id, sig, tag },
      }, (err, resp, body) => {
        if (err) reject(err);
        else resolve(body && body.url ? body.url : '');
      });
    });
  }
  if (action === 'lyric') {
    return {
      lyric: '[00:00.00]月光洒落在水宫台阶\\n[00:06.50]呼吸随潮汐缓缓沉降\\n[00:14.00]今夜好眠',
      tlyric: '[00:00.00]Moonlight rests upon the sanctuary steps\\n[00:06.50]Breath settles softly with the tide',
    };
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
  const workerFormBodies: string[] = [];
  await page.route('https://mock.music.example/resolve', async (route) => {
    const req = route.request();
    const body = req.postData() || '';
    workerFormBodies.push(body);
    const params = new URLSearchParams(body);
    const id = params.get('id') || 'moon_1';
    const sig = params.get('sig') || '';
    const tag = params.get('tag') || '';
    const ct = req.headers()['content-type'] || '';
    if (!ct.includes('application/x-www-form-urlencoded') || sig.length !== 32 || tag !== '月光') {
      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'bad worker form/md5' }) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ url: `https://mock.music.example/${id}.wav` }),
    });
  });
  await page.route('https://mock.music.example/*.wav', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'audio/wav',
      body: wavBytes,
    });
  });

  await page.route('https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        cdlist: [
          {
            dissname: '静夜伴眠歌单',
            nickname: '小鲸鱼',
            total_song_num: 2,
            songlist: [
              {
                mid: 'qq_dup_1',
                id: 1001,
                name: '月光水宫',
                singer: [{ name: '极光乐团' }],
                album: { name: '静夜集', mid: '' },
                interval: 185,
              },
              {
                mid: 'qq_new_2',
                id: 1002,
                name: '晚风来信',
                singer: [{ name: '林深见鹿' }],
                album: { name: '微光夜色', mid: '' },
                interval: 224,
              },
            ],
          },
        ],
      }),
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

  // 3. 搜索曲目、收藏两首并在收藏页即时筛选
  await page.getByLabel('搜索歌曲或歌手').fill('月光');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(page.getByText('月光水宫')).toBeVisible({ timeout: 8000 });
  await expect(page.getByText('星尘摇篮曲')).toBeVisible();

  await page.getByRole('button', { name: '收藏「月光水宫」' }).click();
  await page.getByRole('button', { name: '收藏「星尘摇篮曲」' }).click();
  await page.getByRole('tab', { name: /收藏 \(2\)/ }).click();
  await expect(page.getByText('月光水宫', { exact: true })).toBeVisible();

  // 核验「听过自动缓存（500MB LRU）」默认开启并可自由切换
  const autoCacheSwitch = page.getByRole('switch', { name: '听过自动缓存' });
  await expect(autoCacheSwitch).toBeVisible();
  await expect(autoCacheSwitch).toHaveAttribute('aria-checked', 'true');
  await autoCacheSwitch.click();
  await expect(autoCacheSwitch).toHaveAttribute('aria-checked', 'false');
  await autoCacheSwitch.click();
  await expect(autoCacheSwitch).toHaveAttribute('aria-checked', 'true');

  const favFilter = page.getByLabel('筛选收藏曲目');
  await favFilter.fill('水宫');
  await expect(page.getByText('月光水宫', { exact: true })).toBeVisible();
  await expect(page.getByText('星尘摇篮曲', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '清空收藏筛选' }).click();
  await expect(page.getByText('星尘摇篮曲', { exact: true })).toBeVisible();

  // 3b. 免登录导入 QQ 音乐外部歌单 → 预览自动去重并批量导入我的收藏
  await page.getByRole('button', { name: '导入歌单' }).click();
  const importDialog = page.getByRole('dialog', { name: '导入外部歌单面板' });
  await expect(importDialog).toBeVisible({ timeout: 5000 });
  await importDialog
    .getByLabel('外部歌单分享链接或歌单 ID')
    .fill('分享歌单《静夜伴眠》https://y.qq.com/n/ryqq/playlist/900123456 @QQ音乐');
  await importDialog.getByRole('button', { name: '解析歌单' }).click();
  await expect(importDialog.getByText('静夜伴眠歌单')).toBeVisible({ timeout: 6000 });
  await expect(importDialog.getByText('已在收藏', { exact: true })).toBeVisible();
  await expect(importDialog.getByText('晚风来信')).toBeVisible();
  await importDialog.getByRole('button', { name: '导入选中 (1 首) 到我的收藏' }).click();
  await expect(importDialog).toHaveCount(0);
  await expect(page.getByRole('tab', { name: /收藏 \(3\)/ })).toBeVisible();
  await expect(page.getByText('晚风来信', { exact: true })).toBeVisible();

  // 4. 点击播放 → 全局 Mini 胶囊条浮出，并将第二首插队到下一首播放
  await page.getByRole('button', { name: /月光水宫/ }).first().click();
  const miniBar = page.getByTestId('mini-music-bar');
  await expect(miniBar).toBeVisible({ timeout: 8000 });
  await expect(miniBar).toContainText('月光水宫');
  await page.getByRole('button', { name: '下一首播放「星尘摇篮曲」' }).click();

  // 4b. 验证「最近播放」芯片记录刚才播放的曲目 + 「批量管理」多选与退出
  await page.getByRole('button', { name: /最近播放 \(1\)/ }).click();
  await expect(page.getByText('最近播放 1 首')).toBeVisible();
  await expect(page.getByRole('button', { name: /月光水宫.*极光乐团/ })).toBeVisible();
  await page.getByRole('button', { name: /我的收藏 \(3\)/ }).click();
  await page.getByRole('button', { name: '批量管理' }).click();
  await expect(page.getByTestId('favorites-batch-bar')).toBeVisible();
  await page.getByRole('button', { name: '全选', exact: true }).click();
  await expect(page.getByRole('button', { name: '批量缓存 (3)' })).toBeVisible();
  await page.getByRole('button', { name: '完成管理' }).click();

  // 5. 返回并切至「睡眠」首页核验「睡前歌单伴听」快捷条，再切至「趋势」核验 Mini 胶囊跨页常驻
  await page.getByRole('button', { name: '返回' }).click();
  await page.waitForTimeout(300);
  await page.getByRole('navigation', { name: '主标签栏' }).getByRole('button', { name: '睡眠', exact: true }).click();
  await expect(page.getByTestId('today-music-shortcut')).toBeVisible();
  await expect(page.getByTestId('today-music-shortcut')).toContainText('3 首');
  await page.getByRole('navigation', { name: '主标签栏' }).getByRole('button', { name: '趋势', exact: true }).click();
  await expect(miniBar).toBeVisible();

  // 6. 展开极光黑胶播放面板 → 验证唱片舞台、定时淡出、待播队列抽屉
  await page.getByRole('button', { name: '展开播放器：月光水宫' }).click();
  await expect(page.getByRole('dialog', { name: '音乐播放控制面板' })).toBeVisible({ timeout: 5000 });
  await expect(page.getByTestId('aurora-vinyl-disc')).toBeVisible();

  await page.getByRole('button', { name: '设置助眠定时淡出' }).click();
  await page.getByRole('button', { name: '30分' }).click();
  await expect(page.getByText(/剩余 \d{2}:\d{2}/).first()).toBeVisible();

  // 打开待播队列面板核验曲目并关闭
  await page.getByRole('button', { name: /打开待播队列/ }).click();
  const queueDialog = page.getByRole('dialog', { name: '待播队列面板' });
  await expect(queueDialog).toBeVisible({ timeout: 4000 });
  await expect(queueDialog).toContainText('星尘摇篮曲');
  await queueDialog.getByRole('button', { name: /关闭/ }).click();

  // 7. 切到无框双语影院歌词 → 验证双语译文、±0.5s 偏移校准与桌面歌词配置抽屉
  await page.getByRole('tab', { name: '歌词' }).click();
  await expect(page.getByText('月光洒落在水宫台阶')).toBeVisible({ timeout: 5000 });
  await expect(page.getByText('Moonlight rests upon the sanctuary steps')).toBeVisible();

  await page.getByRole('button', { name: '歌词延后 0.5 秒' }).click();
  await expect(page.getByRole('button', { name: '重置歌词时间偏移' })).toContainText('+0.5s');

  await page.getByRole('button', { name: '桌面歌词设置', exact: true }).click();
  const dlDialog = page.getByRole('dialog', { name: '桌面歌词设置面板' });
  await expect(dlDialog).toBeVisible({ timeout: 4000 });
  await expect(dlDialog.getByTestId('desktop-lyric-preview')).toBeVisible();
  await dlDialog.getByRole('switch', { name: '开启桌面悬浮歌词' }).click();
  await dlDialog.getByRole('button', { name: /极光暗胶囊/ }).click();
  await dlDialog.getByRole('button', { name: '单行极简' }).click();
  await dlDialog.getByRole('button', { name: /关闭/ }).click();

  // 8. 停止并关闭播放器 → Mini 胶囊完全隐藏，且确认真实 Web Worker 路径执行了 md5 + base64 + form POST
  await page.getByRole('button', { name: '停止并关闭播放器' }).click();
  await expect(miniBar).toHaveCount(0);
  expect(workerFormBodies.length).toBeGreaterThanOrEqual(1);
  expect(workerFormBodies[0]).toContain('id=moon_1');
  expect(workerFormBodies[0]).toContain('sig=');

  // 9. 模拟覆盖更新/强杀进程后的完整冷启动重载：验证音源、导入的 3 首收藏歌单与最近播放 100% 持久保留
  await page.evaluate(() => {
    sessionStorage.setItem('somnacare_splash_shown', '1');
  });
  await page.reload();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(800);

  await page.getByRole('navigation', { name: '主标签栏' }).getByRole('button', { name: '偏好', exact: true }).click();
  await expect(page.getByText('1 音源 · 3 收藏')).toBeVisible({ timeout: 8000 });
  await page.getByText('自由音乐').click();
  await expect(page.getByRole('tab', { name: /收藏 \(3\)/ })).toBeVisible({ timeout: 8000 });
  await expect(page.getByRole('tab', { name: /音源 \(1\)/ })).toBeVisible();
  await page.getByRole('tab', { name: /收藏 \(3\)/ }).click();
  await expect(page.getByText('晚风来信', { exact: true })).toBeVisible();
  await expect(page.getByText('月光水宫', { exact: true })).toBeVisible();
  const recentChip = page.getByRole('button', { name: /最近播放 \([1-9]\d*\)/ });
  await expect(recentChip).toBeVisible();
  await recentChip.click();
  await expect(page.getByText('月光水宫', { exact: true })).toBeVisible();

  expect(pageErrors).toEqual([]);
});

test('自由音乐搜索切源竞态（F05）：A 源慢响应晚到时绝不覆盖已切换的 B 源结果', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  let releaseSlowA!: () => void;
  await page.route('https://source-a.example.test/**', async (route) => {
    await new Promise<void>((resolve) => {
      releaseSlowA = resolve;
    });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        list: [{ id: 'a1', title: 'A源过期曲目', artist: '旧源歌手', duration: 200 }],
      }),
    });
  });

  await page.route('https://source-b.example.test/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        list: [{ id: 'b1', title: 'B源正确曲目', artist: '新源歌手', duration: 210 }],
      }),
    });
  });

  await page.addInitScript(() => {
    localStorage.setItem('somnacare_onboarded_v1', '1');
    sessionStorage.setItem('somnacare_splash_shown', '1');
    localStorage.setItem(
      'somnacare_music_state_v1',
      JSON.stringify({
        sources: [
          {
            id: 'src_a',
            kind: 'custom_http',
            name: '音源A',
            enabled: true,
            addedAt: 1000,
            searchUrlTemplate: 'https://source-a.example.test/search?q={query}',
          },
          {
            id: 'src_b',
            kind: 'custom_http',
            name: '音源B',
            enabled: true,
            addedAt: 2000,
            searchUrlTemplate: 'https://source-b.example.test/search?q={query}',
          },
        ],
        activeSourceId: 'src_a',
        favorites: [],
        recentTracks: [],
        quality: '320k',
        loopMode: 'list',
        autoCacheEnabled: true,
        showTranslation: true,
      }),
    );
  });

  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(800);

  await page.getByRole('navigation', { name: '主标签栏' }).getByRole('button', { name: '偏好', exact: true }).click();
  await expect(page.getByText('自由音乐')).toBeVisible({ timeout: 8000 });
  await page.getByText('自由音乐').click();
  await expect(page.getByRole('heading', { name: '自由音乐' })).toBeVisible({ timeout: 8000 });

  // 在音源A发起慢搜索
  const searchInput = page.getByRole('searchbox', { name: '搜索歌曲或歌手' });
  await searchInput.fill('夜曲');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect.poll(() => typeof releaseSlowA).toBe('function');

  // A 在途期间切换到音源B并快速完成搜索
  await page.getByRole('button', { name: '音源B', exact: true }).click();
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(page.getByText('B源正确曲目')).toBeVisible({ timeout: 5000 });

  // 释放晚到的 A 源响应：页面仍必须只显示 B 源曲目，不得被 A 源覆盖
  releaseSlowA();
  await page.waitForTimeout(300);
  await expect(page.getByText('B源正确曲目')).toBeVisible();
  await expect(page.getByText('A源过期曲目')).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});
