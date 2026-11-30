import React from 'react';
import { MessageSquare, Trash2 } from 'lucide-react';
import type { ThemeConfig } from '../../shared/theme/themeStyles';
import { BottomSheet } from '../../shared/ui';
import { type ChatState, sessionTimeLabel } from './utils/chatStore';

interface CoachSessionDrawerProps {
  open: boolean;
  onClose: () => void;
  chat: ChatState;
  theme: ThemeConfig;
  onSwitchSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  onClearSessions: () => void;
}

export const CoachSessionDrawer: React.FC<CoachSessionDrawerProps> = React.memo(function CoachSessionDrawer({
  open,
  onClose,
  chat,
  theme,
  onSwitchSession,
  onDeleteSession,
  onClearSessions,
}) {
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="会话列表"
      subtitle={`共 ${chat.sessions.length} 段对话`}
      closeLabel="关闭会话列表"
      headerIcon={<MessageSquare className={`w-4 h-4 ${theme.accentText}`} />}
      theme={theme}
      zIndexClass="z-[120]"
      footer={
        <button
          type="button"
          onClick={onClearSessions}
          className="text-[12px] font-medium text-slate-400 hover:text-rose-400 cursor-pointer py-1"
        >
          清空全部对话
        </button>
      }
    >
      <div className="space-y-2">
        {chat.sessions.map((s) => {
          const isActive = s.id === chat.activeId;
          return (
            <div
              key={s.id}
              className={`flex items-center gap-1.5 rounded-2xl border p-3 ${
                isActive ? `${theme.accentBorder}` : `${theme.cardInnerBg} ${theme.cardInnerBorder}`
              }`}
              style={isActive ? { background: `${theme.accentHex}14` } : undefined}
            >
              <button
                type="button"
                onClick={() => onSwitchSession(s.id)}
                className="flex-1 min-w-0 text-left cursor-pointer"
              >
                <p className={`text-[13px] font-medium truncate ${isActive ? theme.accentText : 'text-white'}`}>
                  {s.title}
                </p>
                <p className={`text-[10px] ${theme.textMuted} mt-0.5 font-mono`}>
                  {sessionTimeLabel(s.updatedAt)} · {s.messages.length} 条
                </p>
              </button>
              <button
                type="button"
                aria-label={`删除对话：${s.title}`}
                onClick={() => onDeleteSession(s.id)}
                className="p-2 rounded-lg text-slate-400 hover:text-rose-400 transition-colors cursor-pointer shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </BottomSheet>
  );
});
