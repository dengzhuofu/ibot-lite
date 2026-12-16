import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Eye,
  EyeOff,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { notifyUpdated } from '@/utils/notify';
import {
  api,
  type ModelConnectionItem,
  type ModelGroupItem,
  type ModelItem,
} from '@/api/client';
import { Modal } from '@/components/ui/Modal';
import {
  PillSelect,
  PillSwitch,
  PrimaryPillButton,
  SecondaryPillButton,
  SettingRow,
  SettingSection,
} from '@/components/ui/SettingPrimitives';
import { ConfirmDialog } from '@/components/workspace/ConfirmDialog';
import { VisibilityBadge } from '@/components/workspace/VisibilityBadge';
import type { AdminSectionProps } from '@/components/settings/admin/AdminSystemTabs';
import { useChatStore } from '@/stores/chat';
import { useUiStore } from '@/stores/ui';

/* ============================================================================
 * 1. Admin -> Connections (OpenAI + Ollama, Edit, Verify, Prefix/Whitelist)
 * ========================================================================== */
export function AdminConnectionsTab() {
  const { locale } = useUiStore();
  const { loadWorkspaceMeta } = useChatStore();
  const isZh = locale === 'zh-CN';

  const [connections, setConnections] = useState<ModelConnectionItem[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ModelConnectionItem | null>(null);
  const [name, setName] = useState('');
  const [providerType, setProviderType] = useState<'openai' | 'ollama'>('openai');
  const [baseUrl, setBaseUrl] = useState('http://127.0.0.1:8080/v1');
  const [apiKey, setApiKey] = useState('');
  const [prefixId, setPrefixId] = useState('');
  const [modelWhitelist, setModelWhitelist] = useState('');
  const [headersJson, setHeadersJson] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ModelConnectionItem | null>(null);

  const load = async () => {
    setConnections(await api.listConnections());
  };

  useEffect(() => {
    void load();
  }, []);

  const openEditor = (conn: ModelConnectionItem | null) => {
    setEditing(conn);
    setName(conn?.name || '');
    setProviderType((conn?.provider_type === 'ollama' ? 'ollama' : 'openai'));
    setBaseUrl(conn?.base_url || 'http://127.0.0.1:8080/v1');
    setApiKey('');
    setPrefixId(conn?.config?.prefix_id || '');
    setModelWhitelist((conn?.config?.model_ids || []).join(', '));
    setHeadersJson(
      conn?.extra_headers && Object.keys(conn.extra_headers).length > 0
        ? JSON.stringify(conn.extra_headers, null, 2)
        : ''
    );
    setIsActive(conn?.is_active ?? true);
    setVerifyMsg(null);
    setModalOpen(true);
  };

  const parseHeaders = (): Record<string, string> | null => {
    if (!headersJson.trim()) return {};
    try {
      const parsed = JSON.parse(headersJson);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
      throw new Error('Must be JSON object');
    } catch {
      toast.error(isZh ? '自定义请求头必须是合法 JSON 对象' : 'Extra headers must be a JSON object');
      return null;
    }
  };

  const handleVerify = async () => {
    const hdrs = parseHeaders();
    if (hdrs === null) return;
    setVerifying(true);
    setVerifyMsg(null);
    try {
      const res = await api.verifyConnection({
        base_url: baseUrl.trim(),
        api_key: apiKey.trim(),
        provider_type: providerType,
        extra_headers: hdrs,
      });
      if (res.ok) {
        setVerifyMsg({
          ok: true,
          text: isZh ? `连接成功，发现 ${res.count} 个模型` : `Connected (${res.count} models)`,
        });
      } else {
        setVerifyMsg({ ok: false, text: res.error || 'Connection failed' });
      }
    } catch (err) {
      setVerifyMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setVerifying(false);
    }
  };

  const handleSave = async () => {
    if (!name.trim() || !baseUrl.trim()) {
      toast.error(isZh ? '请填写连接名称与地址' : 'Name and Base URL are required');
      return;
    }
    const hdrs = parseHeaders();
    if (hdrs === null) return;
    const configPayload = {
      prefix_id: prefixId.trim() || undefined,
      model_ids: modelWhitelist
        .split(/[,\n]/)
        .map((s) => s.trim())
        .filter(Boolean),
    };
    try {
      if (editing) {
        await api.updateConnection(editing.id, {
          name: name.trim(),
          base_url: baseUrl.trim(),
          api_key: apiKey.trim(),
          provider_type: providerType,
          extra_headers: hdrs,
          config: configPayload,
          is_active: isActive,
        });
      } else {
        await api.createConnection({
          name: name.trim(),
          base_url: baseUrl.trim(),
          api_key: apiKey.trim(),
          provider_type: providerType,
          extra_headers: hdrs,
          config: configPayload,
          is_active: isActive,
        });
      }
      setModalOpen(false);
      await load();
      await loadWorkspaceMeta();
      toast.success(isZh ? '连接已保存' : 'Connection saved');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-5">
      <SettingSection
        title={isZh ? '上游模型连接 (OpenAI / Ollama)' : 'Model Provider Connections'}
        description={
          isZh
            ? '支持 OpenAI、Azure OpenAI、LiteLLM、vLLM、Ollama 及企业内网模型网关'
            : 'Manage OpenAI-compatible and Ollama model providers'
        }
      >
        <div className="flex justify-end px-4 py-3">
          <PrimaryPillButton type="button" onClick={() => openEditor(null)}>
            <Plus className="size-3.5" />
            <span>{isZh ? '添加连接' : 'Add Connection'}</span>
          </PrimaryPillButton>
        </div>

        {connections.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-gray-400">
            {isZh ? '暂未配置模型连接' : 'No model connections configured'}
          </div>
        ) : (
          connections.map((c) => (
            <SettingRow
              key={c.id}
              label={`${c.name} (${c.provider_type.toUpperCase()})`}
              description={`${c.base_url} · ${c.cached_models.length} models · ${c.api_key_masked || 'no key'}${c.config?.prefix_id ? ` · prefix: ${c.config.prefix_id}` : ''}`}
            >
              <div className="flex items-center gap-1.5">
                <PillSwitch
                  checked={c.is_active}
                  onChange={async (active) => {
                    try {
                      await api.updateConnection(c.id, {
                        name: c.name,
                        base_url: c.base_url,
                        provider_type: c.provider_type,
                        extra_headers: c.extra_headers,
                        config: c.config,
                        is_active: active,
                      });
                      await load();
                      await loadWorkspaceMeta();
                      notifyUpdated(
                        isZh,
                        active
                          ? isZh
                            ? `已启用连接「${c.name}」`
                            : `Enabled "${c.name}"`
                          : isZh
                            ? `已停用连接「${c.name}」`
                            : `Disabled "${c.name}"`
                      );
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : String(err));
                    }
                  }}
                />
                <SecondaryPillButton
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await api.syncConnection(c.id);
                      toast.success(isZh ? `已同步 ${res.count} 个模型` : `Synced ${res.count} models`);
                      await load();
                      await loadWorkspaceMeta();
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : String(err));
                    }
                  }}
                >
                  <RefreshCw className="size-3" />
                  <span>{isZh ? '同步' : 'Sync'}</span>
                </SecondaryPillButton>
                <button
                  type="button"
                  onClick={() => openEditor(c)}
                  className="rounded-full p-1.5 text-gray-400 hover:bg-black/[0.05] hover:text-gray-700"
                >
                  <Pencil className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(c)}
                  className="rounded-full p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            </SettingRow>
          ))
        )}
      </SettingSection>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? (isZh ? '编辑模型连接' : 'Edit Connection') : isZh ? '添加模型连接' : 'Add Connection'}
        size="md"
      >
        <div className="space-y-3.5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-gray-500">{isZh ? '连接名称' : 'Name'}</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Internal vLLM"
                className="h-9 w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-gray-500">{isZh ? '协议类型' : 'Provider Type'}</label>
              <PillSelect
                value={providerType}
                onChange={(v) => setProviderType(v as 'openai' | 'ollama')}
                options={[
                  { value: 'openai', label: 'OpenAI Compatible (/v1)' },
                  { value: 'ollama', label: 'Ollama (/api/tags)' },
                ]}
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs text-gray-500">Base URL</label>
            <input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={providerType === 'ollama' ? 'http://127.0.0.1:11434' : 'https://api.openai.com/v1'}
              className="h-9 w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-gray-500">
              API Key {editing?.has_api_key ? (isZh ? '(留空保持原密钥)' : '(leave blank to keep)') : ''}
            </label>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="sk-..."
              className="h-9 w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-gray-500">
                {isZh ? '模型 ID 前缀 (可选)' : 'Prefix ID (optional)'}
              </label>
              <input
                value={prefixId}
                onChange={(e) => setPrefixId(e.target.value)}
                placeholder="e.g. azure"
                className="h-9 w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-gray-500">
                {isZh ? '模型白名单 (逗号分隔，留空全部)' : 'Model ID Whitelist'}
              </label>
              <input
                value={modelWhitelist}
                onChange={(e) => setModelWhitelist(e.target.value)}
                placeholder="gpt-4o, qwen2.5-72b"
                className="h-9 w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs text-gray-500">
              {isZh ? '自定义请求头 (JSON，可选)' : 'Extra Headers (JSON)'}
            </label>
            <textarea
              rows={2}
              value={headersJson}
              onChange={(e) => setHeadersJson(e.target.value)}
              placeholder='{"X-Custom-Header": "value"}'
              className="w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] p-2.5 font-mono text-xs outline-none"
            />
          </div>

          {verifyMsg && (
            <div
              className={`rounded-xl px-3 py-2 text-xs ${
                verifyMsg.ok
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'bg-red-500/10 text-red-600 dark:text-red-400'
              }`}
            >
              {verifyMsg.text}
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <SecondaryPillButton type="button" disabled={verifying} onClick={handleVerify}>
              <CheckCircle2 className="size-3.5" />
              <span>{verifying ? (isZh ? '测试中...' : 'Testing...') : isZh ? '验证连通性' : 'Verify'}</span>
            </SecondaryPillButton>
            <div className="flex items-center gap-2">
              <SecondaryPillButton type="button" onClick={() => setModalOpen(false)}>
                {isZh ? '取消' : 'Cancel'}
              </SecondaryPillButton>
              <PrimaryPillButton type="button" onClick={handleSave}>
                {isZh ? '保存连接' : 'Save'}
              </PrimaryPillButton>
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={isZh ? '删除模型连接？' : 'Delete Connection?'}
        description={deleteTarget?.name}
        confirmLabel={isZh ? '删除' : 'Delete'}
        danger
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          await api.deleteConnection(deleteTarget.id);
          setDeleteTarget(null);
          await load();
          await loadWorkspaceMeta();
          toast.success(isZh ? '连接已删除' : 'Connection deleted');
        }}
      />
    </div>
  );
}

