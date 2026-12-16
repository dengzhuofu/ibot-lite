import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Plus } from 'lucide-react';

export interface SplitActionItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  visible?: boolean;
}

interface SplitCreateButtonProps {
  primaryLabel: string;
  onPrimaryClick: () => void;
  actions?: SplitActionItem[];
}

export function SplitCreateButton({
  primaryLabel,
  onPrimaryClick,
  actions = [],
}: SplitCreateButtonProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const visibleActions = actions.filter((a) => a.visible !== false);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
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
  }, [open]);

  if (visibleActions.length === 0) {
    return (
      <button
        type="button"
        onClick={onPrimaryClick}
        className="inline-flex h-8.5 items-center gap-1.5 rounded-full bg-[#0e385f] px-4 text-[13px] font-medium text-white shadow-xs transition hover:bg-[#124575] dark:bg-[#2a689e] dark:hover:bg-[#3478b3]"
      >
        <Plus className="size-3.5" strokeWidth={2.2} />
        <span>{primaryLabel}</span>
      </button>
    );
  }

  return (
    <div ref={rootRef} className="relative inline-flex items-center">
      <div className="inline-flex h-8.5 items-center overflow-hidden rounded-full bg-[#0e385f] text-[13px] font-medium text-white shadow-xs dark:bg-[#2a689e]">
        <button
          type="button"
          onClick={onPrimaryClick}
          className="inline-flex h-full items-center gap-1.5 pr-3 pl-3.5 transition hover:bg-white/10"
        >
          <Plus className="size-3.5" strokeWidth={2.2} />
          <span>{primaryLabel}</span>
        </button>
        <span className="h-4 w-px bg-white/20" aria-hidden="true" />
        <button
          type="button"
          aria-label="More actions"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="flex h-full items-center justify-center pr-2.5 pl-2 transition hover:bg-white/10"
        >
          <ChevronDown className="size-3.5" strokeWidth={2.2} />
        </button>
      </div>

      {open && (
        <div
          role="menu"
          className="absolute top-full right-0 z-50 mt-1.5 min-w-[11rem] rounded-2xl bg-white p-1.5 text-[13px] text-gray-800 shadow-[0_12px_36px_-8px_rgba(0,0,0,0.16)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:text-gray-100 dark:ring-white/[0.08]"
        >
          {visibleActions.map((act) => (
            <button
              key={act.id}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                act.onClick();
              }}
              className="flex h-8 w-full items-center gap-2 rounded-xl px-2.5 text-left transition hover:bg-gray-100 dark:hover:bg-white/[0.08]"
            >
              {act.icon && <span className="shrink-0 text-gray-500 dark:text-gray-400">{act.icon}</span>}
              <span className="truncate">{act.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
