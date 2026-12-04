import React, { lazy, Suspense, useMemo, useState } from 'react';
import { Heart, Link2, Play, Search, X } from 'lucide-react';
import type { ThemeConfig } from '../../../shared/theme/themeStyles';
import { confirmDialog } from '../../../shared/ui';
import { tapTick } from '../../../shared/utils/haptics';
import { clearAllOfflineMusicCache, playTrack } from './musicController';
import { formatBytes } from './musicFormatters';
import { useMusicStore } from './musicStore';
import { MusicTrackRow } from './MusicTrackRow';
import type { MusicTrack, PlaybackStatus } from './types';

const MusicPlaylistImportSheet = lazy(() =>
  import('./MusicPlaylistImportSheet').then((m) => ({ default: m.MusicPlaylistImportSheet })),
);

export interface MusicFavoritesPanelProps {
  theme: ThemeConfig;
  favorites: MusicTrack[];
  currentTrack: MusicTrack | null;
  status: PlaybackStatus;
  favIdSet: Set<string>;
  cachedMap: Record<string, number>;
  cachingIds: Record<string, boolean>;
}

export const MusicFavoritesPanel: React.FC<MusicFavoritesPanelProps> = ({
  theme,
  favorites,
  currentTrack,
  status,
  favIdSet,
  cachedMap,
  cachingIds,
}) => {
  const [filterText, setFilterText] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const activeSourceId = useMusicStore((s) => s.activeSourceId);

  const totalCacheInfo = useMemo(() => {
    const entries = Object.values(cachedMap);
    return {
      count: entries.length,
      bytes: entries.reduce((sum, n) => sum + n, 0),
    };
  }, [cachedMap]);

  const filteredFavorites = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return favorites;
    return favorites.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        (t.album && t.album.toLowerCase().includes(q)),
    );
  }, [favorites, filterText]);

  const handleClearCache = async () => {
    const ok = await confirmDialog({
      title: '清空离线音乐缓存',
      message: `将移除全部 ${totalCacheInfo.count} 首本地缓存音频（约 ${formatBytes(totalCacheInfo.bytes)}），不会删除收藏列表。`,
      confirmText: '清空缓存',
      danger: true,
    });
    if (ok) {
      await clearAllOfflineMusicCache();
    }
  };

  return (
    <div className="space-y-3.5">
      <div className={`rounded-[20px] border ${theme.cardBorder} ${theme.cardBg} p-3.5 flex items-center justify-between gap-2 flex-wrap`}>
        <div className="space-y-0.5">
          <p className={`text-[13px] font-semibold ${theme.textPrimary}`}>
            已收藏 {favorites.length} 首曲目
          </p>
          <p className={`text-[11px] ${theme.textMuted}`}>
            离线缓存 {totalCacheInfo.count} 首 · {formatBytes(totalCacheInfo.bytes)}
          </p>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => {
              tapTick();
              setImportOpen(true);
            }}
            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-medium border ${theme.cardBorder} bg-white/[0.04] ${theme.textSecondary} hover:text-white active:scale-95 transition-transform cursor-pointer`}
          >
            <Link2 className="w-3 h-3" />
            <span>导入歌单</span>
          </button>
          {totalCacheInfo.count > 0 && (
            <button
              type="button"
              onClick={() => void handleClearCache()}
              className={`px-3 py-1.5 rounded-full text-[11px] font-medium border ${theme.cardBorder} bg-white/[0.04] ${theme.textSecondary} cursor-pointer`}
            >
              清空缓存
            </button>
          )}
          {filteredFavorites.length > 0 && (
            <button
              type="button"
              onClick={() => {
                tapTick();
                void playTrack(filteredFavorites[0], filteredFavorites);
              }}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11.5px] font-semibold ${theme.accentBg} ${theme.accentFg} active:scale-95 transition-transform cursor-pointer`}
            >
              <Play className="w-3.5 h-3.5" />
              <span>播放全部</span>
            </button>
          )}
        </div>
      </div>

      {/* 收藏内即时筛选框 */}
      {favorites.length > 0 && (
        <div className={`flex items-center gap-2 px-3.5 py-2 rounded-2xl border ${theme.cardBorder} ${theme.cardInnerBg}`}>
          <Search className={`w-3.5 h-3.5 shrink-0 ${theme.textMuted}`} />
          <input
            type="search"
            aria-label="筛选收藏曲目"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="在收藏中快速筛选歌名、歌手或专辑…"
            className={`w-full bg-transparent text-[12.5px] ${theme.textPrimary} placeholder:text-slate-500 focus:outline-none`}
          />
          {filterText && (
            <button
              type="button"
              aria-label="清空收藏筛选"
              onClick={() => setFilterText('')}
              className={`w-6 h-6 rounded-full flex items-center justify-center ${theme.textMuted} hover:text-white cursor-pointer shrink-0`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {favorites.length === 0 ? (
        <div className={`rounded-[20px] border ${theme.cardBorder} ${theme.cardInnerBg} py-10 px-4 text-center space-y-2.5`}>
          <Heart className={`w-6 h-6 mx-auto ${theme.textMuted} opacity-60`} />
          <div className="space-y-1">
            <p className={`text-[13px] ${theme.textSecondary}`}>还没有收藏的歌曲</p>
            <p className={`text-[11px] ${theme.textMuted}`}>可在搜索页点击红心收藏，或直接导入 QQ 音乐 / 网易云歌单</p>
          </div>
          <button
            type="button"
            onClick={() => {
              tapTick();
              setImportOpen(true);
            }}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-[12px] font-semibold ${theme.accentBg} ${theme.accentFg} active:scale-95 transition-transform cursor-pointer`}
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>从 QQ 音乐 / 网易云导入歌单</span>
          </button>
        </div>
      ) : filteredFavorites.length === 0 ? (
        <div className={`rounded-[20px] border ${theme.cardBorder} ${theme.cardInnerBg} py-10 px-4 text-center space-y-1`}>
          <p className={`text-[12.5px] ${theme.textSecondary}`}>没有匹配「{filterText.trim()}」的收藏</p>
          <p className={`text-[11px] ${theme.textMuted}`}>尝试更换关键词或清空筛选</p>
        </div>
      ) : (
        <div className="space-y-2">
          {filteredFavorites.map((track) => (
            <MusicTrackRow
              key={track.id}
              track={track}
              queueContext={filteredFavorites}
              theme={theme}
              isCurrent={currentTrack?.id === track.id}
              status={status}
              isFav={favIdSet.has(track.id)}
              cachedBytes={cachedMap[track.id] ?? 0}
              isCaching={Boolean(cachingIds[track.id])}
            />
          ))}
        </div>
      )}

      {importOpen && (
        <Suspense fallback={null}>
          <MusicPlaylistImportSheet
            open={importOpen}
            onClose={() => setImportOpen(false)}
            theme={theme}
            activeSourceId={activeSourceId}
            existingFavorites={favorites}
          />
        </Suspense>
      )}
    </div>
  );
};
