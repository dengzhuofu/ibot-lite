import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { api, type AccessGrant, type McpServerItem } from '@/api/client';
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

type McpAuthType = 'none' | 'bearer' | 'custom_header' | 'session';

const AUTH_OPTIONS: { value: McpAuthType; labelZh: string; labelEn: string }[] = [
  { value: 'none', labelZh: '无认证', labelEn: 'None' },
  { value: 'bearer', labelZh: 'Bearer Token', labelEn: 'Bearer' },
  { value: 'custom_header', labelZh: '自定义头', labelEn: 'Headers' },
  { value: 'session', labelZh: '会话透传', labelEn: 'Session' },
];

const fieldInputCls =
  'h-9 w-full rounded-xl bg-white px-3 text-xs text-gray-900 outline-none placeholder:text-gray-400 transition dark:bg-white/[0.06] dark:text-gray-100 dark:placeholder:text-gray-500';

export function GlobalMcpSection() {
  const { locale } = useUiStore();
  const isZh = locale === 'zh-CN';

  const [loading, setLoading] = useState(true);
  const [mcps, setMcps] = useState<McpServerItem[]>([]);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<McpServerItem | null>(null);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<McpServerItem | null>(null);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [authType, setAuthType] = useState<McpAuthType>('bearer');
  const [token, setToken] = useState('');
  const [headers, setHeaders] = useState<{ key: string; value: string }[]>([]);
  const [requireApproval, setRequireApproval] = useState(false);
  const [accessGrants, setAccessGrants] = useState<AccessGrant[]>([]);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    count?: number;
    tools?: { name: string; description?: string }[];
    error?: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.listMcpServers().catch(() => []);
      setMcps(list);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const totalTools = useMemo(
    () => mcps.reduce((acc, m) => acc + (m.cached_tools?.length || 0), 0),
    [mcps]
  );

  const notifyExtensionsChanged = () => {
    window.dispatchEvent(new CustomEvent('ibot:extensions-changed'));
  };

  const buildHeadersObj = () => {
    const out: Record<string, string> = {};
    for (const row of headers) {
      const k = row.key.trim();
      if (k) out[k] = row.value;
    }
    return out;
  };

  const openModal = (srv: McpServerItem | null) => {
    setEditing(srv);
    setName(srv?.name || '');
    setUrl(srv?.url || '');
    const at = (srv?.auth_type || 'bearer') as McpAuthType;
    setAuthType(['none', 'bearer', 'custom_header', 'session'].includes(at) ? at : 'bearer');
    setToken('');
    setHeaders(
      srv?.headers
        ? Object.entries(srv.headers).map(([key, value]) => ({ key, value: String(value) }))
        : []
    );
    setRequireApproval(Boolean(srv?.require_approval));
    setAccessGrants(srv?.access_grants || []);
    setTestResult(null);
    setModalOpen(true);
  };

  const handleTest = async () => {
    if (!url.trim()) {
      toast.error(isZh ? '请先填写 MCP 服务地址' : 'Please enter the MCP server URL first');
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testMcpConnection({
        url: url.trim(),
        auth_type: authType,
        auth_token: token.trim(),
        headers: buildHeadersObj(),
      });
      setTestResult({ ok: true, count: res.count, tools: res.tools || [] });
      toast.success(
        isZh ? `连接成功 · 发现 ${res.count} 个工具` : `Connected · ${res.count} tool(s) discovered`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setTestResult({ ok: false, error: msg });
      toast.error(msg);
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    if (!name.trim() || !url.trim()) {
      toast.error(isZh ? '请填写服务名称与接口地址' : 'Name and URL are required');
      return;
    }
    setSaving(true);
    try {
      const headersObj = buildHeadersObj();
      if (editing) {
        await api.updateMcpServer(editing.id, {
          name: name.trim(),
          url: url.trim(),
          transport: 'streamable_http',
          auth_type: authType,
          ...(token.trim() ? { auth_token: token.trim() } : {}),
          headers: headersObj,
          require_approval: requireApproval,
        });
        await api.updateMcpAccess(editing.id, accessGrants);
        notifyUpdated(isZh, isZh ? `已更新 MCP 服务「${name.trim()}」` : `Updated "${name.trim()}"`);
      } else {
        const created = await api.createMcpServer({
          name: name.trim(),
          url: url.trim(),
          transport: 'streamable_http',
          auth_type: authType,
          auth_token: token.trim(),
          headers: headersObj,
          require_approval: requireApproval,
          access_grants: accessGrants,
        });
        const count = created.cached_tools?.length || 0;
        toast.success(
          isZh
            ? `已添加 MCP 服务「${created.name}」（同步 ${count} 个工具）`
            : `Added "${created.name}" (${count} tools synced)`
        );
      }
      setModalOpen(false);
      await refresh();
      notifyExtensionsChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <SettingSection
        title={isZh ? '全局 MCP 工具服务' : 'Global MCP Servers'}
        description={
          isZh
            ? '接入企业 Streamable HTTP MCP 工具服务，支持连接测试、工具发现与可见权限分配；也可在「工作空间 → 工具」中调试调用'
            : 'Connect Streamable HTTP MCP servers with tool discovery and access control; test and invoke tools in Workspace -> Tools.'
        }
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="text-xs text-gray-500 dark:text-gray-400">
            {isZh
              ? `已接入 ${mcps.length} 个 MCP 服务 · 共 ${totalTools} 个可用工具`
              : `${mcps.length} MCP server(s) · ${totalTools} tool(s) available`}
          </div>
          <PrimaryPillButton type="button" onClick={() => openModal(null)}>
            <Plus className="size-3.5" />
            <span>{isZh ? '添加 MCP 服务' : 'Add MCP Server'}</span>
          </PrimaryPillButton>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 px-4 py-7 text-xs text-gray-400">
            <Loader2 className="size-4 animate-spin" />
            <span>{isZh ? '加载中...' : 'Loading...'}</span>
          </div>
        ) : mcps.length === 0 ? (
          <div className="px-5 py-7 text-center">
            <div className="mx-auto flex size-10 items-center justify-center rounded-2xl bg-black/[0.04] text-gray-400 dark:bg-white/[0.06]">
              <Plug className="size-4.5" strokeWidth={1.6} />
            </div>
            <div className="mt-2.5 text-xs font-medium text-gray-700 dark:text-gray-200">
              {isZh ? '暂未接入 MCP 工具服务' : 'No MCP servers configured'}
            </div>
            <p className="mx-auto mt-1 max-w-md text-[11.5px] leading-relaxed text-gray-400 dark:text-gray-500">
              {isZh
                ? '添加后将自动拉取服务端工具列表，授权用户可在对话与智能体中直接调用。'
                : 'Added servers automatically discover available tools for authorized users in Chat and Agents.'}
            </p>
          </div>
        ) : (
          mcps.map((m) => {
            const toolCount = (m.cached_tools || []).length;
            return (
              <div
                key={m.id}
                className={`flex items-center justify-between gap-3 px-4 py-3.5 transition-opacity ${
                  m.is_active ? '' : 'opacity-55'
                }`}
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-black/[0.04] text-gray-600 dark:bg-white/[0.07] dark:text-gray-300">
                    <Plug className="size-4" strokeWidth={1.7} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-[13px] font-medium text-gray-900 dark:text-gray-100">
                        {m.name}
                      </span>
                      <span className="rounded-full bg-[#0e385f]/[0.08] px-2 py-0.5 text-[10.5px] font-medium text-[#0e385f] dark:bg-[#84bdf0]/15 dark:text-[#84bdf0]">
                        {toolCount} {isZh ? '个工具' : 'tools'}
                      </span>
                      <VisibilityBadge accessGrants={m.access_grants} isZh={isZh} />
                      {m.require_approval && (
                        <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-[10.5px] text-amber-700 dark:text-amber-300">
                          {isZh ? '需审批' : 'Approval'}
                        </span>
                      )}
                      {!m.is_active && (
                        <span className="rounded-full bg-black/[0.06] px-2 py-0.5 text-[10.5px] text-gray-500 dark:bg-white/[0.1] dark:text-gray-400">
                          {isZh ? '已停用' : 'Disabled'}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-gray-500 dark:text-gray-400">
                      {m.url}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <SecondaryPillButton
                    type="button"
                    disabled={syncingId === m.id}
                    onClick={async () => {
                      setSyncingId(m.id);
                      try {
                        const res = await api.syncMcpServer(m.id);
                        toast.success(
                          isZh ? `已同步 ${res.count} 个工具` : `Synced ${res.count} tools`
                        );
                        await refresh();
                        notifyExtensionsChanged();
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : String(err));
                      } finally {
                        setSyncingId(null);
                      }
                    }}
                  >
                    <RefreshCw className={`size-3 ${syncingId === m.id ? 'animate-spin' : ''}`} />
                    <span>{isZh ? '同步' : 'Sync'}</span>
                  </SecondaryPillButton>
                  <SecondaryPillButton type="button" onClick={() => openModal(m)}>
                    <Pencil className="size-3" />
                    <span>{isZh ? '配置' : 'Configure'}</span>
                  </SecondaryPillButton>
                  <PillSwitch
                    checked={m.is_active}
                    disabled={togglingId === m.id}
                    ariaLabel={m.is_active ? 'Disable MCP server' : 'Enable MCP server'}
                    onChange={async (v) => {
                      setTogglingId(m.id);
                      try {
                        await api.updateMcpServer(m.id, { is_active: v });
                        await refresh();
                        notifyExtensionsChanged();
                        notifyUpdated(
                          isZh,
                          v
                            ? isZh
                              ? `已启用 MCP「${m.name}」`
                              : `Enabled "${m.name}"`
                            : isZh
                              ? `已停用 MCP「${m.name}」`
                              : `Disabled "${m.name}"`
                        );
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : String(err));
                      } finally {
                        setTogglingId(null);
                      }
                    }}
                  />
                  <button
                    type="button"
                    title={isZh ? '删除' : 'Delete'}
                    onClick={() => setDeleteTarget(m)}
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

      {/* Add / Edit Global MCP Server Modal */}
      <Modal
        open={modalOpen}
        onClose={() => !saving && setModalOpen(false)}
        title={
          editing
            ? isZh
              ? '编辑 MCP 工具服务'
              : 'Edit MCP Server'
            : isZh
              ? '添加 MCP 工具服务'
              : 'Add MCP Server'
        }
        subtitle={
          isZh
            ? '支持 Streamable HTTP 协议，保存时自动发现并缓存服务端工具'
            : 'Streamable HTTP protocol; automatically discovers and caches tools on save.'
        }
        maxWidthClass="max-w-xl"
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <SecondaryPillButton
              type="button"
              disabled={testing || !url.trim()}
              onClick={() => void handleTest()}
            >
              {testing ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="size-3.5" />
              )}
              <span>
                {testing
                  ? isZh
                    ? '测试中...'
                    : 'Testing...'
                  : isZh
                    ? '测试连接并发现工具'
                    : 'Test Connection'}
              </span>
            </SecondaryPillButton>
            <div className="flex items-center gap-2">
              <SecondaryPillButton
                type="button"
                disabled={saving}
                onClick={() => setModalOpen(false)}
              >
                {isZh ? '取消' : 'Cancel'}
              </SecondaryPillButton>
              <PrimaryPillButton
                type="button"
                disabled={saving || !name.trim() || !url.trim()}
                onClick={() => void handleSave()}
              >
                {saving && <Loader2 className="size-3.5 animate-spin" />}
                <span>
                  {editing
                    ? isZh
                      ? '保存修改'
                      : 'Save Changes'
                    : isZh
                      ? '添加服务'
                      : 'Add Server'}
                </span>
              </PrimaryPillButton>
            </div>
          </div>
        }
      >
        <div className="space-y-4 pb-1">
          {/* 1. Connection & Auth */}
          <div className="space-y-3 rounded-2xl bg-black/[0.025] p-4 dark:bg-white/[0.03]">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-[11.5px] text-gray-500 dark:text-gray-400">
                  {isZh ? '服务名称 *' : 'Server Name *'}
                </span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={isZh ? '如：ERP 业务工具集' : 'e.g. Enterprise ERP Tools'}
                  className={fieldInputCls}
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11.5px] text-gray-500 dark:text-gray-400">
                  {isZh ? '协议类型' : 'Transport'}
                </span>
                <div className="flex h-9 items-center rounded-xl bg-white/70 px-3 text-xs text-gray-600 dark:bg-white/[0.04] dark:text-gray-300">
                  Streamable HTTP (MCP)
                </div>
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-[11.5px] text-gray-500 dark:text-gray-400">
                {isZh ? '服务地址 (Endpoint URL) *' : 'Endpoint URL *'}
              </span>
              <input
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  setTestResult(null);
                }}
                placeholder="https://mcp.internal/mcp"
                className={`${fieldInputCls} font-mono`}
              />
            </label>

            <div>
              <div className="mb-1.5 text-[11.5px] text-gray-500 dark:text-gray-400">
                {isZh ? '认证方式' : 'Authentication'}
              </div>
              <div className="grid grid-cols-4 gap-1 rounded-xl bg-black/[0.045] p-1 dark:bg-white/[0.05]">
                {AUTH_OPTIONS.map((opt) => {
                  const active = authType === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setAuthType(opt.value);
                        setTestResult(null);
                      }}
                      className={`rounded-lg py-1.5 text-xs font-medium transition ${
                        active
                          ? 'bg-white text-gray-900 shadow-2xs dark:bg-white/[0.14] dark:text-white'
                          : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
                      }`}
                    >
                      {isZh ? opt.labelZh : opt.labelEn}
                    </button>
                  );
                })}
              </div>
            </div>

            {authType === 'bearer' && (
              <label className="block space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11.5px] text-gray-500 dark:text-gray-400">
                    Bearer Token
                  </span>
                  {editing?.has_token && !token && (
                    <span className="inline-flex items-center gap-1 text-[10.5px] text-emerald-600 dark:text-emerald-400">
                      <KeyRound className="size-3" />
                      {isZh ? '已配置 · 留空保持不变' : 'Saved · leave blank to keep'}
                    </span>
                  )}
                </div>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder={
                    editing?.has_token
                      ? isZh
                        ? '••••••••（留空保留原 Token）'
                        : '•••••••• (unchanged)'
                      : 'sk-... / Bearer Token'
                  }
                  className={fieldInputCls}
                />
              </label>
            )}

            {(authType === 'custom_header' || headers.length > 0) && (
              <div className="space-y-2 pt-0.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11.5px] text-gray-500 dark:text-gray-400">
                    {isZh ? '自定义请求头 (Headers)' : 'Custom Headers'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setHeaders((prev) => [...prev, { key: '', value: '' }])}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0e385f] hover:underline dark:text-[#84bdf0]"
                  >
                    <Plus className="size-3" />
                    <span>{isZh ? '添加请求头' : 'Add Header'}</span>
                  </button>
                </div>
                {headers.map((h, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      value={h.key}
                      onChange={(e) =>
                        setHeaders((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, key: e.target.value } : row))
                        )
                      }
                      placeholder="X-API-Key"
                      className={`${fieldInputCls} font-mono`}
                    />
                    <input
                      value={h.value}
                      onChange={(e) =>
                        setHeaders((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, value: e.target.value } : row
                          )
                        )
                      }
                      placeholder="Value"
                      className={fieldInputCls}
                    />
                    <button
                      type="button"
                      onClick={() => setHeaders((prev) => prev.filter((_, i) => i !== idx))}
                      className="flex size-8 shrink-0 items-center justify-center rounded-lg text-gray-400 hover:bg-black/[0.05] hover:text-gray-700"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <div>
                <div className="text-xs text-gray-800 dark:text-gray-200">
                  {isZh ? '调用前需要用户确认审批' : 'Require Approval Before Invocation'}
                </div>
                <div className="text-[11px] text-gray-400">
                  {isZh ? '适用于写入或敏感操作类工具' : 'Recommended for write or sensitive tools'}
                </div>
              </div>
              <PillSwitch checked={requireApproval} onChange={setRequireApproval} />
            </div>
          </div>

          {/* 2. Test Result Preview */}
          {testResult && (
            <div
              className={`rounded-2xl p-3.5 text-xs ${
                testResult.ok
                  ? 'bg-emerald-500/8 text-emerald-800 dark:text-emerald-300'
                  : 'bg-red-500/8 text-red-600 dark:text-red-400'
              }`}
            >
              {testResult.ok ? (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5 font-medium">
                    <CheckCircle2 className="size-3.5 shrink-0" />
                    <span>
                      {isZh
                        ? `连接验证成功 · 发现 ${testResult.count || 0} 个可用工具`
                        : `Connected · ${testResult.count || 0} tool(s) discovered`}
                    </span>
                  </div>
                  {(testResult.tools || []).length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {(testResult.tools || []).slice(0, 12).map((t) => (
                        <span
                          key={t.name}
                          title={t.description || t.name}
                          className="inline-flex items-center gap-1 rounded-full bg-white/80 px-2.5 py-0.5 font-mono text-[11px] text-gray-700 dark:bg-white/[0.1] dark:text-gray-200"
                        >
                          <Wrench className="size-2.5 opacity-60" />
                          {t.name}
                        </span>
                      ))}
                      {(testResult.tools || []).length > 12 && (
                        <span className="px-1.5 py-0.5 text-[11px] opacity-75">
                          +{(testResult.tools || []).length - 12}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                  <span className="break-words leading-relaxed">{testResult.error}</span>
                </div>
              )}
            </div>
          )}

          {/* 3. Access Control */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-700 dark:text-gray-200">
                <ShieldCheck className="size-3.5 text-[#0e385f] dark:text-[#84bdf0]" />
                <span>{isZh ? '可见与调用权限' : 'Access Control'}</span>
              </span>
              <span className="text-[11px] text-gray-400">
                {isZh ? '授权成员可在对话和智能体中使用' : 'Authorized users can invoke tools'}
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
        title={isZh ? '删除 MCP 工具服务？' : 'Delete MCP Server?'}
        message={
          isZh
            ? `确定移除 MCP 服务「${deleteTarget?.name || ''}」？已绑定该服务的智能体将无法继续调用其工具。`
            : `Remove MCP server "${deleteTarget?.name || ''}"?`
        }
        confirmLabel={isZh ? '确认删除' : 'Delete'}
        danger
        isZh={isZh}
        onCancel={() => setDeleteTarget(null)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          try {
            await api.deleteMcpServer(deleteTarget.id);
            toast.success(isZh ? '已移除 MCP 服务' : 'MCP server deleted');
            setDeleteTarget(null);
            await refresh();
            notifyExtensionsChanged();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
          }
        }}
      />
    </>
  );
}
