import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, GitCompare, History, RotateCcw, X } from 'lucide-react';
import type { ResourceVersionItem } from '@/api/client';

interface DiffLine {
  type: 'same' | 'add' | 'del';
  text: string;
  oldLine?: number;
  newLine?: number;
}

function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = (before || '').split('\n');
  const b = (after || '').split('\n');
  const m = a.length;
  const n = b.length;

  // Guard LCS memory for huge files
  if (m * n > 120_000) {
    const out: DiffLine[] = [];
    const maxLen = Math.max(m, n);
    for (let i = 0; i < maxLen; i += 1) {
      if (a[i] === b[i]) {
        out.push({ type: 'same', text: a[i] ?? '', oldLine: i + 1, newLine: i + 1 });
      } else {
        if (i < m) out.push({ type: 'del', text: a[i], oldLine: i + 1 });
        if (i < n) out.push({ type: 'add', text: b[i], newLine: i + 1 });
      }
    }
    return out;
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ type: 'same', text: a[i], oldLine: i + 1, newLine: j + 1 });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: 'del', text: a[i], oldLine: i + 1 });
      i += 1;
    } else {
      out.push({ type: 'add', text: b[j], newLine: j + 1 });
      j += 1;
    }
  }
  while (i < m) {
    out.push({ type: 'del', text: a[i], oldLine: i + 1 });
    i += 1;
  }
  while (j < n) {
    out.push({ type: 'add', text: b[j], newLine: j + 1 });
    j += 1;
  }
  return out;
}

interface DiffViewerModalProps {
  open: boolean;
  title?: string;
  beforeLabel?: string;
  afterLabel?: string;
  beforeContent: string;
  afterContent: string;
  allowEditDraft?: boolean;
  isZh?: boolean;
  onApply?: (newContent: string) => void;
  onClose: () => void;
}

