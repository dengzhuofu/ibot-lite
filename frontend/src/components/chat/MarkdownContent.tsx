import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { Check, Copy } from 'lucide-react';
import 'katex/dist/katex.min.css';

function CodeBlock({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const langMatch = /language-(\w+)/.exec(className || '');
  const lang = langMatch?.[1] || 'text';
  const rawCode = String(children).replace(/\n$/, '');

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
    <div className="my-3 overflow-hidden rounded-xl border border-black/[0.08] bg-[#f8fafc] dark:border-white/[0.1] dark:bg-[#111318]">
      <div className="flex items-center justify-between border-b border-black/[0.06] bg-black/[0.025] px-3.5 py-1.5 text-[11px] text-gray-500 dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-gray-400">
        <span className="font-mono">{lang}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition hover:bg-black/[0.06] hover:text-gray-900 dark:hover:bg-white/[0.08] dark:hover:text-white"
        >
          {copied ? <Check className="size-3 text-emerald-600" /> : <Copy className="size-3" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 text-[13px] leading-relaxed text-gray-800 dark:text-gray-100">
        <code className={className}>{rawCode}</code>
      </pre>
    </div>
  );
}

export function MarkdownContent({ content }: { content: string }) {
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
                className="rounded-md bg-gray-100/90 px-1.5 py-0.5 font-mono text-[0.84em] text-gray-800 dark:bg-gray-800/80 dark:text-gray-100"
              >
                {children}
              </code>
            );
          },
          table({ children }) {
            return (
              <div className="my-3 overflow-x-auto rounded-xl border border-black/[0.08] dark:border-white/[0.1]">
                <table className="w-full border-collapse text-left text-[13px]">{children}</table>
              </div>
            );
          },
          th({ children }) {
            return (
              <th className="border-b border-black/[0.08] bg-black/[0.03] px-3 py-2 font-medium text-gray-900 dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-gray-100">
                {children}
              </th>
            );
          },
          td({ children }) {
            return (
              <td className="border-b border-black/[0.05] px-3 py-2 dark:border-white/[0.06]">
                {children}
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
