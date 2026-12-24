import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { MarkdownContent } from '@/components/chat/MarkdownContent';
import { PrimaryPillButton, SecondaryPillButton } from '@/components/ui/SettingPrimitives';
import { useAuthStore } from '@/stores/auth';
import { useUiStore } from '@/stores/ui';

export interface AiTermsModalProps {
  preview?: boolean;
  previewTitle?: string;
  previewContent?: string;
  previewVersion?: string;
  onClosePreview?: () => void;
}

export function AiTermsModal({
  preview = false,
  previewTitle,
  previewContent,
  previewVersion,
  onClosePreview,
}: AiTermsModalProps = {}) {
  const { config, refreshUser, logout } = useAuthStore();
  const { locale } = useUiStore();
  const isZh = locale === 'zh-CN';

  const [agreed, setAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  if (!preview && !config) return null;

  const title = preview
    ? previewTitle?.trim() || (isZh ? 'iBot 企业人工智能使用须知' : 'iBot Enterprise AI Usage Terms')
    : locale === 'zh-CN'
      ? config!.ai_terms.title_zh
      : config!.ai_terms.title_en;

  const content = preview
    ? previewContent || ''
    : locale === 'zh-CN'
      ? config!.ai_terms.content_zh
      : config!.ai_terms.content_en;

  const version = preview ? previewVersion || '1.0' : config!.ai_terms.version;

  const handleAccept = async () => {
    if (!agreed) return;
    if (preview) {
      onClosePreview?.();
      return;
    }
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
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
      onClick={() => preview && onClosePreview?.()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-terms-title"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[84dvh] w-full max-w-[820px] flex-col overflow-hidden rounded-[20px] bg-white shadow-[0_20px_50px_-12px_rgba(0,0,0,0.2)] dark:bg-[#1c1c1f]"
      >
        {/* Minimalist Centered Header */}
        <div className="relative px-8 pt-7 pb-3 text-center">
          <div className="inline-flex items-baseline justify-center gap-2">
            <h2
              id="ai-terms-title"
              className="text-[18px] font-semibold tracking-tight text-gray-900 dark:text-white"
            >
              {title}
            </h2>
            <span className="font-mono text-[11px] text-gray-400 tabular-nums dark:text-gray-500">
              v{version}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
            {isZh
              ? '使用前请阅读以下须知，确认同意后继续。'
              : 'Please review the notice below before continuing.'}
          </p>

          {preview && (
            <button
              type="button"
              onClick={onClosePreview}
              aria-label={isZh ? '关闭预览' : 'Close preview'}
              className="absolute top-5 right-5 flex size-7 items-center justify-center rounded-full text-gray-400 transition-colors hover:bg-black/[0.05] hover:text-gray-800 dark:hover:bg-white/[0.08] dark:hover:text-white"
            >
              <X className="size-4" />
            </button>
          )}
        </div>

        {/* Clean Borderless Scrollable Terms Content */}
        <div className="min-h-0 flex-1 overflow-y-auto px-8 py-4 text-[13.5px] leading-[1.8] text-gray-700 dark:text-gray-300 [&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:text-[15.5px] [&_h1]:font-semibold [&_h1]:text-gray-900 dark:[&_h1]:text-white [&_h2]:mt-4 [&_h2]:mb-1.5 [&_h2]:text-[14.5px] [&_h2]:font-semibold [&_h2]:text-gray-900 dark:[&_h2]:text-white [&_h3]:mt-4 [&_h3]:mb-1.5 [&_h3]:text-[13.5px] [&_h3]:font-semibold [&_h3]:text-gray-900 dark:[&_h3]:text-white [&_h3:first-child]:mt-0 [&_p]:my-1.5">
          {content.trim() ? (
            <MarkdownContent content={content} polishEmoji={false} />
          ) : (
            <div className="py-10 text-center text-xs text-gray-400">
              {isZh ? '暂未填写条款内容' : 'No notice content yet'}
            </div>
          )}
        </div>

        {/* Minimalist Footer */}
        <div className="space-y-4 px-8 pt-3 pb-6">
          <label className="flex cursor-pointer items-center gap-2.5 select-none">
            <input
              type="checkbox"
              checked={agreed}
              onChange={(e) => setAgreed(e.target.checked)}
              className="sr-only"
            />
            <span
              className={`flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                agreed
                  ? 'border-[#0e385f] bg-[#0e385f] text-white dark:border-[#5ca4e6] dark:bg-[#5ca4e6] dark:text-gray-950'
                  : 'border-gray-300 bg-transparent dark:border-gray-600'
              }`}
            >
              {agreed && <Check className="size-2.5" strokeWidth={3} />}
            </span>
            <span className="text-xs text-gray-600 dark:text-gray-300">
              {isZh ? '我已阅读并同意上述 AI 使用须知' : 'I have read and agree to the AI usage notice'}
            </span>
          </label>

          <div className="flex items-center justify-end gap-2">
            {preview ? (
              <>
                <SecondaryPillButton type="button" onClick={onClosePreview}>
                  {isZh ? '取消' : 'Close'}
                </SecondaryPillButton>
                <PrimaryPillButton type="button" disabled={!agreed} onClick={handleAccept}>
                  {isZh ? '同意并继续' : 'Agree & Continue'}
                </PrimaryPillButton>
              </>
            ) : (
              <>
                <SecondaryPillButton
                  type="button"
                  onClick={async () => {
                    await logout();
                    window.location.href = '/auth?state=logout';
                  }}
                >
                  {isZh ? '退出登录' : 'Sign Out'}
                </SecondaryPillButton>
                <PrimaryPillButton
                  type="button"
                  disabled={!agreed || submitting}
                  onClick={handleAccept}
                >
                  {submitting
                    ? isZh
                      ? '提交中...'
                      : 'Submitting...'
                    : isZh
                      ? '同意并继续'
                      : 'Agree & Continue'}
                </PrimaryPillButton>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