export function DiffViewerModal({
  open,
  title,
  beforeLabel,
  afterLabel,
  beforeContent,
  afterContent,
  allowEditDraft = false,
  isZh = true,
  onApply,
  onClose,
}: DiffViewerModalProps) {
  const [draft, setDraft] = useState(afterContent);

  useEffect(() => {
    if (open) setDraft(afterContent);
  }, [open, afterContent]);

  const lines = useMemo(
    () => computeLineDiff(beforeContent, allowEditDraft ? draft : afterContent),
    [beforeContent, afterContent, draft, allowEditDraft]
  );

  if (!open) return null;

  const addedCount = lines.filter((l) => l.type === 'add').length;
  const removedCount = lines.filter((l) => l.type === 'del').length;

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="flex h-[min(78vh,680px)] w-full max-w-[920px] flex-col overflow-hidden rounded-[20px] bg-white shadow-[0_24px_64px_-12px_rgba(0,0,0,0.24)] ring-1 ring-black/[0.06] dark:bg-[#1c1c1f] dark:ring-white/[0.08]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-black/[0.06] px-5 py-3.5 dark:border-white/[0.07]">
          <div className="flex items-center gap-2.5">
            <GitCompare className="size-4 text-[#0e385f] dark:text-[#84bdf0]" />
            <h3 className="text-[14px] font-semibold text-gray-900 dark:text-white">
              {title || (isZh ? '对比修订' : 'Compare Revision')}
            </h3>
            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
              +{addedCount}
            </span>
            <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700">
              -{removedCount}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex size-7 items-center justify-center rounded-full text-gray-400 hover:bg-black/[0.05] hover:text-gray-700"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="flex items-center justify-between border-b border-black/[0.05] bg-gray-50/80 px-5 py-2 text-[11.5px] text-gray-500 dark:border-white/[0.06] dark:bg-white/[0.02]">
          <span>
            {beforeLabel || (isZh ? '基准版本' : 'Baseline')} →{' '}
            <strong className="text-gray-800 dark:text-gray-200">
              {afterLabel || (isZh ? '当前编辑内容' : 'Current Draft')}
            </strong>
          </span>
          {allowEditDraft && (
            <span className="text-[11px] text-gray-400">
              {isZh ? '可在下方直接微调右侧草稿并应用' : 'Edit draft below and apply'}
            </span>
          )}
        </div>

        <div className={`min-h-0 flex-1 overflow-auto ${allowEditDraft ? 'grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-black/[0.06]' : ''}`}>
          <div className="h-full overflow-auto bg-[#fafafa] p-3 font-mono text-[12px] leading-relaxed dark:bg-[#141417]">
            {lines.length === 0 ? (
              <div className="py-10 text-center text-gray-400">
                {isZh ? '无内容差异' : 'No differences'}
              </div>
            ) : (
              lines.map((line, idx) => (
                <div
                  key={idx}
                  className={`flex gap-2 whitespace-pre-wrap break-all px-2 py-0.5 ${
                    line.type === 'add'
                      ? 'bg-emerald-50/90 text-emerald-900 dark:bg-emerald-500/15 dark:text-emerald-200'
                      : line.type === 'del'
                        ? 'bg-red-50/90 text-red-900 line-through decoration-red-400/60 dark:bg-red-500/15 dark:text-red-200'
                        : 'text-gray-700 dark:text-gray-300'
                  }`}
                >
                  <span className="w-7 shrink-0 select-none text-right text-[10.5px] text-gray-400">
                    {line.oldLine ?? ''}
                  </span>
                  <span className="w-7 shrink-0 select-none text-right text-[10.5px] text-gray-400">
                    {line.newLine ?? ''}
                  </span>
                  <span className="w-3 shrink-0 select-none font-semibold">
                    {line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '}
                  </span>
                  <span className="min-w-0 flex-1">{line.text || ' '}</span>
                </div>
              ))
            )}
          </div>

          {allowEditDraft && (
            <div className="flex h-full flex-col bg-white p-3 dark:bg-[#1c1c1f]">
              <div className="mb-1.5 text-[11px] font-medium text-gray-500">
                {isZh ? '实时修订草稿' : 'Editable Draft'}
              </div>
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                className="min-h-0 flex-1 resize-none rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] p-3 font-mono text-[12px] leading-relaxed text-gray-800 outline-none dark:text-gray-100"
              />
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-black/[0.06] px-5 py-3 dark:border-white/[0.07]">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-full px-3.5 text-xs font-medium text-gray-600 hover:bg-black/[0.05]"
          >
            {isZh ? '关闭' : 'Close'}
          </button>
          {allowEditDraft && onApply && (
            <button
              type="button"
              onClick={() => {
                onApply(draft);
                onClose();
              }}
              className="h-8 rounded-full bg-[#0e385f] px-4 text-xs font-medium text-white hover:bg-[#0a2c4b]"
            >
              {isZh ? '应用到编辑器' : 'Apply to Editor'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

interface VersionHistoryBarProps {
  versions: ResourceVersionItem[];
  loading?: boolean;
  isZh?: boolean;
  canPromote?: boolean;
  onCompareVersion?: (version: ResourceVersionItem) => void;
  onPromoteVersion?: (version: ResourceVersionItem) => Promise<void>;
}

export function VersionHistoryBar({
  versions,
  loading = false,
  isZh = true,
  canPromote = true,
  onCompareVersion,
  onPromoteVersion,
}: VersionHistoryBarProps) {
  const [open, setOpen] = useState(false);
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  if (!versions.length && !loading) return null;
  const latest = versions[0];

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-7 items-center gap-1.5 rounded-full bg-black/[0.045] px-2.5 text-[11.5px] text-gray-600 transition-colors hover:bg-black/[0.08] hover:text-gray-900 dark:bg-white/[0.07] dark:text-gray-300 dark:hover:bg-white/[0.12]"
      >
        <History className="size-3" />
        <span>{latest ? `v${latest.version_num}` : isZh ? '版本' : 'History'}</span>
        <ChevronDown className="size-3 opacity-60" />
      </button>

      {open && (
        <div className="absolute left-0 top-full z-50 mt-1.5 w-80 overflow-hidden rounded-2xl border border-black/[0.08] bg-white shadow-[0_14px_36px_rgba(14,56,95,0.16)] dark:border-white/[0.08] dark:bg-[#1e1e22]">
          <div className="flex items-center justify-between border-b border-black/[0.05] px-3.5 py-2 text-[11.5px] font-medium text-gray-600 dark:border-white/[0.06] dark:text-gray-300">
            <span>{isZh ? `版本历史 (${versions.length})` : `Version History (${versions.length})`}</span>
            {loading && <span className="text-[11px] text-gray-400">...</span>}
          </div>
          <div className="max-h-72 overflow-y-auto p-1.5">
            {versions.map((v, idx) => (
              <div
                key={v.id}
                className="rounded-xl px-2.5 py-2 transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.05]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-xs font-semibold text-gray-900 dark:text-white">
                      v{v.version_num}
                    </span>
                    {idx === 0 && (
                      <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                        {isZh ? '生产版' : 'Production'}
                      </span>
                    )}
                  </div>
                  <span className="text-[10.5px] text-gray-400">
                    {new Date(v.created_at * 1000).toLocaleString()}
                  </span>
                </div>
                {(v.commit_message || v.created_by_name) && (
                  <div className="mt-0.5 truncate text-[11px] text-gray-500">
                    {v.commit_message || (isZh ? '无提交说明' : 'No commit message')}
                    {v.created_by_name ? ` · ${v.created_by_name}` : ''}
                  </div>
                )}
                <div className="mt-1.5 flex items-center gap-2">
                  {onCompareVersion && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onCompareVersion(v);
                      }}
                      className="inline-flex items-center gap-1 rounded-full bg-black/[0.04] px-2 py-0.5 text-[11px] text-gray-600 hover:bg-black/[0.08] hover:text-gray-900"
                    >
                      <GitCompare className="size-3" />
                      <span>{isZh ? '对比' : 'Diff'}</span>
                    </button>
                  )}
                  {idx > 0 && canPromote && onPromoteVersion && (
                    <button
                      type="button"
                      disabled={promotingId === v.id}
                      onClick={async () => {
                        setPromotingId(v.id);
                        try {
                          await onPromoteVersion(v);
                          setOpen(false);
                        } finally {
                          setPromotingId(null);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-full bg-[#0e385f]/[0.08] px-2 py-0.5 text-[11px] font-medium text-[#0e385f] hover:bg-[#0e385f]/15 disabled:opacity-50"
                    >
                      <RotateCcw className="size-3" />
                      <span>{isZh ? '设为生产版' : 'Set as Production'}</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
