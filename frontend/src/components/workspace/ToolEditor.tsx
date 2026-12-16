import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  GitCompare,
  Play,
  Sliders,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  api,
  type AccessGrant,
  type ResourceVersionItem,
  type ToolItem,
} from '@/api/client';
import { PrimaryPillButton, SecondaryPillButton } from '@/components/ui/SettingPrimitives';
import { AccessButton, AccessControlModal } from './AccessControlModal';
import { ConfirmDialog } from './ConfirmDialog';
import { LanguageModeSelect } from './LanguageModeSelect';
import { ValvesModal } from './ValvesModal';
import { DiffViewerModal, VersionHistoryBar } from './VersionHistoryBar';

interface ToolEditorProps {
  initialTool?: ToolItem | null;
  modal?: boolean;
  canShare?: boolean;
  canSharePublic?: boolean;
  isZh: boolean;
  onCancel: () => void;
  onSubmit: (payload: {
    name: string;
    description: string;
    code: string;
    meta: Record<string, unknown>;
    access_grants: AccessGrant[];
    commit_message?: string;
  }) => Promise<void>;
  onPromoted?: (tool: ToolItem) => void;
}

const DEFAULT_TOOL_CODE = `import os
from datetime import datetime
from pydantic import BaseModel, Field

class Tools:
    class Valves(BaseModel):
        API_BASE_URL: str = Field(default="https://api.internal.local", description="Internal service endpoint")
        TIMEOUT_SECONDS: int = Field(default=15, description="Request timeout in seconds")

    def __init__(self):
        self.valves = self.Valves()

    def get_current_time(self) -> str:
        """Get the current date and time."""
        return datetime.now().strftime("%Y-%m-%d %H:%M:%S")
`;

