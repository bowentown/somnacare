import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Captions, Lock } from 'lucide-react';
import { getCurrentTheme, useProfileStore } from '../../../shared/store/profileStore';
import { showToast, useUIStore } from '../../../shared/store/uiStore';
import { alertDialog, confirmDialog } from '../../../shared/ui/ConfirmDialogHost';
import { SubpageShell } from '../../../shared/ui/SubpageShell';
import { nativePlugin } from '../../../shared/native/nativeBridge';
import { toLocalDateString } from '../../../shared/utils/dateUtils';
import { tapTick } from '../../../shared/utils/haptics';
import {
  playFavoritePlaylist,
  prewarmActiveSource,
  refreshOfflineCacheIndex,
} from './musicController';
import { MusicFavoritesPanel } from './MusicFavoritesPanel';
import { MusicSearchPanel } from './MusicSearchPanel';
import { MusicSourcesPanel } from './MusicSourcesPanel';
import {
  confirmCleanInvalidMusicItems,
  confirmResetFaultedMusicStore,
  readRawMusicStateForRecovery,
  retryLoadMusicStore,
  setDesktopLyricSheetOpen,
  setPlayerSheetOpen,
  useMusicStore,
} from './musicStore';

type MusicTabKey = 'search' | 'favorites' | 'sources';

/**
 * 自由音乐扩展子页：
 * - 零内置版权流媒体，100% 由用户导入自定义音源（洛雪 .js 隔离沙箱 / Subsonic / 通用 HTTP）；
 * - 极简三栏结构：搜索 / 收藏 / 音源管理，支持离线音频与歌词双缓存、桌面歌词与助眠伴听。
 */
