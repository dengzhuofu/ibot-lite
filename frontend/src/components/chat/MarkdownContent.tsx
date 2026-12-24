import React, { createContext, useContext, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { Check, Clipboard, Copy, Download, Eye } from 'lucide-react';
import 'katex/dist/katex.min.css';
import {
  extractFileIdFromUrl,
  type ResolvedFileMeta,
} from '@/components/chat/GeneratedArtifacts';
import { FileTypeBadge } from '@/components/ui/FileTypeBadge';
import { useChatStore } from '@/stores/chat';
import { useDragPanScroll } from '@/utils/useDragPanScroll';
import { extractTableCellBadgeFromText, segmentAssistantText } from './emojiStyle';
import { BADGE_TONE_CLASSES, SemanticIcon } from './SemanticIcon';

const CompactLinkListContext = createContext(false);

interface HastNodeLike {
  type?: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNodeLike[];
}

function getHastText(node?: HastNodeLike): string {
  if (!node) return '';
  if (node.type === 'text') return node.value || '';
  return (node.children || []).map(getHastText).join('');
}

function findHastLinks(node?: HastNodeLike, out: string[] = []): string[] {
  if (!node) return out;
  if (node.type === 'element' && node.tagName === 'a') {
    const href = String(node.properties?.href || '');
    if (href) out.push(href);
  }
  for (const child of node.children || []) {
    findHastLinks(child, out);
  }
  return out;
}

function isCompactLinkListNode(node?: HastNodeLike): boolean {
  if (!node || !Array.isArray(node.children)) return false;
  const liNodes = node.children.filter((c) => c.type === 'element' && c.tagName === 'li');
  if (liNodes.length < 2) return false;
  return liNodes.every((li) => {
    const links = findHastLinks(li, []);
    if (links.length !== 1) return false;
    const text = getHastText(li).trim();
    if (!text) return false;
    const isFileHref = /^\/api\/v1\/files\/[^/?#]+/.test(links[0]);
    if (isFileHref && text.length <= 42) return true;
    return text.length <= 24 && !/[\n。！？.!?]/.test(text);
  });
}

function extractPlainText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractPlainText).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractPlainText(node.props.children);
  }
  return '';
}

function renderPolishedText(raw: string, inHeading = false): React.ReactNode {
  const segments = segmentAssistantText(raw, { inHeading });
  if (segments.length === 1 && segments[0].type === 'text') {
    return segments[0].text;
  }
  return segments.map((seg, idx) => {
    if (seg.type === 'text') {
      return <React.Fragment key={idx}>{seg.text}</React.Fragment>;
    }
    if (seg.type === 'keycap') {
      return (
        <span
          key={idx}
          className="mr-1.5 inline-flex size-[1.15rem] items-center justify-center rounded-md bg-slate-100 text-[0.72rem] font-semibold tabular-nums text-slate-600 align-baseline dark:bg-slate-800 dark:text-slate-300"
        >
          {seg.value}
        </span>
      );
    }
    return (
      <span key={idx} className="mr-1.5 inline-flex items-center align-middle">
        <SemanticIcon kind={seg.icon} tone={seg.tone} />
      </span>
    );
  });
}

function polishChildren(children: React.ReactNode, inHeading = false): React.ReactNode {
  return React.Children.map(children, (child) => {
    if (typeof child === 'string') {
      return renderPolishedText(child, inHeading);
    }
    if (React.isValidElement<{ children?: React.ReactNode }>(child)) {
      if (child.type === 'code' || child.type === 'pre') {
        return child;
      }
      if (child.props && child.props.children !== undefined) {
        return React.cloneElement(child, {
          children: polishChildren(child.props.children, inHeading),
        });
      }
    }
    return child;
  });
}

