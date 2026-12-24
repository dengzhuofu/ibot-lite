import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Cloud,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileText,
  Folder,
  Globe,
  LayoutGrid,
  Link2,
  List,
  Minus,
  MoreHorizontal,
  Pencil,
  Pin,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  User as UserIcon,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { notifyUpdated } from '@/utils/notify';
import {
  api,
  type AccessGrant,
  type FunctionItem,
  type KnowledgeBaseItem,
  type KnowledgeDetail,
  type McpServerItem,
  type ModelGroupItem,
  type ModelItem,
  type PromptItem,
  type SkillItem,
  type ToolItem,
  type WebAppGroupItem,
  type WebAppItem,
} from '@/api/client';
import { EmptyState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';
import { WorkspaceGridSkeleton } from '@/components/ui/Skeletons';
import {
  PillSelect,
  PillSwitch,
  PrimaryPillButton,
  SecondaryPillButton,
} from '@/components/ui/SettingPrimitives';
import {
  AccessControlModal,
  AccessControlPanel,
} from '@/components/workspace/AccessControlModal';
import { AgentEditor } from '@/components/workspace/AgentEditor';
import { AppsSection } from '@/components/workspace/AppsSection';
import { ConfirmDialog } from '@/components/workspace/ConfirmDialog';
import { KnowledgeDetailView } from '@/components/workspace/KnowledgeDetailView';
import { ModelGroupsPanel, UNGROUPED_ID } from '@/components/workspace/ModelGroupsPanel';
import { PromptEditorModal } from '@/components/workspace/PromptEditorModal';
import { SkillEditor } from '@/components/workspace/SkillEditor';
import { SplitCreateButton } from '@/components/workspace/SplitCreateButton';
import { TagSelector } from '@/components/workspace/TagSelector';
import { ToolEditor } from '@/components/workspace/ToolEditor';
import { ValvesModal } from '@/components/workspace/ValvesModal';
import { VisibilityBadge } from '@/components/workspace/VisibilityBadge';
import { useAuthStore } from '@/stores/auth';
import { useChatStore } from '@/stores/chat';
import { useUiStore } from '@/stores/ui';

type WorkspaceTab = 'models' | 'knowledge' | 'prompts' | 'skills' | 'apps' | 'tools';
type ViewFilter = 'all' | 'created' | 'shared';
type SortKey = 'updated_at' | 'name';

function formatRelativeTime(epochSec: number | undefined, isZh: boolean): string {
  if (!epochSec) return isZh ? '刚刚' : 'just now';
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - epochSec);
  if (diff < 60) return isZh ? '刚刚' : 'just now';
  if (diff < 3600) return isZh ? `${Math.floor(diff / 60)} 分钟前` : `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return isZh ? `${Math.floor(diff / 3600)} 小时前` : `${Math.floor(diff / 3600)}h ago`;
  const days = Math.floor(diff / 86400);
  if (days < 30) return isZh ? `${days} 天前` : `${days}d ago`;
  return isZh ? `${Math.floor(days / 30)} 个月前` : `${Math.floor(days / 30)}mo ago`;
}

function downloadJson(data: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function WorkspacePage() {
  const { tab: routeTab } = useParams<{ tab?: string }>();
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const { loadWorkspaceMeta, newChat, setSelectedModelId } = useChatStore();
  const { locale, openSettings } = useUiStore();
  const isZh = locale === 'zh-CN';
  const isAdmin = user?.role === 'admin';
  const workspacePerms = user?.permissions?.workspace || {};
  const sharingPerms = user?.permissions?.sharing || {};

  const canAccessTab = (key: WorkspaceTab) => isAdmin || workspacePerms[key] !== false;
  const canShareResource = (key: 'models' | 'knowledge' | 'prompts' | 'skills' | 'apps' | 'tools') =>
    isAdmin || Boolean(sharingPerms[key]);
  const canSharePublicResource = (
    key: 'models' | 'knowledge' | 'prompts' | 'skills' | 'apps' | 'tools'
  ) => isAdmin || Boolean(sharingPerms[`public_${key}`]);

  const normalizedRoute = routeTab === 'mcp' ? 'tools' : routeTab;
  const tab: WorkspaceTab = (
    ['models', 'knowledge', 'prompts', 'skills', 'apps', 'tools'].includes(normalizedRoute || '')
      ? normalizedRoute
      : 'models'
  ) as WorkspaceTab;

  // Data catalogs
  const [models, setModels] = useState<ModelItem[]>([]);
  const [modelGroups, setModelGroups] = useState<ModelGroupItem[]>([]);
  const [knowledgeBases, setKnowledgeBases] = useState<KnowledgeBaseItem[]>([]);
  const [prompts, setPrompts] = useState<PromptItem[]>([]);
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [webApps, setWebApps] = useState<WebAppItem[]>([]);
  const [webAppGroups, setWebAppGroups] = useState<WebAppGroupItem[]>([]);
  const [tools, setTools] = useState<ToolItem[]>([]);
  const [functions, setFunctions] = useState<FunctionItem[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServerItem[]>([]);
  const [appCreateModalOpen, setAppCreateModalOpen] = useState(false);

  // Unified ConfirmDialog for deletes
  const [confirmDelete, setConfirmDelete] = useState<{
    title: string;
    message: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  // URL import modal for Skills / Tools
  const [urlImportModal, setUrlImportModal] = useState<'skill' | 'tool' | null>(null);
  const [importUrlValue, setImportUrlValue] = useState('');
  const [importingUrl, setImportingUrl] = useState(false);

  // Valves modal for custom tools
  const [valvesTarget, setValvesTarget] = useState<{ id: string; name: string } | null>(null);

  // Tag filters (Models & Prompts)
  const [selectedModelTag, setSelectedModelTag] = useState('');
  const [selectedPromptTag, setSelectedPromptTag] = useState('');

  // Unified Sharing & Permissions modal target across all workspace resources
  const [resourceAccessTarget, setResourceAccessTarget] = useState<{
    kind: 'model' | 'knowledge' | 'prompt' | 'skill' | 'tool' | 'mcp';
    id: string;
    name: string;
    grants: AccessGrant[];
    allowWriteRole?: boolean;
    allowPublicWrite?: boolean;
  } | null>(null);

  // Shared toolbar state
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [viewFilter, setViewFilter] = useState<ViewFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('updated_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  // Toolbar popovers
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);

  // Models-specific state
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [draggingModelId, setDraggingModelId] = useState<string | null>(null);
  const [assignGroupCardId, setAssignGroupCardId] = useState<string | null>(null);
  const [cardMenuId, setCardMenuId] = useState<string | null>(null);
  const [agentEditorState, setAgentEditorState] = useState<{
    open: boolean;
    model: ModelItem | null;
  }>({ open: false, model: null });
  const importModelsRef = useRef<HTMLInputElement | null>(null);

  // Knowledge-specific state
  const [kbSourceFilter, setKbSourceFilter] = useState<'all' | 'local' | 'external'>('all');
  const [selectedKb, setSelectedKb] = useState<KnowledgeDetail | null>(null);
  const [kbModalOpen, setKbModalOpen] = useState(false);
  const [kbAdvancedOpen, setKbAdvancedOpen] = useState(false);
  const [kbName, setKbName] = useState('');
  const [kbDesc, setKbDesc] = useState('');
  const [kbVectorDb, setKbVectorDb] = useState<'pgvector' | 'chroma' | 'milvus' | 'qdrant'>('pgvector');
  const [kbChunkSize, setKbChunkSize] = useState(1000);
  const [kbChunkOverlap, setKbChunkOverlap] = useState(150);
  const [kbMaxFiles, setKbMaxFiles] = useState('');
  const [kbMaxSizeMb, setKbMaxSizeMb] = useState('');
  const [kbGrants, setKbGrants] = useState<AccessGrant[]>([]);

  // Prompts-specific state
  const [promptStatusFilter, setPromptStatusFilter] = useState<'all' | 'enabled' | 'disabled'>('all');
  const [promptModalOpen, setPromptModalOpen] = useState(false);
  const [editingPrompt, setEditingPrompt] = useState<PromptItem | null>(null);
  const importPromptsRef = useRef<HTMLInputElement | null>(null);

  // Skills-specific state
  const [skillStatusFilter, setSkillStatusFilter] = useState<'all' | 'enabled' | 'disabled'>('all');
  const [skillEditorState, setSkillEditorState] = useState<{
    open: boolean;
    skill: SkillItem | null;
  }>({ open: false, skill: null });
  const importSkillsRef = useRef<HTMLInputElement | null>(null);
  const importSkillBundleRef = useRef<HTMLInputElement | null>(null);

  // Tools + MCP unified state
  const [toolSourceFilter, setToolSourceFilter] = useState<'all' | 'custom' | 'mcp'>('all');
  const [toolTypePickerOpen, setToolTypePickerOpen] = useState(false);
  const [toolEditorState, setToolEditorState] = useState<{
    open: boolean;
    tool: ToolItem | null;
  }>({ open: false, tool: null });
  const [mcpModalOpen, setMcpModalOpen] = useState(false);
  const [editingMcp, setEditingMcp] = useState<McpServerItem | null>(null);
  const [mcpName, setMcpName] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');
  const [mcpAuthType, setMcpAuthType] = useState<'none' | 'bearer' | 'custom_header' | 'session'>('bearer');
  const [mcpToken, setMcpToken] = useState('');
  const [mcpHeaders, setMcpHeaders] = useState<{ key: string; value: string }[]>([]);
  const [mcpRequireApproval, setMcpRequireApproval] = useState(false);
  const [mcpTesting, setMcpTesting] = useState(false);
  const [mcpTestResult, setMcpTestResult] = useState<string | null>(null);
  const [expandedMcpId, setExpandedMcpId] = useState<string | null>(null);
  const [mcpInvokeTarget, setMcpInvokeTarget] = useState<{
    serverId: string;
    serverName: string;
    toolName: string;
    schema?: Record<string, unknown>;
  } | null>(null);
  const [mcpInvokeArgs, setMcpInvokeArgs] = useState('{}');
  const [mcpInvokeOutput, setMcpInvokeOutput] = useState('');
  const [mcpInvoking, setMcpInvoking] = useState(false);
  const importToolsRef = useRef<HTMLInputElement | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);

  const loadAll = async () => {
    try {
      const [m, mg, k, p, s, wa, wag, tl, fn, mc] = await Promise.all([
        api.listModels(true).catch(() => []),
        api.listModelGroups().catch(() => []),
        api.listKnowledge().catch(() => []),
        api.listPrompts().catch(() => []),
        api.listSkills().catch(() => []),
        api.listWebApps().catch(() => []),
        api.listWebAppGroups().catch(() => []),
        api.listTools().catch(() => []),
        api.listFunctions().catch(() => []),
        api.listMcpServers().catch(() => []),
      ]);
      setModels(m);
      setModelGroups(mg);
      setKnowledgeBases(k);
      setPrompts(p);
      setSkills(s);
      setWebApps(wa);
      setWebAppGroups(wag);
      setTools(tl);
      setFunctions(fn);
      setMcpServers(mc);
    } finally {
      setInitialLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    const onKnowledgeChanged = () => {
      void Promise.all([loadAll(), loadWorkspaceMeta()]);
      if (selectedKb?.id) {
        api
          .getKnowledgeDetail(selectedKb.id)
          .then(setSelectedKb)
          .catch(() => setSelectedKb(null));
      }
    };
    const onExtensionsChanged = () => {
      void Promise.all([loadAll(), loadWorkspaceMeta()]);
    };
    window.addEventListener('ibot:knowledge-changed', onKnowledgeChanged);
    window.addEventListener('ibot:extensions-changed', onExtensionsChanged);
    return () => {
      window.removeEventListener('ibot:knowledge-changed', onKnowledgeChanged);
      window.removeEventListener('ibot:extensions-changed', onExtensionsChanged);
    };
  }, [selectedKb?.id]);

  useEffect(() => {
    setSearchQuery('');
    setSelectedKb(null);
    setAgentEditorState({ open: false, model: null });
    setSkillEditorState({ open: false, skill: null });
    setToolEditorState({ open: false, tool: null });
    setViewMenuOpen(false);
    setSortMenuOpen(false);
    setActionsMenuOpen(false);
    setAssignGroupCardId(null);
    setCardMenuId(null);
  }, [tab]);

  useEffect(() => {
    const closePopovers = () => {
      setViewMenuOpen(false);
      setSortMenuOpen(false);
      setActionsMenuOpen(false);
      setAssignGroupCardId(null);
      setCardMenuId(null);
    };
    window.addEventListener('click', closePopovers);
    return () => window.removeEventListener('click', closePopovers);
  }, []);

  const groupMap = useMemo(() => {
    const m = new Map<string, ModelGroupItem>();
    for (const g of modelGroups) m.set(g.id, g);
    return m;
  }, [modelGroups]);

  const q = searchQuery.trim().toLowerCase();

  const sortItems = <T extends { name?: string; title?: string; updated_at?: number }>(list: T[]) => {
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortKey === 'name') {
        const na = (a.name || a.title || '').toLowerCase();
        const nb = (b.name || b.title || '').toLowerCase();
        return na.localeCompare(nb) * dir;
      }
      return ((a.updated_at || 0) - (b.updated_at || 0)) * dir;
    });
  };

  const allModelTags = useMemo(() => {
    const set = new Set<string>();
    for (const m of models) {
      const tlist = Array.isArray(m.params?.tags) ? (m.params.tags as string[]) : [];
      for (const tg of tlist) if (tg) set.add(tg);
    }
    return Array.from(set).sort();
  }, [models]);

  const allPromptTags = useMemo(() => {
    const set = new Set<string>();
    for (const p of prompts) {
      for (const tg of p.tags || []) if (tg) set.add(tg);
    }
    return Array.from(set).sort();
  }, [prompts]);

  const filteredModels = useMemo(() => {
    const list = models.filter((m) => {
      if (q && !m.name.toLowerCase().includes(q) && !m.id.toLowerCase().includes(q) && !(m.description || '').toLowerCase().includes(q)) {
        return false;
      }
      if (selectedModelTag) {
        const tlist = Array.isArray(m.params?.tags) ? (m.params.tags as string[]) : [];
        if (!tlist.includes(selectedModelTag)) return false;
      }
      if (viewFilter === 'created' && m.user_id && user && m.user_id !== user.id) return false;
      if (viewFilter === 'shared' && m.user_id && user && m.user_id === user.id) return false;
      if (selectedGroupId === UNGROUPED_ID) return !m.group_id;
      if (selectedGroupId) return m.group_id === selectedGroupId;
      return true;
    });
    return sortItems(list);
  }, [models, q, selectedModelTag, viewFilter, user, selectedGroupId, sortKey, sortDir]);

  const filteredKbs = useMemo(() => {
    const list = knowledgeBases.filter((kb) => {
      if (kbSourceFilter === 'local' && kb.is_external) return false;
      if (kbSourceFilter === 'external' && !kb.is_external) return false;
      return !q || kb.name.toLowerCase().includes(q) || (kb.description || '').toLowerCase().includes(q);
    });
    return sortItems(list);
  }, [knowledgeBases, kbSourceFilter, q, sortKey, sortDir]);

  const filteredPrompts = useMemo(() => {
    const list = prompts.filter((p) => {
      if (promptStatusFilter === 'enabled' && !p.is_active) return false;
      if (promptStatusFilter === 'disabled' && p.is_active) return false;
      if (selectedPromptTag && !(p.tags || []).includes(selectedPromptTag)) return false;
      return (
        !q ||
        p.title.toLowerCase().includes(q) ||
        p.command.toLowerCase().includes(q) ||
        p.content.toLowerCase().includes(q)
      );
    });
    return sortItems(list);
  }, [prompts, promptStatusFilter, selectedPromptTag, q, sortKey, sortDir]);

  const filteredSkills = useMemo(() => {
    const list = skills.filter((s) => {
      if (skillStatusFilter === 'enabled' && !s.is_active) return false;
      if (skillStatusFilter === 'disabled' && s.is_active) return false;
      return (
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.command.toLowerCase().includes(q) ||
        (s.description || '').toLowerCase().includes(q)
      );
    });
    return sortItems(list);
  }, [skills, skillStatusFilter, q, sortKey, sortDir]);

  const filteredTools = useMemo(() => {
    const list = tools.filter(
      (t) =>
        !q ||
        t.name.toLowerCase().includes(q) ||
        (t.description || '').toLowerCase().includes(q)
    );
    return sortItems(list);
  }, [tools, q, sortKey, sortDir]);

  const filteredMcps = useMemo(() => {
    const list = mcpServers.filter(
      (m) => !q || m.name.toLowerCase().includes(q) || m.url.toLowerCase().includes(q)
    );
    return sortItems(list);
  }, [mcpServers, q, sortKey, sortDir]);

  // Model handlers
  const handleAssignModelToGroup = async (model: ModelItem, groupId: string | null) => {
    if (model.group_id === groupId) return;
    try {
      await api.upsertModel({ ...model, group_id: groupId });
      await Promise.all([loadAll(), loadWorkspaceMeta()]);
      const grp = groupId ? groupMap.get(groupId) : null;
      toast.success(
        grp
          ? isZh
            ? `已将 "${model.name}" 归入 "${grp.name}"`
            : `Added "${model.name}" to "${grp.name}"`
          : isZh
            ? `已将 "${model.name}" 移出分组`
            : `Removed "${model.name}" from group`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleModelActive = async (model: ModelItem, nextActive: boolean) => {
    try {
      await api.upsertModel({ ...model, is_active: nextActive });
      await Promise.all([loadAll(), loadWorkspaceMeta()]);
      notifyUpdated(
        isZh,
        nextActive
          ? isZh
            ? `已启用「${model.name}」`
            : `Enabled "${model.name}"`
          : isZh
            ? `已停用「${model.name}」`
            : `Disabled "${model.name}"`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleBatchToggleModels = async (field: 'is_active' | 'hidden', value: boolean) => {
    setActionsMenuOpen(false);
    try {
      await Promise.all(
        filteredModels.map((m) =>
          field === 'is_active'
            ? api.upsertModel({ ...m, is_active: value })
            : api.upsertModel({ ...m, params: { ...(m.params || {}), hidden: value } })
        )
      );
      await Promise.all([loadAll(), loadWorkspaceMeta()]);
      toast.success(isZh ? '批量操作已完成' : 'Batch update applied');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCloneModel = async (model: ModelItem) => {
    try {
      const suffix = Math.random().toString(36).slice(2, 6);
      await api.upsertModel({
        ...model,
        id: `${model.id}-copy-${suffix}`,
        name: `${model.name} (Copy)`,
      });
      await Promise.all([loadAll(), loadWorkspaceMeta()]);
      toast.success(isZh ? '已克隆智能体' : 'Agent cloned');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportJson = async (
    file: File,
    kind: 'models' | 'prompts' | 'skills' | 'tools'
  ) => {
    try {
      const parsed = JSON.parse(await file.text());
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      let count = 0;
      for (const item of arr) {
        if (kind === 'models' && item.id && item.name) {
          await api.upsertModel({
            id: String(item.id),
            name: String(item.name),
            description: String(item.description || ''),
            system_prompt: String(item.system_prompt || ''),
            base_model_id: item.base_model_id || null,
            is_active: item.is_active ?? true,
          });
          count++;
        } else if (kind === 'prompts' && item.command && item.content) {
          await api.createPrompt({
            command: String(item.command),
            title: String(item.title || item.name || item.command),
            content: String(item.content),
          });
          count++;
        } else if (kind === 'skills' && item.name) {
          await api.createSkill({
            name: String(item.name),
            command: String(item.command || item.id || item.name),
            description: String(item.description || ''),
            content: String(item.content || ''),
          });
          count++;
        } else if (kind === 'tools' && item.name) {
          await api.createTool({
            name: String(item.name),
            description: String(item.description || ''),
            code: String(item.code || item.content || ''),
          });
          count++;
        }
      }
      await Promise.all([loadAll(), loadWorkspaceMeta()]);
      toast.success(isZh ? `已成功导入 ${count} 条记录` : `Imported ${count} item(s)`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Invalid JSON file');
    }
  };

  // Knowledge handlers
  const openKnowledgeDetail = async (id: string) => {
    try {
      const detail = await api.getKnowledgeDetail(id);
      setSelectedKb(detail);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateKb = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kbName.trim()) return;
    try {
      const meta: Record<string, unknown> = {};
      if (kbMaxFiles.trim()) meta.max_file_count = parseInt(kbMaxFiles, 10);
      if (kbMaxSizeMb.trim()) meta.max_file_size = parseFloat(kbMaxSizeMb);

      const created = await api.createKnowledge({
        name: kbName.trim(),
        description: kbDesc.trim(),
        vector_db: kbVectorDb,
        chunk_size: kbChunkSize,
        chunk_overlap: kbChunkOverlap,
        meta,
        access_grants: kbGrants,
      });
      setKbModalOpen(false);
      setKbName('');
      setKbDesc('');
      setKbMaxFiles('');
      setKbMaxSizeMb('');
      setKbGrants([]);
      await Promise.all([loadAll(), loadWorkspaceMeta()]);
      await openKnowledgeDetail(created.id);
      toast.success(isZh ? '知识库创建成功' : 'Knowledge base created');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  // Prompt handlers
  const openCreatePrompt = (initial?: PromptItem | null) => {
    setEditingPrompt(initial || null);
    setPromptModalOpen(true);
  };

  // MCP handlers
  const openMcpModal = (srv?: McpServerItem | null) => {
    setEditingMcp(srv || null);
    setMcpName(srv?.name || '');
    setMcpUrl(srv?.url || '');
    setMcpAuthType(
      (srv?.auth_type as 'none' | 'bearer' | 'custom_header' | 'session') || 'bearer'
    );
    setMcpToken('');
    setMcpHeaders(
      Object.entries(srv?.headers || {}).map(([key, value]) => ({ key, value: String(value) }))
    );
    setMcpRequireApproval(srv?.require_approval || false);
    setMcpTestResult(null);
    setMcpModalOpen(true);
  };

  const buildMcpHeadersObj = () => {
    const out: Record<string, string> = {};
    for (const h of mcpHeaders) {
      if (h.key.trim()) out[h.key.trim()] = h.value;
    }
    return out;
  };

  const handleTestMcp = async () => {
    if (!mcpUrl.trim()) return;
    setMcpTesting(true);
    setMcpTestResult(null);
    try {
      const res = await api.testMcpConnection({
        url: mcpUrl.trim(),
        auth_type: mcpAuthType,
        auth_token: mcpToken,
        headers: buildMcpHeadersObj(),
      });
      setMcpTestResult(
        isZh
          ? `连接成功：发现 ${res.count} 个工具`
          : `Connected: discovered ${res.count} tool(s)`
      );
    } catch (err) {
      setMcpTestResult(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setMcpTesting(false);
    }
  };

  const handleSaveMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mcpName.trim() || !mcpUrl.trim()) return;
    const headersObj = buildMcpHeadersObj();
    try {
      if (editingMcp) {
        await api.updateMcpServer(editingMcp.id, {
          name: mcpName.trim(),
          url: mcpUrl.trim(),
          auth_type: mcpAuthType,
          ...(mcpToken ? { auth_token: mcpToken } : {}),
          headers: headersObj,
          require_approval: mcpRequireApproval,
        });
        toast.success(isZh ? 'MCP 工具服务已更新' : 'MCP server updated');
      } else {
        await api.createMcpServer({
          name: mcpName.trim(),
          url: mcpUrl.trim(),
          auth_type: mcpAuthType,
          auth_token: mcpToken,
          headers: headersObj,
          require_approval: mcpRequireApproval,
        });
        toast.success(isZh ? 'MCP 工具服务已添加' : 'MCP server added');
      }
      setMcpModalOpen(false);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRunMcpTool = async () => {
    if (!mcpInvokeTarget) return;
    setMcpInvoking(true);
    setMcpInvokeOutput('');
    try {
      const parsedArgs = JSON.parse(mcpInvokeArgs || '{}');
      const res = await api.invokeMcpTool(
        mcpInvokeTarget.serverId,
        mcpInvokeTarget.toolName,
        parsedArgs
      );
      setMcpInvokeOutput(JSON.stringify(res.result, null, 2));
    } catch (err) {
      setMcpInvokeOutput(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setMcpInvoking(false);
    }
  };

  const handleImportSkillBundleFile = async (file: File) => {
    try {
      await api.importSkillBundle(file);
      toast.success(isZh ? '技能包导入成功' : 'Skill bundle imported');
      await Promise.all([loadAll(), loadWorkspaceMeta()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Import failed');
    }
  };

  const handleImportFromUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlImportModal || !importUrlValue.trim()) return;
    setImportingUrl(true);
    try {
      if (urlImportModal === 'skill') {
        await api.importSkillFromUrl(importUrlValue.trim());
        toast.success(isZh ? '已从 URL 导入技能' : 'Skill imported from URL');
      } else {
        await api.importToolFromUrl(importUrlValue.trim());
        toast.success(isZh ? '已从 URL 导入工具' : 'Tool imported from URL');
      }
      setUrlImportModal(null);
      setImportUrlValue('');
      await Promise.all([loadAll(), loadWorkspaceMeta()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setImportingUrl(false);
    }
  };

  const allTabItems: { key: WorkspaceTab; label: string; icon: typeof Sparkles }[] = [
    { key: 'models', label: isZh ? '智能体' : 'Agents', icon: Sparkles },
    { key: 'knowledge', label: isZh ? '知识库' : 'Knowledge', icon: BookOpen },
    { key: 'prompts', label: isZh ? '提示词' : 'Prompts', icon: FileText },
    { key: 'skills', label: isZh ? '技能' : 'Skills', icon: Zap },
    { key: 'apps', label: 'APP', icon: LayoutGrid },
    { key: 'tools', label: isZh ? '工具' : 'Tools', icon: Wrench },
  ];
  const tabItems = allTabItems.filter((item) => canAccessTab(item.key));

  useEffect(() => {
    if (tabItems.length > 0 && !tabItems.some((item) => item.key === tab)) {
      navigate(`/workspace/${tabItems[0].key}`, { replace: true });
    }
  }, [tab, tabItems.length]);

  const isFullEditorOpen = skillEditorState.open || Boolean(selectedKb);

  const renderSharedRightToolbar = (
    placeholder: string,
    includeActionsDropdown = false,
    tagProps?: { tags: string[]; selected: string; onChange: (t: string) => void }
  ) => (
    <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1.5">
      {/* Search Pill */}
      <div className="flex h-8 w-44 items-center gap-1.5 rounded-xl bg-gray-50 px-2.5 transition-colors focus-within:bg-gray-100/90 sm:w-56 dark:bg-gray-850/70 dark:focus-within:bg-gray-850">
        <Search className="size-3.5 shrink-0 text-gray-400" />
        <input
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={placeholder}
          className="w-full bg-transparent text-xs text-gray-800 outline-none placeholder:text-gray-400 dark:text-gray-100"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="text-gray-400 hover:text-gray-800 dark:hover:text-white"
          >
            <X className="size-3" />
          </button>
        )}
      </div>

      {tagProps && (
        <TagSelector
          tags={tagProps.tags}
          selectedTag={tagProps.selected}
          onChange={tagProps.onChange}
          isZh={isZh}
        />
      )}

      {/* View Filter (全部 / 由您创建 / 已共享给您) */}
      <div className="relative" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          onClick={() => {
            setViewMenuOpen((v) => !v);
            setSortMenuOpen(false);
            setActionsMenuOpen(false);
          }}
          className="flex h-8 cursor-pointer items-center gap-1 rounded-full px-2 text-xs text-gray-500 transition hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-850 dark:hover:text-white"
        >
          <span>
            {viewFilter === 'all'
              ? isZh
                ? '全部'
                : 'All'
              : viewFilter === 'created'
                ? isZh
                  ? '由您创建'
                  : 'Created by you'
                : isZh
                  ? '已共享给您'
                  : 'Shared with you'}
          </span>
          <ChevronDown className="size-3" strokeWidth={2.2} />
        </button>
        {viewMenuOpen && (
          <div className="absolute top-full right-0 z-40 mt-1 min-w-[9.5rem] rounded-2xl bg-white p-1.5 text-[13px] text-gray-800 shadow-[0_12px_36px_-8px_rgba(0,0,0,0.16)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:text-gray-100 dark:ring-white/[0.08]">
            {(
              [
                { key: 'all', label: isZh ? '全部' : 'All' },
                { key: 'created', label: isZh ? '由您创建' : 'Created by you' },
                { key: 'shared', label: isZh ? '已共享给您' : 'Shared with you' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => {
                  setViewFilter(opt.key);
                  setViewMenuOpen(false);
                }}
                className="flex h-7.5 w-full items-center justify-between gap-2 rounded-xl px-2.5 text-left hover:bg-gray-100 dark:hover:bg-white/[0.08]"
              >
                <span>{opt.label}</span>
                {viewFilter === opt.key && <Check className="size-3.5 text-[#0e385f] dark:text-[#84bdf0]" />}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Sort Selector (更新于 / 名称) */}
      <div className="relative" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          onClick={() => {
            setSortMenuOpen((v) => !v);
            setViewMenuOpen(false);
            setActionsMenuOpen(false);
          }}
          className="flex h-8 cursor-pointer items-center gap-1 rounded-full px-2 text-xs text-gray-500 transition hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-850 dark:hover:text-white"
        >
          <ChevronsUpDown className="size-3.5 text-gray-400" />
          <span className="hidden sm:inline">
            {sortKey === 'name' ? (isZh ? '名称' : 'Name') : isZh ? '更新于' : 'Updated at'}
          </span>
        </button>
        {sortMenuOpen && (
          <div className="absolute top-full right-0 z-40 mt-1 min-w-[9.5rem] rounded-2xl bg-white p-1.5 text-[13px] text-gray-800 shadow-[0_12px_36px_-8px_rgba(0,0,0,0.16)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:text-gray-100 dark:ring-white/[0.08]">
            {(
              [
                { key: 'updated_at', label: isZh ? '更新于' : 'Updated at' },
                { key: 'name', label: isZh ? '名称' : 'Name' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => {
                  if (sortKey === opt.key) {
                    setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                  } else {
                    setSortKey(opt.key);
                    setSortDir(opt.key === 'updated_at' ? 'desc' : 'asc');
                  }
                  setSortMenuOpen(false);
                }}
                className="flex h-7.5 w-full items-center justify-between gap-2 rounded-xl px-2.5 text-left hover:bg-gray-100 dark:hover:bg-white/[0.08]"
              >
                <span>{opt.label}</span>
                {sortKey === opt.key && (
                  <span className="text-[11px] text-gray-400">{sortDir === 'asc' ? '↑' : '↓'}</span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Batch Actions Dropdown (Models only, matching 04_models_actions_menu.png) */}
      {includeActionsDropdown && (
        <div className="relative" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => {
              setActionsMenuOpen((v) => !v);
              setViewMenuOpen(false);
              setSortMenuOpen(false);
            }}
            className="flex h-8 cursor-pointer items-center gap-1 rounded-full px-2 text-xs text-gray-500 transition hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-850 dark:hover:text-white"
          >
            <span>{isZh ? '操作' : 'Actions'}</span>
            <ChevronDown className="size-3" strokeWidth={2.2} />
          </button>
          {actionsMenuOpen && (
            <div className="absolute top-full right-0 z-40 mt-1 min-w-[10rem] rounded-2xl bg-white p-1.5 text-[13px] text-gray-800 shadow-[0_12px_36px_-8px_rgba(0,0,0,0.16)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:text-gray-100 dark:ring-white/[0.08]">
              <button
                type="button"
                onClick={() => handleBatchToggleModels('is_active', true)}
                className="flex h-7.5 w-full items-center gap-2 rounded-xl px-2.5 text-left hover:bg-gray-100 dark:hover:bg-white/[0.08]"
              >
                <CheckCircle2 className="size-3.5 text-gray-500" />
                <span>{isZh ? '全部启用' : 'Enable All'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleBatchToggleModels('is_active', false)}
                className="flex h-7.5 w-full items-center gap-2 rounded-xl px-2.5 text-left hover:bg-gray-100 dark:hover:bg-white/[0.08]"
              >
                <Minus className="size-3.5 text-gray-500" />
                <span>{isZh ? '全部禁用' : 'Disable All'}</span>
              </button>
              <div className="mx-1 my-1 h-px bg-gray-100 dark:bg-white/[0.08]" />
              <button
                type="button"
                onClick={() => handleBatchToggleModels('hidden', false)}
                className="flex h-7.5 w-full items-center gap-2 rounded-xl px-2.5 text-left hover:bg-gray-100 dark:hover:bg-white/[0.08]"
              >
                <Eye className="size-3.5 text-gray-500" />
                <span>{isZh ? '显示全部' : 'Show All'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleBatchToggleModels('hidden', true)}
                className="flex h-7.5 w-full items-center gap-2 rounded-xl px-2.5 text-left hover:bg-gray-100 dark:hover:bg-white/[0.08]"
              >
                <EyeOff className="size-3.5 text-gray-500" />
                <span>{isZh ? '全部隐藏' : 'Hide All'}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Grid / List View Switcher */}
      <div className="ml-0.5 flex items-center gap-0.5">
        <button
          type="button"
          title={isZh ? '卡片视图' : 'Card view'}
          onClick={() => setViewMode('grid')}
          className={`flex size-7 cursor-pointer items-center justify-center rounded-lg transition ${
            viewMode === 'grid'
              ? 'bg-gray-100 text-gray-900 dark:bg-gray-850 dark:text-white'
              : 'text-gray-400 hover:text-gray-700 dark:text-gray-500 dark:hover:text-white'
          }`}
        >
          <LayoutGrid className="size-3.5" strokeWidth={1.8} />
        </button>
        <button
          type="button"
          title={isZh ? '列表视图' : 'List view'}
          onClick={() => setViewMode('list')}
          className={`flex size-7 cursor-pointer items-center justify-center rounded-lg transition ${
            viewMode === 'list'
              ? 'bg-gray-100 text-gray-900 dark:bg-gray-850 dark:text-white'
              : 'text-gray-400 hover:text-gray-700 dark:text-gray-500 dark:hover:text-white'
          }`}
        >
          <List className="size-3.5" strokeWidth={1.8} />
        </button>
      </div>
    </div>
  );

  // SplitCreateButton config per tab (matching 02_models_create_dropdown.png, etc.)
  const renderTopCreateButton = () => {
    if (isFullEditorOpen) return null;
    if (tab === 'models') {
      return (
        <SplitCreateButton
          primaryLabel={isZh ? '创建Agent' : 'Create Agent'}
          onPrimaryClick={() => setAgentEditorState({ open: true, model: null })}
          actions={[
            {
              id: 'create',
              label: isZh ? '创建Agent' : 'Create Agent',
              icon: <Pencil className="size-3.5" />,
              onClick: () => setAgentEditorState({ open: true, model: null }),
            },
            {
              id: 'import',
              label: isZh ? '导入 JSON' : 'Import JSON',
              icon: <Upload className="size-3.5" />,
              onClick: () => importModelsRef.current?.click(),
            },
            {
              id: 'export',
              label: isZh ? '导出 JSON' : 'Export JSON',
              icon: <Download className="size-3.5" />,
              onClick: () => downloadJson(models, `agents-export-${Date.now()}.json`),
            },
          ]}
        />
      );
    }
    if (tab === 'knowledge') {
      return (
        <SplitCreateButton
          primaryLabel={isZh ? '创建知识库' : 'New Knowledge'}
          onPrimaryClick={() => setKbModalOpen(true)}
        />
      );
    }
    if (tab === 'prompts') {
      return (
        <SplitCreateButton
          primaryLabel={isZh ? '创建' : 'Create'}
          onPrimaryClick={() => openCreatePrompt(null)}
          actions={[
            {
              id: 'create',
              label: isZh ? '创建提示词' : 'Create Prompt',
              icon: <Pencil className="size-3.5" />,
              onClick: () => openCreatePrompt(null),
            },
            {
              id: 'import',
              label: isZh ? '导入 JSON' : 'Import JSON',
              icon: <Upload className="size-3.5" />,
              onClick: () => importPromptsRef.current?.click(),
            },
            {
              id: 'export',
              label: isZh ? '导出 JSON' : 'Export JSON',
              icon: <Download className="size-3.5" />,
              onClick: () => downloadJson(prompts, `prompts-export-${Date.now()}.json`),
            },
          ]}
        />
      );
    }
    if (tab === 'skills') {
      return (
        <SplitCreateButton
          primaryLabel={isZh ? '创建技能' : 'Create Skill'}
          onPrimaryClick={() => setSkillEditorState({ open: true, skill: null })}
          actions={[
            {
              id: 'create',
              label: isZh ? '创建技能' : 'Create Skill',
              icon: <Pencil className="size-3.5" />,
              onClick: () => setSkillEditorState({ open: true, skill: null }),
            },
            {
              id: 'import-bundle',
              label: isZh ? '导入 .skill / .zip 包' : 'Import .skill / .zip',
              icon: <Upload className="size-3.5" />,
              onClick: () => importSkillBundleRef.current?.click(),
            },
            {
              id: 'import-url',
              label: isZh ? '从 URL 导入' : 'Import from URL',
              icon: <Link2 className="size-3.5" />,
              onClick: () => {
                setImportUrlValue('');
                setUrlImportModal('skill');
              },
            },
            {
              id: 'import',
              label: isZh ? '导入 JSON' : 'Import JSON',
              icon: <Upload className="size-3.5" />,
              onClick: () => importSkillsRef.current?.click(),
            },
            {
              id: 'export',
              label: isZh ? '导出 JSON' : 'Export JSON',
              icon: <Download className="size-3.5" />,
              onClick: () => downloadJson(skills, `skills-export-${Date.now()}.json`),
            },
          ]}
        />
      );
    }
    if (tab === 'apps') {
      return (
        <SplitCreateButton
          primaryLabel={isZh ? '创建' : 'Create'}
          onPrimaryClick={() => setAppCreateModalOpen(true)}
        />
      );
    }
    return (
      <SplitCreateButton
        primaryLabel={isZh ? '添加工具' : 'Add Tool'}
        onPrimaryClick={() => {
          if (isAdmin) {
            setToolTypePickerOpen(true);
          } else {
            setToolEditorState({ open: true, tool: null });
          }
        }}
        actions={[
          {
            id: 'new-custom',
            label: isZh ? '新建自定义工具' : 'New Custom Tool',
            icon: <Wrench className="size-3.5" />,
            onClick: () => setToolEditorState({ open: true, tool: null }),
          },
          {
            id: 'add-mcp',
            label: isZh ? '添加 MCP 工具' : 'Add MCP Tool',
            icon: <Cloud className="size-3.5" />,
            onClick: () => openMcpModal(null),
            visible: isAdmin,
          },
          {
            id: 'import-url',
            label: isZh ? '从 URL 导入工具' : 'Import from URL',
            icon: <Link2 className="size-3.5" />,
            onClick: () => {
              setImportUrlValue('');
              setUrlImportModal('tool');
            },
          },
          {
            id: 'import',
            label: isZh ? '导入 JSON' : 'Import JSON',
            icon: <Upload className="size-3.5" />,
            onClick: () => importToolsRef.current?.click(),
          },
          {
            id: 'export',
            label: isZh ? '导出 JSON' : 'Export JSON',
            icon: <Download className="size-3.5" />,
            onClick: () => downloadJson(tools, `tools-export-${Date.now()}.json`),
          },
        ]}
      />
    );
  };

  return (
    <div id="workspace-layout" className="flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-white dark:bg-gray-900">
      {/* Hidden JSON Import Inputs */}
      <input
        ref={importModelsRef}
        type="file"
        accept=".json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleImportJson(f, 'models');
          e.target.value = '';
        }}
      />
      <input
        ref={importPromptsRef}
        type="file"
        accept=".json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleImportJson(f, 'prompts');
          e.target.value = '';
        }}
      />
      <input
        ref={importSkillsRef}
        type="file"
        accept=".json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleImportJson(f, 'skills');
          e.target.value = '';
        }}
      />
      <input
        ref={importSkillBundleRef}
        type="file"
        accept=".skill,.zip,.md,.json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportSkillBundleFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={importToolsRef}
        type="file"
        accept=".json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleImportJson(f, 'tools');
          e.target.value = '';
        }}
      />

      {/* Top Navigation Bar matching workspace/+layout.svelte & 01_models_grid.png */}
      <nav data-retro-nav className="shrink-0 px-4 pt-4 pb-3 select-none sm:px-6">
        <div className="flex w-full items-center gap-3">
          <div className="scrollbar-none flex min-w-0 items-center gap-5 overflow-x-auto py-0.5 md:gap-7">
            {tabItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => navigate(`/workspace/${item.key}`)}
                  className={`inline-flex min-w-fit cursor-pointer items-center gap-2 text-[1.0625rem] leading-6 transition-colors ${
                    active
                      ? 'font-semibold text-gray-900 dark:text-white'
                      : 'font-medium text-gray-400 hover:text-gray-700 dark:text-gray-500 dark:hover:text-gray-200'
                  }`}
                >
                  <Icon className="size-[1.125rem] shrink-0" strokeWidth={active ? 1.9 : 1.6} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="ml-auto flex shrink-0 items-center gap-1">{renderTopCreateButton()}</div>
        </div>
      </nav>

      {/* Main Content Container */}
      <div
        id="workspace-container"
        className={`min-h-0 flex-1 overflow-x-hidden ${
          skillEditorState.open
            ? 'overflow-hidden px-4 pb-2 sm:px-6'
            : 'overflow-y-auto px-4 pb-6 sm:px-6'
        }`}
      >
        {/* Initial skeleton loading */}
        {initialLoading ? (
          <div className="pt-2">
            <WorkspaceGridSkeleton />
          </div>
        ) : (
        <>
        {/* 1. AGENTS / MODELS TAB */}
        {tab === 'models' && (
          <div className="space-y-0">
              <ModelGroupsPanel
                groups={modelGroups}
                models={models}
                selectedGroupId={selectedGroupId}
                onSelectGroup={setSelectedGroupId}
                draggingModelId={draggingModelId}
                onAssignModelToGroup={handleAssignModelToGroup}
                onRefresh={async () => {
                  await Promise.all([loadAll(), loadWorkspaceMeta()]);
                }}
                isZh={isZh}
                isAdmin={isAdmin}
                canCreateGroup={canAccessTab('models')}
              />

              {/* Balanced Toolbar */}
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 px-0.5 text-xs font-medium text-gray-500 dark:text-gray-400">
                  <span>
                    {selectedGroupId === UNGROUPED_ID
                      ? isZh
                        ? '未分组'
                        : 'Ungrouped'
                      : selectedGroupId
                        ? groupMap.get(selectedGroupId)?.name || ''
                        : isZh
                          ? '全部智能体'
                          : 'All Agents'}
                  </span>
                </div>

                {renderSharedRightToolbar(isZh ? '搜索智能体' : 'Search Agents', true, {
                  tags: allModelTags,
                  selected: selectedModelTag,
                  onChange: setSelectedModelTag,
                })}
              </div>

              {filteredModels.length === 0 ? (
                <EmptyState
                  variant="page"
                  icon={<Sparkles className="size-5" strokeWidth={1.6} />}
                  title={isZh ? '暂无智能体' : 'No agents found'}
                  description={
                    isZh
                      ? '创建专属智能体，配置系统提示词、知识库与工具'
                      : 'Create custom agents with prompts, knowledge, and tools'
                  }
                  actionLabel={isZh ? '创建 Agent' : 'New Agent'}
                  onAction={() => setAgentEditorState({ open: true, model: null })}
                />
              ) : viewMode === 'grid' ? (
                <div
                  id="model-list"
                  className="grid grid-cols-[repeat(auto-fill,minmax(16.5rem,1fr))] gap-3"
                >
                  {filteredModels.map((m) => {
                    const currentGroup = m.group_id ? groupMap.get(m.group_id) ?? null : null;
                    const isHidden = Boolean(m.params?.hidden);
                    return (
                      <div
                        key={m.id}
                        draggable={modelGroups.length > 0}
                        onDragStart={(e) => {
                          e.dataTransfer.setData('text/ibot-model-id', m.id);
                          setDraggingModelId(m.id);
                        }}
                        onDragEnd={() => setDraggingModelId(null)}
                        onClick={() => setAgentEditorState({ open: true, model: m })}
                        className={`group/agent relative flex h-full cursor-pointer flex-col rounded-2xl bg-gray-50 p-4 transition-colors hover:bg-gray-100/90 dark:bg-gray-850/65 dark:hover:bg-gray-850 ${
                          isHidden ? 'opacity-55' : ''
                        } ${draggingModelId === m.id ? 'opacity-40' : ''}`}
                      >
                        {/* Top row: Avatar + Name/Author + Hover Menu + Navy Switch */}
                        <div className="flex items-start gap-3">
                          <img
                            src={m.profile_image_url || '/ibot-avatar.png'}
                            alt=""
                            className={`size-10 shrink-0 rounded-xl bg-white object-cover p-1 dark:bg-gray-900 ${
                              m.is_active ? '' : 'opacity-45 grayscale'
                            }`}
                          />
                          <div className="min-w-0 flex-1 pt-0.5">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="block truncate text-[0.875rem] leading-5 font-medium text-gray-900 group-hover/agent:underline dark:text-gray-100">
                                {m.name}
                              </span>
                              <VisibilityBadge accessGrants={m.access_grants} isZh={isZh} />
                            </div>
                            <div className="mt-0.5 truncate text-xs leading-4 text-gray-500 dark:text-gray-400">
                              {m.owner_name || user?.name || 'iBot'}
                            </div>
                          </div>

                          <div
                            className="relative flex shrink-0 items-center gap-1 pt-0.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="opacity-0 transition-opacity group-hover/agent:opacity-100 focus-within:opacity-100">
                              <button
                                type="button"
                                onClick={() => setCardMenuId(cardMenuId === m.id ? null : m.id)}
                                className="flex size-6 items-center justify-center rounded-lg text-gray-400 hover:bg-black/[0.05] hover:text-gray-800 dark:hover:text-white"
                              >
                                <MoreHorizontal className="size-4" />
                              </button>
                            </div>
                            <PillSwitch
                              checked={m.is_active}
                              onChange={(v) => handleToggleModelActive(m, v)}
                            />

                            {cardMenuId === m.id && (
                              <div className="absolute top-full right-0 z-40 mt-1 w-40 rounded-2xl bg-white p-1.5 text-xs text-gray-800 shadow-lg ring-1 ring-black/[0.06] dark:bg-[#232327] dark:text-gray-100 dark:ring-white/[0.08]">
                                {m.write_access !== false && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setCardMenuId(null);
                                      setAgentEditorState({ open: true, model: m });
                                    }}
                                    className="flex h-7 w-full items-center gap-2 rounded-xl px-2 text-left hover:bg-gray-100 dark:hover:bg-white/[0.08]"
                                  >
                                    <Pencil className="size-3.5" />
                                    <span>{isZh ? '编辑' : 'Edit'}</span>
                                  </button>
                                )}
                                {m.write_access !== false && canShareResource('models') && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setCardMenuId(null);
                                      setResourceAccessTarget({
                                        kind: 'model',
                                        id: m.id,
                                        name: m.name,
                                        grants: m.access_grants || [],
                                        allowPublicWrite: false,
                                      });
                                    }}
                                    className="flex h-7 w-full items-center gap-2 rounded-xl px-2 text-left hover:bg-gray-100 dark:hover:bg-white/[0.08]"
                                  >
                                    <Shield className="size-3.5" />
                                    <span>{isZh ? '共享与权限' : 'Sharing & Permissions'}</span>
                                  </button>
                                )}
                                {m.write_access !== false && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      setCardMenuId(null);
                                      await api.upsertModel({
                                        ...m,
                                        params: { ...(m.params || {}), hidden: !isHidden },
                                      });
                                      await Promise.all([loadAll(), loadWorkspaceMeta()]);
                                    }}
                                    className="flex h-7 w-full items-center gap-2 rounded-xl px-2 text-left hover:bg-gray-100 dark:hover:bg-white/[0.08]"
                                  >
                                    {isHidden ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
                                    <span>{isHidden ? (isZh ? '显示智能体' : 'Show Agent') : isZh ? '隐藏智能体' : 'Hide Agent'}</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={async () => {
                                    setCardMenuId(null);
                                    await api.upsertModel({ ...m, is_pinned: !m.is_pinned });
                                    await Promise.all([loadAll(), loadWorkspaceMeta()]);
                                  }}
                                  className="flex h-7 w-full items-center gap-2 rounded-xl px-2 text-left hover:bg-gray-100 dark:hover:bg-white/[0.08]"
                                >
                                  <Pin className="size-3.5" />
                                  <span>{m.is_pinned ? (isZh ? '取消固定侧边栏' : 'Hide from Sidebar') : isZh ? '固定到侧边栏' : 'Keep in Sidebar'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCardMenuId(null);
                                    const link = `${window.location.origin}/?model=${encodeURIComponent(m.id)}`;
                                    navigator.clipboard?.writeText(link);
                                    toast.success(isZh ? '已复制智能体链接' : 'Link copied');
                                  }}
                                  className="flex h-7 w-full items-center gap-2 rounded-xl px-2 text-left hover:bg-gray-100 dark:hover:bg-white/[0.08]"
                                >
                                  <Link2 className="size-3.5" />
                                  <span>{isZh ? '复制链接' : 'Copy Link'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCardMenuId(null);
                                    handleCloneModel(m);
                                  }}
                                  className="flex h-7 w-full items-center gap-2 rounded-xl px-2 text-left hover:bg-gray-100 dark:hover:bg-white/[0.08]"
                                >
                                  <Copy className="size-3.5" />
                                  <span>{isZh ? '克隆' : 'Clone'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCardMenuId(null);
                                    downloadJson([m], `${m.id}.json`);
                                  }}
                                  className="flex h-7 w-full items-center gap-2 rounded-xl px-2 text-left hover:bg-gray-100 dark:hover:bg-white/[0.08]"
                                >
                                  <Download className="size-3.5" />
                                  <span>{isZh ? '导出' : 'Export'}</span>
                                </button>
                                {m.write_access !== false && (
                                  <>
                                    <div className="mx-1 my-0.5 h-px bg-gray-100 dark:bg-white/[0.08]" />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setCardMenuId(null);
                                        setConfirmDelete({
                                          title: isZh ? '删除智能体？' : 'Delete Agent?',
                                          message: isZh
                                            ? `确定永久删除智能体“${m.name}”及其版本历史？`
                                            : `Permanently delete "${m.name}"?`,
                                          onConfirm: async () => {
                                            await api.deleteModel(m.id);
                                            await Promise.all([loadAll(), loadWorkspaceMeta()]);
                                            toast.success(isZh ? '已删除智能体' : 'Agent deleted');
                                          },
                                        });
                                      }}
                                      className="flex h-7 w-full items-center gap-2 rounded-xl px-2 text-left text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                                    >
                                      <Trash2 className="size-3.5" />
                                      <span>{isZh ? '删除' : 'Delete'}</span>
                                    </button>
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Body: 2-line Description */}
                        <div className="mt-2.5 min-h-[2rem] flex-1">
                          {m.description && (
                            <p className="line-clamp-2 text-xs leading-5 text-gray-500 dark:text-gray-400">
                              {m.description}
                            </p>
                          )}
                        </div>

                        {/* Footer: + 归入分组 / Group Chip (left) + 对话 (right) */}
                        <div
                          className="mt-3 flex items-center justify-between gap-2 pt-0.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="relative min-w-0">
                            {modelGroups.length > 0 ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setAssignGroupCardId(assignGroupCardId === m.id ? null : m.id)
                                  }
                                  className={`-ml-1.5 inline-flex h-6 max-w-[10.5rem] cursor-pointer items-center gap-1 rounded-lg px-1.5 text-xs transition-colors hover:bg-black/[0.04] hover:text-gray-900 dark:hover:bg-white/[0.06] dark:hover:text-white ${
                                    currentGroup ? 'text-gray-500 dark:text-gray-400' : 'text-gray-400'
                                  }`}
                                >
                                  {currentGroup ? (
                                    <>
                                      <Folder className="size-3 shrink-0 opacity-75" />
                                      <span className="truncate">{currentGroup.name}</span>
                                    </>
                                  ) : (
                                    <>
                                      <Plus className="size-3 shrink-0" />
                                      <span>{isZh ? '归入分组' : 'Add to group'}</span>
                                    </>
                                  )}
                                </button>
                                {assignGroupCardId === m.id && (
                                  <div className="absolute top-full left-0 z-40 mt-1 min-w-[11rem] rounded-2xl bg-white p-1.5 text-[13px] text-gray-800 shadow-[0_12px_36px_-8px_rgba(0,0,0,0.16)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:text-gray-100 dark:ring-white/[0.08]">
                                    {modelGroups.map((g) => {
                                      const isCurr = g.id === m.group_id;
                                      return (
                                        <button
                                          key={g.id}
                                          type="button"
                                          disabled={isCurr}
                                          onClick={() => {
                                            setAssignGroupCardId(null);
                                            handleAssignModelToGroup(m, g.id);
                                          }}
                                          className="flex h-7 w-full items-center justify-between gap-2 rounded-xl px-2 text-left hover:bg-gray-100 disabled:opacity-60 dark:hover:bg-white/[0.08]"
                                        >
                                          <span className="flex min-w-0 items-center gap-2">
                                            <Folder className="size-3.5 shrink-0 text-gray-400" />
                                            <span className="truncate">{g.name}</span>
                                          </span>
                                          {isCurr && <Check className="size-3.5 shrink-0" />}
                                        </button>
                                      );
                                    })}
                                    {currentGroup && (
                                      <>
                                        <div className="mx-1 my-1 h-px bg-gray-100 dark:bg-white/[0.08]" />
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setAssignGroupCardId(null);
                                            handleAssignModelToGroup(m, null);
                                          }}
                                          className="flex h-7 w-full items-center gap-2 rounded-xl px-2 text-left text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                                        >
                                          <X className="size-3.5" />
                                          <span>{isZh ? '移出分组' : 'Remove from group'}</span>
                                        </button>
                                      </>
                                    )}
                                  </div>
                                )}
                              </>
                            ) : (
                              <span className="text-xs text-gray-400">
                                {formatRelativeTime(m.updated_at, isZh)}
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              newChat();
                              setSelectedModelId(m.id);
                              navigate('/');
                            }}
                            className="-mr-1.5 inline-flex h-6 items-center rounded-lg px-2 text-xs font-medium text-gray-500 transition hover:bg-black/[0.05] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
                          >
                            {isZh ? '对话' : 'Chat'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                /* List View matching 07_models_list_view.png */
                <div>
                  <div
                    data-retro-table-header
                    className="grid grid-cols-[minmax(0,1fr)_9rem_7rem_6rem] items-center gap-x-4 px-2 py-1 text-xs text-gray-500 dark:text-gray-400"
                  >
                    <span>{isZh ? '名称' : 'Name'}</span>
                    <span className="hidden sm:block">{isZh ? '所有者' : 'Owner'}</span>
                    <span className="hidden md:block">{isZh ? '更新于' : 'Updated at'}</span>
                    <span className="sr-only">Actions</span>
                  </div>
                  <div className="space-y-0.5">
                    {filteredModels.map((m) => {
                      const grp = m.group_id ? groupMap.get(m.group_id) : null;
                      return (
                        <div
                          key={m.id}
                          onClick={() => setAgentEditorState({ open: true, model: m })}
                          className="group grid cursor-pointer grid-cols-[minmax(0,1fr)_9rem_7rem_6rem] items-center gap-x-4 rounded-xl px-2 py-2 transition hover:bg-black/[0.03] dark:hover:bg-white/[0.03]"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <img
                              src={m.profile_image_url || '/ibot-avatar.png'}
                              alt=""
                              className="size-7 shrink-0 rounded-lg bg-gray-50 object-cover p-0.5 dark:bg-gray-800"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="truncate text-[13px] font-medium text-gray-900 group-hover:underline dark:text-gray-100">
                                  {m.name}
                                </span>
                                <VisibilityBadge accessGrants={m.access_grants} isZh={isZh} />
                                {grp && (
                                  <span className="inline-flex items-center gap-1 rounded-md bg-sky-50 px-1.5 py-0.5 text-[11px] text-[#0e385f] dark:bg-[#2a689e]/20 dark:text-[#84bdf0]">
                                    <Folder className="size-2.5" />
                                    <span>{grp.name}</span>
                                  </span>
                                )}
                                <button
                                  type="button"
                                  title={isZh ? '发起对话' : 'Try in chat'}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    newChat();
                                    setSelectedModelId(m.id);
                                    navigate('/');
                                  }}
                                  className="text-gray-400 hover:text-gray-800 dark:hover:text-white"
                                >
                                  <ArrowUpRight className="size-3.5" />
                                </button>
                              </div>
                              {m.description && (
                                <div className="truncate text-xs text-gray-500">{m.description}</div>
                              )}
                            </div>
                          </div>

                          <div className="hidden items-center gap-2 text-xs text-gray-600 sm:flex dark:text-gray-300">
                            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-gray-200/80 text-gray-500 dark:bg-gray-700">
                              <UserIcon className="size-3" />
                            </span>
                            <span className="truncate">{user?.name || 'iBot'}</span>
                          </div>

                          <div className="hidden text-xs text-gray-400 md:block">
                            {formatRelativeTime(m.updated_at, isZh)}
                          </div>

                          <div
                            className="flex items-center justify-end gap-1.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {m.write_access !== false && canShareResource('models') && (
                              <button
                                type="button"
                                title={isZh ? '共享与权限' : 'Sharing & Permissions'}
                                onClick={() =>
                                  setResourceAccessTarget({
                                    kind: 'model',
                                    id: m.id,
                                    name: m.name,
                                    grants: m.access_grants || [],
                                    allowPublicWrite: false,
                                  })
                                }
                                className="rounded-lg p-1 text-gray-400 opacity-0 transition group-hover:opacity-100 hover:text-gray-900"
                              >
                                <Shield className="size-3.5" />
                              </button>
                            )}
                            {m.write_access !== false && (
                              <button
                                type="button"
                                title={isZh ? '删除' : 'Delete'}
                                onClick={() =>
                                  setConfirmDelete({
                                    title: isZh ? '删除智能体？' : 'Delete Agent?',
                                    message: isZh
                                      ? `确定永久删除智能体“${m.name}”？`
                                      : `Delete "${m.name}"?`,
                                    onConfirm: async () => {
                                      await api.deleteModel(m.id);
                                      await Promise.all([loadAll(), loadWorkspaceMeta()]);
                                      toast.success(isZh ? '已删除智能体' : 'Agent deleted');
                                    },
                                  })
                                }
                                className="rounded-lg p-1 text-gray-400 opacity-0 transition group-hover:opacity-100 hover:text-red-600"
                              >
                                <Trash2 className="size-3.5" />
                              </button>
                            )}
                            <PillSwitch
                              checked={m.is_active}
                              onChange={(v) => handleToggleModelActive(m, v)}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
        )}

        {/* 2. KNOWLEDGE BASE TAB (with full Directory Tree, FileViewer, Webpage ingest, Export & Settings) */}
        {tab === 'knowledge' &&
          (selectedKb ? (
            <KnowledgeDetailView
              kb={selectedKb}
              isZh={isZh}
              isAdmin={isAdmin}
              canShare={canShareResource('knowledge')}
              canSharePublic={canSharePublicResource('knowledge')}
              onBack={() => setSelectedKb(null)}
              onManageExternal={() => openSettings('admin:integrations')}
              onRefresh={async () => {
                await openKnowledgeDetail(selectedKb.id);
                await Promise.all([loadAll(), loadWorkspaceMeta()]);
              }}
            />
          ) : (
            <div>
              {/* Knowledge Toolbar */}
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs">
                  {(
                    [
                      { key: 'all', label: isZh ? '全部' : 'All' },
                      { key: 'local', label: isZh ? '本地' : 'Local' },
                      { key: 'external', label: isZh ? '已连接' : 'Connected' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setKbSourceFilter(item.key)}
                      className={`cursor-pointer rounded-full px-2.5 py-1 transition ${
                        kbSourceFilter === item.key
                          ? 'bg-gray-200/75 font-medium text-gray-900 dark:bg-gray-800 dark:text-white'
                          : 'text-gray-500 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-850'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                  {kbSourceFilter === 'external' && isAdmin && (
                    <button
                      type="button"
                      onClick={() => openSettings('admin:integrations')}
                      className="ml-1 inline-flex cursor-pointer items-center gap-1 rounded-full bg-[#0e385f]/[0.08] px-2.5 py-1 text-[11.5px] font-medium text-[#0e385f] transition hover:bg-[#0e385f]/[0.14] dark:bg-[#84bdf0]/15 dark:text-[#84bdf0]"
                    >
                      <Globe className="size-3" />
                      <span>{isZh ? '管理外部知识源' : 'Manage Sources'}</span>
                    </button>
                  )}
                </div>
                {renderSharedRightToolbar(isZh ? '搜索知识库' : 'Search Knowledge')}
              </div>

              {filteredKbs.length === 0 ? (
                kbSourceFilter === 'external' ? (
                  <EmptyState
                    variant="page"
                    icon={<Globe className="size-5" strokeWidth={1.6} />}
                    title={isZh ? '暂无已连接的外部知识库' : 'No connected external knowledge bases'}
                    description={
                      isAdmin
                        ? isZh
                          ? '前往管理后台「集成 → 外部知识库源」接入 Qdrant、Milvus、pgvector 或 HTTP 检索接口'
                          : 'Connect Qdrant, Milvus, pgvector, or HTTP retrieval sources in Admin Settings -> Integrations'
                        : isZh
                          ? '外部知识库由管理员在系统集成中统一接入并授权使用'
                          : 'External knowledge sources are configured and shared by administrators'
                    }
                    actionLabel={
                      isAdmin
                        ? isZh
                          ? '前往管理后台接入'
                          : 'Connect in Admin Settings'
                        : undefined
                    }
                    onAction={isAdmin ? () => openSettings('admin:integrations') : undefined}
                  />
                ) : (
                  <EmptyState
                    variant="page"
                    icon={<BookOpen className="size-5" strokeWidth={1.6} />}
                    title={isZh ? '暂无知识库' : 'No knowledge bases yet'}
                    description={
                      isZh
                        ? '上传文档构建向量检索知识库，供智能体与对话引用'
                        : 'Upload documents to build searchable knowledge bases'
                    }
                    actionLabel={isZh ? '创建知识库' : 'New Knowledge'}
                    onAction={() => setKbModalOpen(true)}
                  />
                )
              ) : (
                <div
                  className={
                    viewMode === 'grid'
                      ? 'grid grid-cols-[repeat(auto-fill,minmax(16.5rem,1fr))] gap-3'
                      : 'space-y-1.5'
                  }
                >
                  {filteredKbs.map((kb) => {
                    const isExt = Boolean(kb.is_external);
                    const extEnabled = kb.external_info?.enabled !== false;
                    const extProvider = kb.external_info?.provider;
                    const extSourceName = kb.external_info?.source?.name;
                    const canManage = isExt ? isAdmin || kb.can_manage === true : kb.write_access !== false;

                    return (
                      <div
                        key={kb.id}
                        onClick={() => openKnowledgeDetail(kb.id)}
                        className={`group relative flex cursor-pointer flex-col rounded-2xl bg-gray-50 p-4 transition hover:bg-gray-100/90 dark:bg-gray-850/65 dark:hover:bg-gray-850 ${
                          isExt && !extEnabled ? 'opacity-65' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1.5">
                            {isExt && (
                              <Globe className="size-3.5 shrink-0 text-[#0e385f] dark:text-[#84bdf0]" />
                            )}
                            <span className="truncate text-[0.875rem] font-medium text-gray-900 group-hover:underline dark:text-white">
                              {kb.name}
                            </span>
                            <VisibilityBadge accessGrants={kb.access_grants} isZh={isZh} />
                            {!isExt ? (
                              <span className="shrink-0 text-xs text-gray-400">
                                {isZh ? `${kb.file_count} 个文件` : `${kb.file_count} files`}
                              </span>
                            ) : (
                              <span className="shrink-0 rounded-full bg-black/[0.05] px-1.5 py-0.5 text-[10px] font-medium text-gray-600 dark:bg-white/[0.08] dark:text-gray-300">
                                {extProvider === 'custom_http'
                                  ? 'HTTP'
                                  : extProvider || (isZh ? '已连接' : 'Connected')}
                              </span>
                            )}
                          </div>
                          <div
                            className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {canManage && canShareResource('knowledge') && (
                              <button
                                type="button"
                                title={isZh ? '共享与权限' : 'Sharing & Permissions'}
                                onClick={() =>
                                  setResourceAccessTarget({
                                    kind: 'knowledge',
                                    id: kb.id,
                                    name: kb.name,
                                    grants: kb.access_grants || [],
                                    allowWriteRole: !isExt,
                                    allowPublicWrite: false,
                                  })
                                }
                                className="rounded-lg p-1 text-gray-400 hover:bg-black/[0.05] hover:text-gray-900 dark:hover:text-white"
                              >
                                <Shield className="size-3.5" />
                              </button>
                            )}
                            {canManage && (
                              <button
                                type="button"
                                title={isZh ? '删除' : 'Delete'}
                                onClick={() =>
                                  setConfirmDelete({
                                    title: isExt
                                      ? isZh
                                        ? '移除外部知识库？'
                                        : 'Remove External Knowledge?'
                                      : isZh
                                        ? '删除知识库？'
                                        : 'Delete Knowledge Base?',
                                    message: isExt
                                      ? isZh
                                        ? `确定移除外部知识库“${kb.name}”？不会影响外部服务器原始数据。`
                                        : `Remove connected knowledge "${kb.name}"? Remote data will not be affected.`
                                      : isZh
                                        ? `确定永久删除知识库“${kb.name}”及其全部向量索引？`
                                        : `Delete "${kb.name}" and all indexed chunks?`,
                                    onConfirm: async () => {
                                      await api.deleteKnowledge(kb.id);
                                      await Promise.all([loadAll(), loadWorkspaceMeta()]);
                                      toast.success(isZh ? '已删除知识库' : 'Knowledge base deleted');
                                    },
                                  })
                                }
                                className="rounded-lg p-1 text-gray-400 hover:bg-red-50 hover:text-red-600"
                              >
                                <Trash2 className="size-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="mt-2 line-clamp-2 min-h-[2rem] text-xs leading-5 text-gray-500 dark:text-gray-400">
                          {kb.description ||
                            (isExt
                              ? extSourceName
                                ? `${extProvider || 'external'} · ${extSourceName}`
                                : isZh
                                  ? '只读外部知识源'
                                  : 'Read-only connected knowledge source'
                              : `${kb.vector_db} · chunk ${kb.chunk_size}`)}
                        </p>
                        <div className="mt-3 flex items-center justify-between text-xs text-gray-400">
                          <div className="flex items-center gap-1.5">
                            <span>
                              {isExt ? (isZh ? '只读' : 'Read only') : kb.vector_db}
                            </span>
                            {isExt && !extEnabled && (
                              <span className="rounded-full bg-amber-500/12 px-1.5 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">
                                {isZh ? '已停用' : 'Disabled'}
                              </span>
                            )}
                          </div>
                          <span>{formatRelativeTime(kb.updated_at, isZh)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ))}

        {/* 3. PROMPTS TAB (matching 15_prompts_main.png) */}
        {tab === 'prompts' && (
          <div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs">
                {(
                  [
                    { key: 'all', label: isZh ? '全部' : 'All' },
                    { key: 'enabled', label: isZh ? '已启用' : 'Enabled' },
                    { key: 'disabled', label: isZh ? '已禁用' : 'Disabled' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setPromptStatusFilter(item.key)}
                    className={`cursor-pointer rounded-full px-2.5 py-1 transition ${
                      promptStatusFilter === item.key
                        ? 'bg-gray-200/75 font-medium text-gray-900 dark:bg-gray-800 dark:text-white'
                        : 'text-gray-500 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-850'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              {renderSharedRightToolbar(isZh ? '搜索提示词' : 'Search Prompts', false, {
                tags: allPromptTags,
                selected: selectedPromptTag,
                onChange: setSelectedPromptTag,
              })}
            </div>

            {filteredPrompts.length === 0 ? (
              <EmptyState
                variant="page"
                icon={<FileText className="size-5" strokeWidth={1.6} />}
                title={isZh ? '暂无提示词' : 'No prompts yet'}
                description={
                  isZh
                    ? '新建 / 指令模板，在对话中快速复用高频提示词'
                    : 'Create slash-command prompt templates for quick reuse'
                }
                actionLabel={isZh ? '创建提示词' : 'New Prompt'}
                onAction={() => openCreatePrompt(null)}
              />
            ) : (
              <div
                className={
                  viewMode === 'grid'
                    ? 'grid grid-cols-[repeat(auto-fill,minmax(16.5rem,1fr))] gap-3'
                    : 'space-y-1.5'
                }
              >
                {filteredPrompts.map((pr) => (
                  <div
                    key={pr.id}
                    onClick={() => openCreatePrompt(pr)}
                    className={`group relative flex cursor-pointer flex-col rounded-2xl bg-gray-50 p-4 transition hover:bg-gray-100/90 dark:bg-gray-850/65 dark:hover:bg-gray-850 ${
                      !pr.is_active ? 'opacity-65' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[0.875rem] font-medium text-gray-900 group-hover:underline dark:text-white">
                            {pr.title}
                          </span>
                          <VisibilityBadge accessGrants={pr.access_grants} isZh={isZh} />
                        </div>
                        <div className="font-mono text-xs text-gray-400">/{pr.command}</div>
                      </div>
                      <div
                        className="flex shrink-0 items-center gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {pr.write_access !== false && canShareResource('prompts') && (
                          <button
                            type="button"
                            title={isZh ? '共享与权限' : 'Sharing & Permissions'}
                            onClick={() =>
                              setResourceAccessTarget({
                                kind: 'prompt',
                                id: pr.id,
                                name: pr.title,
                                grants: pr.access_grants || [],
                                allowPublicWrite: true,
                              })
                            }
                            className="rounded-lg p-1 text-gray-400 opacity-0 transition group-hover:opacity-100 hover:text-gray-900 dark:hover:text-white"
                          >
                            <Shield className="size-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          title={isZh ? '克隆' : 'Clone'}
                          onClick={async () => {
                            try {
                              await api.clonePrompt(pr.id);
                              await Promise.all([loadAll(), loadWorkspaceMeta()]);
                              toast.success(isZh ? '已克隆提示词' : 'Prompt cloned');
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : 'Clone failed');
                            }
                          }}
                          className="rounded-lg p-1 text-gray-400 opacity-0 transition group-hover:opacity-100 hover:text-gray-900 dark:hover:text-white"
                        >
                          <Copy className="size-3.5" />
                        </button>
                        {pr.write_access !== false && (
                          <button
                            type="button"
                            title={isZh ? '删除' : 'Delete'}
                            onClick={() =>
                              setConfirmDelete({
                                title: isZh ? '删除提示词？' : 'Delete Prompt?',
                                message: isZh
                                  ? `确定永久删除提示词“${pr.title}” (/${pr.command})？`
                                  : `Delete prompt "${pr.title}"?`,
                                onConfirm: async () => {
                                  await api.deletePrompt(pr.id);
                                  await Promise.all([loadAll(), loadWorkspaceMeta()]);
                                  toast.success(isZh ? '已删除提示词' : 'Prompt deleted');
                                },
                              })
                            }
                            className="rounded-lg p-1 text-gray-400 opacity-0 transition group-hover:opacity-100 hover:text-red-600"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        )}
                        <PillSwitch
                          checked={pr.is_active !== false}
                          onChange={async (v) => {
                            if (pr.write_access === false) return;
                            try {
                              await api.updatePrompt(pr.id, { is_active: v });
                              await Promise.all([loadAll(), loadWorkspaceMeta()]);
                              notifyUpdated(
                                isZh,
                                v
                                  ? isZh
                                    ? '已启用提示词'
                                    : 'Prompt enabled'
                                  : isZh
                                    ? '已停用提示词'
                                    : 'Prompt disabled'
                              );
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : 'Update failed');
                            }
                          }}
                        />
                      </div>
                    </div>
                    <p className="mt-2 line-clamp-2 min-h-[2rem] text-xs leading-5 text-gray-500 dark:text-gray-400">
                      {pr.content}
                    </p>
                    {(pr.tags || []).length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {(pr.tags || []).slice(0, 3).map((tg) => (
                          <span
                            key={tg}
                            className="rounded-full bg-white px-2 py-0.5 text-[10.5px] text-gray-500 ring-1 ring-black/[0.05]"
                          >
                            {tg}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="mt-3 flex items-center justify-between text-xs text-gray-400">
                      <span className="flex items-center gap-1.5">
                        <span className="flex size-4 items-center justify-center rounded-full bg-gray-200 text-gray-500 dark:bg-gray-700">
                          <UserIcon className="size-2.5" />
                        </span>
                        <span>{pr.owner_name || user?.name || 'iBot'}</span>
                      </span>
                      <span>{formatRelativeTime(pr.updated_at, isZh)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 4. SKILLS TAB (with multi-file SkillEditor, bundle import/export, clone, versions) */}
        {tab === 'skills' &&
          (skillEditorState.open ? (
            <SkillEditor
              initialSkill={skillEditorState.skill}
              canShare={canShareResource('skills')}
              canSharePublic={canSharePublicResource('skills')}
              isZh={isZh}
              onCancel={() => setSkillEditorState({ open: false, skill: null })}
              onPromoted={async () => {
                await Promise.all([loadAll(), loadWorkspaceMeta()]);
              }}
              onSubmit={async (payload) => {
                try {
                  if (skillEditorState.skill?.id) {
                    const sid = skillEditorState.skill.id;
                    await api.updateSkill(sid, {
                      name: payload.name,
                      command: payload.command,
                      description: payload.description,
                      content: payload.content,
                      attachments: payload.attachments,
                      meta: payload.meta,
                      commit_message: payload.commit_message,
                    });
                    if (canShareResource('skills')) {
                      await api.updateSkillAccess(sid, payload.access_grants);
                    }
                    toast.success(isZh ? '技能已更新' : 'Skill updated');
                  } else {
                    await api.createSkill({
                      name: payload.name,
                      command: payload.command,
                      description: payload.description,
                      content: payload.content,
                      attachments: payload.attachments,
                      meta: payload.meta,
                      access_grants: payload.access_grants,
                      commit_message: payload.commit_message,
                    });
                    toast.success(isZh ? '技能创建成功' : 'Skill created');
                  }
                  setSkillEditorState({ open: false, skill: null });
                  await Promise.all([loadAll(), loadWorkspaceMeta()]);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : String(err));
                }
              }}
            />
          ) : (
            <div>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs">
                  {(
                    [
                      { key: 'all', label: isZh ? '全部' : 'All' },
                      { key: 'enabled', label: isZh ? '已启用' : 'Enabled' },
                      { key: 'disabled', label: isZh ? '已禁用' : 'Disabled' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setSkillStatusFilter(item.key)}
                      className={`cursor-pointer rounded-full px-2.5 py-1 transition ${
                        skillStatusFilter === item.key
                          ? 'bg-gray-200/75 font-medium text-gray-900 dark:bg-gray-800 dark:text-white'
                          : 'text-gray-500 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-850'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                {renderSharedRightToolbar(isZh ? '搜索技能' : 'Search Skills')}
              </div>

              {filteredSkills.length === 0 ? (
                <EmptyState
                  variant="page"
                  icon={<Zap className="size-5" strokeWidth={1.6} />}
                  title={isZh ? '暂无技能' : 'No skills yet'}
                  description={
                    isZh
                      ? '编写 SKILL.md 流程规范，为智能体注入专业领域能力'
                      : 'Author SKILL.md playbooks to extend agent capabilities'
                  }
                  actionLabel={isZh ? '创建技能' : 'New Skill'}
                  onAction={() => setSkillEditorState({ open: true, skill: null })}
                />
              ) : (
                <div
                  className={
                    viewMode === 'grid'
                      ? 'grid grid-cols-[repeat(auto-fill,minmax(16.5rem,1fr))] gap-3'
                      : 'space-y-1.5'
                  }
                >
                  {filteredSkills.map((sk) => (
                    <div
                      key={sk.id}
                      onClick={() => setSkillEditorState({ open: true, skill: sk })}
                      className={`group relative flex cursor-pointer flex-col rounded-2xl bg-gray-50 p-4 transition hover:bg-gray-100/90 dark:bg-gray-850/65 dark:hover:bg-gray-850 ${
                        !sk.is_active ? 'opacity-65' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-[0.875rem] font-medium text-gray-900 group-hover:underline dark:text-white">
                            {sk.name}
                          </span>
                          <VisibilityBadge accessGrants={sk.access_grants} isZh={isZh} />
                        </div>
                        <div
                          className="flex shrink-0 items-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {sk.write_access !== false && canShareResource('skills') && (
                            <button
                              type="button"
                              title={isZh ? '共享与权限' : 'Sharing & Permissions'}
                              onClick={() =>
                                setResourceAccessTarget({
                                  kind: 'skill',
                                  id: sk.id,
                                  name: sk.name,
                                  grants: sk.access_grants || [],
                                  allowPublicWrite: true,
                                })
                              }
                              className="rounded-lg p-1 text-gray-400 opacity-0 transition group-hover:opacity-100 hover:text-gray-900 dark:hover:text-white"
                            >
                              <Shield className="size-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            title={isZh ? '克隆技能' : 'Clone'}
                            onClick={async () => {
                              try {
                                await api.cloneSkill(sk.id);
                                await Promise.all([loadAll(), loadWorkspaceMeta()]);
                                toast.success(isZh ? '已克隆技能' : 'Skill cloned');
                              } catch (err) {
                                toast.error(err instanceof Error ? err.message : 'Clone failed');
                              }
                            }}
                            className="rounded-lg p-1 text-gray-400 opacity-0 transition group-hover:opacity-100 hover:text-gray-900 dark:hover:text-white"
                          >
                            <Copy className="size-3.5" />
                          </button>
                          {sk.write_access !== false && (
                            <button
                              type="button"
                              title={isZh ? '删除' : 'Delete'}
                              onClick={() =>
                                setConfirmDelete({
                                  title: isZh ? '删除技能？' : 'Delete Skill?',
                                  message: isZh
                                    ? `确定永久删除技能“${sk.name}”及其全部文件？`
                                    : `Delete skill "${sk.name}"?`,
                                  onConfirm: async () => {
                                    await api.deleteSkill(sk.id);
                                    await Promise.all([loadAll(), loadWorkspaceMeta()]);
                                    toast.success(isZh ? '已删除技能' : 'Skill deleted');
                                  },
                                })
                              }
                              className="rounded-lg p-1 text-gray-400 opacity-0 transition group-hover:opacity-100 hover:text-red-600"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          )}
                          <PillSwitch
                            checked={sk.is_active}
                            onChange={async (v) => {
                              if (sk.write_access === false) return;
                              try {
                                await api.updateSkill(sk.id, { is_active: v });
                                await Promise.all([loadAll(), loadWorkspaceMeta()]);
                                notifyUpdated(
                                  isZh,
                                  v
                                    ? isZh
                                      ? '已启用技能'
                                      : 'Skill enabled'
                                    : isZh
                                      ? '已停用技能'
                                      : 'Skill disabled'
                                );
                              } catch (err) {
                                toast.error(err instanceof Error ? err.message : 'Update failed');
                              }
                            }}
                          />
                        </div>
                      </div>
                      <p className="mt-2 line-clamp-2 min-h-[2.25rem] text-xs leading-5 text-gray-500 dark:text-gray-400">
                        {sk.description || sk.content || `/${sk.command}`}
                      </p>
                      <div className="mt-3 flex items-center justify-between text-xs text-gray-400">
                        <span>
                          {sk.owner_name || user?.name || 'iBot'}
                          {(sk.attachments || []).length > 0
                            ? ` · ${1 + (sk.attachments || []).length} ${isZh ? '个文件' : 'files'}`
                            : ''}
                        </span>
                        <span>{formatRelativeTime(sk.updated_at, isZh)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}

        {/* 4.5. WEB APPS TAB */}
        {tab === 'apps' && (
          <AppsSection
            apps={webApps}
            groups={webAppGroups}
            isZh={isZh}
            isAdmin={isAdmin}
            canShare={canShareResource('apps')}
            canSharePublic={canSharePublicResource('apps')}
            createModalOpen={appCreateModalOpen}
            onCloseCreateModal={() => setAppCreateModalOpen(false)}
            onRefresh={loadAll}
          />
        )}

        {/* 5. UNIFIED TOOLS + MCP TAB (Modal ToolEditor, Valves, MCP Tester, Clone & URL Import) */}
        {tab === 'tools' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs">
                  {(
                    [
                      { key: 'all', label: isZh ? '全部' : 'All' },
                      { key: 'custom', label: isZh ? '自定义工具' : 'Custom Tools' },
                      { key: 'mcp', label: isZh ? 'MCP 工具' : 'MCP Tools' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setToolSourceFilter(item.key)}
                      className={`cursor-pointer rounded-full px-2.5 py-1 transition ${
                        toolSourceFilter === item.key
                          ? 'bg-gray-200/75 font-medium text-gray-900 dark:bg-gray-800 dark:text-white'
                          : 'text-gray-500 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-850'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                {renderSharedRightToolbar(isZh ? '搜索工具' : 'Search Tools')}
              </div>

              {/* Section A: MCP Tools */}
              {(toolSourceFilter === 'all' || toolSourceFilter === 'mcp') && (
                <section>
                  <div className="mb-2.5 flex items-center gap-2 text-xs">
                    <span className="font-medium text-gray-800 dark:text-gray-100">
                      {isZh ? 'MCP 工具' : 'MCP Tools'}
                    </span>
                    <span className="rounded-full bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-500 dark:bg-white/[0.08]">
                      {filteredMcps.length}
                    </span>
                    <span className="text-gray-400">
                      {isZh
                        ? '通过 MCP 协议接入的外部工具服务'
                        : 'External tool services connected via MCP'}
                    </span>
                  </div>

                  {filteredMcps.length === 0 ? (
                    <EmptyState
                      variant="compact"
                      icon={<Plug className="size-4" strokeWidth={1.6} />}
                      title={isZh ? '暂未接入 MCP 服务' : 'No MCP servers yet'}
                      description={
                        isZh
                          ? '通过 MCP 协议接入外部工具服务'
                          : 'Connect external tool servers via MCP'
                      }
                      actionLabel={isZh ? '接入 MCP' : 'Add MCP'}
                      onAction={() => openMcpModal(null)}
                    />
                  ) : (
                    <div
                      className={
                        viewMode === 'grid'
                          ? 'grid grid-cols-[repeat(auto-fill,minmax(16.5rem,1fr))] gap-3'
                          : 'space-y-1.5'
                      }
                    >
                      {filteredMcps.map((srv) => (
                        <div
                          key={srv.id}
                          onClick={() => openMcpModal(srv)}
                          className="group relative flex cursor-pointer flex-col rounded-2xl bg-gray-50 p-4 transition hover:bg-gray-100/90 dark:bg-gray-850/65 dark:hover:bg-gray-850"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="truncate text-[0.875rem] font-medium text-gray-900 group-hover:underline dark:text-white">
                                {srv.name}
                              </span>
                              <span className="rounded-md bg-gray-200/70 px-1.5 py-0.5 text-[10px] font-medium text-gray-600 dark:bg-white/[0.1] dark:text-gray-300">
                                MCP
                              </span>
                            </div>
                            <div
                              className="flex shrink-0 items-center gap-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                title={isZh ? '同步工具列表' : 'Sync tools'}
                                onClick={async () => {
                                  try {
                                    const res = await api.syncMcpServer(srv.id);
                                    toast.success(
                                      isZh ? `已发现 ${res.count} 个工具` : `Synced ${res.count} tools`
                                    );
                                    await loadAll();
                                  } catch (err) {
                                    toast.error(err instanceof Error ? err.message : String(err));
                                  }
                                }}
                                className="rounded-lg p-1 text-gray-400 opacity-0 transition group-hover:opacity-100 hover:text-gray-900 dark:hover:text-white"
                              >
                                <RefreshCw className="size-3.5" />
                              </button>
                              {isAdmin && (
                                <button
                                  type="button"
                                  title={isZh ? '共享与权限' : 'Sharing & Permissions'}
                                  onClick={() =>
                                    setResourceAccessTarget({
                                      kind: 'mcp',
                                      id: srv.id,
                                      name: srv.name,
                                      grants: srv.access_grants || [],
                                      allowPublicWrite: false,
                                    })
                                  }
                                  className="rounded-lg p-1 text-gray-400 opacity-0 transition group-hover:opacity-100 hover:text-gray-900 dark:hover:text-white"
                                >
                                  <Shield className="size-3.5" />
                                </button>
                              )}
                              {isAdmin && (
                                <button
                                  type="button"
                                  title={isZh ? '删除' : 'Delete'}
                                  onClick={() =>
                                    setConfirmDelete({
                                      title: isZh ? '删除 MCP 服务？' : 'Delete MCP Server?',
                                      message: isZh
                                        ? `确定删除 MCP 工具服务“${srv.name}”？`
                                        : `Delete MCP server "${srv.name}"?`,
                                      onConfirm: async () => {
                                        await api.deleteMcpServer(srv.id);
                                        await loadAll();
                                        toast.success(isZh ? '已删除 MCP 服务' : 'MCP server deleted');
                                      },
                                    })
                                  }
                                  className="rounded-lg p-1 text-gray-400 opacity-0 transition group-hover:opacity-100 hover:text-red-600"
                                >
                                  <Trash2 className="size-3.5" />
                                </button>
                              )}
                              <PillSwitch
                                checked={srv.is_active}
                                onChange={async (v) => {
                                  try {
                                    await api.updateMcpServer(srv.id, { is_active: v });
                                    await loadAll();
                                    notifyUpdated(
                                      isZh,
                                      v
                                        ? isZh
                                          ? '已启用 MCP 服务'
                                          : 'MCP server enabled'
                                        : isZh
                                          ? '已停用 MCP 服务'
                                          : 'MCP server disabled'
                                    );
                                  } catch (err) {
                                    toast.error(err instanceof Error ? err.message : 'Update failed');
                                  }
                                }}
                              />
                            </div>
                          </div>

                          <p className="mt-2 line-clamp-2 min-h-[2rem] text-xs leading-5 text-gray-500 dark:text-gray-400">
                            {srv.cached_tools.length > 0
                              ? `${srv.cached_tools.length} tools: ${srv.cached_tools
                                  .slice(0, 3)
                                  .map((t) => t.name)
                                  .join(', ')}`
                              : srv.url}
                          </p>

                          {srv.cached_tools.length > 0 && (
                            <div
                              className="mt-2"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedMcpId(expandedMcpId === srv.id ? null : srv.id)
                                }
                                className="inline-flex items-center gap-1 rounded-full bg-black/[0.045] px-2.5 py-0.5 text-[11px] text-gray-600 transition hover:bg-black/[0.08] hover:text-[#0e385f] dark:bg-white/[0.08] dark:text-gray-300"
                              >
                                <Play className="size-2.5" />
                                <span>
                                  {expandedMcpId === srv.id
                                    ? isZh
                                      ? '收起工具列表'
                                      : 'Hide tools'
                                    : isZh
                                      ? `调试工具 (${srv.cached_tools.length})`
                                      : `Test tools (${srv.cached_tools.length})`}
                                </span>
                              </button>
                              {expandedMcpId === srv.id && (
                                <div className="mt-2 max-h-36 space-y-1 overflow-y-auto rounded-xl bg-white p-2 shadow-2xs dark:bg-gray-900/70">
                                  {srv.cached_tools.map((ct) => (
                                    <button
                                      key={ct.name}
                                      type="button"
                                      onClick={() => {
                                        setMcpInvokeTarget({
                                          serverId: srv.id,
                                          serverName: srv.name,
                                          toolName: ct.name,
                                          schema: ct.inputSchema,
                                        });
                                        setMcpInvokeArgs('{}');
                                        setMcpInvokeOutput('');
                                      }}
                                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-[11px] hover:bg-gray-50"
                                    >
                                      <span className="truncate font-mono text-gray-800">{ct.name}</span>
                                      <span className="shrink-0 text-[#0e385f]">
                                        {isZh ? '试运行' : 'Run'}
                                      </span>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

                          <div className="mt-3 flex items-center justify-between text-xs text-gray-400">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <Cloud className="size-3.5 shrink-0" />
                              <span className="truncate font-mono text-[11px]">{srv.name}</span>
                            </span>
                            <VisibilityBadge accessGrants={srv.access_grants} isZh={isZh} className="size-3" />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* Section B: Custom Python Tools */}
              {(toolSourceFilter === 'all' || toolSourceFilter === 'custom') && (
                <section>
                  <div className="mb-2.5 flex items-center gap-2 text-xs">
                    <span className="font-medium text-gray-800 dark:text-gray-100">
                      {isZh ? '自定义工具' : 'Custom Tools'}
                    </span>
                    <span className="rounded-full bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-500 dark:bg-white/[0.08]">
                      {filteredTools.length}
                    </span>
                    <span className="text-gray-400">
                      {isZh
                        ? '工作空间中自建或导入的 Python 工具'
                        : 'Custom Python tools built or imported in Workspace'}
                    </span>
                  </div>

                  {filteredTools.length === 0 ? (
                    <EmptyState
                      variant="compact"
                      icon={<Wrench className="size-4" strokeWidth={1.6} />}
                      title={isZh ? '暂无自定义工具' : 'No custom tools yet'}
                      description={
                        isZh
                          ? '编写 Python 工具扩展智能体能力'
                          : 'Write Python tools to extend agents'
                      }
                      actionLabel={isZh ? '新建工具' : 'New Tool'}
                      onAction={() => setToolEditorState({ open: true, tool: null })}
                    />
                  ) : (
                    <div
                      className={
                        viewMode === 'grid'
                          ? 'grid grid-cols-[repeat(auto-fill,minmax(16.5rem,1fr))] gap-3'
                          : 'space-y-1.5'
                      }
                    >
                      {filteredTools.map((tl) => (
                        <div
                          key={tl.id}
                          onClick={() => setToolEditorState({ open: true, tool: tl })}
                          className="group relative flex cursor-pointer flex-col rounded-2xl bg-gray-50 p-4 transition hover:bg-gray-100/90 dark:bg-gray-850/65 dark:hover:bg-gray-850"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="truncate text-[0.875rem] font-medium text-gray-900 group-hover:underline dark:text-white">
                                {tl.name}
                              </span>
                              <span className="rounded-md bg-gray-200/70 px-1.5 py-0.5 text-[10px] font-medium text-gray-600 dark:bg-white/[0.1] dark:text-gray-300">
                                {isZh ? '自定义' : 'Custom'}
                              </span>
                            </div>
                            <div
                              className="flex shrink-0 items-center gap-1"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                title={isZh ? 'Valves 参数配置' : 'Valves'}
                                onClick={() => setValvesTarget({ id: tl.id, name: tl.name })}
                                className="rounded-lg p-1 text-gray-400 opacity-0 transition group-hover:opacity-100 hover:text-gray-900 dark:hover:text-white"
                              >
                                <Sliders className="size-3.5" />
                              </button>
                              {tl.write_access !== false && canShareResource('tools') && (
                                <button
                                  type="button"
                                  title={isZh ? '共享与权限' : 'Sharing & Permissions'}
                                  onClick={() =>
                                    setResourceAccessTarget({
                                      kind: 'tool',
                                      id: tl.id,
                                      name: tl.name,
                                      grants: tl.access_grants || [],
                                      allowPublicWrite: true,
                                    })
                                  }
                                  className="rounded-lg p-1 text-gray-400 opacity-0 transition group-hover:opacity-100 hover:text-gray-900 dark:hover:text-white"
                                >
                                  <Shield className="size-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                title={isZh ? '克隆工具' : 'Clone'}
                                onClick={async () => {
                                  try {
                                    await api.cloneTool(tl.id);
                                    await loadAll();
                                    toast.success(isZh ? '已克隆工具' : 'Tool cloned');
                                  } catch (err) {
                                    toast.error(err instanceof Error ? err.message : 'Clone failed');
                                  }
                                }}
                                className="rounded-lg p-1 text-gray-400 opacity-0 transition group-hover:opacity-100 hover:text-gray-900 dark:hover:text-white"
                              >
                                <Copy className="size-3.5" />
                              </button>
                              {tl.write_access !== false && (
                                <button
                                  type="button"
                                  title={isZh ? '删除' : 'Delete'}
                                  onClick={() =>
                                    setConfirmDelete({
                                      title: isZh ? '删除工具？' : 'Delete Tool?',
                                      message: isZh
                                        ? `确定永久删除自定义工具“${tl.name}”？`
                                        : `Delete tool "${tl.name}"?`,
                                      onConfirm: async () => {
                                        await api.deleteTool(tl.id);
                                        await loadAll();
                                        toast.success(isZh ? '已删除工具' : 'Tool deleted');
                                      },
                                    })
                                  }
                                  className="rounded-lg p-1 text-gray-400 opacity-0 transition group-hover:opacity-100 hover:text-red-600"
                                >
                                  <Trash2 className="size-3.5" />
                                </button>
                              )}
                              <PillSwitch
                                checked={tl.is_active}
                                onChange={async (v) => {
                                  if (tl.write_access === false) return;
                                  try {
                                    await api.updateTool(tl.id, { is_active: v });
                                    await loadAll();
                                    notifyUpdated(
                                      isZh,
                                      v
                                        ? isZh
                                          ? '已启用工具'
                                          : 'Tool enabled'
                                        : isZh
                                          ? '已停用工具'
                                          : 'Tool disabled'
                                    );
                                  } catch (err) {
                                    toast.error(err instanceof Error ? err.message : 'Update failed');
                                  }
                                }}
                              />
                            </div>
                          </div>

                          <p className="mt-2 line-clamp-2 min-h-[2rem] text-xs leading-5 text-gray-500 dark:text-gray-400">
                            {tl.description || `${tl.specs.length} method(s)`}
                          </p>

                          <div className="mt-3 flex items-center justify-between text-xs text-gray-400">
                            <span className="flex items-center gap-1.5">
                              <span className="flex size-4 items-center justify-center rounded-full bg-gray-200 text-gray-500 dark:bg-gray-700">
                                <UserIcon className="size-2.5" />
                              </span>
                              <span>
                                {user?.name || 'iBot'} · {formatRelativeTime(tl.updated_at, isZh)}
                              </span>
                            </span>
                            <span className="flex items-center gap-1 font-mono text-[11px]">
                              <VisibilityBadge accessGrants={tl.access_grants} isZh={isZh} className="size-3" />
                              <span>v{tl.version}.0.0</span>
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </div>
        )}
        </>
        )}
      </div>

      {/* MODALS */}

      {/* Agent Editor Modal (matching original iBot commit 6717fe6) */}
      {agentEditorState.open && (
        <AgentEditor
          modal
          initialModel={agentEditorState.model}
          baseModels={models}
          groups={modelGroups}
          knowledgeBases={knowledgeBases}
          tools={tools}
          mcpServers={mcpServers}
          skills={skills}
          functions={functions}
          canShare={canShareResource('models')}
          canSharePublic={canSharePublicResource('models')}
          isZh={isZh}
          onCancel={() => setAgentEditorState({ open: false, model: null })}
          onPromoted={async () => {
            await Promise.all([loadAll(), loadWorkspaceMeta()]);
          }}
          onSubmit={async (payload) => {
            try {
              await api.upsertModel(payload);
              toast.success(
                agentEditorState.model
                  ? isZh
                    ? '智能体已更新'
                    : 'Agent updated'
                  : isZh
                    ? '智能体创建成功'
                    : 'Agent created'
              );
              setAgentEditorState({ open: false, model: null });
              await Promise.all([loadAll(), loadWorkspaceMeta()]);
            } catch (err) {
              toast.error(err instanceof Error ? err.message : String(err));
            }
          }}
        />
      )}

      {/* Tool Editor Modal (matching original iBot commit 32b7969) */}
      {toolEditorState.open && (
        <ToolEditor
          modal
          initialTool={toolEditorState.tool}
          canShare={canShareResource('tools')}
          canSharePublic={canSharePublicResource('tools')}
          isZh={isZh}
          onCancel={() => setToolEditorState({ open: false, tool: null })}
          onPromoted={async () => {
            await loadAll();
          }}
          onSubmit={async (payload) => {
            try {
              if (toolEditorState.tool?.id) {
                const tid = toolEditorState.tool.id;
                await api.updateTool(tid, {
                  name: payload.name,
                  description: payload.description,
                  code: payload.code,
                  meta: payload.meta,
                  commit_message: payload.commit_message,
                });
                if (canShareResource('tools')) {
                  await api.updateToolAccess(tid, payload.access_grants);
                }
                toast.success(isZh ? '工具已更新' : 'Tool updated');
              } else {
                await api.createTool({
                  name: payload.name,
                  description: payload.description,
                  code: payload.code,
                  meta: payload.meta,
                  access_grants: payload.access_grants,
                  commit_message: payload.commit_message,
                });
                toast.success(isZh ? '工具创建成功' : 'Tool created');
              }
              setToolEditorState({ open: false, tool: null });
              await loadAll();
            } catch (err) {
              toast.error(err instanceof Error ? err.message : String(err));
            }
          }}
        />
      )}

      {/* Create Knowledge Base Modal (Local Knowledge Base; external sources managed in Admin Settings) */}
      <Modal
        open={kbModalOpen}
        onClose={() => setKbModalOpen(false)}
        title={isZh ? '创建知识库' : 'Create Knowledge Base'}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleCreateKb} className="space-y-4">
          {isAdmin && (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-black/[0.03] px-3.5 py-2.5 text-[11.5px] text-gray-500 dark:bg-white/[0.04] dark:text-gray-400">
              <span>
                {isZh
                  ? '如需接入 Qdrant / Milvus / pgvector 等外部知识库？'
                  : 'Need to connect Qdrant, Milvus, or pgvector?'}
              </span>
              <button
                type="button"
                onClick={() => {
                  setKbModalOpen(false);
                  openSettings('admin:integrations');
                }}
                className="shrink-0 font-medium text-[#0e385f] hover:underline dark:text-[#84bdf0]"
              >
                {isZh ? '前往集成设置 →' : 'Admin Integrations →'}
              </button>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-gray-700 dark:text-gray-300">
              {isZh ? '您要用于做什么？' : 'What are you working on?'}
            </label>
            <input
              required
              autoFocus
              value={kbName}
              onChange={(e) => setKbName(e.target.value)}
              placeholder={isZh ? '为您的知识库命名' : 'Name your knowledge base'}
              className="h-10 w-full rounded-xl bg-gray-100/80 px-3.5 text-sm text-gray-900 outline-none placeholder:text-gray-400 focus:bg-gray-100 dark:bg-white/[0.06] dark:text-white"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-gray-700 dark:text-gray-300">
              {isZh ? '您想要达到什么目标？' : 'What are you trying to achieve?'}
            </label>
            <textarea
              rows={3}
              value={kbDesc}
              onChange={(e) => setKbDesc(e.target.value)}
              placeholder={isZh ? '描述您的知识库和目标' : 'Describe your knowledge base and goals'}
              className="w-full rounded-xl bg-gray-100/80 px-3.5 py-2.5 text-sm text-gray-900 outline-none placeholder:text-gray-400 focus:bg-gray-100 dark:bg-white/[0.06] dark:text-white"
            />
          </div>

          <AccessControlPanel
            accessGrants={kbGrants}
            onChange={setKbGrants}
            isZh={isZh}
            share={canShareResource('knowledge')}
            sharePublic={canSharePublicResource('knowledge')}
            allowWriteRole={true}
            allowPublicWrite={false}
          />

          <div>
            <button
              type="button"
              onClick={() => setKbAdvancedOpen((v) => !v)}
              className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-gray-900 dark:hover:text-white"
            >
              {kbAdvancedOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              <span>{isZh ? '高级' : 'Advanced'}</span>
            </button>
            {kbAdvancedOpen && (
              <div className="mt-2.5 space-y-3 rounded-2xl bg-gray-50 p-3.5 dark:bg-white/[0.04]">
                <div>
                  <label className="mb-1 block text-[11px] text-gray-500">
                    {isZh ? '向量数据库引擎（保留 4 种企业后端）' : 'Vector Database Backend'}
                  </label>
                  <PillSelect
                    variant="field"
                    value={kbVectorDb}
                    onChange={(v) => setKbVectorDb(v as typeof kbVectorDb)}
                    options={[
                      { value: 'pgvector', label: 'PostgreSQL pgvector (Default)' },
                      { value: 'chroma', label: 'ChromaDB' },
                      { value: 'milvus', label: 'Milvus' },
                      { value: 'qdrant', label: 'Qdrant' },
                    ]}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-[11px] text-gray-500">Chunk Size</label>
                    <input
                      type="number"
                      value={kbChunkSize}
                      onChange={(e) => setKbChunkSize(Number(e.target.value))}
                      className="h-8 w-full rounded-xl bg-white px-3 text-xs outline-none dark:bg-gray-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-gray-500">Chunk Overlap</label>
                    <input
                      type="number"
                      value={kbChunkOverlap}
                      onChange={(e) => setKbChunkOverlap(Number(e.target.value))}
                      className="h-8 w-full rounded-xl bg-white px-3 text-xs outline-none dark:bg-gray-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-gray-500">
                      {isZh ? '最大文件数' : 'Max Files'}
                    </label>
                    <input
                      type="number"
                      value={kbMaxFiles}
                      onChange={(e) => setKbMaxFiles(e.target.value)}
                      placeholder="Unlimited"
                      className="h-8 w-full rounded-xl bg-white px-3 text-xs outline-none dark:bg-gray-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-gray-500">
                      {isZh ? '单文件大小上限 (MB)' : 'Max Size (MB)'}
                    </label>
                    <input
                      type="number"
                      value={kbMaxSizeMb}
                      onChange={(e) => setKbMaxSizeMb(e.target.value)}
                      placeholder="Unlimited"
                      className="h-8 w-full rounded-xl bg-white px-3 text-xs outline-none dark:bg-gray-900"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <SecondaryPillButton type="button" onClick={() => setKbModalOpen(false)}>
              {isZh ? '取消' : 'Cancel'}
            </SecondaryPillButton>
            <PrimaryPillButton type="submit">
              {isZh ? '创建知识库' : 'Create Knowledge'}
            </PrimaryPillButton>
          </div>
        </form>
      </Modal>

      {/* Prompt Editor Modal (with AccessButton, Versions, Diff, Tags, is_active) */}
      <PromptEditorModal
        open={promptModalOpen}
        initialPrompt={editingPrompt}
        canShare={canShareResource('prompts')}
        canSharePublic={canSharePublicResource('prompts')}
        isZh={isZh}
        onClose={() => setPromptModalOpen(false)}
        onSaved={async () => {
          await Promise.all([loadAll(), loadWorkspaceMeta()]);
        }}
      />

      {/* Choose Tool Type Modal (Custom Python Tool vs MCP Server) */}
      <Modal
        open={toolTypePickerOpen}
        onClose={() => setToolTypePickerOpen(false)}
        title={isZh ? '选择要添加的工具类型' : 'Choose Tool Type'}
        maxWidthClass="max-w-md"
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => {
              setToolTypePickerOpen(false);
              setToolEditorState({ open: true, tool: null });
            }}
            className="flex flex-col items-start rounded-2xl bg-gray-50 p-4 text-left transition hover:bg-gray-100 dark:bg-white/[0.05] dark:hover:bg-white/[0.08]"
          >
            <Wrench className="mb-2.5 size-5 text-[#0e385f] dark:text-[#84bdf0]" />
            <div className="text-sm font-medium text-gray-900 dark:text-white">
              {isZh ? '自定义工具' : 'Custom Tool'}
            </div>
            <p className="mt-1 text-xs text-gray-500">
              {isZh ? '使用 Python 编写自定义扩展工具类' : 'Author a custom Python tool class'}
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setToolTypePickerOpen(false);
              openMcpModal(null);
            }}
            className="flex flex-col items-start rounded-2xl bg-gray-50 p-4 text-left transition hover:bg-gray-100 dark:bg-white/[0.05] dark:hover:bg-white/[0.08]"
          >
            <Cloud className="mb-2.5 size-5 text-[#0e385f] dark:text-[#84bdf0]" />
            <div className="text-sm font-medium text-gray-900 dark:text-white">
              {isZh ? 'MCP 工具服务' : 'MCP Server'}
            </div>
            <p className="mt-1 text-xs text-gray-500">
              {isZh
                ? '通过 Streamable HTTP 协议接入企业 MCP 服务'
                : 'Connect an enterprise Streamable HTTP MCP server'}
            </p>
          </button>
        </div>
      </Modal>

      {/* Add / Edit MCP Server Modal (with Auth Type, Custom Headers & Test Connection) */}
      <Modal
        open={mcpModalOpen}
        onClose={() => setMcpModalOpen(false)}
        title={
          editingMcp
            ? isZh
              ? '编辑 MCP 工具服务'
              : 'Edit MCP Server'
            : isZh
              ? '添加 MCP 工具服务'
              : 'Add MCP Server'
        }
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveMcp} className="space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">
              {isZh ? '服务名称' : 'Server Name'}
            </label>
            <input
              required
              value={mcpName}
              onChange={(e) => setMcpName(e.target.value)}
              placeholder="db / erp-mcp"
              className="h-9 w-full rounded-xl bg-gray-100/80 px-3 text-xs outline-none dark:bg-white/[0.06]"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">
              {isZh ? 'Streamable HTTP 端点 URL' : 'Streamable HTTP URL'}
            </label>
            <input
              required
              value={mcpUrl}
              onChange={(e) => setMcpUrl(e.target.value)}
              placeholder="http://127.0.0.1:8765/mcp"
              className="h-9 w-full rounded-xl bg-gray-100/80 px-3 text-xs outline-none dark:bg-white/[0.06]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">
                {isZh ? '鉴权方式' : 'Auth Type'}
              </label>
              <PillSelect
                variant="field"
                value={mcpAuthType}
                onChange={(v) => setMcpAuthType(v as typeof mcpAuthType)}
                options={[
                  { value: 'bearer', label: 'Bearer Token' },
                  { value: 'none', label: isZh ? '无鉴权 (None)' : 'None' },
                  { value: 'custom_header', label: isZh ? '自定义 Header' : 'Custom Header' },
                  { value: 'session', label: isZh ? '会话透传 (Session)' : 'Session' },
                ]}
              />
            </div>
            {mcpAuthType === 'bearer' && (
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">
                  Bearer Token
                </label>
                <input
                  type="password"
                  value={mcpToken}
                  onChange={(e) => setMcpToken(e.target.value)}
                  placeholder={editingMcp?.has_token ? '••••••••（留空不变）' : ''}
                  className="h-9 w-full rounded-xl bg-gray-100/80 px-3 text-xs outline-none dark:bg-white/[0.06]"
                />
              </div>
            )}
          </div>

          {/* Custom Headers Editor */}
          <div className="space-y-2 rounded-2xl bg-gray-50 p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-gray-700">
                {isZh ? '自定义请求头 (Headers)' : 'Custom Headers'}
              </span>
              <button
                type="button"
                onClick={() => setMcpHeaders((p) => [...p, { key: '', value: '' }])}
                className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[11px] text-gray-600 ring-1 ring-black/[0.06] hover:text-gray-900"
              >
                <Plus className="size-3" />
                <span>{isZh ? '添加 Header' : 'Add Header'}</span>
              </button>
            </div>
            {mcpHeaders.length === 0 ? (
              <div className="text-[11px] text-gray-400">
                {isZh ? '未添加额外请求头' : 'No extra headers'}
              </div>
            ) : (
              <div className="space-y-1.5">
                {mcpHeaders.map((row, idx) => (
                  <div key={idx} className="flex items-center gap-1.5">
                    <input
                      value={row.key}
                      onChange={(e) =>
                        setMcpHeaders((p) =>
                          p.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r))
                        )
                      }
                      placeholder="X-API-Key"
                      className="h-8 w-2/5 rounded-lg bg-white px-2.5 font-mono text-[11px] outline-none ring-1 ring-black/[0.06]"
                    />
                    <input
                      value={row.value}
                      onChange={(e) =>
                        setMcpHeaders((p) =>
                          p.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r))
                        )
                      }
                      placeholder="value"
                      className="h-8 flex-1 rounded-lg bg-white px-2.5 font-mono text-[11px] outline-none ring-1 ring-black/[0.06]"
                    />
                    <button
                      type="button"
                      onClick={() => setMcpHeaders((p) => p.filter((_, i) => i !== idx))}
                      className="rounded p-1 text-gray-400 hover:text-red-600"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <label className="flex items-center justify-between rounded-xl bg-gray-50 px-3 py-2.5 text-xs dark:bg-white/[0.04]">
            <span>{isZh ? '调用前需要人工审批确认' : 'Require human approval before call'}</span>
            <PillSwitch
              checked={mcpRequireApproval}
              onChange={async (v) => {
                setMcpRequireApproval(v);
                if (editingMcp) {
                  try {
                    await api.updateMcpServer(editingMcp.id, { require_approval: v });
                    await loadAll();
                    notifyUpdated(isZh, isZh ? 'MCP 审批设置已更新' : 'MCP approval setting updated');
                  } catch (err) {
                    setMcpRequireApproval(!v);
                    toast.error(err instanceof Error ? err.message : 'Update failed');
                  }
                }
              }}
            />
          </label>

          {mcpTestResult && (
            <div
              className={`rounded-xl px-3 py-2 text-xs ${
                mcpTestResult.startsWith('Error:')
                  ? 'bg-red-50 text-red-700'
                  : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              {mcpTestResult}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-2">
            <SecondaryPillButton
              type="button"
              disabled={mcpTesting || !mcpUrl.trim()}
              onClick={handleTestMcp}
            >
              {mcpTesting ? (isZh ? '测试中...' : 'Testing...') : isZh ? '测试连接' : 'Test Connection'}
            </SecondaryPillButton>
            <div className="flex items-center gap-2">
              <SecondaryPillButton type="button" onClick={() => setMcpModalOpen(false)}>
                {isZh ? '取消' : 'Cancel'}
              </SecondaryPillButton>
              <PrimaryPillButton type="submit">{isZh ? '保存' : 'Save'}</PrimaryPillButton>
            </div>
          </div>
        </form>
      </Modal>

      {/* Interactive MCP Tool Invoke Modal */}
      <Modal
        open={Boolean(mcpInvokeTarget)}
        onClose={() => setMcpInvokeTarget(null)}
        title={
          mcpInvokeTarget
            ? `MCP ${isZh ? '工具试运行' : 'Tool Runner'} · ${mcpInvokeTarget.toolName}`
            : ''
        }
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-3">
          <div className="text-xs text-gray-500">
            {isZh ? '服务' : 'Server'}: <strong>{mcpInvokeTarget?.serverName}</strong>
          </div>
          <label className="block space-y-1 text-xs">
            <span className="font-medium text-gray-700">{isZh ? '参数 (JSON)' : 'Arguments (JSON)'}</span>
            <textarea
              rows={5}
              value={mcpInvokeArgs}
              onChange={(e) => setMcpInvokeArgs(e.target.value)}
              className="w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] p-3 font-mono text-xs outline-none"
            />
          </label>
          <div className="flex justify-end gap-2">
            <SecondaryPillButton type="button" onClick={() => setMcpInvokeTarget(null)}>
              {isZh ? '关闭' : 'Close'}
            </SecondaryPillButton>
            <PrimaryPillButton type="button" disabled={mcpInvoking} onClick={handleRunMcpTool}>
              {mcpInvoking ? (isZh ? '执行中...' : 'Running...') : isZh ? '执行调用' : 'Invoke'}
            </PrimaryPillButton>
          </div>
          {mcpInvokeOutput && (
            <pre className="max-h-56 overflow-auto rounded-xl bg-gray-900 p-3 font-mono text-[11px] text-emerald-300">
              {mcpInvokeOutput}
            </pre>
          )}
        </div>
      </Modal>

      {/* Import from URL Modal (Skills / Tools) */}
      <Modal
        open={Boolean(urlImportModal)}
        onClose={() => setUrlImportModal(null)}
        title={
          urlImportModal === 'skill'
            ? isZh
              ? '从 URL 导入技能 (SKILL.md)'
              : 'Import Skill from URL'
            : isZh
              ? '从 URL 导入自定义工具 (.py / .json)'
              : 'Import Tool from URL'
        }
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleImportFromUrlSubmit} className="space-y-4">
          <input
            required
            type="url"
            autoFocus
            value={importUrlValue}
            onChange={(e) => setImportUrlValue(e.target.value)}
            placeholder="https://raw.githubusercontent.com/..."
            className="h-9 w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
          />
          <div className="flex justify-end gap-2">
            <SecondaryPillButton type="button" onClick={() => setUrlImportModal(null)}>
              {isZh ? '取消' : 'Cancel'}
            </SecondaryPillButton>
            <PrimaryPillButton type="submit" disabled={importingUrl}>
              {importingUrl ? (isZh ? '导入中...' : 'Importing...') : isZh ? '导入' : 'Import'}
            </PrimaryPillButton>
          </div>
        </form>
      </Modal>

      {/* Tool Valves Modal */}
      <ValvesModal
        open={Boolean(valvesTarget)}
        toolId={valvesTarget?.id || null}
        toolName={valvesTarget?.name}
        isZh={isZh}
        onClose={() => setValvesTarget(null)}
        onSaved={() => void loadAll()}
      />

      {/* Unified Delete Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title={confirmDelete?.title || ''}
        message={confirmDelete?.message || ''}
        confirmLabel={isZh ? '确认删除' : 'Delete'}
        isZh={isZh}
        onConfirm={async () => {
          if (!confirmDelete) return;
          try {
            await confirmDelete.onConfirm();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Delete failed');
          } finally {
            setConfirmDelete(null);
          }
        }}
        onCancel={() => setConfirmDelete(null)}
      />

      {/* Unified Sharing & Permissions Modal for Workspace Resources */}
      <AccessControlModal
        open={Boolean(resourceAccessTarget)}
        onClose={() => setResourceAccessTarget(null)}
        title={
          resourceAccessTarget
            ? `${isZh ? '共享与权限' : 'Sharing & Permissions'} · ${resourceAccessTarget.name}`
            : undefined
        }
        initialGrants={resourceAccessTarget?.grants || []}
        isZh={isZh}
        share={
          resourceAccessTarget
            ? resourceAccessTarget.kind === 'mcp'
              ? isAdmin
              : canShareResource(
                  resourceAccessTarget.kind === 'model'
                    ? 'models'
                    : resourceAccessTarget.kind === 'knowledge'
                      ? 'knowledge'
                      : resourceAccessTarget.kind === 'prompt'
                        ? 'prompts'
                        : resourceAccessTarget.kind === 'skill'
                          ? 'skills'
                          : 'tools'
                )
            : false
        }
        sharePublic={
          resourceAccessTarget
            ? resourceAccessTarget.kind === 'mcp'
              ? isAdmin
              : canSharePublicResource(
                  resourceAccessTarget.kind === 'model'
                    ? 'models'
                    : resourceAccessTarget.kind === 'knowledge'
                      ? 'knowledge'
                      : resourceAccessTarget.kind === 'prompt'
                        ? 'prompts'
                        : resourceAccessTarget.kind === 'skill'
                          ? 'skills'
                          : 'tools'
                )
            : false
        }
        allowWriteRole={
          resourceAccessTarget?.allowWriteRole !== undefined
            ? resourceAccessTarget.allowWriteRole
            : resourceAccessTarget?.kind !== 'mcp'
        }
        allowPublicWrite={Boolean(resourceAccessTarget?.allowPublicWrite)}
        onSave={async (grants) => {
          if (!resourceAccessTarget) return;
          try {
            if (resourceAccessTarget.kind === 'model') {
              const res = await api.updateModelAccess(resourceAccessTarget.id, grants);
              if (res.removed_from_groups?.length) {
                toast.success(
                  isZh
                    ? `权限已更新。因权限缩小已移出共享分组：${res.removed_from_groups.join('、')}`
                    : `Updated. Removed from shared groups: ${res.removed_from_groups.join(', ')}`
                );
              } else {
                notifyUpdated(isZh, isZh ? '智能体权限已更新' : 'Agent permissions updated');
              }
            } else if (resourceAccessTarget.kind === 'knowledge') {
              await api.updateKnowledgeAccess(resourceAccessTarget.id, grants);
              if (selectedKb?.id === resourceAccessTarget.id) {
                await openKnowledgeDetail(selectedKb.id);
              }
              notifyUpdated(isZh, isZh ? '知识库权限已更新' : 'Knowledge permissions updated');
            } else if (resourceAccessTarget.kind === 'prompt') {
              await api.updatePromptAccess(resourceAccessTarget.id, grants);
              notifyUpdated(isZh, isZh ? '提示词权限已更新' : 'Prompt permissions updated');
            } else if (resourceAccessTarget.kind === 'skill') {
              await api.updateSkillAccess(resourceAccessTarget.id, grants);
              notifyUpdated(isZh, isZh ? '技能权限已更新' : 'Skill permissions updated');
            } else if (resourceAccessTarget.kind === 'tool') {
              await api.updateToolAccess(resourceAccessTarget.id, grants);
              notifyUpdated(isZh, isZh ? '工具权限已更新' : 'Tool permissions updated');
            } else if (resourceAccessTarget.kind === 'mcp') {
              await api.updateMcpAccess(resourceAccessTarget.id, grants);
              notifyUpdated(isZh, isZh ? 'MCP 服务权限已更新' : 'MCP permissions updated');
            }
            await Promise.all([loadAll(), loadWorkspaceMeta()]);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
          }
        }}
      />
    </div>
  );
}
