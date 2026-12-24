import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  ChevronRight,
  LogOut,
  Pin,
  PinOff,
  Settings,
  User as UserIcon,
} from 'lucide-react';
import {
  AutomationsIcon,
  CalendarIcon,
  NotesIcon,
  WorkspaceIcon,
} from '@/components/layout/SidebarIcons';
import { useAuthStore } from '@/stores/auth';
import { useUiStore } from '@/stores/ui';

interface UserMenuProps {
  open: boolean;
  anchorEl: HTMLElement | null;
  onClose: () => void;
}

export function UserMenu({ open, anchorEl, onClose }: UserMenuProps) {
  const navigate = useNavigate();
  const { user, logout } = useAuthStore();
  const { pinnedMenuItems, togglePinnedMenuItem, openSettings, t } = useUiStore();
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (
        menuRef.current?.contains(e.target as Node) ||
        anchorEl?.contains(e.target as Node)
      ) {
        return;
      }
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, anchorEl, onClose]);

  if (!open || !user) return null;

  const rect = anchorEl?.getBoundingClientRect();
  const bottom = rect ? Math.max(12, window.innerHeight - rect.top + 8) : 64;
  const left = rect ? Math.min(rect.left + 8, window.innerWidth - 290) : 12;

  const workspaceItems = [
    { id: 'workspace', label: t('nav.workspace'), href: '/workspace', icon: WorkspaceIcon, pinnable: true },
    { id: 'notes', label: t('nav.notes'), href: '/notes', icon: NotesIcon, pinnable: true },
    { id: 'calendar', label: t('nav.calendar'), href: '/calendar', icon: CalendarIcon, pinnable: true },
    { id: 'automations', label: t('nav.automations'), href: '/automations', icon: AutomationsIcon, pinnable: false },
  ];

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      style={{ position: 'fixed', bottom, left, zIndex: 9999 }}
      className="ibot-user-menu w-[17.25rem] max-w-[calc(100vw-1.5rem)] rounded-[20px] bg-white p-2 font-sans text-[13px] text-neutral-900 shadow-[0_12px_36px_-8px_rgba(0,0,0,0.14)] ring-1 ring-black/[0.05] dark:bg-[#232327] dark:text-neutral-100 dark:ring-white/[0.08]"
    >
      {/* Top Profile Pill */}
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          openSettings('account');
        }}
        className="mb-1 flex w-full items-center gap-3 rounded-full px-3 py-2 text-left transition hover:bg-black/[0.055] dark:hover:bg-white/[0.08]"
      >
        <div className="relative flex size-8 shrink-0 items-center justify-center rounded-full bg-gray-200/80 text-gray-500 dark:bg-gray-700 dark:text-gray-300">
          <UserIcon className="size-4.5" strokeWidth={1.6} />
          <span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-white bg-emerald-500 dark:border-[#232327]" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium leading-5 text-neutral-900 dark:text-neutral-100">
            {user.name}
          </div>
          {user.email && (
            <div className="truncate text-xs leading-4 text-neutral-500 dark:text-neutral-400">
              {user.email}
            </div>
          )}
        </div>
      </button>

      {/* Workspace Section */}
      <div className="user-menu-section-label select-none text-neutral-500 dark:text-neutral-400">
        {t('nav.workspace')}
      </div>

      <div className="space-y-0.5">
        {workspaceItems.map((item) => {
          const Icon = item.icon;
          const pinned = pinnedMenuItems.includes(item.id);
          return (
            <div
              key={item.id}
              className="group flex w-full items-center rounded-full transition hover:bg-black/[0.055] dark:hover:bg-white/[0.08]"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onClose();
                  navigate(item.href);
                }}
                className="user-menu-pill-row flex flex-1 min-w-0 items-center text-left"
              >
                <Icon className="size-4 shrink-0 text-neutral-700 dark:text-neutral-200" strokeWidth={1.5} />
                <span className="truncate">{item.label}</span>
              </button>
              {item.pinnable && (
                <button
                  type="button"
                  title={pinned ? t('nav.unpinSidebar') : t('nav.pinSidebar')}
                  onClick={(e) => {
                    e.stopPropagation();
                    togglePinnedMenuItem(item.id);
                  }}
                  className={`mr-1.5 flex size-6 items-center justify-center rounded-full opacity-0 transition group-hover:opacity-75 hover:!opacity-100 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] ${
                    pinned ? 'text-[#0e385f] dark:text-[#84bdf0]' : 'text-neutral-500 dark:text-neutral-400'
                  }`}
                >
                  {pinned ? (
                    <PinOff className="size-3.5" strokeWidth={1.6} />
                  ) : (
                    <Pin className="size-3.5" strokeWidth={1.6} />
                  )}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* System Section */}
      <div className="user-menu-section-label select-none text-neutral-500 dark:text-neutral-400">
        {t('settings.groupSystem')}
      </div>

      <div className="space-y-0.5">
        {user.role === 'admin' && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              navigate('/admin');
            }}
            className="user-menu-pill-row flex w-full items-center text-left transition hover:bg-black/[0.055] dark:hover:bg-white/[0.08]"
          >
            <UserIcon className="size-[17px] shrink-0 text-neutral-700 dark:text-neutral-200" strokeWidth={1.6} />
            <span className="flex-1 truncate">{t('nav.admin')}</span>
            <ChevronRight className="size-3.5 shrink-0 text-neutral-400" strokeWidth={1.75} />
          </button>
        )}

        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            openSettings('general');
          }}
          className="user-menu-pill-row flex w-full items-center text-left transition hover:bg-black/[0.055] dark:hover:bg-white/[0.08]"
        >
          <Settings className="size-[17px] shrink-0 text-neutral-700 dark:text-neutral-200" strokeWidth={1.6} />
          <span className="flex-1 truncate">{t('nav.settings')}</span>
          <ChevronRight className="size-3.5 shrink-0 text-neutral-400" strokeWidth={1.75} />
        </button>

        <button
          type="button"
          role="menuitem"
          onClick={async () => {
            onClose();
            await logout();
            navigate('/auth?state=logout', { replace: true });
          }}
          className="user-menu-pill-row flex w-full items-center text-left transition hover:bg-red-500/[0.08] hover:text-red-600 dark:hover:bg-red-500/15 dark:hover:text-red-400"
        >
          <LogOut className="size-[17px] shrink-0" strokeWidth={1.6} />
          <span className="truncate">{t('nav.signOut')}</span>
        </button>
      </div>
    </div>,
    document.body
  );
}
