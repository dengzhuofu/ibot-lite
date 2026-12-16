import { AlertTriangle, X } from 'lucide-react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message?: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  danger?: boolean;
  loading?: boolean;
  isZh?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel?: () => void;
  onClose?: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  description,
  confirmLabel,
  cancelLabel,
  destructive,
  danger,
  loading = false,
  isZh = true,
  onConfirm,
  onCancel,
  onClose,
}: ConfirmDialogProps) {
  if (!open) return null;
  const handleDismiss = onCancel ?? onClose ?? (() => {});
  const isDestructive = danger ?? destructive ?? true;
  const bodyText = message ?? description ?? '';

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      onClick={() => !loading && handleDismiss()}
    >
      <div
        className="w-full max-w-[400px] overflow-hidden rounded-[20px] bg-white shadow-[0_24px_64px_-12px_rgba(0,0,0,0.22)] ring-1 ring-black/[0.06] dark:bg-[#1c1c1f] dark:ring-white/[0.08]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3 px-5 pt-5 pb-3">
          <div
            className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl ${
              isDestructive
                ? 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400'
                : 'bg-[#0e385f]/[0.08] text-[#0e385f] dark:bg-[#2a689e]/20 dark:text-[#84bdf0]'
            }`}
          >
            <AlertTriangle className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-[14px] font-semibold text-gray-900 dark:text-white">{title}</h3>
            {bodyText && (
              <p className="mt-1 text-[12.5px] leading-relaxed text-gray-500 dark:text-gray-400">
                {bodyText}
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={handleDismiss}
            className="flex size-7 shrink-0 items-center justify-center rounded-full text-gray-400 transition-colors hover:bg-black/[0.05] hover:text-gray-700"
          >
            <X className="size-4" />
          </button>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-black/[0.05] bg-gray-50/70 px-5 py-3 dark:border-white/[0.06] dark:bg-white/[0.02]">
          <button
            type="button"
            disabled={loading}
            onClick={handleDismiss}
            className="h-8 rounded-full px-3.5 text-xs font-medium text-gray-600 transition-colors hover:bg-black/[0.05] hover:text-gray-900 dark:text-gray-300 dark:hover:bg-white/[0.08]"
          >
            {cancelLabel || (isZh ? '取消' : 'Cancel')}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void onConfirm()}
            className={`h-8 rounded-full px-4 text-xs font-medium text-white transition-colors disabled:opacity-50 ${
              isDestructive
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-[#0e385f] hover:bg-[#0a2c4b]'
            }`}
          >
            {confirmLabel || (isZh ? '确认' : 'Confirm')}
          </button>
        </div>
      </div>
    </div>
  );
}
