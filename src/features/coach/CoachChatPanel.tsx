import React, { useEffect, useRef } from 'react';
import { ChevronDown, Loader2, MessageSquare, Moon, Plus, Send } from 'lucide-react';
import type { ChatMessage } from '../../shared/types/sleep';
import type { ThemeConfig } from '../../shared/theme/themeStyles';
import { stripMd } from '../../shared/utils/markdown';
import { attachHScroll } from '../../shared/utils/hscroll';
import { setChatTypingFocus } from '../../shared/store/uiStore';

const ChatBubble = React.memo(function ChatBubble({
  msg,
  bubbleUserCls,
  bubbleBotCls,
}: {
  msg: ChatMessage;
  bubbleUserCls: string;
  bubbleBotCls: string;
}) {
  return (
    <div className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
      <div
        className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 leading-relaxed text-xs whitespace-pre-wrap break-words ${
          msg.role === 'user' ? `${bubbleUserCls} rounded-br-none` : `${bubbleBotCls} rounded-bl-none`
        }`}
      >
        {stripMd(msg.content)}
      </div>
      <span className="text-[9px] text-slate-400 mt-1 px-1 font-mono">{msg.timestamp}</span>
    </div>
  );
});

interface CoachChatPanelProps {
  theme: ThemeConfig;
  sessionTitle: string;
  chatMessages: ChatMessage[];
  onOpenSessions: () => void;
  onNewSession: () => void;
  inputText: string;
  onInputChange: (v: string) => void;
  onSend: (text?: string) => void;
  isSendingChat: boolean;
  persistFailed: boolean;
  quickPrompts: string[];
  chatStickRef: React.MutableRefObject<boolean>;
  chatInputRef: React.RefObject<HTMLInputElement | null>;
}

export const CoachChatPanel: React.FC<CoachChatPanelProps> = React.memo(function CoachChatPanel({
  theme,
  sessionTitle,
  chatMessages,
  onOpenSessions,
  onNewSession,
  inputText,
  onInputChange,
  onSend,
  isSendingChat,
  persistFailed,
  quickPrompts,
  chatStickRef,
  chatInputRef,
}) {
  const promptRowRef = useRef<HTMLDivElement>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);

  // Android 返回键收起键盘不派发 blur：viewport 高度回弹时主动失焦恢复底栏
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    let prevHeight = vv.height;
    const onResize = () => {
      const grew = vv.height - prevHeight;
      prevHeight = vv.height;
      if (grew > 120 && document.activeElement === chatInputRef.current) {
        chatInputRef.current?.blur();
      }
    };
    vv.addEventListener('resize', onResize);
    return () => vv.removeEventListener('resize', onResize);
  }, [chatInputRef]);

  useEffect(() => {
    const el = promptRowRef.current;
    if (!el) return;
    return attachHScroll(el);
  }, []);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (!el || !chatStickRef.current) return;
    const raf = requestAnimationFrame(() => {
      const node = chatScrollRef.current;
      if (node && chatStickRef.current) node.scrollTop = node.scrollHeight;
    });
    return () => cancelAnimationFrame(raf);
  }, [chatMessages, isSendingChat, chatStickRef]);

  return (
    <div className={`${theme.cardBg} rounded-[24px] p-4 border ${theme.cardBorder} surface-specular flex flex-col flex-1 min-h-[420px]`}>
      {/* 会话顶栏 */}
      <div className={`flex items-center justify-between pb-3 border-b ${theme.cardInnerBorder} shrink-0`}>
        <button
          type="button"
          onClick={onOpenSessions}
          aria-label="查看会话列表"
          className="flex items-center gap-2 min-w-0 cursor-pointer group"
        >
          <MessageSquare className={`w-4 h-4 ${theme.accentText} shrink-0`} />
          <span className="text-[13px] font-semibold text-white truncate max-w-[210px]">{sessionTitle}</span>
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0 group-hover:text-white transition-colors" />
        </button>
        <button
          type="button"
          onClick={onNewSession}
          aria-label="开始新对话"
          className={`w-8 h-8 rounded-full bg-white/[0.05] hover:bg-white/[0.1] ${theme.accentText} flex items-center justify-center active:scale-90 transition-transform transition-colors cursor-pointer shrink-0`}
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>

      <div
        ref={chatScrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          chatStickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        className="flex-1 overflow-y-auto py-3 space-y-3 pr-1 text-xs no-scrollbar swipe-nested flex flex-col"
      >
        {chatMessages.length === 0 && (
          <div className="flex-1 flex flex-col items-center justify-center py-6 gap-2.5 select-none" aria-hidden>
            <div
              className="w-14 h-14 rounded-full flex items-center justify-center"
              style={{ background: `radial-gradient(circle, ${theme.accentHex}20 0%, transparent 72%)` }}
            >
              <Moon className={`w-7 h-7 ${theme.accentText}`} />
            </div>
            <span className={`text-[11px] ${theme.accentText} font-medium tracking-[0.26em] opacity-85`}>懂睡眠 · 更懂你</span>
          </div>
        )}
        {chatMessages.map((msg) => (
          <ChatBubble
            key={msg.id}
            msg={msg}
            bubbleUserCls={`${theme.accentBg.split(' ')[0]} ${theme.accentFg} font-medium`}
            bubbleBotCls="bg-white/[0.04] text-slate-100"
          />
        ))}

        {persistFailed && !isSendingChat && (
          <p className="text-[10px] text-amber-300 py-1">
            存储空间不足，最新对话可能没有保存——重开应用后会回到上次成功保存的位置。
          </p>
        )}

        {isSendingChat && (
          <div className={`flex items-center gap-1.5 ${theme.accentText} text-xs py-1`}>
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>顾问正在组织回复...</span>
          </div>
        )}
      </div>

      <div
        ref={promptRowRef}
        data-native-hscroll
        className="py-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0 -mx-1 px-1"
      >
        {quickPrompts.map((prompt, i) => (
          <button
            key={i}
            type="button"
            onClick={() => onSend(prompt)}
            disabled={isSendingChat}
            className="text-[11px] whitespace-nowrap px-3 py-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 transition-colors shrink-0 cursor-pointer"
          >
            {prompt}
          </button>
        ))}
      </div>

      <div className={`pt-2.5 border-t ${theme.cardInnerBorder} flex items-center gap-2 shrink-0`}>
        <input
          ref={chatInputRef}
          type="text"
          value={inputText}
          onChange={(e) => onInputChange(e.target.value)}
          onFocus={() => setChatTypingFocus(true)}
          onBlur={() => setChatTypingFocus(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) onSend();
          }}
          enterKeyHint="send"
          placeholder="输入睡眠疑问..."
          className={`flex-1 ${theme.cardInnerBg} border ${theme.cardInnerBorder} rounded-2xl px-4 py-2.5 text-xs text-white placeholder-slate-400 focus:outline-none ${theme.focusRing} font-medium`}
        />
        <button
          type="button"
          aria-label="发送睡眠疑问"
          onClick={() => onSend()}
          disabled={!inputText.trim() || isSendingChat}
          className={`min-w-10 min-h-10 p-0 flex items-center justify-center rounded-2xl ${theme.accentBg} disabled:opacity-40 ${theme.accentFg} transition-transform transition-colors cursor-pointer`}
        >
          <Send className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
});
