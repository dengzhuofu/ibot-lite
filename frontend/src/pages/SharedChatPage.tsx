import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, type ChatMessageItem } from '@/api/client';
import { MarkdownContent } from '@/components/chat/MarkdownContent';

export function SharedChatPage() {
  const { shareId } = useParams<{ shareId: string }>();
  const [title, setTitle] = useState('');
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!shareId) return;
    api
      .getSharedChat(shareId)
      .then((res) => {
        setTitle(res.title);
        setMessages(res.messages);
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [shareId]);

  return (
    <div className="min-h-dvh bg-white px-4 py-10 dark:bg-gray-950">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex items-center justify-between border-b border-black/[0.06] pb-4 dark:border-white/[0.08]">
          <div className="flex items-center gap-3">
            <img src="/ibot-avatar.png" alt="iBot" className="size-7 rounded-full" />
            <div>
              <h1 className="text-lg font-medium text-gray-900 dark:text-white">
                {title || 'Shared Conversation'}
              </h1>
              <p className="text-xs text-gray-400">iBot Read-Only Shared Snapshot</p>
            </div>
          </div>
        </div>

        {error ? (
          <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {error}
          </div>
        ) : (
          <div className="space-y-6">
            {messages.map((m) =>
              m.role === 'user' ? (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[80%] rounded-3xl bg-gray-100 px-4 py-2.5 text-sm text-gray-900 dark:bg-gray-800 dark:text-gray-100">
                    {m.content}
                  </div>
                </div>
              ) : (
                <div key={m.id} className="flex items-start gap-3">
                  <img src="/ibot-avatar.png" alt="iBot" className="mt-1 size-7 rounded-full" />
                  <div className="min-w-0 flex-1">
                    <MarkdownContent content={m.content} />
                  </div>
                </div>
              )
            )}
          </div>
        )}
      </div>
    </div>
  );
}
