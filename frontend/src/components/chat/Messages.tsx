import { useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  FileText,
  Globe,
  RotateCcw,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import type { ChatMessageItem } from '@/api/client';
import { MarkdownContent } from '@/components/chat/MarkdownContent';
import { useChatStore } from '@/stores/chat';
import { useUiStore } from '@/stores/ui';

interface MessagesProps {
  messages: ChatMessageItem[];
  streaming: boolean;
  onRegenerate: (assistantMsg: ChatMessageItem) => void;
  onFeedback: (assistantMsg: ChatMessageItem, val: number) => void;
}

export function Messages({ messages, streaming, onRegenerate, onFeedback }: MessagesProps) {
  const { models } = useChatStore();
  const { chatBubble, t } = useUiStore();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedReasoning, setExpandedReasoning] = useState<Record<string, boolean>>({});

  const handleCopy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="mx-auto max-w-[50rem] space-y-6 px-4 pt-6 pb-8 sm:px-6">
      {messages.map((msg) => {
        if (msg.role === 'user') {
          return (
            <div key={msg.id} className="group user-message flex w-full flex-col">
              {msg.attachments && msg.attachments.length > 0 && (
                <div
                  className={`mb-1.5 flex flex-wrap gap-1.5 ${
                    chatBubble ? 'justify-end' : 'justify-start'
                  }`}
                >
                  {msg.attachments.map((att, idx) => (
                    <span
                      key={att.id || idx}
                      className="inline-flex items-center gap-1 rounded-xl border border-black/[0.06] bg-gray-50 px-2.5 py-1 text-xs text-gray-600 dark:border-white/[0.08] dark:bg-gray-850 dark:text-gray-300"
                    >
                      <FileText className="size-3" />
                      <span>{att.filename}</span>
                    </span>
                  ))}
                </div>
              )}

              <div className={`flex w-full ${chatBubble ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={
                    chatBubble
                      ? 'max-w-[82%] rounded-[1.375rem] bg-gray-100/80 px-4 py-2.5 text-[0.90625rem] leading-6 text-gray-900 dark:bg-gray-850 dark:text-gray-100'
                      : 'w-full py-1 text-[0.90625rem] leading-6 text-gray-900 dark:text-gray-100'
                  }
                >
                  <div className="whitespace-pre-wrap">{msg.content}</div>
                </div>
              </div>

              <div
                className={`hover-reveal mt-1 flex items-center gap-2 text-[11px] text-gray-400 ${
                  chatBubble ? 'justify-end' : 'justify-start'
                }`}
              >
                {msg.created_at && (
                  <span className="tabular-nums">
                    {new Date(msg.created_at * 1000).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => handleCopy(msg.id, msg.content)}
                  className="rounded-md p-1 hover:bg-black/[0.05] hover:text-gray-700 dark:hover:bg-white/[0.08]"
                  title={t('chat.copy')}
                >
                  {copiedId === msg.id ? (
                    <Check className="size-3 text-emerald-500" />
                  ) : (
                    <Copy className="size-3" />
                  )}
                </button>
              </div>
            </div>
          );
        }

        const modelName =
          models.find((m) => m.id === msg.model_id)?.name || msg.model_id || 'iBot';
        const isGenerating = !msg.done;
        const reasoningOpen = expandedReasoning[msg.id] ?? isGenerating;

        return (
          <div key={msg.id} className="group flex w-full flex-col">
            {/* Avatar + Model Header */}
            <div className="mb-2 flex items-center gap-2.5">
              <div
                className={`ibot-avatar-badge relative flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-full ring-1 ring-[#0E385F]/15 shadow-[0_1px_2px_rgba(14,56,95,0.14)] transition-all dark:ring-white/20 ${
                  isGenerating ? 'ibot-avatar-thinking' : ''
                }`}
              >
                <img
                  src="/ibot-avatar.png"
                  alt="iBot"
                  className="size-full object-cover"
                  draggable={false}
                />
              </div>
              <span
                id="response-message-model-name"
                className="line-clamp-1 text-[0.9375rem] font-semibold tracking-tight text-gray-900 dark:text-gray-100"
              >
                {modelName}
              </span>
            </div>

            {/* Thinking / Reasoning Toggle */}
            {(isGenerating || Boolean(msg.reasoning)) && (
              <div className="mb-2 flex flex-col">
                <button
                  type="button"
                  onClick={() =>
                    setExpandedReasoning((prev) => ({
                      ...prev,
                      [msg.id]: !reasoningOpen,
                    }))
                  }
                  className="-ml-2 inline-flex w-fit items-center gap-1.5 rounded-lg px-2 py-1 text-[0.8125rem] font-normal text-gray-600 transition-colors hover:bg-black/[0.04] hover:text-gray-900 dark:text-gray-300 dark:hover:bg-white/[0.06] dark:hover:text-white"
                >
                  <span className={isGenerating ? 'shimmer' : ''}>
                    {isGenerating ? 'Thinking...' : 'Completed'}
                  </span>
                  {msg.reasoning && (
                    <ChevronDown
                      className={`size-3 text-gray-400 transition-transform ${
                        reasoningOpen ? 'rotate-180' : ''
                      }`}
                      strokeWidth={2.25}
                    />
                  )}
                </button>

                {reasoningOpen && msg.reasoning && (
                  <div className="mt-1 ml-1 border-l-2 border-black/[0.08] pl-3 text-[0.78125rem] leading-relaxed whitespace-pre-wrap text-gray-500 dark:border-white/[0.12] dark:text-gray-400">
                    {msg.reasoning}
                  </div>
                )}
              </div>
            )}

            {/* Answer Body */}
            {msg.content && (
              <div className="markdown-prose">
                <MarkdownContent content={msg.content} />
              </div>
            )}

            {/* Citations */}
            {msg.sources && msg.sources.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {msg.sources.map((src, idx) => (
                  <a
                    key={idx}
                    href={src.url || '#'}
                    target={src.url ? '_blank' : undefined}
                    rel="noreferrer"
                    title={src.snippet}
                    onClick={(e) => {
                      if (!src.url) e.preventDefault();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.04] px-2.5 py-1 text-[11px] text-gray-600 transition hover:bg-black/[0.08] dark:bg-white/[0.07] dark:text-gray-300"
                  >
                    {src.type === 'web' ? (
                      <Globe className="size-3 text-sky-500" />
                    ) : (
                      <FileText className="size-3 text-[#0e385f] dark:text-[#84bdf0]" />
                    )}
                    <span className="max-w-[180px] truncate">{src.title}</span>
                  </a>
                ))}
              </div>
            )}

            {/* Action Bar */}
            {msg.done && (
              <div className="mt-2 flex items-center gap-1 text-gray-400">
                <button
                  type="button"
                  onClick={() => handleCopy(msg.id, msg.content)}
                  title={t('chat.copy')}
                  className="rounded-lg p-1.5 transition hover:bg-black/[0.05] hover:text-gray-800 dark:hover:bg-white/[0.08] dark:hover:text-gray-200"
                >
                  {copiedId === msg.id ? (
                    <Check className="size-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onFeedback(msg, 1)}
                  className={`rounded-lg p-1.5 transition hover:bg-black/[0.05] dark:hover:bg-white/[0.08] ${
                    msg.feedback === 1 ? 'text-[#0e385f] dark:text-[#84bdf0]' : ''
                  }`}
                >
                  <ThumbsUp className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onFeedback(msg, -1)}
                  className={`rounded-lg p-1.5 transition hover:bg-black/[0.05] dark:hover:bg-white/[0.08] ${
                    msg.feedback === -1 ? 'text-red-500' : ''
                  }`}
                >
                  <ThumbsDown className="size-3.5" />
                </button>
                <button
                  type="button"
                  disabled={streaming}
                  onClick={() => onRegenerate(msg)}
                  title={t('chat.regenerate')}
                  className="rounded-lg p-1.5 transition hover:bg-black/[0.05] hover:text-gray-800 disabled:opacity-40 dark:hover:bg-white/[0.08]"
                >
                  <RotateCcw className="size-3.5" />
                </button>
                {msg.usage?.total_tokens ? (
                  <span className="ml-2 text-[11px] tabular-nums text-gray-400">
                    {msg.usage.total_tokens} tokens
                  </span>
                ) : null}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
