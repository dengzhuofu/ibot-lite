import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Globe } from 'lucide-react';

export const WORKSPACE_LOCALES = [
  { code: '', labelZh: '默认', labelEn: 'Default' },
  { code: 'zh-CN', labelZh: '简体中文', labelEn: 'Simplified Chinese' },
  { code: 'en-US', labelZh: 'English', labelEn: 'English' },
  { code: 'zh-TW', labelZh: '繁體中文', labelEn: 'Traditional Chinese' },
];

interface LanguageModeSelectProps {
  value: string;
  onChange: (locale: string) => void;
  translatedLocales?: string[];
  isZh?: boolean;
}

export function LanguageModeSelect({
  value,
  onChange,
  translatedLocales = [],
  isZh = true,
}: LanguageModeSelectProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const current = WORKSPACE_LOCALES.find((l) => l.code === value) || WORKSPACE_LOCALES[0];

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] transition-colors ${
          value
            ? 'border-[#0e385f]/25 bg-[#0e385f]/[0.07] font-medium text-[#0e385f]'
            : 'border-black/[0.08] bg-white text-gray-600 hover:bg-gray-50 dark:border-white/[0.1] dark:bg-transparent dark:text-gray-300'
        }`}
        title={isZh ? '多语言资源本地化 (meta.i18n)' : 'Localized resource content (meta.i18n)'}
      >
        <Globe className="size-3" />
        <span>{isZh ? current.labelZh : current.labelEn}</span>
        <ChevronDown className="size-3 opacity-60" />
      </button>

      {open && (
        <div className="absolute right-0 top-full z-50 mt-1.5 w-44 rounded-xl border border-black/[0.08] bg-white p-1 shadow-[0_12px_32px_rgba(14,56,95,0.14)] dark:border-white/[0.08] dark:bg-[#1e1e22]">
          <div className="px-2 py-1 text-[10.5px] font-medium text-gray-400">
            {isZh ? '编辑语言版本' : 'Editing language'}
          </div>
          {WORKSPACE_LOCALES.map((loc) => {
            const hasTrans = Boolean(loc.code && translatedLocales.includes(loc.code));
            const active = loc.code === value;
            return (
              <button
                key={loc.code || 'default'}
                type="button"
                onClick={() => {
                  onChange(loc.code);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                  active
                    ? 'bg-[#0e385f]/[0.08] font-medium text-[#0e385f]'
                    : 'text-gray-700 hover:bg-black/[0.04] dark:text-gray-200 dark:hover:bg-white/[0.06]'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <span>{isZh ? loc.labelZh : loc.labelEn}</span>
                  {hasTrans && (
                    <span
                      className="size-1.5 rounded-full bg-emerald-500"
                      title={isZh ? '已配置翻译' : 'Translated'}
                    />
                  )}
                </span>
                {active && <Check className="size-3.5" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
