import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  downloadAuthenticatedFile,
  type ChatAttachmentItem,
  type ChatToolCallItem,
} from '@/api/client';
import { useChatStore } from '@/stores/chat';

export interface GeneratedArtifactFile {
  id?: string;
  name: string;
  url: string;
  size?: number;
  sizeLabel?: string;
}

export interface ResolvedFileMeta {
  id: string;
  name: string;
  url: string;
  size?: number;
}

const FILE_LINK_RE = /\[([^\]]+)\]\((\/api\/v1\/files\/[^)\s]+)\)/g;
const FILE_URL_ID_RE = /\/api\/v1\/files\/([^/?#]+)/;
const FILENAME_IN_LABEL_RE =
  /([A-Za-z0-9\u4e00-\u9fa5._ -]+\.(?:xlsx|xlsm|xls|csv|zip|rar|7z|pdf|docx|doc|pptx|ppt|png|jpg|jpeg|webp|gif|svg|html|htm|json|py|js|ts|tsx|sql|md|txt))/i;

export function extractFileIdFromUrl(url?: string): string {
  if (!url) return '';
  const m = url.match(FILE_URL_ID_RE);
  return m?.[1] ? decodeURIComponent(m[1]) : '';
}

function walkToolResultForFiles(
  node: unknown,
  out: Record<string, ResolvedFileMeta>,
  depth = 0
): void {
  if (depth > 6 || !node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walkToolResultForFiles(item, out, depth + 1);
    return;
  }
  const obj = node as Record<string, unknown>;
  const rawUrl = String(obj.download_url || obj.url || '');
  const fid = String(obj.file_id || obj.id || extractFileIdFromUrl(rawUrl) || '').trim();
  const fname = String(obj.filename || obj.file_name || obj.name || '').trim();
  const rawSize = Number(obj.size_bytes ?? obj.size ?? 0);
  if (fid && fname && (rawUrl.includes('/api/v1/files/') || fname.includes('.'))) {
    const prev = out[fid];
    if (!prev || (!prev.name.includes('.') && fname.includes('.'))) {
      out[fid] = {
        id: fid,
        name: fname,
        url: rawUrl.startsWith('/api/v1/files/') ? rawUrl : `/api/v1/files/${fid}/download`,
        size: Number.isFinite(rawSize) && rawSize > 0 ? rawSize : prev?.size,
      };
    }
  }
  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      walkToolResultForFiles(val, out, depth + 1);
    }
  }
}

function extractLeadingJsonBlock(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  const startChar = s[0];
  if (startChar !== '{' && startChar !== '[') return null;
  const closeChar = startChar === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === startChar) {
      depth += 1;
    } else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) {
        return s.slice(0, i + 1);
      }
    }
  }
  return null;
}

export function buildFileMetaIndex(
  attachments?: ChatAttachmentItem[],
  toolCalls?: ChatToolCallItem[]
): Record<string, ResolvedFileMeta> {
  const index: Record<string, ResolvedFileMeta> = {};

  for (const att of attachments || []) {
    if (!att) continue;
    const url = att.url || (att.id ? `/api/v1/files/${att.id}/download` : '');
    const fid = att.id || extractFileIdFromUrl(url);
    const name = (att.filename || att.name || '').trim();
    if (fid && name) {
      index[fid] = {
        id: fid,
        name,
        url: url || `/api/v1/files/${fid}/download`,
        size: att.size_bytes ?? att.size,
      };
    }
  }

  for (const tc of toolCalls || []) {
    if (!tc?.result) continue;
    const trimmed = tc.result.trim();
    const jsonChunk = extractLeadingJsonBlock(trimmed);
    if (jsonChunk) {
      try {
        const parsed = JSON.parse(jsonChunk);
        walkToolResultForFiles(parsed, index);
      } catch {
        // fall through to regex recovery
      }
    }
    // Regex fallback for truncated JSON or markdown-appended file summaries
    const pairRe =
      /"(?:file_id|id)"\s*:\s*"([^"]+)"[^{}]{0,400}?"(?:filename|file_name|name)"\s*:\s*"([^"]+\.[A-Za-z0-9]{1,8})"/g;
    let pm: RegExpExecArray | null;
    while ((pm = pairRe.exec(trimmed)) !== null) {
      const fid = pm[1].trim();
      const fname = pm[2].trim();
      if (fid && fname && !index[fid]) {
        index[fid] = { id: fid, name: fname, url: `/api/v1/files/${fid}/download` };
      }
    }
    const revPairRe =
      /"(?:filename|file_name|name)"\s*:\s*"([^"]+\.[A-Za-z0-9]{1,8})"[^{}]{0,400}?"(?:file_id|id)"\s*:\s*"([^"]+)"/g;
    while ((pm = revPairRe.exec(trimmed)) !== null) {
      const fname = pm[1].trim();
      const fid = pm[2].trim();
      if (fid && fname && !index[fid]) {
        index[fid] = { id: fid, name: fname, url: `/api/v1/files/${fid}/download` };
      }
    }
  }

  return index;
}