/* ============================================================================
 * 2. Admin -> Models (Defaults Panel, Reorder, Visibility Filter, Batch Ops)
 * ========================================================================== */
export function AdminModelsTab({ section, onChange }: AdminSectionProps) {
  const { locale } = useUiStore();
  const { loadWorkspaceMeta } = useChatStore();
  const isZh = locale === 'zh-CN';

  const [models, setModels] = useState<ModelItem[]>([]);
  const [groups, setGroups] = useState<ModelGroupItem[]>([]);
  const [newGroupName, setNewGroupName] = useState('');
  const [query, setQuery] = useState('');
  const [visFilter, setVisFilter] = useState<'all' | 'public' | 'shared' | 'private'>('all');
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

  const defaultModels = Array.isArray(section.default_models)
    ? (section.default_models as string[])
    : [];
  const defaultPinned = Array.isArray(section.default_pinned_models)
    ? (section.default_pinned_models as string[])
    : [];

  const load = async () => {
    const [m, g] = await Promise.all([api.listModels(true), api.listModelGroups()]);
    m.sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    setModels(m);
    setGroups(g);
  };

  useEffect(() => {
    void load();
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return models.filter((m) => {
      if (q && !m.name.toLowerCase().includes(q) && !m.id.toLowerCase().includes(q)) return false;
      const grants = m.access_grants || [];
      const isPub = grants.some((g) => g.principal_id === '*');
      const isShared = !isPub && grants.length > 0;
      if (visFilter === 'public' && !isPub) return false;
      if (visFilter === 'shared' && !isShared) return false;
      if (visFilter === 'private' && (isPub || isShared)) return false;
      return true;
    });
  }, [models, query, visFilter]);

  const moveModel = async (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= models.length) return;
    const next = [...models];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    setModels(next);
    await api.reorderModels(next.map((m) => m.id));
    await loadWorkspaceMeta();
    notifyUpdated(isZh, isZh ? '模型顺序已更新' : 'Model order updated');
  };

  const toggleInList = (field: 'default_models' | 'default_pinned_models', id: string) => {
    const curr = field === 'default_models' ? defaultModels : defaultPinned;
    const next = curr.includes(id) ? curr.filter((x) => x !== id) : [...curr, id];
    onChange(field, next, true);
  };

  return (
    <div className="space-y-5">
      {/* Default Models & Default Pinned Models */}
      <SettingSection
        title={isZh ? '全站默认模型配置' : 'Default Models'}
        description={isZh ? '设置新对话默认选中的模型及侧边栏默认置顶模型' : 'Choose default selected and default pinned models for all users'}
      >
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
            <span>{isZh ? '已选默认模型：' : 'Default selected:'}</span>
            {defaultModels.length === 0 ? (
              <span className="text-gray-400">{isZh ? '自动' : 'Auto'}</span>
            ) : (
              defaultModels.map((id) => (
                <span
                  key={id}
                  className="inline-flex items-center gap-1 rounded-full bg-[#0e385f]/10 px-2.5 py-0.5 text-[11px] text-[#0e385f] dark:bg-[#2a689e]/20 dark:text-[#84bdf0]"
                >
                  {models.find((m) => m.id === id)?.name || id}
                </span>
              ))
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
            <span>{isZh ? '默认置顶模型：' : 'Default pinned:'}</span>
            {defaultPinned.length === 0 ? (
              <span className="text-gray-400">{isZh ? '无' : 'None'}</span>
            ) : (
              defaultPinned.map((id) => (
                <span
                  key={id}
                  className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2.5 py-0.5 text-[11px] text-amber-700 dark:text-amber-300"
                >
                  {models.find((m) => m.id === id)?.name || id}
                </span>
              ))
            )}
          </div>
        </div>
      </SettingSection>

      {/* Model Directory with Search, Visibility Filter, Batch Actions & Reorder */}
      <SettingSection title={isZh ? `模型列表与排序 (${models.length})` : `Models (${models.length})`}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-48 items-center gap-1.5 rounded-full bg-black/[0.045] px-3 dark:bg-white/[0.06]">
              <Search className="size-3.5 text-gray-400" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={isZh ? '搜索模型...' : 'Search models...'}
                className="w-full bg-transparent text-xs outline-none"
              />
            </div>
            <PillSelect
              value={visFilter}
              onChange={(v) => setVisFilter(v as typeof visFilter)}
              options={[
                { value: 'all', label: isZh ? '全部可见性' : 'All' },
                { value: 'public', label: isZh ? '公开' : 'Public' },
                { value: 'shared', label: isZh ? '共享' : 'Shared' },
                { value: 'private', label: isZh ? '私密' : 'Private' },
              ]}
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <SecondaryPillButton
              type="button"
              onClick={async () => {
                await api.setAllModelsVisibility(true);
                await load();
                await loadWorkspaceMeta();
                toast.success(isZh ? '已全部显示' : 'All models visible');
              }}
            >
              <Eye className="size-3" />
              <span>{isZh ? '全部显示' : 'Show All'}</span>
            </SecondaryPillButton>
            <SecondaryPillButton
              type="button"
              onClick={async () => {
                await api.setAllModelsVisibility(false);
                await load();
                await loadWorkspaceMeta();
                toast.success(isZh ? '已全部隐藏' : 'All models hidden');
              }}
            >
              <EyeOff className="size-3" />
              <span>{isZh ? '全部隐藏' : 'Hide All'}</span>
            </SecondaryPillButton>
            <SecondaryPillButton type="button" onClick={() => setResetConfirmOpen(true)}>
              <RotateCcw className="size-3" />
              <span>{isZh ? '重置' : 'Reset'}</span>
            </SecondaryPillButton>
          </div>
        </div>

        {filtered.map((m) => {
          const realIdx = models.findIndex((x) => x.id === m.id);
          const isDef = defaultModels.includes(m.id);
          const isPin = defaultPinned.includes(m.id);
          return (
            <div
              key={m.id}
              className="flex items-center justify-between gap-3 px-4 py-3 text-[13px]"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate font-normal text-gray-900 dark:text-white">{m.name}</span>
                  <VisibilityBadge accessGrants={m.access_grants || []} isZh={isZh} />
                </div>
                <div className="truncate text-[11px] text-gray-400">{m.id}</div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  title={isZh ? '设为默认模型' : 'Toggle default selected'}
                  onClick={() => toggleInList('default_models', m.id)}
                  className={`rounded-full px-2 py-0.5 text-[11px] transition ${
                    isDef
                      ? 'bg-[#0e385f] text-white dark:bg-[#2a689e]'
                      : 'bg-black/[0.045] text-gray-500 hover:text-gray-800 dark:bg-white/[0.07]'
                  }`}
                >
                  {isZh ? '默认' : 'Default'}
                </button>
                <button
                  type="button"
                  title={isZh ? '默认置顶' : 'Toggle default pinned'}
                  onClick={() => toggleInList('default_pinned_models', m.id)}
                  className={`rounded-full p-1.5 transition ${
                    isPin
                      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                      : 'text-gray-400 hover:bg-black/[0.05]'
                  }`}
                >
                  <Pin className="size-3.5" />
                </button>
                <button
                  type="button"
                  disabled={realIdx <= 0}
                  onClick={() => moveModel(realIdx, -1)}
                  className="rounded-full p-1 text-gray-400 hover:bg-black/[0.05] disabled:opacity-30"
                >
                  <ArrowUp className="size-3.5" />
                </button>
                <button
                  type="button"
                  disabled={realIdx >= models.length - 1}
                  onClick={() => moveModel(realIdx, 1)}
                  className="rounded-full p-1 text-gray-400 hover:bg-black/[0.05] disabled:opacity-30"
                >
                  <ArrowDown className="size-3.5" />
                </button>
                <PillSwitch
                  checked={m.is_active}
                  onChange={async (active) => {
                    try {
                      await api.upsertModel({ ...m, is_active: active });
                      await load();
                      await loadWorkspaceMeta();
                      notifyUpdated(
                        isZh,
                        active
                          ? isZh
                            ? `已启用模型「${m.name}」`
                            : `Enabled "${m.name}"`
                          : isZh
                            ? `已停用模型「${m.name}」`
                            : `Disabled "${m.name}"`
                      );
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : String(err));
                    }
                  }}
                />
              </div>
            </div>
          );
        })}
      </SettingSection>

      {/* Model Groups Quick Admin */}
      <SettingSection title={isZh ? '智能体分组' : 'Model Groups'}>
        <div className="flex items-center gap-2 p-4">
          <input
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            placeholder={isZh ? '新建智能体分组名称' : 'New model group name'}
            className="h-9 flex-1 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
          />
          <PrimaryPillButton
            type="button"
            onClick={async () => {
              if (!newGroupName.trim()) return;
              await api.createModelGroup({ name: newGroupName.trim() });
              setNewGroupName('');
              await load();
              await loadWorkspaceMeta();
            }}
          >
            {isZh ? '新建分组' : 'Add Group'}
          </PrimaryPillButton>
        </div>
        {groups.map((g) => (
          <SettingRow key={g.id} label={g.name} description={g.description}>
            <button
              type="button"
              onClick={async () => {
                await api.deleteModelGroup(g.id);
                await load();
                await loadWorkspaceMeta();
              }}
              className="rounded-full p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
            >
              <Trash2 className="size-3.5" />
            </button>
          </SettingRow>
        ))}
      </SettingSection>

      <ConfirmDialog
        open={resetConfirmOpen}
        title={isZh ? '重置所有模型显示与排序？' : 'Reset All Models?'}
        confirmLabel={isZh ? '确认重置' : 'Reset'}
        onClose={() => setResetConfirmOpen(false)}
        onConfirm={async () => {
          await api.resetAllModels();
          setResetConfirmOpen(false);
          await load();
          await loadWorkspaceMeta();
          toast.success(isZh ? '已重置所有模型状态' : 'All models reset');
        }}
      />
    </div>
  );
}