function CodeBlock({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const openPreview = useChatStore((s) => s.openPreview);
  const [copied, setCopied] = useState(false);
  const langMatch = /language-([^\s]+)/.exec(className || '');
  const lang = (langMatch?.[1] || 'text').toLowerCase();
  const rawCode = String(children).replace(/\n$/, '');
  const isHtmlPreviewable = lang === 'html' || lang === 'htm';
  const isSvgPreviewable = lang === 'svg' || (lang === 'xml' && rawCode.toLowerCase().includes('<svg'));

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="my-3.5 overflow-hidden rounded-xl bg-[#f6f7f9] dark:bg-[#14161c]">
      <div className="flex items-center justify-between border-b border-black/[0.05] px-3.5 py-1.5 text-[11px] text-gray-500 dark:border-white/[0.06] dark:text-gray-400">
        <span className="font-mono lowercase">{lang}</span>
        <div className="flex items-center gap-1">
          {(isHtmlPreviewable || isSvgPreviewable) && (
            <button
              type="button"
              onClick={() =>
                openPreview({
                  name: isSvgPreviewable ? 'preview.svg' : 'preview.html',
                  inlineContent: rawCode,
                  inlineCategory: isSvgPreviewable ? 'svg' : 'html',
                })
              }
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition hover:bg-black/[0.06] hover:text-gray-900 dark:hover:bg-white/[0.08] dark:hover:text-white"
            >
              <Eye className="size-3" />
              <span>Preview</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition hover:bg-black/[0.06] hover:text-gray-900 dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            {copied ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
      </div>
      <pre className="overflow-x-auto p-3.5 text-[13px] leading-relaxed text-gray-800 dark:text-gray-100">
        <code className={className}>{rawCode}</code>
      </pre>
    </div>
  );
}

function EnterpriseTable({ children }: { children: React.ReactNode }) {
  const tableRef = useRef<HTMLTableElement | null>(null);
  const { containerRef, dragging, onMouseDown } = useDragPanScroll<HTMLDivElement>();
  const [copied, setCopied] = useState(false);

  const extractMatrix = (): string[][] => {
    const tbl = tableRef.current;
    if (!tbl) return [];
    const rows: string[][] = [];
    tbl.querySelectorAll('tr').forEach((tr) => {
      const cells: string[] = [];
      tr.querySelectorAll('th, td').forEach((cell) => {
        cells.push((cell.textContent || '').replace(/\s+/g, ' ').trim());
      });
      if (cells.length > 0) rows.push(cells);
    });
    return rows;
  };

  const handleCopyTable = async () => {
    const rows = extractMatrix();
    if (!rows.length) return;
    const tsv = rows.map((r) => r.join('\t')).join('\n');
    try {
      await navigator.clipboard.writeText(tsv);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  const handleExportCsv = () => {
    const rows = extractMatrix();
    if (!rows.length) return;
    const escapeCsv = (v: string) =>
      /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
    const csv = '\uFEFF' + rows.map((r) => r.map(escapeCsv).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `table-${Date.now()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="group/table relative my-3.5 w-full">
      <div
        ref={containerRef}
        onMouseDown={onMouseDown}
        onDragStart={(e) => e.preventDefault()}
        className={`ibot-pan-scroll relative max-h-[520px] max-w-full overflow-auto rounded-xl border border-gray-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-gray-800 dark:bg-gray-900/40 dark:shadow-none ${
          dragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        <table
          ref={tableRef}
          className="w-full max-w-full border-collapse text-start text-[0.8125rem] tabular-nums text-gray-600 dark:text-gray-300"
        >
          {children}
        </table>
      </div>
      <div className="absolute top-1.5 right-1.5 z-20 flex items-center gap-0.5 rounded-lg bg-white/90 p-0.5 opacity-0 shadow-xs backdrop-blur-xs transition-opacity group-hover/table:opacity-100 dark:bg-gray-900/90">
        <button
          type="button"
          title="Copy"
          aria-label="Copy table"
          onClick={() => void handleCopyTable()}
          className="rounded-md p-1 text-gray-500 transition hover:bg-gray-100/80 hover:text-gray-800 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-100"
        >
          {copied ? (
            <Check className="size-3.5 text-emerald-500" />
          ) : (
            <Clipboard className="size-3.5" />
          )}
        </button>
        <button
          type="button"
          title="Export CSV"
          aria-label="Export CSV"
          onClick={handleExportCsv}
          className="rounded-md p-1 text-gray-500 transition hover:bg-gray-100/80 hover:text-gray-800 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-100"
        >
          <Download className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

const ALERT_STYLES: Record<
  string,
  { border: string; bg: string; titleColor: string; label: string; icon: 'info' | 'check' | 'warning' | 'cross' }
> = {
  NOTE: {
    border: 'border-blue-500/70',
    bg: 'bg-blue-50/60 dark:bg-blue-500/10',
    titleColor: 'text-blue-700 dark:text-blue-300',
    label: 'Note',
    icon: 'info',
  },
  TIP: {
    border: 'border-emerald-500/70',
    bg: 'bg-emerald-50/60 dark:bg-emerald-500/10',
    titleColor: 'text-emerald-700 dark:text-emerald-300',
    label: 'Tip',
    icon: 'check',
  },
  IMPORTANT: {
    border: 'border-indigo-500/70',
    bg: 'bg-indigo-50/60 dark:bg-indigo-500/10',
    titleColor: 'text-indigo-700 dark:text-indigo-300',
    label: 'Important',
    icon: 'info',
  },
  WARNING: {
    border: 'border-amber-500/70',
    bg: 'bg-amber-50/60 dark:bg-amber-500/10',
    titleColor: 'text-amber-700 dark:text-amber-300',
    label: 'Warning',
    icon: 'warning',
  },
  CAUTION: {
    border: 'border-rose-500/70',
    bg: 'bg-rose-50/60 dark:bg-rose-500/10',
    titleColor: 'text-rose-700 dark:text-rose-300',
    label: 'Caution',
    icon: 'cross',
  },
};

function CompactAwareLi({
  children,
  polishEmoji,
  restProps,
}: {
  children: React.ReactNode;
  polishEmoji: boolean;
  restProps: React.LiHTMLAttributes<HTMLLIElement>;
}) {
  const isCompact = useContext(CompactLinkListContext);
  if (isCompact) {
    return <>{children}</>;
  }
  return <li {...restProps}>{polishEmoji ? polishChildren(children, false) : children}</li>;
}

function CompactAwareLink({
  href,
  children,
  polishEmoji,
  fileMetaById,
  openPreview,
  restProps,
}: {
  href?: string;
  children: React.ReactNode;
  polishEmoji: boolean;
  fileMetaById?: Record<string, ResolvedFileMeta>;
  openPreview: ReturnType<typeof useChatStore.getState>['openPreview'];
  restProps: React.AnchorHTMLAttributes<HTMLAnchorElement>;
}) {
  const isCompact = useContext(CompactLinkListContext);
  const polished = polishEmoji ? polishChildren(children, false) : children;
  const isApiFile = Boolean(href && /^\/api\/v1\/files\/[^/?#]+/.test(href));

  if (isApiFile && href) {
    const fid = extractFileIdFromUrl(href);
    const meta = fid && fileMetaById ? fileMetaById[fid] : undefined;
    const rawLabel = extractPlainText(children).trim();
    const fnameMatch = rawLabel.match(
      /([A-Za-z0-9\u4e00-\u9fa5._ -]+\.(?:xlsx|xlsm|xls|csv|zip|rar|7z|pdf|docx|doc|pptx|ppt|png|jpg|jpeg|webp|gif|svg|html|htm|json|py|js|ts|sql|md|txt))/i
    );
    const resolvedName = meta?.name || fnameMatch?.[1] || rawLabel || 'file';

    if (isCompact) {
      return (
        <a
          {...restProps}
          href={href}
          title={resolvedName}
          onClick={(e) => {
            e.preventDefault();
            openPreview({
              fileId: fid || undefined,
              name: resolvedName,
              url: href,
              size: meta?.size,
            });
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#f4f5f7] px-2.5 py-1.5 text-[0.8125rem] leading-none font-medium text-gray-800 !no-underline transition-colors hover:bg-[#e8ebf0] hover:text-gray-950 dark:bg-white/[0.07] dark:text-gray-100 dark:hover:bg-white/[0.13]"
        >
          <FileTypeBadge filename={resolvedName} />
          <span>{polished}</span>
        </a>
      );
    }

    return (
      <a
        {...restProps}
        href={href}
        title={resolvedName}
        onClick={(e) => {
          e.preventDefault();
          openPreview({
            fileId: fid || undefined,
            name: resolvedName,
            url: href,
            size: meta?.size,
          });
        }}
        className="inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-lg bg-[#f4f5f7] px-2.5 py-1 align-middle text-[0.84rem] font-medium text-[#0e385f] !no-underline transition-colors hover:bg-[#e8ebf0] dark:bg-white/[0.07] dark:text-[#84bdf0] dark:hover:bg-white/[0.13]"
      >
        <FileTypeBadge filename={resolvedName} />
        <span className="break-all">{polished}</span>
      </a>
    );
  }

  if (isCompact) {
    return (
      <a
        {...restProps}
        href={href}
        target={href?.startsWith('http') ? '_blank' : undefined}
        rel={href?.startsWith('http') ? 'noreferrer' : undefined}
        className="inline-flex items-center gap-1.5 rounded-lg bg-[#f4f5f7] px-2.5 py-1.5 text-[0.8125rem] leading-none font-medium text-[#0e385f] !no-underline transition-colors hover:bg-[#e8ebf0] dark:bg-white/[0.07] dark:text-[#84bdf0] dark:hover:bg-white/[0.13]"
      >
        {polished}
      </a>
    );
  }

  return (
    <a
      {...restProps}
      href={href}
      target={href?.startsWith('http') ? '_blank' : undefined}
      rel={href?.startsWith('http') ? 'noreferrer' : undefined}
    >
      {polished}
    </a>
  );
}

export function MarkdownContent({
  content,
  polishEmoji = true,
  fileMetaById,
}: {
  content: string;
  polishEmoji?: boolean;
  fileMetaById?: Record<string, ResolvedFileMeta>;
}) {
  const openPreview = useChatStore((s) => s.openPreview);
  return (
    <div className="markdown-prose text-[0.9375rem] leading-[1.75] text-gray-800 dark:text-gray-200">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          pre({ children }) {
            return <>{children}</>;
          },
          code({ className, children, ...props }) {
            const isBlock = Boolean(className) || String(children).includes('\n');
            if (isBlock) {
              return <CodeBlock className={className}>{children}</CodeBlock>;
            }
            return (
              <code
                {...props}
                className="rounded-md bg-gray-100/90 px-1.5 py-0.5 font-mono text-[0.84em] font-normal text-gray-800 dark:bg-gray-800/80 dark:text-gray-100"
              >
                {children}
              </code>
            );
          },
          h1({ children, ...props }) {
            return <h1 {...props}>{polishEmoji ? polishChildren(children, true) : children}</h1>;
          },
          h2({ children, ...props }) {
            return <h2 {...props}>{polishEmoji ? polishChildren(children, true) : children}</h2>;
          },
          h3({ children, ...props }) {
            return <h3 {...props}>{polishEmoji ? polishChildren(children, true) : children}</h3>;
          },
          h4({ children, ...props }) {
            return <h4 {...props}>{polishEmoji ? polishChildren(children, true) : children}</h4>;
          },
          p({ children, ...props }) {
            return <p {...props}>{polishEmoji ? polishChildren(children, false) : children}</p>;
          },
          ul({ node, children, ...props }) {
            if (isCompactLinkListNode(node as unknown as HastNodeLike)) {
              return (
                <CompactLinkListContext.Provider value={true}>
                  <div className="my-2.5 flex flex-wrap gap-2">{children}</div>
                </CompactLinkListContext.Provider>
              );
            }
            return <ul {...props}>{children}</ul>;
          },
          li({ children, ...props }) {
            return (
              <CompactAwareLi polishEmoji={polishEmoji} restProps={props}>
                {children}
              </CompactAwareLi>
            );
          },
          blockquote({ children, ...props }) {
            const text = extractPlainText(children).trim();
            const alertMatch = text.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i);
            if (alertMatch) {
              const kind = alertMatch[1].toUpperCase();
              const style = ALERT_STYLES[kind];
              const restText = text.slice(alertMatch[0].length);
              const tone =
                kind === 'TIP'
                  ? 'positive'
                  : kind === 'WARNING'
                    ? 'warning'
                    : kind === 'CAUTION'
                      ? 'negative'
                      : 'info';
              return (
                <div
                  className={`my-3 rounded-r-lg border-s-2 py-2.5 ps-3.5 pe-3 text-[0.875rem] leading-relaxed ${style.border} ${style.bg}`}
                >
                  <div className={`mb-1 flex items-center gap-1.5 text-xs font-semibold ${style.titleColor}`}>
                    <SemanticIcon kind={style.icon} tone={tone} />
                    <span>{style.label}</span>
                  </div>
                  <div className="text-gray-700 dark:text-gray-200">
                    {polishEmoji ? renderPolishedText(restText, false) : restText}
                  </div>
                </div>
              );
            }
            return (
              <blockquote {...props}>
                {polishEmoji ? polishChildren(children, false) : children}
              </blockquote>
            );
          },
          a({ href, children, ...props }) {
            return (
              <CompactAwareLink
                href={href}
                polishEmoji={polishEmoji}
                fileMetaById={fileMetaById}
                openPreview={openPreview}
                restProps={props}
              >
                {children}
              </CompactAwareLink>
            );
          },
          table({ children }) {
            return <EnterpriseTable>{children}</EnterpriseTable>;
          },
          thead({ children }) {
            return (
              <thead className="sticky top-0 z-10 border-none bg-gray-50/95 text-[0.75rem] font-medium text-gray-500 backdrop-blur-xs dark:bg-gray-800/90 dark:text-gray-400">
                {children}
              </thead>
            );
          },
          tr({ children }) {
            return (
              <tr className="text-[0.8125rem] transition-colors hover:bg-gray-50/70 dark:hover:bg-gray-800/35 [&:last-child>td]:border-b-0">
                {children}
              </tr>
            );
          },
          th({ children, style }) {
            return (
              <th
                scope="col"
                style={style}
                className="border-b border-gray-200/80 px-3.5 py-2.5 text-start font-medium tracking-[0.01em] whitespace-nowrap dark:border-gray-800"
              >
                {polishEmoji ? polishChildren(children, true) : children}
              </th>
            );
          },
          td({ children, style }) {
            if (polishEmoji) {
              const plain = extractPlainText(children);
              const badge = extractTableCellBadgeFromText(plain);
              if (badge) {
                return (
                  <td
                    style={style}
                    className="border-b border-gray-100 px-3.5 py-2.5 align-middle text-gray-800 dark:border-gray-800/70 dark:text-gray-100"
                  >
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[0.75rem] leading-5 font-medium whitespace-nowrap ${BADGE_TONE_CLASSES[badge.tone]}`}
                    >
                      <SemanticIcon kind={badge.icon} tone={badge.tone} />
                      <span>{badge.label}</span>
                    </span>
                  </td>
                );
              }
            }
            return (
              <td
                style={style}
                className="border-b border-gray-100 px-3.5 py-2.5 align-middle text-gray-800 dark:border-gray-800/70 dark:text-gray-100"
              >
                {polishEmoji ? polishChildren(children, false) : children}
              </td>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