export function extractGeneratedArtifacts(
  attachments?: ChatAttachmentItem[],
  content?: string,
  fileMetaIndex?: Record<string, ResolvedFileMeta>
): GeneratedArtifactFile[] {
  const byUrl = new Map<string, GeneratedArtifactFile>();

  const addFile = (item: GeneratedArtifactFile) => {
    const url = (item.url || '').trim();
    const fid = item.id || extractFileIdFromUrl(url);
    const indexed = fid && fileMetaIndex ? fileMetaIndex[fid] : undefined;
    let name = (item.name || '').trim();
    if (indexed?.name && (!name.includes('.') || name.length < 10)) {
      name = indexed.name;
    }
    if (!url || !name) return;
    const size = item.size ?? indexed?.size;
    const prev = byUrl.get(url);
    if (!prev) {
      byUrl.set(url, { ...item, id: fid || undefined, url, name, size });
    } else {
      byUrl.set(url, {
        ...prev,
        name: prev.name.includes('.') ? prev.name : name,
        size: prev.size ?? size,
        sizeLabel: prev.sizeLabel || item.sizeLabel,
      });
    }
  };

  for (const att of attachments || []) {
    if (!att) continue;
    const url = att.url || (att.id ? `/api/v1/files/${att.id}/download` : '');
    const name = att.filename || att.name || '';
    const size = att.size_bytes ?? att.size;
    if (url && name) {
      addFile({ id: att.id, name, url, size });
    }
  }

  if (content) {
    FILE_LINK_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = FILE_LINK_RE.exec(content)) !== null) {
      const rawLabel = m[1].replace(/\*\*/g, '').trim();
      const url = m[2].trim();
      const fid = extractFileIdFromUrl(url);
      const indexed = fid && fileMetaIndex ? fileMetaIndex[fid] : undefined;
      const fnameMatch = rawLabel.match(FILENAME_IN_LABEL_RE);
      const cleanName = (
        indexed?.name ||
        fnameMatch?.[1] ||
        rawLabel.replace(/^[^\w\u4e00-\u9fa5]+/, '')
      ).trim();
      if (cleanName) {
        addFile({ id: fid || undefined, name: cleanName, url, size: indexed?.size });
      }
    }
  }

  return Array.from(byUrl.values());
}

