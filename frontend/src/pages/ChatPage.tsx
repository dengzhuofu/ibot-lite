import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import { api, streamChatCompletion, type ChatMessageItem } from '@/api/client';
import { ChatNavbar } from '@/components/chat/ChatNavbar';
import { ChatTelemetryBar } from '@/components/chat/ChatTelemetryBar';
import { FilePreviewPanel } from '@/components/chat/FilePreviewPanel';
import { MessageInput, type AttachmentItem } from '@/components/chat/MessageInput';
import { Messages } from '@/components/chat/Messages';
import { Placeholder } from '@/components/chat/Placeholder';
import { clearSplitPaneSnapshot, SplitChatPane } from '@/components/chat/SplitChatPane';
import { useAuthStore } from '@/stores/auth';
import { useChatStore } from '@/stores/chat';
import { useUiStore } from '@/stores/ui';

type SplitDirection = 'right' | 'down';
type SplitNode =
  | { type: 'leaf'; id: string; isPrimary?: boolean }
  | {
      type: 'split';
      id: string;
      direction: SplitDirection;
      ratio: number;
      first: SplitNode;
      second: SplitNode;
    };

function countLeaves(node: SplitNode): number {
  return node.type === 'leaf' ? 1 : countLeaves(node.first) + countLeaves(node.second);
}

function findFirstLeafId(node: SplitNode): string {
  return node.type === 'leaf' ? node.id : findFirstLeafId(node.first);
}

function hasLeaf(node: SplitNode, id: string): boolean {
  if (node.type === 'leaf') return node.id === id;
  return hasLeaf(node.first, id) || hasLeaf(node.second, id);
}

function splitLeafNode(
  node: SplitNode,
  targetLeafId: string,
  direction: SplitDirection,
  newLeafId: string,
  splitId: string
): SplitNode {
  if (node.type === 'leaf') {
    if (node.id !== targetLeafId) return node;
    return {
      type: 'split',
      id: splitId,
      direction,
      ratio: 50,
      first: node,
      second: { type: 'leaf', id: newLeafId },
    };
  }
  return {
    ...node,
    first: splitLeafNode(node.first, targetLeafId, direction, newLeafId, splitId),
    second: splitLeafNode(node.second, targetLeafId, direction, newLeafId, splitId),
  };
}

function closeLeafNode(node: SplitNode, targetLeafId: string): SplitNode | null {
  if (node.type === 'leaf') {
    return node.id === targetLeafId ? null : node;
  }
  const nextFirst = closeLeafNode(node.first, targetLeafId);
  const nextSecond = closeLeafNode(node.second, targetLeafId);
  if (!nextFirst && !nextSecond) return null;
  if (!nextFirst) return nextSecond;
  if (!nextSecond) return nextFirst;
  return { ...node, first: nextFirst, second: nextSecond };
}

