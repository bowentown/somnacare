import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const MUSIC_KEY = 'somnacare_music_state_v1';

class MemoryStorage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

describe('musicStore cold-start persistence & read-only fault guard', () => {
  let prevStorage: unknown;
  let storage: MemoryStorage;

  beforeEach(() => {
    vi.resetModules();
    prevStorage = (globalThis as any).localStorage;
    storage = new MemoryStorage();
    (globalThis as any).localStorage = storage;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (prevStorage === undefined) {
      delete (globalThis as any).localStorage;
    } else {
      (globalThis as any).localStorage = prevStorage;
    }
  });

  it('冷启动时完整恢复含 extra 与带参 coverUrl 的收藏歌单、最近播放与洛雪音源（防 TDZ 清库回归）', async () => {
    const persisted = {
      sources: [
        {
          id: 'lx_main',
          kind: 'lx_script',
          name: '测试洛雪源',
          version: '2.1.0',
          author: 'Somna',
          enabled: true,
          addedAt: 1700000000000,
          scriptCode: '/* lx script */',
          lxSources: {
            tx: { name: 'QQ', qualitys: ['128k', '320k'] },
            wy: { name: '网易云', qualitys: ['128k', '320k', 'flac'] },
          },
        },
      ],
      activeSourceId: 'lx_main',
      favorites: [
        {
          id: 'lx_main:tx:001abc',
          rawId: '001abc',
          sourceId: 'lx_main',
          platform: 'tx',
          title: 'I Remember Everything',
          artist: 'Zach Bryan / Kacey Musgraves',
          album: 'Zach Bryan',
          durationSec: 227,
          coverUrl: 'https://y.gtimg.cn/music/photo_new/T002R300x300M000xyz.jpg?max_age=2592000',
          extra: {
            songmid: '001abc',
            strMediaMid: '001abc',
            id: '423198765',
            name: 'I Remember Everything',
            singer: 'Zach Bryan / Kacey Musgraves',
            albumName: 'Zach Bryan',
            unsafeNested: { secret: 'drop-me' },
          },
          addedAt: 1700000001000,
        },
        {
          id: 'lx_main:wy:998877',
          rawId: '998877',
          sourceId: 'lx_main',
          platform: 'wy',
          title: '恪気',
          artist: 'iwamizu',
          album: 'Alone',
          durationSec: 185,
          coverUrl: 'https://p2.music.126.net/cover.jpg?param=300y300',
          extra: {
            id: '998877',
            songmid: '998877',
            name: '恪気',
            singer: 'iwamizu',
            albumName: 'Alone',
          },
          addedAt: 1700000002000,
        },
      ],
      recentTracks: [
        {
          id: 'lx_main:tx:001abc',
          rawId: '001abc',
          sourceId: 'lx_main',
          platform: 'tx',
          title: 'I Remember Everything',
          artist: 'Zach Bryan / Kacey Musgraves',
          extra: { songmid: '001abc', id: '423198765' },
          addedAt: 1700000099000,
        },
      ],
      quality: 'flac',
      loopMode: 'shuffle',
      autoCacheEnabled: true,
      showTranslation: true,
      desktopLyric: {
        enabled: true,
        locked: false,
        twoLines: true,
        style: 'capsule',
        fontSp: 18,
      },
    };
    storage.setItem(MUSIC_KEY, JSON.stringify(persisted));

    const mod = await import('../../src/features/extensions/music/musicStore');
    const st = mod.musicStore.getState();

    expect(st.loadFault).toBeNull();
    expect(st.sources).toHaveLength(1);
    expect(st.sources[0].id).toBe('lx_main');
    expect(st.activeSourceId).toBe('lx_main');
    expect(st.favorites).toHaveLength(2);
    expect(st.favorites.map((t) => t.title)).toEqual(['I Remember Everything', '恪気']);
    expect(st.favorites[0].extra).toEqual({
      songmid: '001abc',
      strMediaMid: '001abc',
      id: '423198765',
      name: 'I Remember Everything',
      singer: 'Zach Bryan / Kacey Musgraves',
      albumName: 'Zach Bryan',
    });
    expect(st.favorites[0].coverUrl).toBe(
      'https://y.gtimg.cn/music/photo_new/T002R300x300M000xyz.jpg?max_age=2592000',
    );
    expect(st.recentTracks).toHaveLength(1);
    expect(st.queue).toHaveLength(2);
    expect(st.quality).toBe('flac');
    expect(st.loopMode).toBe('shuffle');
    expect(st.desktopLyric.style).toBe('capsule');
    expect(st.desktopLyric.fontSp).toBe(18);
  });

  it('冷启动兼容旧版持久化中的 null 可选字段，且单条脏曲目不连带清空其余收藏与音源', async () => {
    storage.setItem(
      MUSIC_KEY,
      JSON.stringify({
        sources: [
          {
            id: 'lx_legacy',
            kind: 'lx_script',
            name: '旧版源',
            description: null,
            scriptUrl: null,
            enabled: true,
            addedAt: 1000,
            scriptCode: '/* ok */',
          },
        ],
        activeSourceId: 'lx_legacy',
        favorites: [
          {
            id: 'lx_legacy:tx:ok1',
            rawId: 'ok1',
            sourceId: 'lx_legacy',
            platform: 'tx',
            title: '正常歌曲',
            artist: '歌手',
            album: null,
            coverUrl: null,
            directUrl: null,
            durationSec: null,
            extra: null,
          },
          {
            id: 12345, // 畸形条目，应仅被跳过而不拖垮整库
            title: '坏数据',
          },
          {
            id: 'lx_legacy:wy:ok2',
            rawId: 'ok2',
            sourceId: 'lx_legacy',
            platform: 'wy',
            title: '第二首正常歌曲',
            artist: '歌手B',
            extra: { id: 'ok2' },
          },
        ],
        recentTracks: [],
        quality: '320k',
        loopMode: 'list',
      }),
    );

    const mod = await import('../../src/features/extensions/music/musicStore');
    const st = mod.musicStore.getState();

    expect(st.loadFault).toBeNull();
    expect(st.sources).toHaveLength(1);
    expect(st.sources[0].description).toBeUndefined();
    expect(st.favorites.map((t) => t.id)).toEqual(['lx_legacy:tx:ok1', 'lx_legacy:wy:ok2']);
    expect(st.favorites[0].album).toBeUndefined();
    expect(st.favorites[0].durationSec).toBeUndefined();
  });

  it('损坏 JSON 进入只读保护态：不覆写原盘与原生偏好、备份标为 partial，恢复后可重试加载', async () => {
    const corruptedRaw = '{"sources":[{"id":"lx_1"}],"favorites":[{"id":"broken"';
    storage.setItem(MUSIC_KEY, corruptedRaw);

    const mod = await import('../../src/features/extensions/music/musicStore');
    const controller = await import('../../src/features/extensions/music/musicController');
    const backup = await import('../../src/shared/storage/backup');

    const st = mod.musicStore.getState();
    expect(st.loadFault?.kind).toBe('corrupted');
    expect(st.favorites).toEqual([]);

    // 尝试触发各类写盘：必须拒绝覆写原损坏数据，保住原始字符串
    expect(
      mod.addOrUpdateSource({
        id: 'lx_new',
        kind: 'lx_script',
        name: '新源',
        enabled: true,
        addedAt: Date.now(),
        scriptCode: '/* new */',
      }),
    ).toBe(false);
    mod.patchDesktopLyric({ enabled: true });
    mod.setAutoCacheEnabled(false);
    mod.setShowTranslation(false);
    expect(storage.getItem(MUSIC_KEY)).toBe(corruptedRaw);

    // 不得用空歌单覆写原生偏好
    const syncFavSpy = vi.fn(async () => ({ ok: true, count: 0 }));
    const syncQueueSpy = vi.fn(async () => ({ ok: true, count: 0 }));
    const syncLxSpy = vi.fn(async () => ({ ok: true }));
    const prevCap = (globalThis as any).window?.Capacitor;
    (globalThis as any).window = (globalThis as any).window || {};
    (globalThis as any).window.Capacitor = {
      isNativePlatform: () => true,
      Plugins: {
        MusicPlayer: {
          syncFavoritesManifest: syncFavSpy,
          syncPlaybackQueue: syncQueueSpy,
          syncLxScript: syncLxSpy,
        },
      },
    };
    try {
      await controller.syncFavoritesManifestToNative('#38bdf8');
      await controller.syncNativePlaybackEngine(true);
      expect(syncFavSpy).not.toHaveBeenCalled();
      expect(syncQueueSpy).not.toHaveBeenCalled();
      expect(syncLxSpy).not.toHaveBeenCalled();
    } finally {
      if (prevCap === undefined) delete (globalThis as any).window.Capacitor;
      else (globalThis as any).window.Capacitor = prevCap;
    }

    // 备份报告应将音乐切片标记为 partial 受影响模块，不静默产出空音乐备份
    const report = backup.buildFullBackupWithReport();
    expect(report.status).toBe('partial');
    expect(report.affectedModules).toContain('自由音乐扩展');

    // 当存储恢复可读后，retryLoadMusicStore 能完整载回并解除只读保护
    storage.setItem(
      MUSIC_KEY,
      JSON.stringify({
        sources: [{ id: 'lx_recovered', kind: 'lx_script', name: '恢复源', enabled: true, addedAt: 1, scriptCode: 'x' }],
        activeSourceId: 'lx_recovered',
        favorites: [
          {
            id: 'lx_recovered:tx:r1',
            rawId: 'r1',
            sourceId: 'lx_recovered',
            platform: 'tx',
            title: '失而复得',
            artist: '测试',
            extra: { songmid: 'r1' },
          },
        ],
        recentTracks: [],
        quality: '320k',
        loopMode: 'list',
      }),
    );
    expect(mod.retryLoadMusicStore()).toBe(true);
    expect(mod.musicStore.getState().loadFault).toBeNull();
    expect(mod.musicStore.getState().favorites.map((t) => t.title)).toEqual(['失而复得']);
  });

  it('localStorage.getItem 抛出读取异常时进入 read-error 只读保护态，恢复后重试成功', async () => {
    let shouldFail = true;
    const realRaw = JSON.stringify({
      sources: [],
      activeSourceId: null,
      favorites: [
        {
          id: 'imported:tx:m1',
          rawId: 'm1',
          sourceId: 'imported',
          platform: 'tx',
          title: '保留曲目',
          artist: '歌手',
          extra: { songmid: 'm1' },
        },
      ],
      recentTracks: [],
      quality: '320k',
      loopMode: 'list',
    });
    storage.setItem(MUSIC_KEY, realRaw);
    const origGetItem = storage.getItem.bind(storage);
    vi.spyOn(storage, 'getItem').mockImplementation((key: string) => {
      if (key === MUSIC_KEY && shouldFail) {
        throw new Error('transient-read-failure');
      }
      return origGetItem(key);
    });

    const mod = await import('../../src/features/extensions/music/musicStore');
    expect(mod.musicStore.getState().loadFault?.kind).toBe('read-error');
    expect(mod.musicStore.getState().favorites).toEqual([]);

    mod.setShowTranslation(false);
    expect(origGetItem(MUSIC_KEY)).toBe(realRaw);

    shouldFail = false;
    expect(mod.retryLoadMusicStore()).toBe(true);
    expect(mod.musicStore.getState().loadFault).toBeNull();
    expect(mod.musicStore.getState().favorites.map((t) => t.title)).toEqual(['保留曲目']);
  });
});
