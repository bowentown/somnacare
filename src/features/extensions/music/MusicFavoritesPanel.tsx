import React, { lazy, Suspense, useMemo, useState } from 'react';
import {
  Check,
  CheckSquare,
  Download,
  HardDrive,
  Heart,
  History,
  Link2,
  Loader2,
  Play,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { ThemeConfig } from '../../../shared/theme/themeStyles';
import { showToast } from '../../../shared/store/uiStore';
import { confirmDialog, Switch } from '../../../shared/ui';
import { tapTick } from '../../../shared/utils/haptics';
import {
  cacheTracksBatchOffline,
  cancelBatchOfflineCache,
  clearAllOfflineMusicCache,
  playTrack,
  toggleAutoCacheEnabled,
} from './musicController';
import { formatBytes, formatDuration, getCachedTrackBytes } from './musicFormatters';
import { clearRecentTracks, removeFavoriteTracksSafe, useMusicStore } from './musicStore';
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
  const [subView, setSubView] = useState<'favorites' | 'recent'>('favorites');
  const [filterText, setFilterText] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [manageMode, setManageMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const activeSourceId = useMusicStore((s) => s.activeSourceId);
  const sources = useMusicStore((s) => s.sources);
  const recentTracks = useMusicStore((s) => s.recentTracks);
  const batchProgress = useMusicStore((s) => s.batchCacheProgress);
  const autoCacheEnabled = useMusicStore((s) => s.autoCacheEnabled);
  const importTargetSourceId = useMemo(() => {
    const active = sources.find((s) => s.id === activeSourceId);
    if (active?.kind === 'lx_script') return active.id;
    return sources.find((s) => s.kind === 'lx_script')?.id ?? null;
  }, [sources, activeSourceId]);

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
        (typeof t.title === 'string' && t.title.toLowerCase().includes(q)) ||
        (typeof t.artist === 'string' && t.artist.toLowerCase().includes(q)) ||
        (typeof t.album === 'string' && t.album.toLowerCase().includes(q)),
    );
  }, [favorites, filterText]);

  const exitManageMode = () => {
    setManageMode(false);
    setSelectedIds(new Set());
  };

  const toggleSelect = (trackId: string) => {
    tapTick();
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(trackId)) next.delete(trackId);
      else next.add(trackId);
      return next;
    });
  };

  const selectAllFiltered = () => {
    tapTick();
    setSelectedIds(new Set(filteredFavorites.map((t) => t.id)));
  };

  const handleBatchCache = async () => {
    const chosen = filteredFavorites.filter((t) => selectedIds.has(t.id));
    if (chosen.length === 0) {
      showToast('请先勾选需要离线缓存的歌曲');
      return;
    }
    tapTick();
    exitManageMode();
    await cacheTracksBatchOffline(chosen);
  };

  const handleBatchRemove = async () => {
    const chosenIds = filteredFavorites.filter((t) => selectedIds.has(t.id)).map((t) => t.id);
    if (chosenIds.length === 0) {
      showToast('请先勾选需要移出的歌曲');
      return;
    }
    const ok = await confirmDialog({
      title: '批量移出收藏',
      message: `确定从「我的收藏」移出已选的 ${chosenIds.length} 首歌曲吗？已下载的本地音频缓存不会被删除。`,
      confirmText: '确认移出',
      danger: true,
    });
    if (!ok) return;
    const res = removeFavoriteTracksSafe(chosenIds);
    if (!res.ok) {
      showToast('本地存储写入失败，未能移出所选收藏');
      return;
    }
    exitManageMode();
    if (res.removed > 0) {
      showToast(`已从收藏移出 ${res.removed} 首歌曲`);
    }
  };

  const handleClearCache = async () => {
    const ok = await confirmDialog({
      title: '清空离线音乐缓存',
      message: batchProgress
        ? `将同时取消进行中的批量下载，并移除全部 ${totalCacheInfo.count} 首本地缓存音频（约 ${formatBytes(totalCacheInfo.bytes)}），不会删除收藏列表。`
        : `将移除全部 ${totalCacheInfo.count} 首本地缓存音频（约 ${formatBytes(totalCacheInfo.bytes)}），不会删除收藏列表。`,
      confirmText: '清空缓存',
      danger: true,
    });
    if (ok) {
      await clearAllOfflineMusicCache();
    }
  };

  const handleClearRecent = async () => {
    const ok = await confirmDialog({
      title: '清空最近播放',
      message: `确定清空全部 ${recentTracks.length} 条播放记录吗？不会影响已收藏的歌曲。`,
      confirmText: '清空记录',
      danger: true,
    });
    if (ok) {
      if (!clearRecentTracks()) {
        showToast('本地存储写入失败，未能清空最近播放记录');
        return;
      }
      showToast('已清空最近播放记录');
    }
  };

  const selectedVisibleCount = useMemo(
    () => filteredFavorites.reduce((acc, t) => acc + (selectedIds.has(t.id) ? 1 : 0), 0),
    [filteredFavorites, selectedIds],
  );

  return (
    <div className="space-y-3.5">
      {/* 轻切换芯片：我的收藏 | 最近播放（不增加顶部主 Tab 拥挤度） */}
      <div className="flex items-center justify-between gap-2">
        <div
          role="group"
          aria-label="收藏与最近播放切换"
          className={`inline-flex items-center p-0.5 rounded-full border ${theme.cardBorder} bg-white/[0.03]`}
        >
          <button
            type="button"
            aria-pressed={subView === 'favorites'}
            onClick={() => {
              tapTick();
              setSubView('favorites');
            }}
            className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11.5px] font-medium transition-colors cursor-pointer ${
              subView === 'favorites' ? `${theme.accentBg} ${theme.accentFg}` : theme.textMuted
            }`}
          >
            <Heart className="w-3 h-3" />
            <span>我的收藏 ({favorites.length})</span>
          </button>
          <button
            type="button"
            aria-pressed={subView === 'recent'}
            onClick={() => {
              tapTick();
              exitManageMode();
              setSubView('recent');
            }}
            className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11.5px] font-medium transition-colors cursor-pointer ${
              subView === 'recent' ? `${theme.accentBg} ${theme.accentFg}` : theme.textMuted
            }`}
          >
            <History className="w-3 h-3" />
            <span>最近播放 ({recentTracks.length})</span>
          </button>
        </div>

        {subView === 'favorites' && favorites.length > 0 && (
          <button
            type="button"
            onClick={() => {
              tapTick();
              if (manageMode) exitManageMode();
              else setManageMode(true);
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
              manageMode
                ? `${theme.accentBorder} bg-white/[0.08] ${theme.accentText}`
                : `${theme.cardBorder} bg-white/[0.03] ${theme.textSecondary}`
            }`}
          >
            <CheckSquare className="w-3 h-3" />
            <span>{manageMode ? '完成管理' : '批量管理'}</span>
          </button>
        )}
      </div>

      {/* 串行批量离线缓存实时进度条 */}
      {batchProgress && (
        <div
          className={`rounded-2xl border ${theme.accentBorder} ${theme.cardInnerBg} p-3 space-y-2`}
          data-testid="batch-cache-progress"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Loader2 className={`w-3.5 h-3.5 animate-spin shrink-0 ${theme.accentText}`} />
              <span className={`text-[12px] font-medium truncate ${theme.textPrimary}`}>
                正在离线缓存：{batchProgress.currentTitle}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className={`text-[11px] font-mono tabular-nums ${theme.accentText}`}>
                {batchProgress.done}/{batchProgress.total}
              </span>
              <button
                type="button"
                onClick={() => {
                  tapTick();
                  cancelBatchOfflineCache();
                }}
                className="px-2 py-0.5 rounded-full text-[10.5px] font-medium border border-rose-400/35 bg-rose-500/15 text-rose-200 cursor-pointer"
              >
                取消
              </button>
            </div>
          </div>
          <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-200"
              style={{
                width: `${Math.min(100, Math.round((batchProgress.done / Math.max(1, batchProgress.total)) * 100))}%`,
                backgroundColor: theme.accentHex,
              }}
            />
          </div>
        </div>
      )}

      {subView === 'favorites' ? (
        <>
          {/* 顶部统计、快捷动作与听过自动缓存策略卡 */}
          <div className={`rounded-[20px] border ${theme.cardBorder} ${theme.cardBg} p-3.5 space-y-3`}>
            <div className="flex items-center justify-between gap-2 flex-wrap">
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
                {filteredFavorites.length > 0 && !manageMode && (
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

            <div className="border-t border-white/[0.06] pt-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <HardDrive className={`w-3.5 h-3.5 shrink-0 ${theme.accentText}`} />
                <div className="min-w-0">
                  <p className={`text-[12px] font-medium ${theme.textPrimary}`}>听过自动缓存</p>
                  <p className={`text-[10.5px] truncate ${theme.textMuted}`}>
                    上限 500MB · 自动淘汰最久未听，重播秒切
                  </p>
                </div>
              </div>
              <Switch
                role="switch"
                checked={autoCacheEnabled}
                onChange={(next) => void toggleAutoCacheEnabled(next)}
                ariaLabel="听过自动缓存"
                onClass={theme.accentBg}
              />
            </div>
          </div>

          {/* 批量管理操作条 */}
          {manageMode && filteredFavorites.length > 0 && (
            <div
              className={`rounded-2xl border ${theme.accentBorder} ${theme.cardInnerBg} px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap`}
              data-testid="favorites-batch-bar"
            >
              <div className="flex items-center gap-2.5 text-[11.5px]">
                <span className={theme.textMuted}>
                  已选 <strong className={theme.textPrimary}>{selectedVisibleCount}</strong> / {filteredFavorites.length}
                </span>
                <button
                  type="button"
                  onClick={selectAllFiltered}
                  className={`font-medium ${theme.accentText} cursor-pointer`}
                >
                  全选
                </button>
                <button
                  type="button"
                  onClick={() => {
                    tapTick();
                    setSelectedIds(new Set());
                  }}
                  className={`font-medium ${theme.textMuted} hover:text-white cursor-pointer`}
                >
                  清空
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={selectedVisibleCount === 0 || Boolean(batchProgress)}
                  onClick={() => void handleBatchCache()}
                  className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-semibold ${theme.accentBg} ${theme.accentFg} disabled:opacity-45 cursor-pointer`}
                >
                  <Download className="w-3 h-3" />
                  <span>批量缓存 ({selectedVisibleCount})</span>
                </button>
                <button
                  type="button"
                  disabled={selectedVisibleCount === 0}
                  onClick={() => void handleBatchRemove()}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-[11px] font-semibold border border-rose-400/35 bg-rose-500/15 text-rose-200 disabled:opacity-45 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>移出 ({selectedVisibleCount})</span>
                </button>
              </div>
            </div>
          )}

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
          ) : manageMode ? (
            <div className="space-y-1.5">
              {filteredFavorites.map((track) => {
                const checked = selectedIds.has(track.id);
                const cached = getCachedTrackBytes(cachedMap, track.id) > 0;
                return (
                  <button
                    key={track.id}
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    onClick={() => toggleSelect(track.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-2xl border text-left transition-colors cursor-pointer ${
                      checked
                        ? `${theme.accentBorder} bg-white/[0.06]`
                        : `${theme.cardBorder} ${theme.cardInnerBg}`
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                        checked
                          ? `${theme.accentBg} ${theme.accentFg} border-transparent`
                          : `${theme.cardBorder} bg-white/[0.04]`
                      }`}
                    >
                      {checked && <Check className="w-3 h-3" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className={`text-[12.5px] font-medium truncate ${theme.textPrimary}`}>{track.title}</p>
                      <p className={`text-[10.5px] truncate ${theme.textMuted}`}>
                        {track.artist}
                        {track.album ? ` · ${track.album}` : ''}
                        {track.durationSec ? ` · ${formatDuration(track.durationSec)}` : ''}
                      </p>
                    </div>
                    {cached && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/15 text-emerald-300 shrink-0">
                        已离线
                      </span>
                    )}
                  </button>
                );
              })}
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
                  cachedBytes={getCachedTrackBytes(cachedMap, track.id)}
                  isCaching={Boolean(cachingIds[track.id])}
                />
              ))}
            </div>
          )}
        </>
      ) : (
        /* 最近播放历史视图 */
        <>
          <div className={`rounded-[20px] border ${theme.cardBorder} ${theme.cardBg} p-3.5 flex items-center justify-between gap-2 flex-wrap`}>
            <div className="space-y-0.5">
              <p className={`text-[13px] font-semibold ${theme.textPrimary}`}>
                最近播放 {recentTracks.length} 首
              </p>
              <p className={`text-[11px] ${theme.textMuted}`}>
                自动保留最近 50 首播放记录，可一键重播或红心收藏
              </p>
            </div>
            {recentTracks.length > 0 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleClearRecent()}
                  className={`px-3 py-1.5 rounded-full text-[11px] font-medium border ${theme.cardBorder} bg-white/[0.04] ${theme.textSecondary} cursor-pointer`}
                >
                  清空记录
                </button>
                <button
                  type="button"
                  onClick={() => {
                    tapTick();
                    void playTrack(recentTracks[0], recentTracks);
                  }}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11.5px] font-semibold ${theme.accentBg} ${theme.accentFg} active:scale-95 transition-transform cursor-pointer`}
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>播放全部</span>
                </button>
              </div>
            )}
          </div>

          {recentTracks.length === 0 ? (
            <div className={`rounded-[20px] border ${theme.cardBorder} ${theme.cardInnerBg} py-10 px-4 text-center space-y-1.5`}>
              <History className={`w-6 h-6 mx-auto ${theme.textMuted} opacity-60`} />
              <p className={`text-[13px] ${theme.textSecondary}`}>还没有最近播放记录</p>
              <p className={`text-[11px] ${theme.textMuted}`}>播放任意曲目后会自动出现在这里</p>
            </div>
          ) : (
            <div className="space-y-2">
              {recentTracks.map((track) => (
                <MusicTrackRow
                  key={track.id}
                  track={track}
                  queueContext={recentTracks}
                  theme={theme}
                  isCurrent={currentTrack?.id === track.id}
                  status={status}
                  isFav={favIdSet.has(track.id)}
                  cachedBytes={getCachedTrackBytes(cachedMap, track.id)}
                  isCaching={Boolean(cachingIds[track.id])}
                />
              ))}
            </div>
          )}
        </>
      )}

      {importOpen && (
        <Suspense fallback={null}>
          <MusicPlaylistImportSheet
            open={importOpen}
            onClose={() => setImportOpen(false)}
            theme={theme}
            activeSourceId={importTargetSourceId}
            existingFavorites={favorites}
          />
        </Suspense>
      )}
    </div>
  );
};
