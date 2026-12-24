import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { api, streamChatCompletion, type ChatMessageItem } from '@/api/client';
import { ChatPaneMenu } from '@/components/chat/ChatPaneMenu';
import { ChatTelemetryBar } from '@/components/chat/ChatTelemetryBar';
import { MessageInput, type AttachmentItem } from '@/components/chat/MessageInput';
import { Messages } from '@/components/chat/Messages';
import { useAuthStore } from '@/stores/auth';
import { useChatStore } from '@/stores/chat';
import { useUiStore } from '@/stores/ui';

interface PaneSnapshot {
  chatId: string | null;
  title: string;
  messages: ChatMessageItem[];
  prompt: string;
}

const paneSnapshotCache = new Map<string, PaneSnapshot>();

export function clearSplitPaneSnapshot(paneId: string) {
  paneSnapshotCache.delete(paneId);
}

interface SplitChatPaneProps {
  paneId: string;
  showClose?: boolean;
  onFocus?: () => void;
  onSplitRight: () => void;
  onSplitDown: () => void;
  onClose: () => void;
}

export function SplitChatPane({
  paneId,
  showClose = true,
  onFocus,
  onSplitRight,
  onSplitDown,
  onClose,
}: SplitChatPaneProps) {
  const { config } = useAuthStore();
  const { chats, folders, selectedModelId, refreshChats, updateChatTitle } = useChatStore();
  const { temporaryChat, locale, t } = useUiStore();
  const isZh = locale === 'zh-CN';
  const showTelemetry = config?.features?.chat_telemetry !== false;

  const cached = paneSnapshotCache.get(paneId);
  const [paneChatId, setPaneChatId] = useState<string | null>(cached?.chatId ?? null);
  const [paneTitle, setPaneTitle] = useState(cached?.title ?? '');
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');

  const [messages, setMessages] = useState<ChatMessageItem[]>(cached?.messages ?? []);
  const [prompt, setPrompt] = useState(cached?.prompt ?? '');
  const [streaming, setStreaming] = useState(false);
  const [webSearch, setWebSearch] = useState(false);
  const [webEngine, setWebEngine] = useState<'tavily' | 'searxng'>('tavily');
  const [selectedKbIds, setSelectedKbIds] = useState<string[]>([]);
  const [selectedSkillIds, setSelectedSkillIds] = useState<string[]>([]);
  const [selectedToolIds, setSelectedToolIds] = useState<string[]>([]);
  const [selectedMcpIds, setSelectedMcpIds] = useState<string[]>([]);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [scrolledUp, setScrolledUp] = useState(false);
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyExpanded, setHistoryExpanded] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const dragCounterRef = useRef(0);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const currentChat = chats.find((c) => c.id === paneChatId);
  const folderName = currentChat?.folder_id
    ? folders.find((f) => f.id === currentChat.folder_id)?.name
    : null;

  const folderNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of folders) map.set(f.id, f.name);
    return map;
  }, [folders]);

  const filteredHistory = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    if (!q) return chats;
    return chats.filter((c) => {
      const fName = c.folder_id ? folderNameMap.get(c.folder_id) || '' : '';
      return (
        (c.title || '').toLowerCase().includes(q) ||
        fName.toLowerCase().includes(q) ||
        (c.model_id || '').toLowerCase().includes(q)
      );
    });
  }, [chats, historyQuery, folderNameMap]);

  const INITIAL_HISTORY_COUNT = 5;
  const visibleHistory =
    historyQuery.trim() || historyExpanded
      ? filteredHistory
      : filteredHistory.slice(0, INITIAL_HISTORY_COUNT);
  const hiddenHistoryCount = Math.max(0, filteredHistory.length - visibleHistory.length);

  const openHistoryChat = async (id: string) => {
    try {
      const detail = await api.getChat(id);
      setPaneChatId(detail.id);
      setPaneTitle(detail.title || '');
      setMessages(detail.messages || []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    if (!scrolledUp) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, streaming]);

  useEffect(() => {
    paneSnapshotCache.set(paneId, {
      chatId: paneChatId,
      title: paneTitle,
      messages,
      prompt,
    });
  }, [paneId, paneChatId, paneTitle, messages, prompt]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const resetPaneToNew = () => {
    abortRef.current?.abort();
    setStreaming(false);
    setPaneChatId(null);
    setPaneTitle('');
    setMessages([]);
    setPrompt('');
  };

  const commitTitleEdit = async () => {
    const next = titleDraft.trim();
    setEditingTitle(false);
    if (!paneChatId || !next || next === paneTitle) return;
    try {
      await api.updateChat(paneChatId, { title: next });
      setPaneTitle(next);
      await refreshChats();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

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
          if (ev.title) {
            setPaneTitle(ev.title);
            if (ev.chat_id) updateChatTitle(ev.chat_id, ev.title);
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
    isDraggingFiles: draggingFiles,
  };

  return (
    <div
      data-chat-chrome=""
      onMouseDown={onFocus}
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
      className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col bg-gray-50 dark:bg-gray-950"
    >
      {/* Symmetrical Top Bar matching ChatNavbar (folder / Title  ...  ⋮  ×) */}
      <nav
        data-chat-topbar=""
        className="sticky top-0 z-30 flex h-12 w-full shrink-0 items-center bg-gray-50 px-4 dark:bg-gray-950"
      >
        <div className="flex w-full min-w-0 items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center text-[13.5px] font-normal">
            {folderName && (
              <>
                <span className="shrink-0 text-gray-500 dark:text-gray-400">{folderName}</span>
                <span className="mx-2 shrink-0 select-none text-gray-300 dark:text-gray-600">/</span>
              </>
            )}
            {paneChatId && editingTitle ? (
              <input
                autoFocus
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitleEdit}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitTitleEdit();
                  if (e.key === 'Escape') setEditingTitle(false);
                }}
                className="min-w-0 flex-1 bg-transparent text-[13.5px] font-normal text-gray-800 outline-none dark:text-gray-200"
              />
            ) : (
              <h1
                onDoubleClick={() => {
                  if (!paneChatId) return;
                  setTitleDraft(paneTitle);
                  setEditingTitle(true);
                }}
                title={paneTitle || t('chat.newChat')}
                className="min-w-0 cursor-text truncate text-left text-[13.5px] font-normal text-gray-900 dark:text-gray-100"
              >
                {paneTitle || t('chat.newChat')}
              </h1>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <ChatPaneMenu
              hasChat={Boolean(paneChatId)}
              isPinned={Boolean(currentChat?.pinned)}
              isSplitActive={showClose}
              onRename={() => {
                setTitleDraft(paneTitle);
                setEditingTitle(true);
              }}
              onRegenerateTitle={
                paneChatId && !temporaryChat
                  ? async () => {
                      const tid = toast.loading(isZh ? '正在生成归纳标题…' : 'Generating title…');
                      try {
                        const updated = await api.generateChatTitle(paneChatId);
                        setPaneTitle(updated.title);
                        updateChatTitle(updated.id, updated.title);
                        toast.success(
                          isZh ? `标题已更新：${updated.title}` : `Title updated: ${updated.title}`,
                          { id: tid }
                        );
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : String(err), { id: tid });
                      }
                    }
                  : undefined
              }
              onTogglePin={
                paneChatId && currentChat
                  ? async () => {
                      await api.updateChat(paneChatId, { pinned: !currentChat.pinned });
                      await refreshChats();
                    }
                  : undefined
              }
              onArchive={
                paneChatId
                  ? async () => {
                      await api.updateChat(paneChatId, { archived: true });
                      resetPaneToNew();
                      await refreshChats();
                      toast.success(isZh ? '已归档对话' : 'Chat archived');
                    }
                  : undefined
              }
              onShare={
                paneChatId
                  ? async () => {
                      const res = await api.shareChat(paneChatId);
                      await navigator.clipboard.writeText(`${window.location.origin}${res.url}`);
                      toast.success(t('chat.sharedCopied'));
                    }
                  : undefined
              }
              onExport={
                paneChatId
                  ? () => {
                      const md = messages
                        .map((m) => `### ${m.role === 'user' ? 'User' : 'iBot'}\n\n${m.content}\n`)
                        .join('\n---\n\n');
                      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `${(paneTitle || 'ibot-chat').replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.md`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }
                  : undefined
              }
              onDelete={
                paneChatId
                  ? async () => {
                      await api.deleteChat(paneChatId);
                      resetPaneToNew();
                      await refreshChats();
                    }
                  : undefined
              }
              onSplitRight={onSplitRight}
              onSplitDown={onSplitDown}
              onReplaceWithNew={resetPaneToNew}
              onCloseSplit={onClose}
            />

            {showClose && (
              <button
                type="button"
                onClick={onClose}
                title={isZh ? '关闭此分屏' : 'Close pane'}
                aria-label={isZh ? '关闭此分屏' : 'Close pane'}
                className="flex size-7 items-center justify-center rounded-lg text-gray-500 transition hover:bg-gray-100/80 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-850 dark:hover:text-gray-100"
              >
                <X className="size-4" strokeWidth={1.6} />
              </button>
            )}
          </div>
        </div>
      </nav>

      {/* Identical White Canvas Body */}
      <div className="relative z-10 flex min-h-0 flex-auto flex-col overflow-hidden border-t border-black/[0.045] bg-white dark:border-white/[0.06] dark:bg-gray-900">
        {messages.length === 0 ? (
          <div className="scrollbar-hidden flex-1 overflow-y-auto px-5 py-6">
            <div className="mx-auto w-full max-w-[36rem] space-y-6">
              {/* Composer */}
              <MessageInput {...composerProps} isEmptyStage={true} />

              {/* Conversation History */}
              <div className="space-y-3">
                <h2 className="px-0.5 text-[14px] font-medium text-gray-900 dark:text-gray-100">
                  {isZh ? '历史对话' : 'Conversation History'}
                </h2>

                <div className="relative flex items-center">
                  <Search className="pointer-events-none absolute left-3.5 size-3.5 text-gray-400" />
                  <input
                    value={historyQuery}
                    onChange={(e) => setHistoryQuery(e.target.value)}
                    placeholder={isZh ? '搜索历史对话...' : 'Search conversations...'}
                    className="h-9 w-full rounded-full bg-black/[0.04] pr-4 pl-9 text-xs text-gray-800 outline-none transition-colors placeholder:text-gray-400 focus:bg-black/[0.06] dark:bg-white/[0.06] dark:text-gray-100 dark:placeholder:text-gray-500 dark:focus:bg-white/[0.09]"
                  />
                </div>

                {visibleHistory.length === 0 ? (
                  <div className="py-6 text-center text-xs text-gray-400 dark:text-gray-500">
                    {historyQuery.trim()
                      ? isZh
                        ? '未找到匹配的历史对话'
                        : 'No matching conversations'
                      : isZh
                        ? '暂无历史对话'
                        : 'No conversation history yet'}
                  </div>
                ) : (
                  <div className="space-y-0.5">
                    {visibleHistory.map((item) => {
                      const subLabel =
                        (item.folder_id && folderNameMap.get(item.folder_id)) ||
                        item.model_id ||
                        'iBot';
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => openHistoryChat(item.id)}
                          className="flex w-full flex-col rounded-xl px-2.5 py-2 text-left transition hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                        >
                          <span className="truncate text-[13.5px] font-normal text-gray-900 dark:text-gray-100">
                            {item.title || (isZh ? '新对话' : 'New Chat')}
                          </span>
                          <span className="mt-0.5 truncate text-[11.5px] text-gray-400 dark:text-gray-500">
                            {subLabel}
                          </span>
                        </button>
                      );
                    })}

                    {!historyQuery.trim() && filteredHistory.length > INITIAL_HISTORY_COUNT && (
                      <button
                        type="button"
                        onClick={() => setHistoryExpanded((v) => !v)}
                        className="mt-1 inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs text-gray-500 transition hover:bg-black/[0.04] hover:text-gray-800 dark:text-gray-400 dark:hover:bg-white/[0.06] dark:hover:text-gray-200"
                      >
                        <ChevronDown
                          className={`size-3.5 transition-transform duration-150 ${
                            historyExpanded ? 'rotate-180' : ''
                          }`}
                        />
                        <span>
                          {historyExpanded
                            ? isZh
                              ? '收起'
                              : 'Show less'
                            : isZh
                              ? `查看更多（还有 ${hiddenHistoryCount} 条）`
                              : `Show more (${hiddenHistoryCount} more)`}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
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
    </div>
  );
}
