import { MessageSquare, Send, ShieldAlert } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { ApiError } from '../api';
import type { ChatMessage, User } from '../types';

interface ChatPanelProps {
  messages: ChatMessage[];
  user: User | null;
  onSendChat: (text: string) => Promise<void>;
  onRequireAuth: () => void;
}

const QUICK_CHEERS = ['🔥 What a shot!', '🏏 Top delivery!', '👏 Come on team!'];

export function ChatPanel({ messages, user, onSendChat, onRequireAuth }: ChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages.length]);

  const submitMessage = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) return;
    if (!user) {
      onRequireAuth();
      return;
    }
    setSending(true);
    setErrorMsg(null);
    try {
      await onSendChat(trimmed);
      setText('');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setErrorMsg(`Blocked by AI Moderation: ${err.message}`);
        } else if (err.status === 429) {
          const secs = err.retryAfterMs ? Math.ceil(err.retryAfterMs / 1000) : 10;
          setErrorMsg(`Slow down! Max 5 messages per 10s. Retry in ${secs}s.`);
        } else {
          setErrorMsg(err.message);
        }
      } else {
        setErrorMsg('Failed to send message.');
      }
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitMessage(text);
  };

  return (
    <div className="flex h-full flex-col rounded-2xl border border-slate-800 bg-[#111827] p-4 shadow-lg">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-200">Fan Chat</h2>
        </div>
        <span className="text-[11px] text-slate-400">AI moderated · 5 msgs / 10s</span>
      </div>

      <div
        ref={listRef}
        aria-live="polite"
        className="mb-3 h-72 space-y-2 overflow-y-auto rounded-xl border border-slate-800/80 bg-slate-900/60 p-3 sm:h-80"
      >
        {messages.length === 0 ? (
          <div className="flex h-full items-center justify-center text-center text-xs text-slate-500">
            No fan chat yet. Drop the first cheer!
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className="rounded-lg bg-slate-900/90 px-2.5 py-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-emerald-300">{m.userName}</span>
                  {m.userRole === 'admin' && (
                    <span className="rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-bold uppercase text-amber-300">
                      Admin
                    </span>
                  )}
                </div>
                <span className="text-[10px] text-slate-500">
                  {new Date(m.createdAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
              <p className="mt-1 break-words text-slate-200">{m.text}</p>
            </div>
          ))
        )}
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="mb-2.5 flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/15 px-3 py-2 text-xs text-rose-200"
        >
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="mb-2 flex flex-wrap gap-1.5">
        {QUICK_CHEERS.map((cheer) => (
          <button
            key={cheer}
            type="button"
            disabled={sending}
            onClick={() => void submitMessage(cheer)}
            className="rounded-full border border-slate-700 bg-slate-800/70 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-emerald-500/50 hover:text-white"
          >
            {cheer}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <label htmlFor="fan-chat-input" className="sr-only">
          Send a fan chat message
        </label>
        <input
          id="fan-chat-input"
          type="text"
          maxLength={300}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={user ? 'Cheer on the match...' : 'Sign in to join fan chat...'}
          className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
        />
        <button
          type="submit"
          disabled={sending || (Boolean(user) && !text.trim())}
          aria-label="Send message"
          className="inline-flex items-center justify-center rounded-xl bg-emerald-500 px-3 py-2 text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}
