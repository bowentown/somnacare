import React, { useEffect, useRef, useState } from 'react';
import { tapTick } from '../../shared/utils/haptics';
import { Share2, Loader2 } from 'lucide-react';
import { ThemeConfig } from '../../shared/theme/themeStyles';
import { SleepRecord } from '../../shared/types/sleep';
import { renderWeeklyCard } from './utils/sleepShareCard';
import { BottomSheet, Switch } from '../../shared/ui';
import { setPetOverlayVisible } from '../pet/utils/petOverlay';
import { nativePlugin } from '../../shared/native/nativeBridge';

interface Props {
  open: boolean;
  onClose: () => void;
  records: SleepRecord[];
  theme: ThemeConfig;
}

/** 每周睡眠分享卡：Canvas 生成 → 预览 → 可勾选内容 → 原生分享 / Web 下载。 */
export const ShareCardModal: React.FC<Props> = ({ open, onClose, records, theme }) => {
  const [showRegularity, setShowRegularity] = useState(true);
  const [showDuration, setShowDuration] = useState(true);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const blobUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) return;
    void setPetOverlayVisible(false);
    return () => { void setPetOverlayVisible(true); };
  }, [open]);

  // 生成（主题色/开关变化即重绘）
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setBusy(true);
    void (async () => {
      try {
        const pageBgHex = theme.pageBg.match(/#([0-9a-fA-F]{6})/)?.[0] ?? '#0B1026';
        const out = await renderWeeklyCard({
          records,
          accentHex: theme.accentHex,
          pageBgHex,
          showRegularity,
          showDuration,
        });
        if (cancelled) return;
        const url = URL.createObjectURL(out.blob);
        if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = url;
        setPreview(url);
      } catch (e) {
        if (!cancelled) setNote('卡片生成失败：' + (e instanceof Error ? e.message : String(e)));
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => { cancelled = true; };
  }, [open, showRegularity, showDuration, records, theme]);

  useEffect(() => {
    return () => { if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current); };
  }, []);

  const handleShare = async () => {
    tapTick();
    setBusy(true);
    try {
      const pageBgHex = theme.pageBg.match(/#([0-9a-fA-F]{6})/)?.[0] ?? '#0B1026';
      const out = await renderWeeklyCard({
        records, accentHex: theme.accentHex, pageBgHex, showRegularity, showDuration,
      });
      const fs = nativePlugin('Filesystem');
      const share = nativePlugin('Share');
      if (fs && share) {
        const b64 = out.dataUrl.split(',')[1];
        const name = `somnacare-week-card-${Date.now()}.jpg`;
        const res = await fs.writeFile({
          path: name, data: b64, directory: 'DOCUMENTS', recursive: true,
        });
        if (!res?.uri) throw new Error('文件写入失败');
        await share.share({ title: '我的每周睡眠卡', url: res.uri, dialogTitle: '分享睡眠卡' });
      } else {
        const url = URL.createObjectURL(out.blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `somnacare-week-card.jpg`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      }
      setNote(null);
    } catch (e) {
      setNote('分享失败：' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="每周睡眠分享卡"
      closeLabel="关闭分享卡预览"
      headerIcon={<Share2 className={`w-4 h-4 ${theme.accentText}`} />}
      theme={theme}
    >
      <div className="space-y-4">
        {/* 预览 */}
        <div className={`rounded-2xl overflow-hidden border ${theme.cardInnerBorder} bg-black/40 flex items-center justify-center min-h-[260px]`}>
          {busy && !preview ? (
            <div className="flex items-center gap-2 text-slate-400 text-xs py-10">
              <Loader2 className="w-4 h-4 animate-spin" /> 正在绘制卡片…
            </div>
          ) : preview ? (
            <img src={preview} alt="每周睡眠分享卡预览" className="w-full" />
          ) : (
            <div className="text-slate-400 text-xs py-10">{note ?? '暂无可生成的内容'}</div>
          )}
        </div>

        {/* 内容开关（隐私：默认只放聚合数字） */}
        <div className="flex items-center gap-5 px-1">
          <div className="flex items-center gap-2.5">
            <Switch
              checked={showRegularity}
              onChange={setShowRegularity}
              ariaLabel="显示规律度"
              onClass={theme.accentBg}
            />
            <span className="text-[12px] font-medium text-slate-200">显示规律度</span>
          </div>
          <div className="flex items-center gap-2.5">
            <Switch
              checked={showDuration}
              onChange={setShowDuration}
              ariaLabel="显示平均时长"
              onClass={theme.accentBg}
            />
            <span className="text-[12px] font-medium text-slate-200">显示平均时长</span>
          </div>
        </div>
        <p className="text-[11px] text-slate-400 leading-relaxed -mt-1">
          仅含聚合数字，不含具体起卧时刻与梦境记录。
        </p>

        {note && <p className="text-[11px] text-rose-300 font-medium">{note}</p>}

        <button
          type="button"
          onClick={() => void handleShare()}
          disabled={busy || !preview}
          style={{ background: theme.accentHex }}
          className="w-full py-3.5 rounded-2xl text-[#0b1026] text-[13px] font-semibold active:scale-95 transition-transform cursor-pointer disabled:opacity-40"
        >
          {busy ? '处理中…' : '保存并分享这张卡'}
        </button>
      </div>
    </BottomSheet>
  );
};
