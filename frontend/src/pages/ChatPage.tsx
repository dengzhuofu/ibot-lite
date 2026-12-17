import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import { api, streamChatCompletion, type ChatMessageItem } from '@/api/client';
import { ChatNavbar } from '@/components/chat/ChatNavbar';
import { ChatTelemetryBar } from '@/components/chat/ChatTelemetryBar';
import { MessageInput, type AttachmentItem } from '@/components/chat/MessageInput';
import { Messages } from '@/components/chat/Messages';
import { Placeholder } from '@/components/chat/Placeholder';
import { SplitChatPane } from '@/components/chat/SplitChatPane';
import { useAuthStore } from '@/stores/auth';
import { useChatStore } from '@/stores/chat';
import { useUiStore } from '@/stores/ui';

export function ChatPage() {
  const { chatId: routeChatId } = useParams<{ chatId?: string }>();
  const navigate = useNavigate();

  const {
    selectedModelId,
    activeChatId,
    messages,
    selectChat,
    newChat,
    setMessages,
    setActiveChatMeta,
    refreshChats,
  } = useChatStore();
  const { config } = useAuthStore();
  const { temporaryChat, setTemporaryChat, locale, t } = useUiStore();
  const isZh = locale === 'zh-CN';
  const showTelemetry = config?.features?.chat_telemetry !== false;

  const [prompt, setPrompt] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [compactedNotice, setCompactedNotice] = useState(false);
  const [webSearch, setWebSearch] = useState(false);
  const [webEngine, setWebEngine] = useState<'tavily' | 'searxng'>('tavily');
  const [selectedKbIds, setSelectedKbIds] = useState<string[]>([]);
  const [selectedSkillIds, setSelectedSkillIds] = useState<string[]>([]);
  const [selectedToolIds, setSelectedToolIds] = useState<string[]>([]);
  const [selectedMcpIds, setSelectedMcpIds] = useState<string[]>([]);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [scrolledUp, setScrolledUp] = useState(false);
  const [splitMode, setSplitMode] = useState<'none' | 'right' | 'down'>('none');
  const [splitKey, setSplitKey] = useState(0);
  const [splitRatio, setSplitRatio] = useState(50);

  const abortRef = useRef<AbortController | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  // Split pane keyboard shortcuts: Ctrl+D (Split Right), Ctrl+Shift+D (Split Down)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        if (e.shiftKey) {
          setSplitMode('down');
        } else {
          setSplitMode('right');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const startSplitResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;
    const onMove = (ev: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      const pct =
        splitMode === 'right'
          ? ((ev.clientX - rect.left) / rect.width) * 100
          : ((ev.clientY - rect.top) / rect.height) * 100;
      setSplitRatio(Math.min(75, Math.max(25, pct)));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  useEffect(() => {
    if (routeChatId) {
      if (routeChatId !== activeChatId) {
        selectChat(routeChatId).catch(() => {
          toast.error('Conversation not found');
          navigate('/', { replace: true });
        });
      }
    } else if (activeChatId && !streaming) {
      newChat();
    }
  }, [routeChatId, activeChatId, streaming, selectChat, newChat, navigate]);

  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    scrollEndRef.current?.scrollIntoView({ behavior });
  };

  useEffect(() => {
    if (!scrolledUp) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, streaming]);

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

  const toggleId = (setter: React.Dispatch<React.SetStateAction<string[]>>, id: string) => {
    setter((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const sendPrompt = async (textOverride?: string, parentIdOverride?: string | null) => {
    const textToSend = (textOverride ?? prompt).trim();
    if (!textToSend && attachments.length === 0) return;
    if (streaming) return;

    if (!textOverride) {
      setPrompt('');
    }
    setCompactedNotice(false);

    const tempUserId = `u-${Date.now()}`;
    const tempAssistantId = `a-${Date.now()}`;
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
    let resolvedChatId = activeChatId;
    let realAssistantId = tempAssistantId;

    try {
      for await (const ev of streamChatCompletion(
        {
          chat_id: temporaryChat ? null : activeChatId,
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
          if (ev.compacted) setCompactedNotice(true);
          if (ev.chat_id) {
            setActiveChatMeta(ev.chat_id, ev.title);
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
          if (ev.chat_id && ev.title) {
            setActiveChatMeta(ev.chat_id, ev.title);
          }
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
        if (!routeChatId) {
          navigate(`/c/${resolvedChatId}`, { replace: true });
        }
      }
    }
  };

  const stopGeneration = () => {
    abortRef.current?.abort();
    setStreaming(false);
  };

  const handleFeedback = async (msg: ChatMessageItem, val: number) => {
    if (!activeChatId) return;
    const next = msg.feedback === val ? null : val;
    try {
      await api.setFeedback(activeChatId, msg.id, next);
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
    onStop: stopGeneration,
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
    <div
      data-chat-chrome=""
      className="relative flex h-full min-h-0 w-full flex-col bg-gray-50 dark:bg-gray-950"
    >
      <ChatNavbar
        messages={messages}
        onSaveTempChat={async () => {
          setTemporaryChat(false);
          toast.success(t('chat.persistentMode'));
        }}
        onResetNewChat={() => {
          newChat();
          navigate('/');
        }}
        splitMode={splitMode}
        onSplitRight={() => setSplitMode('right')}
        onSplitDown={() => setSplitMode('down')}
        onReplaceWithNew={() => {
          if (splitMode !== 'none') {
            setSplitKey((k) => k + 1);
          } else {
            newChat();
            navigate('/');
          }
        }}
        onCloseSplit={() => setSplitMode('none')}
      />

      <div
        ref={splitContainerRef}
        className={`relative z-10 flex min-h-0 flex-auto overflow-hidden border-t border-black/[0.045] bg-white md:rounded-tl-2xl md:border-l dark:border-white/[0.06] dark:bg-gray-900 ${
          splitMode === 'down' ? 'flex-col' : 'flex-row'
        }`}
      >
        <div
          id="chat-pane"
          style={
            splitMode === 'right'
              ? { width: `${splitRatio}%`, flex: 'none' }
              : splitMode === 'down'
                ? { height: `${splitRatio}%`, flex: 'none' }
                : undefined
          }
          className="relative flex min-h-0 min-w-0 flex-auto flex-col overflow-hidden"
        >
        {messages.length === 0 ? (
          <div className="flex-1 overflow-y-auto">
            <Placeholder {...composerProps} />
          </div>
        ) : (
          <>
            <div
              id="messages-container"
              ref={scrollContainerRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                setScrolledUp(el.scrollHeight - el.scrollTop - el.clientHeight > 60);
              }}
              className="scrollbar-hidden flex-auto overflow-y-auto"
            >
              {compactedNotice && (
                <div className="mx-auto mt-3 w-fit rounded-full bg-[#0e385f]/[0.08] px-3 py-1 text-xs text-[#0e385f] dark:bg-[#2a689e]/20 dark:text-[#84bdf0]">
                  {t('chat.compactedBadge')}
                </div>
              )}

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
                    onClick={() => scrollToBottom('smooth')}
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

        {splitMode !== 'none' && (
          <>
            <div
              onPointerDown={startSplitResize}
              role="separator"
              aria-orientation={splitMode === 'right' ? 'vertical' : 'horizontal'}
              className={`shrink-0 bg-black/[0.06] transition-colors hover:bg-[#0e385f]/35 dark:bg-white/[0.08] dark:hover:bg-[#2a689e]/60 ${
                splitMode === 'right' ? 'w-1 cursor-col-resize' : 'h-1 cursor-row-resize'
              }`}
            />
            <SplitChatPane
              key={splitKey}
              mode={splitMode}
              onToggleMode={() => setSplitMode((m) => (m === 'right' ? 'down' : 'right'))}
              onClose={() => setSplitMode('none')}
            />
          </>
        )}
      </div>
    </div>
  );
}
