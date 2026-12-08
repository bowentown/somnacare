import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Music2, Plus, Search } from 'lucide-react';
import type { ThemeConfig } from '../../../shared/theme/themeStyles';
import { tapTick } from '../../../shared/utils/haptics';
import { getCachedTrackBytes, PLATFORM_LABELS } from './musicFormatters';
import { setActiveSource } from './musicStore';
import { MusicTrackRow } from './MusicTrackRow';
import { searchTracks } from './sourceAdapters';
import type { LxPlatformCode, MusicSourceConfig, MusicTrack, PlaybackStatus } from './types';

export interface MusicSearchPanelProps {
  theme: ThemeConfig;
  sources: MusicSourceConfig[];
  activeSource?: MusicSourceConfig;
  currentTrack: MusicTrack | null;
  status: PlaybackStatus;
  favIdSet: Set<string>;
  cachedMap: Record<string, number>;
  cachingIds: Record<string, boolean>;
  onGoSources: () => void;
}

export const MusicSearchPanel: React.FC<MusicSearchPanelProps> = ({
  theme,
  sources,
  activeSource,
  currentTrack,
  status,
  favIdSet,
  cachedMap,
  cachingIds,
  onGoSources,
}) => {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [emptyHint, setEmptyHint] = useState<string | null>(null);
  const [results, setResults] = useState<MusicTrack[]>([]);
  const [selectedPlatform, setSelectedPlatform] = useState<LxPlatformCode | undefined>(undefined);
  // 请求代次与挂载守卫：切换音源、切换平台、再次发起搜索或卸载后，所有晚到的旧响应/旧报错一律丢弃
  const searchSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      searchSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    // 外部切换当前音源时也作废所有在途搜索请求
    searchSeqRef.current += 1;
    setSearching(false);
  }, [activeSource?.id]);

  const lxPlatforms = useMemo<LxPlatformCode[]>(() => {
    if (!activeSource || activeSource.kind !== 'lx_script' || !activeSource.lxSources) return [];
    const keys = Object.keys(activeSource.lxSources) as LxPlatformCode[];
    return keys.length > 0 ? keys : ['wy', 'kw'];
  }, [activeSource]);

  useEffect(() => {
    if (lxPlatforms.length > 0) {
      if (!selectedPlatform || !lxPlatforms.includes(selectedPlatform)) {
        setSelectedPlatform(lxPlatforms[0]);
      }
    } else {
      setSelectedPlatform(undefined);
    }
  }, [lxPlatforms, selectedPlatform]);

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = query.trim();
    if (!q) return;
    if (!activeSource) {
      setSearchError('请先添加一个自定义音源');
      return;
    }
    tapTick();
    const seq = ++searchSeqRef.current;
    const reqSource = activeSource;
    const reqPlatform = selectedPlatform;
    setSearching(true);
    setSearchError(null);
    setEmptyHint(null);
    try {
      const list = await searchTracks(reqSource, q, reqPlatform);
      if (!mountedRef.current || searchSeqRef.current !== seq) return;
      setResults(list);
      if (list.length === 0) {
        setEmptyHint('未找到匹配的曲目，可尝试更换关键词或切换音源平台');
      }
    } catch (err) {
      if (!mountedRef.current || searchSeqRef.current !== seq) return;
      const raw = err instanceof Error ? err.message : '';
      const friendly =
        !raw || /Failed to fetch|NetworkError|Load failed|AbortError|SyntaxError/i.test(raw)
          ? '搜索请求失败，请检查网络连接或音源接口配置'
          : raw;
      setSearchError(friendly);
      setResults([]);
    } finally {
      if (mountedRef.current && searchSeqRef.current === seq) {
        setSearching(false);
      }
    }
  };

  if (sources.length === 0) {
    return (
      <div className={`rounded-[22px] border ${theme.cardBorder} ${theme.cardBg} p-6 text-center space-y-3`}>
        <div className={`w-12 h-12 rounded-2xl mx-auto flex items-center justify-center bg-white/[0.05] ${theme.accentText}`}>
          <Music2 className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h3 className={`text-[15px] font-semibold ${theme.textPrimary}`}>先添加一个自定义音乐源</h3>
          <p className={`text-[12px] leading-relaxed ${theme.textMuted}`}>
            应用不内置版权曲库。你可以导入兼容洛雪（LX Music）协议的 .js 音源脚本，或连接个人 Navidrome / Subsonic / HTTP 曲库。
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            tapTick();
            onGoSources();
          }}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-[12.5px] font-semibold ${theme.accentBg} ${theme.accentFg} active:scale-95 transition-transform cursor-pointer`}
        >
          <Plus className="w-4 h-4" />
          <span>去添加音源</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3.5">
      {/* 当前音源切换 */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          {sources.map((s) => {
            const active = s.id === activeSource?.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  tapTick();
                  searchSeqRef.current += 1;
                  setSearching(false);
                  setActiveSource(s.id);
                  setResults([]);
                  setSearchError(null);
                  setEmptyHint(null);
                }}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                  active
                    ? `${theme.accentBorder} bg-white/[0.08] ${theme.textPrimary}`
                    : `${theme.cardBorder} bg-white/[0.02] ${theme.textMuted}`
                }`}
              >
                {s.name}
              </button>
            );
          })}
        </div>
      </div>

      {lxPlatforms.length > 1 && (
        <div className="flex items-center gap-1.5 flex-wrap">
          {lxPlatforms.map((plat) => {
            const active = selectedPlatform === plat;
            return (
              <button
                key={plat}
                type="button"
                aria-label={`切换到 ${PLATFORM_LABELS[plat] ?? plat.toUpperCase()} 平台`}
                aria-pressed={active}
                onClick={() => {
                  tapTick();
                  searchSeqRef.current += 1;
                  setSearching(false);
                  setSelectedPlatform(plat);
                  setResults([]);
                  setSearchError(null);
                  setEmptyHint(null);
                }}
                className={`px-2.5 py-1 rounded-xl text-[11px] font-medium transition-colors cursor-pointer ${
                  active
                    ? `${theme.accentBg} ${theme.accentFg}`
                    : `bg-white/[0.04] ${theme.textMuted} hover:text-white`
                }`}
              >
                {PLATFORM_LABELS[plat] ?? plat.toUpperCase()}
              </button>
            );
          })}
        </div>
      )}

      {/* 搜索栏 */}
      <form onSubmit={(e) => void handleSearch(e)} className="flex items-center gap-2">
        <div className={`flex-1 flex items-center gap-2 px-3.5 py-2.5 rounded-2xl border ${theme.cardBorder} ${theme.cardInnerBg}`}>
          <Search className={`w-4 h-4 shrink-0 ${theme.textMuted}`} />
          <input
            type="search"
            aria-label="搜索歌曲或歌手"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索歌名、歌手或专辑…"
            className={`w-full bg-transparent text-[13.5px] ${theme.textPrimary} placeholder:text-slate-500 focus:outline-none`}
          />
        </div>
        <button
          type="submit"
          aria-label="搜索"
          disabled={searching || !query.trim()}
          className={`px-4 py-2.5 rounded-2xl text-[13px] font-semibold ${theme.accentBg} ${theme.accentFg} disabled:opacity-50 active:scale-95 transition-transform cursor-pointer shrink-0`}
        >
          {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : '搜索'}
        </button>
      </form>

      {searchError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-center text-[12px] text-rose-200"
        >
          {searchError}
        </div>
      )}

      {emptyHint && !searchError && (
        <p className={`text-[12px] text-center py-6 ${theme.textMuted}`}>{emptyHint}</p>
      )}

      {results.length > 0 && (
        <div className="space-y-2">
          {results.map((track) => (
            <MusicTrackRow
              key={track.id}
              track={track}
              queueContext={results}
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
    </div>
  );
};
