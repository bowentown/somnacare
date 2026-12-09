import React from 'react';
import { CheckCircle2, Download, Heart, ListPlus, Loader2, Music2 } from 'lucide-react';
import type { ThemeConfig } from '../../../shared/theme/themeStyles';
import { showToast } from '../../../shared/store/uiStore';
import { tapTick } from '../../../shared/utils/haptics';
import {
  cacheTrackOffline,
  playNextInQueue,
  playTrack,
  removeTrackOfflineCache,
} from './musicController';
import { formatDuration } from './musicFormatters';
import { toggleFavoriteTrackSafe } from './musicStore';
import type { MusicTrack, PlaybackStatus } from './types';

export interface MusicTrackRowProps {
  track: MusicTrack;
  queueContext: MusicTrack[];
  theme: ThemeConfig;
  isCurrent: boolean;
  status: PlaybackStatus;
  isFav: boolean;
  cachedBytes: number;
  isCaching: boolean;
}

export const MusicTrackRow: React.FC<MusicTrackRowProps> = React.memo(function MusicTrackRow({
  track,
  queueContext,
  theme,
  isCurrent,
  status,
  isFav,
  cachedBytes,
  isCaching,
}) {
  const isPlayingCurrent = isCurrent && status === 'playing';

  return (
    <div
      className={`flex items-center gap-1.5 px-3 py-2.5 rounded-2xl border transition-colors ${
        isCurrent
          ? `${theme.accentBorder} bg-white/[0.06]`
          : `${theme.cardBorder} ${theme.cardBg}`
      }`}
    >
      <button
        type="button"
        onClick={() => {
          tapTick();
          void playTrack(track, queueContext);
        }}
        className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer focus:outline-none"
      >
        <div
          className={`relative w-9 h-9 rounded-xl border ${theme.cardBorder} flex items-center justify-center shrink-0 overflow-hidden`}
          style={{
            backgroundImage: isCurrent
              ? `radial-gradient(circle at 35% 30%, ${theme.accentHex}45, rgba(15,23,42,0.85))`
              : undefined,
          }}
        >
          {track.coverUrl ? (
            <img src={track.coverUrl} alt="" className="w-full h-full object-cover" />
          ) : (
            <Music2 className={`w-4 h-4 ${isCurrent ? theme.accentText : theme.textMuted}`} />
          )}
          {isPlayingCurrent && (
            <span
              aria-hidden="true"
              className="absolute inset-0 bg-[#050812]/55 flex items-end justify-center gap-[2px] pb-2"
            >
              <span
                className="w-[2.5px] h-3 rounded-full origin-bottom animate-music-eq-1"
                style={{ backgroundColor: theme.accentHex }}
              />
              <span
                className="w-[2.5px] h-3.5 rounded-full origin-bottom animate-music-eq-2"
                style={{ backgroundColor: theme.accentHex }}
              />
              <span
                className="w-[2.5px] h-2.5 rounded-full origin-bottom animate-music-eq-3"
                style={{ backgroundColor: theme.accentHex }}
              />
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <p className={`text-[13.5px] font-medium truncate ${isCurrent ? theme.accentText : theme.textPrimary}`}>
              {track.title}
            </p>
            {isPlayingCurrent && (
              <span className={`text-[10px] font-semibold shrink-0 ${theme.accentText}`}>播放中</span>
            )}
          </div>
          <p className={`text-[11px] truncate mt-0.5 ${theme.textMuted}`}>
            {track.artist}
            {track.album ? ` · ${track.album}` : ''}
            {track.durationSec ? ` · ${formatDuration(track.durationSec)}` : ''}
          </p>
        </div>
      </button>

      <div className="flex items-center gap-1 shrink-0">
        {!isCurrent && (
          <button
            type="button"
            aria-label={`下一首播放「${track.title}」`}
            onClick={() => {
              tapTick();
              playNextInQueue(track);
            }}
            className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${theme.textMuted} hover:text-white hover:bg-white/[0.06]`}
          >
            <ListPlus className="w-4 h-4" />
          </button>
        )}

        <button
          type="button"
          aria-label={cachedBytes > 0 ? `移除「${track.title}」离线缓存` : `离线缓存「${track.title}」`}
          disabled={isCaching}
          onClick={() => {
            tapTick();
            if (cachedBytes > 0) void removeTrackOfflineCache(track.id);
            else void cacheTrackOffline(track);
          }}
          className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 disabled:opacity-50 ${
            cachedBytes > 0
              ? 'text-emerald-300 bg-emerald-500/10'
              : `${theme.textMuted} hover:text-white hover:bg-white/[0.06]`
          }`}
        >
          {isCaching ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : cachedBytes > 0 ? (
            <CheckCircle2 className="w-4 h-4" />
          ) : (
            <Download className="w-4 h-4" />
          )}
        </button>

        <button
          type="button"
          aria-label={isFav ? `取消收藏「${track.title}」` : `收藏「${track.title}」`}
          onClick={() => {
            tapTick();
            const res = toggleFavoriteTrackSafe(track);
            if (!res.ok) {
              showToast('本地存储空间不足，收藏保存失败');
              return;
            }
            showToast(res.added ? `已收藏「${track.title}」` : `已取消收藏「${track.title}」`);
          }}
          className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 ${
            isFav
              ? 'text-rose-400 bg-rose-500/10'
              : `${theme.textMuted} hover:text-rose-300 hover:bg-white/[0.06]`
          }`}
        >
          <Heart className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} />
        </button>
      </div>
    </div>
  );
});
