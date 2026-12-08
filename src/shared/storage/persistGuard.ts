/**
 * 全量备份恢复期的全局持久化写入屏障与原生正向同步协调（F24 / F25）：
 *
 * 1. 全量恢复成功后至 `window.location.reload()` 之间的空窗期内，冻结所有业务 Store 写盘
 *    与后台轮询写回（闹钟自动关闭、护眼/桌宠反同步、聊天落盘等），防止旧内存覆写刚恢复的磁盘档案；
 * 2. 全量恢复写入 `profile.eyeCare` 或 `petPrefs.enabled` 后，通过一次性 sessionStorage 标记
 *    （零 localStorage 台账污染，且进程内内存镜像兼容无 sessionStorage 单测环境）通知首次启动
 *    执行「恢复配置优先」的正向原生同步，避免旧原生运行态反写覆盖用户刚恢复的关闭配置；
 *    消费后即恢复常规「磁贴/通知栏优先」反同步。
 */

const POST_RESTORE_SYNC_KEY = 'somnacare_post_restore_native_sync_v1';

interface PostRestoreSyncFlags {
  eyeCare: boolean;
  pet: boolean;
}

let storagePersistFrozen = false;
let memPostRestoreFlags: PostRestoreSyncFlags = { eyeCare: false, pet: false };

export function isStoragePersistFrozen(): boolean {
  return storagePersistFrozen;
}

export function setStoragePersistFrozen(frozen: boolean): void {
  storagePersistFrozen = frozen;
}

function readSessionFlags(): PostRestoreSyncFlags {
  try {
    if (typeof sessionStorage === 'undefined') return { ...memPostRestoreFlags };
    const raw = sessionStorage.getItem(POST_RESTORE_SYNC_KEY);
    if (!raw) return { ...memPostRestoreFlags };
    const parsed = JSON.parse(raw) as Partial<PostRestoreSyncFlags>;
    return {
      eyeCare: Boolean(parsed?.eyeCare || memPostRestoreFlags.eyeCare),
      pet: Boolean(parsed?.pet || memPostRestoreFlags.pet),
    };
  } catch {
    return { ...memPostRestoreFlags };
  }
}

function writeSessionFlags(next: PostRestoreSyncFlags): void {
  memPostRestoreFlags = { ...next };
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (!next.eyeCare && !next.pet) {
      sessionStorage.removeItem(POST_RESTORE_SYNC_KEY);
    } else {
      sessionStorage.setItem(POST_RESTORE_SYNC_KEY, JSON.stringify(next));
    }
  } catch {
    /* ignore */
  }
}

/** 标记刚经全量备份恢复的原生设备开关，要求下次原生对齐时按恢复配置正向生效而非被旧原生运行态反写 */
export function markPostRestoreNativeSync(flags: Partial<PostRestoreSyncFlags>): void {
  const cur = readSessionFlags();
  writeSessionFlags({
    eyeCare: flags.eyeCare !== undefined ? flags.eyeCare : cur.eyeCare,
    pet: flags.pet !== undefined ? flags.pet : cur.pet,
  });
}

/** 消费一次恢复期原生正向同步标记；消费后回归普通前台反同步语义 */
export function consumePostRestoreNativeSync(domain: keyof PostRestoreSyncFlags): boolean {
  const cur = readSessionFlags();
  if (!cur[domain]) return false;
  writeSessionFlags({ ...cur, [domain]: false });
  return true;
}

/** 仅供单测清理全局写入屏障与恢复标记 */
export function resetPersistGuardForTest(): void {
  storagePersistFrozen = false;
  writeSessionFlags({ eyeCare: false, pet: false });
}
