import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bold,
  Code2,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Minus,
  Quote,
  Redo2,
  RemoveFormatting,
  Strikethrough,
  Undo2,
} from 'lucide-react';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderInlineMarkdown(raw: string): string {
  // Protect inline code spans first
  const codeTokens: string[] = [];
  let s = raw.replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = codeTokens.push(`<code>${escapeHtml(code)}</code>`) - 1;
    return `\u0000CODE${idx}\u0000`;
  });

  s = escapeHtml(s);

  // Links [label](url)
  s = s.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
  );
  // Bold + Italic ***text***
  s = s.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
  // Bold **text**
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // Strikethrough ~~text~~
  s = s.replace(/~~([^~]+)~~/g, '<s>$1</s>');
  // Italic *text*
  s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');

  // Restore inline code tokens
  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_m, i: string) => codeTokens[Number(i)] || '');
  return s;
}

export function markdownToHtml(md: string): string {
  const normalized = (md || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return '<p><br></p>';

  const lines = normalized.split('\n');
  const out: string[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let quoteBuf: string[] = [];
  let paraBuf: string[] = [];

  const flushPara = () => {
    if (paraBuf.length === 0) return;
    out.push(`<p>${paraBuf.map((l) => renderInlineMarkdown(l)).join('<br>')}</p>`);
    paraBuf = [];
  };

  const flushList = () => {
    if (!listType) return;
    out.push(`</${listType}>`);
    listType = null;
  };

  const flushQuote = () => {
    if (quoteBuf.length === 0) return;
    out.push(`<blockquote><p>${quoteBuf.map((l) => renderInlineMarkdown(l)).join('<br>')}</p></blockquote>`);
    quoteBuf = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const trimmed = line.trim();

    if (!trimmed) {
      flushPara();
      flushList();
      flushQuote();
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushPara();
      flushList();
      flushQuote();
      out.push('<hr>');
      continue;
    }

    // Headings (#, ##, ###)
    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      flushPara();
      flushList();
      flushQuote();
      const level = headingMatch[1].length;
      out.push(`<h${level}>${renderInlineMarkdown(headingMatch[2])}</h${level}>`);
      continue;
    }

    // Blockquote
    const quoteMatch = trimmed.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      flushPara();
      flushList();
      quoteBuf.push(quoteMatch[1]);
      continue;
    }
    flushQuote();

    // Unordered list
    const ulMatch = trimmed.match(/^[-*+]\s+(.+)$/);
    if (ulMatch) {
      flushPara();
      if (listType !== 'ul') {
        flushList();
        out.push('<ul>');
        listType = 'ul';
      }
      out.push(`<li>${renderInlineMarkdown(ulMatch[1])}</li>`);
      continue;
    }

    // Ordered list
    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      flushPara();
      if (listType !== 'ol') {
        flushList();
        out.push('<ol>');
        listType = 'ol';
      }
      out.push(`<li>${renderInlineMarkdown(olMatch[1])}</li>`);
      continue;
    }

    flushList();
    paraBuf.push(line);
  }

  flushPara();
  flushList();
  flushQuote();

  return out.join('') || '<p><br></p>';
}

function serializeInlineNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent || '').replace(/\u00a0/g, ' ');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return '';

  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();

  if (tag === 'br') return '\n';

  const children = Array.from(el.childNodes).map(serializeInlineNode).join('');

  if (tag === 'strong' || tag === 'b') {
    const clean = children.trim();
    return clean ? `**${clean}**` : '';
  }
  if (tag === 'em' || tag === 'i') {
    const clean = children.trim();
    return clean ? `*${clean}*` : '';
  }
  if (tag === 's' || tag === 'strike' || tag === 'del') {
    const clean = children.trim();
    return clean ? `~~${clean}~~` : '';
  }
  if (tag === 'code') {
    const clean = children.replace(/`/g, '');
    return clean ? `\`${clean}\`` : '';
  }
  if (tag === 'a') {
    const href = el.getAttribute('href') || '';
    const label = children.trim() || href;
    return href ? `[${label}](${href})` : label;
  }
  return children;
}

