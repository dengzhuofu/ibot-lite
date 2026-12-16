import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  size?: 'sm' | 'md' | 'lg';
  maxWidthClass?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

const SIZE_MAP = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
};

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  size,
  maxWidthClass,
  children,
  footer,
}: ModalProps) {
  const widthCls = maxWidthClass || (size ? SIZE_MAP[size] : 'max-w-lg');
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={`flex max-h-[calc(100dvh-3rem)] w-full flex-col overflow-hidden rounded-[20px] bg-white shadow-[0_24px_64px_-12px_rgba(0,0,0,0.18)] ring-1 ring-black/[0.06] dark:bg-[#1c1c1f] dark:ring-white/[0.08] ${widthCls}`}
      >
        {(title || subtitle) && (
          <div className="flex shrink-0 items-start justify-between gap-3 px-6 pt-5 pb-3">
            <div className="min-w-0">
              {title && (
                <h2 className="text-[18px] font-normal tracking-tight text-gray-900 dark:text-white">
                  {title}
                </h2>
              )}
              {subtitle && (
                <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{subtitle}</p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="flex size-7 shrink-0 items-center justify-center rounded-lg text-gray-400 transition hover:bg-black/[0.05] hover:text-gray-700 dark:text-gray-500 dark:hover:bg-white/[0.08] dark:hover:text-gray-200"
            >
              <X className="size-4" strokeWidth={1.75} />
            </button>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-2">{children}</div>

        {footer && (
          <div className="flex shrink-0 items-center justify-end gap-2 px-6 pt-3 pb-5">{footer}</div>
        )}
      </div>
    </div>,
    document.body
  );
}
