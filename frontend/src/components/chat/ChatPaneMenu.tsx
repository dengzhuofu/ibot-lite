import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  ChevronRight,
  Columns2,
  Download,
  MoreVertical,
  Pencil,
  Pin,
  PinOff,
  Share2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useUiStore } from '@/stores/ui';

interface ChatPaneMenuProps {
  hasChat: boolean;
  isPinned?: boolean;
  isSplitActive?: boolean;
  buttonId?: string;
  onRename?: () => void;
  onRegenerateTitle?: () => void;
  onTogglePin?: () => void;
  onArchive?: () => void;
  onShare?: () => void;
  onExport?: () => void;
  onDelete?: () => void;
  onSplitRight?: () => void;
  onSplitDown?: () => void;
  onReplaceWithNew?: () => void;
  onCloseSplit?: () => void;
}

export function ChatPaneMenu({
  hasChat,
  isPinned = false,
  isSplitActive = false,
  buttonId,
  onRename,
  onRegenerateTitle,
  onTogglePin,
  onArchive,
  onShare,
  onExport,
  onDelete,
  onSplitRight,
  onSplitDown,
  onReplaceWithNew,
  onCloseSplit,
}: ChatPaneMenuProps) {
  const { locale, t } = useUiStore();
  const isZh = locale === 'zh-CN';

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const subRef = useRef<HTMLDivElement | null>(null);
  const splitTriggerRef = useRef<HTMLButtonElement | null>(null);
  const subCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [subOpen, setSubOpen] = useState(false);
  const [subPos, setSubPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const clearSubTimer = () => {
    if (subCloseTimerRef.current) {
      clearTimeout(subCloseTimerRef.current);
      subCloseTimerRef.current = null;
    }
  };

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const menuW = 192;
      const left = Math.max(8, Math.min(rect.right - menuW, window.innerWidth - menuW - 8));
      const top = Math.min(rect.bottom + 6, window.innerHeight - 260);
      setMenuPos({ top: Math.max(8, top), left });
    }
    setOpen((v) => !v);
    setSubOpen(false);
  };

  const openSubmenu = () => {
    clearSubTimer();
    const mRect = menuRef.current?.getBoundingClientRect();
    const tRect = splitTriggerRef.current?.getBoundingClientRect();
    if (mRect && tRect) {
      const subW = 212;
      const subH = 160;
      const canPlaceLeft = mRect.left >= subW + 12;
      const left = canPlaceLeft
        ? mRect.left - subW - 4
        : Math.min(window.innerWidth - subW - 8, mRect.right + 4);
      const top = Math.max(8, Math.min(tRect.top - 4, window.innerHeight - subH - 8));
      setSubPos({ top, left: Math.max(8, left) });
    }
    setSubOpen(true);
  };

  const scheduleCloseSubmenu = () => {
    clearSubTimer();
    subCloseTimerRef.current = setTimeout(() => {
      setSubOpen(false);
    }, 180);
  };

  const closeAll = () => {
    clearSubTimer();
    setSubOpen(false);
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target) ||
        subRef.current?.contains(target)
      ) {
        return;
      }
      closeAll();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAll();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      clearSubTimer();
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        id={buttonId}
        data-chat-topbar-action=""
        type="button"
        aria-label="Chat actions"
        onClick={openMenu}
        className="flex size-7 items-center justify-center rounded-lg text-gray-500 transition hover:bg-gray-100/80 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-850 dark:hover:text-gray-100"
      >
        <MoreVertical className="size-4" strokeWidth={1.6} />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            onMouseDown={(e) => e.stopPropagation()}
            style={{ position: 'fixed', top: menuPos.top, left: menuPos.left, zIndex: 10060 }}
            className="w-48 rounded-2xl bg-white p-1.5 text-xs text-gray-800 shadow-[0_14px_38px_-8px_rgba(14,56,95,0.22)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:text-gray-100 dark:ring-white/[0.08]"
          >
            {hasChat && (
              <>
                {onRename && (
                  <button
                    type="button"
                    onClick={() => {
                      closeAll();
                      onRename();
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                  >
                    <Pencil className="size-3.5 shrink-0" />
                    <span>{t('chat.rename')}</span>
                  </button>
                )}
                {onRegenerateTitle && (
                  <button
                    type="button"
                    onClick={() => {
                      closeAll();
                      onRegenerateTitle();
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                  >
                    <Sparkles className="size-3.5 shrink-0" />
                    <span>{isZh ? 'AI 生成标题' : 'Generate Title'}</span>
                  </button>
                )}
                {onTogglePin && (
                  <button
                    type="button"
                    onClick={() => {
                      closeAll();
                      onTogglePin();
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                  >
                    {isPinned ? (
                      <PinOff className="size-3.5 shrink-0" />
                    ) : (
                      <Pin className="size-3.5 shrink-0" />
                    )}
                    <span>{isPinned ? t('chat.unpin') : t('chat.pin')}</span>
                  </button>
                )}
                {onArchive && (
                  <button
                    type="button"
                    onClick={() => {
                      closeAll();
                      onArchive();
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                  >
                    <Archive className="size-3.5 shrink-0" />
                    <span>{isZh ? '归档' : 'Archive'}</span>
                  </button>
                )}
                {onShare && (
                  <button
                    type="button"
                    onClick={() => {
                      closeAll();
                      onShare();
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                  >
                    <Share2 className="size-3.5 shrink-0" />
                    <span>{t('chat.share')}</span>
                  </button>
                )}
                <div className="my-1 h-px bg-black/[0.05] dark:bg-white/[0.07]" />
              </>
            )}

            {(onSplitRight || onSplitDown) && (
              <button
                ref={splitTriggerRef}
                type="button"
                onMouseEnter={openSubmenu}
                onMouseLeave={scheduleCloseSubmenu}
                onClick={() => (subOpen ? setSubOpen(false) : openSubmenu())}
                className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left transition ${
                  subOpen
                    ? 'bg-black/[0.05] dark:bg-white/[0.08]'
                    : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Columns2 className="size-3.5 shrink-0" />
                  <span>{isZh ? '分屏' : 'Split'}</span>
                </span>
                <ChevronRight className="size-3.5 text-gray-400" />
              </button>
            )}

            {hasChat && (onExport || onDelete) && (
              <>
                <div className="my-1 h-px bg-black/[0.05] dark:bg-white/[0.07]" />
                {onExport && (
                  <button
                    type="button"
                    onClick={() => {
                      closeAll();
                      onExport();
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                  >
                    <Download className="size-3.5 shrink-0" />
                    <span>{t('chat.export')}</span>
                  </button>
                )}
                {onDelete && (
                  <button
                    type="button"
                    onClick={() => {
                      closeAll();
                      onDelete();
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-red-600 hover:bg-red-500/[0.08] dark:text-red-400"
                  >
                    <Trash2 className="size-3.5 shrink-0" />
                    <span>{t('chat.delete')}</span>
                  </button>
                )}
              </>
            )}
          </div>,
          document.body
        )}

      {open &&
        subOpen &&
        createPortal(
          <div
            ref={subRef}
            onMouseEnter={clearSubTimer}
            onMouseLeave={scheduleCloseSubmenu}
            onMouseDown={(e) => e.stopPropagation()}
            style={{ position: 'fixed', top: subPos.top, left: subPos.left, zIndex: 10070 }}
            className="w-[212px] rounded-2xl bg-white p-1.5 text-xs text-gray-800 shadow-[0_14px_38px_-8px_rgba(14,56,95,0.24)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:text-gray-100 dark:ring-white/[0.08]"
          >
            {onSplitRight && (
              <button
                type="button"
                onClick={() => {
                  closeAll();
                  onSplitRight();
                }}
                className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
              >
                <span>{isZh ? '向右分屏' : 'Split Right'}</span>
                <span className="text-[11px] text-gray-400">Ctrl+D</span>
              </button>
            )}
            {onSplitDown && (
              <button
                type="button"
                onClick={() => {
                  closeAll();
                  onSplitDown();
                }}
                className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
              >
                <span>{isZh ? '向下分屏' : 'Split Down'}</span>
                <span className="text-[11px] text-gray-400">Ctrl+Shift+D</span>
              </button>
            )}
            {onReplaceWithNew && (
              <button
                type="button"
                onClick={() => {
                  closeAll();
                  onReplaceWithNew();
                }}
                className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
              >
                <span>{isZh ? '替换为新对话' : 'Replace with New'}</span>
              </button>
            )}
            {isSplitActive && onCloseSplit && (
              <>
                <div className="my-1 h-px bg-black/[0.05] dark:bg-white/[0.07]" />
                <button
                  type="button"
                  onClick={() => {
                    closeAll();
                    onCloseSplit();
                  }}
                  className="flex w-full items-center rounded-xl px-2.5 py-2 text-left text-gray-500 hover:bg-black/[0.04] hover:text-gray-800 dark:text-gray-400 dark:hover:bg-white/[0.06] dark:hover:text-gray-100"
                >
                  <span>{isZh ? '关闭此分屏' : 'Close Pane'}</span>
                </button>
              </>
            )}
          </div>,
          document.body
        )}
    </>
  );
}
