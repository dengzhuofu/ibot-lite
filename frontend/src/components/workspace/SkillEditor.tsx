import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  Download,
  Eye,
  FilePlus,
  FileText,
  GitCompare,
  Pencil,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  api,
  type AccessGrant,
  type ResourceVersionItem,
  type SkillAttachment,
  type SkillItem,
} from '@/api/client';
import { PrimaryPillButton, SecondaryPillButton } from '@/components/ui/SettingPrimitives';
import { AccessButton, AccessControlModal } from './AccessControlModal';
import { ConfirmDialog } from './ConfirmDialog';
import { DiffViewerModal, VersionHistoryBar } from './VersionHistoryBar';

interface SkillEditorProps {
  initialSkill?: SkillItem | null;
  canShare?: boolean;
  canSharePublic?: boolean;
  isZh: boolean;
  onCancel: () => void;
  onSubmit: (payload: {
    name: string;
    command: string;
    description: string;
    content: string;
    attachments: SkillAttachment[];
    meta: Record<string, unknown>;
    access_grants: AccessGrant[];
    commit_message?: string;
  }) => Promise<void>;
  onPromoted?: (skill: SkillItem) => void;
}

const DEFAULT_SKILL_NAME = 'my-skill';
const DEFAULT_SKILL_DESC =
  'Step-by-step instructions for completing a repeatable enterprise task.';

const DEFAULT_SKILL_TEMPLATE = `---
name: ${DEFAULT_SKILL_NAME}
description: ${DEFAULT_SKILL_DESC}
---

# Instructions

1. Clarify user requirements and input files.
2. Follow company formatting and compliance guidelines.
3. Output a concise, structured deliverable.
`;

