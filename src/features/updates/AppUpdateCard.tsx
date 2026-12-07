import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  DownloadCloud,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { ThemeConfig } from '../../shared/theme/themeStyles';
import { isNativePlatform } from '../sleep/utils/nativeAlarmScheduler';
import { tapTick } from '../../shared/utils/haptics';
import {
  canInstallPackages,
  cancelUpdateDownload,
  compareVersions,
  fetchLatestRelease,
  formatBytes,
  getDownloadStatus,
  getInstalledVersion,
  getPendingUpdate,
  installUpdate,
  openReleasePage,
  openUnknownSourcesSettings,
  startUpdateDownload,
  type DownloadStatus,
  type InstalledVersion,
  type LatestRelease,
} from './utils/appUpdate';

interface Props {
  theme: ThemeConfig;
}

type Phase = 'idle' | 'checking' | 'latest' | 'available' | 'error';

const ACTIVE_DOWNLOAD: DownloadStatus['status'][] = ['pending', 'running', 'paused', 'successful'];

/**
 * 应用更新卡（第 61 轮，第 63 轮折叠化）。
 *
 * 默认收起，只占一行；点开时才请求 GitHub（用户显式动作）。
 * 安装链路的安全边界在原生侧：包名、versionCode、签名证书、SHA-256
 * 全部通过后才调起系统安装器。
 */
