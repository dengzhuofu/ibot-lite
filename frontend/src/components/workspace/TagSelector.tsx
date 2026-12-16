import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Tag } from 'lucide-react';

interface TagSelectorProps {
  tags: string[];
  selectedTag: string;
  onChange: (tag: string) => void;
  isZh?: boolean;
}

export function TagSelector({ tags, selectedTag, onChange, isZh = true }: TagSelectorProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs transition-colors ${
          selectedTag
            ? 'bg-[#0e385f]/[0.08] font-medium text-[#0e385f]'
            : 'text-gray-600 hover:bg-black/[0.04] hover:text-gray-900 dark:text-gray-300'
        }`}
      >
        <Tag className="size-3 opacity-70" />
        <span className="max-w-[90px] truncate">
          {selectedTag || (isZh ? '标签' : 'Tags')}
        </span>
        <ChevronDown className="size-3 opacity-60" />
      </button>

      {open && (
        <div className="absolute right-0 top-full z-40 mt-1.5 min-w-[160px] max-w-[240px] rounded-xl border border-black/[0.08] bg-white p-1 shadow-[0_12px_32px_rgba(14,56,95,0.14)] dark:border-white/[0.08] dark:bg-[#1e1e22]">
          <button
            type="button"
            onClick={() => {
              onChange('');
              setOpen(false);
            }}
            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs ${
              !selectedTag ? 'bg-black/[0.05] font-medium text-gray-900' : 'text-gray-600 hover:bg-black/[0.04]'
            }`}
          >
            <span>{isZh ? '全部标签' : 'All tags'}</span>
            {!selectedTag && <Check className="size-3.5" />}
          </button>
          {tags.length === 0 ? (
            <div className="px-2.5 py-2 text-[11px] text-gray-400">
              {isZh ? '暂无可用标签' : 'No tags yet'}
            </div>
          ) : (
            <div className="max-h-52 overflow-y-auto">
              {tags.map((tag) => {
                const active = selectedTag === tag;
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => {
                      onChange(active ? '' : tag);
                      setOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs ${
                      active
                        ? 'bg-[#0e385f]/[0.08] font-medium text-[#0e385f]'
                        : 'text-gray-700 hover:bg-black/[0.04]'
                    }`}
                  >
                    <span className="truncate">{tag}</span>
                    {active && <Check className="size-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