export function ToolEditor({
  initialTool,
  modal = true,
  canShare = true,
  canSharePublic = true,
  isZh,
  onCancel,
  onSubmit,
  onPromoted,
}: ToolEditorProps) {
  const isEdit = Boolean(initialTool);
  const readOnly = Boolean(initialTool && initialTool.write_access === false);
  const initMeta = (initialTool?.meta || {}) as Record<string, unknown>;

  const [name, setName] = useState(initialTool?.name || '');
  const [description, setDescription] = useState(initialTool?.description || '');
  const [code, setCode] = useState(initialTool?.code || DEFAULT_TOOL_CODE);
  const [i18nMap, setI18nMap] = useState<Record<string, Record<string, string>>>(
    ((initMeta.i18n as Record<string, Record<string, string>>) || {})
  );
  const [editingLocale, setEditingLocale] = useState('');
  const [accessGrants, setAccessGrants] = useState<AccessGrant[]>(
    initialTool?.access_grants || []
  );
  const [accessModalOpen, setAccessModalOpen] = useState(false);
  const [valvesModalOpen, setValvesModalOpen] = useState(false);
  const [commitMessage, setCommitMessage] = useState('');
  const [saving, setSaving] = useState(false);

  // Versions & Diff
  const [versions, setVersions] = useState<ResourceVersionItem[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [diffOpen, setDiffOpen] = useState(false);
  const [diffBefore, setDiffBefore] = useState('');
  const [diffBeforeLabel, setDiffBeforeLabel] = useState('');
  const [discardOpen, setDiscardOpen] = useState(false);

  // Interactive Tool Test Runner
  const [testOpen, setTestOpen] = useState(false);
  const [testMethod, setTestMethod] = useState(initialTool?.specs?.[0]?.name || '');
  const [testArgsJson, setTestArgsJson] = useState('{}');
  const [testRunning, setTestRunning] = useState(false);
  const [testOutput, setTestOutput] = useState('');

  useEffect(() => {
    if (!isEdit || !initialTool?.id) return;
    setVersionsLoading(true);
    api
      .listToolVersions(initialTool.id)
      .then((res) => setVersions(res || []))
      .catch(() => setVersions([]))
      .finally(() => setVersionsLoading(false));
  }, [isEdit, initialTool?.id]);

  const initialFingerprint = useRef('');
  const currentFingerprint = useMemo(
    () => JSON.stringify({ name, description, code, i18nMap }),
    [name, description, code, i18nMap]
  );
  useEffect(() => {
    if (!initialFingerprint.current) initialFingerprint.current = currentFingerprint;
  }, [currentFingerprint]);
  const isDirty = Boolean(initialFingerprint.current && initialFingerprint.current !== currentFingerprint);

  const requestClose = () => {
    if (isDirty && !readOnly) setDiscardOpen(true);
    else onCancel();
  };

  const getLocalized = (field: 'name' | 'description') => {
    if (!editingLocale) return field === 'name' ? name : description;
    return i18nMap[editingLocale]?.[field] || '';
  };

  const setLocalized = (field: 'name' | 'description', val: string) => {
    if (!editingLocale) {
      if (field === 'name') setName(val);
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

  const handleRunTest = async () => {
    if (!initialTool?.id || !testMethod) return;
    setTestRunning(true);
    setTestOutput('');
    try {
      const args = JSON.parse(testArgsJson || '{}');
      const res = await api.executeTool(initialTool.id, testMethod, args);
      setTestOutput(
        typeof res.output === 'string' ? res.output : JSON.stringify(res.output, null, 2)
      );
    } catch (err) {
      setTestOutput(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setTestRunning(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    if (!name.trim()) {
      setEditingLocale('');
      toast.error(isZh ? '请填写工具名称' : 'Tool name is required');
      return;
    }
    setSaving(true);
    try {
      await onSubmit({
        name: name.trim(),
        description,
        code,
        meta: { ...initMeta, i18n: i18nMap },
        access_grants: accessGrants,
        commit_message: commitMessage.trim() || undefined,
      });
      initialFingerprint.current = currentFingerprint;
    } finally {
      setSaving(false);
    }
  };

  const inner = (
    <form onSubmit={handleSubmit} className="flex h-full min-h-0 flex-col bg-white dark:bg-[#1c1c1f]">
      {/* Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] px-5 py-3 dark:border-white/[0.07]">
        <div className="flex items-center gap-2.5">
          {!modal && (
            <button
              type="button"
              onClick={requestClose}
              className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs text-gray-500 hover:bg-gray-100 hover:text-gray-900"
            >
              <ChevronLeft className="size-3.5" />
              <span>{isZh ? '返回' : 'Back'}</span>
            </button>
          )}
          <span className="text-[14.5px] font-semibold text-gray-900 dark:text-white">
            {isEdit ? (isZh ? '编辑自定义工具' : 'Edit Tool') : isZh ? '新建自定义工具' : 'New Tool'}
          </span>

          {isEdit && (
            <VersionHistoryBar
              versions={versions}
              loading={versionsLoading}
              isZh={isZh}
              canPromote={!readOnly}
              onCompareVersion={(v) => {
                setDiffBefore(String(v.snapshot?.code || ''));
                setDiffBeforeLabel(`v${v.version_num}`);
                setDiffOpen(true);
              }}
              onPromoteVersion={async (v) => {
                if (!initialTool?.id) return;
                try {
                  const restored = await api.promoteToolVersion(initialTool.id, v.id);
                  setName(restored.name);
                  setDescription(restored.description || '');
                  setCode(restored.code || '');
                  toast.success(isZh ? `已恢复 v${v.version_num}` : `Promoted v${v.version_num}`);
                  setVersions(await api.listToolVersions(initialTool.id));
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
            <>
              <button
                type="button"
                onClick={() => setValvesModalOpen(true)}
                className="inline-flex h-7 items-center gap-1 rounded-full border border-black/[0.08] px-2.5 text-[11.5px] text-gray-600 hover:bg-gray-50 hover:text-gray-900"
              >
                <Sliders className="size-3" />
                <span>Valves</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!testMethod && initialTool?.specs?.[0]?.name) {
                    setTestMethod(initialTool.specs[0].name);
                  }
                  setTestOpen((v) => !v);
                }}
                className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11.5px] transition ${
                  testOpen
                    ? 'bg-[#0e385f] text-white'
                    : 'border border-black/[0.08] text-gray-600 hover:bg-gray-50 hover:text-gray-900'
                }`}
              >
                <Play className="size-3" />
                <span>{isZh ? '调试运行' : 'Test Run'}</span>
              </button>
            </>
          )}
          {!readOnly && (
            <button
              type="button"
              onClick={() => {
                setDiffBefore(initialTool?.code || '');
                setDiffBeforeLabel(isZh ? '已保存代码' : 'Saved code');
                setDiffOpen(true);
              }}
              className="inline-flex h-7 items-center gap-1 rounded-full border border-black/[0.08] px-2.5 text-[11.5px] text-gray-600 hover:bg-gray-50 hover:text-gray-900"
            >
              <GitCompare className="size-3" />
              <span>{isZh ? '对比修订' : 'Diff'}</span>
            </button>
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
          {modal && (
            <button
              type="button"
              onClick={requestClose}
              className="flex size-7 items-center justify-center rounded-full text-gray-400 hover:bg-black/[0.05] hover:text-gray-800"
            >
              <X className="size-4" />
            </button>
          )}
        </div>
      </div>

      {/* Name + Description */}
      <div className="shrink-0 space-y-1 border-b border-black/[0.05] px-5 py-3 dark:border-white/[0.06]">
        <input
          required={!editingLocale}
          disabled={readOnly}
          value={getLocalized('name')}
          onChange={(e) => setLocalized('name', e.target.value)}
          placeholder={
            editingLocale
              ? `${name || (isZh ? '工具名称' : 'Tool Name')} (${editingLocale})`
              : isZh
                ? '工具名称（例如：ERP 订单查询）'
                : 'Tool Name'
          }
          className="w-full bg-transparent text-base font-semibold text-gray-900 outline-none placeholder:font-normal placeholder:text-gray-300 dark:text-white"
        />
        <input
          disabled={readOnly}
          value={getLocalized('description')}
          onChange={(e) => setLocalized('description', e.target.value)}
          placeholder={isZh ? '工具用途描述' : 'Tool description'}
          className="w-full bg-transparent text-xs text-gray-500 outline-none placeholder:text-gray-300"
        />
      </div>

      {/* Main Editor + Optional Interactive Test Drawer */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center justify-between bg-amber-50/70 px-5 py-1.5 text-[11px] text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
            <span>
              {isZh
                ? '注意：自定义工具将执行 Python 代码，请仅保存并启用来自可信来源的工具。'
                : 'Warning: Tools execute Python code. Only save tools from trusted sources.'}
            </span>
          </div>
          <textarea
            disabled={readOnly}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            spellCheck={false}
            className="min-h-0 flex-1 resize-none bg-[#fafafa] p-5 font-mono text-[12.5px] leading-relaxed text-gray-800 outline-none dark:bg-[#141417] dark:text-gray-100"
          />
        </div>

        {testOpen && isEdit && (
          <div className="flex w-80 shrink-0 flex-col border-l border-black/[0.06] bg-white p-4 dark:border-white/[0.08] dark:bg-[#1c1c1f]">
            <div className="mb-3 flex items-center justify-between text-xs font-semibold text-gray-800 dark:text-white">
              <span>{isZh ? '在线调试运行' : 'Interactive Test Runner'}</span>
              <button
                type="button"
                onClick={() => setTestOpen(false)}
                className="text-gray-400 hover:text-gray-700"
              >
                <X className="size-3.5" />
              </button>
            </div>
            <label className="mb-2 block space-y-1 text-xs">
              <span className="text-gray-500">{isZh ? '方法名' : 'Method'}</span>
              <select
                value={testMethod}
                onChange={(e) => setTestMethod(e.target.value)}
                className="h-8 w-full rounded-xl border border-black/[0.08] bg-gray-50 px-2.5 text-xs outline-none"
              >
                {(initialTool?.specs || []).length === 0 ? (
                  <option value="">{isZh ? '请先保存以解析方法' : 'Save first to parse specs'}</option>
                ) : (
                  (initialTool?.specs || []).map((sp) => (
                    <option key={sp.name} value={sp.name}>
                      {sp.name}({sp.parameters.join(', ')})
                    </option>
                  ))
                )}
              </select>
            </label>
            <label className="mb-2 block space-y-1 text-xs">
              <span className="text-gray-500">{isZh ? 'JSON 参数' : 'Arguments (JSON)'}</span>
              <textarea
                rows={4}
                value={testArgsJson}
                onChange={(e) => setTestArgsJson(e.target.value)}
                className="w-full rounded-xl border border-black/[0.08] bg-gray-50 p-2.5 font-mono text-[11.5px] outline-none"
              />
            </label>
            <PrimaryPillButton
              type="button"
              disabled={testRunning || !testMethod}
              onClick={handleRunTest}
            >
              {testRunning ? (isZh ? '运行中...' : 'Running...') : isZh ? '执行测试' : 'Execute'}
            </PrimaryPillButton>
            {testOutput && (
              <div className="mt-3 min-h-0 flex-1 overflow-auto rounded-xl bg-gray-900 p-3 font-mono text-[11px] text-emerald-300">
                <pre className="whitespace-pre-wrap break-all">{testOutput}</pre>
              </div>
            )}
          </div>
        )}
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
        title={isZh ? '工具访问权限' : 'Tool Access Control'}
        accessGrants={accessGrants}
        onChange={setAccessGrants}
        share={canShare}
        sharePublic={canSharePublic}
        isZh={isZh}
      />

      <ValvesModal
        open={valvesModalOpen}
        toolId={initialTool?.id || null}
        toolName={name}
        isZh={isZh}
        onClose={() => setValvesModalOpen(false)}
      />

      <DiffViewerModal
        open={diffOpen}
        title={`${name || (isZh ? '工具代码' : 'Tool Code')} · ${isZh ? '对比修订' : 'Compare Revision'}`}
        beforeLabel={diffBeforeLabel}
        afterLabel={isZh ? '当前编辑内容' : 'Current Draft'}
        beforeContent={diffBefore}
        afterContent={code}
        allowEditDraft={!readOnly}
        isZh={isZh}
        onApply={(next) => setCode(next)}
        onClose={() => setDiffOpen(false)}
      />

      <ConfirmDialog
        open={discardOpen}
        title={isZh ? '放弃未保存的工具修改？' : 'Discard unsaved tool changes?'}
        message={isZh ? '当前代码改动尚未保存，关闭后将会丢失。' : 'Your unsaved changes will be lost.'}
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

  if (!modal) return inner;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 backdrop-blur-[2px] sm:p-6"
      onClick={requestClose}
    >
      <div
        className="flex h-[min(740px,calc(100dvh-3rem))] w-[min(1060px,calc(100vw-2rem))] flex-col overflow-hidden rounded-[20px] bg-white shadow-[0_24px_64px_-12px_rgba(0,0,0,0.22)] ring-1 ring-black/[0.06] dark:bg-[#1c1c1f] dark:ring-white/[0.08]"
        onClick={(e) => e.stopPropagation()}
      >
        {inner}
      </div>
    </div>
  );
}
