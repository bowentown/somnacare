import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MusicSourceConfig, MusicTrack } from '../../src/features/extensions/music/types';

const MUSIC_KEY = 'somnacare_music_state_v1';
const MUSIC_BACKUP_KEY = 'somnacare_music_state_backup_v1';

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

function makeSources(): MusicSourceConfig[] {
  return [
    {
      id: 'src_lx',
      kind: 'lx_script',
      name: 'LX 源',
      enabled: true,
      addedAt: 1700000001000,
      scriptCode: '// demo',
    },
    {
      id: 'src_sub',
      kind: 'subsonic',
      name: 'Subsonic 私服',
      enabled: true,
      addedAt: 1700000002000,
      serverUrl: 'https://music.example.com',
      username: 'u',
      password: 'p',
    },
    {
      id: 'src_http',
      kind: 'custom_http',
      name: '自定义 HTTP',
      enabled: true,
      addedAt: 1700000003000,
      searchUrlTemplate: 'https://api.example.com/search?q={keyword}',
    },
  ];
}

function makeTracks(count: number): MusicTrack[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `src_lx:wy:track_${i + 1}`,
    rawId: `track_${i + 1}`,
    sourceId: 'src_lx',
    sourceKind: 'lx_script',
    platform: 'wy',
    title: `歌曲 ${i + 1}`,
    artist: `歌手 ${i + 1}`,
    extra: { songmid: `mid_${i + 1}` },
  }));
}

