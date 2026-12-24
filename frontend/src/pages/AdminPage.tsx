import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { BarChart3, FileCheck2, ScrollText, Users } from 'lucide-react';
import { AdminAnalyticsTab } from '@/components/admin/AdminAnalyticsTab';
import { AdminLogsTab } from '@/components/admin/AdminLogsTab';
import { AdminTermsTab } from '@/components/admin/AdminTermsTab';
import { AdminUsersTab } from '@/components/admin/AdminUsersTab';
import { useUiStore } from '@/stores/ui';

type AdminTab = 'users' | 'analytics' | 'terms' | 'logs';

const VALID_TABS: readonly AdminTab[] = ['users', 'analytics', 'terms', 'logs'];

export function AdminPage() {
  const { tab: routeTab } = useParams<{ tab?: string }>();
  const navigate = useNavigate();
  const { locale } = useUiStore();
  const isZh = locale === 'zh-CN';

  const isValidTab = Boolean(routeTab && (VALID_TABS as readonly string[]).includes(routeTab));
  const tab: AdminTab = isValidTab ? (routeTab as AdminTab) : 'users';

  useEffect(() => {
    if (routeTab && !isValidTab) {
      navigate('/admin/users', { replace: true });
    }
  }, [routeTab, isValidTab, navigate]);

  const tabItems: { key: AdminTab; label: string; icon: typeof Users }[] = [
    { key: 'users', label: isZh ? '用户' : 'Users', icon: Users },
    { key: 'analytics', label: isZh ? '统计' : 'Statistics', icon: BarChart3 },
    { key: 'terms', label: isZh ? 'AI 须知' : 'AI Notice', icon: FileCheck2 },
    { key: 'logs', label: isZh ? '日志' : 'Logs', icon: ScrollText },
  ];

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-white dark:bg-gray-900">
      {/* Top Navigation Bar matching WorkspacePage */}
      <nav data-retro-nav className="shrink-0 px-4 pt-4 pb-3 select-none sm:px-6">
        <div className="flex w-full items-center gap-3">
          <div className="scrollbar-none flex min-w-0 items-center gap-5 overflow-x-auto py-0.5 md:gap-7">
            {tabItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => navigate(`/admin/${item.key}`)}
                  className={`inline-flex min-w-fit cursor-pointer items-center gap-2 text-[1.0625rem] leading-6 transition-colors ${
                    active
                      ? 'font-semibold text-gray-900 dark:text-white'
                      : 'font-medium text-gray-400 hover:text-gray-700 dark:text-gray-500 dark:hover:text-gray-200'
                  }`}
                >
                  <Icon className="size-[1.125rem] shrink-0" strokeWidth={active ? 1.9 : 1.6} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </nav>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-2 pb-6 sm:px-6">
        {tab === 'users' && <AdminUsersTab isZh={isZh} />}
        {tab === 'analytics' && <AdminAnalyticsTab isZh={isZh} />}
        {tab === 'terms' && <AdminTermsTab isZh={isZh} />}
        {tab === 'logs' && <AdminLogsTab isZh={isZh} />}
      </div>
    </div>
  );
}
