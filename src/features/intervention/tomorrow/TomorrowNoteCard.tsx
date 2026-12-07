import React, { useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, ChevronUp, NotebookPen, ShieldCheck } from 'lucide-react';
import {
  clearTomorrowNote,
  readTomorrowNote,
  saveTomorrowNote,
  TOMORROW_NOTE_MAX_LENGTH,
} from './tomorrowNoteStorage';

interface TomorrowNoteCardProps {
  theme: {
    cardBg: string;
    cardBorder: string;
    cardInnerBg: string;
    cardInnerBorder: string;
    textPrimary: string;
    textSecondary: string;
    textMuted: string;
    accentBg: string;
    accentFg: string;
    accentText: string;
    focusRing: string;
  };
}

export const TomorrowNoteCard: React.FC<TomorrowNoteCardProps> = ({ theme }) => {
  const id = useId();
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const reviewRef = useRef<HTMLButtonElement>(null);
  const nextFocus = useRef<'editor' | 'review' | null>(null);
  useEffect(() => {
    if (nextFocus.current === 'editor') editorRef.current?.focus();
    if (nextFocus.current === 'review') reviewRef.current?.focus();
    nextFocus.current = null;
  });
  const [result, setResult] = useState(readTomorrowNote);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
  const note = result.ok ? result.note : null;
  const showEditor = result.ok && (!note || editing);
  const actionClass = `min-h-[44px] rounded-xl px-3 text-[13px] font-medium cursor-pointer ${theme.focusRing}`;

  const save = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = saveTomorrowNote(draft);
    if (!next.ok) {
      setFeedback({ error: true, text: next.error });
      return;
    }
    setResult(next);
    setDraft('');
    setEditing(false);
    setRevealed(false);
    nextFocus.current = 'review';
    setFeedback({ error: false, text: '已留在本机。现在不必解决它。' });
  };

  const remove = () => {
    const next = clearTomorrowNote();
    if (!next.ok) {
      setFeedback({ error: true, text: next.error });
      return;
    }
    setResult(next);
    setConfirmRemove(false);
    setEditing(false);
    setRevealed(false);
    setDraft('');
    nextFocus.current = 'editor';
    setFeedback({ error: false, text: '这句话已移除。' });
  };

  return (
    <section
      aria-labelledby={`${id}-title`}
      className={`rounded-[24px] border p-5 surface-specular ${theme.cardBg} ${theme.cardBorder} ${theme.textPrimary}`}
    >
      <div className="flex items-start gap-3">
        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${theme.cardInnerBg} ${theme.accentText}`}>
          <NotebookPen className="h-[18px] w-[18px]" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h3 id={`${id}-title`} className="text-[16px] font-medium">明早再想</h3>
          <p className={`mt-1 text-[13px] leading-relaxed ${theme.textMuted}`}>
            给还没做完的事，找一个今晚的落脚处。
          </p>
        </div>
      </div>

      {showEditor && (
        <form onSubmit={save} className="mt-5 space-y-3">
          <label htmlFor={`${id}-note`} className={`block text-[13px] ${theme.textSecondary}`}>
            有什么想留给休息后的自己？
          </label>
          <textarea
            ref={editorRef}
            id={`${id}-note`}
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              setFeedback(null);
            }}
            maxLength={TOMORROW_NOTE_MAX_LENGTH}
            rows={3}
            placeholder="比如：明天再回复那封邮件，今晚先到这里。"
            aria-describedby={`${id}-limit ${id}-privacy`}
            className={`block w-full resize-y rounded-2xl border p-3.5 text-[14px] leading-relaxed placeholder:opacity-60 ${theme.cardInnerBg} ${theme.cardInnerBorder} ${theme.textPrimary} ${theme.focusRing}`}
          />
          <div id={`${id}-limit`} className={`flex items-center justify-between gap-2 text-[12px] ${theme.textMuted}`}>
            <span>只留一句，不用写成清单</span>
            <span className="shrink-0 tabular-nums">{draft.length} / {TOMORROW_NOTE_MAX_LENGTH}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={!draft.trim()}
              className={`${actionClass} inline-flex flex-1 items-center justify-center gap-2 ${theme.accentBg} ${theme.accentFg} disabled:cursor-not-allowed disabled:opacity-45`}
            >
              留给明天
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </button>
            {note && (
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  setDraft('');
                  nextFocus.current = 'review';
                  setFeedback(null);
                }}
                className={`${actionClass} ${theme.textSecondary}`}
              >
                取消改写
              </button>
            )}
          </div>
          <p className={`text-[12px] leading-relaxed ${theme.textMuted}`}>
            点击后才会暂存；离开页面不会自动保存输入。
          </p>
        </form>
      )}

      {note && !editing && (
        <div className="mt-5">
          <div className={`rounded-2xl border p-4 ${theme.cardInnerBg} ${theme.cardInnerBorder}`}>
            <div className="flex items-center gap-2">
              <Check className={`h-4 w-4 shrink-0 ${theme.accentText}`} aria-hidden="true" />
              <p className={`text-[14px] ${theme.textSecondary}`}>有一句话，替你留着。</p>
            </div>
            <p className={`mt-2 text-[12px] ${theme.textMuted}`}>
              {new Date(note.savedAt).toLocaleString('zh-CN', {
                month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
              })} 暂存 · 不会到期消失
            </p>
            <button
              ref={reviewRef}
              type="button"
              aria-expanded={revealed}
              aria-controls={`${id}-saved`}
              onClick={() => setRevealed(!revealed)}
              className={`${actionClass} mt-2 -ml-3 inline-flex items-center gap-1.5 ${theme.accentText}`}
            >
              {revealed ? '先收起来' : '打开看看'}
              {revealed ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
            </button>
            <p id={`${id}-saved`} hidden={!revealed} className={`mt-2 whitespace-pre-wrap break-words text-[14px] leading-relaxed ${theme.textPrimary}`}>
              {note.text}
            </p>
          </div>
          {!confirmRemove && (
            <div className="mt-2 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setDraft(note.text);
                  setEditing(true);
                  nextFocus.current = 'editor';
                  setFeedback(null);
                }}
                className={`${actionClass} ${theme.textSecondary}`}
              >
                改写这句话
              </button>
              <button
                type="button"
                onClick={() => { setConfirmRemove(true); setFeedback(null); }}
                className={`${actionClass} ${theme.textMuted}`}
              >
                移除
              </button>
            </div>
          )}
        </div>
      )}

      {!result.ok && (
        <div className="mt-4 space-y-2">
          <p role="alert" className={`text-[13px] leading-relaxed ${theme.textSecondary}`}>{result.error}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => { setResult(readTomorrowNote()); setFeedback(null); }}
              className={`${actionClass} ${theme.cardInnerBg} ${theme.textSecondary}`}
            >
              重新读取
            </button>
            {!confirmRemove && (
              <button type="button" onClick={() => setConfirmRemove(true)} className={`${actionClass} ${theme.textMuted}`}>
                移除本机暂存
              </button>
            )}
          </div>
        </div>
      )}

      {confirmRemove && (
        <div className={`mt-3 rounded-2xl border p-3.5 ${theme.cardInnerBorder}`}>
          <p className={`text-[13px] ${theme.textSecondary}`}>移除后无法恢复，要继续吗？</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => setConfirmRemove(false)} className={`${actionClass} ${theme.cardInnerBg} ${theme.textSecondary}`}>保留</button>
            <button type="button" onClick={remove} className={`${actionClass} ${theme.textSecondary}`}>确认移除</button>
          </div>
        </div>
      )}

      {feedback && (
        <p role={feedback.error ? 'alert' : 'status'} className={`mt-3 text-[13px] leading-relaxed ${theme.textSecondary}`}>
          {feedback.text}
        </p>
      )}
      <p id={`${id}-privacy`} className={`mt-4 flex items-start gap-1.5 text-[12px] leading-relaxed ${theme.textMuted}`}>
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>仅存本机，不联网、不进入备份；清除应用数据后消失。</span>
      </p>
    </section>
  );
};
