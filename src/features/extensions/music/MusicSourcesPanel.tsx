import React, { useRef, useState } from 'react';
import {
  Check,
  Code2,
  FileUp,
  Globe,
  KeyRound,
  Link2,
  Loader2,
  Server,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import type { ThemeConfig } from '../../../shared/theme/themeStyles';
import { showToast } from '../../../shared/store/uiStore';
import { tapTick } from '../../../shared/utils/haptics';
import { bootLxSandbox, disposeLxSandbox } from './lxSandboxRunner';
import { makeSourceId, PLATFORM_LABELS, SOURCE_KIND_LABELS } from './musicFormatters';
import { addOrUpdateSource, removeSource, setActiveSource } from './musicStore';
import { musicHttpRequest, normalizeMusicHttpsUrl } from './nativeMusicBridge';
import type { MusicSourceConfig, MusicSourceKind } from './types';

export interface MusicSourcesPanelProps {
  theme: ThemeConfig;
  sources: MusicSourceConfig[];
  activeSource?: MusicSourceConfig;
  onSourceAdded: () => void;
}

export const MusicSourcesPanel: React.FC<MusicSourcesPanelProps> = ({
  theme,
  sources,
  activeSource,
  onSourceAdded,
}) => {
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
  /** M11：编辑/重新认证既有音源，保留原 source.id 使备份恢复后的私库收藏自动复原可用 */
  const [editingSource, setEditingSource] = useState<MusicSourceConfig | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const startEditingSource = (src: MusicSourceConfig) => {
    tapTick();
    setEditingSource(src);
    setAddKind(src.kind);
    setFormMsg(null);
    if (src.kind === 'subsonic') {
      setSubName(src.name);
      setSubServerUrl(src.serverUrl || '');
      setSubUsername(src.username || '');
      setSubPassword('');
    } else if (src.kind === 'custom_http') {
      setHttpName(src.name);
      setHttpSearchTpl(src.searchUrlTemplate || '');
      setHttpPlayTpl(src.playUrlTemplate || '');
      setHttpLyricTpl(src.lyricUrlTemplate || '');
      setHttpAuth('');
    } else {
      setLxCode(src.scriptCode || '');
      setLxRemoteUrl(src.scriptUrl || '');
      setLxCustomSearchUrl(src.customSearchUrl || '');
    }
  };

  const cancelEditingSource = () => {
    setEditingSource(null);
    setFormMsg(null);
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
    if (
      lxCustomSearchUrl.trim() &&
      !normalizeMusicHttpsUrl(lxCustomSearchUrl.trim().replace(/\{[^}]+\}/g, 'test'))
    ) {
      setFormMsg('自定义搜索接口模板必须是合法 HTTPS 地址');
      return;
    }
    tapTick();
    setLxImporting(true);
    setFormMsg(null);
    try {
      const sandbox = await bootLxSandbox(trimmed);
      const isEditing = editingSource?.kind === 'lx_script';
      const id = isEditing ? editingSource.id : makeSourceId('lx');
      const cfg: MusicSourceConfig = {
        id,
        kind: 'lx_script',
        name: sandbox.meta.name,
        description: sandbox.meta.description || undefined,
        version: sandbox.meta.version || undefined,
        author: sandbox.meta.author || undefined,
        enabled: true,
        addedAt: isEditing ? editingSource.addedAt : Date.now(),
        scriptCode: trimmed,
        scriptUrl: normalizeMusicHttpsUrl(lxRemoteUrl) ?? undefined,
        lxSources: sandbox.sources,
        customSearchUrl: lxCustomSearchUrl.trim() || undefined,
      };
      sandbox.dispose();
      if (isEditing) disposeLxSandbox(id);
      if (!addOrUpdateSource(cfg)) {
        setFormMsg('本地存储空间不足，音源保存失败，请清理空间后重试');
        showToast('本地存储空间不足，音源保存失败');
        return;
      }
      setEditingSource(null);
      setLxCode('');
      setLxRemoteUrl('');
      setLxCustomSearchUrl('');
      setFormMsg(null);
      showToast(isEditing ? `已更新音源「${cfg.name}」` : `已导入音源「${cfg.name}」`);
      onSourceAdded();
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
    const isEditing = editingSource?.kind === 'subsonic';
    const cfg: MusicSourceConfig = {
      id: isEditing ? editingSource.id : makeSourceId('sub'),
      kind: 'subsonic',
      name: subName.trim() || 'Subsonic 私有曲库',
      enabled: true,
      addedAt: isEditing ? editingSource.addedAt : Date.now(),
      serverUrl: safeUrl,
      username: subUsername.trim(),
      password: subPassword,
    };
    if (!addOrUpdateSource(cfg)) {
      setFormMsg('本地存储空间不足，保存私有曲库失败');
      showToast('本地存储空间不足，保存失败');
      return;
    }
    setEditingSource(null);
    setSubServerUrl('');
    setSubUsername('');
    setSubPassword('');
    setFormMsg(null);
    showToast(isEditing ? `已重新认证私有曲库「${cfg.name}」` : `已添加私有曲库「${cfg.name}」`);
    onSourceAdded();
  };

  const handleSaveCustomHttp = (e: React.FormEvent) => {
    e.preventDefault();
    const tpl = httpSearchTpl.trim();
    if (!tpl || !normalizeMusicHttpsUrl(tpl.replace(/\{[^}]+\}/g, 'test'))) {
      setFormMsg('搜索接口 URL 模板必须是合法 HTTPS 地址（如 https://api.example.com/search?q={query}）');
      return;
    }
    if (
      httpPlayTpl.trim() &&
      !normalizeMusicHttpsUrl(httpPlayTpl.trim().replace(/\{[^}]+\}/g, 'test'))
    ) {
      setFormMsg('播放接口 URL 模板必须是合法 HTTPS 地址');
      return;
    }
    if (
      httpLyricTpl.trim() &&
      !normalizeMusicHttpsUrl(httpLyricTpl.trim().replace(/\{[^}]+\}/g, 'test'))
    ) {
      setFormMsg('歌词接口 URL 模板必须是合法 HTTPS 地址');
      return;
    }
    tapTick();
    const isEditing = editingSource?.kind === 'custom_http';
    const cfg: MusicSourceConfig = {
      id: isEditing ? editingSource.id : makeSourceId('http'),
      kind: 'custom_http',
      name: httpName.trim() || '自定义 HTTP 音源',
      enabled: true,
      addedAt: isEditing ? editingSource.addedAt : Date.now(),
      searchUrlTemplate: tpl,
      playUrlTemplate: httpPlayTpl.trim() || undefined,
      lyricUrlTemplate: httpLyricTpl.trim() || undefined,
      authHeader: httpAuth.trim() || undefined,
    };
    if (!addOrUpdateSource(cfg)) {
      setFormMsg('本地存储空间不足，保存 HTTP 音源失败');
      showToast('本地存储空间不足，保存失败');
      return;
    }
    setEditingSource(null);
    setHttpName('');
    setHttpSearchTpl('');
    setHttpPlayTpl('');
    setHttpLyricTpl('');
    setHttpAuth('');
    setFormMsg(null);
    showToast(isEditing ? `已更新音源「${cfg.name}」` : `已添加音源「${cfg.name}」`);
    onSourceAdded();
  };

  return (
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
            const needsReauth = src.kind === 'subsonic' && !src.password;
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
                    if (!setActiveSource(src.id)) {
                      showToast('本地存储写入失败，未能切换音源');
                    }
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
                    {needsReauth && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-500/15 text-amber-200">
                        需重新认证
                      </span>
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

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label={needsReauth ? `重新认证音源「${src.name}」` : `编辑音源「${src.name}」`}
                    onClick={() => startEditingSource(src)}
                    className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 cursor-pointer ${
                      needsReauth
                        ? 'text-amber-200 bg-amber-500/15 hover:bg-amber-500/25'
                        : `${theme.textMuted} hover:text-white hover:bg-white/[0.06]`
                    }`}
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    aria-label={`删除音源「${src.name}」`}
                    onClick={() => {
                      tapTick();
                      if (!removeSource(src.id)) {
                        showToast('本地存储写入失败，未能删除该音源');
                        return;
                      }
                      disposeLxSandbox(src.id);
                      if (editingSource?.id === src.id) setEditingSource(null);
                      showToast(`已移除音源「${src.name}」`);
                    }}
                    className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${theme.textMuted} hover:text-rose-300 hover:bg-white/[0.06] cursor-pointer`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 新增 / 编辑音源卡片 */}
      <div className={`rounded-[22px] border ${theme.cardBorder} ${theme.cardBg} p-4 space-y-3.5`}>
        <div className="flex items-center justify-between gap-2">
          <h3 className={`text-[14px] font-semibold ${theme.textPrimary}`}>
            {editingSource ? `编辑 / 重新认证：${editingSource.name}` : '添加自定义音源'}
          </h3>
          {editingSource && (
            <button
              type="button"
              onClick={cancelEditingSource}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium border ${theme.cardBorder} ${theme.textMuted} hover:text-white cursor-pointer shrink-0`}
            >
              取消编辑
            </button>
          )}
        </div>
        {editingSource && (
          <div className="rounded-xl border border-sky-400/25 bg-sky-500/10 px-3 py-2 text-[11.5px] text-sky-200 leading-relaxed">
            保留原音源 ID 更新配置，备份恢复后的既有私有收藏将自动恢复播放权限。
          </div>
        )}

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
                  setEditingSource(null);
                  setAddKind(m.kind);
                  setFormMsg(null);
                }}
                className={`flex items-center justify-center gap-1 py-2 px-1.5 rounded-xl text-[11px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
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
              {editingSource?.kind === 'subsonic' ? '更新并重新认证 Subsonic 曲库' : '保存 Subsonic 曲库'}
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
            <p className={`text-[11px] leading-relaxed px-1 ${theme.textMuted}`}>
              认证令牌请填在 Authorization 栏而非 URL 参数中；备份导出会自动剥离非占位符查询参数。
            </p>
            <button
              type="submit"
              className={`w-full py-2.5 rounded-2xl text-[13px] font-semibold ${theme.accentBg} ${theme.accentFg} active:scale-[0.98] transition-transform cursor-pointer`}
            >
              {editingSource?.kind === 'custom_http' ? '更新 HTTP 音源' : '保存 HTTP 音源'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
