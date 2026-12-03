import React from 'react';
import { ListMusic, Music2, Trash2, X } from 'lucide-react';
import type { ThemeConfig } from '../../../shared/theme/themeStyles';
import { BottomSheet } from '../../../shared/ui';
import { tapTick } from '../../../shared/utils/haptics';
import { playTrack } from './musicController';
import { formatDuration } from './musicFormatters';
import {
  clearUpcomingQueue,
  removeFromQueue,
  setQueueSheetOpen,
  useMusicStore,
} from './musicStore';

export interface MusicQueueSheetProps {
  theme: ThemeConfig;
}

export const MusicQueueSheet: React.FC<MusicQueueSheetProps> = ({ theme }) => {
  const open = useMusicStore((s) => s.queueSheetOpen);
  const queue = useMusicStore((s) => s.queue);
  const currentTrack = useMusicStore((s) => s.currentTrack);
  const status = useMusicStore((s) => s.status);

  const canClearUpcoming = queue.length > (currentTrack ? 1 : 0);

  return (
    <BottomSheet
      open={open}
      onClose={() => setQueueSheetOpen(false)}
      title={`待播队列 (${queue.length})`}
      subtitle="点按曲目立即切播，可随时插队或移出"
      headerIcon={<ListMusic className={`w-4 h-4 ${theme.accentText}`} />}
      theme={theme}
      zIndexClass="z-[110]"
      ariaLabel="待播队列面板"
      headerRight={
        canClearUpcoming ? (
          <button
            type="button"
            onClick={() => {
              tapTick();
              clearUpcomingQueue();
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border ${theme.cardBorder} bg-white/[0.04] ${theme.textSecondary} hover:text-rose-300 cursor-pointer`}
          >
            <Trash2 className="w-3 h-3" />
            <span>清空待播</span>
          </button>
        ) : undefined
      }
    >
      {queue.length === 0 ? (
        <div className={`py-12 text-center space-y-1.5 ${theme.textMuted}`}>
          <Music2 className="w-6 h-6 mx-auto opacity-55" />
          <p className="text-[13px]">待播队列为空</p>
          <p className="text-[11px] opacity-75">在搜索结果或收藏中点选歌曲或点击「下一首播放」加入</p>
        </div>
      ) : (
        <div className="space-y-1.5 py-1">
          {queue.map((track, idx) => {
            const isCurrent = currentTrack?.id === track.id;
            const isPlayingCurrent = isCurrent && status === 'playing';
            return (
              <div
                key={track.id}
                className={`flex items-center gap-2 px-3 py-2.5 rounded-2xl border transition-colors ${
                  isCurrent
                    ? `${theme.accentBorder} bg-white/[0.06]`
                    : `${theme.cardBorder} ${theme.cardInnerBg}`
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    tapTick();
                    void playTrack(track, queue);
                  }}
                  className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer focus:outline-none"
                >
                  <div className="w-6 text-center shrink-0">
                    {isPlayingCurrent ? (
                      <span
                        aria-hidden="true"
                        className="inline-flex items-end justify-center gap-[2px] h-3.5"
                      >
                        <span
                          className="w-[2.5px] h-2.5 rounded-full origin-bottom animate-music-eq-1"
                          style={{ backgroundColor: theme.accentHex }}
                        />
                        <span
                          className="w-[2.5px] h-3.5 rounded-full origin-bottom animate-music-eq-2"
                          style={{ backgroundColor: theme.accentHex }}
                        />
                        <span
                          className="w-[2.5px] h-2 rounded-full origin-bottom animate-music-eq-3"
                          style={{ backgroundColor: theme.accentHex }}
                        />
                      </span>
                    ) : (
                      <span className={`text-[11px] tabular-nums ${isCurrent ? theme.accentText : theme.textMuted}`}>
                        {idx + 1}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className={`text-[13px] font-medium truncate ${isCurrent ? theme.accentText : theme.textPrimary}`}>
                      {track.title}
                    </p>
                    <p className={`text-[11px] truncate mt-0.5 ${theme.textMuted}`}>
                      {track.artist}
                      {track.durationSec ? ` · ${formatDuration(track.durationSec)}` : ''}
                    </p>
                  </div>
                </button>

                {!isCurrent && (
                  <button
                    type="button"
                    aria-label={`从队列移除「${track.title}」`}
                    onClick={() => {
                      tapTick();
                      removeFromQueue(track.id);
                    }}
                    className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${theme.textMuted} hover:text-rose-300 hover:bg-white/[0.06] cursor-pointer`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </BottomSheet>
  );
};
