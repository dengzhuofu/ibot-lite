import { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  ChevronDown,
  Columns2,
  Plus,
  Rows2,
  Square,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { api, streamChatCompletion, type ChatMessageItem } from '@/api/client';
import { ChatTelemetryBar } from '@/components/chat/ChatTelemetryBar';
import { Messages } from '@/components/chat/Messages';
import { PillSelect } from '@/components/ui/SettingPrimitives';
import { useAuthStore } from '@/stores/auth';
import { useChatStore } from '@/stores/chat';
import { useUiStore } from '@/stores/ui';

interface SplitChatPaneProps {
  mode: 'right' | 'down';
  onToggleMode: () => void;
  onClose: () => void;
}

export function SplitChatPane({ mode, onToggleMode, onClose }: SplitChatPaneProps) {
  const { config } = useAuthStore();
  const { models, chats, selectedModelId, refreshChats } = useChatStore();
  const { locale, t } = useUiStore();
  const isZh = locale === 'zh-CN';
  const showTelemetry = config?.features?.chat_telemetry !== false;

  const [paneChatId, setPaneChatId] = useState<string | null>(null);
  const [paneModelId, setPaneModelId] = useState<string>(selectedModelId || models[0]?.id || 'default');
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [prompt, setPrompt] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [scrolledUp, setScrolledUp] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!scrolledUp) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, streaming]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [prompt]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const loadExistingChat = async (id: string) => {
    if (!id) {
      setPaneChatId(null);
      setMessages([]);
      return;
    }
    try {
      const detail = await api.getChat(id);
      setPaneChatId(detail.id);
      setMessages(detail.messages || []);
      if (detail.model_id) setPaneModelId(detail.model_id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const sendPrompt = async (textOverride?: string, parentIdOverride?: string | null) => {
    const textToSend = (textOverride ?? prompt).trim();
    if (!textToSend || streaming) return;
    if (!textOverride) setPrompt('');

    const tempUserId = `su-${Date.now()}`;
    const tempAssistantId = `sa-${Date.now()}`;
    const userBubble: ChatMessageItem = {
      id: tempUserId,
      parent_id: parentIdOverride ?? messages[messages.length - 1]?.id ?? null,
      role: 'user',
      content: textToSend,
      done: true,
      created_at: Math.floor(Date.now() / 1000),
    };
    const assistantBubble: ChatMessageItem = {
      id: tempAssistantId,
      parent_id: tempUserId,
      role: 'assistant',
      content: '',
      reasoning: '',
      model_id: paneModelId,
      sources: [],
      done: false,
      created_at: Math.floor(Date.now() / 1000),
    };

    setMessages((prev) => [...prev, userBubble, assistantBubble]);
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;
    let resolvedChatId = paneChatId;
    let realAssistantId = tempAssistantId;

    try {
      for await (const ev of streamChatCompletion(
        {
          chat_id: paneChatId,
          model_id: paneModelId,
          prompt: textToSend,
          parent_id: parentIdOverride ?? messages[messages.length - 1]?.id ?? null,
          temporary: false,
        },
        controller.signal
      )) {
        if (ev.type === 'meta') {
          resolvedChatId = ev.chat_id;
          realAssistantId = ev.assistant_message_id;
          if (ev.chat_id) setPaneChatId(ev.chat_id);
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id === tempUserId) return { ...m, id: ev.user_message_id };
              if (m.id === tempAssistantId)
                return { ...m, id: ev.assistant_message_id, sources: ev.sources || [] };
              return m;
            })
          );
        } else if (ev.type === 'delta') {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === realAssistantId ? { ...m, content: m.content + ev.content } : m
            )
          );
        } else if (ev.type === 'reasoning') {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === realAssistantId
                ? { ...m, reasoning: (m.reasoning || '') + ev.content }
                : m
            )
          );
        } else if (ev.type === 'usage') {
          setMessages((prev) =>
            prev.map((m) => (m.id === realAssistantId ? { ...m, usage: ev.usage } : m))
          );
        } else if (ev.type === 'error') {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === realAssistantId
                ? { ...m, content: m.content + `\n\n> Error: ${ev.message}`, done: true }
                : m
            )
          );
        } else if (ev.type === 'done') {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === realAssistantId
                ? { ...m, done: true, usage: ev.usage || m.usage, sources: ev.sources || m.sources }
                : m
            )
          );
        }
      }
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        toast.error(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setMessages((prev) =>
        prev.map((m) => (m.id === realAssistantId ? { ...m, done: true } : m))
      );
      setStreaming(false);
      abortRef.current = null;
      if (resolvedChatId) {
        await refreshChats();
      }
    }
  };

  const handleRegenerate = (assistantMsg: ChatMessageItem) => {
    const idx = messages.findIndex((m) => m.id === assistantMsg.id);
    const parentUser = idx > 0 ? messages[idx - 1] : null;
    if (parentUser?.role === 'user') {
      sendPrompt(parentUser.content, parentUser.parent_id);
    }
  };

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-white dark:bg-gray-900">
      {/* Split Pane Header */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-black/[0.05] px-3 dark:border-white/[0.07]">
        <div className="flex min-w-0 items-center gap-1.5">
          <PillSelect
            variant="compact"
            value={paneChatId || ''}
            onChange={(val) => loadExistingChat(val)}
            options={[
              { value: '', label: isZh ? '新对话 (分屏)' : 'New Chat (Split)' },
              ...chats.slice(0, 30).map((c) => ({
                value: c.id,
                label: c.title || (isZh ? '新对话' : 'New Chat'),
              })),
            ]}
            className="max-w-[11rem]"
          />
          <PillSelect
            variant="compact"
            value={paneModelId}
            onChange={setPaneModelId}
            options={models.map((m) => ({ value: m.id, label: m.name }))}
            className="max-w-[10rem]"
          />
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            title={isZh ? '分屏内新建对话' : 'New chat in split'}
            onClick={() => {
              abortRef.current?.abort();
              setStreaming(false);
              setPaneChatId(null);
              setMessages([]);
              setPrompt('');
            }}
            className="flex size-7 items-center justify-center rounded-lg text-gray-500 transition hover:bg-black/[0.05] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <Plus className="size-3.5" />
          </button>
          <button
            type="button"
            title={
              mode === 'right'
                ? isZh
                  ? '切换为上下分屏'
                  : 'Switch to Split Down'
                : isZh
                  ? '切换为左右分屏'
                  : 'Switch to Split Right'
            }
            onClick={onToggleMode}
            className="flex size-7 items-center justify-center rounded-lg text-gray-500 transition hover:bg-black/[0.05] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            {mode === 'right' ? <Rows2 className="size-3.5" /> : <Columns2 className="size-3.5" />}
          </button>
          <button
            type="button"
            title={isZh ? '关闭分屏' : 'Close Split'}
            onClick={onClose}
            className="flex size-7 items-center justify-center rounded-lg text-gray-500 transition hover:bg-black/[0.05] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>

      {/* Messages area */}
      <div
        onScroll={(e) => {
          const el = e.currentTarget;
          setScrolledUp(el.scrollHeight - el.scrollTop - el.clientHeight > 60);
        }}
        className="scrollbar-hidden flex-1 overflow-y-auto"
      >
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-6 text-center">
            <img
              src="/ibot-avatar.png"
              alt=""
              className="size-9 rounded-full object-cover opacity-85"
              draggable={false}
            />
            <div className="mt-3 text-sm text-gray-700 dark:text-gray-200">
              {isZh ? '分屏对话已就绪' : 'Split chat ready'}
            </div>
            <p className="mt-1 max-w-xs text-xs text-gray-400 dark:text-gray-500">
              {isZh
                ? '可在此并行提问、对比不同模型输出，或从上方下拉框切换任意历史对话'
                : 'Chat side-by-side, compare models, or open an existing conversation above'}
            </p>
          </div>
        ) : (
          <>
            <Messages
              messages={messages}
              streaming={streaming}
              onRegenerate={handleRegenerate}
              onFeedback={() => {}}
            />
            <div ref={scrollEndRef} className="h-4" />
          </>
        )}
      </div>

      {/* Compact Composer + Scroll-to-Bottom */}
      <div className="relative z-10 px-3 pb-2.5 pt-1">
        {scrolledUp && (
          <div className="pointer-events-none absolute -top-10 inset-x-0 z-20 flex justify-center">
            <button
              type="button"
              onClick={() => scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' })}
              aria-label={isZh ? '回到底部' : 'Scroll to bottom'}
              className="pointer-events-auto flex size-7 items-center justify-center rounded-full bg-white/95 text-gray-600 shadow-[0_4px_12px_rgba(14,56,95,0.14)] ring-1 ring-black/[0.07] transition hover:text-gray-900 dark:bg-[#232327]/95 dark:text-gray-300 dark:ring-white/[0.1]"
            >
              <ChevronDown className="size-3.5" strokeWidth={2} />
            </button>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendPrompt();
          }}
          className="mx-auto flex w-full max-w-[44rem] items-end gap-2 rounded-2xl bg-black/[0.04] px-3 py-2 transition-colors focus-within:bg-black/[0.055] dark:bg-white/[0.06] dark:focus-within:bg-white/[0.08]"
        >
          <textarea
            ref={textareaRef}
            rows={1}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendPrompt();
              }
            }}
            placeholder={t('chat.placeholder')}
            className="max-h-36 min-h-[1.5rem] flex-1 resize-none bg-transparent text-sm leading-6 text-gray-900 outline-none placeholder:text-gray-400 dark:text-gray-100 dark:placeholder:text-gray-500"
          />
          {streaming ? (
            <button
              type="button"
              onClick={() => {
                abortRef.current?.abort();
                setStreaming(false);
              }}
              className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#0e385f] text-white transition hover:bg-[#0a2a47] dark:bg-[#2a689e]"
            >
              <Square className="size-3 fill-current" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!prompt.trim()}
              className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#0e385f] text-white transition hover:bg-[#0a2a47] disabled:opacity-35 dark:bg-[#2a689e]"
            >
              <ArrowUp className="size-3.5" strokeWidth={2.2} />
            </button>
          )}
        </form>

        {showTelemetry && messages.length > 0 && <ChatTelemetryBar messages={messages} />}
      </div>
    </div>
  );
}
