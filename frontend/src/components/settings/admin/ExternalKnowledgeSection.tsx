import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  ExternalLink,
  Globe,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  api,
  type AccessGrant,
  type ExternalKnowledgeConnection,
  type ExternalKnowledgeProvider,
  type ExternalRetrievalTestResult,
  type KnowledgeBaseItem,
} from '@/api/client';
import { Modal } from '@/components/ui/Modal';
import {
  PillSwitch,
  PrimaryPillButton,
  SecondaryPillButton,
  SettingSection,
} from '@/components/ui/SettingPrimitives';
import { AccessControlPanel } from '@/components/workspace/AccessControlModal';
import { ConfirmDialog } from '@/components/workspace/ConfirmDialog';
import { VisibilityBadge } from '@/components/workspace/VisibilityBadge';
import { useUiStore } from '@/stores/ui';
import { notifyUpdated } from '@/utils/notify';

const PROVIDERS: {
  value: ExternalKnowledgeProvider;
  label: string;
  badgeCls: string;
  endpointHint: string;
}[] = [
  {
    value: 'qdrant',
    label: 'Qdrant',
    badgeCls: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
    endpointHint: 'http://127.0.0.1:6333',
  },
  {
    value: 'milvus',
    label: 'Milvus',
    badgeCls: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300',
    endpointHint: 'http://127.0.0.1:19530',
  },
  {
    value: 'pgvector',
    label: 'pgvector',
    badgeCls: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    endpointHint: 'postgresql://user:password@host:5432/db',
  },
  {
    value: 'custom_http',
    label: 'Custom HTTP',
    badgeCls: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
    endpointHint: 'https://rag.internal/api/v1/retrieve',
  },
];

function getProviderMeta(provider?: string) {
  const key = (provider || 'qdrant').toLowerCase();
  return PROVIDERS.find((p) => p.value === key) || PROVIDERS[0];
}

function getSchemaDefaults(provider: ExternalKnowledgeProvider) {
  if (provider === 'milvus') {
    return {
      contentField: 'data.text',
      vectorField: 'vector',
      metadataField: 'metadata',
      documentIdField: 'id',
      tableName: 'document_chunk',
      collectionField: 'collection_name',
      resultsPath: '',
      titleField: '',
      urlField: '',
    };
  }
  if (provider === 'pgvector') {
    return {
      contentField: 'text',
      vectorField: 'vector',
      metadataField: 'vmetadata',
      documentIdField: 'id',
      tableName: 'document_chunk',
      collectionField: 'collection_name',
      resultsPath: '',
      titleField: '',
      urlField: '',
    };
  }
  if (provider === 'custom_http') {
    return {
      contentField: 'content',
      vectorField: '',
      metadataField: 'metadata',
      documentIdField: 'document_id',
      tableName: 'document_chunk',
      collectionField: 'collection_name',
      resultsPath: '',
      titleField: 'title',
      urlField: 'url',
    };
  }
  return {
    contentField: 'payload.text',
    vectorField: '',
    metadataField: 'payload.metadata',
    documentIdField: 'id',
    tableName: 'document_chunk',
    collectionField: 'collection_name',
    resultsPath: '',
    titleField: '',
    urlField: '',
  };
}

interface SourceFormState {
  name: string;
  description: string;
  provider: ExternalKnowledgeProvider;
  endpoint: string;
  apiKey: string;
  timeout: number;
  dbName: string;
  sourceName: string;
  contentField: string;
  vectorField: string;
  metadataField: string;
  documentIdField: string;
  tableName: string;
  collectionField: string;
  resultsPath: string;
  titleField: string;
  urlField: string;
  testQuery: string;
}

function buildEmptyForm(provider: ExternalKnowledgeProvider = 'qdrant'): SourceFormState {
  return {
    name: '',
    description: '',
    provider,
    endpoint: '',
    apiKey: '',
    timeout: 30,
    dbName: '',
    sourceName: '',
    testQuery: '',
    ...getSchemaDefaults(provider),
  };
}

const fieldInputCls =
  'h-9 w-full rounded-xl bg-white px-3 text-xs text-gray-900 outline-none placeholder:text-gray-400 transition focus:bg-white dark:bg-white/[0.06] dark:text-gray-100 dark:placeholder:text-gray-500';