/* ============================================================================
 * 3. Admin -> Subagents
 * ========================================================================== */
export function AdminSubagentsTab({ section, onChange }: AdminSectionProps) {
  const { locale } = useUiStore();
  const isZh = locale === 'zh-CN';
  const numCls =
    'h-8 w-28 rounded-xl border border-black/[0.08] bg-transparent px-3 text-xs outline-none dark:border-white/[0.12]';

  return (
    <div className="space-y-5">
      <SettingSection
        title={isZh ? '子代理执行策略 (Sub-Agents)' : 'Sub-Agents Configuration'}
        description={isZh ? '控制多代理并发、后台执行及工具循环上限' : 'Configure concurrent sub-agent limits and default instructions'}
      >
        <SettingRow label={isZh ? '启用子代理能力' : 'Enable Sub-Agents'}>
          <PillSwitch
            checked={section.enabled !== false}
            onChange={(v) => onChange('enabled', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '最大并发子代理数' : 'Max Concurrent Sub-Agents'}>
          <input
            type="number"
            min={1}
            max={20}
            value={Number(section.max_concurrent || 3)}
            onChange={(e) => onChange('max_concurrent', Number(e.target.value) || 1)}
            className={numCls}
          />
        </SettingRow>
        <SettingRow label={isZh ? '启用后台异步子代理' : 'Enable Background Sub-Agents'}>
          <PillSwitch
            checked={section.enable_background !== false}
            onChange={(v) => onChange('enable_background', v)}
          />
        </SettingRow>
        <SettingRow label={isZh ? '最大后台子代理数' : 'Max Background Sub-Agents'}>
          <input
            type="number"
            min={1}
            max={20}
            value={Number(section.max_background || 2)}
            onChange={(e) => onChange('max_background', Number(e.target.value) || 1)}
            className={numCls}
          />
        </SettingRow>
        <SettingRow label={isZh ? '单子代理最大工具循环次数' : 'Max Tool Iterations'}>
          <input
            type="number"
            min={1}
            max={50}
            value={Number(section.max_iterations || 10)}
            onChange={(e) => onChange('max_iterations', Number(e.target.value) || 1)}
            className={numCls}
          />
        </SettingRow>
        <SettingRow label={isZh ? '单子代理最大输出字符数' : 'Max Output Characters'}>
          <input
            type="number"
            min={1000}
            value={Number(section.max_output_chars || 16000)}
            onChange={(e) => onChange('max_output_chars', Number(e.target.value) || 16000)}
            className={numCls}
          />
        </SettingRow>
        <div className="space-y-1.5 px-4 py-3.5">
          <div className="text-[13px] text-gray-900 dark:text-gray-100">
            {isZh ? '子代理默认系统提示词' : 'Default Sub-Agent System Prompt'}
          </div>
          <textarea
            rows={4}
            value={String(section.system_prompt || '')}
            onChange={(e) => onChange('system_prompt', e.target.value)}
            placeholder={isZh ? '你是企业子代理助手，负责专注完成被委派的子任务...' : 'You are a focused sub-agent...'}
            className="w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] p-2.5 text-xs outline-none"
          />
        </div>
      </SettingSection>
    </div>
  );
}
