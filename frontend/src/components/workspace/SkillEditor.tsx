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
import { LanguageModeSelect } from './LanguageModeSelect';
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

const DEFAULT_SKILL_TEMPLATE = `---
name: my-skill
description: Step-by-step instructions for completing a repeatable enterprise task.
---

# Instructions

1. Clarify user requirements and input files.
2. Follow company formatting and compliance guidelines.
3. Output a concise, structured deliverable.
`;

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
  const [command, setCommand] = useState(initialSkill?.command || '');
  const [cmdTouched, setCmdTouched] = useState(isEdit);
  const [description, setDescription] = useState(initialSkill?.description || '');
  const [content, setContent] = useState(initialSkill?.content || DEFAULT_SKILL_TEMPLATE);
  const [attachments, setAttachments] = useState<SkillAttachment[]>(
    () => (initialSkill?.attachments || []).map((a) => ({ ...a }))
  );
  const [i18nMap, setI18nMap] = useState<Record<string, Record<string, string>>>(
    ((initMeta.i18n as Record<string, Record<string, string>>) || {})
  );
  const [editingLocale, setEditingLocale] = useState('');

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
    () => JSON.stringify({ name, command, description, content, attachments, i18nMap }),
    [name, command, description, content, attachments, i18nMap]
  );
  useEffect(() => {
    if (!initialFingerprint.current) initialFingerprint.current = currentFingerprint;
  }, [currentFingerprint]);
  const isDirty = Boolean(initialFingerprint.current && initialFingerprint.current !== currentFingerprint);

  const requestClose = () => {
    if (isDirty && !readOnly) setDiscardOpen(true);
    else onCancel();
  };

  const handleNameChange = (val: string) => {
    setName(val);
    if (!cmdTouched) {
      setCommand(
        val
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
          .replace(/^-+|-+$/g, '')
      );
    }
  };

  const getLocalized = (field: 'name' | 'description') => {
    if (!editingLocale) return field === 'name' ? name : description;
    return i18nMap[editingLocale]?.[field] || '';
  };

  const setLocalized = (field: 'name' | 'description', val: string) => {
    if (!editingLocale) {
      if (field === 'name') handleNameChange(val);
      else setDescription(val);
      return;
    }
    setI18nMap((prev) => {
      const next = { ...prev, [editingLocale]: { ...(prev[editingLocale] || {}), [field]: val } };
      if (!val.trim()) {
        delete next[editingLocale][field];
        if (Object.keys(next[editingLocale]).length === 0) delete next[editingLocale];
      }
      return next;
    });
  };

  const activeContent =
    activePath === 'SKILL.md'
      ? content
      : attachments.find((a) => a.path === activePath)?.content || '';

  const setActiveContent = (val: string) => {
    if (activePath === 'SKILL.md') {
      setContent(val);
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
    for (const f of Array.from(files)) {
      const text = await f.text();
      const relPath = f.name;
      if (relPath.toUpperCase() === 'SKILL.MD') {
        setContent(text);
        continue;
      }
      if (!attachments.some((a) => a.path === relPath)) {
        added.push({ path: relPath, content: text, size: text.length });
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
      setEditingLocale('');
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
        meta: { ...initMeta, i18n: i18nMap },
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
          {!readOnly && (
            <LanguageModeSelect
              value={editingLocale}
              onChange={setEditingLocale}
              translatedLocales={Object.keys(i18nMap)}
              isZh={isZh}
            />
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
            required={!editingLocale}
            disabled={readOnly}
            value={getLocalized('name')}
            onChange={(e) => setLocalized('name', e.target.value)}
            placeholder={
              editingLocale
                ? `${name || (isZh ? '技能名称' : 'Skill Name')} (${editingLocale})`
                : isZh
                  ? '技能名称'
                  : 'Skill Name'
            }
            className="min-w-0 flex-1 bg-transparent text-lg font-semibold text-gray-900 outline-none placeholder:font-normal placeholder:text-gray-300 dark:text-white"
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
          value={getLocalized('description')}
          onChange={(e) => setLocalized('description', e.target.value)}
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
              <div className="mb-1.5 rounded-xl border border-[#0e385f]/30 bg-white p-2 space-y-1.5">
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

          {previewMode ? (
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
            className="h-8 max-w-sm flex-1 rounded-full border border-black/[0.08] bg-gray-50/70 px-3.5 text-xs outline-none focus:border-[#0e385f]"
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