function formatFileSize(file: GeneratedArtifactFile): string {
  if (file.sizeLabel) return file.sizeLabel;
  const bytes = file.size;
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface ArtifactIconSpec {
  bg: string;
  fold: string;
  badge: string;
  kind: 'excel' | 'csv' | 'pdf' | 'word' | 'slide' | 'zip' | 'code' | 'image' | 'md' | 'doc';
}

function getFileIconSpec(name: string): ArtifactIconSpec {
  const lower = (name || '').toLowerCase();
  const ext = lower.includes('.') ? lower.split('.').pop() || '' : '';

  if (['xlsx', 'xlsm', 'xls'].includes(ext)) {
    return { bg: '#1D6F42', fold: '#4EA371', badge: ext.toUpperCase().slice(0, 4), kind: 'excel' };
  }
  if (ext === 'csv' || ext === 'tsv') {
    return { bg: '#0F766E', fold: '#5EEAD4', badge: ext.toUpperCase(), kind: 'csv' };
  }
  if (ext === 'pdf') {
    return { bg: '#DC2626', fold: '#FCA5A5', badge: 'PDF', kind: 'pdf' };
  }
  if (['doc', 'docx'].includes(ext)) {
    return { bg: '#2563EB', fold: '#93C5FD', badge: 'DOCX', kind: 'word' };
  }
  if (['ppt', 'pptx'].includes(ext)) {
    return { bg: '#D97706', fold: '#FCD34D', badge: 'PPTX', kind: 'slide' };
  }
  if (['zip', 'rar', '7z', 'tar', 'gz', 'skill'].includes(ext)) {
    return { bg: '#B45309', fold: '#FBBF24', badge: ext === 'skill' ? 'SKL' : 'ZIP', kind: 'zip' };
  }
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'ico'].includes(ext)) {
    return { bg: '#7C3AED', fold: '#C4B5FD', badge: ext === 'jpeg' ? 'JPG' : ext.toUpperCase(), kind: 'image' };
  }
  if (['html', 'htm', 'svg'].includes(ext)) {
    return { bg: '#EA580C', fold: '#FDBA74', badge: ext === 'htm' ? 'HTML' : ext.toUpperCase(), kind: 'code' };
  }
  if (['json', 'py', 'js', 'ts', 'tsx', 'jsx', 'sql', 'yaml', 'yml', 'xml', 'css'].includes(ext)) {
    return { bg: '#4F46E5', fold: '#A5B4FC', badge: ext.toUpperCase().slice(0, 4), kind: 'code' };
  }
  if (['md', 'markdown', 'txt'].includes(ext)) {
    return { bg: '#475569', fold: '#94A3B8', badge: ext === 'markdown' ? 'MD' : ext.toUpperCase(), kind: 'md' };
  }
  return { bg: '#64748B', fold: '#94A3B8', badge: 'FILE', kind: 'doc' };
}

function ArtifactFileIcon({ name }: { name: string }) {
  const spec = getFileIconSpec(name);
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 36 36"
      className="size-9 shrink-0"
      aria-hidden="true"
    >
      <path
        d="M7 4.5C7 3.12 8.12 2 9.5 2H21.2L29 9.8V31.5C29 32.88 27.88 34 26.5 34H9.5C8.12 34 7 32.88 7 31.5V4.5Z"
        fill={spec.bg}
      />
      <path
        d="M21.2 2L29 9.8H23.2C22.1 9.8 21.2 8.9 21.2 7.8V2Z"
        fill={spec.fold}
      />
      {/* Crisp type-specific micro glyph above the extension tag */}
      {spec.kind === 'excel' || spec.kind === 'csv' ? (
        <g stroke="#ffffff" strokeOpacity="0.9" strokeWidth="1.35" fill="none">
          <rect x="11.5" y="10.5" width="10" height="7" rx="1" />
          <path d="M11.5 14H21.5M15.8 10.5V17.5" />
        </g>
      ) : spec.kind === 'zip' ? (
        <g stroke="#ffffff" strokeOpacity="0.9" strokeWidth="1.4" strokeLinecap="round" fill="none">
          <path d="M16.5 10V17.5M14.5 12H18.5M14.5 15H18.5" />
        </g>
      ) : spec.kind === 'code' ? (
        <path
          d="M14.5 11.5L11.8 14L14.5 16.5M19.5 11.5L22.2 14L19.5 16.5"
          fill="none"
          stroke="#ffffff"
          strokeOpacity="0.9"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : spec.kind === 'image' ? (
        <g stroke="#ffffff" strokeOpacity="0.9" strokeWidth="1.35" fill="none">
          <rect x="11.5" y="10.5" width="10.5" height="7.2" rx="1.2" />
          <path d="M12 16.5L15 13.8L17.4 15.8L19.2 14.3L21.5 16.5" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      ) : (
        <path
          d="M11.8 12.2H20.5M11.8 15.2H18.2"
          stroke="#ffffff"
          strokeOpacity="0.88"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      )}
      {/* Clear uppercase file-type label */}
      <text
        x="18"
        y="28.2"
        textAnchor="middle"
        fill="#ffffff"
        fontSize={spec.badge.length >= 4 ? '6.6' : '7.4'}
        fontWeight="700"
        fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
        letterSpacing="0.3"
      >
        {spec.badge}
      </text>
    </svg>
  );
}

