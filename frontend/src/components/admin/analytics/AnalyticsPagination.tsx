import { ChevronLeft, ChevronRight } from 'lucide-react';
import { PillSelect } from '@/components/ui/SettingPrimitives';

export function AnalyticsPagination({
  page,
  total,
  perPage,
  onPageChange,
  onPerPageChange,
  isZh,
  disabled = false,
}: {
  page: number;
  total: number;
  perPage: number;
  onPageChange: (next: number) => void;
  onPerPageChange: (next: number) => void;
  isZh: boolean;
  disabled?: boolean;
}) {
  if (total <= 0) return null;
  const totalPages = Math.max(1, Math.ceil(total / perPage));

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-2 pt-4 text-xs text-gray-500 dark:text-gray-400 ${
        disabled ? 'pointer-events-none opacity-60' : ''
      }`}
    >
      <div className="flex items-center gap-2 tabular-nums">
        <span>
          {isZh ? `共 ${total.toLocaleString()} 条记录` : `Total ${total.toLocaleString()} records`}
        </span>
        <PillSelect
          variant="compact"
          value={String(perPage)}
          options={[
            { value: '10', label: isZh ? '10 条/页' : '10 / page' },
            { value: '20', label: isZh ? '20 条/页' : '20 / page' },
            { value: '50', label: isZh ? '50 条/页' : '50 / page' },
          ]}
          onChange={(v) => {
            onPerPageChange(Number(v) || 10);
            onPageChange(1);
          }}
        />
      </div>

      <div className="flex items-center gap-1.5 tabular-nums">
        <button
          type="button"
          disabled={disabled || page <= 1}
          onClick={() => onPageChange(Math.max(1, page - 1))}
          className="flex size-7 items-center justify-center rounded-lg bg-black/[0.04] text-gray-600 transition hover:bg-black/[0.08] disabled:opacity-40 dark:bg-white/[0.06] dark:text-gray-300"
        >
          <ChevronLeft className="size-3.5" />
        </button>
        <span className="px-2">
          {page} / {totalPages}
        </span>
        <button
          type="button"
          disabled={disabled || page >= totalPages}
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
          className="flex size-7 items-center justify-center rounded-lg bg-black/[0.04] text-gray-600 transition hover:bg-black/[0.08] disabled:opacity-40 dark:bg-white/[0.06] dark:text-gray-300"
        >
          <ChevronRight className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