export function htmlToMarkdown(root: HTMLElement): string {
  const blocks: string[] = [];

  const walkBlock = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = (node.textContent || '').replace(/\u00a0/g, ' ').trim();
      if (txt) blocks.push(txt);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') {
      const level = Math.min(3, Number(tag[1]));
      const text = Array.from(el.childNodes).map(serializeInlineNode).join('').trim();
      if (text) blocks.push(`${'#'.repeat(level)} ${text}`);
      return;
    }

    if (tag === 'hr') {
      blocks.push('---');
      return;
    }

    if (tag === 'blockquote') {
      const inner = Array.from(el.childNodes)
        .map((c) => {
          if (c.nodeType === Node.ELEMENT_NODE) {
            return Array.from(c.childNodes).map(serializeInlineNode).join('').trim();
          }
          return serializeInlineNode(c).trim();
        })
        .filter(Boolean)
        .join('\n');
      if (inner) {
        blocks.push(
          inner
            .split('\n')
            .map((line) => `> ${line}`)
            .join('\n')
        );
      }
      return;
    }

    if (tag === 'ul' || tag === 'ol') {
      const items: string[] = [];
      let idx = 1;
      for (const child of Array.from(el.children)) {
        if (child.tagName.toLowerCase() === 'li') {
          const text = Array.from(child.childNodes).map(serializeInlineNode).join('').trim();
          if (text) {
            items.push(tag === 'ul' ? `- ${text}` : `${idx}. ${text}`);
            idx += 1;
          }
        }
      }
      if (items.length > 0) blocks.push(items.join('\n'));
      return;
    }

    if (tag === 'p' || tag === 'div') {
      // Check if div wraps block children
      const hasBlockChild = Array.from(el.children).some((c) =>
        ['p', 'div', 'h1', 'h2', 'h3', 'ul', 'ol', 'blockquote', 'hr'].includes(
          c.tagName.toLowerCase()
        )
      );
      if (hasBlockChild) {
        for (const child of Array.from(el.childNodes)) {
          walkBlock(child);
        }
        return;
      }
      const text = Array.from(el.childNodes)
        .map(serializeInlineNode)
        .join('')
        .replace(/\n+$/g, '')
        .trim();
      if (text) blocks.push(text);
      return;
    }

    const fallback = serializeInlineNode(el).trim();
    if (fallback) blocks.push(fallback);
  };

  for (const child of Array.from(root.childNodes)) {
    walkBlock(child);
  }

  return blocks.join('\n\n').trim();
}

interface ActiveFormats {
  block: 'p' | 'h1' | 'h2' | 'h3' | 'blockquote';
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
  ul: boolean;
  ol: boolean;
}

const DEFAULT_FORMATS: ActiveFormats = {
  block: 'p',
  bold: false,
  italic: false,
  strike: false,
  code: false,
  ul: false,
  ol: false,
};

interface RichTextEditorProps {
  value: string;
  onChange: (markdown: string) => void;
  placeholder?: string;
  disabled?: boolean;
  isZh: boolean;
}