describe('音源与歌单升级保留纵深防护回归（首次空读 / 并发写入 / 跨版本恢复副本）', () => {
  let prevStorage: unknown;
  let storage: MemoryStorage;

  beforeEach(() => {
    vi.resetModules();
    vi.useRealTimers();
    prevStorage = (globalThis as any).localStorage;
    storage = new MemoryStorage();
    (globalThis as any).localStorage = storage;
    (globalThis as any).window = (globalThis as any).window || {};
    delete (globalThis as any).window.Capacitor;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 200 }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if ((globalThis as any).window) {
      delete (globalThis as any).window.Capacitor;
    }
    if (prevStorage === undefined) {
      delete (globalThis as any).localStorage;
    } else {
      (globalThis as any).localStorage = prevStorage;
    }
  });

  it('首次空读（getItem 首次返回 null）后打开桌词设置 0 次写盘；改动桌词或音质先重载磁盘并仅合并偏好，3 源 6 首完好无损', async () => {
    const sources = makeSources();
    const favorites = makeTracks(6);
    storage.setItem(
      MUSIC_KEY,
      JSON.stringify({
        sources,
        activeSourceId: 'src_lx',
        favorites,
        recentTracks: [],
        quality: '320k',
        loopMode: 'list',
        autoCacheEnabled: true,
        showTranslation: true,
        desktopLyric: { enabled: false, locked: false, twoLines: true, style: 'stroke', fontSp: 17 },
      }),
    );

    // 刻意仅拦截第一次 getItem(MUSIC_KEY) 返回 null，之后恢复正常读取
    const origGetItem = storage.getItem.bind(storage);
    let returnNullOnce = true;
    storage.getItem = (k: string) => {
      if (k === MUSIC_KEY && returnNullOnce) {
        returnNullOnce = false;
        return null;
      }
      return origGetItem(k);
    };
    const setItemSpy = vi.spyOn(storage, 'setItem');

    const storeMod = await import('../../src/features/extensions/music/musicStore');
    const ctrlMod = await import('../../src/features/extensions/music/musicController');

    expect(storeMod.musicStore.getState().sources).toHaveLength(0);
    expect(storeMod.musicStore.getState().favorites).toHaveLength(0);

    // 1) 打开桌面歌词设置触发 syncDesktopLyricFromNative：网页态/无变化时写盘次数必须为 0
    await ctrlMod.syncDesktopLyricFromNative();
    expect(setItemSpy).not.toHaveBeenCalledWith(MUSIC_KEY, expect.any(String));
    const diskAfterOpen = JSON.parse(origGetItem(MUSIC_KEY)!);
    expect(diskAfterOpen.sources).toHaveLength(3);
    expect(diskAfterOpen.favorites).toHaveLength(6);

    // 2) 用户实际修改桌词字号：写前检测到首次空读漂移，先重载磁盘 3 源 6 首再仅更新 fontSp
    storeMod.patchDesktopLyric({ fontSp: 19 });
    const diskAfterPatch = JSON.parse(origGetItem(MUSIC_KEY)!);
    expect(diskAfterPatch.sources.map((s: MusicSourceConfig) => s.id)).toEqual(sources.map((s) => s.id));
    expect(diskAfterPatch.favorites.map((t: MusicTrack) => t.id)).toEqual(favorites.map((t) => t.id));
    expect(diskAfterPatch.desktopLyric.fontSp).toBe(19);
    // 内存也同步自愈为 3 源 6 首
    expect(storeMod.musicStore.getState().sources).toHaveLength(3);
    expect(storeMod.musicStore.getState().favorites).toHaveLength(6);
  });

  it('首次空读后若尝试曲库写入，暂停覆盖并自动重载原磁盘 3 源 6 首与给出提示', async () => {
    const sources = makeSources();
    const favorites = makeTracks(6);
    storage.setItem(
      MUSIC_KEY,
      JSON.stringify({
        sources,
        activeSourceId: 'src_lx',
        favorites,
        recentTracks: [],
        quality: '320k',
        loopMode: 'list',
      }),
    );

    const origGetItem = storage.getItem.bind(storage);
    let returnNullOnce = true;
    storage.getItem = (k: string) => {
      if (k === MUSIC_KEY && returnNullOnce) {
        returnNullOnce = false;
        return null;
      }
      return origGetItem(k);
    };

    const storeMod = await import('../../src/features/extensions/music/musicStore');
    const res = storeMod.toggleFavoriteTrackSafe(makeTracks(7)[6]);
    expect(res.ok).toBe(false);
    expect(storeMod.musicStore.getState().sources).toHaveLength(3);
    expect(storeMod.musicStore.getState().favorites).toHaveLength(6);
    expect(storeMod.musicStore.getState().persistWarning).toContain('自动重载');
    const disk = JSON.parse(origGetItem(MUSIC_KEY)!);
    expect(disk.favorites).toHaveLength(6);
  });

  it('并发写入防反盖：内存持 6 首、磁盘已更新为 7 首时，修改音质/翻译保留全部 7 首；旧内存删除曲目被拦并自动重载', async () => {
    const sources = makeSources();
    const sixTracks = makeTracks(6);
    const sevenTracks = makeTracks(7);
    storage.setItem(
      MUSIC_KEY,
      JSON.stringify({
        sources,
        activeSourceId: 'src_lx',
        favorites: sixTracks,
        recentTracks: [],
        quality: '320k',
        loopMode: 'list',
        showTranslation: true,
      }),
    );

    const storeMod = await import('../../src/features/extensions/music/musicStore');
    expect(storeMod.musicStore.getState().favorites).toHaveLength(6);

    // 模拟另一上下文把同一键更新为 7 首收藏
    storage.setItem(
      MUSIC_KEY,
      JSON.stringify({
        sources,
        activeSourceId: 'src_lx',
        favorites: sevenTracks,
        recentTracks: [],
        quality: '320k',
        loopMode: 'list',
        showTranslation: true,
      }),
    );

    // 1) 从旧内存修改音质 → 磁盘与内存均保留全部 7 首且顺序一致，音质更新为 flac
    storeMod.setMusicQuality('flac');
    const diskAfterQuality = JSON.parse(storage.getItem(MUSIC_KEY)!);
    expect(diskAfterQuality.quality).toBe('flac');
    expect(diskAfterQuality.favorites.map((t: MusicTrack) => t.id)).toEqual(sevenTracks.map((t) => t.id));
    expect(storeMod.musicStore.getState().favorites).toHaveLength(7);

    // 2) 再次模拟外部写入第 8 首后，旧内存尝试删除第 1 首 → 暂停覆写并自动同步第 8 首
    const eightTracks = makeTracks(8);
    storage.setItem(
      MUSIC_KEY,
      JSON.stringify({
        ...diskAfterQuality,
        favorites: eightTracks,
      }),
    );
    const rmRes = storeMod.removeFavoriteTracksSafe([sixTracks[0].id]);
    expect(rmRes.ok).toBe(false);
    expect(storeMod.musicStore.getState().favorites).toHaveLength(8);
    expect(JSON.parse(storage.getItem(MUSIC_KEY)!).favorites).toHaveLength(8);
  });

  it('跨版本首次写入前留存旧版副本，留底失败中止覆写；异常变空后重启可区分状态并一键恢复完整 ID 与顺序', async () => {
    const sources = makeSources();
    const favorites = makeTracks(6);
    const legacyRaw = JSON.stringify({
      sources,
      activeSourceId: 'src_lx',
      favorites,
      recentTracks: [],
      quality: '320k',
      loopMode: 'list',
    });
    storage.setItem(MUSIC_KEY, legacyRaw);

    const storeMod = await import('../../src/features/extensions/music/musicStore');
    storeMod.__setMusicAppVersionForTest('1.56.6');

    // 1) 模拟跨版本副本写入失败：必须中止覆写主库并给出明确提示，旧版原文逐字节不动
    const origSetItem = storage.setItem.bind(storage);
    storage.setItem = (k: string, v: string) => {
      if (k === MUSIC_BACKUP_KEY) {
        throw new Error('QuotaExceededError');
      }
      origSetItem(k, v);
    };
    storeMod.setMusicQuality('flac');
    expect(storage.getItem(MUSIC_KEY)).toBe(legacyRaw);
    expect(storeMod.musicStore.getState().persistWarning).toContain('留存旧版音乐库副本失败');

    // 2) 存储恢复正常后再次切换音质：成功留存 version-upgrade 副本并写入新版本号
    storage.setItem = origSetItem;
    storeMod.setMusicQuality('flac');
    const savedBackup = JSON.parse(storage.getItem(MUSIC_BACKUP_KEY)!);
    expect(savedBackup.reason).toBe('version-upgrade');
    expect(savedBackup.fromAppVersion).toBe('legacy');
    expect(savedBackup.targetAppVersion).toBe('1.56.6');
    expect(savedBackup.sourceIds).toEqual(sources.map((s) => s.id));
    expect(savedBackup.favoriteIds).toEqual(favorites.map((t) => t.id));
    expect(JSON.parse(storage.getItem(MUSIC_KEY)!).appVersion).toBe('1.56.6');

    // 3) 模拟主库意外被写成空数组后冷重启：状态明确识别为 empty-with-backup，并能按原序一键恢复
    storage.setItem(
      MUSIC_KEY,
      JSON.stringify({
        sources: [],
        activeSourceId: null,
        favorites: [],
        recentTracks: [],
        quality: '320k',
        loopMode: 'list',
      }),
    );
    vi.resetModules();
    const restartedMod = await import('../../src/features/extensions/music/musicStore');
    const statusBefore = restartedMod.getMusicRecoveryStatus();
    expect(statusBefore.kind).toBe('empty-with-backup');
    expect(statusBefore.hasRecoveryBackup).toBe(true);
    expect(statusBefore.backupSummary?.sourcesCount).toBe(3);
    expect(statusBefore.backupSummary?.favoritesCount).toBe(6);

    const restored = restartedMod.restoreFromMusicRecoveryBackup();
    expect(restored).toEqual({ ok: true, sourcesCount: 3, favoritesCount: 6 });
    expect(restartedMod.musicStore.getState().sources.map((s) => s.id)).toEqual(sources.map((s) => s.id));
    expect(restartedMod.musicStore.getState().favorites.map((t) => t.id)).toEqual(favorites.map((t) => t.id));

    // 4) 合法业务路径验证：主动删除最后一个音源、主动清空全部收藏仍正常可用；忽略副本后进入 empty-clean
    expect(restartedMod.removeFavoriteTracksSafe(favorites.map((t) => t.id))).toEqual({ ok: true, removed: 6 });
    for (const s of sources) {
      expect(restartedMod.removeSource(s.id)).toBe(true);
    }
    expect(restartedMod.musicStore.getState().sources).toHaveLength(0);
    expect(restartedMod.musicStore.getState().favorites).toHaveLength(0);
    expect(restartedMod.getMusicRecoveryStatus().kind).toBe('empty-with-backup');

    expect(restartedMod.dismissMusicRecoveryBackup()).toBe(true);
    expect(restartedMod.getMusicRecoveryStatus().kind).toBe('empty-clean');

    // 5) 区分「读取失败」状态
    vi.resetModules();
    storage.getItem = (k: string) => {
      if (k === MUSIC_KEY) throw new Error('disk-read-error');
      return null;
    };
    const readErrMod = await import('../../src/features/extensions/music/musicStore');
    expect(readErrMod.getMusicRecoveryStatus().kind).toBe('read-error');
  });
});
