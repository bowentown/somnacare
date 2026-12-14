export type MusicQuality = '128k' | '320k' | 'flac';

export type LxPlatformCode = 'kw' | 'wy' | 'tx' | 'kg' | 'mg' | 'custom';

export type MusicSourceKind = 'lx_script' | 'subsonic' | 'custom_http';

export type LoopMode = 'list' | 'single' | 'shuffle';

export type MusicSleepTimerTarget = number | 'after_track' | null;

export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

export type DesktopLyricStyle = 'stroke' | 'capsule';

export interface DesktopLyricConfig {
  enabled: boolean;
  locked: boolean;
  twoLines: boolean;
  style: DesktopLyricStyle;
  fontSp: number;
}

export interface LxDeclaredSource {
  name: string;
  qualitys: MusicQuality[];
  actions?: string[];
}

export interface MusicSourceConfig {
  id: string;
  kind: MusicSourceKind;
  name: string;
  description?: string;
  version?: string;
  author?: string;
  enabled: boolean;
  addedAt: number;
  /** LX 自定义源：完整 .js 脚本源码 */
  scriptCode?: string;
  /** LX 自定义源：远程脚本 HTTPS 地址（可选，便于刷新） */
  scriptUrl?: string;
  /** LX 自定义源：初始化握手后声明的平台与支持音质 */
  lxSources?: Record<string, LxDeclaredSource>;
  /** 可选自定义搜索接口 URL 模板（支持 {query} 与 {platform} 占位） */
  customSearchUrl?: string;
  /** Subsonic / Navidrome 私有曲库配置 */
  serverUrl?: string;
  username?: string;
  password?: string;
  /** 通用 HTTP REST 自定义源模板（{query} / {id} / {quality}） */
  searchUrlTemplate?: string;
  playUrlTemplate?: string;
  lyricUrlTemplate?: string;
  authHeader?: string;
}

export interface MusicTrack {
  /** 全局稳定主键：`<sourceId>:<platform>:<rawId>` */
  id: string;
  rawId: string;
  sourceId: string;
  /** 曲目原始音源类型（删源后仍保留，确保私有曲库绝不回退到公开源或第三方词库） */
  sourceKind?: MusicSourceKind;
  platform: LxPlatformCode;
  title: string;
  artist: string;
  album?: string;
  durationSec?: number;
  coverUrl?: string;
  /** 直链播放地址（custom_http/subsonic 可直接携带，lx_script 播放时动态解析） */
  directUrl?: string;
  /** 透传给洛雪脚本 musicInfo 的原始字段（songmid / hash / copyrightId 等） */
  extra?: Record<string, unknown>;
  addedAt?: number;
}

export interface LyricLine {
  timeSec: number;
  text: string;
  /** 可选双语译文行（网易云 tlyric / QQ trans 对齐） */
  translation?: string;
}

export interface FetchedLyricBundle {
  main: string;
  translation?: string;
}

export interface CachedTrackInfo {
  trackId: string;
  sizeBytes: number;
}

export interface BatchCacheProgress {
  total: number;
  done: number;
  failed: number;
  currentTitle: string;
}

export interface MusicLoadFault {
  kind: 'corrupted' | 'read-error';
  message: string;
  /** 受故障影响的具体域（缺省视同整库 'all'，决定备份导入时哪些字段必须显式提供有效替代） */
  faultedFields?: Array<'favorites' | 'sources' | 'all'>;
}

export interface MusicStoreState {
  sources: MusicSourceConfig[];
  activeSourceId: string | null;
  favorites: MusicTrack[];
  recentTracks: MusicTrack[];
  queue: MusicTrack[];
  currentTrack: MusicTrack | null;
  status: PlaybackStatus;
  positionMs: number;
  durationMs: number;
  quality: MusicQuality;
  loopMode: LoopMode;
  autoCacheEnabled: boolean;
  sleepTimerEndAt: number | null;
  sleepTimerMinutes: number | null;
  /** 播完当前歌曲后自动停止（与固定分钟倒计时互斥） */
  sleepTimerStopAfterTrack?: boolean;
  lyrics: LyricLine[];
  lyricsLoading: boolean;
  lyricOffsetMs: number;
  showTranslation: boolean;
  desktopLyric: DesktopLyricConfig;
  errorMessage: string | null;
  engineDiagnostic: string | null;
  cachedMap: Record<string, number>;
  cachingIds: Record<string, boolean>;
  batchCacheProgress: BatchCacheProgress | null;
  playerSheetOpen: boolean;
  queueSheetOpen: boolean;
  desktopLyricSheetOpen: boolean;
  miniDismissed: boolean;
  /** 本地音乐存储读取失败或损坏时的独立只读保护态：非空时禁止覆写磁盘与原生偏好，保住原歌单与音源 */
  loadFault?: MusicLoadFault | null;
  /** 混合数据加载时被跳过但仍在磁盘中原文保留的异常收藏与音源条目数（修改偏好时不会丢弃这些原文） */
  skippedInvalidFavoritesCount?: number;
  skippedInvalidSourcesCount?: number;
  /** 写盘保护提示（如跨版本副本留底失败或检测到外部变更已自动重载最新歌单） */
  persistWarning?: string | null;
}