export function GeneratedArtifacts({
  files,
  isZh,
}: {
  files: GeneratedArtifactFile[];
  isZh: boolean;
}) {
  const openPreview = useChatStore((s) => s.openPreview);
  const [userToggled, setUserToggled] = useState(false);
  const [open, setOpen] = useState(files.length === 1);

  useEffect(() => {
    if (!userToggled) {
      setOpen(files.length === 1);
    }
  }, [files.length, userToggled]);

  if (!files.length) return null;

  const headerLabel = isZh ? `查看所有文件 (${files.length})` : `View all files (${files.length})`;

  const handleDownload = async (file: GeneratedArtifactFile) => {
    try {
      await downloadAuthenticatedFile(file.url, file.name);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : isZh ? '下载失败' : 'Download failed');
    }
  };

  return (
    <div className="mt-3.5 mb-1 w-full">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setUserToggled(true);
          setOpen((v) => !v);
        }}
        className="inline-flex cursor-pointer items-center gap-1 py-0.5 text-[0.875rem] font-medium text-gray-800 transition select-none hover:text-gray-950 dark:text-gray-200 dark:hover:text-white"
      >
        <span>{headerLabel}</span>
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`size-3.5 text-gray-500 transition-transform duration-150 dark:text-gray-400 ${
            open ? 'rotate-90' : ''
          }`}
          aria-hidden="true"
        >
          <path d="m9 18 6-6-6-6" />
        </svg>
      </button>

      {open && (
        <div
          className={`mt-2 grid gap-2 ${
            files.length >= 3 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
          }`}
        >
          {files.map((file) => {
            const sizeText = formatFileSize(file);
            return (
              <div
                key={file.url}
                className="group flex w-full items-center gap-2 rounded-xl bg-[#f5f5f7] px-3 py-2.5 transition-colors hover:bg-[#ebebee] dark:bg-gray-800/75 dark:hover:bg-gray-800"
              >
                <button
                  type="button"
                  title={isZh ? '点击在右侧预览' : 'Preview on right'}
                  onClick={() =>
                    openPreview({
                      fileId: file.id,
                      name: file.name,
                      url: file.url,
                      size: file.size,
                    })
                  }
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
                >
                  <ArtifactFileIcon name={file.name} />

                  <div className="min-w-0 flex-1">
                    <div
                      title={file.name}
                      className="truncate text-[0.84rem] leading-snug font-medium text-gray-900 dark:text-gray-100"
                    >
                      {file.name}
                    </div>
                    {sizeText && (
                      <div className="mt-0.5 text-[11.5px] tabular-nums text-gray-500 dark:text-gray-400">
                        {sizeText}
                      </div>
                    )}
                  </div>
                </button>

                <button
                  type="button"
                  title={isZh ? '下载' : 'Download'}
                  aria-label={`${isZh ? '下载' : 'Download'} ${file.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDownload(file);
                  }}
                  className="flex size-7 shrink-0 items-center justify-center rounded-lg text-gray-400 transition-colors hover:bg-black/[0.06] hover:text-gray-800 dark:text-gray-500 dark:hover:bg-white/[0.08] dark:hover:text-gray-100"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.85"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="size-3.5"
                  >
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