export const AppUpdateCard: React.FC<Props> = ({ theme }) => {
  const native = isNativePlatform();
  const [open, setOpen] = useState(false);
  const [installed, setInstalled] = useState<InstalledVersion | null>(null);
  const installedRef = useRef<InstalledVersion | null>(null);
  installedRef.current = installed;
  const [phase, setPhase] = useState<Phase>('idle');
  const [release, setRelease] = useState<LatestRelease | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const [download, setDownload] = useState<DownloadStatus | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [comparable, setComparable] = useState(true);
  const installBusy = useRef(false);
  const aliveRef = useRef(true);
  const checkAbortRef = useRef<AbortController | null>(null);
  // 仅当本次会话用户主动点了「下载并安装」时，校验就绪才自动调起系统安装器；
  // 后台恢复的 pending 项完成异步校验后只进入「待安装」态，不在用户刚进偏好页时突兀弹窗
  const autoInstallOnReadyRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      checkAbortRef.current?.abort();
      checkAbortRef.current = null;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const v = await getInstalledVersion();
      if (!alive) return;
      setInstalled(v);
      if (!native) return;
      const pending = await getPendingUpdate();
      if (!alive || !pending) return;
      // stale = 原生侧判定“这个包已经装过”并清理了文件与记录——绝不能再当
      // 待安装展示（第 72 轮实锤：装完 v(n) 后 pending 残留，UI 永远显示
      // “继续安装”指向旧包，install 又被构建号检查拒绝，卡死循环）
      if (pending.status === 'stale') {
        setMessage('之前下载的安装包已经装过，已清理；重新检查后可下载新版');
        return;
      }
      if (pending.status === 'ready') {
        if (v.native && pending.versionCode && pending.versionCode <= v.versionCode) {
          setMessage('之前下载的安装包已经装过，请重新检查下载新版');
          return;
        }
        setDownload(pending);
        setMessage(`已下载${pending.versionName ? ` v${pending.versionName}` : '更新包'}，等待安装`);
      } else if (ACTIVE_DOWNLOAD.includes(pending.status)) {
        autoInstallOnReadyRef.current = false;
        setDownload(pending);
      }
    })();
    return () => { alive = false; };
  }, [native]);

  const handleInstall = useCallback(async (downloadId: number) => {
    if (installBusy.current) return;
    installBusy.current = true;
    try {
      const allowed = await canInstallPackages();
      if (!allowed) {
        await openUnknownSourcesSettings();
        setMessage('请先允许「安装未知应用」，返回后点「继续安装」');
        return;
      }
      const res = await installUpdate(downloadId);
      if (res.installing) {
        if (!aliveRef.current) return;
        setDownload((prev) => (prev ? { ...prev, status: 'installing' } : prev));
        setMessage('安装包校验通过，已打开系统安装器');
      } else if (res.needPermission) {
        await openUnknownSourcesSettings();
        if (!aliveRef.current) return;
        setMessage('请先允许「安装未知应用」，返回后点「继续安装」');
      } else {
        // 原生安装前二次校验若判定包已缺失/损坏/过旧，会当场删包并重置状态；
        // 回读最新原生状态并清掉陈旧 ready，避免按钮永久卡死在「继续安装」
        const latest = await getDownloadStatus(downloadId);
        if (!aliveRef.current) return;
        if (latest.status === 'missing' || latest.status === 'stale' || latest.status === 'failed') {
          setDownload(null);
        }
        setMessage(res.reason ?? '安装没有启动，请重试');
      }
    } finally {
      installBusy.current = false;
    }
  }, []);

  const activeDownload = !!download && ACTIVE_DOWNLOAD.includes(download.status);

  useEffect(() => {
    if (!download || !activeDownload) return;
    let cancelled = false;
    const tick = async () => {
      const st = await getDownloadStatus(download.downloadId);
      if (cancelled) return;
      if (st.status === 'stale') {
        // 原生侧判定包已装过并清理——清空本地状态，别再显示“继续安装”
        setDownload(null);
        setMessage('之前下载的安装包已经装过，已清理；点「重新检查」下载新版');
        return;
      }
      if (st.status === 'missing') {
        setDownload(null);
        setMessage('下载任务已中断或取消，请重新点击下载');
        return;
      }
      setDownload(st);
      if (st.status === 'ready') {
        const cur = installedRef.current;
        if (cur && cur.native && st.versionCode && st.versionCode <= cur.versionCode) {
          setDownload(null);
          setMessage('之前下载的安装包已经装过，已清理；点「重新检查」下载新版');
          return;
        }
        if (autoInstallOnReadyRef.current) {
          autoInstallOnReadyRef.current = false;
          void handleInstall(st.downloadId);
        } else {
          setMessage(`已下载${st.versionName ? ` v${st.versionName}` : '更新包'}，等待安装`);
        }
      } else if (st.status === 'failed') {
        setMessage(st.reason ?? '下载失败，请重试');
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 400);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // download.downloadId 决定轮询对象；status 变化不需要重建定时器
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [download?.downloadId, activeDownload, handleInstall]);

  const handleCheck = async () => {
    if (busy) return;
    tapTick();
    setOpen(true);
    setBusy(true);
    setPhase('checking');
    setError(null);
    setMessage(null);
    // 网络停滞时 fetch 可能挂到系统级 TCP 超时（几十秒到几分钟）——
    // 15s 自行了断，给用户一个能读的错误而不是无限转圈（第 81 轮审计）
    const controller = new AbortController();
    checkAbortRef.current?.abort();
    checkAbortRef.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const [version, latest] = await Promise.all([
        getInstalledVersion(),
        fetchLatestRelease(controller.signal),
      ]);
      if (!aliveRef.current) return;
      setInstalled(version);
      setRelease(latest);
      if (latest.asset === null) {
        setComparable(true);
        setPhase('available');
        return;
      }
      const cmp = compareVersions(latest.version, version.versionName);
      setComparable(cmp !== null);
      setPhase(cmp !== null && cmp <= 0 ? 'latest' : 'available');
    } catch (e) {
      if (!aliveRef.current) return;
      setPhase('error');
      setError(e instanceof DOMException && e.name === 'AbortError'
        ? '网络超时（15 秒无响应），请稍后重试'
        : e instanceof Error ? e.message : '检查更新失败');
    } finally {
      window.clearTimeout(timeout);
      if (checkAbortRef.current === controller) {
        checkAbortRef.current = null;
      }
      if (aliveRef.current) {
        setBusy(false);
      }
    }
  };

  const handleToggle = () => {
    const next = !open;
    setOpen(next);
    if (next && phase === 'idle') void handleCheck();
  };

  const handleDownload = async (allowMetered = true) => {
    if (!release?.asset || busy) return;
    tapTick();
    setBusy(true);
    setMessage(null);
    try {
      if (native && !(await canInstallPackages())) {
        await openUnknownSourcesSettings();
        setMessage('请先允许「安装未知应用」，返回后再点下载');
        return;
      }
      const started = await startUpdateDownload(release.asset, { allowMetered });
      if (!started.ok || !started.downloadId) {
        setMessage(started.reason ?? '无法开始下载');
        return;
      }
      autoInstallOnReadyRef.current = true;
      setDownload({
        downloadId: started.downloadId,
        status: 'running',
        bytesDownloaded: 0,
        totalBytes: release.asset.size,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCancelDownload = async () => {
    tapTick();
    autoInstallOnReadyRef.current = false;
    await cancelUpdateDownload();
    setDownload(null);
    setMessage('已取消下载');
  };

  const versionLabel = installed
    ? (installed.native ? `v${installed.versionName}` : '网页版')
    : '读取中…';
  const pct = download && download.totalBytes > 0
    ? Math.min(100, Math.round((download.bytesDownloaded / download.totalBytes) * 100))
    : null;
  const downloadBusy = !!download && ['pending', 'running', 'paused'].includes(download.status);
  // “继续安装”只对真正比当前新的包出现——旧包（已装过）一律走重新下载
  const readyInstallable = !!download && download.status === 'ready'
    && (!download.versionCode || !installed || download.versionCode > installed.versionCode);
  const readyToInstall = !!download
    && (download.status === 'installing' || (download.status === 'ready' && readyInstallable));
  const summary = downloadBusy
    ? (download?.verifying ? '正在校验安装包…' : `下载中 ${pct ?? 0}%`)
    : readyToInstall
      ? '待安装'
      : phase === 'latest'
        ? `已是最新 ${release?.tag ?? ''}`
        : phase === 'available' && release
          ? `新版本 ${release.tag}`
          : `当前 ${versionLabel}`;

  return (
    <div className={`${theme.cardBg} rounded-[24px] border ${theme.cardBorder} surface-specular overflow-hidden`}>
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={open}
        className={`w-full flex items-center gap-3 px-5 text-left cursor-pointer ${open ? 'py-4' : 'py-4'}`}
      >
        <div className={`w-9 h-9 rounded-2xl bg-white/[0.04] ${theme.accentText} flex items-center justify-center shrink-0`}>
          <RefreshCw className={`w-4 h-4 ${phase === 'checking' ? 'animate-spin' : ''}`} />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-white">应用更新</h3>
          <p className={`text-[10px] truncate ${phase === 'available' ? theme.accentText : 'text-slate-400'}`}>
            {summary}
          </p>
        </div>
        <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform shrink-0 ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="px-5 pb-5 pt-3 border-t border-white/[0.06] space-y-3">
          {phase === 'checking' && (
            <div className="flex items-center gap-2 text-[11px] text-slate-300">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              正在读取 GitHub Release…
            </div>
          )}

          {phase === 'idle' && (
            <button
              type="button"
              onClick={() => void handleCheck()}
              className={`w-full py-2.5 rounded-xl ${theme.accentBg} ${theme.accentFg} text-[11px] font-black shadow-md active:scale-[0.98] transition-transform cursor-pointer`}
            >
              检查更新
            </button>
          )}

          {phase === 'latest' && (
            <div className="flex items-center gap-2 rounded-xl bg-emerald-500/10 border border-emerald-400/30 px-3 py-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <p className="text-[11px] font-bold text-emerald-200">
                已是最新版本{release ? `（${release.tag}）` : ''}
              </p>
            </div>
          )}

          {phase === 'error' && (
            <div className="flex items-start gap-2 rounded-xl bg-rose-500/10 border border-rose-400/30 px-3 py-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
              <p className="text-[11px] text-rose-200 leading-relaxed">
                {error ?? '检查失败'}。稍后再试，或直接前往 Release 页面。
              </p>
            </div>
          )}

          {phase === 'available' && release && (
            <div className="space-y-2.5">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-sm font-black text-white">发现新版本 {release.tag}</p>
                <p className="text-[9px] font-mono text-slate-400 shrink-0">
                  {release.publishedAt ? release.publishedAt.slice(0, 10) : '未标注日期'}
                </p>
              </div>
              <p className="text-[10px] text-slate-400">
                {release.asset
                  ? `${formatBytes(release.asset.size)}${release.asset.sha256 ? ' · 已提供 SHA-256' : ''}`
                  : '这个 Release 还没有上传 APK'}
              </p>

              {release.notes && (
                <div>
                  <button
                    type="button"
                    onClick={() => setNotesOpen((v) => !v)}
                    aria-expanded={notesOpen}
                    className="text-[10px] font-bold text-slate-300 underline decoration-slate-600 underline-offset-2 cursor-pointer"
                  >
                    {notesOpen ? '收起更新说明' : '查看更新说明'}
                  </button>
                  {notesOpen && (
                    <pre className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-black/20 border border-white/[0.06] p-3 text-[10px] leading-relaxed text-slate-300 font-sans">
                      {release.notes.slice(0, 4000)}
                    </pre>
                  )}
                </div>
              )}

              {native && release.asset && !comparable && (
                <p className="rounded-xl bg-amber-500/10 border border-amber-400/30 px-3 py-2 text-[10px] text-amber-200 leading-relaxed">
                  测试构建版本号无法比较，请从 Release 页面手动确认。
                </p>
              )}

              {download && (downloadBusy || download.status === 'ready' || download.status === 'installing' || download.status === 'failed') && (
                <div className="rounded-xl bg-black/20 border border-white/[0.06] p-3 space-y-2">
                  {(downloadBusy || download.status === 'failed') && (
                    <>
                      <div className="flex items-center justify-between gap-2 text-[10px] text-slate-300">
                        <span className="truncate">
                          {download.status === 'paused'
                            ? download.pausedReason === 'wifi' ? '等待 Wi-Fi（可改用移动流量）' : '下载已暂停'
                            : download.verifying
                              ? '正在后台校验 SHA-256 与签名…'
                              : '正在直连下载安装包'}
                        </span>
                        <span className="font-mono text-slate-400 shrink-0 tabular-nums">
                          {download.totalBytes > 0
                            ? `${formatBytes(download.bytesDownloaded)} / ${formatBytes(download.totalBytes)}${pct !== null ? ` · ${pct}%` : ''}`
                            : formatBytes(download.bytesDownloaded)}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                        <div
                          className="h-full rounded-full transition-[width] duration-300"
                          style={{ width: `${Math.max(4, pct ?? 6)}%`, background: theme.accentHex }}
                        />
                      </div>
                      {downloadBusy && !download.verifying && (
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => void handleCancelDownload()}
                            className="text-[10px] font-medium text-slate-400 hover:text-slate-200 cursor-pointer"
                          >
                            取消下载
                          </button>
                        </div>
                      )}
                      {download.status === 'paused' && download.pausedReason === 'wifi' && release.asset && (
                        <button
                          type="button"
                          onClick={() => void handleDownload(true)}
                          className="w-full py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 text-[10px] font-semibold cursor-pointer active:scale-[0.98] transition-transform"
                        >
                          改用移动数据下载（{formatBytes(release.asset.size)}）
                        </button>
                      )}
                    </>
                  )}
                  {download.status === 'ready' && (
                    <p className="text-[10px] font-bold text-emerald-300 flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      下载完成，签名与版本校验通过
                    </p>
                  )}
                  {download.status === 'installing' && (
                    <p className="text-[10px] font-bold text-emerald-300 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      已打开系统安装器
                    </p>
                  )}
                  {download.status === 'failed' && (
                    <p className="text-[10px] text-rose-300 leading-relaxed">{message ?? '下载失败，请重试'}</p>
                  )}
                </div>
              )}

              <div className="flex gap-2">
                {native && release.asset && comparable && (
                  <button
                    type="button"
                    aria-label={readyToInstall ? '继续安装已下载的更新包' : '下载并安装新版本'}
                    onClick={() => {
                      if (readyToInstall) {
                        void handleInstall(download!.downloadId);
                      } else {
                        void handleDownload();
                      }
                    }}
                    disabled={busy || downloadBusy}
                    className={`flex-1 py-2.5 rounded-xl ${theme.accentBg} ${theme.accentFg} text-[11px] font-black shadow-md active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5`}
                  >
                    {downloadBusy ? (
                      <><Loader2 className="w-3.5 h-3.5 animate-spin" /> {download?.verifying ? '校验中…' : '下载中…'}</>
                    ) : readyToInstall ? (
                      <><DownloadCloud className="w-3.5 h-3.5" /> 继续安装</>
                    ) : (
                      <><DownloadCloud className="w-3.5 h-3.5" /> 下载并安装</>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void openReleasePage(release.htmlUrl)}
                  className={`${native && release.asset && comparable ? '' : 'flex-1'} px-3 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 text-[11px] font-semibold cursor-pointer active:scale-[0.98] transition-transform flex items-center justify-center gap-1.5`}
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Release 页面
                </button>
              </div>
            </div>
          )}

          {message && <p className="text-[10px] text-amber-300 leading-relaxed">{message}</p>}
          <div className="flex items-center justify-between gap-2">
            <p className="text-[9px] text-slate-400 leading-relaxed">
              只在打开此卡时访问 GitHub；安装前校验签名与版本。
            </p>
            {phase !== 'checking' && phase !== 'idle' && (
              <button
                type="button"
                onClick={() => void handleCheck()}
                disabled={busy}
                className="text-[10px] font-bold text-slate-300 shrink-0 cursor-pointer disabled:opacity-40"
              >
                重新检查
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
