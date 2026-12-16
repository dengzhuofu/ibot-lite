import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export function SettingSection({
  title,
  description,
  children,
}: {
  title?: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2.5">
      {(title || description) && (
        <div>
          {title && (
            <h3 className="text-[13px] font-medium text-gray-800 dark:text-gray-200">{title}</h3>
          )}
          {description && (
            <p className="mt-0.5 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
              {description}
            </p>
          )}
        </div>
      )}
      <div className="overflow-hidden rounded-xl border border-black/[0.06] bg-white divide-y divide-black/[0.05] dark:border-white/[0.07] dark:bg-white/[0.02] dark:divide-white/[0.05]">
        {children}
      </div>
    </div>
  );
}

export function SettingRow({
  label,
  description,
  children,
}: {
  label: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-normal text-gray-900 dark:text-gray-100">{label}</div>
        {description && (
          <div className="mt-0.5 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
            {description}
          </div>
        )}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function PillSwitch({
  checked,
  onChange,
  disabled,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
        checked
          ? 'bg-[#0e385f] dark:bg-[#2a689e]'
          : 'bg-black/[0.14] dark:bg-white/[0.16]'
      }`}
    >
      <span
        className={`pointer-events-none block size-[18px] rounded-full bg-white shadow-sm transition-transform ${
          checked ? 'translate-x-[18px]' : 'translate-x-[2px]'
        }`}
      />
    </button>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
}

export function PillSelect({
  value,
  options,
  onChange,
  disabled = false,
  placeholder,
  variant = 'pill',
  className = '',
}: {
  value: string;
  options: SelectOption[];
  onChange: (val: string) => void;
  disabled?: boolean;
  placeholder?: string;
  variant?: 'pill' | 'field' | 'compact';
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number; minWidth: number; maxWidth: number; flipUp: boolean }>({
    top: 0,
    left: 0,
    minWidth: 160,
    maxWidth: 360,
    flipUp: false,
  });

  const selected = options.find((o) => o.value === value);
  const displayLabel = selected?.label ?? placeholder ?? options[0]?.label ?? '';

  useEffect(() => {
    if (!open) return;
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const spaceBelow = window.innerHeight - rect.bottom;
      const flipUp = spaceBelow < 240 && rect.top > spaceBelow;
      const desiredMin = Math.max(rect.width, variant === 'compact' ? 110 : 190);
      const maxWidth = Math.min(420, window.innerWidth - 24);
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - Math.min(desiredMin, maxWidth) - 12));
      setPos({
        top: flipUp ? rect.top - 6 : rect.bottom + 6,
        left,
        minWidth: Math.min(desiredMin, maxWidth),
        maxWidth,
        flipUp,
      });
    }

    const onDown = (e: MouseEvent) => {
      if (
        triggerRef.current?.contains(e.target as Node) ||
        menuRef.current?.contains(e.target as Node)
      ) {
        return;
      }
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, variant]);

  const triggerClasses =
    variant === 'field'
      ? 'flex h-9 w-full items-center justify-between gap-2 rounded-xl bg-black/[0.04] px-3 text-xs font-normal text-gray-800 transition hover:bg-black/[0.065] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-white/[0.06] dark:text-gray-100 dark:hover:bg-white/[0.1]'
      : variant === 'compact'
        ? 'inline-flex h-7 items-center gap-1.5 rounded-full bg-black/[0.05] px-2.5 text-[11.5px] font-normal text-gray-700 transition hover:bg-black/[0.085] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-white/[0.08] dark:text-gray-200 dark:hover:bg-white/[0.12]'
        : 'inline-flex h-8 items-center gap-2 rounded-full bg-black/[0.05] px-3.5 text-[13px] font-normal text-gray-800 transition hover:bg-black/[0.08] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-white/[0.08] dark:text-gray-100 dark:hover:bg-white/[0.12]';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => !disabled && setOpen((o) => !o)}
        className={`${triggerClasses} ${className}`}
      >
        <span className={`truncate ${!selected && placeholder ? 'text-gray-400' : ''}`}>
          {displayLabel}
        </span>
        <ChevronDown
          className={`size-3.5 shrink-0 opacity-55 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              minWidth: pos.minWidth,
              maxWidth: pos.maxWidth,
              transform: pos.flipUp ? 'translateY(-100%)' : undefined,
              zIndex: 10050,
            }}
            className="flex max-h-64 flex-col gap-1 overflow-y-auto rounded-2xl border border-black/[0.06] bg-white p-1.5 shadow-[0_16px_40px_-8px_rgba(14,56,95,0.18)] dark:border-white/[0.08] dark:bg-[#232327]"
          >
            {options.map((opt) => {
              const isSelected = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-[13px] transition ${
                    isSelected
                      ? 'bg-black/[0.05] text-gray-950 dark:bg-white/[0.1] dark:text-white'
                      : 'text-gray-700 hover:bg-black/[0.04] dark:text-gray-200 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate font-normal">{opt.label}</div>
                    {opt.description && (
                      <div className="text-[11px] text-gray-500 dark:text-gray-400">
                        {opt.description}
                      </div>
                    )}
                  </div>
                  {isSelected && (
                    <Check className="size-3.5 shrink-0 text-[#0e385f] dark:text-[#84bdf0]" />
                  )}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}

export function PrimaryPillButton({
  children,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-full bg-[#0e385f] px-4 text-[13px] font-normal text-white transition hover:bg-[#0a2a47] disabled:opacity-50 dark:bg-[#2a689e] dark:hover:bg-[#3579b5] ${className}`}
    >
      {children}
    </button>
  );
}

export function SecondaryPillButton({
  children,
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-full bg-black/[0.05] px-4 text-[13px] font-normal text-gray-700 transition hover:bg-black/[0.085] disabled:opacity-50 dark:bg-white/[0.08] dark:text-gray-200 dark:hover:bg-white/[0.12] ${className}`}
    >
      {children}
    </button>
  );
}
