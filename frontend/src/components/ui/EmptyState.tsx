import type { ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { SecondaryPillButton } from '@/components/ui/SettingPrimitives';

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  variant?: 'page' | 'compact';
}

export function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  onAction,
  variant = 'page',
}: EmptyStateProps) {
  if (variant === 'compact') {
    return (
      <div className="flex w-full max-w-[18.5rem] items-center gap-3 rounded-2xl border border-dashed border-black/[0.09] px-4 py-3.5 text-left transition-colors hover:border-black/[0.15] dark:border-white/[0.1] dark:hover:border-white/[0.18]">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-black/[0.04] text-gray-400 dark:bg-white/[0.06] dark:text-gray-500">
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-normal text-gray-700 dark:text-gray-200">
            {title}
          </div>
          {description && (
            <div className="mt-0.5 line-clamp-1 text-[11px] text-gray-400 dark:text-gray-500">
              {description}
            </div>
          )}
          {actionLabel && onAction && (
            <button
              type="button"
              onClick={onAction}
              className="mt-1.5 inline-flex items-center gap-1 text-[11.5px] font-normal text-[#0e385f] hover:underline dark:text-[#84bdf0]"
            >
              <Plus className="size-3" />
              <span>{actionLabel}</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-xs flex-col items-center justify-center py-16 text-center">
      <div className="flex size-11 items-center justify-center rounded-2xl bg-black/[0.04] text-gray-400 dark:bg-white/[0.06] dark:text-gray-500">
        {icon}
      </div>
      <div className="mt-3 text-[13.5px] font-normal text-gray-700 dark:text-gray-200">
        {title}
      </div>
      {description && (
        <p className="mt-1 text-xs leading-relaxed text-gray-400 dark:text-gray-500">
          {description}
        </p>
      )}
      {actionLabel && onAction && (
        <div className="mt-4">
          <SecondaryPillButton type="button" onClick={onAction}>
            <Plus className="size-3.5" />
            <span>{actionLabel}</span>
          </SecondaryPillButton>
        </div>
      )}
    </div>
  );
}
