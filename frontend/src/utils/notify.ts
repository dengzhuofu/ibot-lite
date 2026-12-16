import { toast } from 'sonner';

/**
 * Show a deduplicated, theme-aware auto-update toast notification.
 * Using a fixed toast id prevents rapid switch/select changes from stacking.
 */
export function notifyUpdated(isZh: boolean, message?: string) {
  toast.success(message ?? (isZh ? '设置已更新' : 'Settings updated'), {
    id: 'ibot-auto-update',
    duration: 2000,
  });
}