function slugifyCommand(val: string): string {
  return val
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function parseSkillFrontmatter(md: string): { name?: string; description?: string } {
  const match = (md || '').match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/);
  if (!match) return {};
  const lines = match[1].split(/\r?\n/);
  const fields: Record<string, string> = {};
  let currentKey: string | null = null;
  let blockLines: string[] = [];

  const flushBlock = () => {
    if (currentKey && blockLines.length > 0) {
      fields[currentKey] = blockLines.join(' ').replace(/\s+/g, ' ').trim();
    }
    currentKey = null;
    blockLines = [];
  };

  for (const line of lines) {
    if (currentKey && (/^\s+/.test(line) || line.trim() === '')) {
      if (line.trim()) blockLines.push(line.trim());
      continue;
    }
    flushBlock();
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].toLowerCase();
    const rawVal = kv[2].trim();
    if (rawVal === '|' || rawVal === '>' || rawVal === '|-' || rawVal === '>-' || rawVal === '') {
      currentKey = key;
      blockLines = [];
    } else {
      fields[key] = rawVal.replace(/^["']|["']$/g, '').trim();
    }
  }
  flushBlock();

  return {
    name: fields.name || undefined,
    description: fields.description || undefined,
  };
}

export function SkillEditor({
  initialSkill,
  canShare = true,
  canSharePublic = true,
  isZh,
  onCancel,
  onSubmit,
  onPromoted,
}: SkillEditorProps) {
  const isEdit = Boolean(initialSkill);
  const readOnly = Boolean(initialSkill && initialSkill.write_access === false);
  const initMeta = (initialSkill?.meta || {}) as Record<string, unknown>;

  const [name, setName] = useState(initialSkill?.name || '');
  const [nameTouched, setNameTouched] = useState(isEdit);
  const [command, setCommand] = useState(initialSkill?.command || '');
  const [cmdTouched, setCmdTouched] = useState(isEdit);
  const [description, setDescription] = useState(initialSkill?.description || '');
  const [descTouched, setDescTouched] = useState(isEdit);
  const [content, setContent] = useState(initialSkill?.content || DEFAULT_SKILL_TEMPLATE);
  const [attachments, setAttachments] = useState<SkillAttachment[]>(
    () => (initialSkill?.attachments || []).map((a) => ({ ...a }))
  );

  const [activePath, setActivePath] = useState<string>('SKILL.md');
  const [creatingFile, setCreatingFile] = useState(false);
  const [newFilePath, setNewFilePath] = useState('');
  const [previewMode, setPreviewMode] = useState(false);

  const [accessGrants, setAccessGrants] = useState<AccessGrant[]>(
    initialSkill?.access_grants || []
  );
  const [accessModalOpen, setAccessModalOpen] = useState(false);
  const [commitMessage, setCommitMessage] = useState('');
  const [saving, setSaving] = useState(false);

  // Versions & Diff
  const [versions, setVersions] = useState<ResourceVersionItem[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [diffOpen, setDiffOpen] = useState(false);
  const [diffBefore, setDiffBefore] = useState('');
  const [diffBeforeLabel, setDiffBeforeLabel] = useState('');
  const [discardOpen, setDiscardOpen] = useState(false);

  const fileUploadRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isEdit || !initialSkill?.id) return;
    setVersionsLoading(true);
    api
      .listSkillVersions(initialSkill.id)
      .then((res) => setVersions(res || []))
      .catch(() => setVersions([]))
      .finally(() => setVersionsLoading(false));
  }, [isEdit, initialSkill?.id]);

  const initialFingerprint = useRef('');
  const currentFingerprint = useMemo(
    () => JSON.stringify({ name, command, description, content, attachments }),
    [name, command, description, content, attachments]
  );
  useEffect(() => {
    if (!initialFingerprint.current) initialFingerprint.current = currentFingerprint;
  }, [currentFingerprint]);
  const isDirty = Boolean(initialFingerprint.current && initialFingerprint.current !== currentFingerprint);

  const requestClose = () => {
    if (isDirty && !readOnly) setDiscardOpen(true);
    else onCancel();
  };

  const syncFromSkillMarkdown = (md: string) => {
    const fm = parseSkillFrontmatter(md);
    if (
      fm.name &&
      fm.name !== DEFAULT_SKILL_NAME &&
      (!nameTouched || !name.trim())
    ) {
      setName(fm.name);
      if (!isEdit && !cmdTouched) {
        setCommand(slugifyCommand(fm.name));
      }
    }
    if (
      fm.description &&
      fm.description !== DEFAULT_SKILL_DESC &&
      (!descTouched || !description.trim())
    ) {
      setDescription(fm.description);
    }
  };

  const handleNameChange = (val: string) => {
    setNameTouched(Boolean(val.trim()));
    setName(val);
    if (!cmdTouched) {
      setCommand(slugifyCommand(val));
    }
  };

  const activeAttachment =
    activePath === 'SKILL.md' ? null : attachments.find((a) => a.path === activePath) || null;
  const activeIsBinary = activeAttachment?.encoding === 'base64';
  const activeContent =
    activePath === 'SKILL.md' ? content : activeAttachment?.content || '';

  const setActiveContent = (val: string) => {
    if (activePath === 'SKILL.md') {
      setContent(val);
      syncFromSkillMarkdown(val);
    } else {
      setAttachments((prev) =>
        prev.map((a) =>
          a.path === activePath ? { ...a, content: val, size: new Blob([val]).size } : a
        )
      );
    }
  };

  const handleAddFile = () => {
    const clean = newFilePath.trim().replace(/^\/+/, '');
    if (!clean || clean === 'SKILL.md' || clean.includes('..')) {
      toast.error(isZh ? '请输入有效的文件路径（如 references/guide.md）' : 'Invalid file path');
      return;
    }
    if (attachments.some((a) => a.path === clean)) {
      toast.error(isZh ? '该文件路径已存在' : 'File path already exists');
      return;
    }
    setAttachments((prev) => [...prev, { path: clean, content: '', size: 0 }]);
    setActivePath(clean);
    setNewFilePath('');
    setCreatingFile(false);
    setPreviewMode(false);
  };

  const handleUploadAttachments = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const added: SkillAttachment[] = [];
    const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
    for (const f of Array.from(files)) {
      const buf = await f.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const relPath = f.name;
      let isBinary = bytes.includes(0);
      let decodedText = '';
      if (!isBinary) {
        try {
          decodedText = utf8Decoder.decode(bytes);
        } catch {
          isBinary = true;
        }
      }
      if (relPath.toUpperCase() === 'SKILL.MD' && !isBinary) {
        setContent(decodedText);
        syncFromSkillMarkdown(decodedText);
        continue;
      }
      if (!attachments.some((a) => a.path === relPath)) {
        if (isBinary) {
          let binStr = '';
          const chunk = 0x8000;
          for (let i = 0; i < bytes.length; i += chunk) {
            binStr += String.fromCharCode(...bytes.subarray(i, i + chunk));
          }
          added.push({
            path: relPath,
            content: btoa(binStr),
            encoding: 'base64',
            size: bytes.length,
          });
        } else {
          added.push({ path: relPath, content: decodedText, size: bytes.length });
        }
      }
    }
    if (added.length > 0) {
      setAttachments((prev) => [...prev, ...added]);
      setActivePath(added[0].path);
      toast.success(isZh ? `已添加 ${added.length} 个附件文件` : `Added ${added.length} file(s)`);
    }
  };

  const handleExport = async (format: 'skill' | 'zip' | 'json') => {
    if (!initialSkill?.id) return;
    try {
      const token = localStorage.getItem('ibot_lite_token') || '';
      const resp = await fetch(
        `/api/v1/extensions/skills/${initialSkill.id}/export?format=${format}`,
        { headers: token ? { Authorization: `Bearer ${token}` } : {} }
      );
      if (!resp.ok) throw new Error('Export failed');
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${initialSkill.command || initialSkill.name}.${format}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    const finalName = name.trim();
    const finalCmd = (command.trim() || finalName.toLowerCase().replace(/\s+/g, '-')).replace(
      /^\/+/,
      ''
    );
    if (!finalName || !finalCmd) {
      toast.error(isZh ? '请填写技能名称与 ID' : 'Skill name and ID are required');
      return;
    }
    setSaving(true);
    try {
      await onSubmit({
        name: finalName,
        command: finalCmd,
        description,
        content,
        attachments,
        meta: initMeta,
        access_grants: accessGrants,
        commit_message: commitMessage.trim() || undefined,
      });
      initialFingerprint.current = currentFingerprint;
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex h-full min-h-0 flex-col bg-white dark:bg-gray-900">
      <input
        ref={fileUploadRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleUploadAttachments(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] px-4 py-2.5 dark:border-white/[0.07]">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={requestClose}
            className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs text-gray-500 transition hover:bg-gray-100 hover:text-gray-900"
          >
            <ChevronLeft className="size-3.5" />
            <span>{isZh ? '返回' : 'Back'}</span>
          </button>

          {isEdit && (
            <VersionHistoryBar
              versions={versions}
              loading={versionsLoading}
              isZh={isZh}
              canPromote={!readOnly}
              onCompareVersion={(v) => {
                setDiffBefore(String(v.snapshot?.content || ''));
                setDiffBeforeLabel(`v${v.version_num} · SKILL.md`);
                setDiffOpen(true);
              }}
              onPromoteVersion={async (v) => {
                if (!initialSkill?.id) return;
                try {
                  const restored = await api.promoteSkillVersion(initialSkill.id, v.id);
                  setName(restored.name);
                  setDescription(restored.description || '');
                  setContent(restored.content || '');
                  setAttachments(restored.attachments || []);
                  toast.success(isZh ? `已恢复 v${v.version_num}` : `Promoted v${v.version_num}`);
                  setVersions(await api.listSkillVersions(initialSkill.id));
                  onPromoted?.(restored);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : 'Promote failed');
                }
              }}
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {isEdit && (
            <div className="flex items-center gap-1">
              {(['skill', 'zip', 'json'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => void handleExport(fmt)}
                  className="inline-flex h-7 items-center gap-1 rounded-full border border-black/[0.08] px-2.5 text-[11px] text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                >
                  <Download className="size-3" />
                  <span>.{fmt}</span>
                </button>
              ))}
            </div>
          )}
          {!readOnly && canShare && (
            <AccessButton
              accessGrants={accessGrants}
              isZh={isZh}
              onClick={() => setAccessModalOpen(true)}
            />
          )}
        </div>
      </div>

      {/* Name + ID + Description */}
      <div className="shrink-0 space-y-1 border-b border-black/[0.05] px-5 py-3 dark:border-white/[0.06]">
        <div className="flex items-center justify-between gap-4">
          <input
            required
            disabled={readOnly}
            value={name}
            onChange={(e) => handleNameChange(e.target.value)}
            placeholder={isZh ? '技能名称' : 'Skill Name'}
            className="min-w-0 flex-1 bg-transparent text-lg font-normal text-gray-900 outline-none placeholder:text-gray-300 dark:text-white"
          />
          <input
            required
            disabled={isEdit || readOnly}
            value={command}
            onChange={(e) => {
              setCmdTouched(true);
              setCommand(e.target.value);
            }}
            placeholder={isZh ? '技能 ID' : 'Skill ID'}
            className="w-44 bg-transparent text-right font-mono text-xs text-gray-400 outline-none disabled:opacity-60"
          />
        </div>
        <input
          disabled={readOnly}
          value={description}
          onChange={(e) => {
            setDescTouched(Boolean(e.target.value.trim()));
            setDescription(e.target.value);
          }}
          placeholder={isZh ? '技能描述（何时以及如何触发该技能）' : 'Skill description'}
          className="w-full bg-transparent text-xs text-gray-500 outline-none placeholder:text-gray-300"
        />
      </div>

      {/* Split Workspace: Multi-file Tree + Editor / Markdown Preview */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* File Tree */}
        <div className="flex w-60 shrink-0 flex-col border-r border-black/[0.06] bg-gray-50/60 dark:border-white/[0.07] dark:bg-gray-900/50">
          <div className="flex items-center justify-between border-b border-black/[0.05] px-3 py-2 text-[11.5px] font-medium text-gray-500">
            <span>
              {isZh ? `文件 (${1 + attachments.length})` : `Files (${1 + attachments.length})`}
            </span>
            {!readOnly && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setCreatingFile(true)}
                  title={isZh ? '新建文件' : 'New file'}
                  className="flex size-6 items-center justify-center rounded-md text-gray-500 hover:bg-black/[0.06] hover:text-gray-900"
                >
                  <FilePlus className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => fileUploadRef.current?.click()}
                  title={isZh ? '上传附件文件' : 'Upload files'}
                  className="flex size-6 items-center justify-center rounded-md text-gray-500 hover:bg-black/[0.06] hover:text-gray-900"
                >
                  <Upload className="size-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {creatingFile && (
              <div className="mb-1.5 space-y-1.5 rounded-xl bg-black/[0.03] p-2 dark:bg-white/[0.04]">
                <input
                  autoFocus
                  value={newFilePath}
                  onChange={(e) => setNewFilePath(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddFile();
                    } else if (e.key === 'Escape') {
                      setCreatingFile(false);
                    }
                  }}
                  placeholder="references/guide.md"
                  className="h-7 w-full rounded-lg bg-gray-50 px-2 font-mono text-[11px] outline-none"
                />
                <div className="flex justify-end gap-1">
                  <button
                    type="button"
                    onClick={() => setCreatingFile(false)}
                    className="rounded-md px-2 py-0.5 text-[11px] text-gray-500 hover:bg-gray-100"
                  >
                    {isZh ? '取消' : 'Cancel'}
                  </button>
                  <button
                    type="button"
                    onClick={handleAddFile}
                    className="rounded-md bg-[#0e385f] px-2 py-0.5 text-[11px] text-white"
                  >
                    {isZh ? '确定' : 'Add'}
                  </button>
                </div>
              </div>
            )}

            {/* SKILL.md */}
            <button
              type="button"
              onClick={() => setActivePath('SKILL.md')}
              className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                activePath === 'SKILL.md'
                  ? 'bg-[#0e385f]/[0.09] font-medium text-[#0e385f]'
                  : 'text-gray-700 hover:bg-white'
              }`}
            >
              <FileText className="size-3.5 shrink-0" />
              <span className="truncate">SKILL.md</span>
            </button>

            {/* Attachment files */}
            {attachments.map((att) => (
              <div
                key={att.path}
                onClick={() => setActivePath(att.path)}
                className={`group flex cursor-pointer items-center justify-between gap-1.5 rounded-xl px-2.5 py-2 text-xs transition ${
                  activePath === att.path
                    ? 'bg-[#0e385f]/[0.09] font-medium text-[#0e385f]'
                    : 'text-gray-700 hover:bg-white'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <FileText className="size-3.5 shrink-0 opacity-65" />
                  <span className="truncate font-mono text-[11.5px]">{att.path}</span>
                </div>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setAttachments((prev) => prev.filter((x) => x.path !== att.path));
                      if (activePath === att.path) setActivePath('SKILL.md');
                    }}
                    className="rounded p-0.5 text-gray-400 opacity-0 hover:text-red-600 group-hover:opacity-100"
                  >
                    <Trash2 className="size-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Code / Markdown Editor */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-10 shrink-0 items-center justify-between border-b border-black/[0.05] px-4 text-xs">
            <span className="font-mono text-gray-600">{activePath}</span>
            <div className="flex items-center gap-1.5">
              {!readOnly && activePath === 'SKILL.md' && (
                <button
                  type="button"
                  onClick={() => {
                    setDiffBefore(initialSkill?.content || '');
                    setDiffBeforeLabel(isZh ? '已保存 SKILL.md' : 'Saved SKILL.md');
                    setDiffOpen(true);
                  }}
                  className="inline-flex h-6 items-center gap-1 rounded-full bg-black/[0.04] px-2.5 text-[11px] text-gray-600 hover:bg-black/[0.08] hover:text-gray-900"
                >
                  <GitCompare className="size-3" />
                  <span>{isZh ? '对比修订' : 'Compare'}</span>
                </button>
              )}
              {activePath.toLowerCase().endsWith('.md') && (
                <button
                  type="button"
                  onClick={() => setPreviewMode((v) => !v)}
                  className={`inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[11px] transition ${
                    previewMode
                      ? 'bg-[#0e385f] text-white'
                      : 'bg-black/[0.04] text-gray-600 hover:bg-black/[0.08]'
                  }`}
                >
                  {previewMode ? <Pencil className="size-3" /> : <Eye className="size-3" />}
                  <span>{previewMode ? (isZh ? '编辑' : 'Edit') : isZh ? '预览' : 'Preview'}</span>
                </button>
              )}
            </div>
          </div>

          {activeIsBinary ? (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-gray-500">
              <FileText className="size-8 text-gray-300" />
              <div className="font-mono text-gray-700 dark:text-gray-300">{activePath}</div>
              <div>
                {isZh
                  ? `二进制附件（${((activeAttachment?.size || 0) / 1024).toFixed(1)} KB），导出技能包时将无损保留。`
                  : `Binary attachment (${((activeAttachment?.size || 0) / 1024).toFixed(1)} KB), preserved losslessly on export.`}
              </div>
            </div>
          ) : previewMode ? (
            <div className="min-h-0 flex-1 overflow-auto p-6">
              <pre className="whitespace-pre-wrap break-words font-sans text-[13px] leading-relaxed text-gray-800 dark:text-gray-200">
                {activeContent}
              </pre>
            </div>
          ) : (
            <textarea
              disabled={readOnly}
              value={activeContent}
              onChange={(e) => setActiveContent(e.target.value)}
              spellCheck={false}
              className="min-h-0 flex-1 resize-none bg-transparent p-5 font-mono text-[13px] leading-relaxed text-gray-800 outline-none dark:text-gray-100"
            />
          )}
        </div>
      </div>

      {/* Footer */}
      {!readOnly && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-black/[0.06] px-5 py-3 dark:border-white/[0.07]">
          <input
            value={commitMessage}
            onChange={(e) => setCommitMessage(e.target.value)}
            placeholder={isZh ? '可选：填写本次修订说明（保存到版本历史）' : 'Optional commit message...'}
            className="h-8 max-w-sm flex-1 rounded-full bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3.5 text-xs outline-none"
          />
          <div className="flex items-center gap-2">
            <SecondaryPillButton type="button" onClick={requestClose}>
              {isZh ? '取消' : 'Cancel'}
            </SecondaryPillButton>
            <PrimaryPillButton type="submit" disabled={saving}>
              {saving ? (isZh ? '保存中...' : 'Saving...') : isZh ? '保存' : 'Save'}
            </PrimaryPillButton>
          </div>
        </div>
      )}

      <AccessControlModal
        open={accessModalOpen}
        onClose={() => setAccessModalOpen(false)}
        title={isZh ? '技能访问权限' : 'Skill Access Control'}
        accessGrants={accessGrants}
        onChange={setAccessGrants}
        share={canShare}
        sharePublic={canSharePublic}
        isZh={isZh}
      />

      <DiffViewerModal
        open={diffOpen}
        title={`${activePath} · ${isZh ? '对比修订' : 'Compare Revision'}`}
        beforeLabel={diffBeforeLabel}
        afterLabel={isZh ? '当前编辑内容' : 'Current Draft'}
        beforeContent={diffBefore}
        afterContent={activeContent}
        allowEditDraft={!readOnly}
        isZh={isZh}
        onApply={(next) => setActiveContent(next)}
        onClose={() => setDiffOpen(false)}
      />

      <ConfirmDialog
        open={discardOpen}
        title={isZh ? '放弃未保存的技能修改？' : 'Discard unsaved skill changes?'}
        message={isZh ? '当前改动尚未保存，离开后将丢失。' : 'Your unsaved changes will be lost.'}
        confirmLabel={isZh ? '放弃' : 'Discard'}
        isZh={isZh}
        onConfirm={() => {
          setDiscardOpen(false);
          onCancel();
        }}
        onCancel={() => setDiscardOpen(false)}
      />
    </form>
  );
}