export const MusicSubpage: React.FC = () => {
  const userProfile = useProfileStore((s) => s.profile);
  const theme = getCurrentTheme(userProfile);

  const sources = useMusicStore((s) => s.sources);
  const activeSourceId = useMusicStore((s) => s.activeSourceId);
  const favorites = useMusicStore((s) => s.favorites);
  const currentTrack = useMusicStore((s) => s.currentTrack);
  const status = useMusicStore((s) => s.status);
  const cachedMap = useMusicStore((s) => s.cachedMap);
  const cachingIds = useMusicStore((s) => s.cachingIds);
  const desktopLyric = useMusicStore((s) => s.desktopLyric);
  const loadFault = useMusicStore((s) => s.loadFault);
  const skippedInvalidCount = useMusicStore(
    (s) => (s.skippedInvalidFavoritesCount ?? 0) + (s.skippedInvalidSourcesCount ?? 0),
  );
  const subpageStack = useUIStore((s) => s.subpageStack);
  const lastAutoplayEntryRef = useRef<unknown>(null);

  const [tab, setTab] = useState<MusicTabKey>(() => (sources.length > 0 ? 'search' : 'sources'));

  useEffect(() => {
    void refreshOfflineCacheIndex();
  }, []);

  // 冷后台经由悬浮桌宠音乐键唤醒时，自动切至收藏栏并开播收藏歌单（按栈项引用去重，支持二次唤醒）
  useEffect(() => {
    const top = subpageStack[subpageStack.length - 1];
    if (
      top &&
      top !== lastAutoplayEntryRef.current &&
      top.id === 'settings/music' &&
      top.params?.autoplay === 'favorites'
    ) {
      lastAutoplayEntryRef.current = top;
      setTab('favorites');
      void playFavoritePlaylist();
    }
  }, [subpageStack]);

  // 打开自由音乐页或切换音源时静默预热洛雪沙箱，消除首次播放收藏曲目的冷启动延迟
  useEffect(() => {
    void prewarmActiveSource();
  }, [activeSourceId]);

  const activeSource = useMemo(
    () => sources.find((s) => s.id === activeSourceId) ?? sources[0],
    [sources, activeSourceId],
  );

  const favIdSet = useMemo(() => new Set(favorites.map((f) => f.id)), [favorites]);

  const handleExportRawMusicRecovery = async () => {
    const raw = readRawMusicStateForRecovery();
    if (!raw) {
      await alertDialog({
        title: '无法读取原始数据',
        message: '未能从本地存储读取到原始音乐库文本，请先尝试重启应用或点击「重试加载」。',
      });
      return;
    }
    const name = `somnacare-raw-music-recovery-${toLocalDateString()}.txt`;
    try {
      const fs = nativePlugin('Filesystem');
      if (fs) {
        const res = await fs.writeFile({
          path: name,
          data: raw,
          directory: 'DOCUMENTS',
          encoding: 'UTF8',
          recursive: true,
        });
        if (!res?.uri) throw new Error('writeFile 未返回文件地址');
        await alertDialog({
          title: '原始音乐数据已导出到本地',
          message: `已将未修改的原始音乐数据保存到文档目录：${name}\n建议转发留存后再决定是否清理。`,
          confirmText: '打开分享',
        });
        try {
          await nativePlugin('Share')?.share({
            title: '自由音乐原始数据抢救导出',
            url: res.uri,
            dialogTitle: '分享原始音乐数据',
          });
        } catch {
          showToast(`已保存到本机文档目录（${name}）`);
        }
        return;
      }
    } catch {
      await alertDialog({ title: '导出失败', message: '原始音乐数据导出失败，请重试' });
      return;
    }
    try {
      const blob = new Blob([raw], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', url);
      a.setAttribute('download', name);
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      showToast(`已触发下载原始音乐数据（${name}）`);
    } catch {
      await alertDialog({ title: '导出失败', message: '原始音乐数据导出失败，请重试' });
    }
  };

  return (
    <SubpageShell
      title="自由音乐"
      subtitle="自定义音源 · 双语桌词 · 锁屏伴听"
      theme={theme}
      rightSlot={
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="桌面歌词设置"
            onClick={() => {
              tapTick();
              setDesktopLyricSheetOpen(true);
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-medium border transition-colors active:scale-95 cursor-pointer ${
              desktopLyric.enabled
                ? `${theme.accentBorder} bg-white/[0.08] ${theme.accentText}`
                : `${theme.cardBorder} bg-white/[0.03] ${theme.textSecondary}`
            }`}
          >
            {desktopLyric.enabled && desktopLyric.locked ? (
              <Lock className="w-3 h-3" />
            ) : (
              <Captions className="w-3.5 h-3.5" />
            )}
            <span>桌词</span>
          </button>

          {currentTrack && (
            <button
              type="button"
              onClick={() => {
                tapTick();
                setPlayerSheetOpen(true);
              }}
              className={`px-3 py-1.5 rounded-full text-[11px] font-semibold ${theme.accentBg} ${theme.accentFg} active:scale-95 transition-transform cursor-pointer`}
            >
              正在播放
            </button>
          )}
        </div>
      }
    >
      {/* 本地音乐存储异常时的只读保护提示 */}
      {loadFault && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-400/35 bg-amber-500/10 p-3.5 space-y-2.5"
        >
          <p className="text-[12.5px] font-semibold text-amber-200">
            音乐库处于只读保护模式（原歌单与音源未被覆写）
          </p>
          <p className="text-[11px] leading-relaxed text-amber-100/90">{loadFault.message}</p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                tapTick();
                const ok = retryLoadMusicStore();
                showToast(ok ? '已重新加载音乐库' : '重试加载失败，原本地数据仍保持保护状态');
              }}
              className="px-3.5 py-1.5 rounded-xl bg-amber-400/20 border border-amber-300/40 text-amber-100 text-[11.5px] font-semibold cursor-pointer"
            >
              重试加载
            </button>
            <button
              type="button"
              onClick={() => {
                tapTick();
                void handleExportRawMusicRecovery();
              }}
              className="px-3 py-1.5 rounded-xl bg-slate-900/50 border border-amber-300/35 text-amber-100 text-[11.5px] font-medium cursor-pointer"
            >
              导出原文
            </button>
            <button
              type="button"
              onClick={async () => {
                tapTick();
                const ok = await confirmDialog({
                  title: '确认清空异常音乐数据并解除保护',
                  message:
                    '此操作会清空当前异常的本地音乐歌单与音源配置并解除只读保护，建议先点「导出原文」备份。确认继续？',
                  confirmText: '确认清空并解除保护',
                  danger: true,
                });
                if (!ok) return;
                const resetOk = confirmResetFaultedMusicStore();
                showToast(resetOk ? '已清空异常音乐数据并解除只读保护' : '写入失败，原数据仍保持保护状态');
              }}
              className="px-3 py-1.5 rounded-xl bg-rose-500/15 border border-rose-400/35 text-rose-200 text-[11.5px] font-medium cursor-pointer"
            >
              清空并解除保护
            </button>
          </div>
        </div>
      )}

      {/* 混合数据中跳过但原文保留的异常条目提示 */}
      {!loadFault && skippedInvalidCount > 0 && (
        <div
          role="status"
          className="rounded-2xl border border-amber-400/25 bg-amber-500/10 px-3.5 py-2.5 flex items-center justify-between gap-2.5"
        >
          <p className="text-[11px] leading-relaxed text-amber-100/90">
            检测到 {skippedInvalidCount} 条待修复异常音乐条目，已与可播放列表分开保留在本地与备份中（不影响正常使用）。
          </p>
          <div className="shrink-0 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                tapTick();
                void handleExportRawMusicRecovery();
              }}
              className="px-2.5 py-1 rounded-xl bg-slate-900/50 border border-amber-300/30 text-amber-100 text-[11px] font-medium cursor-pointer"
            >
              导出原文
            </button>
            <button
              type="button"
              onClick={() => {
                tapTick();
                const ok = confirmCleanInvalidMusicItems();
                showToast(ok ? '已清理异常音乐条目' : '清理失败，请重试');
              }}
              className="px-2.5 py-1 rounded-xl bg-amber-400/20 border border-amber-300/35 text-amber-100 text-[11px] font-medium cursor-pointer"
            >
              确认清理
            </button>
          </div>
        </div>
      )}

      {/* 三栏分段导航 */}
      <div
        role="tablist"
        aria-label="自由音乐分区"
        className={`grid grid-cols-3 gap-1 p-1 rounded-[18px] border ${theme.cardBorder} ${theme.cardInnerBg}`}
      >
        {(
          [
            { key: 'search', label: '搜索' },
            { key: 'favorites', label: `收藏 (${favorites.length})` },
            { key: 'sources', label: `音源 (${sources.length})` },
          ] as { key: MusicTabKey; label: string }[]
        ).map((item) => {
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                tapTick();
                setTab(item.key);
              }}
              className={`py-2 rounded-[14px] text-[12.5px] font-medium transition-colors cursor-pointer ${
                active ? `${theme.accentBg} ${theme.accentFg}` : `${theme.textMuted} hover:text-white`
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === 'search' && (
        <MusicSearchPanel
          theme={theme}
          sources={sources}
          activeSource={activeSource}
          currentTrack={currentTrack}
          status={status}
          favIdSet={favIdSet}
          cachedMap={cachedMap}
          cachingIds={cachingIds}
          onGoSources={() => setTab('sources')}
        />
      )}

      {tab === 'favorites' && (
        <MusicFavoritesPanel
          theme={theme}
          favorites={favorites}
          currentTrack={currentTrack}
          status={status}
          favIdSet={favIdSet}
          cachedMap={cachedMap}
          cachingIds={cachingIds}
        />
      )}

      {tab === 'sources' && (
        <MusicSourcesPanel
          theme={theme}
          sources={sources}
          activeSource={activeSource}
          onSourceAdded={() => setTab('search')}
        />
      )}
    </SubpageShell>
  );
};
