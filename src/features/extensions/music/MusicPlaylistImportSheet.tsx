import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Info,
  Link2,
  Loader2,
  Music2,
  Sparkles,
} from 'lucide-react';
import type { ThemeConfig } from '../../../shared/theme/themeStyles';
import { showToast } from '../../../shared/store/uiStore';
import { BottomSheet } from '../../../shared/ui';
import { tapTick } from '../../../shared/utils/haptics';
import { buildTrackDedupeKey, formatDuration } from './musicFormatters';
import { importFavoriteTracksSafe } from './musicStore';
import {
  fetchExternalPlaylist,
  type ImportedPlaylistResult,
  type PlaylistPlatform,
} from './playlistImporter';
import type { MusicTrack } from './types';

export interface MusicPlaylistImportSheetProps {
  open: boolean;
  onClose: () => void;
  theme: ThemeConfig;
  activeSourceId: string | null;
  existingFavorites: MusicTrack[];
}

export const MusicPlaylistImportSheet: React.FC<MusicPlaylistImportSheetProps> = ({
  open,
  onClose,
  theme,
  activeSourceId,
  existingFavorites,
}) => {
  const [rawInput, setRawInput] = useState('');
  const [platformPref, setPlatformPref] = useState<'auto' | PlaylistPlatform>('auto');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportedPlaylistResult | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!open) {
      setErrorMsg(null);
      setLoading(false);
    }
  }, [open]);

  const existingIdSet = useMemo(() => new Set(existingFavorites.map((f) => f.id)), [existingFavorites]);
  const existingKeySet = useMemo(
    () => new Set(existingFavorites.map((f) => buildTrackDedupeKey(f.title, f.artist))),
    [existingFavorites],
  );

  const isDuplicateTrack = (t: MusicTrack): boolean => {
    if (existingIdSet.has(t.id)) return true;
    const key = buildTrackDedupeKey(t.title, t.artist);
    return key !== '|' && existingKeySet.has(key);
  };

  const previewStats = useMemo(() => {
    if (!preview) return { total: 0, dupes: 0, freshIds: [] as string[] };
    const freshIds: string[] = [];
    let dupes = 0;
    for (const t of preview.tracks) {
      if (isDuplicateTrack(t)) dupes += 1;
      else freshIds.push(t.id);
    }
    return { total: preview.tracks.length, dupes, freshIds };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview, existingIdSet, existingKeySet]);

  const handleParse = async () => {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      setErrorMsg('请先粘贴 QQ 音乐或网易云歌单分享链接、分享文案或数字 ID');
      return;
    }
    tapTick();
    setLoading(true);
    setErrorMsg(null);
    try {
      const result = await fetchExternalPlaylist(trimmed, activeSourceId || 'imported', {
        preferredPlatform: platformPref === 'auto' ? undefined : platformPref,
      });
      setPreview(result);
      const initial = new Set<string>();
      for (const t of result.tracks) {
        if (!isDuplicateTrack(t)) initial.add(t.id);
      }
      setSelectedIds(initial);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '解析歌单失败，请检查链接或网络后重试');
    } finally {
      setLoading(false);
    }
  };

  const toggleTrackSelect = (trackId: string) => {
    tapTick();
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(trackId)) next.delete(trackId);
      else next.add(trackId);
      return next;
    });
  };

  const handleSelectAllFresh = () => {
    tapTick();
    setSelectedIds(new Set(previewStats.freshIds));
  };

  const handleClearSelection = () => {
    tapTick();
    setSelectedIds(new Set());
  };

  const handleConfirmImport = () => {
    if (!preview) return;
    const chosen = preview.tracks.filter((t) => selectedIds.has(t.id));
    if (chosen.length === 0) {
      showToast('请至少勾选一首待导入的歌曲');
      return;
    }
    tapTick();
    const { added, skipped, ok } = importFavoriteTracksSafe(chosen);
    if (!ok) {
      showToast('本地存储空间不足，歌单导入保存失败');
      return;
    }
    if (added > 0) {
      showToast(
        skipped > 0
          ? `已导入 ${added} 首到「我的收藏」（跳过 ${skipped} 首重复）`
          : `已导入 ${added} 首歌曲到「我的收藏」`,
      );
    } else {
      showToast('所选歌曲均已在「我的收藏」中');
    }
    setPreview(null);
    setRawInput('');
    setSelectedIds(new Set());
    onClose();
  };

  const selectedCount = selectedIds.size;

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={preview ? '歌单预览与导入' : '导入外部歌单'}
      subtitle={
        preview
          ? `${preview.platform === 'tx' ? 'QQ 音乐' : '网易云音乐'} · 已自动标注重复项`
          : '免登录拉取 QQ 音乐 / 网易云公开歌单并入收藏'
      }
      headerIcon={<Link2 className={`w-4 h-4 ${theme.accentText}`} />}
      theme={theme}
      zIndexClass="z-[110]"
      ariaLabel="导入外部歌单面板"
      footer={
        preview ? (
          <div className="flex items-center gap-2" data-no-sheet-drag>
            <button
              type="button"
              onClick={() => {
                tapTick();
                setPreview(null);
                setErrorMsg(null);
              }}
              className={`inline-flex items-center gap-1 px-3.5 py-2.5 rounded-2xl text-[12.5px] font-medium border ${theme.cardBorder} bg-white/[0.04] ${theme.textSecondary} cursor-pointer shrink-0`}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>换链接</span>
            </button>
            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={handleConfirmImport}
              className={`flex-1 py-2.5 rounded-2xl text-[13px] font-semibold ${theme.accentBg} ${theme.accentFg} disabled:opacity-45 active:scale-[0.98] transition-transform cursor-pointer`}
            >
              {selectedCount > 0 ? `导入选中 (${selectedCount} 首) 到我的收藏` : '无可导入的新增曲目'}
            </button>
          </div>
        ) : undefined
      }
    >
      {!preview ? (
        <div className="space-y-3.5 py-1" data-no-sheet-drag>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className={`text-[12px] font-medium ${theme.textSecondary}`}>粘贴分享文案、链接或歌单 ID</span>
              <div className={`inline-flex items-center rounded-full p-0.5 border ${theme.cardBorder} bg-white/[0.03]`}>
                {(
                  [
                    { key: 'auto', label: '自动' },
                    { key: 'tx', label: 'QQ音乐' },
                    { key: 'wy', label: '网易云' },
                  ] as const
                ).map((item) => {
                  const active = platformPref === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        tapTick();
                        setPlatformPref(item.key);
                      }}
                      className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium transition-colors cursor-pointer ${
                        active ? `${theme.accentBg} ${theme.accentFg}` : theme.textMuted
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <textarea
              aria-label="外部歌单分享链接或歌单 ID"
              rows={4}
              value={rawInput}
              onChange={(e) => {
                setRawInput(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              placeholder={
                '粘贴 QQ 音乐 / 网易云「分享 → 复制链接」的整段文案，或输入纯数字歌单 ID\n例如：分享歌单《静夜伴眠》https://c6.y.qq.com/...'
              }
              className={`w-full resize-none rounded-2xl border ${theme.cardBorder} ${theme.cardInnerBg} p-3 text-[12.5px] leading-relaxed ${theme.textPrimary} placeholder:text-slate-500 focus:outline-none`}
            />
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-2xl border border-amber-400/30 bg-amber-500/10 px-3.5 py-2.5 text-[11.5px] text-amber-200 leading-relaxed"
            >
              {errorMsg}
            </div>
          )}

          <button
            type="button"
            disabled={loading || !rawInput.trim()}
            onClick={() => void handleParse()}
            className={`w-full py-2.5 rounded-2xl text-[13px] font-semibold ${theme.accentBg} ${theme.accentFg} disabled:opacity-45 active:scale-[0.98] transition-transform cursor-pointer flex items-center justify-center gap-2`}
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            <span>{loading ? '正在解析歌单…' : '解析歌单'}</span>
          </button>

          {/* 零登录操作指引 */}
          <div className={`rounded-2xl border ${theme.cardBorder} ${theme.cardInnerBg} p-3.5 space-y-1.5`}>
            <div className="flex items-center gap-1.5">
              <Info className={`w-3.5 h-3.5 shrink-0 ${theme.accentText}`} />
              <span className={`text-[11.5px] font-semibold ${theme.textSecondary}`}>
                QQ 音乐「我喜欢」免登录导入提示
              </span>
            </div>
            <p className={`text-[11px] leading-relaxed ${theme.textMuted}`}>
              1. QQ 音乐默认将个人主页与「我喜欢」设为私密；请在 QQ 音乐「我的 → 头像 → 右上角 … → 访问设置」中开启公开，或将喜欢的歌全选转存为一个公开歌单。
            </p>
            <p className={`text-[11px] leading-relaxed ${theme.textMuted}`}>
              2. 点击歌单「分享 → 复制链接」直接粘贴到上方即可，全程零登录、零 Cookie。播放时若 QQ 源暂不可用，会自动在同音源其他平台静默换源。
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-3 py-1" data-no-sheet-drag>
          {/* 歌单摘要头卡 */}
          <div className={`rounded-2xl border ${theme.cardBorder} ${theme.cardInnerBg} p-3 flex items-center gap-3`}>
            <div
              className={`w-12 h-12 rounded-xl border ${theme.cardBorder} flex items-center justify-center shrink-0 overflow-hidden`}
              style={{
                backgroundImage: `radial-gradient(circle at 30% 30%, ${theme.accentHex}38, rgba(15,23,42,0.9))`,
              }}
            >
              {preview.coverUrl ? (
                <img src={preview.coverUrl} alt="" className="w-full h-full object-cover" />
              ) : (
                <Music2 className={`w-5 h-5 ${theme.accentText}`} />
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <p className={`text-[13.5px] font-semibold truncate ${theme.textPrimary}`}>{preview.name}</p>
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/[0.07] ${theme.accentText}`}>
                  {preview.platform === 'tx' ? 'QQ 音乐' : '网易云'}
                </span>
                {preview.creator && (
                  <span className={`text-[10.5px] truncate ${theme.textMuted}`}>{preview.creator}</span>
                )}
              </div>
              <p className={`text-[11px] ${theme.textMuted}`}>
                共解析 {previewStats.total} 首
                {preview.truncated ? `（总 ${preview.totalDeclared} 首，单次上限 500）` : ''}
                {previewStats.dupes > 0 ? ` · ${previewStats.dupes} 首已在收藏` : ''}
              </p>
            </div>
          </div>

          {/* 快捷勾选栏 */}
          <div className="flex items-center justify-between px-1">
            <span className={`text-[11.5px] ${theme.textMuted}`}>
              已勾选 <strong className={theme.textPrimary}>{selectedCount}</strong> / {previewStats.freshIds.length} 首新增
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSelectAllFresh}
                className={`text-[11.5px] font-medium ${theme.accentText} cursor-pointer`}
              >
                全选新增
              </button>
              <button
                type="button"
                onClick={handleClearSelection}
                className={`text-[11.5px] font-medium ${theme.textMuted} hover:text-white cursor-pointer`}
              >
                取消全选
              </button>
            </div>
          </div>

          {/* 曲目勾选列表 */}
          <div className="max-h-[300px] overflow-y-auto no-scrollbar space-y-1.5 pr-0.5">
            {preview.tracks.map((track) => {
              const dup = isDuplicateTrack(track);
              const checked = !dup && selectedIds.has(track.id);
              return (
                <button
                  key={track.id}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  disabled={dup}
                  onClick={() => toggleTrackSelect(track.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl border text-left transition-colors ${
                    dup
                      ? `${theme.cardBorder} bg-white/[0.015] opacity-55 cursor-not-allowed`
                      : checked
                        ? `${theme.accentBorder} bg-white/[0.06] cursor-pointer`
                        : `${theme.cardBorder} ${theme.cardInnerBg} cursor-pointer`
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

                  {dup && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/15 text-emerald-300 shrink-0">
                      已在收藏
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </BottomSheet>
  );
};
