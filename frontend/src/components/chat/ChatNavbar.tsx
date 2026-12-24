import { useState } from 'react';
import {
  CheckCircle2,
  Menu,
  MessageSquareDashed,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { api, type ChatMessageItem } from '@/api/client';
import { ChatPaneMenu } from '@/components/chat/ChatPaneMenu';
import { useChatStore } from '@/stores/chat';
import { useUiStore } from '@/stores/ui';

interface ChatNavbarProps {
  messages: ChatMessageItem[];
  onSaveTempChat?: () => Promise<void>;
  onResetNewChat: () => void;
  splitMode?: 'none' | 'right' | 'down';
  onSplitRight?: () => void;
  onSplitDown?: () => void;
  onReplaceWithNew?: () => void;
  onCloseSplit?: () => void;
}

export function ChatNavbar({
  messages,
  onSaveTempChat,
  onResetNewChat,
  splitMode = 'none',
  onSplitRight,
  onSplitDown,
  onReplaceWithNew,
  onCloseSplit,
}: ChatNavbarProps) {
  const {
    chats,
    folders,
    activeChatId,
    activeChatTitle,
    setActiveChatMeta,
    updateChatTitle,
    refreshChats,
    setSearchModalOpen,
  } = useChatStore();
  const { sidebarOpen, toggleSidebar, temporaryChat, toggleTemporaryChat, locale, t } = useUiStore();
  const isZh = locale === 'zh-CN';

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');

  const currentChat = chats.find((c) => c.id === activeChatId);
  const folderName = currentChat?.folder_id
    ? folders.find((f) => f.id === currentChat.folder_id)?.name
    : null;

  const commitTitleEdit = async () => {
    const next = titleDraft.trim();
    setEditingTitle(false);
    if (!activeChatId || !next || next === activeChatTitle) return;
    try {
      await api.updateChat(activeChatId, { title: next });
      setActiveChatMeta(activeChatId, next);
      await refreshChats();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRegenerateTitle = async () => {
    if (!activeChatId) return;
    const tid = toast.loading(isZh ? '正在生成归纳标题…' : 'Generating title…');
    try {
      const updated = await api.generateChatTitle(activeChatId);
      updateChatTitle(updated.id, updated.title);
      toast.success(isZh ? `标题已更新：${updated.title}` : `Title updated: ${updated.title}`, {
        id: tid,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err), { id: tid });
    }
  };

  const handleShare = async () => {
    if (!activeChatId) return;
    try {
      const res = await api.shareChat(activeChatId);
      await navigator.clipboard.writeText(`${window.location.origin}${res.url}`);
      toast.success(t('chat.sharedCopied'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExport = () => {
    const md = messages
      .map((m) => `### ${m.role === 'user' ? 'User' : 'iBot'}\n\n${m.content}\n`)
      .join('\n---\n\n');
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(activeChatTitle || 'ibot-chat').replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleTogglePin = async () => {
    if (!activeChatId || !currentChat) return;
    await api.updateChat(activeChatId, { pinned: !currentChat.pinned });
    await refreshChats();
  };

  const handleArchive = async () => {
    if (!activeChatId) return;
    await api.updateChat(activeChatId, { archived: true });
    onResetNewChat();
    await refreshChats();
    toast.success(isZh ? '已归档对话' : 'Chat archived');
  };

  const handleDelete = async () => {
    if (!activeChatId) return;
    await api.deleteChat(activeChatId);
    onResetNewChat();
    await refreshChats();
  };

  return (
    <nav
      data-chat-topbar=""
      className="sticky top-0 z-30 flex h-12 w-full shrink-0 items-center bg-gray-50 px-4 dark:bg-gray-950"
    >
      <div className="flex w-full min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center text-[13.5px] font-normal">
          {!sidebarOpen && (
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={t('nav.openSidebar')}
              className="mr-2 flex size-7 shrink-0 items-center justify-center rounded-lg text-gray-500 transition hover:bg-black/[0.05] hover:text-gray-800 md:hidden dark:text-gray-400 dark:hover:bg-white/[0.08]"
            >
              <Menu className="size-4" />
            </button>
          )}

          {folderName && (
            <>
              <span className="shrink-0 text-gray-500 dark:text-gray-400">{folderName}</span>
              <span className="mx-2 shrink-0 select-none text-gray-300 dark:text-gray-600">/</span>
            </>
          )}

          {activeChatId ? (
            editingTitle ? (
              <input
                autoFocus
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitleEdit}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitTitleEdit();
                  if (e.key === 'Escape') setEditingTitle(false);
                }}
                className="min-w-0 flex-1 bg-transparent text-[0.9375rem] font-normal text-gray-800 outline-none dark:text-gray-200"
              />
            ) : (
              <h1
                onDoubleClick={() => {
                  setTitleDraft(activeChatTitle);
                  setEditingTitle(true);
                }}
                title={activeChatTitle}
                className="min-w-0 cursor-text truncate text-left text-[13.5px] font-normal text-gray-900 dark:text-gray-100"
              >
                {activeChatTitle || t('chat.newChat')}
              </h1>
            )
          ) : (
            <div className="flex items-center gap-1.5">
              <h1 className="min-w-0 truncate text-left text-[13.5px] font-normal text-gray-900 dark:text-gray-100">
                {t('chat.newChat')}
              </h1>
              <button
                type="button"
                onClick={onResetNewChat}
                title={t('nav.newChat')}
                className="flex size-6 items-center justify-center rounded-md text-gray-400 transition hover:bg-black/[0.04] hover:text-gray-700 dark:hover:bg-white/[0.08] dark:hover:text-gray-200"
              >
                <Plus className="size-3.5" strokeWidth={1.6} />
              </button>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {!activeChatId && (
            <button
              id="temporary-chat-button"
              type="button"
              onClick={toggleTemporaryChat}
              aria-label={temporaryChat ? t('chat.persistChat') : t('chat.tempChat')}
              className={`flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-normal transition-colors ${
                temporaryChat
                  ? 'bg-[#0e385f]/[0.08] text-[#0e385f] hover:bg-[#0e385f]/[0.14] dark:bg-[#2a689e]/25 dark:text-[#9bc9f2] dark:hover:bg-[#2a689e]/35'
                  : 'bg-black/[0.04] text-gray-600 hover:bg-black/[0.07] hover:text-gray-900 dark:bg-white/[0.06] dark:text-gray-300 dark:hover:bg-white/[0.1] dark:hover:text-white'
              }`}
            >
              {temporaryChat ? (
                <>
                  <CheckCircle2 className="size-3.5 shrink-0" strokeWidth={1.75} />
                  <span className="hidden whitespace-nowrap sm:inline">{t('chat.persistChat')}</span>
                </>
              ) : (
                <>
                  <MessageSquareDashed className="size-3.5 shrink-0" strokeWidth={1.75} />
                  <span className="hidden whitespace-nowrap sm:inline">{t('chat.tempChat')}</span>
                </>
              )}
            </button>
          )}

          {activeChatId && temporaryChat && onSaveTempChat && (
            <button
              id="save-temporary-chat-button"
              type="button"
              onClick={onSaveTempChat}
              className="flex h-8 items-center gap-1.5 rounded-full bg-[#0e385f]/[0.08] px-3 text-xs font-normal text-[#0e385f] transition-colors hover:bg-[#0e385f]/[0.14] dark:bg-[#2a689e]/25 dark:text-[#9bc9f2]"
            >
              <CheckCircle2 className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span className="hidden whitespace-nowrap sm:inline">{t('chat.persistChat')}</span>
            </button>
          )}

          <button
            id="topbar-search-button"
            type="button"
            onClick={() => setSearchModalOpen(true)}
            title={`${t('nav.search')} (Ctrl+K)`}
            aria-label={t('nav.search')}
            className="flex size-8 items-center justify-center rounded-full text-gray-500 transition hover:bg-black/[0.05] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <Search className="size-[15px]" strokeWidth={1.75} />
          </button>

          <ChatPaneMenu
            buttonId="chat-context-menu-button"
            hasChat={Boolean(activeChatId)}
            isPinned={Boolean(currentChat?.pinned)}
            isSplitActive={splitMode !== 'none'}
            onRename={() => {
              setTitleDraft(activeChatTitle);
              setEditingTitle(true);
            }}
            onRegenerateTitle={activeChatId && !temporaryChat ? handleRegenerateTitle : undefined}
            onTogglePin={currentChat ? handleTogglePin : undefined}
            onArchive={handleArchive}
            onShare={handleShare}
            onExport={handleExport}
            onDelete={handleDelete}
            onSplitRight={onSplitRight}
            onSplitDown={onSplitDown}
            onReplaceWithNew={onReplaceWithNew}
            onCloseSplit={onCloseSplit}
          />

          {splitMode !== 'none' && onCloseSplit && (
            <button
              type="button"
              onClick={onCloseSplit}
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
  );
}
