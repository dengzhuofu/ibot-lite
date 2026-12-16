import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Hash, Plus, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { api, type ChannelMessageItem } from '@/api/client';
import { MarkdownContent } from '@/components/chat/MarkdownContent';
import { Modal } from '@/components/ui/Modal';
import { PrimaryPillButton, SecondaryPillButton } from '@/components/ui/SettingPrimitives';
import { useChatStore } from '@/stores/chat';

export function ChannelsPage() {
  const { channelId } = useParams<{ channelId?: string }>();
  const navigate = useNavigate();
  const { channels, selectedModelId, loadWorkspaceMeta } = useChatStore();

  const activeId = channelId || channels[0]?.id || '';
  const activeChannel = channels.find((c) => c.id === activeId);

  const [messages, setMessages] = useState<ChannelMessageItem[]>([]);
  const [content, setContent] = useState('');
  const [invokeAi, setInvokeAi] = useState(false);
  const [sending, setSending] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!activeId) return;
    api.listChannelMessages(activeId).then(setMessages).catch(() => {});

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/api/v1/channels/${activeId}/ws`);
    ws.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data.type === 'message' && data.message) {
          setMessages((prev) =>
            prev.some((m) => m.id === data.message.id) ? prev : [...prev, data.message]
          );
        }
      } catch {
        // ignore
      }
    };
    return () => ws.close();
  }, [activeId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeId || !content.trim() || sending) return;
    setSending(true);
    try {
      const res = await api.postChannelMessage(activeId, {
        content: content.trim(),
        model_id: selectedModelId,
        invoke_ai: invokeAi,
      });
      setContent('');
      setMessages((prev) => {
        const next = prev.some((m) => m.id === res.message.id) ? [...prev] : [...prev, res.message];
        if (res.ai_reply && !next.some((m) => m.id === res.ai_reply!.id)) {
          next.push(res.ai_reply);
        }
        return next;
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-white dark:bg-gray-900">
      {/* Channel Navbar */}
      <nav className="flex h-12 shrink-0 items-center justify-between border-b border-black/[0.05] px-5 dark:border-white/[0.06]">
        <div className="flex min-w-0 items-center gap-2">
          <Hash className="size-4 shrink-0 text-gray-400" />
          <h1 className="truncate text-[15px] font-normal text-gray-900 dark:text-white">
            {activeChannel?.name || 'general'}
          </h1>
          {activeChannel?.description && (
            <span className="hidden truncate text-xs text-gray-400 sm:inline">
              · {activeChannel.description}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-300">
            <span className="size-1.5 rounded-full bg-emerald-500" />
            <span>Live</span>
          </span>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            title="New Channel"
            className="flex size-7 items-center justify-center rounded-lg text-gray-500 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
          >
            <Plus className="size-4" />
          </button>
        </div>
      </nav>

      {/* Message Stream */}
      <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
        {messages.length === 0 && (
          <div className="py-16 text-center text-xs text-gray-400">
            No messages in #{activeChannel?.name || 'general'} yet. Use @ibot to summon AI.
          </div>
        )}

        {messages.map((m) => (
          <div
            key={m.id}
            className="group flex items-start gap-3 rounded-xl px-2 py-1.5 transition hover:bg-gray-50/70 dark:hover:bg-white/[0.02]"
          >
            {m.is_ai ? (
              <img
                src="/ibot-avatar.png"
                alt="iBot"
                className="size-7 shrink-0 rounded-full ring-1 ring-[#0E385F]/15"
              />
            ) : (
              <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#0e385f] text-xs font-medium text-white dark:bg-[#2a689e]">
                {m.author_name.slice(0, 1).toUpperCase()}
              </div>
            )}

            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="text-[13px] font-medium text-gray-900 dark:text-white">
                  {m.author_name}
                </span>
                <span className="text-[11px] text-gray-400">
                  {new Date(m.created_at * 1000).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
              <div className="markdown-prose mt-0.5 text-[14px]">
                <MarkdownContent content={m.content} />
              </div>

              <div className="mt-1.5 flex flex-wrap items-center gap-1">
                {Object.entries(m.reactions || {}).map(([emoji, uids]) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={async () => {
                      const res = await api.reactChannelMessage(activeId, m.id, emoji);
                      setMessages((prev) =>
                        prev.map((x) => (x.id === m.id ? { ...x, reactions: res.reactions } : x))
                      );
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-black/[0.04] px-2 py-0.5 text-xs hover:bg-black/[0.08] dark:bg-white/[0.07]"
                  >
                    <span>{emoji}</span>
                    <span>{uids.length}</span>
                  </button>
                ))}
                {['👍', '❤️', '🎉'].map((emo) => (
                  <button
                    key={emo}
                    type="button"
                    onClick={async () => {
                      const res = await api.reactChannelMessage(activeId, m.id, emo);
                      setMessages((prev) =>
                        prev.map((x) => (x.id === m.id ? { ...x, reactions: res.reactions } : x))
                      );
                    }}
                    className="rounded-full px-1.5 py-0.5 text-xs opacity-0 transition group-hover:opacity-60 hover:!opacity-100"
                  >
                    {emo}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>

      {/* Porcelain Composer matching MessageInput */}
      <form onSubmit={handleSend} className="px-4 pb-4 pt-1">
        <div className="mx-auto flex max-w-[54rem] items-center gap-2 rounded-[1.625rem] border border-black/[0.08] bg-white px-3.5 py-2 shadow-xs dark:border-white/[0.09] dark:bg-gray-850">
          <button
            type="button"
            onClick={() => setInvokeAi((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs transition ${
              invokeAi
                ? 'bg-[#0e385f]/[0.1] text-[#0e385f] dark:bg-[#2a689e]/25 dark:text-[#84bdf0]'
                : 'bg-black/[0.04] text-gray-500 hover:text-gray-800 dark:bg-white/[0.07]'
            }`}
          >
            <Sparkles className="size-3" />
            <span>@iBot</span>
          </button>

          <input
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder={`Message #${activeChannel?.name || 'general'} (or type @ibot)`}
            className="min-w-0 flex-1 bg-transparent text-[0.9375rem] outline-none placeholder:text-gray-400"
          />

          <button
            type="submit"
            disabled={!content.trim() || sending}
            className={`flex size-8 items-center justify-center rounded-full transition ${
              content.trim()
                ? 'text-[#124A7E] hover:text-[#0E3B66] dark:text-[#2a689e]'
                : 'text-gray-200 dark:text-gray-700'
            }`}
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" className="size-7">
              <circle cx="12" cy="12" r="11" fill="currentColor" />
              <path
                d="M5.9 15.6 C5.3 16.7 6.4 17.8 7.5 17.2 L10.6 14.3 C11.4 13.55 12.6 13.55 13.4 14.3 L16.5 17.2 C17.6 17.8 18.7 16.7 18.1 15.6 L13.1 7.9 C12.6 7.1 11.4 7.1 10.9 7.9 Z"
                fill="white"
              />
            </svg>
          </button>
        </div>
      </form>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Channel"
        maxWidthClass="max-w-md"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!newName.trim()) return;
            const ch = await api.createChannel({ name: newName.trim(), description: newDesc.trim() });
            setNewName('');
            setNewDesc('');
            setCreateOpen(false);
            await loadWorkspaceMeta();
            navigate(`/channels/${ch.id}`);
          }}
          className="space-y-3 py-1"
        >
          <input
            required
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Channel Name"
            className="h-9 w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-sm outline-none"
          />
          <input
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder="Description (optional)"
            className="h-9 w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-sm outline-none"
          />
          <div className="flex justify-end gap-2 pt-2">
            <SecondaryPillButton type="button" onClick={() => setCreateOpen(false)}>
              Cancel
            </SecondaryPillButton>
            <PrimaryPillButton type="submit">Create</PrimaryPillButton>
          </div>
        </form>
      </Modal>
    </div>
  );
}