export function RichTextEditor({
  value,
  onChange,
  placeholder,
  disabled = false,
  isZh,
}: RichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const lastEmittedRef = useRef<string | null>(null);
  const isComposingRef = useRef(false);
  const [formats, setFormats] = useState<ActiveFormats>(DEFAULT_FORMATS);
  const [plainLength, setPlainLength] = useState(0);

  const syncPlainLength = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    setPlainLength((el.innerText || '').replace(/\s+/g, ' ').trim().length);
  }, []);

  // Hydrate HTML only on external value changes (initial load, language switch, load template)
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    if (lastEmittedRef.current === value) return;
    el.innerHTML = markdownToHtml(value);
    lastEmittedRef.current = value;
    syncPlainLength();
  }, [value, syncPlainLength]);

  const emitMarkdown = useCallback(() => {
    const el = editorRef.current;
    if (!el || isComposingRef.current) return;
    const md = htmlToMarkdown(el);
    lastEmittedRef.current = md;
    syncPlainLength();
    onChange(md);
  }, [onChange, syncPlainLength]);

  const inspectSelection = useCallback(() => {
    const el = editorRef.current;
    const sel = window.getSelection();
    if (!el || !sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) {
      return;
    }

    let block: ActiveFormats['block'] = 'p';
    let code = false;
    let ul = false;
    let ol = false;

    let cur: Node | null = sel.anchorNode;
    while (cur && cur !== el) {
      if (cur.nodeType === Node.ELEMENT_NODE) {
        const tag = (cur as HTMLElement).tagName.toLowerCase();
        if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'blockquote') {
          block = tag;
        }
        if (tag === 'code') code = true;
        if (tag === 'ul') ul = true;
        if (tag === 'ol') ol = true;
      }
      cur = cur.parentNode;
    }

    setFormats({
      block,
      bold: document.queryCommandState('bold'),
      italic: document.queryCommandState('italic'),
      strike: document.queryCommandState('strikeThrough'),
      code,
      ul,
      ol,
    });
  }, []);

  const focusAndRun = (fn: () => void) => {
    if (disabled) return;
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    fn();
    inspectSelection();
    emitMarkdown();
  };

  const toggleBlock = (tag: 'h1' | 'h2' | 'h3' | 'blockquote') => {
    focusAndRun(() => {
      const target = formats.block === tag ? 'p' : tag;
      document.execCommand('formatBlock', false, `<${target}>`);
    });
  };

  const toggleInlineCode = () => {
    focusAndRun(() => {
      const el = editorRef.current;
      const sel = window.getSelection();
      if (!el || !sel || sel.rangeCount === 0) return;

      // Check if cursor/selection is already inside <code>
      let cur: Node | null = sel.anchorNode;
      let codeEl: HTMLElement | null = null;
      while (cur && cur !== el) {
        if (cur.nodeType === Node.ELEMENT_NODE && (cur as HTMLElement).tagName.toLowerCase() === 'code') {
          codeEl = cur as HTMLElement;
          break;
        }
        cur = cur.parentNode;
      }

      if (codeEl) {
        const textNode = document.createTextNode(codeEl.textContent || '');
        codeEl.replaceWith(textNode);
        const range = document.createRange();
        range.setStartAfter(textNode);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
        return;
      }

      const range = sel.getRangeAt(0);
      const text = range.toString();
      if (!text) return;
      const node = document.createElement('code');
      node.textContent = text;
      range.deleteContents();
      range.insertNode(node);
      range.setStartAfter(node);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled || isComposingRef.current) return;

    // Live Markdown input shortcuts on Space (# , ## , ### , - , * , 1. , > )
    if (e.key === ' ') {
      const sel = window.getSelection();
      const el = editorRef.current;
      if (!sel || !el || !sel.isCollapsed || sel.rangeCount === 0) return;
      const node = sel.anchorNode;
      if (!node || node.nodeType !== Node.TEXT_NODE) return;

      const textBefore = (node.textContent || '').slice(0, sel.anchorOffset);
      const shortcuts: { pattern: RegExp; apply: () => void }[] = [
        { pattern: /^#$/, apply: () => document.execCommand('formatBlock', false, '<h1>') },
        { pattern: /^##$/, apply: () => document.execCommand('formatBlock', false, '<h2>') },
        { pattern: /^###$/, apply: () => document.execCommand('formatBlock', false, '<h3>') },
        { pattern: /^[-*]$/, apply: () => document.execCommand('insertUnorderedList', false) },
        { pattern: /^1\.$/, apply: () => document.execCommand('insertOrderedList', false) },
        { pattern: /^>$/, apply: () => document.execCommand('formatBlock', false, '<blockquote>') },
      ];

      for (const sc of shortcuts) {
        if (sc.pattern.test(textBefore)) {
          e.preventDefault();
          const range = document.createRange();
          range.setStart(node, 0);
          range.setEnd(node, sel.anchorOffset);
          range.deleteContents();
          sc.apply();
          inspectSelection();
          emitMarkdown();
          return;
        }
      }
    }

    // Horizontal rule shortcut: typing --- then Enter
    if (e.key === 'Enter') {
      const sel = window.getSelection();
      if (!sel || !sel.isCollapsed || sel.rangeCount === 0) return;
      const node = sel.anchorNode;
      if (node && node.nodeType === Node.TEXT_NODE && (node.textContent || '').trim() === '---') {
        e.preventDefault();
        node.textContent = '';
        document.execCommand('insertHorizontalRule', false);
        inspectSelection();
        emitMarkdown();
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    // If pasted text looks like Markdown, convert into formatted HTML; otherwise insert clean text
    const looksMarkdown = /(^|\n)(#{1,3}\s|[-*]\s|\d+\.\s|>\s)|\*\*[^*]+\*\*/.test(text);
    if (looksMarkdown) {
      document.execCommand('insertHTML', false, markdownToHtml(text));
    } else {
      document.execCommand('insertText', false, text);
    }
    inspectSelection();
    emitMarkdown();
  };

  const toolbarBtnClass = (active: boolean) =>
    `flex size-7 items-center justify-center rounded-lg transition-colors ${
      active
        ? 'bg-[#0e385f]/[0.11] text-[#0e385f] dark:bg-[#2a689e]/25 dark:text-[#84bdf0]'
        : 'text-gray-500 hover:bg-black/[0.05] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.08] dark:hover:text-white'
    }`;

  return (
    <div className="space-y-0">
      {/* Live WYSIWYG Formatting Toolbar */}
      <div className="flex flex-wrap items-center gap-0.5 border-b border-black/[0.05] py-2 select-none dark:border-white/[0.06]">
        <button
          type="button"
          title={isZh ? '一级标题 (# + 空格)' : 'Heading 1'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => toggleBlock('h1')}
          className={toolbarBtnClass(formats.block === 'h1')}
        >
          <Heading1 className="size-3.5" />
        </button>
        <button
          type="button"
          title={isZh ? '二级标题 (## + 空格)' : 'Heading 2'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => toggleBlock('h2')}
          className={toolbarBtnClass(formats.block === 'h2')}
        >
          <Heading2 className="size-3.5" />
        </button>
        <button
          type="button"
          title={isZh ? '三级标题 (### + 空格)' : 'Heading 3'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => toggleBlock('h3')}
          className={toolbarBtnClass(formats.block === 'h3')}
        >
          <Heading3 className="size-3.5" />
        </button>

        <div className="mx-1.5 h-3.5 w-px bg-black/[0.08] dark:bg-white/[0.1]" />

        <button
          type="button"
          title={isZh ? '加粗 (Ctrl+B)' : 'Bold (Ctrl+B)'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => focusAndRun(() => document.execCommand('bold', false))}
          className={toolbarBtnClass(formats.bold)}
        >
          <Bold className="size-3.5" />
        </button>
        <button
          type="button"
          title={isZh ? '斜体 (Ctrl+I)' : 'Italic (Ctrl+I)'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => focusAndRun(() => document.execCommand('italic', false))}
          className={toolbarBtnClass(formats.italic)}
        >
          <Italic className="size-3.5" />
        </button>
        <button
          type="button"
          title={isZh ? '删除线' : 'Strikethrough'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => focusAndRun(() => document.execCommand('strikeThrough', false))}
          className={toolbarBtnClass(formats.strike)}
        >
          <Strikethrough className="size-3.5" />
        </button>
        <button
          type="button"
          title={isZh ? '行内代码' : 'Inline Code'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={toggleInlineCode}
          className={toolbarBtnClass(formats.code)}
        >
          <Code2 className="size-3.5" />
        </button>

        <div className="mx-1.5 h-3.5 w-px bg-black/[0.08] dark:bg-white/[0.1]" />

        <button
          type="button"
          title={isZh ? '无序列表 (- + 空格)' : 'Bullet List'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => focusAndRun(() => document.execCommand('insertUnorderedList', false))}
          className={toolbarBtnClass(formats.ul)}
        >
          <List className="size-3.5" />
        </button>
        <button
          type="button"
          title={isZh ? '有序列表 (1. + 空格)' : 'Numbered List'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => focusAndRun(() => document.execCommand('insertOrderedList', false))}
          className={toolbarBtnClass(formats.ol)}
        >
          <ListOrdered className="size-3.5" />
        </button>
        <button
          type="button"
          title={isZh ? '引用 (> + 空格)' : 'Blockquote'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => toggleBlock('blockquote')}
          className={toolbarBtnClass(formats.block === 'blockquote')}
        >
          <Quote className="size-3.5" />
        </button>
        <button
          type="button"
          title={isZh ? '分割线' : 'Divider'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => focusAndRun(() => document.execCommand('insertHorizontalRule', false))}
          className={toolbarBtnClass(false)}
        >
          <Minus className="size-3.5" />
        </button>

        <div className="mx-1.5 h-3.5 w-px bg-black/[0.08] dark:bg-white/[0.1]" />

        <button
          type="button"
          title={isZh ? '撤销' : 'Undo'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => focusAndRun(() => document.execCommand('undo', false))}
          className={toolbarBtnClass(false)}
        >
          <Undo2 className="size-3.5" />
        </button>
        <button
          type="button"
          title={isZh ? '重做' : 'Redo'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => focusAndRun(() => document.execCommand('redo', false))}
          className={toolbarBtnClass(false)}
        >
          <Redo2 className="size-3.5" />
        </button>
        <button
          type="button"
          title={isZh ? '清除格式' : 'Clear Formatting'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() =>
            focusAndRun(() => {
              document.execCommand('removeFormat', false);
              document.execCommand('formatBlock', false, '<p>');
            })
          }
          className={toolbarBtnClass(false)}
        >
          <RemoveFormatting className="size-3.5" />
        </button>

        <span className="ml-auto text-[11px] text-gray-400 tabular-nums dark:text-gray-500">
          {isZh ? `所见即所得 · ${plainLength} 字` : `Rich text · ${plainLength} chars`}
        </span>
      </div>

      {/* Live Formatted Editable Canvas */}
      <div className="relative py-4">
        {plainLength === 0 && placeholder && (
          <div className="pointer-events-none absolute top-6 left-0 text-[14px] text-gray-300 select-none dark:text-gray-600">
            {placeholder}
          </div>
        )}
        <div
          ref={editorRef}
          contentEditable={!disabled}
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          onInput={emitMarkdown}
          onKeyUp={inspectSelection}
          onMouseUp={inspectSelection}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={() => {
            isComposingRef.current = false;
            emitMarkdown();
          }}
          className={[
            'ibot-richtext min-h-[340px] w-full outline-none',
            'text-[14px] leading-[1.8] text-gray-700 dark:text-gray-200',
            '[&_h1]:mt-5 [&_h1]:mb-2.5 [&_h1]:text-[21px] [&_h1]:font-semibold [&_h1]:tracking-tight [&_h1]:text-gray-900 dark:[&_h1]:text-white',
            '[&_h2]:mt-4 [&_h2]:mb-2 [&_h2]:text-[17.5px] [&_h2]:font-semibold [&_h2]:tracking-tight [&_h2]:text-gray-900 dark:[&_h2]:text-white',
            '[&_h3]:mt-4 [&_h3]:mb-1.5 [&_h3]:text-[15px] [&_h3]:font-semibold [&_h3]:text-gray-900 dark:[&_h3]:text-white',
            '[&_p]:my-2',
            '[&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1',
            '[&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:space-y-1',
            '[&_blockquote]:my-3 [&_blockquote]:border-l-[3px] [&_blockquote]:border-[#0e385f]/35 [&_blockquote]:pl-3.5 [&_blockquote]:text-gray-500 dark:[&_blockquote]:border-[#5ca4e6]/45 dark:[&_blockquote]:text-gray-400',
            '[&_code]:rounded [&_code]:bg-black/[0.055] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[12.5px] [&_code]:text-[#0e385f] dark:[&_code]:bg-white/[0.09] dark:[&_code]:text-[#84bdf0]',
            '[&_hr]:my-4 [&_hr]:border-0 [&_hr]:border-t [&_hr]:border-black/[0.08] dark:[&_hr]:border-white/[0.1]',
            '[&_strong]:font-semibold [&_strong]:text-gray-900 dark:[&_strong]:text-white',
            '[&_a]:text-[#0e385f] [&_a]:underline [&_a]:underline-offset-2 dark:[&_a]:text-[#7ab6ee]',
            disabled ? 'pointer-events-none opacity-60' : '',
          ].join(' ')}
        />
      </div>
    </div>
  );
}
