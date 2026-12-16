import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Download,
  FileText,
  Folder,
  FolderPlus,
  Globe,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Settings,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { notifyUpdated } from '@/utils/notify';
import { api, type AccessGrant, type KnowledgeDetail } from '@/api/client';
import { Modal } from '@/components/ui/Modal';
import { PrimaryPillButton, SecondaryPillButton } from '@/components/ui/SettingPrimitives';
import { AccessButton, AccessControlModal } from './AccessControlModal';
import { ConfirmDialog } from './ConfirmDialog';

interface KnowledgeDetailViewProps {
  kb: KnowledgeDetail;
  isZh: boolean;
  canShare: boolean;
  canSharePublic: boolean;
  onBack: () => void;
  onRefresh: () => Promise<void>;
}

export function KnowledgeDetailView({
  kb,
  isZh,
  canShare,
  canSharePublic,
  onBack,
  onRefresh,
}: KnowledgeDetailViewProps) {
  const writeAccess = kb.write_access !== false;
  const [currentDirId, setCurrentDirId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'updated' | 'name'>('updated');
  const [addMenuOpen, setAddMenuOpen] = useState(false);

  // Selected file preview / indexed-text editor
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [viewerMode, setViewerMode] = useState<'preview' | 'indexed'>('preview');
  const [fileLoading, setFileLoading] = useState(false);
  const [fileContent, setFileContent] = useState('');
  const [fileDraft, setFileDraft] = useState('');
  const [fileMeta, setFileMeta] = useState<{
    filename: string;
    content_type: string;
    size_bytes: number;
    chunk_count: number;
    status: string;
  } | null>(null);
  const [editingIndexed, setEditingIndexed] = useState(false);
  const [savingContent, setSavingContent] = useState(false);

  // Modals
  const [newDirOpen, setNewDirOpen] = useState(false);
  const [newDirName, setNewDirName] = useState('');
  const [webpageOpen, setWebpageOpen] = useState(false);
  const [webpageUrl, setWebpageUrl] = useState('');
  const [webpageLoading, setWebpageLoading] = useState(false);
  const [textModalOpen, setTextModalOpen] = useState(false);
  const [textTitle, setTextTitle] = useState('');
  const [textBody, setTextBody] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editName, setEditName] = useState(kb.name);
  const [editDesc, setEditDesc] = useState(kb.description || '');
  const [editChunkSize, setEditChunkSize] = useState(kb.chunk_size || 800);
  const [editChunkOverlap, setEditChunkOverlap] = useState(kb.chunk_overlap || 120);
  const [editMaxFiles, setEditMaxFiles] = useState(String((kb.meta?.max_file_count as number) || ''));
  const [editMaxSizeMb, setEditMaxSizeMb] = useState(String((kb.meta?.max_file_size as number) || ''));
  const [editExternalUrl, setEditExternalUrl] = useState(String(kb.external_config?.endpoint || ''));
  const [editExternalKey, setEditExternalKey] = useState(String(kb.external_config?.api_key || ''));
  const [accessOpen, setAccessOpen] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [deleteFileTarget, setDeleteFileTarget] = useState<{ file_id: string; filename: string } | null>(null);
  const [deleteDirTarget, setDeleteDirTarget] = useState<{ id: string; name: string } | null>(null);

  // RAG test
  const [ragQuery, setRagQuery] = useState('');
  const [ragLoading, setRagLoading] = useState(false);
  const [ragHits, setRagHits] = useState<{ filename: string; content: string; score: number }[]>([]);

  // Upload progress & dropzone
  const [uploading, setUploading] = useState(false);
  const [dragOverDropzone, setDragOverDropzone] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const addMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  useEffect(() => {
    setEditName(kb.name);
    setEditDesc(kb.description || '');
    setEditChunkSize(kb.chunk_size || 800);
    setEditChunkOverlap(kb.chunk_overlap || 120);
    setEditMaxFiles(String((kb.meta?.max_file_count as number) || ''));
    setEditMaxSizeMb(String((kb.meta?.max_file_size as number) || ''));
    setEditExternalUrl(String(kb.external_config?.endpoint || ''));
    setEditExternalKey(String(kb.external_config?.api_key || ''));
  }, [kb]);

  useEffect(() => {
    if (!selectedFileId) {
      setFileMeta(null);
      setFileContent('');
      setFileDraft('');
      setEditingIndexed(false);
      return;
    }
    setFileLoading(true);
    api
      .getKnowledgeFileContent(kb.id, selectedFileId)
      .then((res) => {
        setFileMeta({
          filename: res.filename,
          content_type: res.content_type,
          size_bytes: res.size_bytes,
          chunk_count: res.chunk_count,
          status: res.status,
        });
        setFileContent(res.content || '');
        setFileDraft(res.content || '');
        setEditingIndexed(false);
      })
      .catch((err) => {
        toast.error(err instanceof Error ? err.message : 'Failed to load file');
      })
      .finally(() => setFileLoading(false));
  }, [kb.id, selectedFileId]);

  const dirMap = useMemo(() => {
    const m = new Map<string, { id: string; parent_id?: string | null; name: string }>();
    for (const d of kb.directories || []) m.set(d.id, d);
    return m;
  }, [kb.directories]);

  const breadcrumbs = useMemo(() => {
    const trail: { id: string; name: string }[] = [];
    let cur = currentDirId;
    const seen = new Set<string>();
    while (cur && dirMap.has(cur) && !seen.has(cur)) {
      seen.add(cur);
      const node = dirMap.get(cur)!;
      trail.unshift({ id: node.id, name: node.name });
      cur = node.parent_id || null;
    }
    return trail;
  }, [currentDirId, dirMap]);

  const visibleDirs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (kb.directories || [])
      .filter((d) => (q ? d.name.toLowerCase().includes(q) : (d.parent_id || null) === currentDirId))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [kb.directories, currentDirId, searchQuery]);

  const visibleFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = (kb.files || []).filter((f) =>
      q ? f.filename.toLowerCase().includes(q) : (f.directory_id || null) === currentDirId
    );
    return [...list].sort((a, b) =>
      sortBy === 'name'
        ? a.filename.localeCompare(b.filename)
        : (b.created_at || 0) - (a.created_at || 0)
    );
  }, [kb.files, currentDirId, searchQuery, sortBy]);

  const uploadFilesList = async (files: FileList | File[]) => {
    const arr = Array.from(files);
    if (arr.length === 0) return;
    setUploading(true);
    let okCount = 0;
    try {
      for (const f of arr) {
        const up = await api.uploadFile(f);
        await api.attachFileToKnowledge(kb.id, up.id, currentDirId);
        okCount += 1;
      }
      toast.success(isZh ? `已上传并索引 ${okCount} 个文件` : `Uploaded ${okCount} file(s)`);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleCreateDir = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDirName.trim()) return;
    try {
      await api.createKnowledgeDir(kb.id, newDirName.trim(), currentDirId);
      setNewDirName('');
      setNewDirOpen(false);
      toast.success(isZh ? '目录已创建' : 'Directory created');
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed');
    }
  };

  const handleIngestWebpage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!webpageUrl.trim()) return;
    setWebpageLoading(true);
    try {
      const res = await api.ingestWebpageToKnowledge(kb.id, webpageUrl.trim(), currentDirId);
      toast.success(
        isZh
          ? `网页已抓取并索引（${res.chunk_count} 分片）`
          : `Webpage indexed (${res.chunk_count} chunks)`
      );
      setWebpageUrl('');
      setWebpageOpen(false);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Webpage fetch failed');
    } finally {
      setWebpageLoading(false);
    }
  };

  const handleAddText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!textTitle.trim() || !textBody.trim()) return;
    const filename = textTitle.trim().endsWith('.md') ? textTitle.trim() : `${textTitle.trim()}.md`;
    const file = new File([textBody], filename, { type: 'text/markdown' });
    await uploadFilesList([file]);
    setTextTitle('');
    setTextBody('');
    setTextModalOpen(false);
  };

  const handleSaveIndexedText = async () => {
    if (!selectedFileId) return;
    setSavingContent(true);
    try {
      const res = await api.updateKnowledgeFileContent(kb.id, selectedFileId, fileDraft);
      setFileContent(res.content);
      setFileDraft(res.content);
      setEditingIndexed(false);
      setFileMeta((prev) => (prev ? { ...prev, chunk_count: res.chunk_count, status: res.status } : prev));
      toast.success(isZh ? `已更新索引内容（${res.chunk_count} 分片）` : `Updated (${res.chunk_count} chunks)`);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Update failed');
    } finally {
      setSavingContent(false);
    }
  };

  const handleSaveSettings = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!editName.trim()) return;
    try {
      const nextMeta: Record<string, unknown> = { ...(kb.meta || {}) };
      if (editMaxFiles.trim()) nextMeta.max_file_count = parseInt(editMaxFiles, 10);
      else delete nextMeta.max_file_count;
      if (editMaxSizeMb.trim()) nextMeta.max_file_size = parseFloat(editMaxSizeMb);
      else delete nextMeta.max_file_size;

      await api.updateKnowledge(kb.id, {
        name: editName.trim(),
        description: editDesc.trim(),
        chunk_size: editChunkSize,
        chunk_overlap: editChunkOverlap,
        ...(kb.is_external
          ? {
              external_config: {
                ...(kb.external_config || {}),
                endpoint: editExternalUrl.trim(),
                api_key: editExternalKey.trim(),
              },
            }
          : {}),
        meta: nextMeta,
      });
      notifyUpdated(isZh, isZh ? '知识库设置已更新' : 'Knowledge settings updated');
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed');
    }
  };

  const handleExportZip = async () => {
    try {
      const token = localStorage.getItem('ibot_lite_token') || '';
      const resp = await fetch(`/api/v1/knowledge/${kb.id}/export`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) throw new Error('Export failed');
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${kb.name || 'knowledge'}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed');
    }
  };

  const handleDownloadCurrentFile = () => {
    if (!fileMeta) return;
    const blob = new Blob([fileContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileMeta.filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleRagSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ragQuery.trim()) return;
    setRagLoading(true);
    try {
      const res = await api.queryKnowledge(kb.id, ragQuery.trim(), 5);
      setRagHits(res.results || []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Query failed');
    } finally {
      setRagLoading(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void uploadFilesList(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void uploadFilesList(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            className="flex size-8 items-center justify-center rounded-full border border-black/[0.08] text-gray-600 transition hover:bg-gray-100 hover:text-gray-900"
          >
            <ArrowLeft className="size-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-[16px] font-semibold text-gray-900 dark:text-white">
                {kb.name}
              </h2>
              <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[10.5px] font-medium text-gray-600">
                {kb.is_external ? (isZh ? '已连接' : 'External') : kb.vector_db}
              </span>
              {!writeAccess && (
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] text-amber-700">
                  {isZh ? '只读' : 'Read-only'}
                </span>
              )}
            </div>
            {kb.description && (
              <p className="truncate text-xs text-gray-500">{kb.description}</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {writeAccess && canShare && (
            <AccessButton
              accessGrants={kb.access_grants || []}
              isZh={isZh}
              onClick={() => setAccessOpen(true)}
            />
          )}
          <button
            type="button"
            onClick={handleExportZip}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-black/[0.08] bg-white px-3 text-xs text-gray-600 hover:bg-gray-50 hover:text-gray-900"
          >
            <Download className="size-3.5" />
            <span>{isZh ? '导出 ZIP' : 'Export ZIP'}</span>
          </button>
          {writeAccess && (
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-black/[0.08] bg-white px-3 text-xs text-gray-600 hover:bg-gray-50 hover:text-gray-900"
            >
              <Settings className="size-3.5" />
              <span>{isZh ? '设置' : 'Settings'}</span>
            </button>
          )}
          {writeAccess && (
            <div ref={addMenuRef} className="relative">
              <button
                type="button"
                disabled={uploading}
                onClick={() => setAddMenuOpen((v) => !v)}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#0e385f] px-3.5 text-xs font-medium text-white hover:bg-[#0a2c4b] disabled:opacity-50"
              >
                {uploading ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
                <span>{isZh ? '添加内容' : 'Add Content'}</span>
                <ChevronDown className="size-3 opacity-80" />
              </button>
              {addMenuOpen && (
                <div className="absolute right-0 top-full z-40 mt-1.5 w-48 rounded-2xl border border-black/[0.08] bg-white p-1.5 shadow-[0_14px_36px_rgba(14,56,95,0.16)]">
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      setNewDirOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-gray-700 hover:bg-gray-100"
                  >
                    <FolderPlus className="size-3.5 text-gray-500" />
                    <span>{isZh ? '新建目录' : 'New directory'}</span>
                  </button>
                  <hr className="my-1 border-gray-100" />
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      fileInputRef.current?.click();
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-gray-700 hover:bg-gray-100"
                  >
                    <Upload className="size-3.5 text-gray-500" />
                    <span>{isZh ? '上传文件' : 'Upload files'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      folderInputRef.current?.click();
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-gray-700 hover:bg-gray-100"
                  >
                    <Folder className="size-3.5 text-gray-500" />
                    <span>{isZh ? '上传文件夹' : 'Upload folder'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      setWebpageOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-gray-700 hover:bg-gray-100"
                  >
                    <Globe className="size-3.5 text-gray-500" />
                    <span>{isZh ? '添加网页 URL' : 'Add webpage'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      setTextModalOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-gray-700 hover:bg-gray-100"
                  >
                    <FileText className="size-3.5 text-gray-500" />
                    <span>{isZh ? '添加文本内容' : 'Add text content'}</span>
                  </button>
                  <hr className="my-1 border-gray-100" />
                  <button
                    type="button"
                    onClick={() => {
                      setAddMenuOpen(false);
                      setResetConfirmOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-red-600 hover:bg-red-50"
                  >
                    <RotateCcw className="size-3.5" />
                    <span>{isZh ? '重置知识库' : 'Reset knowledge'}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Main Split Browser (Directory/Files Tree + FileViewer / Dropzone) */}
      <div className="grid min-h-[520px] flex-1 grid-cols-1 overflow-hidden rounded-2xl border border-black/[0.06] bg-white lg:grid-cols-[310px_minmax(0,1fr)] dark:border-white/[0.08] dark:bg-gray-900">
        {/* Left Sidebar Tree */}
        <div className="flex min-h-0 flex-col border-b border-black/[0.06] bg-gray-50/60 lg:border-b-0 lg:border-r dark:border-white/[0.07] dark:bg-gray-900/50">
          <div className="flex items-center gap-1.5 p-2.5">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-gray-400" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={isZh ? '搜索知识库文件...' : 'Search collection...'}
                className="h-8 w-full rounded-xl bg-white pl-8 pr-3 text-xs ring-1 ring-black/[0.06] outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => setSortBy((s) => (s === 'updated' ? 'name' : 'updated'))}
              title={isZh ? '切换排序' : 'Toggle sort'}
              className="h-8 shrink-0 rounded-xl bg-white px-2.5 text-[11px] text-gray-600 ring-1 ring-black/[0.06] hover:text-gray-900"
            >
              {sortBy === 'updated' ? (isZh ? '时间' : 'Time') : isZh ? '名称' : 'Name'}
            </button>
            {writeAccess && (
              <button
                type="button"
                onClick={() => setNewDirOpen(true)}
                title={isZh ? '新建目录' : 'New directory'}
                className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-white text-gray-600 ring-1 ring-black/[0.06] hover:text-gray-900"
              >
                <FolderPlus className="size-3.5" />
              </button>
            )}
          </div>

          {/* Breadcrumbs */}
          <div className="flex flex-wrap items-center gap-1 border-y border-black/[0.05] bg-white/60 px-3 py-1.5 text-[11px] text-gray-500">
            <button
              type="button"
              onClick={() => setCurrentDirId(null)}
              className={`hover:text-gray-900 ${currentDirId === null ? 'font-semibold text-gray-900' : ''}`}
            >
              {isZh ? '根目录' : 'Root'}
            </button>
            {breadcrumbs.map((b) => (
              <span key={b.id} className="inline-flex items-center gap-1">
                <ChevronRight className="size-3 text-gray-400" />
                <button
                  type="button"
                  onClick={() => setCurrentDirId(b.id)}
                  className={`max-w-[100px] truncate hover:text-gray-900 ${
                    currentDirId === b.id ? 'font-semibold text-gray-900' : ''
                  }`}
                >
                  {b.name}
                </button>
              </span>
            ))}
          </div>

          {/* Directory + File List */}
          <div className="min-h-0 flex-1 overflow-y-auto p-2 space-y-0.5">
            {visibleDirs.map((d) => (
              <div
                key={d.id}
                onClick={() => setCurrentDirId(d.id)}
                className="group flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs text-gray-700 transition hover:bg-white"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Folder className="size-4 shrink-0 text-[#0e385f]/70" />
                  <span className="truncate font-medium">{d.name}</span>
                </div>
                {writeAccess && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDeleteDirTarget({ id: d.id, name: d.name });
                    }}
                    className="rounded-md p-1 text-gray-400 opacity-0 hover:text-red-600 group-hover:opacity-100"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                )}
              </div>
            ))}

            {visibleFiles.map((f) => {
              const active = selectedFileId === f.file_id;
              return (
                <div
                  key={f.file_id}
                  onClick={() => setSelectedFileId(f.file_id)}
                  className={`group flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-xs transition ${
                    active
                      ? 'bg-[#0e385f]/[0.08] font-medium text-[#0e385f]'
                      : 'text-gray-700 hover:bg-white'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <FileText className="size-3.5 shrink-0 opacity-70" />
                    <div className="min-w-0">
                      <div className="truncate">{f.filename}</div>
                      <div className="text-[10.5px] text-gray-400">
                        {f.chunk_count} {isZh ? '分片' : 'chunks'} · {Math.max(1, Math.round(f.size_bytes / 1024))} KB
                      </div>
                    </div>
                  </div>
                  {writeAccess && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteFileTarget({ file_id: f.file_id, filename: f.filename });
                      }}
                      className="rounded-md p-1 text-gray-400 opacity-0 hover:text-red-600 group-hover:opacity-100"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  )}
                </div>
              );
            })}

            {visibleDirs.length === 0 && visibleFiles.length === 0 && (
              <div className="py-10 text-center text-xs text-gray-400">
                {isZh ? '当前目录为空' : 'This folder is empty'}
              </div>
            )}
          </div>
        </div>

        {/* Right FileViewer / Dropzone + RAG Test */}
        <div className="flex min-h-0 flex-col bg-white dark:bg-gray-900">
          {selectedFileId && fileMeta ? (
            <>
              <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-black/[0.06] px-4 text-xs">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-medium text-gray-900">{fileMeta.filename}</span>
                  <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] text-emerald-700">
                    {fileMeta.chunk_count} {isZh ? '分片' : 'chunks'}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <div className="flex items-center rounded-lg bg-gray-100 p-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setViewerMode('preview');
                        setEditingIndexed(false);
                      }}
                      className={`rounded-md px-2 py-0.5 text-[11px] ${
                        viewerMode === 'preview' ? 'bg-white font-medium text-gray-900 shadow-2xs' : 'text-gray-500'
                      }`}
                    >
                      {isZh ? '预览' : 'Preview'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewerMode('indexed')}
                      className={`rounded-md px-2 py-0.5 text-[11px] ${
                        viewerMode === 'indexed' ? 'bg-white font-medium text-gray-900 shadow-2xs' : 'text-gray-500'
                      }`}
                    >
                      {isZh ? '已索引文本' : 'Indexed Text'}
                    </button>
                  </div>

                  {viewerMode === 'indexed' && writeAccess && !editingIndexed && (
                    <button
                      type="button"
                      onClick={() => setEditingIndexed(true)}
                      className="inline-flex h-7 items-center gap-1 rounded-full border border-black/[0.08] px-2.5 text-[11px] text-gray-700 hover:bg-gray-50"
                    >
                      <Pencil className="size-3" />
                      <span>{isZh ? '编辑' : 'Edit'}</span>
                    </button>
                  )}

                  {editingIndexed && (
                    <button
                      type="button"
                      disabled={savingContent}
                      onClick={handleSaveIndexedText}
                      className="inline-flex h-7 items-center gap-1 rounded-full bg-[#0e385f] px-3 text-[11px] font-medium text-white hover:bg-[#0a2c4b] disabled:opacity-50"
                    >
                      <Save className="size-3" />
                      <span>{savingContent ? '...' : isZh ? '保存并重算索引' : 'Save & Re-index'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleDownloadCurrentFile}
                    title={isZh ? '下载文本' : 'Download'}
                    className="flex size-7 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-900"
                  >
                    <Download className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedFileId(null)}
                    className="rounded-lg px-2 py-1 text-[11px] text-gray-400 hover:bg-gray-100 hover:text-gray-800"
                  >
                    {isZh ? '关闭' : 'Close'}
                  </button>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-auto p-5">
                {fileLoading ? (
                  <div className="flex h-full items-center justify-center text-gray-400">
                    <Loader2 className="size-5 animate-spin" />
                  </div>
                ) : editingIndexed ? (
                  <textarea
                    value={fileDraft}
                    onChange={(e) => setFileDraft(e.target.value)}
                    className="h-full min-h-[380px] w-full resize-none rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] p-4 font-mono text-xs leading-relaxed text-gray-800 outline-none"
                  />
                ) : (
                  <pre className="whitespace-pre-wrap break-words font-sans text-[13px] leading-relaxed text-gray-800 dark:text-gray-200">
                    {fileContent || (isZh ? '（无提取文本）' : '(No extracted text)')}
                  </pre>
                )}
              </div>
            </>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col justify-between p-6">
              {writeAccess ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverDropzone(true);
                  }}
                  onDragLeave={() => setDragOverDropzone(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOverDropzone(false);
                    if (e.dataTransfer.files?.length) void uploadFilesList(e.dataTransfer.files);
                  }}
                  className="mx-auto flex w-full max-w-lg flex-col items-center justify-center py-6"
                >
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className={`flex w-full cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed px-8 py-10 text-center transition ${
                      dragOverDropzone
                        ? 'border-[#0e385f] bg-[#0e385f]/[0.05]'
                        : 'border-gray-300 bg-gray-50/50 hover:border-gray-400 hover:bg-gray-50'
                    }`}
                  >
                    <Upload className="size-6 text-gray-400" />
                    <div className="mt-3 text-sm font-medium text-gray-800">
                      {isZh ? '点击选择文件，或将文件拖放到此处' : 'Click to select files, or drop files here'}
                    </div>
                    <p className="mt-1 text-xs text-gray-400">
                      PDF, Word, Excel, PPT, Markdown, TXT, CSV
                    </p>
                  </button>

                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => folderInputRef.current?.click()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-gray-600 hover:bg-gray-100 hover:text-gray-900"
                    >
                      <Folder className="size-3.5 text-gray-400" />
                      <span>{isZh ? '上传文件夹' : 'Upload folder'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setWebpageOpen(true)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-gray-600 hover:bg-gray-100 hover:text-gray-900"
                    >
                      <Globe className="size-3.5 text-gray-400" />
                      <span>{isZh ? '添加网页' : 'Add webpage'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTextModalOpen(true)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-gray-600 hover:bg-gray-100 hover:text-gray-900"
                    >
                      <FileText className="size-3.5 text-gray-400" />
                      <span>{isZh ? '添加文本' : 'Add text'}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="py-12 text-center text-xs text-gray-400">
                  {isZh ? '点击左侧文档即可预览已索引内容' : 'Select a file on the left to preview'}
                </div>
              )}

              {/* RAG Retrieval Test Bar */}
              <div className="mt-4 rounded-2xl border border-black/[0.06] bg-gray-50/70 p-4">
                <form onSubmit={handleRagSearch} className="flex items-center gap-2">
                  <Search className="size-4 shrink-0 text-gray-400" />
                  <input
                    value={ragQuery}
                    onChange={(e) => setRagQuery(e.target.value)}
                    placeholder={isZh ? '输入测试问题验证向量 + BM25 混合召回...' : 'Test hybrid RAG retrieval...'}
                    className="h-8 flex-1 bg-transparent text-xs outline-none"
                  />
                  <PrimaryPillButton type="submit" disabled={ragLoading}>
                    {ragLoading ? '...' : isZh ? '召回测试' : 'Test Query'}
                  </PrimaryPillButton>
                </form>
                {ragHits.length > 0 && (
                  <div className="mt-3 max-h-44 space-y-2 overflow-y-auto">
                    {ragHits.map((h, i) => (
                      <div key={i} className="rounded-xl bg-white p-2.5 text-xs ring-1 ring-black/[0.05]">
                        <div className="flex items-center justify-between text-[11px] font-medium text-[#0e385f]">
                          <span>{h.filename}</span>
                          <span>score: {h.score.toFixed(3)}</span>
                        </div>
                        <p className="mt-1 line-clamp-3 text-gray-600">{h.content}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* New Directory Modal */}
      <Modal
        open={newDirOpen}
        onClose={() => setNewDirOpen(false)}
        title={isZh ? '新建目录' : 'New Directory'}
        size="sm"
      >
        <form onSubmit={handleCreateDir} className="space-y-4">
          <input
            required
            autoFocus
            value={newDirName}
            onChange={(e) => setNewDirName(e.target.value)}
            placeholder={isZh ? '输入目录名称' : 'Directory name'}
            className="h-9 w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
          />
          <div className="flex justify-end gap-2">
            <SecondaryPillButton type="button" onClick={() => setNewDirOpen(false)}>
              {isZh ? '取消' : 'Cancel'}
            </SecondaryPillButton>
            <PrimaryPillButton type="submit">{isZh ? '创建' : 'Create'}</PrimaryPillButton>
          </div>
        </form>
      </Modal>

      {/* Add Webpage Modal */}
      <Modal
        open={webpageOpen}
        onClose={() => setWebpageOpen(false)}
        title={isZh ? '添加网页到知识库' : 'Add Webpage'}
        size="sm"
      >
        <form onSubmit={handleIngestWebpage} className="space-y-4">
          <input
            required
            type="url"
            value={webpageUrl}
            onChange={(e) => setWebpageUrl(e.target.value)}
            placeholder="https://docs.example.com/guide"
            className="h-9 w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
          />
          <div className="flex justify-end gap-2">
            <SecondaryPillButton type="button" onClick={() => setWebpageOpen(false)}>
              {isZh ? '取消' : 'Cancel'}
            </SecondaryPillButton>
            <PrimaryPillButton type="submit" disabled={webpageLoading}>
              {webpageLoading ? (isZh ? '抓取中...' : 'Fetching...') : isZh ? '抓取并索引' : 'Fetch & Index'}
            </PrimaryPillButton>
          </div>
        </form>
      </Modal>

      {/* Add Text Modal */}
      <Modal
        open={textModalOpen}
        onClose={() => setTextModalOpen(false)}
        title={isZh ? '添加文本内容' : 'Add Text Content'}
        size="md"
      >
        <form onSubmit={handleAddText} className="space-y-3">
          <input
            required
            value={textTitle}
            onChange={(e) => setTextTitle(e.target.value)}
            placeholder={isZh ? '文档标题（如：采购制度.md）' : 'Document title'}
            className="h-9 w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
          />
          <textarea
            required
            rows={8}
            value={textBody}
            onChange={(e) => setTextBody(e.target.value)}
            placeholder={isZh ? '粘贴或输入文本内容...' : 'Paste text content...'}
            className="w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] p-3 text-xs outline-none"
          />
          <div className="flex justify-end gap-2">
            <SecondaryPillButton type="button" onClick={() => setTextModalOpen(false)}>
              {isZh ? '取消' : 'Cancel'}
            </SecondaryPillButton>
            <PrimaryPillButton type="submit">{isZh ? '保存并索引' : 'Save & Index'}</PrimaryPillButton>
          </div>
        </form>
      </Modal>

      {/* KB Settings Modal */}
      <Modal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        title={isZh ? '知识库设置' : 'Knowledge Settings'}
        size="md"
      >
        <form onSubmit={handleSaveSettings} className="space-y-3.5">
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-gray-700">{isZh ? '名称' : 'Name'}</span>
            <input
              required
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              onBlur={() => void handleSaveSettings()}
              className="h-9 w-full rounded-xl bg-black/[0.035] px-3 text-xs outline-none transition focus:bg-black/[0.055] dark:bg-white/[0.06]"
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-normal text-gray-500 dark:text-gray-400">{isZh ? '描述' : 'Description'}</span>
            <textarea
              rows={2}
              value={editDesc}
              onChange={(e) => setEditDesc(e.target.value)}
              onBlur={() => void handleSaveSettings()}
              className="w-full rounded-xl bg-black/[0.035] p-3 text-xs outline-none transition focus:bg-black/[0.055] dark:bg-white/[0.06]"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1 text-xs">
              <span className="text-gray-500">{isZh ? '分片大小 (Chunk Size)' : 'Chunk Size'}</span>
              <input
                type="number"
                value={editChunkSize}
                onChange={(e) => setEditChunkSize(Number(e.target.value))}
                onBlur={() => void handleSaveSettings()}
                className="h-9 w-full rounded-xl bg-black/[0.035] px-3 text-xs outline-none transition focus:bg-black/[0.055] dark:bg-white/[0.06]"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="text-gray-500">{isZh ? '重叠长度 (Overlap)' : 'Chunk Overlap'}</span>
              <input
                type="number"
                value={editChunkOverlap}
                onChange={(e) => setEditChunkOverlap(Number(e.target.value))}
                onBlur={() => void handleSaveSettings()}
                className="h-9 w-full rounded-xl bg-black/[0.035] px-3 text-xs outline-none transition focus:bg-black/[0.055] dark:bg-white/[0.06]"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="text-gray-500">{isZh ? '最大文件数 (留空不限)' : 'Max Files'}</span>
              <input
                type="number"
                value={editMaxFiles}
                onChange={(e) => setEditMaxFiles(e.target.value)}
                onBlur={() => void handleSaveSettings()}
                placeholder="Unlimited"
                className="h-9 w-full rounded-xl bg-black/[0.035] px-3 text-xs outline-none transition focus:bg-black/[0.055] dark:bg-white/[0.06]"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="text-gray-500">{isZh ? '单文件上限 MB (留空不限)' : 'Max File Size (MB)'}</span>
              <input
                type="number"
                value={editMaxSizeMb}
                onChange={(e) => setEditMaxSizeMb(e.target.value)}
                onBlur={() => void handleSaveSettings()}
                placeholder="Unlimited"
                className="h-9 w-full rounded-xl bg-black/[0.035] px-3 text-xs outline-none transition focus:bg-black/[0.055] dark:bg-white/[0.06]"
              />
            </label>
          </div>
          {kb.is_external && (
            <div className="space-y-2 rounded-xl bg-black/[0.03] p-3 dark:bg-white/[0.04]">
              <div className="text-xs font-normal text-gray-600 dark:text-gray-300">
                {isZh ? '外部知识源连接配置' : 'External Knowledge Endpoint'}
              </div>
              <input
                value={editExternalUrl}
                onChange={(e) => setEditExternalUrl(e.target.value)}
                onBlur={() => void handleSaveSettings()}
                placeholder="https://external-kb.company.com/api/query"
                className="h-8 w-full rounded-lg bg-white px-3 text-xs outline-none dark:bg-white/[0.06]"
              />
              <input
                type="password"
                value={editExternalKey}
                onChange={(e) => setEditExternalKey(e.target.value)}
                onBlur={() => void handleSaveSettings()}
                placeholder="API Key / Bearer Token"
                className="h-8 w-full rounded-lg bg-white px-3 text-xs outline-none dark:bg-white/[0.06]"
              />
            </div>
          )}
          <div className="flex items-center justify-between gap-2 pt-2">
            <span className="text-[11px] text-gray-400">
              {isZh ? '修改后失焦自动保存' : 'Changes auto-save on blur'}
            </span>
            <PrimaryPillButton
              type="button"
              onClick={async () => {
                await handleSaveSettings();
                setSettingsOpen(false);
              }}
            >
              {isZh ? '完成' : 'Done'}
            </PrimaryPillButton>
          </div>
        </form>
      </Modal>

      <AccessControlModal
        open={accessOpen}
        onClose={() => setAccessOpen(false)}
        title={`${isZh ? '知识库权限' : 'Knowledge Access'} · ${kb.name}`}
        accessGrants={kb.access_grants || []}
        onChange={async (next: AccessGrant[]) => {
          try {
            await api.updateKnowledgeAccess(kb.id, next);
            notifyUpdated(isZh, isZh ? '知识库权限已更新' : 'Knowledge permissions updated');
            await onRefresh();
            setAccessOpen(false);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Failed');
          }
        }}
        share={canShare}
        sharePublic={canSharePublic}
        isZh={isZh}
      />

      <ConfirmDialog
        open={resetConfirmOpen}
        title={isZh ? '重置知识库？' : 'Reset Knowledge Base?'}
        message={
          isZh
            ? '此操作将清空该知识库中的所有目录、文件和向量索引，且不可撤销。'
            : 'This will remove all directories, files, and vector embeddings from this knowledge base.'
        }
        confirmLabel={isZh ? '确认重置' : 'Reset'}
        isZh={isZh}
        onConfirm={async () => {
          try {
            await api.resetKnowledge(kb.id);
            setSelectedFileId(null);
            setCurrentDirId(null);
            toast.success(isZh ? '知识库已重置' : 'Knowledge base reset');
            await onRefresh();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Reset failed');
          } finally {
            setResetConfirmOpen(false);
          }
        }}
        onCancel={() => setResetConfirmOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(deleteFileTarget)}
        title={isZh ? '删除文档？' : 'Delete File?'}
        message={
          isZh
            ? `确定从知识库中移除“${deleteFileTarget?.filename || ''}”及其向量分片？`
            : `Remove "${deleteFileTarget?.filename || ''}" and its embeddings?`
        }
        confirmLabel={isZh ? '确认删除' : 'Delete'}
        isZh={isZh}
        onConfirm={async () => {
          if (!deleteFileTarget) return;
          try {
            await api.removeFileFromKnowledge(kb.id, deleteFileTarget.file_id);
            if (selectedFileId === deleteFileTarget.file_id) setSelectedFileId(null);
            toast.success(isZh ? '已删除文档' : 'File removed');
            await onRefresh();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Delete failed');
          } finally {
            setDeleteFileTarget(null);
          }
        }}
        onCancel={() => setDeleteFileTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(deleteDirTarget)}
        title={isZh ? '删除目录？' : 'Delete Directory?'}
        message={
          isZh
            ? `确定删除目录“${deleteDirTarget?.name || ''}”？其中的文件将退回根目录。`
            : `Delete directory "${deleteDirTarget?.name || ''}"?`
        }
        confirmLabel={isZh ? '确认删除' : 'Delete'}
        isZh={isZh}
        onConfirm={async () => {
          if (!deleteDirTarget) return;
          try {
            await api.deleteKnowledgeDir(kb.id, deleteDirTarget.id);
            if (currentDirId === deleteDirTarget.id) setCurrentDirId(null);
            toast.success(isZh ? '目录已删除' : 'Directory deleted');
            await onRefresh();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Delete failed');
          } finally {
            setDeleteDirTarget(null);
          }
        }}
        onCancel={() => setDeleteDirTarget(null)}
      />
    </div>
  );
}