function updateSplitRatio(node: SplitNode, splitId: string, ratio: number): SplitNode {
  if (node.type === 'leaf') return node;
  if (node.id === splitId) return { ...node, ratio };
  return {
    ...node,
    first: updateSplitRatio(node.first, splitId, ratio),
    second: updateSplitRatio(node.second, splitId, ratio),
  };
}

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
    previewTarget,
    closePreview,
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
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [scrolledUp, setScrolledUp] = useState(false);
  const [layoutTree, setLayoutTree] = useState<SplitNode>({
    type: 'leaf',
    id: 'primary',
    isPrimary: true,
  });
  const [focusedPaneId, setFocusedPaneId] = useState<string>('primary');

  const abortRef = useRef<AbortController | null>(null);
  const dragCounterRef = useRef(0);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const paneCounterRef = useRef(1);

  const leafCount = countLeaves(layoutTree);

  const handleSplitLeaf = (targetLeafId: string, direction: SplitDirection) => {
    const seq = paneCounterRef.current++;
    const newLeafId = `pane-${seq}-${Date.now()}`;
    const splitId = `split-${seq}-${Date.now()}`;
    setLayoutTree((prev) => {
      const effectiveTarget = hasLeaf(prev, targetLeafId) ? targetLeafId : findFirstLeafId(prev);
      return splitLeafNode(prev, effectiveTarget, direction, newLeafId, splitId);
    });
    setFocusedPaneId(newLeafId);
  };

  const handleCloseLeaf = (targetLeafId: string) => {
    clearSplitPaneSnapshot(targetLeafId);
    setLayoutTree((prev) => {
      if (countLeaves(prev) <= 1) return prev;
      const next = closeLeafNode(prev, targetLeafId);
      if (!next) return { type: 'leaf', id: 'primary', isPrimary: true };
      if (focusedPaneId === targetLeafId) {
        setFocusedPaneId(findFirstLeafId(next));
      }
      return next;
    });
  };

  // Split pane keyboard shortcuts: Ctrl+D (Split Right), Ctrl+Shift+D (Split Down) on focused pane
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        handleSplitLeaf(focusedPaneId, e.shiftKey ? 'down' : 'right');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [focusedPaneId]);

  const startSplitResize = (
    splitId: string,
    direction: SplitDirection,
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    e.preventDefault();
    const container = e.currentTarget.parentElement;
    if (!container) return;
    const onMove = (ev: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      const pct =
        direction === 'right'
          ? ((ev.clientX - rect.left) / rect.width) * 100
          : ((ev.clientY - rect.top) / rect.height) * 100;
      const clamped = Math.min(82, Math.max(18, pct));
      setLayoutTree((prev) => updateSplitRatio(prev, splitId, clamped));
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
    const historySnapshot = messages.map((m) => ({
      role: m.role,
      content: m.content,
      ...(m.attachments && m.attachments.length > 0 ? { attachments: m.attachments } : {}),
    }));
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
            prev.map((m) => {
              if (m.id !== realAssistantId) return m;
              const nextReasoning = (m.reasoning || '') + ev.content;
              if (!ev.id) {
                return { ...m, reasoning: nextReasoning };
              }
              const existing = m.status_history || [];
              const idx = existing.findIndex((s) => s.id === ev.id);
              const nextHistory =
                idx >= 0
                  ? existing.map((s, i) =>
                      i === idx ? { ...s, content: (s.content || '') + ev.content } : s
                    )
                  : [
                      ...existing,
                      {
                        id: ev.id,
                        action: 'thinking',
                        step: ev.step,
                        description: '思考过程',
                        content: ev.content,
                        done: false,
                      },
                    ];
              return { ...m, reasoning: nextReasoning, status_history: nextHistory };
            })
          );
        } else if (ev.type === 'status') {
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== realAssistantId) return m;
              const existing = m.status_history || [];
              const sid = ev.status.id;
              if (sid) {
                const idx = existing.findIndex((s) => s.id === sid);
                if (idx >= 0) {
                  return {
                    ...m,
                    status_history: existing.map((s, i) => (i === idx ? ev.status : s)),
                  };
                }
              }
              return { ...m, status_history: [...existing, ev.status] };
            })
          );
        } else if (ev.type === 'sources') {
          setMessages((prev) =>
            prev.map((m) => (m.id === realAssistantId ? { ...m, sources: ev.sources } : m))
          );
        } else if (ev.type === 'tool_call') {
          setMessages((prev) =>
            prev.map((m) => {
              if (m.id !== realAssistantId) return m;
              const existing = m.tool_calls || [];
              const idx = existing.findIndex((t) => t.id === ev.tool_call.id);
              const nextCalls =
                idx >= 0
                  ? existing.map((t, i) => (i === idx ? { ...t, ...ev.tool_call } : t))
                  : [...existing, ev.tool_call];
              return { ...m, tool_calls: nextCalls };
            })
          );
        } else if (ev.type === 'files') {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === realAssistantId
                ? { ...m, attachments: ev.files }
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
                ? {
                    ...m,
                    done: true,
                    usage: ev.usage || m.usage,
                    sources: ev.sources || m.sources,
                    tool_calls:
                      ev.tool_calls && ev.tool_calls.length > 0 ? ev.tool_calls : m.tool_calls,
                    status_history:
                      ev.status_history && ev.status_history.length > 0
                        ? ev.status_history
                        : m.status_history,
                    attachments:
                      ev.attachments && ev.attachments.length > 0 ? ev.attachments : m.attachments,
                  }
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
    isDraggingFiles: draggingFiles,
  };

  const renderPrimaryPane = (leafId: string) => (
    <div
      key={leafId}
      data-chat-chrome=""
      onMouseDown={() => setFocusedPaneId(leafId)}
      className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-gray-50 dark:bg-gray-950"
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
        splitMode={leafCount > 1 ? 'right' : 'none'}
        onSplitRight={() => handleSplitLeaf(leafId, 'right')}
        onSplitDown={() => handleSplitLeaf(leafId, 'down')}
        onReplaceWithNew={() => {
          newChat();
          navigate('/');
        }}
        onCloseSplit={() => handleCloseLeaf(leafId)}
      />

      <div
        id="chat-pane"
        onDragEnter={(e) => {
          if (!Array.from(e.dataTransfer.types || []).includes('Files')) return;
          e.preventDefault();
          dragCounterRef.current += 1;
          setDraggingFiles(true);
        }}
        onDragOver={(e) => {
          if (!Array.from(e.dataTransfer.types || []).includes('Files')) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }}
        onDragLeave={(e) => {
          if (!Array.from(e.dataTransfer.types || []).includes('Files')) return;
          e.preventDefault();
          dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
          if (dragCounterRef.current === 0) setDraggingFiles(false);
        }}
        onDrop={(e) => {
          if (!Array.from(e.dataTransfer.types || []).includes('Files')) return;
          e.preventDefault();
          dragCounterRef.current = 0;
          setDraggingFiles(false);
          if (e.dataTransfer.files?.length) {
            void handleUploadFiles(e.dataTransfer.files);
          }
        }}
        className="relative z-10 flex min-h-0 flex-auto flex-col overflow-hidden border-t border-black/[0.045] bg-white md:rounded-tl-2xl md:border-l dark:border-white/[0.06] dark:bg-gray-900"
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
    </div>
  );

  const renderSplitNode = (node: SplitNode): React.ReactNode => {
    if (node.type === 'leaf') {
      if (node.isPrimary) return renderPrimaryPane(node.id);
      return (
        <SplitChatPane
          key={node.id}
          paneId={node.id}
          showClose={leafCount > 1}
          onFocus={() => setFocusedPaneId(node.id)}
          onSplitRight={() => handleSplitLeaf(node.id, 'right')}
          onSplitDown={() => handleSplitLeaf(node.id, 'down')}
          onClose={() => handleCloseLeaf(node.id)}
        />
      );
    }

    const isHorizontal = node.direction === 'right';
    return (
      <div
        key={node.id}
        className={`flex h-full min-h-0 min-w-0 flex-1 overflow-hidden ${
          isHorizontal ? 'flex-row' : 'flex-col'
        }`}
      >
        <div
          style={
            isHorizontal
              ? { width: `${node.ratio}%`, flex: 'none' }
              : { height: `${node.ratio}%`, flex: 'none' }
          }
          className="flex min-h-0 min-w-0 overflow-hidden"
        >
          {renderSplitNode(node.first)}
        </div>
        <div
          onPointerDown={(e) => startSplitResize(node.id, node.direction, e)}
          role="separator"
          aria-orientation={isHorizontal ? 'vertical' : 'horizontal'}
          className={`shrink-0 bg-black/[0.06] transition-colors hover:bg-[#0e385f]/35 dark:bg-white/[0.08] dark:hover:bg-[#2a689e]/60 ${
            isHorizontal ? 'w-px cursor-col-resize' : 'h-px cursor-row-resize'
          }`}
        />
        <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
          {renderSplitNode(node.second)}
        </div>
      </div>
    );
  };

  const [previewWidthPct, setPreviewWidthPct] = useState(46);

  const startPreviewResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const container = e.currentTarget.parentElement;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const onMove = (ev: PointerEvent) => {
      const rightPx = rect.right - ev.clientX;
      const pct = Math.max(26, Math.min(70, (rightPx / rect.width) * 100));
      setPreviewWidthPct(pct);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      data-chat-chrome=""
      className="relative flex h-full min-h-0 w-full overflow-hidden bg-gray-50 dark:bg-gray-950"
    >
      <div className="flex h-full min-h-0 min-w-0 flex-1 overflow-hidden">
        {renderSplitNode(layoutTree)}
      </div>

      {previewTarget && (
        <>
          <div
            onPointerDown={startPreviewResize}
            role="separator"
            aria-orientation="vertical"
            className="w-1 shrink-0 cursor-col-resize bg-black/[0.06] transition-colors hover:bg-[#0e385f]/40 dark:bg-white/[0.08] dark:hover:bg-[#2a689e]/60"
          />
          <div
            style={{ width: `${previewWidthPct}%` }}
            className="flex h-full min-h-0 min-w-[320px] shrink-0 overflow-hidden border-l border-black/[0.05] dark:border-white/[0.07]"
          >
            <FilePreviewPanel
              target={previewTarget}
              isZh={isZh}
              onClose={closePreview}
            />
          </div>
        </>
      )}
    </div>
  );
}
