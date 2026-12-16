import { useEffect, useState } from 'react';
import { GitCompare, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  api,
  type AccessGrant,
  type PromptItem,
  type ResourceVersionItem,
} from '@/api/client';
import { PillSwitch } from '@/components/ui/SettingPrimitives';
import { PrimaryPillButton, SecondaryPillButton } from '@/components/ui/SettingPrimitives';
import { AccessButton, AccessControlModal } from './AccessControlModal';
import { ConfirmDialog } from './ConfirmDialog';
import { DiffViewerModal, VersionHistoryBar } from './VersionHistoryBar';

interface PromptEditorModalProps {
  open: boolean;
  initialPrompt?: PromptItem | null;
  canShare: boolean;
  canSharePublic: boolean;
  isZh: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function PromptEditorModal({
  open,
  initialPrompt,
  canShare,
  canSharePublic,
  isZh,
  onClose,
  onSaved,
}: PromptEditorModalProps) {
  const isEdit = Boolean(initialPrompt);
  const readOnly = Boolean(initialPrompt && initialPrompt.write_access === false);

  const [title, setTitle] = useState('');
  const [command, setCommand] = useState('');
  const [content, setContent] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [accessGrants, setAccessGrants] = useState<AccessGrant[]>([]);
  const [commitMessage, setCommitMessage] = useState('');
  const [saving, setSaving] = useState(false);

  const [accessOpen, setAccessOpen] = useState(false);
  const [versions, setVersions] = useState<ResourceVersionItem[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [diffOpen, setDiffOpen] = useState(false);
  const [diffBefore, setDiffBefore] = useState('');
  const [diffBeforeLabel, setDiffBeforeLabel] = useState('');
  const [discardOpen, setDiscardOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle(initialPrompt?.title || '');
    setCommand(initialPrompt?.command || '');
    setContent(initialPrompt?.content || '');
    setTags(initialPrompt?.tags || []);
    setTagInput('');
    setIsActive(initialPrompt?.is_active ?? true);
    setAccessGrants(initialPrompt?.access_grants || []);
    setCommitMessage('');
    if (initialPrompt?.id) {
      setVersionsLoading(true);
      api
        .listPromptVersions(initialPrompt.id)
        .then((res) => setVersions(res || []))
        .catch(() => setVersions([]))
        .finally(() => setVersionsLoading(false));
    } else {
      setVersions([]);
    }
  }, [open, initialPrompt]);

  if (!open) return null;

  const isDirty =
    title !== (initialPrompt?.title || '') ||
    command !== (initialPrompt?.command || '') ||
    content !== (initialPrompt?.content || '') ||
    JSON.stringify(tags) !== JSON.stringify(initialPrompt?.tags || []);

  const requestClose = () => {
    if (isDirty && !readOnly) setDiscardOpen(true);
    else onClose();
  };

  const addTag = () => {
    const t = tagInput.trim();
    if (t && !tags.includes(t)) setTags((prev) => [...prev, t]);
    setTagInput('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    if (!title.trim() || !command.trim() || !content.trim()) {
      toast.error(isZh ? '请完整填写标题、命令与提示词内容' : 'Title, command, and content are required');
      return;
    }
    setSaving(true);
    try {
      if (isEdit && initialPrompt) {
        await api.updatePrompt(initialPrompt.id, {
          title: title.trim(),
          command: command.trim().replace(/^\/+/, ''),
          content,
          tags,
          is_active: isActive,
          commit_message: commitMessage.trim() || undefined,
        });
        toast.success(isZh ? '提示词已更新' : 'Prompt updated');
      } else {
        await api.createPrompt({
          title: title.trim(),
          command: command.trim().replace(/^\/+/, ''),
          content,
          tags,
          is_active: isActive,
          access_grants: accessGrants,
          commit_message: commitMessage.trim() || undefined,
        });
        toast.success(isZh ? '提示词创建成功' : 'Prompt created');
      }
      await onSaved();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      onClick={requestClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-[640px] flex-col overflow-hidden rounded-[22px] bg-white shadow-[0_24px_64px_-12px_rgba(0,0,0,0.22)] ring-1 ring-black/[0.06] dark:bg-[#1c1c1f] dark:ring-white/[0.08]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 px-6 pt-4 pb-2">
          <div className="flex items-center gap-2.5">
            <h3 className="text-[16px] font-normal tracking-tight text-gray-900 dark:text-white">
              {isEdit ? (isZh ? '编辑提示词' : 'Edit Prompt') : isZh ? '创建提示词' : 'New Prompt'}
            </h3>
            {isEdit && (
              <VersionHistoryBar
                versions={versions}
                loading={versionsLoading}
                isZh={isZh}
                canPromote={!readOnly}
                onCompareVersion={(v) => {
                  setDiffBefore(String(v.snapshot?.content || ''));
                  setDiffBeforeLabel(`v${v.version_num}`);
                  setDiffOpen(true);
                }}
                onPromoteVersion={async (v) => {
                  if (!initialPrompt) return;
                  try {
                    const restored = await api.promotePromptVersion(initialPrompt.id, v.id);
                    setTitle(restored.title);
                    setContent(restored.content);
                    setTags(restored.tags || []);
                    toast.success(isZh ? `已恢复 v${v.version_num}` : `Promoted v${v.version_num}`);
                    setVersions(await api.listPromptVersions(initialPrompt.id));
                    await onSaved();
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : 'Promote failed');
                  }
                }}
              />
            )}
          </div>
          <div className="flex items-center gap-1.5">
            {!readOnly && canShare && (
              <AccessButton
                accessGrants={accessGrants}
                isZh={isZh}
                onClick={() => setAccessOpen(true)}
              />
            )}
            <button
              type="button"
              onClick={requestClose}
              className="flex size-7 items-center justify-center rounded-full text-gray-400 hover:bg-black/[0.05] hover:text-gray-800"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="space-y-1.5 text-xs">
                <span className="font-normal text-gray-500 dark:text-gray-400">{isZh ? '标题' : 'Title'}</span>
                <input
                  required
                  disabled={readOnly}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={isZh ? '例如：周报总结助手' : 'e.g. Weekly Summary'}
                  className="h-9 w-full rounded-xl bg-black/[0.035] px-3 text-xs outline-none transition focus:bg-black/[0.055] dark:bg-white/[0.06]"
                />
              </label>
              <label className="space-y-1.5 text-xs">
                <span className="font-normal text-gray-500 dark:text-gray-400">{isZh ? '快捷命令 (/command)' : 'Command'}</span>
                <div className="flex h-9 items-center rounded-xl bg-black/[0.035] px-3 transition focus-within:bg-black/[0.055] dark:bg-white/[0.06]">
                  <span className="font-mono text-xs text-gray-400">/</span>
                  <input
                    required
                    disabled={readOnly}
                    value={command}
                    onChange={(e) => setCommand(e.target.value.replace(/^\/+/, ''))}
                    placeholder="weekly-report"
                    className="ml-1 min-w-0 flex-1 bg-transparent font-mono text-xs outline-none"
                  />
                </div>
              </label>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-normal text-gray-500 dark:text-gray-400">
                  {isZh ? '提示词正文（支持 {{变量}} 占位符）' : 'Prompt Content (supports {{variable}})'}
                </span>
                {!readOnly && isEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      setDiffBefore(initialPrompt?.content || '');
                      setDiffBeforeLabel(isZh ? '已保存版本' : 'Saved');
                      setDiffOpen(true);
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-black/[0.04] px-2.5 py-0.5 text-[11px] text-gray-600 hover:bg-black/[0.08]"
                  >
                    <GitCompare className="size-3" />
                    <span>{isZh ? '对比修订' : 'Compare'}</span>
                  </button>
                )}
              </div>
              <textarea
                required
                rows={7}
                disabled={readOnly}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder={isZh ? '输入提示词内容...' : 'Write prompt template...'}
                className="w-full rounded-xl bg-black/[0.035] p-3.5 text-xs leading-relaxed outline-none transition focus:bg-black/[0.055] dark:bg-white/[0.06]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 rounded-xl bg-black/[0.035] px-2.5 py-1.5 dark:bg-white/[0.06]">
                {tags.map((t) => (
                  <span
                    key={t}
                    className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[11px] text-gray-700 ring-1 ring-black/[0.06]"
                  >
                    {t}
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={() => setTags((p) => p.filter((x) => x !== t))}
                        className="text-gray-400 hover:text-gray-800"
                      >
                        <X className="size-3" />
                      </button>
                    )}
                  </span>
                ))}
                {!readOnly && (
                  <input
                    value={tagInput}
                    onChange={(e) => setTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ',') {
                        e.preventDefault();
                        addTag();
                      }
                    }}
                    onBlur={addTag}
                    placeholder={isZh ? '添加标签并回车...' : 'Add tags...'}
                    className="min-w-[6rem] flex-1 bg-transparent text-xs outline-none"
                  />
                )}
              </div>
              <div className="flex items-center gap-2 text-xs text-gray-600">
                <span>{isZh ? '启用' : 'Active'}</span>
                <PillSwitch checked={isActive} onChange={(v) => !readOnly && setIsActive(v)} />
              </div>
            </div>
          </div>

          {!readOnly && (
            <div className="flex items-center justify-between gap-3 border-t border-black/[0.06] px-5 py-3 dark:border-white/[0.07]">
              <input
                value={commitMessage}
                onChange={(e) => setCommitMessage(e.target.value)}
                placeholder={isZh ? '可选：修订说明' : 'Optional commit message'}
                className="h-8 max-w-[240px] flex-1 rounded-full bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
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
        </form>
      </div>

      <AccessControlModal
        open={accessOpen}
        onClose={() => setAccessOpen(false)}
        title={isZh ? '提示词访问权限' : 'Prompt Access Control'}
        accessGrants={accessGrants}
        onChange={async (next) => {
          setAccessGrants(next);
          if (isEdit && initialPrompt) {
            try {
              await api.updatePromptAccess(initialPrompt.id, next);
              toast.success(isZh ? '权限已保存' : 'Permissions saved');
              await onSaved();
            } catch (err) {
              toast.error(err instanceof Error ? err.message : 'Failed');
            }
          }
        }}
        share={canShare}
        sharePublic={canSharePublic}
        isZh={isZh}
      />

      <DiffViewerModal
        open={diffOpen}
        title={isZh ? '提示词内容 · 对比修订' : 'Prompt · Compare Revision'}
        beforeLabel={diffBeforeLabel}
        afterLabel={isZh ? '当前编辑内容' : 'Current Draft'}
        beforeContent={diffBefore}
        afterContent={content}
        allowEditDraft={!readOnly}
        isZh={isZh}
        onApply={(next) => setContent(next)}
        onClose={() => setDiffOpen(false)}
      />

      <ConfirmDialog
        open={discardOpen}
        title={isZh ? '放弃未保存的修改？' : 'Discard unsaved changes?'}
        message={isZh ? '当前提示词尚未保存，关闭后修改将丢失。' : 'Your unsaved changes will be lost.'}
        confirmLabel={isZh ? '放弃' : 'Discard'}
        isZh={isZh}
        onConfirm={() => {
          setDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setDiscardOpen(false)}
      />
    </div>
  );
}
