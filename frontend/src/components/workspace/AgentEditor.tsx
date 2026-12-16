import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  GitCompare,
  Image as ImageIcon,
  Plus,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  api,
  type AccessGrant,
  type FunctionItem,
  type KnowledgeBaseItem,
  type McpServerItem,
  type ModelGroupItem,
  type ModelItem,
  type ResourceVersionItem,
  type SkillItem,
  type ToolItem,
} from '@/api/client';
import { PillSwitch } from '@/components/ui/SettingPrimitives';
import { PrimaryPillButton, SecondaryPillButton } from '@/components/ui/SettingPrimitives';
import { AccessButton, AccessControlModal } from './AccessControlModal';
import { ConfirmDialog } from './ConfirmDialog';
import { LanguageModeSelect, WORKSPACE_LOCALES } from './LanguageModeSelect';
import { DiffViewerModal, VersionHistoryBar } from './VersionHistoryBar';

interface AgentEditorProps {
  initialModel?: ModelItem | null;
  baseModels: ModelItem[];
  groups: ModelGroupItem[];
  knowledgeBases: KnowledgeBaseItem[];
  tools: ToolItem[];
  mcpServers: McpServerItem[];
  skills: SkillItem[];
  functions?: FunctionItem[];
  modal?: boolean;
  canShare?: boolean;
  canSharePublic?: boolean;
  isZh: boolean;
  onCancel: () => void;
  onSubmit: (
    payload: Partial<ModelItem> & { id: string; name: string; commit_message?: string }
  ) => Promise<void>;
  onPromoted?: (model: ModelItem) => void;
}

const CAPABILITY_OPTIONS = [
  { key: 'vision', zh: '视觉', en: 'Vision' },
  { key: 'file_upload', zh: '文件上传', en: 'File Upload' },
  { key: 'web_search', zh: '联网搜索', en: 'Web Search' },
  { key: 'code_interpreter', zh: '代码解释器', en: 'Code Interpreter' },
  { key: 'builtin_tools', zh: '内置工具', en: 'Built-in Tools' },
  { key: 'citations', zh: '引用溯源', en: 'Citations' },
  { key: 'usage', zh: '用量统计', en: 'Usage' },
];

const BUILTIN_TOOL_OPTIONS = [
  { key: 'time', zh: '当前时间', en: 'Current Time' },
  { key: 'memory', zh: '长期记忆', en: 'Memory' },
  { key: 'knowledge', zh: '知识库检索', en: 'Knowledge Retrieval' },
  { key: 'web_search', zh: '联网检索', en: 'Web Search' },
  { key: 'subagents', zh: '子智能体委派', en: 'Subagents' },
];

