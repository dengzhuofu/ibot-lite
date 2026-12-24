interface FileTypeBadgeProps {
  filename?: string | null;
  contentType?: string | null;
  size?: 'sm' | 'md';
}

interface BadgeStyle {
  label: string;
  bg: string;
}

const EXT_MAP: Record<string, BadgeStyle> = {
  xlsx: { label: 'XLSX', bg: 'bg-[#3f7a38]' },
  xlsm: { label: 'XLSM', bg: 'bg-[#3f7a38]' },
  xls: { label: 'XLS', bg: 'bg-[#3f7a38]' },
  csv: { label: 'CSV', bg: 'bg-[#2f7d4b]' },
  docx: { label: 'DOCX', bg: 'bg-[#2563eb]' },
  doc: { label: 'DOC', bg: 'bg-[#2563eb]' },
  pptx: { label: 'PPTX', bg: 'bg-[#d24726]' },
  ppt: { label: 'PPT', bg: 'bg-[#d24726]' },
  pdf: { label: 'PDF', bg: 'bg-[#dc2626]' },
  zip: { label: 'ZIP', bg: 'bg-[#b45309]' },
  skill: { label: 'SKILL', bg: 'bg-[#0e385f]' },
  rar: { label: 'RAR', bg: 'bg-[#b45309]' },
  '7z': { label: '7Z', bg: 'bg-[#b45309]' },
  png: { label: 'PNG', bg: 'bg-[#7c3aed]' },
  jpg: { label: 'JPG', bg: 'bg-[#7c3aed]' },
  jpeg: { label: 'JPG', bg: 'bg-[#7c3aed]' },
  webp: { label: 'WEBP', bg: 'bg-[#7c3aed]' },
  gif: { label: 'GIF', bg: 'bg-[#7c3aed]' },
  svg: { label: 'SVG', bg: 'bg-[#7c3aed]' },
  json: { label: 'JSON', bg: 'bg-[#0f766e]' },
  yaml: { label: 'YAML', bg: 'bg-[#0f766e]' },
  yml: { label: 'YML', bg: 'bg-[#0f766e]' },
  xml: { label: 'XML', bg: 'bg-[#0f766e]' },
  py: { label: 'PY', bg: 'bg-[#306998]' },
  ts: { label: 'TS', bg: 'bg-[#2563eb]' },
  tsx: { label: 'TSX', bg: 'bg-[#2563eb]' },
  js: { label: 'JS', bg: 'bg-[#ca8a04]' },
  jsx: { label: 'JSX', bg: 'bg-[#ca8a04]' },
  sql: { label: 'SQL', bg: 'bg-[#4f46e5]' },
  md: { label: 'MD', bg: 'bg-[#334155]' },
  txt: { label: 'TXT', bg: 'bg-[#475569]' },
};

export function resolveFileTypeBadge(
  filename?: string | null,
  contentType?: string | null
): BadgeStyle {
  const name = (filename || '').trim();
  const dotIdx = name.lastIndexOf('.');
  const ext = dotIdx > 0 ? name.slice(dotIdx + 1).toLowerCase() : '';
  if (ext && EXT_MAP[ext]) {
    return EXT_MAP[ext];
  }
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('spreadsheetml') || ct.includes('excel')) return EXT_MAP.xlsx;
  if (ct.includes('wordprocessingml') || ct.includes('msword')) return EXT_MAP.docx;
  if (ct.includes('presentationml') || ct.includes('powerpoint')) return EXT_MAP.pptx;
  if (ct.includes('pdf')) return EXT_MAP.pdf;
  if (ct.includes('zip')) return EXT_MAP.zip;
  if (ct.startsWith('image/')) {
    const sub = ct.split('/')[1]?.split('+')[0] || 'img';
    return { label: sub.toUpperCase().slice(0, 4), bg: 'bg-[#7c3aed]' };
  }
  if (ct.includes('json')) return EXT_MAP.json;
  if (ct.startsWith('text/')) return EXT_MAP.txt;
  if (ext) {
    return { label: ext.toUpperCase().slice(0, 5), bg: 'bg-[#64748b]' };
  }
  return { label: 'FILE', bg: 'bg-[#64748b]' };
}

export function stripFileExtension(filename?: string | null): string {
  const name = (filename || '').trim();
  const dotIdx = name.lastIndexOf('.');
  return dotIdx > 0 ? name.slice(0, dotIdx) : name;
}

export function FileTypeBadge({ filename, contentType, size = 'sm' }: FileTypeBadgeProps) {
  const { label, bg } = resolveFileTypeBadge(filename, contentType);
  const sizeClass =
    size === 'md'
      ? 'h-5 min-w-[2.4rem] rounded-[5px] px-1.5 text-[10px]'
      : 'h-[18px] min-w-[2.1rem] rounded-[4px] px-1.5 text-[9.5px]';
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center font-bold tracking-wide text-white uppercase select-none ${bg} ${sizeClass}`}
    >
      {label}
    </span>
  );
}
