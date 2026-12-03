import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Code2,
  Download,
  FileUp,
  Globe,
  Heart,
  Link2,
  Loader2,
  Music2,
  Play,
  Plus,
  Search,
  Server,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { getCurrentTheme, useProfileStore } from '../../../shared/store/profileStore';
import { showToast } from '../../../shared/store/uiStore';
import { confirmDialog } from '../../../shared/ui';
import { SubpageShell } from '../../../shared/ui/SubpageShell';
import { tapTick } from '../../../shared/utils/haptics';
import { bootLxSandbox, disposeLxSandbox } from './lxSandboxRunner';
import {
  cacheTrackOffline,
  clearAllOfflineMusicCache,
  playTrack,
  prewarmActiveSource,
  refreshOfflineCacheIndex,
  removeTrackOfflineCache,
} from './musicController';
import {
  addOrUpdateSource,
  removeSource,
  setActiveSource,
  setPlayerSheetOpen,
  toggleFavoriteTrack,
  useMusicStore,
} from './musicStore';
import { musicHttpRequest, normalizeMusicHttpsUrl } from './nativeMusicBridge';
import { searchTracks } from './sourceAdapters';
import type { LxPlatformCode, MusicSourceConfig, MusicSourceKind, MusicTrack } from './types';

type MusicTabKey = 'search' | 'favorites' | 'sources';

const PLATFORM_LABELS: Record<string, string> = {
  wy: '网易云',
  kw: '酷我',
  tx: 'QQ',
  kg: '酷狗',
  mg: '咪咕',
  custom: '自定义',
};

const SOURCE_KIND_LABELS: Record<MusicSourceKind, string> = {
  lx_script: '洛雪脚本',
  subsonic: 'Subsonic',
  custom_http: 'HTTP 接口',
};

function formatDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function makeSourceId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * 自由音乐扩展子页：
 * - 零内置版权流媒体，100% 由用户导入自定义音源（洛雪 .js 隔离沙箱 / Subsonic / 通用 HTTP）；
 * - 极简三栏结构：搜索 / 收藏 / 音源管理，支持离线缓存与助眠伴听。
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

  const [tab, setTab] = useState<MusicTabKey>(() => (sources.length > 0 ? 'search' : 'sources'));

  // 搜索态
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [results, setResults] = useState<MusicTrack[]>([]);
  const [selectedPlatform, setSelectedPlatform] = useState<LxPlatformCode | undefined>(undefined);

  // 添加音源表单态
  const [addKind, setAddKind] = useState<MusicSourceKind>('lx_script');
  const [lxCode, setLxCode] = useState('');
  const [lxRemoteUrl, setLxRemoteUrl] = useState('');
  const [lxCustomSearchUrl, setLxCustomSearchUrl] = useState('');
  const [lxImporting, setLxImporting] = useState(false);
  const [lxFetchingUrl, setLxFetchingUrl] = useState(false);

  const [subName, setSubName] = useState('我的 Navidrome 曲库');
  const [subServerUrl, setSubServerUrl] = useState('');
  const [subUsername, setSubUsername] = useState('');
  const [subPassword, setSubPassword] = useState('');

  const [httpName, setHttpName] = useState('');
  const [httpSearchTpl, setHttpSearchTpl] = useState('');
  const [httpPlayTpl, setHttpPlayTpl] = useState('');
  const [httpLyricTpl, setHttpLyricTpl] = useState('');
  const [httpAuth, setHttpAuth] = useState('');

  const [formMsg, setFormMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void refreshOfflineCacheIndex();
  }, []);

  // 打开自由音乐页或切换音源时静默预热洛雪沙箱，消除首次播放收藏曲目的冷启动延迟
  useEffect(() => {
    void prewarmActiveSource();
  }, [activeSourceId]);

  const activeSource = useMemo(
    () => sources.find((s) => s.id === activeSourceId) ?? sources[0],
    [sources, activeSourceId],
  );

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

  const favIdSet = useMemo(() => new Set(favorites.map((f) => f.id)), [favorites]);

  const totalCacheInfo = useMemo(() => {
    const entries = Object.values(cachedMap);
    return {
      count: entries.length,
      bytes: entries.reduce((sum, n) => sum + n, 0),
    };
  }, [cachedMap]);

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = query.trim();
    if (!q) return;
    if (!activeSource) {
      setSearchError('请先添加一个自定义音源');
      return;
    }
    tapTick();
    setSearching(true);
    setSearchError(null);
    try {
      const list = await searchTracks(activeSource, q, selectedPlatform);
      setResults(list);
      if (list.length === 0) {
        setSearchError('未找到匹配的曲目，可尝试更换关键词或切换音源平台');
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : '搜索失败，请检查音源网络配置');
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const handlePickLxFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setLxCode(reader.result);
        setFormMsg(`已读取本地文件「${file.name}」，点击下方验证导入即可`);
      }
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleFetchRemoteLx = async () => {
    const safeUrl = normalizeMusicHttpsUrl(lxRemoteUrl);
    if (!safeUrl) {
      setFormMsg('请输入合法的 HTTPS 脚本链接');
      return;
    }
    tapTick();
    setLxFetchingUrl(true);
    setFormMsg(null);
    try {
      const res = await musicHttpRequest({ url: safeUrl });
      if (res.statusCode < 200 || res.statusCode >= 300 || !res.body.trim()) {
        throw new Error(`拉取失败（HTTP ${res.statusCode}）`);
      }
      setLxCode(res.body);
      setFormMsg('已从远程拉取脚本源码，点击下方验证并导入');
    } catch (err) {
      setFormMsg(err instanceof Error ? err.message : '拉取远程脚本失败');
    } finally {
      setLxFetchingUrl(false);
    }
  };

  const handleImportLx = async () => {
    const trimmed = lxCode.trim();
    if (!trimmed) {
      setFormMsg('请先导入本地 .js 文件、拉取链接或粘贴洛雪音源脚本');
      return;
    }
    if (lxCustomSearchUrl.trim() && !normalizeMusicHttpsUrl(lxCustomSearchUrl.trim().replace(/\{[^}]+\}/g, 'test'))) {
      setFormMsg('自定义搜索接口模板必须是合法 HTTPS 地址');
      return;
    }
    tapTick();
    setLxImporting(true);
    setFormMsg(null);
    try {
      const sandbox = await bootLxSandbox(trimmed);
      const id = makeSourceId('lx');
      const cfg: MusicSourceConfig = {
        id,
        kind: 'lx_script',
        name: sandbox.meta.name,
        description: sandbox.meta.description || undefined,
        version: sandbox.meta.version || undefined,
        author: sandbox.meta.author || undefined,
        enabled: true,
        addedAt: Date.now(),
        scriptCode: trimmed,
        scriptUrl: normalizeMusicHttpsUrl(lxRemoteUrl) ?? undefined,
        lxSources: sandbox.sources,
        customSearchUrl: lxCustomSearchUrl.trim() || undefined,
      };
      sandbox.dispose();
      addOrUpdateSource(cfg);
      setLxCode('');
      setLxRemoteUrl('');
      setLxCustomSearchUrl('');
      setFormMsg(null);
      showToast(`已导入音源「${cfg.name}」`);
      setTab('search');
    } catch (err) {
      setFormMsg(err instanceof Error ? err.message : '脚本验证失败：未遵循洛雪音源协议');
    } finally {
      setLxImporting(false);
    }
  };

  const handleSaveSubsonic = (e: React.FormEvent) => {
    e.preventDefault();
    const safeUrl = normalizeMusicHttpsUrl(subServerUrl);
    if (!safeUrl) {
      setFormMsg('请输入合法的 HTTPS 服务器地址（遵循应用离线加密通信规范）');
      return;
    }
    if (!subUsername.trim() || !subPassword.trim()) {
      setFormMsg('请填写用户名与密码');
      return;
    }
    tapTick();
    const cfg: MusicSourceConfig = {
      id: makeSourceId('sub'),
      kind: 'subsonic',
      name: subName.trim() || 'Subsonic 私有曲库',
      enabled: true,
      addedAt: Date.now(),
      serverUrl: safeUrl,
      username: subUsername.trim(),
      password: subPassword,
    };
    addOrUpdateSource(cfg);
    setSubServerUrl('');
    setSubUsername('');
    setSubPassword('');
    setFormMsg(null);
    showToast(`已添加私有曲库「${cfg.name}」`);
    setTab('search');
  };

  const handleSaveCustomHttp = (e: React.FormEvent) => {
    e.preventDefault();
    const tpl = httpSearchTpl.trim();
    if (!tpl || !normalizeMusicHttpsUrl(tpl.replace(/\{[^}]+\}/g, 'test'))) {
      setFormMsg('搜索接口 URL 模板必须是合法 HTTPS 地址（如 https://api.example.com/search?q={query}）');
      return;
    }
    if (httpPlayTpl.trim() && !normalizeMusicHttpsUrl(httpPlayTpl.trim().replace(/\{[^}]+\}/g, 'test'))) {
      setFormMsg('播放接口 URL 模板必须是合法 HTTPS 地址');
      return;
    }
    tapTick();
    const cfg: MusicSourceConfig = {
      id: makeSourceId('http'),
      kind: 'custom_http',
      name: httpName.trim() || '自定义 HTTP 音源',
      enabled: true,
      addedAt: Date.now(),
      searchUrlTemplate: tpl,
      playUrlTemplate: httpPlayTpl.trim() || undefined,
      lyricUrlTemplate: httpLyricTpl.trim() || undefined,
      authHeader: httpAuth.trim() || undefined,
    };
    addOrUpdateSource(cfg);
    setHttpName('');
    setHttpSearchTpl('');
    setHttpPlayTpl('');
    setHttpLyricTpl('');
    setHttpAuth('');
    setFormMsg(null);
    showToast(`已添加音源「${cfg.name}」`);
    setTab('search');
  };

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

  const renderTrackRow = (track: MusicTrack, list: MusicTrack[]) => {
    const isCurrent = currentTrack?.id === track.id;
    const isFav = favIdSet.has(track.id);
    const cachedBytes = cachedMap[track.id] ?? 0;
    const isCaching = Boolean(cachingIds[track.id]);

    return (
      <div
        key={track.id}
        className={`flex items-center gap-2 px-3 py-2.5 rounded-2xl border transition-colors ${
          isCurrent
            ? `${theme.accentBorder} bg-white/[0.06]`
            : `${theme.cardBorder} ${theme.cardBg}`
        }`}
      >
        <button
          type="button"
          onClick={() => {
            tapTick();
            void playTrack(track, list);
          }}
          className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer focus:outline-none"
        >
          <div
            className={`w-9 h-9 rounded-xl border ${theme.cardBorder} flex items-center justify-center shrink-0 overflow-hidden`}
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
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <p className={`text-[13.5px] font-medium truncate ${isCurrent ? theme.accentText : theme.textPrimary}`}>
                {track.title}
              </p>
              {isCurrent && status === 'playing' && (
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

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            aria-label={cachedBytes > 0 ? `移除「${track.title}」离线缓存` : `离线缓存「${track.title}」`}
            disabled={isCaching}
            onClick={() => {
              tapTick();
              if (cachedBytes > 0) void removeTrackOfflineCache(track.id);
              else void cacheTrackOffline(track);
            }}
            className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 ${
              cachedBytes > 0
                ? 'text-emerald-300 bg-emerald-500/10'
                : `${theme.textMuted} hover:text-white hover:bg-white/[0.06]`
            }`}
          >
            {isCaching ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : cachedBytes > 0 ? (
              <CheckCircle2 className="w-3.5 h-3.5" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            aria-label={isFav ? `取消收藏「${track.title}」` : `收藏「${track.title}」`}
            onClick={() => {
              tapTick();
              const added = toggleFavoriteTrack(track);
              showToast(added ? `已收藏「${track.title}」` : `已取消收藏「${track.title}」`);
            }}
            className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              isFav
                ? 'text-rose-400 bg-rose-500/10'
                : `${theme.textMuted} hover:text-rose-300 hover:bg-white/[0.06]`
            }`}
          >
            <Heart className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <SubpageShell
      title="自由音乐"
      subtitle="自定义音源 · 搜藏伴听 · 后台锁屏控播"
      theme={theme}
      rightSlot={
        currentTrack ? (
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
        ) : undefined
      }
    >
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

      {/* 1. 搜索页 */}
      {tab === 'search' && (
        <div className="space-y-3.5">
          {sources.length === 0 ? (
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
                  setTab('sources');
                }}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-[12.5px] font-semibold ${theme.accentBg} ${theme.accentFg} active:scale-95 transition-transform cursor-pointer`}
              >
                <Plus className="w-4 h-4" />
                <span>去添加音源</span>
              </button>
            </div>
          ) : (
            <>
              {/* 当前音源 & 平台筛选 */}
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
                          setActiveSource(s.id);
                          setResults([]);
                          setSearchError(null);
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
                          setSelectedPlatform(plat);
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

              {/* 搜索输入 */}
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
                <p className={`text-[12px] text-center py-6 ${theme.textMuted}`}>{searchError}</p>
              )}

              {results.length > 0 && (
                <div className="space-y-2">
                  {results.map((track) => renderTrackRow(track, results))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* 2. 我的收藏页 */}
      {tab === 'favorites' && (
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
            <div className="flex items-center gap-2">
              {totalCacheInfo.count > 0 && (
                <button
                  type="button"
                  onClick={() => void handleClearCache()}
                  className={`px-3 py-1.5 rounded-full text-[11px] font-medium border ${theme.cardBorder} bg-white/[0.04] ${theme.textSecondary} cursor-pointer`}
                >
                  清空缓存
                </button>
              )}
              {favorites.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    tapTick();
                    void playTrack(favorites[0], favorites);
                  }}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11.5px] font-semibold ${theme.accentBg} ${theme.accentFg} active:scale-95 transition-transform cursor-pointer`}
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>播放全部</span>
                </button>
              )}
            </div>
          </div>

          {favorites.length === 0 ? (
            <div className={`rounded-[20px] border ${theme.cardBorder} ${theme.cardInnerBg} py-12 px-4 text-center space-y-1.5`}>
              <Heart className={`w-6 h-6 mx-auto ${theme.textMuted} opacity-60`} />
              <p className={`text-[13px] ${theme.textSecondary}`}>还没有收藏的歌曲</p>
              <p className={`text-[11px] ${theme.textMuted}`}>在搜索结果或播放页点击红心即可加入收藏</p>
            </div>
          ) : (
            <div className="space-y-2">
              {favorites.map((track) => renderTrackRow(track, favorites))}
            </div>
          )}
        </div>
      )}

      {/* 3. 自定义音源管理页 */}
      {tab === 'sources' && (
        <div className="space-y-4">
          {/* 安全提示 */}
          <div className={`rounded-2xl border ${theme.cardBorder} ${theme.cardInnerBg} px-3.5 py-2.5 flex items-start gap-2.5`}>
            <ShieldAlert className={`w-4 h-4 shrink-0 mt-0.5 ${theme.accentText}`} />
            <p className={`text-[11.5px] leading-relaxed ${theme.textMuted}`}>
              仅导入你信任的自定义音源脚本。洛雪 .js 脚本运行在独立隔离沙箱内（无法读取睡眠记录与敏感存储），且网络请求强制 HTTPS。
            </p>
          </div>

          {/* 已导入音源列表 */}
          {sources.length > 0 && (
            <div className="space-y-2">
              <p className={`text-[11.5px] font-medium px-1 ${theme.textMuted}`}>已添加的音源</p>
              {sources.map((src) => {
                const isActive = src.id === activeSource?.id;
                const platforms = src.lxSources ? Object.keys(src.lxSources) : [];
                return (
                  <div
                    key={src.id}
                    className={`rounded-2xl border p-3 flex items-center justify-between gap-2 ${
                      isActive ? `${theme.accentBorder} bg-white/[0.06]` : `${theme.cardBorder} ${theme.cardBg}`
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        tapTick();
                        setActiveSource(src.id);
                      }}
                      className="min-w-0 flex-1 text-left space-y-1 cursor-pointer focus:outline-none"
                    >
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={`text-[13.5px] font-semibold truncate ${theme.textPrimary}`}>
                          {src.name}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/[0.06] ${theme.accentText}`}>
                          {SOURCE_KIND_LABELS[src.kind]}
                        </span>
                        {src.version && (
                          <span className={`text-[10px] ${theme.textMuted}`}>v{src.version}</span>
                        )}
                        {isActive && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] text-emerald-300 font-medium">
                            <Check className="w-3 h-3" />
                            当前
                          </span>
                        )}
                      </div>
                      <p className={`text-[11px] truncate ${theme.textMuted}`}>
                        {src.kind === 'lx_script'
                          ? `支持平台：${platforms.map((p) => PLATFORM_LABELS[p] ?? p).join(' / ') || '通用'}${src.author ? ` · ${src.author}` : ''}`
                          : src.kind === 'subsonic'
                            ? src.serverUrl
                            : src.searchUrlTemplate}
                      </p>
                    </button>

                    <button
                      type="button"
                      aria-label={`删除音源「${src.name}」`}
                      onClick={() => {
                        tapTick();
                        disposeLxSandbox(src.id);
                        removeSource(src.id);
                        showToast(`已移除音源「${src.name}」`);
                      }}
                      className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${theme.textMuted} hover:text-rose-300 hover:bg-white/[0.06] cursor-pointer`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* 新增音源卡片 */}
          <div className={`rounded-[22px] border ${theme.cardBorder} ${theme.cardBg} p-4 space-y-3.5`}>
            <div className="flex items-center justify-between gap-2">
              <h3 className={`text-[14px] font-semibold ${theme.textPrimary}`}>添加自定义音源</h3>
            </div>

            {/* 三种模式切换 */}
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { kind: 'lx_script', label: '洛雪 .js', icon: Code2 },
                  { kind: 'subsonic', label: 'Subsonic', icon: Server },
                  { kind: 'custom_http', label: 'HTTP 接口', icon: Globe },
                ] as { kind: MusicSourceKind; label: string; icon: React.ElementType }[]
              ).map((m) => {
                const Icon = m.icon;
                const selected = addKind === m.kind;
                return (
                  <button
                    key={m.kind}
                    type="button"
                    onClick={() => {
                      tapTick();
                      setAddKind(m.kind);
                      setFormMsg(null);
                    }}
                    className={`flex items-center justify-center gap-1 py-2 px-2 rounded-xl text-[11.5px] font-medium border transition-colors cursor-pointer ${
                      selected
                        ? `${theme.accentBg} ${theme.accentFg} border-transparent`
                        : `${theme.cardBorder} ${theme.cardInnerBg} ${theme.textSecondary}`
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{m.label}</span>
                  </button>
                );
              })}
            </div>

            {formMsg && (
              <div className="rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-[11.5px] text-amber-200 leading-relaxed">
                {formMsg}
              </div>
            )}

            {/* 模式 A：洛雪 .js 脚本 */}
            {addKind === 'lx_script' && (
              <div className="space-y-3">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".js,text/javascript,application/javascript"
                  aria-label="选择本地洛雪音源脚本文件"
                  onChange={handlePickLxFile}
                  className="hidden"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-[12px] font-medium border ${theme.cardBorder} ${theme.cardInnerBg} ${theme.textSecondary} hover:text-white cursor-pointer shrink-0`}
                  >
                    <FileUp className="w-3.5 h-3.5" />
                    <span>导入 .js 文件</span>
                  </button>
                  <div className={`flex-1 flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border ${theme.cardBorder} ${theme.cardInnerBg}`}>
                    <Link2 className={`w-3.5 h-3.5 shrink-0 ${theme.textMuted}`} />
                    <input
                      type="url"
                      aria-label="远程洛雪脚本 HTTPS 链接"
                      value={lxRemoteUrl}
                      onChange={(e) => setLxRemoteUrl(e.target.value)}
                      placeholder="https://...source.js"
                      className={`w-full bg-transparent text-[12px] ${theme.textPrimary} placeholder:text-slate-500 focus:outline-none`}
                    />
                    <button
                      type="button"
                      disabled={lxFetchingUrl || !lxRemoteUrl.trim()}
                      onClick={() => void handleFetchRemoteLx()}
                      className={`px-2 py-0.5 rounded-lg text-[11px] font-medium bg-white/[0.08] ${theme.textPrimary} disabled:opacity-40 cursor-pointer shrink-0`}
                    >
                      {lxFetchingUrl ? '拉取中' : '拉取'}
                    </button>
                  </div>
                </div>

                <textarea
                  aria-label="洛雪音源脚本源码"
                  rows={5}
                  value={lxCode}
                  onChange={(e) => setLxCode(e.target.value)}
                  placeholder={'粘贴洛雪自定义源 .js 脚本代码（包含 @name / lx.on / lx.send(EVENT_NAMES.inited, ...)）'}
                  className={`w-full rounded-2xl border ${theme.cardBorder} ${theme.cardInnerBg} p-3 text-[12px] font-mono leading-relaxed ${theme.textPrimary} placeholder:text-slate-500 focus:outline-none`}
                />

                <input
                  type="url"
                  aria-label="可选自定义搜索接口模板"
                  value={lxCustomSearchUrl}
                  onChange={(e) => setLxCustomSearchUrl(e.target.value)}
                  placeholder="可选：自定义搜索接口模板（含 {query}，留空自动适配）"
                  className={`w-full rounded-xl border ${theme.cardBorder} ${theme.cardInnerBg} px-3 py-2 text-[12px] ${theme.textPrimary} placeholder:text-slate-500 focus:outline-none`}
                />

                <button
                  type="button"
                  disabled={lxImporting}
                  onClick={() => void handleImportLx()}
                  className={`w-full py-2.5 rounded-2xl text-[13px] font-semibold ${theme.accentBg} ${theme.accentFg} disabled:opacity-50 active:scale-[0.98] transition-transform cursor-pointer flex items-center justify-center gap-2`}
                >
                  {lxImporting && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{lxImporting ? '沙箱验证中…' : '验证并导入洛雪音源'}</span>
                </button>
              </div>
            )}

            {/* 模式 B：Subsonic / Navidrome */}
            {addKind === 'subsonic' && (
              <form onSubmit={handleSaveSubsonic} className="space-y-2.5">
                <input
                  type="text"
                  aria-label="Subsonic 音源名称"
                  value={subName}
                  onChange={(e) => setSubName(e.target.value)}
                  placeholder="名称（如：家里 Navidrome）"
                  className={`w-full rounded-xl border ${theme.cardBorder} ${theme.cardInnerBg} px-3 py-2.5 text-[12.5px] ${theme.textPrimary} placeholder:text-slate-500 focus:outline-none`}
                />
                <input
                  type="url"
                  aria-label="Subsonic HTTPS 服务器地址"
                  value={subServerUrl}
                  onChange={(e) => setSubServerUrl(e.target.value)}
                  placeholder="HTTPS 地址（如 https://music.example.com）"
                  className={`w-full rounded-xl border ${theme.cardBorder} ${theme.cardInnerBg} px-3 py-2.5 text-[12.5px] ${theme.textPrimary} placeholder:text-slate-500 focus:outline-none`}
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    aria-label="Subsonic 用户名"
                    value={subUsername}
                    onChange={(e) => setSubUsername(e.target.value)}
                    placeholder="用户名"
                    className={`w-full rounded-xl border ${theme.cardBorder} ${theme.cardInnerBg} px-3 py-2.5 text-[12.5px] ${theme.textPrimary} placeholder:text-slate-500 focus:outline-none`}
                  />
                  <input
                    type="password"
                    aria-label="Subsonic 密码"
                    value={subPassword}
                    onChange={(e) => setSubPassword(e.target.value)}
                    placeholder="密码"
                    className={`w-full rounded-xl border ${theme.cardBorder} ${theme.cardInnerBg} px-3 py-2.5 text-[12.5px] ${theme.textPrimary} placeholder:text-slate-500 focus:outline-none`}
                  />
                </div>
                <button
                  type="submit"
                  className={`w-full py-2.5 rounded-2xl text-[13px] font-semibold ${theme.accentBg} ${theme.accentFg} active:scale-[0.98] transition-transform cursor-pointer`}
                >
                  保存 Subsonic 曲库
                </button>
              </form>
            )}

            {/* 模式 C：通用 HTTP REST 接口 */}
            {addKind === 'custom_http' && (
              <form onSubmit={handleSaveCustomHttp} className="space-y-2.5">
                <input
                  type="text"
                  aria-label="HTTP 音源名称"
                  value={httpName}
                  onChange={(e) => setHttpName(e.target.value)}
                  placeholder="名称（如：自建音乐 API）"
                  className={`w-full rounded-xl border ${theme.cardBorder} ${theme.cardInnerBg} px-3 py-2.5 text-[12.5px] ${theme.textPrimary} placeholder:text-slate-500 focus:outline-none`}
                />
                <input
                  type="url"
                  aria-label="搜索接口 URL 模板"
                  value={httpSearchTpl}
                  onChange={(e) => setHttpSearchTpl(e.target.value)}
                  placeholder="搜索接口（必填，如 https://api.example.com/search?q={query}）"
                  className={`w-full rounded-xl border ${theme.cardBorder} ${theme.cardInnerBg} px-3 py-2.5 text-[12.5px] ${theme.textPrimary} placeholder:text-slate-500 focus:outline-none`}
                />
                <input
                  type="url"
                  aria-label="播放接口 URL 模板"
                  value={httpPlayTpl}
                  onChange={(e) => setHttpPlayTpl(e.target.value)}
                  placeholder="播放接口（可选，如 https://api.example.com/url?id={id}&q={quality}）"
                  className={`w-full rounded-xl border ${theme.cardBorder} ${theme.cardInnerBg} px-3 py-2.5 text-[12.5px] ${theme.textPrimary} placeholder:text-slate-500 focus:outline-none`}
                />
                <input
                  type="url"
                  aria-label="歌词接口 URL 模板"
                  value={httpLyricTpl}
                  onChange={(e) => setHttpLyricTpl(e.target.value)}
                  placeholder="歌词接口（可选，含 {id}）"
                  className={`w-full rounded-xl border ${theme.cardBorder} ${theme.cardInnerBg} px-3 py-2.5 text-[12.5px] ${theme.textPrimary} placeholder:text-slate-500 focus:outline-none`}
                />
                <input
                  type="text"
                  aria-label="可选 Authorization 请求头"
                  value={httpAuth}
                  onChange={(e) => setHttpAuth(e.target.value)}
                  placeholder="可选：Authorization 头（如 Bearer xxx，备份时自动脱敏）"
                  className={`w-full rounded-xl border ${theme.cardBorder} ${theme.cardInnerBg} px-3 py-2.5 text-[12.5px] ${theme.textPrimary} placeholder:text-slate-500 focus:outline-none`}
                />
                <button
                  type="submit"
                  className={`w-full py-2.5 rounded-2xl text-[13px] font-semibold ${theme.accentBg} ${theme.accentFg} active:scale-[0.98] transition-transform cursor-pointer`}
                >
                  保存 HTTP 音源
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </SubpageShell>
  );
};
