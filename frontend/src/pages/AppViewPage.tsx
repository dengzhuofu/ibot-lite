import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react';
import { api, type WebAppItem } from '@/api/client';
import { WebAppAvatar, appHostOf } from '@/components/workspace/AppsSection';
import { useUiStore } from '@/stores/ui';

export function AppViewPage() {
  const { appId } = useParams<{ appId: string }>();
  const navigate = useNavigate();
  const { locale } = useUiStore();
  const isZh = locale === 'zh-CN';

  const [app, setApp] = useState<WebAppItem | null>(null);
  const [iframeUrl, setIframeUrl] = useState('');
  const [isHandoff, setIsHandoff] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);
  const [loading, setLoading] = useState(true);

  const resolveEmbed = useCallback(async (id: string) => {
    setLoading(true);
    try {
      const [apps, handoff] = await Promise.all([
        api.listWebApps().catch(() => []),
        api.createWebAppHandoff(id).catch(() => null),
      ]);
      const found = apps.find((a) => a.id === id) || null;
      setApp(found);
      setIframeUrl(handoff?.url || handoff?.handoff_url || found?.url || '');
      setIsHandoff(Boolean(handoff?.handoff));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!appId) return;
    void resolveEmbed(appId);
  }, [appId, resolveEmbed]);

  const handleReload = async () => {
    if (!appId) return;
    try {
      const handoff = await api.createWebAppHandoff(appId);
      setIframeUrl(handoff.url || handoff.handoff_url || app?.url || '');
      setIsHandoff(Boolean(handoff.handoff));
    } catch {
      // keep existing url
    }
    setIframeKey((k) => k + 1);
  };

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center bg-white text-xs text-gray-400 dark:bg-gray-900">
        {isZh ? '正在加载内嵌应用...' : 'Loading embedded APP...'}
      </div>
    );
  }

  if (!app) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-white text-sm text-gray-500 dark:bg-gray-900">
        <span>{isZh ? '未找到该 APP 或无访问权限' : 'APP not found or access denied'}</span>
        <button
          type="button"
          onClick={() => navigate('/workspace/apps')}
          className="rounded-full bg-[#0e385f] px-4 py-1.5 text-xs text-white"
        >
          {isZh ? '返回工作空间' : 'Back to Workspace'}
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-white dark:bg-gray-900">
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-black/[0.05] bg-gray-50 px-4 dark:border-white/[0.06] dark:bg-gray-950">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => navigate('/workspace/apps')}
            className="flex size-7 items-center justify-center rounded-lg text-gray-500 hover:bg-black/[0.05] hover:text-gray-900 dark:hover:text-white"
          >
            <ChevronLeft className="size-4" />
          </button>
          <WebAppAvatar name={app.name} url={app.url} className="size-6 rounded-lg" textClassName="text-[11px]" />
          <span className="truncate text-sm font-medium text-gray-900 dark:text-white">
            {app.name}
          </span>
          <span className="hidden truncate text-xs text-gray-400 sm:inline">
            {appHostOf(app.url)}
          </span>
          {isHandoff && (
            <span
              className="hidden items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700 sm:inline-flex"
              title={isZh ? '已签发安全免登票据 (/auth/ibot-embed)' : 'Signed SSO handoff ticket active'}
            >
              <ShieldCheck className="size-3" />
              <span>SSO</span>
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            title={isZh ? '重新加载（刷新免登票据）' : 'Reload'}
            onClick={() => void handleReload()}
            className="flex size-7 items-center justify-center rounded-lg text-gray-500 hover:bg-black/[0.05] hover:text-gray-900 dark:hover:text-white"
          >
            <RefreshCw className="size-3.5" />
          </button>
          <a
            href={app.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-7 items-center gap-1.5 rounded-full bg-black/[0.05] px-3 text-xs text-gray-700 transition hover:bg-black/[0.09] dark:bg-white/[0.08] dark:text-gray-200"
          >
            <ExternalLink className="size-3" />
            <span>{isZh ? '新标签页打开' : 'Open in new tab'}</span>
          </a>
        </div>
      </header>

      <div className="min-h-0 flex-1 bg-white dark:bg-gray-900">
        <iframe
          key={iframeKey}
          src={iframeUrl || app.url}
          title={app.name}
          className="h-full w-full border-0"
          referrerPolicy="strict-origin-when-cross-origin"
          allow="clipboard-read; clipboard-write; fullscreen"
        />
      </div>
    </div>
  );
}
