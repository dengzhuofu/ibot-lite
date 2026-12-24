import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';

function pad2(n: number) {
  return String(n).padStart(2, '0');
}

function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function parseIsoDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function formatDisplay(s: string): string {
  return s ? s.replace(/-/g, '/') : '';
}

export function DateRangePicker({
  startDate,
  endDate,
  onChange,
  isZh,
}: {
  startDate: string;
  endDate: string;
  onChange: (start: string, end: string) => void;
  isZh: boolean;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number; flipUp: boolean } | null>(null);

  const computePos = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const width = 280;
    const pad = 12;
    const spaceBelow = window.innerHeight - rect.bottom - pad;
    const flipUp = spaceBelow < 320 && rect.top > spaceBelow;
    const left = Math.max(pad, Math.min(rect.right - width, window.innerWidth - width - pad));
    return {
      top: Math.round(flipUp ? rect.top - 6 : rect.bottom + 6),
      left: Math.round(left),
      flipUp,
    };
  }, []);

  const today = useMemo(() => new Date(), []);
  const todayKey = useMemo(() => toIsoDate(today), [today]);

  const [viewYear, setViewYear] = useState(() =>
    endDate ? parseIsoDate(endDate).getFullYear() : today.getFullYear()
  );
  const [viewMonth, setViewMonth] = useState(() =>
    endDate ? parseIsoDate(endDate).getMonth() : today.getMonth()
  );
  const [draftStart, setDraftStart] = useState('');
  const [draftEnd, setDraftEnd] = useState('');
  const [hoverDate, setHoverDate] = useState('');

  useLayoutEffect(() => {
    if (!open) return;
    setPos(computePos());
  }, [open, computePos]);

  useEffect(() => {
    if (!open) return;
    const updatePos = () => setPos(computePos());
    const onDown = (e: MouseEvent) => {
      if (
        triggerRef.current?.contains(e.target as Node) ||
        popoverRef.current?.contains(e.target as Node)
      ) {
        return;
      }
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', updatePos);
    window.addEventListener('scroll', updatePos, true);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updatePos);
      window.removeEventListener('scroll', updatePos, true);
    };
  }, [open, computePos]);

  const toggleOpen = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const base = endDate ? parseIsoDate(endDate) : new Date();
    setViewYear(base.getFullYear());
    setViewMonth(base.getMonth());
    setDraftStart(startDate);
    setDraftEnd(endDate);
    setHoverDate('');
    setPos(computePos());
    setOpen(true);
  };

  const previewRange = useMemo(() => {
    if (draftStart && !draftEnd && hoverDate) {
      return draftStart <= hoverDate
        ? { start: draftStart, end: hoverDate }
        : { start: hoverDate, end: draftStart };
    }
    return { start: draftStart || startDate, end: draftEnd || endDate };
  }, [draftStart, draftEnd, hoverDate, startDate, endDate]);

  const cells = useMemo(() => {
    const first = new Date(viewYear, viewMonth, 1);
    const startOffset = first.getDay();
    const gridStart = new Date(viewYear, viewMonth, 1 - startOffset);
    const out: {
      key: string;
      day: number;
      inMonth: boolean;
      isFuture: boolean;
      isToday: boolean;
    }[] = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      const key = toIsoDate(d);
      out.push({
        key,
        day: d.getDate(),
        inMonth: d.getMonth() === viewMonth,
        isFuture: key > todayKey,
        isToday: key === todayKey,
      });
    }
    return out;
  }, [viewYear, viewMonth, todayKey]);

  const canGoNext =
    viewYear < today.getFullYear() ||
    (viewYear === today.getFullYear() && viewMonth < today.getMonth());

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (!canGoNext) return;
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const pickDay = (key: string, isFuture: boolean) => {
    if (isFuture) return;
    if (!draftStart || (draftStart && draftEnd)) {
      setDraftStart(key);
      setDraftEnd('');
      setHoverDate(key);
    } else {
      const [s, e] = draftStart <= key ? [draftStart, key] : [key, draftStart];
      setDraftStart(s);
      setDraftEnd(e);
      onChange(s, e);
      setOpen(false);
    }
  };

  const monthTitle = isZh
    ? `${viewYear}年${viewMonth + 1}月`
    : new Date(viewYear, viewMonth, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });

  const weekdays = isZh
    ? ['日', '一', '二', '三', '四', '五', '六']
    : ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggleOpen}
        className="inline-flex h-8 items-center gap-2 rounded-full bg-black/[0.05] px-3.5 text-[13px] tabular-nums text-gray-800 transition-colors hover:bg-black/[0.08] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0e385f]/25 dark:bg-white/[0.08] dark:text-gray-100 dark:hover:bg-white/[0.12] dark:focus-visible:ring-[#5ba4e5]/30"
      >
        <Calendar className="size-3.5 shrink-0 text-gray-500 dark:text-gray-400" />
        <span className="whitespace-nowrap">
          {formatDisplay(startDate)} – {formatDisplay(endDate)}
        </span>
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={popoverRef}
            style={{
              position: 'fixed',
              top: pos.top,
              left: pos.left,
              width: 280,
              transform: pos.flipUp ? 'translateY(-100%)' : undefined,
              zIndex: 10050,
            }}
            className="select-none rounded-2xl bg-white p-3.5 shadow-[0_16px_40px_-8px_rgba(14,56,95,0.18)] dark:bg-[#232327] dark:shadow-[0_16px_40px_-8px_rgba(0,0,0,0.5)]"
          >
            <div className="mb-2.5 flex items-center justify-between">
              <button
                type="button"
                onClick={prevMonth}
                className="flex size-7 items-center justify-center rounded-full text-gray-500 transition hover:bg-black/[0.05] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
              >
                <ChevronLeft className="size-4" />
              </button>
              <span className="text-[13px] font-medium tabular-nums text-gray-900 dark:text-white">
                {monthTitle}
              </span>
              <button
                type="button"
                disabled={!canGoNext}
                onClick={nextMonth}
                className="flex size-7 items-center justify-center rounded-full text-gray-500 transition hover:bg-black/[0.05] hover:text-gray-900 disabled:pointer-events-none disabled:opacity-30 dark:text-gray-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
              >
                <ChevronRight className="size-4" />
              </button>
            </div>

            <div className="mb-1 grid grid-cols-7 text-center text-[11px] text-gray-400 dark:text-gray-500">
              {weekdays.map((wd) => (
                <span key={wd} className="py-1">
                  {wd}
                </span>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-y-0.5 text-center text-xs tabular-nums">
              {cells.map((cell) => {
                const isStart = Boolean(previewRange.start && cell.key === previewRange.start);
                const isEnd = Boolean(previewRange.end && cell.key === previewRange.end);
                const isEdge = isStart || isEnd;
                const inBetween = Boolean(
                  previewRange.start &&
                    previewRange.end &&
                    cell.key > previewRange.start &&
                    cell.key < previewRange.end
                );
                const rangeBg = inBetween
                  ? 'bg-[#0e385f]/10 dark:bg-[#2a689e]/20'
                  : isStart && previewRange.end && previewRange.start !== previewRange.end
                    ? 'bg-gradient-to-r from-transparent from-50% to-[#0e385f]/10 to-50% dark:to-[#2a689e]/20'
                    : isEnd && previewRange.start && previewRange.start !== previewRange.end
                      ? 'bg-gradient-to-l from-transparent from-50% to-[#0e385f]/10 to-50% dark:to-[#2a689e]/20'
                      : '';
                return (
                  <div key={cell.key} className={`relative flex h-8 items-center justify-center ${rangeBg}`}>
                    <button
                      type="button"
                      disabled={cell.isFuture}
                      onMouseEnter={() => {
                        if (draftStart && !draftEnd && !cell.isFuture) setHoverDate(cell.key);
                      }}
                      onClick={() => pickDay(cell.key, cell.isFuture)}
                      className={`relative flex size-7 items-center justify-center rounded-full transition-colors ${
                        isEdge
                          ? 'bg-[#0e385f] font-medium text-white dark:bg-[#2a689e]'
                          : cell.isFuture
                            ? 'cursor-default text-gray-300 dark:text-gray-700'
                            : cell.inMonth
                              ? 'text-gray-800 hover:bg-black/[0.06] dark:text-gray-100 dark:hover:bg-white/[0.1]'
                              : 'text-gray-400 hover:bg-black/[0.04] dark:text-gray-600 dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      {cell.day}
                      {cell.isToday && !isEdge && (
                        <span className="absolute bottom-0.5 left-1/2 size-1 -translate-x-1/2 rounded-full bg-[#0e385f] dark:bg-[#5ba4e5]" />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
