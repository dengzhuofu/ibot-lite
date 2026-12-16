import { useState } from 'react';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { PrimaryPillButton, SecondaryPillButton } from '@/components/ui/SettingPrimitives';
import { useAuthStore } from '@/stores/auth';
import { useUiStore } from '@/stores/ui';

export function AiTermsModal() {
  const { config, refreshUser, logout } = useAuthStore();
  const { locale, t } = useUiStore();
  const [submitting, setSubmitting] = useState(false);

  if (!config) return null;
  const title = locale === 'zh-CN' ? config.ai_terms.title_zh : config.ai_terms.title_en;
  const content = locale === 'zh-CN' ? config.ai_terms.content_zh : config.ai_terms.content_en;

  const handleAccept = async () => {
    setSubmitting(true);
    try {
      await api.acceptTerms();
      await refreshUser();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        className="flex max-h-[82dvh] w-full max-w-[52rem] flex-col overflow-hidden rounded-[20px] bg-white shadow-[0_24px_64px_-12px_rgba(0,0,0,0.22)] ring-1 ring-black/[0.06] dark:bg-[#1c1c1f] dark:ring-white/[0.08]"
      >
        <div className="px-8 pt-6 pb-3">
          <h2 className="text-[20px] font-normal tracking-tight text-gray-900 dark:text-white">
            {title}
          </h2>
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            Version {config.ai_terms.version}
          </p>
        </div>

        <div className="flex-1 overflow-y-auto px-8 py-4 text-[14px] leading-7 whitespace-pre-wrap text-gray-700 dark:text-gray-200">
          {content}
        </div>

        <div className="flex items-center justify-end gap-2.5 px-8 pt-3 pb-5">
          <SecondaryPillButton
            type="button"
            onClick={async () => {
              await logout();
              window.location.href = '/auth?state=logout';
            }}
          >
            {t('terms.decline')}
          </SecondaryPillButton>
          <PrimaryPillButton type="button" disabled={submitting} onClick={handleAccept}>
            {t('terms.accept')}
          </PrimaryPillButton>
        </div>
      </div>
    </div>
  );
}
