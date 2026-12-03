import React, { useEffect, useMemo, useState } from 'react';
import {
  Captions,
  ExternalLink,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import type { ThemeConfig } from '../../../shared/theme/themeStyles';
import { showToast } from '../../../shared/store/uiStore';
import { BottomSheet } from '../../../shared/ui';
import { tapTick } from '../../../shared/utils/haptics';
import { findActiveLyricIndex } from './lrcParser';
import {
  openDesktopLyricPermission,
  syncDesktopLyricFromNative,
  updateDesktopLyricConfig,
} from './musicController';
import { setDesktopLyricSheetOpen, useMusicStore } from './musicStore';
import { isNativeMusicAvailable } from './nativeMusicBridge';
import type { DesktopLyricStyle } from './types';

export interface DesktopLyricConfigSheetProps {
  theme: ThemeConfig;
}

const STROKE_TEXT_SHADOW =
  '-1px -1px 0 rgba(4,6,14,0.92), 1px -1px 0 rgba(4,6,14,0.92), -1px 1px 0 rgba(4,6,14,0.92), 1px 1px 0 rgba(4,6,14,0.92), 0 2px 7px rgba(0,0,0,0.82)';

export const DesktopLyricConfigSheet: React.FC<DesktopLyricConfigSheetProps> = ({ theme }) => {
  const open = useMusicStore((s) => s.desktopLyricSheetOpen);
  const desktopLyric = useMusicStore((s) => s.desktopLyric);
  const showTranslation = useMusicStore((s) => s.showTranslation);
  const lyrics = useMusicStore((s) => s.lyrics);
  const positionMs = useMusicStore((s) => s.positionMs);
  const lyricOffsetMs = useMusicStore((s) => s.lyricOffsetMs);

  const [hasPermission, setHasPermission] = useState(true);
  const [needPermissionNotice, setNeedPermissionNotice] = useState(false);
  const isNative = isNativeMusicAvailable();

  useEffect(() => {
    if (!open) return;
    setNeedPermissionNotice(false);
    void syncDesktopLyricFromNative().then((res) => {
      setHasPermission(res.hasPermission);
    });
  }, [open]);

  const previewLines = useMemo(() => {
    if (lyrics.length > 0) {
      const idx = Math.max(0, findActiveLyricIndex(lyrics, positionMs / 1000, lyricOffsetMs / 1000));
      const cur = lyrics[idx];
      const next = lyrics[idx + 1];
      const sub =
        showTranslation && cur?.translation
          ? cur.translation
          : next?.text || '呼吸随潮汐缓缓沉降';
      return {
        primary: cur?.text || '月光洒落在水宫台阶',
        secondary: sub,
      };
    }
    return {
      primary: '月光洒落在水宫台阶',
      secondary: showTranslation ? 'Moonlight falls upon the sanctuary steps' : '呼吸随潮汐缓缓沉降',
    };
  }, [lyrics, positionMs, lyricOffsetMs, showTranslation]);

  const applyPatch = async (
    patch: Parameters<typeof updateDesktopLyricConfig>[0],
    toastText?: string,
  ) => {
    const res = await updateDesktopLyricConfig({
      ...patch,
      accentHex: theme.accentHex,
    });
    if (res.needPermission) {
      setHasPermission(false);
      setNeedPermissionNotice(true);
      return;
    }
    if (typeof res.hasPermission === 'boolean') {
      setHasPermission(res.hasPermission);
    }
    setNeedPermissionNotice(false);
    if (toastText) showToast(toastText);
  };

  return (
    <BottomSheet
      open={open}
      onClose={() => setDesktopLyricSheetOpen(false)}
      title="桌面歌词"
      subtitle="全局悬浮 · 息屏与回到应用内自动避让"
      headerIcon={<Captions className={`w-4 h-4 ${theme.accentText}`} />}
      theme={theme}
      zIndexClass="z-[110]"
      ariaLabel="桌面歌词设置面板"
    >
      <div className="space-y-4 py-1" data-no-sheet-drag>
        {/* 1. 实时双场景效果预览（左深夜 / 右浅白壁纸，直观对比描边与胶囊清晰度） */}
        <div className={`relative rounded-[22px] border ${theme.cardBorder} overflow-hidden`}>
          <div
            aria-hidden="true"
            className="grid grid-cols-2 h-[116px] w-full"
          >
            <div
              style={{
                background: 'linear-gradient(135deg, #070b18 0%, #16203b 100%)',
              }}
            />
            <div
              style={{
                background: 'linear-gradient(135deg, #cbd5e1 0%, #f1f5f9 100%)',
              }}
            />
          </div>
          <div className="absolute top-2 left-3 text-[10px] font-medium text-white/55 pointer-events-none">
            深色桌面预览
          </div>
          <div className="absolute top-2 right-3 text-[10px] font-medium text-slate-600 pointer-events-none">
            浅色桌面预览
          </div>

          <div className="absolute inset-0 flex items-center justify-center px-4 pt-3">
            <div
              data-testid="desktop-lyric-preview"
              className={`max-w-full text-center transition-colors ${
                desktopLyric.style === 'capsule'
                  ? 'rounded-2xl border border-white/[0.12] bg-[#0b0f1a]/85 px-4 py-2 shadow-lg'
                  : 'px-2 py-1'
              }`}
            >
              <p
                className="font-semibold leading-snug truncate"
                style={{
                  fontSize: `${desktopLyric.fontSp}px`,
                  color: theme.accentHex,
                  textShadow:
                    desktopLyric.style === 'stroke'
                      ? STROKE_TEXT_SHADOW
                      : '0 1px 2px rgba(0,0,0,0.45)',
                }}
              >
                {previewLines.primary}
              </p>
              {desktopLyric.twoLines && (
                <p
                  className="mt-0.5 leading-snug truncate"
                  style={{
                    fontSize: `${Math.max(11, desktopLyric.fontSp - 4)}px`,
                    color: 'rgba(241, 245, 249, 0.88)',
                    textShadow:
                      desktopLyric.style === 'stroke'
                        ? STROKE_TEXT_SHADOW
                        : '0 1px 2px rgba(0,0,0,0.4)',
                  }}
                >
                  {previewLines.secondary}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* 2. 主开关 */}
        <div className={`rounded-[20px] border ${theme.cardBorder} ${theme.cardInnerBg} px-4 py-3.5 flex items-center justify-between gap-3`}>
          <div className="min-w-0">
            <p className={`text-[13.5px] font-semibold ${theme.textPrimary}`}>开启桌面悬浮歌词</p>
            <p className={`text-[11px] mt-0.5 ${theme.textMuted}`}>
              {isNative
                ? '切出极光睡眠并在播放音乐时自动浮现'
                : '网页预览模式（配置将同步保存，安装 Android APK 后生效）'}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="开启桌面悬浮歌词"
            aria-checked={desktopLyric.enabled}
            onClick={() => {
              tapTick();
              void applyPatch(
                { enabled: !desktopLyric.enabled },
                !desktopLyric.enabled ? '已开启桌面歌词' : '已关闭桌面歌词',
              );
            }}
            className={`relative w-11 h-6 rounded-full transition-colors shrink-0 cursor-pointer ${
              desktopLyric.enabled ? theme.accentBg : 'bg-white/[0.12]'
            }`}
          >
            <span
              className={`switch-thumb block w-5 h-5 rounded-full bg-white shadow ${
                desktopLyric.enabled ? 'translate-x-[22px]' : 'translate-x-[2px]'
              }`}
            />
          </button>
        </div>

        {/* 权限引导卡（Android 未授悬浮窗权限时展示） */}
        {(needPermissionNotice || (isNative && !hasPermission)) && (
          <div className="rounded-[20px] border border-amber-400/30 bg-amber-500/10 p-3.5 space-y-2.5">
            <div className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="text-[12.5px] font-semibold text-amber-200">需要开启「显示在其他应用上层」权限</p>
                <p className="text-[11px] text-amber-200/80 leading-relaxed">
                  极光睡眠仅用该权限显示悬浮歌词，不采集屏幕内容，回到应用或暂停时自动隐藏。
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  tapTick();
                  void openDesktopLyricPermission();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11.5px] font-semibold bg-amber-400 text-slate-950 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>前往系统设置授权</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  tapTick();
                  void syncDesktopLyricFromNative().then((res) => {
                    setHasPermission(res.hasPermission);
                    if (res.hasPermission) {
                      setNeedPermissionNotice(false);
                      void applyPatch({ enabled: true }, '已获得悬浮窗权限并开启桌面歌词');
                    } else {
                      showToast('尚未检测到悬浮窗权限，请在系统设置中允许');
                    }
                  });
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11.5px] font-medium border border-amber-300/30 text-amber-200 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>我已开启</span>
              </button>
            </div>
          </div>
        )}

        {/* 3. 锁定穿透控制 */}
        <div className={`rounded-[20px] border ${theme.cardBorder} ${theme.cardInnerBg} px-4 py-3 flex items-center justify-between gap-3`}>
          <div className="min-w-0">
            <p className={`text-[13px] font-medium ${theme.textPrimary}`}>
              {desktopLyric.locked ? '悬浮窗已锁定（触控穿透）' : '悬浮窗可拖动调位'}
            </p>
            <p className={`text-[11px] mt-0.5 ${theme.textMuted}`}>
              {desktopLyric.locked
                ? '不会误触遮挡其他应用；也可在下拉通知栏点「解锁词」'
                : '上下拖拽调位置，轻触歌词浮出 4 秒迷你控制条'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              tapTick();
              void applyPatch(
                { locked: !desktopLyric.locked },
                !desktopLyric.locked ? '桌面歌词已锁定防误触' : '桌面歌词已解锁，可拖动调位',
              );
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11.5px] font-semibold border transition-colors shrink-0 cursor-pointer ${
              desktopLyric.locked
                ? `${theme.accentBg} ${theme.accentFg} border-transparent`
                : `${theme.cardBorder} bg-white/[0.04] ${theme.textSecondary}`
            }`}
          >
            {desktopLyric.locked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            <span>{desktopLyric.locked ? '一键解锁' : '锁定穿透'}</span>
          </button>
        </div>

        {/* 4. 视觉风格与行数 */}
        <div className={`rounded-[20px] border ${theme.cardBorder} ${theme.cardInnerBg} p-3.5 space-y-3`}>
          <div className="space-y-2">
            <span className={`text-[12px] font-medium ${theme.textSecondary}`}>悬浮视觉样式</span>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { key: 'stroke', label: '纯字细描边', desc: '无底框 · 通透干净' },
                  { key: 'capsule', label: '极光暗胶囊', desc: '暗底高对比 · 复杂背景更稳' },
                ] as { key: DesktopLyricStyle; label: string; desc: string }[]
              ).map((item) => {
                const active = desktopLyric.style === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      tapTick();
                      void applyPatch({ style: item.key });
                    }}
                    className={`rounded-2xl border p-2.5 text-left transition-colors cursor-pointer ${
                      active
                        ? `${theme.accentBorder} bg-white/[0.08]`
                        : `${theme.cardBorder} bg-white/[0.02]`
                    }`}
                  >
                    <p className={`text-[12.5px] font-semibold ${active ? theme.accentText : theme.textPrimary}`}>
                      {item.label}
                    </p>
                    <p className={`text-[10.5px] mt-0.5 ${theme.textMuted}`}>{item.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <span className={`text-[12px] font-medium ${theme.textSecondary}`}>显示行数</span>
            <div className={`inline-flex items-center rounded-full p-0.5 border ${theme.cardBorder} bg-white/[0.03]`}>
              <button
                type="button"
                aria-pressed={desktopLyric.twoLines}
                onClick={() => {
                  tapTick();
                  void applyPatch({ twoLines: true });
                }}
                className={`px-3 py-1 rounded-full text-[11.5px] font-medium transition-colors cursor-pointer ${
                  desktopLyric.twoLines ? `${theme.accentBg} ${theme.accentFg}` : theme.textMuted
                }`}
              >
                双行展示
              </button>
              <button
                type="button"
                aria-pressed={!desktopLyric.twoLines}
                onClick={() => {
                  tapTick();
                  void applyPatch({ twoLines: false });
                }}
                className={`px-3 py-1 rounded-full text-[11.5px] font-medium transition-colors cursor-pointer ${
                  !desktopLyric.twoLines ? `${theme.accentBg} ${theme.accentFg}` : theme.textMuted
                }`}
              >
                单行极简
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div>
              <p className={`text-[12px] font-medium ${theme.textSecondary}`}>双行优先显示译文</p>
              <p className={`text-[10.5px] ${theme.textMuted}`}>外语歌曲自动配对中文译文，无译文时显示下一句预告</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="双行优先显示译文"
              aria-checked={showTranslation}
              onClick={() => {
                tapTick();
                void applyPatch({ showTranslation: !showTranslation });
              }}
              className={`relative w-10 h-5 rounded-full transition-colors shrink-0 cursor-pointer ${
                showTranslation ? theme.accentBg : 'bg-white/[0.12]'
              }`}
            >
              <span
                className={`switch-thumb block w-4 h-4 rounded-full bg-white shadow ${
                  showTranslation ? 'translate-x-[22px]' : 'translate-x-[2px]'
                }`}
              />
            </button>
          </div>

          {/* 5. 字号滑杆 */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between">
              <span className={`text-[12px] font-medium ${theme.textSecondary}`}>歌词字号</span>
              <span className={`text-[11.5px] tabular-nums font-semibold ${theme.accentText}`}>
                {desktopLyric.fontSp} sp
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                aria-label="缩小桌面歌词字号"
                disabled={desktopLyric.fontSp <= 14}
                onClick={() => {
                  tapTick();
                  void applyPatch({ fontSp: Math.max(14, desktopLyric.fontSp - 1) });
                }}
                className={`w-7 h-7 rounded-full border ${theme.cardBorder} bg-white/[0.04] flex items-center justify-center ${theme.textSecondary} disabled:opacity-40 cursor-pointer shrink-0`}
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <input
                type="range"
                aria-label="桌面歌词字号滑杆"
                min={14}
                max={22}
                step={1}
                value={desktopLyric.fontSp}
                onChange={(e) => {
                  void applyPatch({ fontSp: Number(e.target.value) });
                }}
                className="flex-1 h-1.5 rounded-full cursor-pointer"
                style={{ accentColor: theme.accentHex }}
              />
              <button
                type="button"
                aria-label="增大桌面歌词字号"
                disabled={desktopLyric.fontSp >= 22}
                onClick={() => {
                  tapTick();
                  void applyPatch({ fontSp: Math.min(22, desktopLyric.fontSp + 1) });
                }}
                className={`w-7 h-7 rounded-full border ${theme.cardBorder} bg-white/[0.04] flex items-center justify-center ${theme.textSecondary} disabled:opacity-40 cursor-pointer shrink-0`}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        <p className={`text-[11px] leading-relaxed px-1 ${theme.textMuted}`}>
          智能避让：离开极光睡眠且播放中自动浮现；切回应用内、暂停播放或息屏时自动隐藏，避免与内置歌词重叠且极度省电。
        </p>
      </div>
    </BottomSheet>
  );
};
