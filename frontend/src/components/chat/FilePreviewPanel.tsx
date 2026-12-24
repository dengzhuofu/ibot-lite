import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  FolderArchive,
  Loader2,
  Pencil,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  api,
  downloadAuthenticatedFile,
  fetchAuthenticatedBlobUrl,
  type FilePreviewPayload,
} from '@/api/client';
import { MarkdownContent } from '@/components/chat/MarkdownContent';
import { FileTypeBadge } from '@/components/ui/FileTypeBadge';
import type { PreviewTarget } from '@/stores/chat';
import { useDragPanScroll } from '@/utils/useDragPanScroll';

function extractFileIdFromUrl(url?: string): string {
  if (!url) return '';
  const m = url.match(/\/api\/v1\/files\/([^/?#]+)/);
  return m?.[1] ? decodeURIComponent(m[1]) : '';
}

function formatSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function colIndexToLetter(idx: number): string {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function parseCsvText(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || (ch === '\r' && text[i + 1] === '\n')) {
      if (ch === '\r') i++;
      row.push(field);
      field = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

function LineNumberedCode({ content }: { content: string }) {
  const lines = useMemo(() => content.split(/\r?\n/), [content]);
  return (
    <div className="min-h-full overflow-auto bg-[#fafafa] p-4 font-mono text-[12.5px] leading-[1.65] text-gray-800 dark:bg-[#12141a] dark:text-gray-200">
      <table className="w-full border-collapse">
        <tbody>
          {lines.map((line, idx) => (
            <tr key={idx} className="hover:bg-black/[0.025] dark:hover:bg-white/[0.03]">
              <td className="w-10 pr-4 text-right text-[11px] text-gray-400 select-none align-top tabular-nums dark:text-gray-600">
                {idx + 1}
              </td>
              <td className="whitespace-pre-wrap break-all align-top">{line || ' '}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function FilePreviewPanel({
  target,
  isZh,
  onClose,
}: {
  target: PreviewTarget;
  isZh: boolean;
  onClose: () => void;
}) {
  const fileId = target.fileId || extractFileIdFromUrl(target.url);
  const [innerPath, setInnerPath] = useState<string | undefined>(target.innerPath);
  const [activeSheet, setActiveSheet] = useState<string | undefined>(undefined);
  const [payload, setPayload] = useState<FilePreviewPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showRaw, setShowRaw] = useState(false);
  const [copied, setCopied] = useState(false);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [excelEditEnabled, setExcelEditEnabled] = useState(true);
  const [selectedCell, setSelectedCell] = useState<{ r: number; c: number } | null>(null);
  const [excelEdits, setExcelEdits] = useState<Record<string, string>>({});
  const blobUrlRef = useRef<string | null>(null);
  const excelPan = useDragPanScroll<HTMLDivElement>();
  const csvPan = useDragPanScroll<HTMLDivElement>();

  // Reset local navigation state whenever target changes
  useEffect(() => {
    setInnerPath(target.innerPath);
    setActiveSheet(undefined);
    setShowRaw(false);
    setZoom(1);
    setSelectedCell(null);
    setExcelEdits({});
  }, [target.fileId, target.url, target.name, target.inlineContent, target.innerPath]);

  useEffect(() => {
    setSelectedCell(null);
    setExcelEdits({});
  }, [activeSheet]);

  // Cleanup any created object URL
  const clearBlob = () => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setBlobUrl(null);
  };

  useEffect(() => () => clearBlob(), []);

  // Load preview payload
  useEffect(() => {
    let cancelled = false;
    clearBlob();
    setError(null);

    if (typeof target.inlineContent === 'string') {
      const cat = target.inlineCategory || 'code';
      setPayload({
        kind: 'text',
        category: cat,
        filename: target.name,
        content: target.inlineContent,
        size_bytes: new Blob([target.inlineContent]).size,
      });
      setLoading(false);
      return;
    }

    if (!fileId) {
      setPayload(null);
      setError(isZh ? '无法解析文件 ID' : 'Unable to resolve file ID');
      return;
    }

    setLoading(true);
    api
      .previewFile(fileId, { sheet: activeSheet, innerPath })
      .then(async (res) => {
        if (cancelled) return;
        setPayload(res);
        if (res.kind === 'binary') {
          if (res.data_url) {
            setBlobUrl(res.data_url);
          } else if (res.download_url) {
            const loaded = await fetchAuthenticatedBlobUrl(res.download_url);
            if (cancelled) {
              URL.revokeObjectURL(loaded.blobUrl);
              return;
            }
            blobUrlRef.current = loaded.blobUrl;
            setBlobUrl(loaded.blobUrl);
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [fileId, activeSheet, innerPath, target.inlineContent, target.inlineCategory, target.name, isZh]);

  const displayFilename = payload?.filename || target.name;
  const displaySize = payload?.size_bytes ?? target.size;
  const canToggleRaw =
    payload?.kind === 'text' &&
    ['html', 'svg', 'markdown', 'csv', 'json'].includes(payload.category);

  const prettyJson = useMemo(() => {
    if (payload?.kind !== 'text' || payload.category !== 'json' || !payload.content) return null;
    try {
      return JSON.stringify(JSON.parse(payload.content), null, 2);
    } catch {
      return null;
    }
  }, [payload]);

  const csvRows = useMemo(() => {
    if (payload?.kind !== 'text' || payload.category !== 'csv' || !payload.content) return [];
    const delim = displayFilename.toLowerCase().endsWith('.tsv') ? '\t' : ',';
    return parseCsvText(payload.content, delim);
  }, [payload, displayFilename]);

  const handleCopyContent = async () => {
    if (!payload?.content) return;
    try {
      await navigator.clipboard.writeText(payload.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  const handleDownload = async () => {
    if (typeof target.inlineContent === 'string') {
      const blob = new Blob([target.inlineContent], { type: 'text/plain;charset=utf-8' });
      const u = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = u;
      a.download = displayFilename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(u), 1000);
      return;
    }
    const url = target.url || (fileId ? `/api/v1/files/${fileId}/download` : '');
    if (!url) return;
    try {
      await downloadAuthenticatedFile(url, target.name);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : isZh ? '下载失败' : 'Download failed');
    }
  };

  const svgHtmlDoc = useMemo(() => {
    if (payload?.kind !== 'text' || payload.category !== 'svg' || !payload.content) return '';
    return `<!doctype html><html><head><style>html,body{margin:0;height:100%;display:flex;align-items:center;justify-content:center;background:#fff;}svg{max-width:100%;max-height:100%;}</style></head><body>${payload.content}</body></html>`;
  }, [payload]);

  const ROW_HEADER_W = 38;
  const COL_HEADER_H = 24;

  const excelGeometry = useMemo(() => {
    if (payload?.kind !== 'excel') {
      return { colWidths: [] as number[], rowHeights: [] as number[], colLefts: [] as number[], rowTops: [] as number[] };
    }
    const colCount = payload.col_count || 0;
    const rowCount = payload.rows?.length || 0;
    const colWidths = Array.from({ length: colCount }, (_, i) =>
      payload.col_widths && payload.col_widths[i] !== undefined ? payload.col_widths[i] : 78
    );
    const rowHeights = Array.from({ length: rowCount }, (_, i) =>
      payload.row_heights && payload.row_heights[i] !== undefined ? payload.row_heights[i] : 22
    );
    const colLefts: number[] = [];
    let accX = ROW_HEADER_W;
    for (let i = 0; i < colCount; i++) {
      colLefts.push(accX);
      accX += colWidths[i];
    }
    colLefts.push(accX);

    const rowTops: number[] = [];
    let accY = COL_HEADER_H;
    for (let i = 0; i < rowCount; i++) {
      rowTops.push(accY);
      accY += rowHeights[i];
    }
    rowTops.push(accY);

    return { colWidths, rowHeights, colLefts, rowTops };
  }, [payload]);

  const selectedCellObj = useMemo(() => {
    if (!selectedCell || payload?.kind !== 'excel' || !payload.rows) return null;
    const row = payload.rows[selectedCell.r];
    if (!row) return null;
    return row.find((cell, idx) => (cell.c ?? idx) === selectedCell.c) || null;
  }, [selectedCell, payload]);

  const selectedCellKey = selectedCell ? `${selectedCell.r}:${selectedCell.c}` : '';
  const selectedCellCoord = selectedCell
    ? `${colIndexToLetter(selectedCell.c)}${selectedCell.r + 1}`
    : '';
  const selectedCellBarValue = selectedCell
    ? excelEdits[selectedCellKey] !== undefined
      ? excelEdits[selectedCellKey]
      : selectedCellObj?.f || selectedCellObj?.v || ''
    : '';
  const hasExcelEdits = Object.keys(excelEdits).length > 0;

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-white dark:bg-gray-900">
      {/* Header Toolbar */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-black/[0.06] bg-gray-50/70 px-3.5 dark:border-white/[0.08] dark:bg-gray-950/60">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {innerPath && (
            <button
              type="button"
              onClick={() => {
                setInnerPath(undefined);
                setActiveSheet(undefined);
                setShowRaw(false);
              }}
              title={isZh ? '返回压缩包文件列表' : 'Back to archive'}
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-gray-500 transition hover:bg-black/[0.06] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
            >
              <ArrowLeft className="size-4" />
            </button>
          )}
          <FileTypeBadge filename={displayFilename} contentType={payload?.content_type} />
          <div className="min-w-0 flex-1">
            <div
              title={displayFilename}
              className="truncate text-[13px] font-medium text-gray-900 dark:text-gray-100"
            >
              {displayFilename}
            </div>
            {displaySize ? (
              <div className="text-[10.5px] tabular-nums text-gray-400">
                {payload?.archive_filename ? `${payload.archive_filename} · ` : ''}
                {formatSize(displaySize)}
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {payload?.kind === 'excel' && (
            <>
              {hasExcelEdits && (
                <button
                  type="button"
                  title={isZh ? '重置编辑内容' : 'Reset edits'}
                  onClick={() => setExcelEdits({})}
                  className="inline-flex h-7 items-center gap-1 rounded-full bg-black/[0.05] px-2 text-[11px] text-gray-600 transition hover:bg-black/[0.08] hover:text-gray-900 dark:bg-white/[0.08] dark:text-gray-300"
                >
                  <RotateCcw className="size-3" />
                  <span>{isZh ? '重置' : 'Reset'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setExcelEditEnabled((v) => !v)}
                title={
                  isZh
                    ? '默认开启编辑模式，可直接点击单元格查看公式或修改内容'
                    : 'Enable inline cell editing & formula bar'
                }
                className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] transition ${
                  excelEditEnabled
                    ? 'bg-[#0e385f]/10 font-medium text-[#0e385f] dark:bg-[#84bdf0]/15 dark:text-[#84bdf0]'
                    : 'bg-black/[0.05] text-gray-600 hover:bg-black/[0.08] dark:bg-white/[0.08] dark:text-gray-300'
                }`}
              >
                <Pencil className="size-3" />
                <span>
                  {excelEditEnabled
                    ? isZh
                      ? '编辑已开启'
                      : 'Edit Enabled'
                    : isZh
                      ? '启用编辑'
                      : 'Enable Edit'}
                </span>
              </button>
            </>
          )}
          {canToggleRaw && (
            <button
              type="button"
              onClick={() => setShowRaw((v) => !v)}
              className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] transition ${
                showRaw
                  ? 'bg-[#0e385f] text-white'
                  : 'bg-black/[0.05] text-gray-600 hover:bg-black/[0.08] hover:text-gray-900 dark:bg-white/[0.08] dark:text-gray-300 dark:hover:bg-white/[0.12]'
              }`}
            >
              {showRaw ? <Eye className="size-3" /> : <Code2 className="size-3" />}
              <span>{showRaw ? (isZh ? '预览' : 'Preview') : isZh ? '源码' : 'Code'}</span>
            </button>
          )}

          {payload?.kind === 'binary' && payload.category === 'image' && (
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.25, +(z - 0.25).toFixed(2)))}
                className="flex size-7 items-center justify-center rounded-lg text-gray-500 hover:bg-black/[0.06] dark:text-gray-400 dark:hover:bg-white/[0.08]"
              >
                <ZoomOut className="size-3.5" />
              </button>
              <span className="w-10 text-center text-[11px] tabular-nums text-gray-500">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))}
                className="flex size-7 items-center justify-center rounded-lg text-gray-500 hover:bg-black/[0.06] dark:text-gray-400 dark:hover:bg-white/[0.08]"
              >
                <ZoomIn className="size-3.5" />
              </button>
            </div>
          )}

          {payload?.kind === 'text' && payload.content && (
            <button
              type="button"
              title={isZh ? '复制内容' : 'Copy'}
              onClick={() => void handleCopyContent()}
              className="flex size-7 items-center justify-center rounded-lg text-gray-500 transition hover:bg-black/[0.06] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
            >
              {copied ? (
                <Check className="size-3.5 text-emerald-500" />
              ) : (
                <Copy className="size-3.5" />
              )}
            </button>
          )}

          <button
            type="button"
            title={isZh ? '下载文件' : 'Download'}
            onClick={() => void handleDownload()}
            className="flex size-7 items-center justify-center rounded-lg text-gray-500 transition hover:bg-black/[0.06] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <Download className="size-3.5" />
          </button>

          <button
            type="button"
            title={isZh ? '关闭预览' : 'Close'}
            onClick={onClose}
            className="flex size-7 items-center justify-center rounded-lg text-gray-500 transition hover:bg-black/[0.06] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <X className="size-4" />
          </button>
        </div>
      </div>

      {/* Preview Body */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {loading ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-xs text-gray-500">
            <Loader2 className="size-5 animate-spin text-[#0e385f] dark:text-[#84bdf0]" />
            <span>{isZh ? '正在加载预览...' : 'Loading preview...'}</span>
          </div>
        ) : error ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <div className="text-xs text-rose-500">{error}</div>
            <button
              type="button"
              onClick={() => void handleDownload()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0e385f] px-3.5 py-1.5 text-xs text-white transition hover:bg-[#0a2a47]"
            >
              <Download className="size-3.5" />
              <span>{isZh ? '直接下载查看' : 'Download file'}</span>
            </button>
          </div>
        ) : !payload ? null : payload.kind === 'excel' ? (
          <div className="flex min-h-0 flex-1 flex-col">
            {/* Formula / Edit Bar (enabled by default matching Excel Enable Editing) */}
            {excelEditEnabled && (
              <div className="flex h-8 shrink-0 items-center gap-2 border-b border-black/[0.06] bg-gray-50/70 px-3 text-xs dark:border-white/[0.08] dark:bg-gray-950/60">
                <span className="w-11 shrink-0 text-center font-mono text-[11px] font-medium text-gray-600 dark:text-gray-300">
                  {selectedCellCoord || 'A1'}
                </span>
                <span className="h-4 w-px bg-black/[0.08] dark:bg-white/[0.1]" />
                <span className="shrink-0 font-serif text-[12px] italic text-gray-400 select-none">
                  fx
                </span>
                <input
                  type="text"
                  data-no-pan
                  disabled={!selectedCell}
                  value={selectedCellBarValue}
                  placeholder={
                    isZh
                      ? '点击任意单元格查看公式或直接编辑...'
                      : 'Click any cell to inspect formula or edit...'
                  }
                  onChange={(e) => {
                    if (!selectedCell) return;
                    setExcelEdits((prev) => ({ ...prev, [selectedCellKey]: e.target.value }));
                  }}
                  className="h-6 min-w-0 flex-1 bg-transparent font-mono text-[11.5px] text-gray-800 outline-none placeholder:font-sans placeholder:text-gray-400 dark:text-gray-100"
                />
              </div>
            )}

            <div
              ref={excelPan.containerRef}
              onMouseDown={excelPan.onMouseDown}
              onDragStart={(e) => e.preventDefault()}
              className={`ibot-pan-scroll min-h-0 flex-1 overflow-auto bg-white ${
                excelPan.dragging ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            >
              {payload.rows && payload.rows.length > 0 ? (
                <div className="relative w-max">
                  <table className="w-max table-fixed border-collapse bg-white text-[11.5px] tabular-nums text-gray-900">
                    <colgroup>
                      <col style={{ width: `${ROW_HEADER_W}px` }} />
                      {excelGeometry.colWidths.map((w, cIdx) => (
                        <col key={cIdx} style={{ width: `${w}px` }} />
                      ))}
                    </colgroup>
                    <thead className="sticky top-0 z-20 bg-[#f3f4f6] text-[10.5px] font-medium text-gray-500">
                      <tr style={{ height: `${COL_HEADER_H}px` }}>
                        <th className="sticky left-0 z-30 border-r border-b border-gray-200 bg-[#f3f4f6] px-1 text-center" />
                        {excelGeometry.colWidths.map((w, cIdx) =>
                          w === 0 ? (
                            <th key={cIdx} className="p-0" />
                          ) : (
                            <th
                              key={cIdx}
                              className="overflow-hidden border-r border-b border-gray-200 px-1 text-center font-medium select-none"
                            >
                              {colIndexToLetter(cIdx)}
                            </th>
                          )
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {payload.rows.map((row, rIdx) => {
                        const rH = excelGeometry.rowHeights[rIdx] ?? 22;
                        if (rH === 0) return null;
                        return (
                          <tr key={rIdx} style={{ height: `${rH}px` }}>
                            <td className="sticky left-0 z-10 border-r border-b border-gray-200 bg-[#f8f9fa] px-1 text-center text-[10.5px] text-gray-400 select-none">
                              {rIdx + 1}
                            </td>
                            {row.map((cell, arrIdx) => {
                              const colIdx = cell.c ?? arrIdx;
                              const colW = excelGeometry.colWidths[colIdx] ?? 78;
                              if (colW === 0 && !cell.cs) {
                                return <td key={colIdx} className="p-0" />;
                              }
                              const cKey = `${rIdx}:${colIdx}`;
                              const isSelected =
                                selectedCell?.r === rIdx && selectedCell?.c === colIdx;
                              const displayVal =
                                excelEdits[cKey] !== undefined ? excelEdits[cKey] : cell.v;
                              const defaultGridBorder = '1px solid #e5e7eb';
                              return (
                                <td
                                  key={colIdx}
                                  rowSpan={cell.rs}
                                  colSpan={cell.cs}
                                  onClick={() => setSelectedCell({ r: rIdx, c: colIdx })}
                                  title={cell.f ? `${displayVal}  (${cell.f})` : displayVal || undefined}
                                  style={{
                                    backgroundColor: cell.bg || undefined,
                                    color: cell.fg || '#111827',
                                    fontSize: cell.fs ? `${cell.fs}px` : undefined,
                                    fontWeight: cell.b ? 600 : undefined,
                                    fontStyle: cell.it ? 'italic' : undefined,
                                    textAlign: cell.a || undefined,
                                    verticalAlign:
                                      cell.va === 'top'
                                        ? 'top'
                                        : cell.va === 'bottom'
                                          ? 'bottom'
                                          : 'middle',
                                    borderTop: cell.bd?.t || undefined,
                                    borderRight: cell.bd?.r || defaultGridBorder,
                                    borderBottom: cell.bd?.b || defaultGridBorder,
                                    borderLeft: cell.bd?.l || undefined,
                                    boxShadow: isSelected ? 'inset 0 0 0 2px #0e385f' : undefined,
                                  }}
                                  className={`overflow-hidden px-1.5 py-0.5 leading-tight ${
                                    cell.w ? 'whitespace-pre-wrap break-words' : 'whitespace-nowrap text-ellipsis'
                                  }`}
                                >
                                  {excelEditEnabled && isSelected ? (
                                    <input
                                      type="text"
                                      data-no-pan
                                      value={displayVal}
                                      onChange={(e) =>
                                        setExcelEdits((prev) => ({ ...prev, [cKey]: e.target.value }))
                                      }
                                      style={{
                                        color: cell.fg || '#111827',
                                        textAlign: cell.a || undefined,
                                      }}
                                      className="w-full bg-transparent outline-none"
                                    />
                                  ) : (
                                    displayVal
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>

                  {/* Anchored Embedded Images rendered at their authentic Excel cell coordinates */}
                  {payload.images &&
                    payload.images.map((im, idx) => {
                      const col = Math.max(0, Math.min(im.col ?? 0, excelGeometry.colLefts.length - 1));
                      const row = Math.max(0, Math.min(im.row ?? 0, excelGeometry.rowTops.length - 1));
                      const left = (excelGeometry.colLefts[col] ?? ROW_HEADER_W) + (im.col_off ?? 0);
                      const top = (excelGeometry.rowTops[row] ?? COL_HEADER_H) + (im.row_off ?? 0);
                      let wPx = im.width || 160;
                      let hPx = im.height || 120;
                      if (im.to_col != null && im.to_row != null) {
                        const tc = Math.max(col, Math.min(im.to_col, excelGeometry.colLefts.length - 1));
                        const tr = Math.max(row, Math.min(im.to_row, excelGeometry.rowTops.length - 1));
                        const spanW = (excelGeometry.colLefts[tc] ?? left) + (im.to_col_off ?? 0) - left;
                        const spanH = (excelGeometry.rowTops[tr] ?? top) + (im.to_row_off ?? 0) - top;
                        if (spanW > 12) wPx = spanW;
                        if (spanH > 12) hPx = spanH;
                      } else if (wPx > 360 || hPx > 260) {
                        // Scale down raw full-res OneCellAnchor photos cleanly to fit Excel box proportions
                        const scale = Math.min(320 / wPx, 220 / hPx, 1);
                        wPx = Math.round(wPx * scale);
                        hPx = Math.round(hPx * scale);
                      }
                      return (
                        <img
                          key={idx}
                          src={im.data_url}
                          alt={im.name}
                          draggable={false}
                          style={{
                            position: 'absolute',
                            left: `${left}px`,
                            top: `${top}px`,
                            width: `${wPx}px`,
                            height: `${hPx}px`,
                          }}
                          className="pointer-events-none z-10 object-contain"
                        />
                      );
                    })}
                </div>
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-gray-400">
                  {isZh ? '该工作表为空' : 'Empty worksheet'}
                </div>
              )}
              {payload.truncated && (
                <div className="border-t border-black/[0.06] bg-amber-50/70 px-3 py-1.5 text-[11px] text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                  {isZh
                    ? `仅预览前 ${payload.rows?.length || 0} 行 × ${payload.col_count || 0} 列（共 ${payload.total_rows} 行 × ${payload.total_cols} 列），完整内容请下载查看。`
                    : `Preview capped at ${payload.rows?.length || 0} rows × ${payload.col_count || 0} cols (of ${payload.total_rows} × ${payload.total_cols}). Download for full workbook.`}
                </div>
              )}
            </div>

            {/* Excel Bottom Sheet Tabs */}
            {payload.sheet_names && payload.sheet_names.length > 0 && (
              <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-t border-black/[0.08] bg-gray-50 px-2 py-1.5 dark:border-white/[0.08] dark:bg-gray-950">
                {payload.sheet_names.map((sname) => {
                  const selected = sname === payload.active_sheet;
                  return (
                    <button
                      key={sname}
                      type="button"
                      onClick={() => setActiveSheet(sname)}
                      className={`shrink-0 rounded-lg px-2.5 py-1 text-xs transition ${
                        selected
                          ? 'bg-white font-semibold text-[#0e385f] shadow-2xs dark:bg-gray-800 dark:text-[#84bdf0]'
                          : 'text-gray-600 hover:bg-black/[0.04] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      {sname}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : payload.kind === 'docx' ? (
          <div className="min-h-0 flex-1 overflow-auto bg-[#f5f6f8] p-5 dark:bg-gray-950">
            <div className="mx-auto max-w-2xl rounded-xl bg-white px-7 py-6 shadow-[0_1px_3px_rgba(15,23,42,0.06)] dark:bg-gray-900">
              {payload.blocks && payload.blocks.length > 0 ? (
                <div className="space-y-3 text-[13.5px] leading-relaxed text-gray-800 dark:text-gray-200">
                  {payload.blocks.map((b, idx) => {
                    if (b.type === 'heading') {
                      const cls =
                        b.level === 1
                          ? 'text-lg font-semibold text-gray-900 dark:text-white pt-2'
                          : b.level === 2
                            ? 'text-base font-semibold text-gray-900 dark:text-white pt-1.5'
                            : 'text-sm font-semibold text-gray-900 dark:text-white pt-1';
                      return (
                        <div key={idx} className={cls}>
                          {b.text}
                        </div>
                      );
                    }
                    if (b.type === 'table') {
                      return (
                        <div
                          key={idx}
                          className="my-2 overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700"
                        >
                          <table className="w-full border-collapse text-xs">
                            <tbody>
                              {b.rows.map((r, rIdx) => (
                                <tr
                                  key={rIdx}
                                  className={rIdx === 0 ? 'bg-gray-50 font-medium dark:bg-gray-800' : ''}
                                >
                                  {r.map((cell, cIdx) => (
                                    <td
                                      key={cIdx}
                                      className="border-r border-b border-gray-200 px-2.5 py-1.5 last:border-r-0 dark:border-gray-700"
                                    >
                                      {cell}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      );
                    }
                    return <p key={idx}>{b.text}</p>;
                  })}
                </div>
              ) : (
                <div className="py-12 text-center text-xs text-gray-400">
                  {isZh ? '文档无文本内容' : 'Empty document'}
                </div>
              )}
            </div>
          </div>
        ) : payload.kind === 'zip' ? (
          <div className="min-h-0 flex-1 overflow-auto p-4">
            <div className="mb-3 flex items-center gap-2 text-xs text-gray-500">
              <FolderArchive className="size-4 text-amber-500" />
              <span>
                {isZh
                  ? `压缩包内共 ${payload.entries?.length || 0} 个文件，点击任意支持的文件即可直接预览`
                  : `${payload.entries?.length || 0} files in archive — click any supported file to preview`}
              </span>
            </div>
            <div className="flex flex-col gap-1.5">
              {(payload.entries || []).map((entry) => (
                <button
                  key={entry.path}
                  type="button"
                  disabled={!entry.previewable}
                  onClick={() => {
                    if (!entry.previewable) return;
                    setActiveSheet(undefined);
                    setShowRaw(false);
                    setInnerPath(entry.path);
                  }}
                  className={`flex w-full items-center gap-3 rounded-xl bg-[#f5f5f7] px-3 py-2.5 text-left transition dark:bg-white/[0.04] ${
                    entry.previewable
                      ? 'cursor-pointer hover:bg-[#ebebee] dark:hover:bg-white/[0.08]'
                      : 'cursor-not-allowed opacity-60'
                  }`}
                >
                  <FileTypeBadge filename={entry.name} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-gray-900 dark:text-gray-100">
                      {entry.name}
                    </div>
                    {entry.path !== entry.name && (
                      <div className="truncate font-mono text-[10.5px] text-gray-400">
                        {entry.path}
                      </div>
                    )}
                  </div>
                  <span className="shrink-0 text-[11px] tabular-nums text-gray-400">
                    {formatSize(entry.size)}
                  </span>
                  {entry.previewable && (
                    <span className="shrink-0 rounded-full bg-[#0e385f]/[0.08] px-2 py-0.5 text-[11px] font-medium text-[#0e385f] dark:bg-[#84bdf0]/15 dark:text-[#84bdf0]">
                      {isZh ? '预览' : 'Preview'}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        ) : payload.kind === 'binary' ? (
          payload.category === 'pdf' && blobUrl ? (
            <iframe
              src={blobUrl}
              title={displayFilename}
              className="h-full w-full flex-1 border-0 bg-gray-100 dark:bg-gray-950"
            />
          ) : payload.category === 'image' && blobUrl ? (
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-[#f5f6f8] p-6 dark:bg-gray-950">
              <img
                src={blobUrl}
                alt={displayFilename}
                style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
                className="max-h-full max-w-full rounded-lg shadow-sm transition-transform"
              />
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center text-xs text-gray-400">
              <Loader2 className="size-4 animate-spin" />
            </div>
          )
        ) : payload.kind === 'text' ? (
          payload.category === 'html' && !showRaw ? (
            <iframe
              srcDoc={payload.content || ''}
              title={displayFilename}
              sandbox="allow-scripts allow-same-origin"
              className="h-full w-full flex-1 border-0 bg-white"
            />
          ) : payload.category === 'svg' && !showRaw ? (
            <iframe
              srcDoc={svgHtmlDoc}
              title={displayFilename}
              sandbox="allow-scripts"
              className="h-full w-full flex-1 border-0 bg-white"
            />
          ) : payload.category === 'markdown' && !showRaw ? (
            <div className="min-h-0 flex-1 overflow-auto p-6">
              <MarkdownContent content={payload.content || ''} polishEmoji={false} />
            </div>
          ) : payload.category === 'csv' && !showRaw && csvRows.length > 0 ? (
            <div
              ref={csvPan.containerRef}
              onMouseDown={csvPan.onMouseDown}
              onDragStart={(e) => e.preventDefault()}
              className={`ibot-pan-scroll min-h-0 flex-1 overflow-auto ${
                csvPan.dragging ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            >
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs tabular-nums">
                  <thead className="bg-gray-50 text-gray-500 dark:bg-gray-800 dark:text-gray-400">
                    <tr>
                      {csvRows[0].map((h, i) => (
                        <th key={i} className="border-b border-gray-200 px-3 py-2 font-medium dark:border-gray-700">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {csvRows.slice(1, 300).map((r, rIdx) => (
                      <tr key={rIdx} className="hover:bg-gray-50/70 dark:hover:bg-white/[0.03]">
                        {r.map((c, cIdx) => (
                          <td
                            key={cIdx}
                            className="border-b border-gray-100 px-3 py-1.5 text-gray-800 dark:border-gray-800 dark:text-gray-200"
                          >
                            {c}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <LineNumberedCode
              content={
                payload.category === 'json' && !showRaw && prettyJson
                  ? prettyJson
                  : payload.content || ''
              }
            />
          )
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-xs text-gray-500">
            <FileTypeBadge filename={displayFilename} size="md" />
            <div>{isZh ? '该文件格式暂不支持在线预览，请下载查看。' : 'Preview not available for this file type.'}</div>
            <button
              type="button"
              onClick={() => void handleDownload()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0e385f] px-3.5 py-1.5 text-xs text-white transition hover:bg-[#0a2a47]"
            >
              <Download className="size-3.5" />
              <span>{isZh ? '下载文件' : 'Download'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
