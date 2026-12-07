import React, { useEffect, useRef } from 'react';
import { Captions, Languages, Loader2 } from 'lucide-react';
import type { ThemeConfig } from '../../../shared/theme/themeStyles';
import { tapTick } from '../../../shared/utils/haptics';
import {
  nudgeLyricOffset,
  resetLyricOffset,
  retryFetchLyrics,
  seekMusic,
  toggleTranslationDisplay,
} from './musicController';
import { setDesktopLyricSheetOpen } from './musicStore';
import type { DesktopLyricConfig, LyricLine, MusicTrack } from './types';

function formatOffsetSec(offsetMs: number): string {
  const sec = offsetMs / 1000;
  if (sec === 0) return '0.0s';
  return `${sec > 0 ? '+' : ''}${sec.toFixed(1)}s`;
}

export interface MusicLyricsStageProps {
  track: MusicTrack;
  theme: ThemeConfig;
  surfaceHex: string;
  lyrics: LyricLine[];
  lyricsLoading: boolean;
  activeLyricIdx: number;
  lyricOffsetMs: number;
  showTranslation: boolean;
  hasAnyTranslation: boolean;
  desktopLyric: DesktopLyricConfig;
}

/** 影院级无框双语歌词舞台：上下羽化遮罩、逐句定位、±0.5s 偏移校准、双语开关与桌面歌词入口 */
export const MusicLyricsStage: React.FC<MusicLyricsStageProps> = ({
  track,
  theme,
  surfaceHex,
  lyrics,
  lyricsLoading,
  activeLyricIdx,
  lyricOffsetMs,
  showTranslation,
  hasAnyTranslation,
  desktopLyric,
}) => {
  const activeLyricRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (activeLyricIdx < 0) return;
    activeLyricRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [activeLyricIdx]);

  return (
    <div className="space-y-2.5" data-no-sheet-drag>
      <div className="text-center px-4">
        <p className={`text-[13.5px] font-semibold truncate ${theme.textPrimary}`}>
          {track.title}
        </p>
        <p className={`text-[11px] truncate ${theme.textMuted}`}>{track.artist}</p>
      </div>

      <div className="relative h-[320px]">
        {/* 顶部柔和羽化渐隐遮罩 */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-0 right-0 h-10 z-10"
          style={{
            background: `linear-gradient(to bottom, ${surfaceHex} 0%, transparent 100%)`,
          }}
        />
        {/* 底部柔和羽化渐隐遮罩 */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 left-0 right-0 h-12 z-10"
          style={{
            background: `linear-gradient(to top, ${surfaceHex} 0%, transparent 100%)`,
          }}
        />

        <div className="h-full overflow-y-auto no-scrollbar px-3 py-2">
          {lyricsLoading ? (
            <div className={`h-full flex flex-col items-center justify-center gap-2 ${theme.textMuted}`}>
              <Loader2 className="w-5 h-5 animate-spin" />
              <span className="text-[12px]">正在获取双语歌词…</span>
            </div>
          ) : lyrics.length === 0 ? (
            <div className={`h-full flex flex-col items-center justify-center gap-2 ${theme.textMuted}`}>
              <span className="text-[13.5px]">暂无歌词</span>
              <span className="text-[11px] opacity-70">闭上眼睛，静静聆听旋律</span>
              <button
                type="button"
                onClick={() => {
                  tapTick();
                  void retryFetchLyrics(true);
                }}
                className={`mt-1 px-3.5 py-1.5 rounded-full text-[11.5px] font-medium border ${theme.cardBorder} bg-white/[0.04] ${theme.textSecondary} cursor-pointer`}
              >
                重新获取歌词
              </button>
            </div>
          ) : (
            <div className="space-y-3.5 py-16 text-center">
              {lyrics.map((line, idx) => {
                const active = idx === activeLyricIdx;
                return (
                  <button
                    key={`${line.timeSec}-${idx}`}
                    ref={active ? activeLyricRef : undefined}
                    type="button"
                    onClick={() => {
                      if (line.timeSec >= 0) void seekMusic(Math.round(line.timeSec * 1000));
                    }}
                    className="block w-full px-2 py-1 rounded-xl transition-opacity cursor-pointer"
                  >
                    <span
                      className={`block leading-relaxed transition-colors ${
                        active
                          ? 'text-[17.5px] font-semibold'
                          : `${theme.textMuted} text-[13.5px] opacity-55 hover:opacity-90`
                      }`}
                      style={active ? { color: theme.accentHex } : undefined}
                    >
                      {line.text}
                    </span>
                    {showTranslation && line.translation && (
                      <span
                        className={`block mt-0.5 leading-snug ${
                          active
                            ? `${theme.textSecondary} text-[13px]`
                            : `${theme.textMuted} text-[11.5px] opacity-45`
                        }`}
                      >
                        {line.translation}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 歌词微调控制条（±0.5s 偏移校准 / 译文开关 / 桌面歌词） */}
      <div
        className={`flex items-center justify-between gap-2 px-3 py-1.5 rounded-full border ${theme.cardBorder} ${theme.cardInnerBg}`}
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="歌词提前 0.5 秒"
            onClick={() => {
              tapTick();
              void nudgeLyricOffset(-500);
            }}
            className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${theme.textSecondary} hover:bg-white/[0.08] cursor-pointer`}
          >
            -0.5s
          </button>
          <button
            type="button"
            aria-label="重置歌词时间偏移"
            onClick={() => {
              tapTick();
              void resetLyricOffset();
            }}
            className={`px-2 py-0.5 rounded-full text-[11px] tabular-nums font-medium cursor-pointer ${
              lyricOffsetMs !== 0 ? theme.accentText : theme.textMuted
            }`}
          >
            {formatOffsetSec(lyricOffsetMs)}
          </button>
          <button
            type="button"
            aria-label="歌词延后 0.5 秒"
            onClick={() => {
              tapTick();
              void nudgeLyricOffset(500);
            }}
            className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${theme.textSecondary} hover:bg-white/[0.08] cursor-pointer`}
          >
            +0.5s
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label={
              hasAnyTranslation
                ? showTranslation
                  ? '隐藏双语译文'
                  : '显示双语译文'
                : '匹配官方中文译文'
            }
            aria-pressed={hasAnyTranslation ? showTranslation : false}
            onClick={() => {
              tapTick();
              void toggleTranslationDisplay();
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
              hasAnyTranslation && showTranslation
                ? `${theme.accentText} bg-white/[0.09]`
                : hasAnyTranslation
                  ? `${theme.textSecondary} hover:text-white`
                  : `${theme.textMuted} opacity-70 hover:opacity-100`
            }`}
          >
            <Languages className="w-3 h-3" />
            <span>{hasAnyTranslation ? (showTranslation ? '双语' : '译') : '译'}</span>
          </button>

          <button
            type="button"
            aria-label="桌面歌词设置"
            onClick={() => {
              tapTick();
              setDesktopLyricSheetOpen(true);
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium transition-colors cursor-pointer ${
              desktopLyric.enabled
                ? `${theme.accentText} bg-white/[0.09]`
                : `${theme.textMuted} hover:text-white`
            }`}
          >
            <Captions className="w-3 h-3" />
            <span>桌词</span>
          </button>
        </div>
      </div>
    </div>
  );
};