export function AgentEditor({
  initialModel,
  baseModels,
  groups,
  knowledgeBases,
  tools,
  mcpServers,
  skills,
  functions = [],
  modal = true,
  canShare = true,
  canSharePublic = true,
  isZh,
  onCancel,
  onSubmit,
  onPromoted,
}: AgentEditorProps) {
  const isEdit = Boolean(initialModel);
  const readOnly = Boolean(initialModel && initialModel.write_access === false);
  const initParams = (initialModel?.params || {}) as Record<string, unknown>;

  const [modalTab, setModalTab] = useState<'general' | 'advanced'>('general');
  const [editingLocale, setEditingLocale] = useState('');
  const [i18nMap, setI18nMap] = useState<Record<string, Record<string, unknown>>>(
    ((initParams.i18n as Record<string, Record<string, unknown>>) || {})
  );

  const [name, setName] = useState(initialModel?.name || '');
  const [id, setId] = useState(initialModel?.id || '');
  const [idTouched, setIdTouched] = useState(isEdit);
  const [baseModelId, setBaseModelId] = useState(initialModel?.base_model_id || '');
  const [groupId, setGroupId] = useState(initialModel?.group_id || '');
  const [description, setDescription] = useState(initialModel?.description || '');
  const [systemPrompt, setSystemPrompt] = useState(initialModel?.system_prompt || '');
  const [profileImageUrl, setProfileImageUrl] = useState(initialModel?.profile_image_url || '');
  const [backgroundImageUrl, setBackgroundImageUrl] = useState(
    String(initParams.background_image_url || '')
  );
  const [accessGrants, setAccessGrants] = useState<AccessGrant[]>(
    initialModel?.access_grants || []
  );
  const [accessModalOpen, setAccessModalOpen] = useState(false);

  const [tags, setTags] = useState<string[]>(
    Array.isArray(initParams.tags) ? (initParams.tags as string[]) : []
  );
  const [tagInput, setTagInput] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>(
    Array.isArray(initParams.suggestion_prompts)
      ? (initParams.suggestion_prompts as string[])
      : []
  );
  const [newSuggestion, setNewSuggestion] = useState('');

  const [knowledgeIds, setKnowledgeIds] = useState<string[]>(initialModel?.knowledge_ids || []);
  const [toolIds, setToolIds] = useState<string[]>(initialModel?.tool_ids || []);
  const [mcpIds, setMcpIds] = useState<string[]>(initialModel?.mcp_server_ids || []);
  const [skillIds, setSkillIds] = useState<string[]>(initialModel?.skill_ids || []);
  const [filterIds, setFilterIds] = useState<string[]>(
    Array.isArray(initParams.filter_ids) ? (initParams.filter_ids as string[]) : []
  );
  const [actionIds, setActionIds] = useState<string[]>(
    Array.isArray(initParams.action_ids) ? (initParams.action_ids as string[]) : []
  );
  const [subagentModelIds, setSubagentModelIds] = useState<string[]>(
    Array.isArray((initParams.subagents as { model_ids?: string[] } | undefined)?.model_ids)
      ? ((initParams.subagents as { model_ids: string[] }).model_ids)
      : []
  );

  const [capabilities, setCapabilities] = useState<Record<string, boolean>>(() => {
    const raw = (initialModel?.capabilities || {}) as Record<string, boolean>;
    return {
      vision: raw.vision ?? true,
      file_upload: raw.file_upload ?? true,
      web_search: raw.web_search ?? true,
      code_interpreter: raw.code_interpreter ?? true,
      builtin_tools: raw.builtin_tools ?? true,
      citations: raw.citations ?? true,
      usage: raw.usage ?? true,
    };
  });

  const [builtinTools, setBuiltinTools] = useState<Record<string, boolean>>(() => {
    const raw = (initParams.builtin_tools || {}) as Record<string, boolean>;
    return {
      time: raw.time ?? true,
      memory: raw.memory ?? true,
      knowledge: raw.knowledge ?? true,
      web_search: raw.web_search ?? true,
      subagents: raw.subagents ?? true,
    };
  });

  // Advanced generation params
  const [temperature, setTemperature] = useState<string>(
    initParams.temperature !== undefined && initParams.temperature !== null
      ? String(initParams.temperature)
      : ''
  );
  const [topP, setTopP] = useState<string>(
    initParams.top_p !== undefined && initParams.top_p !== null ? String(initParams.top_p) : ''
  );
  const [maxTokens, setMaxTokens] = useState<string>(
    initParams.max_tokens !== undefined && initParams.max_tokens !== null
      ? String(initParams.max_tokens)
      : ''
  );
  const [seed, setSeed] = useState<string>(
    initParams.seed !== undefined && initParams.seed !== null ? String(initParams.seed) : ''
  );
  const [stopSeq, setStopSeq] = useState<string>(
    Array.isArray(initParams.stop)
      ? (initParams.stop as string[]).join(', ')
      : String(initParams.stop || '')
  );
  const [freqPenalty, setFreqPenalty] = useState<string>(
    initParams.frequency_penalty !== undefined && initParams.frequency_penalty !== null
      ? String(initParams.frequency_penalty)
      : ''
  );
  const [presPenalty, setPresPenalty] = useState<string>(
    initParams.presence_penalty !== undefined && initParams.presence_penalty !== null
      ? String(initParams.presence_penalty)
      : ''
  );
  const [functionCalling, setFunctionCalling] = useState<string>(
    String(initParams.function_calling || '')
  );

  const [commitMessage, setCommitMessage] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [showJsonPreview, setShowJsonPreview] = useState(false);
  const [saving, setSaving] = useState(false);

  // Versions & diff
  const [versions, setVersions] = useState<ResourceVersionItem[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [diffOpen, setDiffOpen] = useState(false);
  const [diffBefore, setDiffBefore] = useState('');
  const [diffBeforeLabel, setDiffBeforeLabel] = useState('');
  const [diffEditable, setDiffEditable] = useState(true);

  // Unsaved discard confirm
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);

  const avatarInputRef = useRef<HTMLInputElement>(null);
  const bgInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isEdit || !initialModel?.id) return;
    setVersionsLoading(true);
    api
      .listModelVersions(initialModel.id)
      .then((res) => setVersions(res || []))
      .catch(() => setVersions([]))
      .finally(() => setVersionsLoading(false));
  }, [isEdit, initialModel?.id]);

  const filterFunctions = useMemo(
    () => functions.filter((f) => f.func_type === 'filter'),
    [functions]
  );
  const actionFunctions = useMemo(
    () => functions.filter((f) => f.func_type === 'action'),
    [functions]
  );

  const buildPayload = () => {
    const nextParams: Record<string, unknown> = {
      ...(initialModel?.params || {}),
      tags,
      suggestion_prompts: suggestions,
      background_image_url: backgroundImageUrl || null,
      i18n: i18nMap,
      filter_ids: filterIds,
      action_ids: actionIds,
      builtin_tools: builtinTools,
      subagents: { model_ids: subagentModelIds },
    };
    const setNum = (key: string, raw: string, isInt = false) => {
      if (raw.trim() === '') delete nextParams[key];
      else {
        const parsed = isInt ? parseInt(raw, 10) : parseFloat(raw);
        if (!Number.isNaN(parsed)) nextParams[key] = parsed;
      }
    };
    setNum('temperature', temperature);
    setNum('top_p', topP);
    setNum('max_tokens', maxTokens, true);
    setNum('seed', seed, true);
    setNum('frequency_penalty', freqPenalty);
    setNum('presence_penalty', presPenalty);
    if (stopSeq.trim()) {
      nextParams.stop = stopSeq
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else {
      delete nextParams.stop;
    }
    if (functionCalling) nextParams.function_calling = functionCalling;
    else delete nextParams.function_calling;

    return {
      ...(initialModel || {}),
      id: (id.trim() || name.trim().toLowerCase().replace(/\s+/g, '-')).trim(),
      name: name.trim(),
      base_model_id: baseModelId || null,
      group_id: groupId || null,
      description,
      system_prompt: systemPrompt,
      profile_image_url: profileImageUrl || null,
      knowledge_ids: knowledgeIds,
      tool_ids: toolIds,
      mcp_server_ids: mcpIds,
      skill_ids: skillIds,
      capabilities,
      access_grants: accessGrants,
      params: nextParams,
      is_active: initialModel?.is_active ?? true,
      commit_message: commitMessage.trim() || undefined,
    };
  };

  const initialFingerprint = useRef<string>('');
  const currentFingerprint = useMemo(
    () =>
      JSON.stringify({
        name,
        id,
        baseModelId,
        groupId,
        description,
        systemPrompt,
        profileImageUrl,
        backgroundImageUrl,
        tags,
        suggestions,
        knowledgeIds,
        toolIds,
        mcpIds,
        skillIds,
        filterIds,
        actionIds,
        subagentModelIds,
        capabilities,
        builtinTools,
        temperature,
        topP,
        maxTokens,
        seed,
        stopSeq,
        freqPenalty,
        presPenalty,
        functionCalling,
        i18nMap,
      }),
    [
      name,
      id,
      baseModelId,
      groupId,
      description,
      systemPrompt,
      profileImageUrl,
      backgroundImageUrl,
      tags,
      suggestions,
      knowledgeIds,
      toolIds,
      mcpIds,
      skillIds,
      filterIds,
      actionIds,
      subagentModelIds,
      capabilities,
      builtinTools,
      temperature,
      topP,
      maxTokens,
      seed,
      stopSeq,
      freqPenalty,
      presPenalty,
      functionCalling,
      i18nMap,
    ]
  );

  useEffect(() => {
    if (!initialFingerprint.current) {
      initialFingerprint.current = currentFingerprint;
    }
  }, [currentFingerprint]);

  const isDirty = Boolean(initialFingerprint.current && initialFingerprint.current !== currentFingerprint);

  const requestClose = () => {
    if (isDirty && !readOnly) setDiscardConfirmOpen(true);
    else onCancel();
  };

  const toggleSection = (key: string) =>
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));

  const toggleId = (list: string[], setter: (v: string[]) => void, targetId: string) => {
    setter(list.includes(targetId) ? list.filter((x) => x !== targetId) : [...list, targetId]);
  };

  const handleNameChange = (val: string) => {
    setName(val);
    if (!idTouched) {
      const slug = val
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
        .replace(/^-+|-+$/g, '');
      setId(slug);
    }
  };

  const getLocalized = (field: 'name' | 'description'): string => {
    if (!editingLocale) return field === 'name' ? name : description;
    return String(i18nMap[editingLocale]?.[field] || '');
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

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.type === 'image/gif' || file.type === 'image/webp') {
      const reader = new FileReader();
      reader.onload = () => setProfileImageUrl(String(reader.result || ''));
      reader.readAsDataURL(file);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = 250;
        canvas.height = 250;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const ratio = img.width / img.height;
        const w = ratio > 1 ? 250 * ratio : 250;
        const h = ratio > 1 ? 250 : 250 / ratio;
        ctx.drawImage(img, (250 - w) / 2, (250 - h) / 2, w, h);
        setProfileImageUrl(canvas.toDataURL('image/webp', 0.85));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  const handleBackgroundUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast.error(isZh ? '背景图最大支持 5MB' : 'Background image max 5MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setBackgroundImageUrl(String(reader.result || ''));
    reader.readAsDataURL(file);
  };

  const addTag = () => {
    const v = tagInput.trim();
    if (v && !tags.includes(v)) {
      setTags((p) => [...p, v]);
    }
    setTagInput('');
  };

  const modifiedParamCount = [
    temperature,
    topP,
    maxTokens,
    seed,
    stopSeq,
    freqPenalty,
    presPenalty,
    functionCalling,
  ].filter((v) => v.trim() !== '').length;

  const enabledCaps = CAPABILITY_OPTIONS.filter((c) => capabilities[c.key]);
  const capSummary =
    enabledCaps.length === 0
      ? isZh
        ? '无'
        : 'None'
      : enabledCaps
          .slice(0, 3)
          .map((c) => (isZh ? c.zh : c.en))
          .join(', ') + (enabledCaps.length > 3 ? ` +${enabledCaps.length - 3}` : '');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    const payload = buildPayload();
    if (!payload.name || !payload.id) {
      setEditingLocale('');
      toast.error(isZh ? '请填写智能体名称与 ID' : 'Agent name and ID are required');
      return;
    }
    setSaving(true);
    try {
      await onSubmit(payload);
      initialFingerprint.current = currentFingerprint;
    } finally {
      setSaving(false);
    }
  };

  const localeLabel =
    WORKSPACE_LOCALES.find((l) => l.code === editingLocale)?.[isZh ? 'labelZh' : 'labelEn'] ||
    editingLocale;

  const content = (
    <form
      onSubmit={handleSubmit}
      className={`flex min-h-0 flex-col bg-white dark:bg-[#1c1c1f] ${
        modal ? 'h-full' : 'h-full'
      }`}
    >
      <input
        ref={avatarInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
        className="hidden"
        onChange={handleAvatarUpload}
      />
      <input
        ref={bgInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={handleBackgroundUpload}
      />

      {/* Top Header */}
      <div
        className={`flex shrink-0 items-center gap-3 border-b border-black/[0.06] px-5 py-3 dark:border-white/[0.07] ${
          modal ? '' : 'mx-auto w-full max-w-[48rem]'
        }`}
      >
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

        <h2 className="shrink-0 text-[15px] font-semibold text-gray-900 dark:text-white">
          {isEdit ? (isZh ? '编辑智能体' : 'Edit Agent') : isZh ? '创建智能体' : 'Create Agent'}
        </h2>

        {modal && (
          <div className="flex items-center gap-0.5 rounded-full bg-black/[0.045] p-0.5 text-xs dark:bg-white/[0.06]">
            <button
              type="button"
              onClick={() => setModalTab('general')}
              className={`rounded-full px-3 py-1 transition-all ${
                modalTab === 'general'
                  ? 'bg-white font-medium text-gray-900 shadow-xs ring-1 ring-black/[0.04] dark:bg-gray-800 dark:text-white'
                  : 'text-gray-500 hover:text-gray-800'
              }`}
            >
              {isZh ? '通用' : 'General'}
            </button>
            <button
              type="button"
              onClick={() => setModalTab('advanced')}
              className={`rounded-full px-3 py-1 transition-all ${
                modalTab === 'advanced'
                  ? 'bg-white font-medium text-gray-900 shadow-xs ring-1 ring-black/[0.04] dark:bg-gray-800 dark:text-white'
                  : 'text-gray-500 hover:text-gray-800'
              }`}
            >
              {isZh ? '更多设置' : 'More Settings'}
              {modifiedParamCount > 0 && (
                <span className="ml-1 rounded-full bg-[#0e385f]/10 px-1.5 text-[10px] text-[#0e385f]">
                  {modifiedParamCount}
                </span>
              )}
            </button>
          </div>
        )}

        {isEdit && (
          <VersionHistoryBar
            versions={versions}
            loading={versionsLoading}
            isZh={isZh}
            canPromote={!readOnly}
            onCompareVersion={(v) => {
              setDiffBefore(String(v.snapshot?.system_prompt || ''));
              setDiffBeforeLabel(`v${v.version_num}`);
              setDiffEditable(true);
              setDiffOpen(true);
            }}
            onPromoteVersion={async (v) => {
              if (!initialModel?.id) return;
              try {
                const restored = await api.promoteModelVersion(initialModel.id, v.id);
                setName(restored.name);
                setDescription(restored.description || '');
                setSystemPrompt(restored.system_prompt || '');
                toast.success(isZh ? `已恢复为 v${v.version_num} 生产版本` : `Promoted v${v.version_num}`);
                const nextVers = await api.listModelVersions(initialModel.id);
                setVersions(nextVers);
                onPromoted?.(restored);
              } catch (err) {
                toast.error(err instanceof Error ? err.message : 'Promote failed');
              }
            }}
          />
        )}

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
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

      {/* Scrollable Body */}
      <div
        className={`min-h-0 flex-1 overflow-y-auto px-5 py-4 ${
          modal ? 'bg-[#f8f9fa] dark:bg-[#141416]' : ''
        }`}
      >
        <div className={`mx-auto space-y-3.5 ${modal ? 'w-full' : 'max-w-[46rem]'}`}>
          {/* GENERAL TAB */}
          <div className={modal && modalTab !== 'general' ? 'hidden' : 'space-y-3.5'}>
            {/* Background Banner */}
            {backgroundImageUrl && (
              <div className="relative h-36 overflow-hidden rounded-2xl ring-1 ring-black/[0.06]">
                <img src={backgroundImageUrl} alt="" className="size-full object-cover" />
                {!readOnly && (
                  <div className="absolute right-3 top-3 flex items-center gap-1 rounded-full bg-white/90 px-2 py-1 text-xs shadow-xs backdrop-blur-xs">
                    <button
                      type="button"
                      onClick={() => bgInputRef.current?.click()}
                      className="rounded-full px-2 py-0.5 text-gray-700 hover:bg-black/5"
                    >
                      {isZh ? '更换' : 'Change'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setBackgroundImageUrl('')}
                      className="rounded-full px-2 py-0.5 text-red-600 hover:bg-red-50"
                    >
                      {isZh ? '移除' : 'Remove'}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Avatar + Name + ID card */}
            <div className="flex items-center gap-4 rounded-2xl border border-black/[0.06] bg-white p-4 dark:border-white/[0.07] dark:bg-[#1c1c1f]">
              <div className="group relative shrink-0">
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => avatarInputRef.current?.click()}
                  className="relative flex size-14 items-center justify-center overflow-hidden rounded-2xl bg-gray-50 ring-1 ring-black/[0.06] transition hover:ring-[#0e385f]/30"
                  title={isZh ? '点击上传头像（自动压缩为 250×250 WebP）' : 'Upload avatar'}
                >
                  <img
                    src={profileImageUrl || '/ibot-avatar.png'}
                    alt=""
                    className="size-full object-cover"
                  />
                  {!readOnly && (
                    <span className="absolute inset-0 flex items-center justify-center bg-black/35 text-white opacity-0 transition group-hover:opacity-100">
                      <Upload className="size-4" />
                    </span>
                  )}
                </button>
                {profileImageUrl && !readOnly && (
                  <button
                    type="button"
                    onClick={() => setProfileImageUrl('')}
                    className="mt-1 block w-full text-center text-[10px] text-gray-400 hover:text-gray-700"
                  >
                    {isZh ? '重置' : 'Reset'}
                  </button>
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2">
                  <input
                    required={!editingLocale}
                    disabled={readOnly}
                    value={getLocalized('name')}
                    onChange={(e) => setLocalized('name', e.target.value)}
                    placeholder={
                      editingLocale
                        ? `${name || (isZh ? '智能体名称' : 'Agent Name')} (${localeLabel})`
                        : isZh
                          ? '智能体名称'
                          : 'Agent Name'
                    }
                    className="min-w-0 flex-1 bg-transparent text-[17px] font-semibold text-gray-900 outline-none placeholder:font-normal placeholder:text-gray-300 dark:text-white"
                  />
                  {!readOnly && !backgroundImageUrl && (
                    <button
                      type="button"
                      onClick={() => bgInputRef.current?.click()}
                      className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-black/[0.04] px-2.5 text-xs text-gray-600 transition hover:bg-black/[0.08] hover:text-gray-900"
                    >
                      <ImageIcon className="size-3.5" />
                      <span>{isZh ? '添加背景图' : 'Add background'}</span>
                    </button>
                  )}
                </div>

                {editingLocale && (
                  <div className="flex items-center gap-2 text-[11px] text-gray-400">
                    <button
                      type="button"
                      onClick={() => setLocalized('name', name)}
                      className="hover:text-gray-700"
                    >
                      {isZh ? '复制默认名称' : 'Copy default'}
                    </button>
                    {getLocalized('name') && (
                      <button
                        type="button"
                        onClick={() => setLocalized('name', '')}
                        className="hover:text-gray-700"
                      >
                        {isZh ? '使用默认' : 'Use default'}
                      </button>
                    )}
                  </div>
                )}

                <input
                  required
                  disabled={isEdit || readOnly}
                  value={id}
                  onChange={(e) => {
                    setIdTouched(true);
                    setId(e.target.value);
                  }}
                  placeholder={isZh ? '智能体 ID' : 'Agent ID'}
                  className="w-full bg-transparent font-mono text-[11.5px] text-gray-400 outline-none placeholder:text-gray-300 disabled:cursor-not-allowed"
                />
              </div>
            </div>

            {/* Base Model + Group + Description */}
            <div className="divide-y divide-black/[0.05] rounded-2xl border border-black/[0.06] bg-white dark:divide-white/[0.05] dark:border-white/[0.07] dark:bg-[#1c1c1f]">
              <div className="grid grid-cols-[8rem_minmax(0,1fr)] items-center gap-3 px-4 py-3">
                <label className="text-xs font-medium text-gray-600 dark:text-gray-400">
                  {isZh ? '基础模型（来自）' : 'Base Model (From)'}
                </label>
                <select
                  disabled={readOnly}
                  value={baseModelId}
                  onChange={(e) => setBaseModelId(e.target.value)}
                  className="h-8 rounded-lg bg-gray-50/70 px-2.5 text-xs text-gray-800 outline-none dark:bg-white/[0.05] dark:text-gray-200"
                >
                  <option value="">{isZh ? '选择一个基础模型' : 'Select a base model'}</option>
                  {baseModels
                    .filter((m) => m.id !== initialModel?.id)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.id})
                      </option>
                    ))}
                </select>
              </div>

              {groups.length > 0 && (
                <div className="grid grid-cols-[8rem_minmax(0,1fr)] items-center gap-3 px-4 py-3">
                  <label className="text-xs font-medium text-gray-600 dark:text-gray-400">
                    {isZh ? '所属分组' : 'Agent Group'}
                  </label>
                  <select
                    disabled={readOnly}
                    value={groupId}
                    onChange={(e) => setGroupId(e.target.value)}
                    className="h-8 rounded-lg bg-gray-50/70 px-2.5 text-xs text-gray-800 outline-none dark:bg-white/[0.05] dark:text-gray-200"
                  >
                    <option value="">{isZh ? '未分组' : 'Ungrouped'}</option>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="px-4 py-3">
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-medium text-gray-600 dark:text-gray-400">
                    {editingLocale
                      ? isZh
                        ? `描述 (${localeLabel})`
                        : `Description (${localeLabel})`
                      : isZh
                        ? '描述'
                        : 'Description'}
                  </label>
                  {editingLocale && (
                    <button
                      type="button"
                      onClick={() => setLocalized('description', description)}
                      className="text-[11px] text-gray-400 hover:text-gray-700"
                    >
                      {isZh ? '复制默认描述' : 'Copy default'}
                    </button>
                  )}
                </div>
                <textarea
                  rows={2}
                  disabled={readOnly}
                  value={getLocalized('description')}
                  onChange={(e) => setLocalized('description', e.target.value)}
                  placeholder={isZh ? '简短描述该智能体的用途与能力' : 'Briefly describe what this agent does'}
                  className="w-full rounded-xl bg-gray-50/70 px-3 py-2 text-xs leading-5 text-gray-800 outline-none focus:bg-gray-100/70 dark:bg-white/[0.04] dark:text-gray-100"
                />
              </div>
            </div>

            {/* System Prompt + Compare Revision */}
            <div className="rounded-2xl border border-black/[0.06] bg-white px-4 py-3.5 dark:border-white/[0.07] dark:bg-[#1c1c1f]">
              <div className="mb-2 flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-gray-600 dark:text-gray-400">
                  {isZh ? '系统提示词' : 'System Prompt'}
                </label>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => {
                      setDiffBefore(initialModel?.system_prompt || '');
                      setDiffBeforeLabel(isZh ? '已保存版本' : 'Saved version');
                      setDiffEditable(true);
                      setDiffOpen(true);
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-black/[0.04] px-2.5 py-0.5 text-[11px] text-gray-600 transition hover:bg-black/[0.08] hover:text-gray-900"
                  >
                    <GitCompare className="size-3" />
                    <span>{isZh ? '对比修订' : 'Compare revision'}</span>
                  </button>
                )}
              </div>
              <textarea
                rows={5}
                disabled={readOnly}
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                placeholder={
                  isZh
                    ? '请在此填写模型的系统提示词\n例如：你是 Top Form 企业级智能助理，回答简洁专业。'
                    : 'Write your model system prompt content here...'
                }
                className="w-full rounded-xl bg-gray-50/70 px-3.5 py-2.5 text-xs leading-relaxed text-gray-800 outline-none focus:bg-gray-100/70 dark:bg-white/[0.04] dark:text-gray-100"
              />
            </div>

            {/* Knowledge / Tools / MCP / Skills / Filters / Actions */}
            <div className="divide-y divide-black/[0.05] rounded-2xl border border-black/[0.06] bg-white px-3 py-1 dark:divide-white/[0.05] dark:border-white/[0.07] dark:bg-[#1c1c1f]">
              {/* Knowledge */}
              <div className="py-1.5">
                <button
                  type="button"
                  onClick={() => toggleSection('knowledge')}
                  className="flex w-full items-center justify-between rounded-xl px-1.5 py-1.5 text-left text-xs hover:bg-black/[0.025]"
                >
                  <span className="w-32 shrink-0 font-medium text-gray-700 dark:text-gray-300">
                    {isZh ? '知识库' : 'Knowledge'}
                  </span>
                  <span className="flex-1 truncate text-gray-500">
                    {knowledgeIds.length === 0
                      ? isZh
                        ? '无'
                        : 'None'
                      : knowledgeBases
                          .filter((k) => knowledgeIds.includes(k.id))
                          .map((k) => k.name)
                          .join(', ')}
                  </span>
                  {expanded.knowledge ? <ChevronDown className="size-3.5 text-gray-400" /> : <ChevronRight className="size-3.5 text-gray-400" />}
                </button>
                {expanded.knowledge && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5 px-1.5 pb-1.5">
                    {knowledgeBases.length === 0 ? (
                      <span className="text-xs text-gray-400">{isZh ? '暂无知识库' : 'No knowledge bases'}</span>
                    ) : (
                      knowledgeBases.map((kb) => {
                        const active = knowledgeIds.includes(kb.id);
                        return (
                          <button
                            key={kb.id}
                            type="button"
                            disabled={readOnly}
                            onClick={() => toggleId(knowledgeIds, setKnowledgeIds, kb.id)}
                            className={`rounded-full border px-2.5 py-1 text-xs transition ${
                              active
                                ? 'border-[#0e385f] bg-[#0e385f] text-white'
                                : 'border-gray-200 text-gray-600 hover:border-gray-400'
                            }`}
                          >
                            {kb.name}
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              {/* Tools & MCP */}
              <div className="py-1.5">
                <button
                  type="button"
                  onClick={() => toggleSection('tools')}
                  className="flex w-full items-center justify-between rounded-xl px-1.5 py-1.5 text-left text-xs hover:bg-black/[0.025]"
                >
                  <span className="w-32 shrink-0 font-medium text-gray-700 dark:text-gray-300">
                    {isZh ? '工具与 MCP' : 'Tools & MCP'}
                  </span>
                  <span className="flex-1 truncate text-gray-500">
                    {toolIds.length + mcpIds.length === 0
                      ? isZh
                        ? '无'
                        : 'None'
                      : isZh
                        ? `已绑定 ${toolIds.length} 工具 / ${mcpIds.length} MCP`
                        : `${toolIds.length} tools · ${mcpIds.length} MCP`}
                  </span>
                  {expanded.tools ? <ChevronDown className="size-3.5 text-gray-400" /> : <ChevronRight className="size-3.5 text-gray-400" />}
                </button>
                {expanded.tools && (
                  <div className="mt-1.5 space-y-2 px-1.5 pb-1.5">
                    <div className="flex flex-wrap gap-1.5">
                      {mcpServers.map((srv) => {
                        const active = mcpIds.includes(srv.id);
                        return (
                          <button
                            key={srv.id}
                            type="button"
                            disabled={readOnly}
                            onClick={() => toggleId(mcpIds, setMcpIds, srv.id)}
                            className={`rounded-full border px-2.5 py-1 text-xs transition ${
                              active
                                ? 'border-[#0e385f] bg-[#0e385f] text-white'
                                : 'border-gray-200 text-gray-600 hover:border-gray-400'
                            }`}
                          >
                            MCP · {srv.name}
                          </button>
                        );
                      })}
                      {tools.map((tl) => {
                        const active = toolIds.includes(tl.id);
                        return (
                          <button
                            key={tl.id}
                            type="button"
                            disabled={readOnly}
                            onClick={() => toggleId(toolIds, setToolIds, tl.id)}
                            className={`rounded-full border px-2.5 py-1 text-xs transition ${
                              active
                                ? 'border-[#0e385f] bg-[#0e385f] text-white'
                                : 'border-gray-200 text-gray-600 hover:border-gray-400'
                            }`}
                          >
                            {tl.name}
                          </button>
                        );
                      })}
                      {mcpServers.length === 0 && tools.length === 0 && (
                        <span className="text-xs text-gray-400">{isZh ? '暂无可用工具' : 'No tools'}</span>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Skills */}
              <div className="py-1.5">
                <button
                  type="button"
                  onClick={() => toggleSection('skills')}
                  className="flex w-full items-center justify-between rounded-xl px-1.5 py-1.5 text-left text-xs hover:bg-black/[0.025]"
                >
                  <span className="w-32 shrink-0 font-medium text-gray-700 dark:text-gray-300">
                    {isZh ? '技能' : 'Skills'}
                  </span>
                  <span className="flex-1 truncate text-gray-500">
                    {skillIds.length === 0
                      ? isZh
                        ? '无'
                        : 'None'
                      : skills
                          .filter((s) => skillIds.includes(s.id))
                          .map((s) => s.name)
                          .join(', ')}
                  </span>
                  {expanded.skills ? <ChevronDown className="size-3.5 text-gray-400" /> : <ChevronRight className="size-3.5 text-gray-400" />}
                </button>
                {expanded.skills && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5 px-1.5 pb-1.5">
                    {skills.length === 0 ? (
                      <span className="text-xs text-gray-400">{isZh ? '暂无技能' : 'No skills'}</span>
                    ) : (
                      skills.map((sk) => {
                        const active = skillIds.includes(sk.id);
                        return (
                          <button
                            key={sk.id}
                            type="button"
                            disabled={readOnly}
                            onClick={() => toggleId(skillIds, setSkillIds, sk.id)}
                            className={`rounded-full border px-2.5 py-1 text-xs transition ${
                              active
                                ? 'border-[#0e385f] bg-[#0e385f] text-white'
                                : 'border-gray-200 text-gray-600 hover:border-gray-400'
                            }`}
                          >
                            {sk.name}
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              {/* Filters */}
              {filterFunctions.length > 0 && (
                <div className="py-1.5">
                  <button
                    type="button"
                    onClick={() => toggleSection('filters')}
                    className="flex w-full items-center justify-between rounded-xl px-1.5 py-1.5 text-left text-xs hover:bg-black/[0.025]"
                  >
                    <span className="w-32 shrink-0 font-medium text-gray-700 dark:text-gray-300">
                      {isZh ? '过滤器 (Filters)' : 'Filters'}
                    </span>
                    <span className="flex-1 truncate text-gray-500">
                      {filterIds.length === 0 ? (isZh ? '无' : 'None') : `${filterIds.length}`}
                    </span>
                    {expanded.filters ? <ChevronDown className="size-3.5 text-gray-400" /> : <ChevronRight className="size-3.5 text-gray-400" />}
                  </button>
                  {expanded.filters && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5 px-1.5 pb-1.5">
                      {filterFunctions.map((f) => {
                        const active = filterIds.includes(f.id);
                        return (
                          <button
                            key={f.id}
                            type="button"
                            disabled={readOnly}
                            onClick={() => toggleId(filterIds, setFilterIds, f.id)}
                            className={`rounded-full border px-2.5 py-1 text-xs transition ${
                              active
                                ? 'border-[#0e385f] bg-[#0e385f] text-white'
                                : 'border-gray-200 text-gray-600 hover:border-gray-400'
                            }`}
                          >
                            {f.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Actions */}
              {actionFunctions.length > 0 && (
                <div className="py-1.5">
                  <button
                    type="button"
                    onClick={() => toggleSection('actions')}
                    className="flex w-full items-center justify-between rounded-xl px-1.5 py-1.5 text-left text-xs hover:bg-black/[0.025]"
                  >
                    <span className="w-32 shrink-0 font-medium text-gray-700 dark:text-gray-300">
                      {isZh ? '动作 (Actions)' : 'Actions'}
                    </span>
                    <span className="flex-1 truncate text-gray-500">
                      {actionIds.length === 0 ? (isZh ? '无' : 'None') : `${actionIds.length}`}
                    </span>
                    {expanded.actions ? <ChevronDown className="size-3.5 text-gray-400" /> : <ChevronRight className="size-3.5 text-gray-400" />}
                  </button>
                  {expanded.actions && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5 px-1.5 pb-1.5">
                      {actionFunctions.map((f) => {
                        const active = actionIds.includes(f.id);
                        return (
                          <button
                            key={f.id}
                            type="button"
                            disabled={readOnly}
                            onClick={() => toggleId(actionIds, setActionIds, f.id)}
                            className={`rounded-full border px-2.5 py-1 text-xs transition ${
                              active
                                ? 'border-[#0e385f] bg-[#0e385f] text-white'
                                : 'border-gray-200 text-gray-600 hover:border-gray-400'
                            }`}
                          >
                            {f.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* ADVANCED / MORE SETTINGS TAB */}
          <div className={modal && modalTab !== 'advanced' ? 'hidden' : 'space-y-3.5'}>
            {/* Tags + Prompt Suggestions */}
            <div className="divide-y divide-black/[0.05] rounded-2xl border border-black/[0.06] bg-white px-4 py-1 dark:divide-white/[0.05] dark:border-white/[0.07] dark:bg-[#1c1c1f]">
              <div className="flex flex-wrap items-center gap-2 py-3">
                <span className="w-32 shrink-0 text-xs font-medium text-gray-600 dark:text-gray-400">
                  {isZh ? '标签' : 'Tags'}
                </span>
                <div className="flex flex-1 flex-wrap items-center gap-1.5">
                  {tags.map((tg) => (
                    <span
                      key={tg}
                      className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-0.5 text-[11px] text-gray-700"
                    >
                      {tg}
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => setTags((p) => p.filter((x) => x !== tg))}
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
                      placeholder={isZh ? '添加标签并回车……' : 'Add tag...'}
                      className="min-w-[8rem] flex-1 bg-transparent text-xs text-gray-700 outline-none placeholder:text-gray-400"
                    />
                  )}
                </div>
              </div>

              <div className="py-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-medium text-gray-600 dark:text-gray-400">
                    {isZh ? '开场提示词建议' : 'Starter Prompt Suggestions'}
                  </span>
                  <span className="text-[11px] text-gray-400">
                    {suggestions.length === 0
                      ? isZh
                        ? '默认'
                        : 'Default'
                      : `${suggestions.length}`}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {suggestions.map((s, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-2 rounded-xl bg-gray-50 px-3 py-1.5 text-xs"
                    >
                      <span className="truncate">{s}</span>
                      {!readOnly && (
                        <button
                          type="button"
                          onClick={() => setSuggestions((p) => p.filter((_, i) => i !== idx))}
                          className="text-gray-400 hover:text-red-500"
                        >
                          <X className="size-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                  {!readOnly && (
                    <div className="flex items-center gap-2">
                      <input
                        value={newSuggestion}
                        onChange={(e) => setNewSuggestion(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (!newSuggestion.trim()) return;
                            setSuggestions((p) => [...p, newSuggestion.trim()]);
                            setNewSuggestion('');
                          }
                        }}
                        placeholder={isZh ? '输入开场提问建议...' : 'Add starter prompt...'}
                        className="h-8 flex-1 rounded-xl bg-gray-50 px-3 text-xs outline-none"
                      />
                      <SecondaryPillButton
                        type="button"
                        onClick={() => {
                          if (!newSuggestion.trim()) return;
                          setSuggestions((p) => [...p, newSuggestion.trim()]);
                          setNewSuggestion('');
                        }}
                      >
                        <Plus className="size-3" />
                        <span>{isZh ? '添加' : 'Add'}</span>
                      </SecondaryPillButton>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Capabilities + Built-in Tools + Subagents */}
            <div className="divide-y divide-black/[0.05] rounded-2xl border border-black/[0.06] bg-white px-4 py-1 dark:divide-white/[0.05] dark:border-white/[0.07] dark:bg-[#1c1c1f]">
              <div className="py-3">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-xs font-medium text-gray-600 dark:text-gray-400">
                    {isZh ? '功能特性' : 'Capabilities'}
                  </span>
                  <span className="text-[11px] text-gray-400">{capSummary}</span>
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {CAPABILITY_OPTIONS.map((cap) => (
                    <div
                      key={cap.key}
                      className="flex items-center justify-between rounded-xl bg-gray-50/80 px-3 py-2 text-xs"
                    >
                      <span className="text-gray-700">{isZh ? cap.zh : cap.en}</span>
                      <PillSwitch
                        checked={Boolean(capabilities[cap.key])}
                        onChange={(val) => {
                          if (!readOnly) setCapabilities((p) => ({ ...p, [cap.key]: val }));
                        }}
                      />
                    </div>
                  ))}
                </div>
              </div>

              {capabilities.builtin_tools && (
                <div className="py-3">
                  <div className="mb-2 text-xs font-medium text-gray-600 dark:text-gray-400">
                    {isZh ? '内置工具开关' : 'Built-in Tools'}
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    {BUILTIN_TOOL_OPTIONS.map((bt) => (
                      <div
                        key={bt.key}
                        className="flex items-center justify-between rounded-xl bg-gray-50/80 px-3 py-2 text-xs"
                      >
                        <span className="text-gray-700">{isZh ? bt.zh : bt.en}</span>
                        <PillSwitch
                          checked={Boolean(builtinTools[bt.key])}
                          onChange={(val) => {
                            if (!readOnly) setBuiltinTools((p) => ({ ...p, [bt.key]: val }));
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {capabilities.builtin_tools && builtinTools.subagents && (
                <div className="py-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-medium text-gray-600 dark:text-gray-400">
                      {isZh ? '可委派的子智能体 (Subagents)' : 'Subagent Models'}
                    </span>
                    <span className="text-[11px] text-gray-400">
                      {subagentModelIds.length === 0
                        ? isZh
                          ? '默认使用当前模型'
                          : 'Current model'
                        : `${subagentModelIds.length}`}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {baseModels
                      .filter((m) => m.id !== initialModel?.id)
                      .slice(0, 24)
                      .map((m) => {
                        const active = subagentModelIds.includes(m.id);
                        return (
                          <button
                            key={m.id}
                            type="button"
                            disabled={readOnly}
                            onClick={() => toggleId(subagentModelIds, setSubagentModelIds, m.id)}
                            className={`rounded-full border px-2.5 py-1 text-xs transition ${
                              active
                                ? 'border-[#0e385f] bg-[#0e385f] text-white'
                                : 'border-gray-200 text-gray-600 hover:border-gray-400'
                            }`}
                          >
                            {m.name}
                          </button>
                        );
                      })}
                  </div>
                </div>
              )}
            </div>

            {/* Advanced Generation Parameters */}
            <div className="rounded-2xl border border-black/[0.06] bg-white px-4 py-3.5 dark:border-white/[0.07] dark:bg-[#1c1c1f]">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-xs font-medium text-gray-600 dark:text-gray-400">
                  {isZh ? '高级生成参数 (Advanced Params)' : 'Advanced Params'}
                </span>
                <span className="text-[11px] text-gray-400">
                  {modifiedParamCount > 0
                    ? isZh
                      ? `已覆盖 ${modifiedParamCount} 项`
                      : `${modifiedParamCount} modified`
                    : isZh
                      ? '默认'
                      : 'Default'}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="text-gray-500">Temperature (0 – 2)</span>
                  <input
                    type="number"
                    step="0.05"
                    min="0"
                    max="2"
                    disabled={readOnly}
                    value={temperature}
                    onChange={(e) => setTemperature(e.target.value)}
                    placeholder="Default (0.7)"
                    className="h-8 w-full rounded-xl border border-black/[0.08] bg-gray-50/70 px-3 text-xs outline-none focus:border-[#0e385f]"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-gray-500">Top P (0 – 1)</span>
                  <input
                    type="number"
                    step="0.05"
                    min="0"
                    max="1"
                    disabled={readOnly}
                    value={topP}
                    onChange={(e) => setTopP(e.target.value)}
                    placeholder="Default (1.0)"
                    className="h-8 w-full rounded-xl border border-black/[0.08] bg-gray-50/70 px-3 text-xs outline-none focus:border-[#0e385f]"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-gray-500">Max Tokens</span>
                  <input
                    type="number"
                    step="128"
                    min="1"
                    disabled={readOnly}
                    value={maxTokens}
                    onChange={(e) => setMaxTokens(e.target.value)}
                    placeholder="Default"
                    className="h-8 w-full rounded-xl border border-black/[0.08] bg-gray-50/70 px-3 text-xs outline-none focus:border-[#0e385f]"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-gray-500">Seed</span>
                  <input
                    type="number"
                    step="1"
                    disabled={readOnly}
                    value={seed}
                    onChange={(e) => setSeed(e.target.value)}
                    placeholder="Random"
                    className="h-8 w-full rounded-xl border border-black/[0.08] bg-gray-50/70 px-3 text-xs outline-none focus:border-[#0e385f]"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-gray-500">Frequency Penalty (-2 – 2)</span>
                  <input
                    type="number"
                    step="0.1"
                    min="-2"
                    max="2"
                    disabled={readOnly}
                    value={freqPenalty}
                    onChange={(e) => setFreqPenalty(e.target.value)}
                    placeholder="0"
                    className="h-8 w-full rounded-xl border border-black/[0.08] bg-gray-50/70 px-3 text-xs outline-none focus:border-[#0e385f]"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-gray-500">Presence Penalty (-2 – 2)</span>
                  <input
                    type="number"
                    step="0.1"
                    min="-2"
                    max="2"
                    disabled={readOnly}
                    value={presPenalty}
                    onChange={(e) => setPresPenalty(e.target.value)}
                    placeholder="0"
                    className="h-8 w-full rounded-xl border border-black/[0.08] bg-gray-50/70 px-3 text-xs outline-none focus:border-[#0e385f]"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-gray-500">{isZh ? '停止词 (逗号分隔)' : 'Stop Sequences'}</span>
                  <input
                    type="text"
                    disabled={readOnly}
                    value={stopSeq}
                    onChange={(e) => setStopSeq(e.target.value)}
                    placeholder="e.g. ###, END"
                    className="h-8 w-full rounded-xl border border-black/[0.08] bg-gray-50/70 px-3 text-xs outline-none focus:border-[#0e385f]"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-gray-500">{isZh ? '函数调用模式' : 'Function Calling'}</span>
                  <select
                    disabled={readOnly}
                    value={functionCalling}
                    onChange={(e) => setFunctionCalling(e.target.value)}
                    className="h-8 w-full rounded-xl border border-black/[0.08] bg-gray-50/70 px-3 text-xs outline-none focus:border-[#0e385f]"
                  >
                    <option value="">{isZh ? '默认' : 'Default'}</option>
                    <option value="native">{isZh ? 'Native 原生工具调用' : 'Native'}</option>
                    <option value="default">{isZh ? 'Prompt 兼容模式' : 'Prompt fallback'}</option>
                  </select>
                </label>
              </div>
            </div>

            {/* JSON Preview */}
            <div className="rounded-2xl border border-black/[0.05] bg-white px-4 py-2.5 text-xs text-gray-500 dark:border-white/[0.07] dark:bg-[#1c1c1f]">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setShowJsonPreview((v) => !v)}
                  className="flex items-center gap-1.5 font-medium text-gray-500 hover:text-gray-900"
                >
                  <span>{isZh ? 'JSON 预览' : 'JSON Preview'}</span>
                  <span className="text-[11px] opacity-70">
                    {showJsonPreview ? (isZh ? '收起' : 'Hide') : isZh ? '展开' : 'Show'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(JSON.stringify(buildPayload(), null, 2));
                    toast.success(isZh ? '已复制 JSON' : 'Copied JSON');
                  }}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] hover:bg-black/[0.05] hover:text-gray-900"
                >
                  <Copy className="size-3" />
                  <span>{isZh ? '复制' : 'Copy'}</span>
                </button>
              </div>
              {showJsonPreview && (
                <pre className="mt-2 max-h-48 overflow-auto rounded-xl bg-gray-50 p-3 font-mono text-[11px] text-gray-700">
                  {JSON.stringify(buildPayload(), null, 2)}
                </pre>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Footer Save Bar */}
      {!readOnly && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-black/[0.06] bg-white px-5 py-3 dark:border-white/[0.07] dark:bg-[#1c1c1f]">
          <input
            value={commitMessage}
            onChange={(e) => setCommitMessage(e.target.value)}
            placeholder={isZh ? '可选：填写本次修订说明（记录到版本历史）' : 'Optional commit message...'}
            className="h-8 max-w-xs flex-1 rounded-full border border-black/[0.08] bg-gray-50/70 px-3.5 text-xs text-gray-700 outline-none focus:border-[#0e385f]"
          />
          <div className="flex items-center gap-2">
            <SecondaryPillButton type="button" onClick={requestClose}>
              {isZh ? '取消' : 'Cancel'}
            </SecondaryPillButton>
            <PrimaryPillButton type="submit" disabled={saving}>
              {saving
                ? isZh
                  ? '保存中...'
                  : 'Saving...'
                : isEdit
                  ? isZh
                    ? '保存并更新'
                    : 'Save & Update'
                  : isZh
                    ? '保存并创建'
                    : 'Save & Create'}
            </PrimaryPillButton>
          </div>
        </div>
      )}

      <AccessControlModal
        open={accessModalOpen}
        onClose={() => setAccessModalOpen(false)}
        title={isZh ? '智能体访问权限' : 'Agent Access Control'}
        accessGrants={accessGrants}
        onChange={setAccessGrants}
        share={canShare}
        sharePublic={canSharePublic}
        allowPublicWrite={false}
        isZh={isZh}
      />

      <DiffViewerModal
        open={diffOpen}
        title={isZh ? '系统提示词 · 对比修订' : 'System Prompt · Compare Revision'}
        beforeLabel={diffBeforeLabel}
        afterLabel={isZh ? '当前编辑器内容' : 'Current Draft'}
        beforeContent={diffBefore}
        afterContent={systemPrompt}
        allowEditDraft={diffEditable}
        isZh={isZh}
        onApply={(next) => setSystemPrompt(next)}
        onClose={() => setDiffOpen(false)}
      />

      <ConfirmDialog
        open={discardConfirmOpen}
        title={isZh ? '放弃未保存的更改？' : 'Discard unsaved changes?'}
        message={isZh ? '当前编辑内容尚未保存，关闭后修改将会丢失。' : 'Your unsaved changes will be lost.'}
        confirmLabel={isZh ? '放弃更改' : 'Discard'}
        isZh={isZh}
        onConfirm={() => {
          setDiscardConfirmOpen(false);
          onCancel();
        }}
        onCancel={() => setDiscardConfirmOpen(false)}
      />
    </form>
  );

  if (!modal) return content;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 backdrop-blur-[2px] sm:p-5"
      onClick={requestClose}
    >
      <div
        className="flex h-[min(86dvh,760px)] w-full max-w-[48rem] flex-col overflow-hidden rounded-[22px] bg-white shadow-[0_24px_64px_-12px_rgba(0,0,0,0.22)] ring-1 ring-black/[0.06] dark:bg-[#1c1c1f] dark:ring-white/[0.08]"
        onClick={(e) => e.stopPropagation()}
      >
        {content}
      </div>
    </div>
  );
}
