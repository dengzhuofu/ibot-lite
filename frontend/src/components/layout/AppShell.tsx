import { useEffect, useState } from 'react';
import { Outlet, useNavigate } from 'react-router-dom';
import { Search, X } from 'lucide-react';
import { api, type ChatSummary } from '@/api/client';
import { AiTermsModal } from '@/components/auth/AiTermsModal';
import { Sidebar } from '@/components/layout/Sidebar';
import { SettingsModal } from '@/components/settings/SettingsModal';
import { useAuthStore } from '@/stores/auth';
import { useChatStore } from '@/stores/chat';
import { useUiStore } from '@/stores/ui';

/**
 * Mirrors D:\ibot\open-webui\src\routes\(app)\+layout.svelte:
 * Full-bleed flex row (<Sidebar /> + route content). No artificial global topbar or outer border box.
 */
export function AppShell() {
  const navigate = useNavigate();
  const { config, user } = useAuthStore();
  const { searchModalOpen, setSearchModalOpen } = useChatStore();
  const { t, locale, openSettings, dismissedBannerIds, dismissBanner, uiPrefs } = useUiStore();

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<ChatSummary[]>([]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (uiPrefs.shortcutsEnabled === false) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchModalOpen(!searchModalOpen);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === ',') {
        e.preventDefault();
        openSettings('general');
      }
      if (e.key === 'Escape' && searchModalOpen) {
        setSearchModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [searchModalOpen, setSearchModalOpen, openSettings, uiPrefs.shortcutsEnabled]);

  useEffect(() => {
    if (!searchModalOpen) return;
    api.listChats(searchQuery).then(setSearchResults).catch(() => {});
  }, [searchModalOpen, searchQuery]);

  const activeBanners = (config?.ui?.banners || []).filter(
    (b) =>
      b.content &&
      !dismissedBannerIds.includes(b.id) &&
      (!b.locale || b.locale === locale)
  );

  const needsTermsAcceptance = Boolean(
    config?.ai_terms.enabled &&
      user &&
      user.terms_accepted_version !== config.ai_terms.version
  );

  return (
    <div className="flex h-dvh w-screen overflow-hidden bg-white text-gray-800 dark:bg-gray-900 dark:text-gray-100">
      <Sidebar />

      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {activeBanners.length > 0 && (
          <div className="shrink-0 space-y-1 px-4 pt-2">
            {activeBanners.map((b) => (
              <div
                key={b.id}
                className={`flex items-center justify-between gap-3 rounded-xl px-3.5 py-2 text-xs ${
                  b.type === 'error'
                    ? 'bg-red-500/10 text-red-700 dark:text-red-300'
                    : b.type === 'warning'
                      ? 'bg-amber-500/12 text-amber-800 dark:text-amber-200'
                      : b.type === 'success'
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'bg-[#0e385f]/[0.07] text-[#0e385f] dark:bg-[#2a689e]/20 dark:text-[#84bdf0]'
                }`}
              >
                <span className="min-w-0 flex-1 truncate">{b.content}</span>
                {b.dismissible !== false && (
                  <button
                    type="button"
                    onClick={() => dismissBanner(b.id)}
                    className="shrink-0 rounded-full p-0.5 opacity-60 hover:opacity-100"
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        <Outlet />
      </main>

      {/* Global Search Chats Modal */}
      {searchModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/35 p-4 pt-20 backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setSearchModalOpen(false);
          }}
        >
          <div className="w-full max-w-lg overflow-hidden rounded-[20px] bg-white shadow-[0_24px_64px_-12px_rgba(0,0,0,0.2)] ring-1 ring-black/[0.06] dark:bg-[#1c1c1f] dark:ring-white/[0.08]">
            <div className="flex items-center gap-2.5 border-b border-black/[0.06] px-4 py-3 dark:border-white/[0.08]">
              <Search className="size-4 text-gray-400" />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('chat.searchPlaceholder')}
                className="flex-1 bg-transparent text-sm outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchModalOpen(false)}
                className="rounded-full p-1 text-gray-400 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto p-2">
              {searchResults.length === 0 ? (
                <div className="py-8 text-center text-xs text-gray-400">No matching chats</div>
              ) : (
                searchResults.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setSearchModalOpen(false);
                      navigate(`/c/${c.id}`);
                    }}
                    className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[13px] transition hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                  >
                    <span className="truncate text-gray-800 dark:text-gray-200">{c.title}</span>
                    <span className="text-[11px] text-gray-400">
                      {new Date(c.updated_at * 1000).toLocaleDateString()}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <SettingsModal />
      {needsTermsAcceptance && <AiTermsModal />}
    </div>
  );
}
