import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Columns2, Plus, Rows2, X } from 'lucide-react';
import { toast } from 'sonner';
import { api, streamChatCompletion, type ChatMessageItem } from '@/api/client';
import { ChatTelemetryBar } from '@/components/chat/ChatTelemetryBar';
import { MessageInput, type AttachmentItem } from '@/components/chat/MessageInput';
import { Messages } from '@/components/chat/Messages';
import { Placeholder } from '@/components/chat/Placeholder';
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
  const { selectedModelId, refreshChats } = useChatStore();
  const { temporaryChat, locale, t } = useUiStore();
  const isZh = locale === 'zh-CN';
  const showTelemetry = config?.features?.chat_telemetry !== false;

  const [paneChatId, setPaneChatId] = useState<string | null>(null);
  const [paneTitle, setPaneTitle] = useState('');
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [prompt, setPrompt] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [webSearch, setWebSearch] = useState(false);
  const [webEngine, setWebEngine] = useState<'tavily' | 'searxng'>('tavily');
  const [selectedKbIds, setSelectedKbIds] = useState<string[]>([]);
  const [selectedSkillIds, setSelectedSkillIds] = useState<string[]>([]);
  const [selectedToolIds, setSelectedToolIds] = useState<string[]>([]);
  const [selectedMcpIds, setSelectedMcpIds] = useState<string[]>([]);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [scrolledUp, setScrolledUp] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!scrolledUp) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, streaming]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const toggleId = (setter: React.Dispatch<React.SetStateAction<string[]>>, id: string) => {
    setter((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    for (const file of Array.from(files)) {
      try {
        const uploaded = await api.uploadFile(file);
        setAttachments((prev) => [
          ...prev,
          { id: uploaded.id, filename: uploaded.filename, size_bytes: uploaded.size_bytes },
        ]);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      }
    }
  };

  const sendPrompt = async (textOverride?: string, parentIdOverride?: string | null) => {
    const textToSend = (textOverride ?? prompt).trim();
    if (!textToSend && attachments.length === 0) return;
    if (streaming) return;
    if (!textOverride) setPrompt('');

    const tempUserId = `su-${Date.now()}`;
    const tempAssistantId = `sa-${Date.now()}`;
    const historySnapshot = messages.map((m) => ({ role: m.role, content: m.content }));
    const currentAttachments = [...attachments];

    const userBubble: ChatMessageItem = {
      id: tempUserId,
      parent_id: parentIdOverride ?? messages[messages.length - 1]?.id ?? null,
      role: 'user',
      content: textToSend,
      attachments: currentAttachments,
      done: true,
      created_at: Math.floor(Date.now() / 1000),
    };
    const assistantBubble: ChatMessageItem = {
      id: tempAssistantId,
      parent_id: tempUserId,
      role: 'assistant',
      content: '',
      reasoning: '',
      model_id: selectedModelId,
      sources: [],
      done: false,
      created_at: Math.floor(Date.now() / 1000),
    };

    setAttachments([]);
    setMessages((prev) => [...prev, userBubble, assistantBubble]);
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;
    let resolvedChatId = paneChatId;
    let realAssistantId = tempAssistantId;

    try {
      for await (const ev of streamChatCompletion(
        {
          chat_id: temporaryChat ? null : paneChatId,
          model_id: selectedModelId,
          prompt: textToSend,
          parent_id: parentIdOverride ?? messages[messages.length - 1]?.id ?? null,
          temporary: temporaryChat,
          web_search: webSearch,
          web_search_engine: webSearch ? webEngine : null,
          knowledge_ids: selectedKbIds,
          skill_ids: selectedSkillIds,
          tool_ids: selectedToolIds,
          mcp_server_ids: selectedMcpIds,
          attachments: currentAttachments,
          history_messages: temporaryChat ? historySnapshot : [],
        },
        controller.signal
      )) {
        if (ev.type === 'meta') {
          resolvedChatId = ev.chat_id;
          realAssistantId = ev.assistant_message_id;
          if (ev.chat_id) {
            setPaneChatId(ev.chat_id);
            setPaneTitle(ev.title);
          }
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
        } else if (ev.type === 'title') {
          if (ev.title) setPaneTitle(ev.title);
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
      if (resolvedChatId && !temporaryChat) {
        await refreshChats();
      }
    }
  };

  const handleFeedback = async (msg: ChatMessageItem, val: number) => {
    if (!paneChatId) return;
    const next = msg.feedback === val ? null : val;
    try {
      await api.setFeedback(paneChatId, msg.id, next);
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, feedback: next } : m)));
    } catch {
      // ignore
    }
  };

  const handleRegenerate = (assistantMsg: ChatMessageItem) => {
    const idx = messages.findIndex((m) => m.id === assistantMsg.id);
    const parentUser = idx > 0 ? messages[idx - 1] : null;
    if (parentUser?.role === 'user') {
      sendPrompt(parentUser.content, parentUser.parent_id);
    }
  };

  const composerProps = {
    prompt,
    setPrompt,
    streaming,
    onSubmit: () => sendPrompt(),
    onStop: () => {
      abortRef.current?.abort();
      setStreaming(false);
    },
    attachments,
    onUploadFiles: handleUploadFiles,
    onRemoveAttachment: (id: string) => setAttachments((p) => p.filter((x) => x.id !== id)),
    selectedKbIds,
    onToggleKb: (id: string) => toggleId(setSelectedKbIds, id),
    selectedSkillIds,
    onToggleSkill: (id: string) => toggleId(setSelectedSkillIds, id),
    selectedToolIds,
    onToggleTool: (id: string) => toggleId(setSelectedToolIds, id),
    selectedMcpIds,
    onToggleMcp: (id: string) => toggleId(setSelectedMcpIds, id),
    webSearch,
    onToggleWebSearch: () => setWebSearch((v) => !v),
    webEngine,
    onChangeWebEngine: setWebEngine,
  };

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-white dark:bg-gray-900">
      {/* Minimal Header matching ChatNavbar */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 px-4">
        <span className="min-w-0 truncate text-[13.5px] font-normal text-gray-900 dark:text-gray-100">
          {paneTitle || t('chat.newChat')}
        </span>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            title={isZh ? '新对话' : 'New Chat'}
            onClick={() => {
              abortRef.current?.abort();
              setStreaming(false);
              setPaneChatId(null);
              setPaneTitle('');
              setMessages([]);
              setPrompt('');
            }}
            className="flex size-7 items-center justify-center rounded-lg text-gray-400 transition hover:bg-black/[0.04] hover:text-gray-800 dark:hover:bg-white/[0.08] dark:hover:text-gray-100"
          >
            <Plus className="size-3.5" strokeWidth={1.6} />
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
            className="flex size-7 items-center justify-center rounded-lg text-gray-400 transition hover:bg-black/[0.04] hover:text-gray-800 dark:hover:bg-white/[0.08] dark:hover:text-gray-100"
          >
            {mode === 'right' ? (
              <Rows2 className="size-3.5" strokeWidth={1.6} />
            ) : (
              <Columns2 className="size-3.5" strokeWidth={1.6} />
            )}
          </button>
          <button
            type="button"
            title={isZh ? '关闭分屏' : 'Close Split'}
            onClick={onClose}
            className="flex size-7 items-center justify-center rounded-lg text-gray-400 transition hover:bg-black/[0.04] hover:text-gray-800 dark:hover:bg-white/[0.08] dark:hover:text-gray-100"
          >
            <X className="size-3.5" strokeWidth={1.6} />
          </button>
        </div>
      </div>

      {/* Exact same body as main ChatPage */}
      {messages.length === 0 ? (
        <div className="flex-1 overflow-y-auto">
          <Placeholder {...composerProps} />
        </div>
      ) : (
        <>
          <div
            onScroll={(e) => {
              const el = e.currentTarget;
              setScrolledUp(el.scrollHeight - el.scrollTop - el.clientHeight > 60);
            }}
            className="scrollbar-hidden flex-auto overflow-y-auto"
          >
            <Messages
              messages={messages}
              streaming={streaming}
              onRegenerate={handleRegenerate}
              onFeedback={handleFeedback}
            />
            <div ref={scrollEndRef} className="h-4" />
          </div>

          <div className="relative z-10 pb-2">
            <div
              aria-hidden="true"
              className={`chat-composer-fade transition-opacity duration-200 ${
                scrolledUp ? 'opacity-100' : 'opacity-0'
              }`}
            />
            {scrolledUp && (
              <div className="pointer-events-none absolute -top-11 inset-x-0 z-20 flex justify-center">
                <button
                  type="button"
                  onClick={() => scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' })}
                  aria-label={isZh ? '回到底部' : 'Scroll to bottom'}
                  title={isZh ? '回到底部' : 'Scroll to bottom'}
                  className="pointer-events-auto flex size-8 items-center justify-center rounded-full bg-white/95 text-gray-600 shadow-[0_4px_14px_rgba(14,56,95,0.14)] ring-1 ring-black/[0.07] backdrop-blur-sm transition hover:bg-gray-50 hover:text-gray-900 dark:bg-[#232327]/95 dark:text-gray-300 dark:ring-white/[0.1] dark:hover:bg-[#2c2c32] dark:hover:text-white"
                >
                  <ChevronDown className="size-4" strokeWidth={2} />
                </button>
              </div>
            )}
            <div className="relative z-10">
              <MessageInput {...composerProps} isEmptyStage={false} />
              {showTelemetry && <ChatTelemetryBar messages={messages} />}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