export function ExternalKnowledgeSection() {
  const { locale, setSettingsTab } = useUiStore();
  const isZh = locale === 'zh-CN';

  const [loading, setLoading] = useState(true);
  const [connections, setConnections] = useState<ExternalKnowledgeConnection[]>([]);
  const [items, setItems] = useState<KnowledgeBaseItem[]>([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<KnowledgeBaseItem | null>(null);
  const [editingConn, setEditingConn] = useState<ExternalKnowledgeConnection | null>(null);
  const [form, setForm] = useState<SourceFormState>(() => buildEmptyForm('qdrant'));
  const [accessGrants, setAccessGrants] = useState<AccessGrant[]>([]);
  const [mappingExpanded, setMappingExpanded] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ExternalRetrievalTestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [dirtySinceTest, setDirtySinceTest] = useState(false);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<KnowledgeBaseItem | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [connRes, kbRes] = await Promise.all([
        api.listExternalKnowledgeConnections().catch(() => ({ items: [], total: 0 })),
        api.listKnowledge('external').catch(() => []),
      ]);
      setConnections(connRes.items || []);
      setItems(kbRes || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const connMap = useMemo(
    () => new Map(connections.map((c) => [c.id, c])),
    [connections]
  );

  const connectionForItem = (item: KnowledgeBaseItem): ExternalKnowledgeConnection | undefined => {
    const cid =
      item.external_info?.connection_id ||
      (item.meta?.external as { connection_id?: string } | undefined)?.connection_id ||
      (item.external_config?.connection_id as string | undefined);
    return cid ? connMap.get(cid) : undefined;
  };

  const notifyKnowledgeChanged = () => {
    window.dispatchEvent(new CustomEvent('ibot:knowledge-changed'));
  };

  const updateField = <K extends keyof SourceFormState>(
    key: K,
    value: SourceFormState[K],
    invalidatesTest = true
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (invalidatesTest && (testResult || testError)) {
      setTestResult(null);
      setTestError(null);
      setDirtySinceTest(true);
    }
  };

  const switchProvider = (provider: ExternalKnowledgeProvider) => {
    setForm((prev) => ({
      ...prev,
      provider,
      ...getSchemaDefaults(provider),
    }));
    setTestResult(null);
    setTestError(null);
    setDirtySinceTest(false);
    setMappingExpanded(provider === 'pgvector' || provider === 'milvus');
  };

  const openCreateModal = () => {
    setEditingItem(null);
    setEditingConn(null);
    setForm(buildEmptyForm('qdrant'));
    setAccessGrants([]);
    setMappingExpanded(false);
    setTestResult(null);
    setTestError(null);
    setDirtySinceTest(false);
    setModalOpen(true);
  };

  const openEditModal = (item: KnowledgeBaseItem) => {
    const conn = connectionForItem(item);
    const provider = ((conn?.provider ||
      item.external_info?.provider ||
      'qdrant') as ExternalKnowledgeProvider);
    const defaults = getSchemaDefaults(provider);
    const src = item.external_info?.source;
    const srcCfg = src?.config || {};

    setEditingItem(item);
    setEditingConn(conn || null);
    setForm({
      name: item.name || '',
      description: item.description || '',
      provider,
      endpoint: conn?.endpoint || String(item.external_config?.endpoint || ''),
      apiKey: '',
      timeout: Number(conn?.config?.timeout || 30),
      dbName: String(conn?.config?.db_name || ''),
      sourceName: src?.name || '',
      contentField: srcCfg.content_field ?? defaults.contentField,
      vectorField: srcCfg.vector_field ?? defaults.vectorField,
      metadataField: srcCfg.metadata_field ?? defaults.metadataField,
      documentIdField: srcCfg.document_id_field ?? defaults.documentIdField,
      tableName: srcCfg.table_name ?? defaults.tableName,
      collectionField: srcCfg.collection_field ?? defaults.collectionField,
      resultsPath: srcCfg.results_path ?? defaults.resultsPath,
      titleField: srcCfg.title_field ?? defaults.titleField,
      urlField: srcCfg.url_field ?? defaults.urlField,
      testQuery: '',
    });
    setAccessGrants((item.access_grants || []).filter((g) => g.permission === 'read'));
    setMappingExpanded(false);
    setTestResult(null);
    setTestError(null);
    setDirtySinceTest(false);
    setModalOpen(true);
  };

  const buildConnectionPayload = () => {
    const authConfig: Record<string, string> | null =
      form.provider === 'pgvector'
        ? {}
        : form.apiKey.trim()
          ? { type: 'bearer', api_key: form.apiKey.trim() }
          : editingConn
            ? null
            : {};
    return {
      name: form.name.trim() || form.sourceName.trim() || 'External Knowledge Source',
      provider: form.provider,
      endpoint: form.endpoint.trim(),
      auth_config: authConfig,
      config: {
        timeout: Math.max(3, Math.min(120, Number(form.timeout) || 30)),
        ...(form.provider === 'milvus' && form.dbName.trim()
          ? { db_name: form.dbName.trim() }
          : {}),
      },
      capabilities: { retrieve: true },
      enabled: editingConn ? editingConn.enabled !== false : true,
    };
  };

  const buildSourcePayload = () => {
    const config: Record<string, string> = {};
    if (form.contentField.trim()) config.content_field = form.contentField.trim();
    if (form.vectorField.trim()) config.vector_field = form.vectorField.trim();
    if (form.metadataField.trim()) config.metadata_field = form.metadataField.trim();
    if (form.documentIdField.trim()) config.document_id_field = form.documentIdField.trim();
    if (form.provider === 'pgvector') {
      if (form.tableName.trim()) config.table_name = form.tableName.trim();
      if (form.collectionField.trim()) config.collection_field = form.collectionField.trim();
    }
    if (form.provider === 'custom_http') {
      if (form.resultsPath.trim()) config.results_path = form.resultsPath.trim();
      if (form.titleField.trim()) config.title_field = form.titleField.trim();
      if (form.urlField.trim()) config.url_field = form.urlField.trim();
    }
    return {
      type: form.provider === 'custom_http' ? 'endpoint' : 'collection',
      name: form.sourceName.trim(),
      config,
    };
  };

  const canRunTest = useMemo(() => {
    if (!form.endpoint.trim() || !form.testQuery.trim() || !form.contentField.trim()) return false;
    if (form.provider !== 'custom_http' && !form.sourceName.trim()) return false;
    if ((form.provider === 'milvus' || form.provider === 'pgvector') && !form.vectorField.trim()) {
      return false;
    }
    if (form.provider === 'pgvector' && (!form.tableName.trim() || !form.collectionField.trim())) {
      return false;
    }
    return true;
  }, [form]);

  const testPassed = Boolean(testResult && testResult.documents && testResult.documents.length > 0);
  const canSubmit = Boolean(form.name.trim() && canRunTest && testPassed && !saving);

  const handleRunTest = async () => {
    if (!canRunTest) {
      toast.error(
        isZh ? '请先完整填写接口地址、集合名称与测试问题' : 'Please fill endpoint, collection, and test query first.'
      );
      return;
    }
    setTesting(true);
    setTestResult(null);
    setTestError(null);
    setDirtySinceTest(false);
    try {
      const res = await api.testExternalKnowledgeSource({
        ...(editingConn?.id ? { connection_id: editingConn.id } : {}),
        connection: buildConnectionPayload(),
        source: buildSourcePayload(),
        query: form.testQuery.trim(),
        count: 5,
      });
      if (res.documents && res.documents.length > 0) {
        setTestResult(res);
        toast.success(
          isZh
            ? `连接验证成功 · 命中 ${res.documents.length} 条（${res.latency_ms}ms）`
            : `Verified · ${res.documents.length} hits (${res.latency_ms}ms)`
        );
      } else {
        setTestError(
          isZh
            ? '连接已通，但测试问题未召回任何文档，请检查 Collection 名称、字段映射或尝试其他关键词。'
            : 'Connected, but the test query returned no results. Check collection name, field mapping, or try another query.'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setTestError(msg);
      toast.error(msg);
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSaving(true);
    try {
      const readOnlyGrants = accessGrants.filter((g) => g.permission === 'read');
      if (editingItem) {
        await api.updateExternalKnowledgeSource(editingItem.id, {
          name: form.name.trim(),
          description: form.description.trim(),
          connection: buildConnectionPayload(),
          source: buildSourcePayload(),
          access_grants: readOnlyGrants,
          test_query: form.testQuery.trim(),
          test_count: 5,
        });
        notifyUpdated(isZh, isZh ? '外部知识源已更新' : 'External knowledge source updated');
      } else {
        await api.createExternalKnowledgeSource({
          name: form.name.trim(),
          description: form.description.trim(),
          connection: buildConnectionPayload(),
          source: buildSourcePayload(),
          access_grants: readOnlyGrants,
          test_query: form.testQuery.trim(),
          test_count: 5,
        });
        toast.success(
          isZh
            ? '外部知识源已创建，并同步挂载为工作空间只读知识库'
            : 'External knowledge source created and mounted as read-only knowledge base'
        );
      }
      setModalOpen(false);
      await refresh();
      notifyKnowledgeChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (item: KnowledgeBaseItem) => {
    const conn = connectionForItem(item);
    if (!conn) return;
    setTogglingId(item.id);
    try {
      const nextEnabled = !conn.enabled;
      await api.updateExternalKnowledgeConnection(conn.id, {
        name: conn.name,
        provider: conn.provider,
        endpoint: conn.endpoint,
        auth_config: null,
        config: conn.config || {},
        capabilities: conn.capabilities || { retrieve: true },
        enabled: nextEnabled,
      });
      await refresh();
      notifyKnowledgeChanged();
      notifyUpdated(
        isZh,
        nextEnabled
          ? isZh
            ? `已启用外部知识源「${item.name}」`
            : `Enabled "${item.name}"`
          : isZh
            ? `已停用外部知识源「${item.name}」`
            : `Disabled "${item.name}"`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setTogglingId(null);
    }
  };

  const currentProviderMeta = getProviderMeta(form.provider);

  return (
    <>
      <SettingSection
        title={isZh ? '外部知识库源 (External Knowledge)' : 'External Knowledge Sources'}
        description={
          isZh
            ? '接入外部向量库（Qdrant / Milvus / pgvector）或 HTTP 检索接口；验证通过后自动在工作空间生成只读知识库，供对话 # 引用与智能体绑定'
            : 'Connect external vector stores (Qdrant / Milvus / pgvector) or HTTP retrieval endpoints; verified sources appear as read-only knowledge bases in Workspace and Chat.'
        }
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="text-xs text-gray-500 dark:text-gray-400">
            {isZh
              ? `已连接 ${items.length} 个外部知识源 · 凭据仅在服务端安全存储`
              : `${items.length} connected source(s) · Credentials stored server-side only`}
          </div>
          <PrimaryPillButton type="button" onClick={openCreateModal}>
            <Plus className="size-3.5" />
            <span>{isZh ? '添加外部知识源' : 'Add Knowledge Source'}</span>
          </PrimaryPillButton>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 px-4 py-8 text-xs text-gray-400">
            <Loader2 className="size-4 animate-spin" />
            <span>{isZh ? '加载中...' : 'Loading...'}</span>
          </div>
        ) : items.length === 0 ? (
          <div className="px-5 py-7 text-center">
            <div className="mx-auto flex size-10 items-center justify-center rounded-2xl bg-black/[0.04] text-gray-400 dark:bg-white/[0.06]">
              <Database className="size-4.5" strokeWidth={1.6} />
            </div>
            <div className="mt-2.5 text-xs font-medium text-gray-700 dark:text-gray-200">
              {isZh ? '暂未接入外部知识库' : 'No external knowledge sources configured'}
            </div>
            <p className="mx-auto mt-1 max-w-md text-[11.5px] leading-relaxed text-gray-400 dark:text-gray-500">
              {isZh
                ? '添加前会先执行一次真实检索测试，确认网络连通、Embedding 维度与字段映射均正常后自动挂载为只读知识库。'
                : 'A live test query must pass before saving, ensuring network reachability, embedding compatibility, and field mapping.'}
            </p>
          </div>
        ) : (
          items.map((item) => {
            const conn = connectionForItem(item);
            const provider = item.external_info?.provider || conn?.provider || 'custom_http';
            const pMeta = getProviderMeta(provider);
            const enabled = conn ? conn.enabled !== false : item.external_info?.enabled !== false;
            const srcName = item.external_info?.source?.name;
            const health = conn?.health || item.external_info?.health;

            return (
              <div
                key={item.id}
                className={`flex items-center justify-between gap-3 px-4 py-3.5 transition-opacity ${
                  enabled ? '' : 'opacity-55'
                }`}
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-black/[0.04] text-gray-600 dark:bg-white/[0.07] dark:text-gray-300">
                    <Globe className="size-4" strokeWidth={1.7} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-[13px] font-medium text-gray-900 dark:text-gray-100">
                        {item.name}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${pMeta.badgeCls}`}
                      >
                        {pMeta.label}
                      </span>
                      <VisibilityBadge accessGrants={item.access_grants} isZh={isZh} />
                      {!enabled && (
                        <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-[10.5px] text-amber-700 dark:text-amber-300">
                          {isZh ? '已停用' : 'Disabled'}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-gray-500 dark:text-gray-400">
                      {srcName && <span className="font-mono text-[11px]">{srcName}</span>}
                      {conn?.endpoint && (
                        <span className="max-w-[260px] truncate">{conn.endpoint}</span>
                      )}
                      {health?.ok && typeof health.latency_ms === 'number' && (
                        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                          <span className="size-1.5 rounded-full bg-emerald-500" />
                          {health.latency_ms}ms
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <SecondaryPillButton type="button" onClick={() => openEditModal(item)}>
                    <Pencil className="size-3" />
                    <span>{isZh ? '配置' : 'Configure'}</span>
                  </SecondaryPillButton>
                  {conn && (
                    <PillSwitch
                      checked={enabled}
                      disabled={togglingId === item.id}
                      ariaLabel={enabled ? 'Disable source' : 'Enable source'}
                      onChange={() => void handleToggleEnabled(item)}
                    />
                  )}
                  <button
                    type="button"
                    title={isZh ? '删除' : 'Delete'}
                    onClick={() => setDeleteTarget(item)}
                    className="flex size-8 items-center justify-center rounded-full text-gray-400 transition hover:bg-red-500/10 hover:text-red-600"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </SettingSection>

      {/* Add / Edit External Knowledge Source Modal */}
      <Modal
        open={modalOpen}
        onClose={() => !saving && setModalOpen(false)}
        title={
          editingItem
            ? isZh
              ? '编辑外部知识源'
              : 'Edit External Knowledge Source'
            : isZh
              ? '接入外部知识源'
              : 'Connect External Knowledge Source'
        }
        subtitle={
          isZh
            ? '通过实时召回测试后将自动生成只读知识库，所有凭据仅存储于服务端'
            : 'Pass a live retrieval test to mount as a read-only knowledge base; credentials stay server-side.'
        }
        maxWidthClass="max-w-xl"
        footer={
          <div className="flex w-full items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                setModalOpen(false);
                setSettingsTab('admin:documents');
              }}
              className="text-left text-[11px] text-gray-500 transition hover:text-[#0e385f] dark:text-gray-400 dark:hover:text-[#84bdf0]"
            >
              {isZh
                ? '提示：向量检索需与当前 RAG Embedding 模型一致 →'
                : 'Vectors must match the configured RAG embedding model →'}
            </button>
            <div className="flex shrink-0 items-center gap-2">
              <SecondaryPillButton
                type="button"
                disabled={saving}
                onClick={() => setModalOpen(false)}
              >
                {isZh ? '取消' : 'Cancel'}
              </SecondaryPillButton>
              <PrimaryPillButton
                type="button"
                disabled={!canSubmit}
                onClick={() => void handleSubmit()}
              >
                {saving && <Loader2 className="size-3.5 animate-spin" />}
                <span>
                  {editingItem
                    ? isZh
                      ? '保存修改'
                      : 'Save Changes'
                    : isZh
                      ? '创建知识源'
                      : 'Create Source'}
                </span>
              </PrimaryPillButton>
            </div>
          </div>
        }
      >
        <div className="space-y-4 pb-1">
          {/* 1. Provider & Basic Info */}
          <div className="space-y-3 rounded-2xl bg-black/[0.025] p-4 dark:bg-white/[0.03]">
            <div>
              <div className="mb-1.5 text-[11.5px] font-medium text-gray-600 dark:text-gray-300">
                {isZh ? '数据源类型 (Provider)' : 'Provider'}
              </div>
              <div className="grid grid-cols-4 gap-1 rounded-xl bg-black/[0.045] p-1 dark:bg-white/[0.05]">
                {PROVIDERS.map((p) => {
                  const active = form.provider === p.value;
                  return (
                    <button
                      key={p.value}
                      type="button"
                      onClick={() => switchProvider(p.value)}
                      className={`rounded-lg py-1.5 text-xs font-medium transition ${
                        active
                          ? 'bg-white text-gray-900 shadow-2xs dark:bg-white/[0.14] dark:text-white'
                          : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-[11.5px] text-gray-500 dark:text-gray-400">
                  {isZh ? '知识库名称 *' : 'Knowledge Name *'}
                </span>
                <input
                  value={form.name}
                  onChange={(e) => updateField('name', e.target.value, false)}
                  placeholder={isZh ? '如：公司制度外部知识库' : 'e.g. Company Policy KB'}
                  className={fieldInputCls}
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11.5px] text-gray-500 dark:text-gray-400">
                  {isZh ? '简要说明' : 'Description'}
                </span>
                <input
                  value={form.description}
                  onChange={(e) => updateField('description', e.target.value, false)}
                  placeholder={isZh ? '用于说明覆盖内容与适用场景（可选）' : 'Optional description'}
                  className={fieldInputCls}
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-[11.5px] text-gray-500 dark:text-gray-400">
                {isZh ? '服务地址 (Endpoint) *' : 'Endpoint *'}
              </span>
              <input
                value={form.endpoint}
                onChange={(e) => updateField('endpoint', e.target.value)}
                placeholder={currentProviderMeta.endpointHint}
                className={`${fieldInputCls} font-mono`}
              />
            </label>

            <div
              className={`grid gap-3 ${
                form.provider === 'pgvector' ? 'sm:grid-cols-1' : 'sm:grid-cols-[1fr_110px]'
              }`}
            >
              {form.provider !== 'pgvector' && (
                <label className="block space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[11.5px] text-gray-500 dark:text-gray-400">
                      API Key / Token
                    </span>
                    {editingConn?.auth_configured && !form.apiKey && (
                      <span className="inline-flex items-center gap-1 text-[10.5px] text-emerald-600 dark:text-emerald-400">
                        <KeyRound className="size-3" />
                        {isZh ? '已配置 · 留空保持不变' : 'Saved · leave blank to keep'}
                      </span>
                    )}
                  </div>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={form.apiKey}
                    onChange={(e) => updateField('apiKey', e.target.value)}
                    placeholder={
                      editingConn?.auth_configured
                        ? isZh
                          ? '••••••••（留空保留原密钥）'
                          : '•••••••• (unchanged)'
                        : isZh
                          ? 'Bearer Token 或 API Key（可选）'
                          : 'API Key / Bearer Token (optional)'
                    }
                    className={fieldInputCls}
                  />
                </label>
              )}

              <label className="block space-y-1">
                <span className="text-[11.5px] text-gray-500 dark:text-gray-400">
                  {isZh ? '超时 (秒)' : 'Timeout (s)'}
                </span>
                <input
                  type="number"
                  min={3}
                  max={120}
                  value={form.timeout}
                  onChange={(e) => updateField('timeout', Number(e.target.value) || 30)}
                  className={fieldInputCls}
                />
              </label>
            </div>

            {form.provider === 'milvus' && (
              <label className="block space-y-1">
                <span className="text-[11.5px] text-gray-500 dark:text-gray-400">
                  {isZh ? 'Database（可选）' : 'Database (Optional)'}
                </span>
                <input
                  value={form.dbName}
                  onChange={(e) => updateField('dbName', e.target.value)}
                  placeholder="default"
                  className={fieldInputCls}
                />
              </label>
            )}
          </div>

          {/* 2. Collection & Schema Mapping */}
          <div className="space-y-3 rounded-2xl bg-black/[0.025] p-4 dark:bg-white/[0.03]">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={`block space-y-1 ${form.provider !== 'pgvector' ? 'sm:col-span-2' : ''}`}>
                <span className="text-[11.5px] text-gray-500 dark:text-gray-400">
                  {form.provider === 'custom_http'
                    ? isZh
                      ? '集合 / Dataset ID（可选）'
                      : 'Collection / Dataset ID (Optional)'
                    : isZh
                      ? 'Collection 名称 *'
                      : 'Collection Name *'}
                </span>
                <input
                  value={form.sourceName}
                  onChange={(e) => updateField('sourceName', e.target.value)}
                  placeholder={form.provider === 'custom_http' ? 'dataset-id' : 'topform-demo'}
                  className={`${fieldInputCls} font-mono`}
                />
              </label>

              {form.provider === 'pgvector' && (
                <label className="block space-y-1">
                  <span className="text-[11.5px] text-gray-500 dark:text-gray-400">
                    {isZh ? '数据表名 (Table) *' : 'Table Name *'}
                  </span>
                  <input
                    value={form.tableName}
                    onChange={(e) => updateField('tableName', e.target.value)}
                    placeholder="document_chunk"
                    className={`${fieldInputCls} font-mono`}
                  />
                </label>
              )}
            </div>

            {form.provider === 'pgvector' && (
              <label className="block space-y-1">
                <span className="text-[11.5px] text-gray-500 dark:text-gray-400">
                  {isZh ? '集合列名 (Collection Field) *' : 'Collection Field *'}
                </span>
                <input
                  value={form.collectionField}
                  onChange={(e) => updateField('collectionField', e.target.value)}
                  placeholder="collection_name"
                  className={`${fieldInputCls} font-mono`}
                />
              </label>
            )}

            <div className="flex items-center justify-between pt-0.5">
              <button
                type="button"
                onClick={() => setMappingExpanded((v) => !v)}
                className="inline-flex items-center gap-1 text-xs text-gray-600 transition hover:text-gray-900 dark:text-gray-300 dark:hover:text-white"
              >
                {mappingExpanded ? (
                  <ChevronDown className="size-3.5" />
                ) : (
                  <ChevronRight className="size-3.5" />
                )}
                <span>
                  {isZh
                    ? '字段映射配置（已按 Provider 自动预填）'
                    : 'Field Mapping (Auto-filled by provider)'}
                </span>
              </button>
              {mappingExpanded && (
                <button
                  type="button"
                  onClick={() => {
                    setForm((prev) => ({ ...prev, ...getSchemaDefaults(prev.provider) }));
                    setTestResult(null);
                    setTestError(null);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] text-gray-400 transition hover:text-gray-700 dark:hover:text-gray-200"
                >
                  <RotateCcw className="size-3" />
                  <span>{isZh ? '恢复默认' : 'Reset defaults'}</span>
                </button>
              )}
            </div>

            {mappingExpanded && (
              <div className="grid gap-3 pt-1 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-[11px] text-gray-500">Content Field *</span>
                  <input
                    value={form.contentField}
                    onChange={(e) => updateField('contentField', e.target.value)}
                    placeholder="payload.text"
                    className={`${fieldInputCls} font-mono`}
                  />
                </label>

                {form.provider !== 'custom_http' ? (
                  <label className="block space-y-1">
                    <span className="text-[11px] text-gray-500">
                      Vector Field {form.provider === 'qdrant' ? (isZh ? '(可选)' : '(Optional)') : '*'}
                    </span>
                    <input
                      value={form.vectorField}
                      onChange={(e) => updateField('vectorField', e.target.value)}
                      placeholder={form.provider === 'qdrant' ? 'Default' : 'vector'}
                      className={`${fieldInputCls} font-mono`}
                    />
                  </label>
                ) : (
                  <label className="block space-y-1">
                    <span className="text-[11px] text-gray-500">
                      Results Path {isZh ? '(留空自动识别)' : '(Auto-detect if blank)'}
                    </span>
                    <input
                      value={form.resultsPath}
                      onChange={(e) => updateField('resultsPath', e.target.value)}
                      placeholder="results / data.chunks"
                      className={`${fieldInputCls} font-mono`}
                    />
                  </label>
                )}

                <label className="block space-y-1">
                  <span className="text-[11px] text-gray-500">Metadata Field</span>
                  <input
                    value={form.metadataField}
                    onChange={(e) => updateField('metadataField', e.target.value)}
                    placeholder="payload.metadata"
                    className={`${fieldInputCls} font-mono`}
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] text-gray-500">Document ID Field</span>
                  <input
                    value={form.documentIdField}
                    onChange={(e) => updateField('documentIdField', e.target.value)}
                    placeholder="id"
                    className={`${fieldInputCls} font-mono`}
                  />
                </label>

                {form.provider === 'custom_http' && (
                  <>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-gray-500">Title Field</span>
                      <input
                        value={form.titleField}
                        onChange={(e) => updateField('titleField', e.target.value)}
                        placeholder="title"
                        className={`${fieldInputCls} font-mono`}
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-gray-500">URL Field</span>
                      <input
                        value={form.urlField}
                        onChange={(e) => updateField('urlField', e.target.value)}
                        placeholder="url"
                        className={`${fieldInputCls} font-mono`}
                      />
                    </label>
                  </>
                )}
              </div>
            )}
          </div>

          {/* 3. Live Connectivity & Retrieval Verification */}
          <div className="space-y-2.5 rounded-2xl bg-black/[0.025] p-4 dark:bg-white/[0.03]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-gray-700 dark:text-gray-200">
                {isZh ? '连通性与召回验证 *' : 'Live Retrieval Verification *'}
              </span>
              {testPassed ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="size-3" />
                  {isZh
                    ? `验证通过 · ${testResult?.documents.length} 条 · ${testResult?.latency_ms}ms`
                    : `Verified · ${testResult?.documents.length} hits · ${testResult?.latency_ms}ms`}
                </span>
              ) : dirtySinceTest ? (
                <span className="text-[11px] text-amber-600 dark:text-amber-400">
                  {isZh ? '配置已改动，请重新验证' : 'Config changed — re-test required'}
                </span>
              ) : (
                <span className="text-[11px] text-gray-400">
                  {isZh ? '测试命中后方可保存' : 'Must pass before saving'}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-gray-400" />
                <input
                  value={form.testQuery}
                  onChange={(e) => updateField('testQuery', e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleRunTest();
                    }
                  }}
                  placeholder={
                    isZh ? '输入一句测试问题（例如：差旅报销标准 / hotel allowance）' : 'Enter a test question...'
                  }
                  className="h-9 w-full rounded-xl bg-white pl-8.5 pr-3 text-xs text-gray-900 outline-none placeholder:text-gray-400 dark:bg-white/[0.06] dark:text-gray-100"
                />
              </div>
              <SecondaryPillButton
                type="button"
                disabled={testing || !canRunTest}
                onClick={() => void handleRunTest()}
              >
                {testing ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="size-3.5" />
                )}
                <span>{testing ? (isZh ? '测试中...' : 'Testing...') : isZh ? '测试召回' : 'Verify'}</span>
              </SecondaryPillButton>
            </div>

            {testError && (
              <div className="flex items-start gap-2 rounded-xl bg-red-500/8 px-3 py-2.5 text-xs text-red-600 dark:text-red-400">
                <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                <span className="break-words leading-relaxed">{testError}</span>
              </div>
            )}

            {testPassed && testResult && (
              <div className="divide-y divide-black/[0.05] rounded-xl bg-white dark:divide-white/[0.06] dark:bg-white/[0.04]">
                {(testResult.hits || []).slice(0, 3).map((hit, idx) => (
                  <div key={idx} className="px-3 py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5 font-medium text-gray-800 dark:text-gray-100">
                        <span className="text-[10.5px] text-gray-400">#{idx + 1}</span>
                        <span className="truncate">{hit.source || hit.filename}</span>
                        {hit.url && (
                          <a
                            href={hit.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-sky-600 hover:underline dark:text-sky-400"
                          >
                            <ExternalLink className="size-3" />
                          </a>
                        )}
                      </div>
                      {hit.distance !== null && hit.distance !== undefined && (
                        <span className="shrink-0 font-mono text-[10.5px] text-gray-400">
                          {Number(hit.distance).toFixed(3)}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-gray-500 dark:text-gray-400">
                      {hit.content}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 4. Read-Only Access Control */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-700 dark:text-gray-200">
                <ShieldCheck className="size-3.5 text-[#0e385f] dark:text-[#84bdf0]" />
                <span>{isZh ? '访问权限（仅只读）' : 'Access Control (Read-Only)'}</span>
              </span>
              <span className="text-[11px] text-gray-400">
                {isZh ? '授权成员仅可检索引用' : 'Authorized users can query only'}
              </span>
            </div>
            <AccessControlPanel
              accessGrants={accessGrants}
              onChange={setAccessGrants}
              isZh={isZh}
              allowWriteRole={false}
              allowPublicWrite={false}
              share={true}
              sharePublic={true}
            />
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={isZh ? '删除外部知识源？' : 'Delete External Knowledge Source?'}
        message={
          isZh
            ? `确定移除外部知识库「${deleteTarget?.name || ''}」？不会影响外部原始数据，但所有引用该知识库的智能体与对话将无法继续检索它。`
            : `Remove "${deleteTarget?.name || ''}"? Source data on the remote server will not be affected.`
        }
        confirmLabel={isZh ? '确认删除' : 'Delete'}
        danger
        isZh={isZh}
        onCancel={() => setDeleteTarget(null)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          try {
            await api.deleteKnowledge(deleteTarget.id);
            toast.success(isZh ? '外部知识源已移除' : 'External knowledge source deleted');
            setDeleteTarget(null);
            await refresh();
            notifyKnowledgeChanged();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
          }
        }}
      />
    </>
  );
}
