import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Check,
  GripVertical,
  Pencil,
  Plus,
  Search,
  Trash2,
  User as UserIcon,
  Users as UsersIcon,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { notifyUpdated } from '@/utils/notify';
import {
  api,
  type AnalyticsOverview,
  type FunctionItem,
  type GroupItem,
  type LoginLogItem,
  type OperationLogItem,
  type UserProfile,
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
import { useAuthStore } from '@/stores/auth';
import { useUiStore } from '@/stores/ui';

type AdminTab = 'users' | 'analytics' | 'functions' | 'terms' | 'logs';

export function AdminPage() {
  const { tab: routeTab } = useParams<{ tab?: string }>();
  const navigate = useNavigate();
  const { config, refreshUser } = useAuthStore();
  const { openSettings, locale } = useUiStore();
  const isZh = locale === 'zh-CN';

  const tab: AdminTab = (
    ['users', 'analytics', 'functions', 'terms', 'logs'].includes(routeTab || '')
      ? routeTab
      : 'users'
  ) as AdminTab;

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [groups, setGroups] = useState<GroupItem[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [dragOverGroupId, setDragOverGroupId] = useState<string | null>(null);
  const [roleFilter, setRoleFilter] = useState<'all' | 'pending' | 'user' | 'admin'>('all');
  const [userSearch, setUserSearch] = useState('');

  const [analytics, setAnalytics] = useState<AnalyticsOverview | null>(null);
  const [functions, setFunctions] = useState<FunctionItem[]>([]);
  const [loginLogs, setLoginLogs] = useState<LoginLogItem[]>([]);
  const [opLogs, setOpLogs] = useState<OperationLogItem[]>([]);
  const [logView, setLogView] = useState<'login' | 'operations'>('login');

  // Modals
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<GroupItem | null>(null);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');
  const [groupPerms, setGroupPerms] = useState<Record<string, Record<string, boolean>>>({
    workspace: {
      models: true,
      knowledge: true,
      prompts: true,
      skills: true,
      apps: true,
      tools: false,
    },
    sharing: {
      models: true,
      knowledge: true,
      prompts: true,
      skills: true,
      apps: false,
      tools: false,
      public_models: false,
      public_knowledge: false,
      public_prompts: false,
      public_skills: false,
      public_apps: false,
      public_tools: false,
    },
    chat: {
      file_upload: true,
      web_search: true,
      temporary: true,
    },
  });

  const openGroupModal = (g?: GroupItem | null) => {
    setEditingGroup(g || null);
    setNewGroupName(g?.name || '');
    setNewGroupDesc(g?.description || '');
    const raw = (g?.permissions || {}) as Record<string, Record<string, boolean>>;
    setGroupPerms({
      workspace: {
        models: raw.workspace?.models ?? true,
        knowledge: raw.workspace?.knowledge ?? true,
        prompts: raw.workspace?.prompts ?? true,
        skills: raw.workspace?.skills ?? true,
        apps: raw.workspace?.apps ?? true,
        tools: raw.workspace?.tools ?? false,
      },
      sharing: {
        models: raw.sharing?.models ?? true,
        knowledge: raw.sharing?.knowledge ?? true,
        prompts: raw.sharing?.prompts ?? true,
        skills: raw.sharing?.skills ?? true,
        apps: raw.sharing?.apps ?? false,
        tools: raw.sharing?.tools ?? false,
        public_models: raw.sharing?.public_models ?? false,
        public_knowledge: raw.sharing?.public_knowledge ?? false,
        public_prompts: raw.sharing?.public_prompts ?? false,
        public_skills: raw.sharing?.public_skills ?? false,
        public_apps: raw.sharing?.public_apps ?? false,
        public_tools: raw.sharing?.public_tools ?? false,
      },
      chat: {
        file_upload: raw.chat?.file_upload ?? true,
        web_search: raw.chat?.web_search ?? true,
        temporary: raw.chat?.temporary ?? true,
      },
    });
    setGroupModalOpen(true);
  };

  const [fnModalOpen, setFnModalOpen] = useState(false);
  const [fnName, setFnName] = useState('');
  const [fnType, setFnType] = useState('filter');
  const [fnDesc, setFnDesc] = useState('');
  const [fnCode, setFnCode] = useState('def inlet(body):\n    return body\n');

  const [terms, setTerms] = useState(
    config?.ai_terms ?? {
      enabled: false,
      version: '1.0',
      title_zh: 'iBot 企业人工智能使用须知',
      title_en: 'iBot Enterprise AI Usage Terms',
      content_zh: '',
      content_en: '',
    }
  );

  const loadData = async (current: AdminTab) => {
    try {
      if (current === 'users') {
        const [u, g] = await Promise.all([api.listUsers(), api.listGroups()]);
        setUsers(u);
        setGroups(g);
      } else if (current === 'analytics') {
        setAnalytics(await api.getAnalyticsOverview());
      } else if (current === 'functions') {
        setFunctions(await api.listFunctions());
      } else if (current === 'logs') {
        const [ll, ol] = await Promise.all([api.listLoginLogs(), api.listOperationLogs()]);
        setLoginLogs(ll);
        setOpLogs(ol);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    loadData(tab);
  }, [tab]);

  const pendingCount = useMemo(() => users.filter((u) => u.role === 'pending').length, [users]);

  const filteredUsers = useMemo(() => {
    const activeGroup = selectedGroupId ? groups.find((g) => g.id === selectedGroupId) : null;
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (activeGroup && !activeGroup.member_ids.includes(u.id)) return false;
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (q && !u.name.toLowerCase().includes(q) && !u.email.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [users, groups, selectedGroupId, roleFilter, userSearch]);

  const handleDropUserOnGroup = async (groupId: string, userId: string) => {
    const grp = groups.find((g) => g.id === groupId);
    if (!grp) return;
    if (grp.member_ids.includes(userId)) {
      toast.info('User already in this group');
      return;
    }
    try {
      const updated = await api.updateGroupMembers(groupId, [...grp.member_ids, userId]);
      setGroups((prev) => prev.map((g) => (g.id === updated.id ? updated : g)));
      toast.success(`Added user to ${grp.name}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const tabItems: { key: AdminTab; label: string }[] = [
    { key: 'users', label: isZh ? '用户' : 'Users' },
    { key: 'analytics', label: isZh ? '数据分析' : 'Analytics' },
    { key: 'functions', label: isZh ? '函数' : 'Functions' },
    { key: 'terms', label: isZh ? 'AI 须知' : 'AI Notice' },
    { key: 'logs', label: isZh ? '日志' : 'Logs' },
  ];

  return (
    <div className="flex h-full flex-col overflow-hidden bg-white dark:bg-gray-900">
      {/* Clean borderless Top Nav matching 11_admin_users.png */}
      <nav className="flex shrink-0 items-center justify-between px-6 pt-4 pb-2">
        <div className="flex items-center gap-6 overflow-x-auto">
          {tabItems.map((item) => {
            const active = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => navigate(`/admin/${item.key}`)}
                className={`shrink-0 text-[16px] transition-colors ${
                  active
                    ? 'font-semibold text-gray-900 dark:text-white'
                    : 'font-normal text-gray-400 hover:text-gray-700 dark:text-gray-500 dark:hover:text-gray-200'
                }`}
              >
                {item.label}
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => openSettings('admin:general')}
            className="shrink-0 text-[16px] font-normal text-gray-400 transition-colors hover:text-gray-700 dark:text-gray-500 dark:hover:text-gray-200"
          >
            {isZh ? '设置' : 'Settings'}
          </button>
        </div>

        {tab === 'functions' && (
          <PrimaryPillButton type="button" onClick={() => setFnModalOpen(true)}>
            <Plus className="size-3.5" />
            <span>{isZh ? '新建函数' : 'New Function'}</span>
          </PrimaryPillButton>
        )}
      </nav>

      <div className="flex-1 overflow-y-auto px-5 py-5">
        {/* USERS & GROUPS: Exact 2-column layout with visual 3-layer sloped folder cards */}
        {tab === 'users' && (
          <div className="mx-auto flex max-w-6xl flex-col gap-6 lg:flex-row">
            {/* Left Groups Folder Rail */}
            <aside className="w-full shrink-0 space-y-3 lg:w-56">
              <button
                type="button"
                onClick={() => setSelectedGroupId(null)}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[13px] transition ${
                  selectedGroupId === null
                    ? 'bg-black/[0.05] font-medium text-gray-900 dark:bg-white/[0.08] dark:text-white'
                    : 'text-gray-600 hover:bg-black/[0.03] dark:text-gray-300'
                }`}
              >
                <span className="flex items-center gap-2">
                  <UsersIcon className="size-4 opacity-70" />
                  <span>{isZh ? '全部用户' : 'All Users'}</span>
                </span>
                <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] dark:bg-white/[0.08]">
                  {users.length}
                </span>
              </button>

              <div className="flex items-center justify-between px-2 pt-2 text-xs text-gray-500">
                <span>{isZh ? '用户分组' : 'Groups'}</span>
                <button
                  type="button"
                  onClick={() => openGroupModal(null)}
                  className="rounded-md p-1 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                >
                  <Plus className="size-3.5" />
                </button>
              </div>

              <div className="space-y-2.5">
                {groups.map((g) => {
                  const selected = selectedGroupId === g.id;
                  const dragOver = dragOverGroupId === g.id;
                  return (
                    <div
                      key={g.id}
                      onClick={() => setSelectedGroupId(selected ? null : g.id)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOverGroupId(g.id);
                      }}
                      onDragLeave={() => setDragOverGroupId(null)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragOverGroupId(null);
                        const uid = e.dataTransfer.getData('text/ibot-user-id');
                        if (uid) handleDropUserOnGroup(g.id, uid);
                      }}
                      className={`group relative cursor-pointer pt-2 transition-transform ${
                        selected || dragOver ? 'scale-[1.01]' : ''
                      }`}
                    >
                      {/* Visual 3-layer sloped folder tab matching Users.svelte */}
                      <div className="relative">
                        <div className="ml-2 h-2.5 w-16 rounded-t-lg bg-amber-300/75 dark:bg-amber-600/45" />
                        <div className="-mt-1 h-2 rounded-t-xl bg-amber-200/80 dark:bg-amber-700/35" />
                        <div
                          className={`-mt-1 rounded-2xl border px-3.5 py-3 shadow-xs transition ${
                            selected || dragOver
                              ? 'border-[#0e385f]/35 bg-amber-50/90 dark:border-[#2a689e]/50 dark:bg-gray-850'
                              : 'border-black/[0.06] bg-gray-50 hover:bg-gray-100/80 dark:border-white/[0.07] dark:bg-gray-850/70'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-[13px] font-medium text-gray-900 dark:text-white">
                              {g.name}
                            </span>
                            <div className="flex items-center gap-1">
                              <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[10px] text-gray-600 dark:bg-white/[0.08] dark:text-gray-300">
                                {g.member_ids.length}
                              </span>
                              <button
                                type="button"
                                title={isZh ? '编辑分组与权限' : 'Edit group & permissions'}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openGroupModal(g);
                                }}
                                className="hidden rounded p-0.5 text-gray-400 group-hover:block hover:text-gray-900 dark:hover:text-white"
                              >
                                <Pencil className="size-3" />
                              </button>
                              <button
                                type="button"
                                onClick={async (e) => {
                                  e.stopPropagation();
                                  await api.deleteGroup(g.id);
                                  if (selectedGroupId === g.id) setSelectedGroupId(null);
                                  await loadData('users');
                                }}
                                className="hidden rounded p-0.5 text-gray-400 group-hover:block hover:text-red-600"
                              >
                                <Trash2 className="size-3" />
                              </button>
                            </div>
                          </div>
                          {g.description && (
                            <p className="mt-0.5 truncate text-[11px] text-gray-500">
                              {g.description}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </aside>

            {/* Right User Directory Grid Table */}
            <div className="min-w-0 flex-1 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-full bg-black/[0.045] p-0.5 text-xs dark:bg-white/[0.06]">
                  {(
                    [
                      { key: 'all', label: isZh ? '全部' : 'All' },
                      {
                        key: 'pending',
                        label: isZh ? `待审批 (${pendingCount})` : `Pending (${pendingCount})`,
                      },
                      { key: 'user', label: isZh ? '用户' : 'User' },
                      { key: 'admin', label: isZh ? '管理员' : 'Admin' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setRoleFilter(item.key)}
                      className={`rounded-full px-3.5 py-1 transition ${
                        roleFilter === item.key
                          ? 'bg-white font-medium text-gray-900 shadow-xs dark:bg-gray-800 dark:text-white'
                          : 'text-gray-500 hover:text-gray-800 dark:text-gray-400'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                <div className="flex h-8 w-56 items-center gap-2 rounded-full bg-black/[0.045] px-3 dark:bg-white/[0.06]">
                  <Search className="size-3.5 text-gray-400" />
                  <input
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder={isZh ? '搜索用户...' : 'Search users...'}
                    className="w-full bg-transparent text-xs outline-none"
                  />
                </div>
              </div>

              <div className="divide-y divide-black/[0.05] overflow-hidden rounded-2xl border border-black/[0.06] dark:divide-white/[0.05] dark:border-white/[0.07]">
                {filteredUsers.map((u) => (
                  <div
                    key={u.id}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData('text/ibot-user-id', u.id)}
                    className="grid grid-cols-[auto_1fr_auto_auto] items-center gap-3 px-4 py-3 text-[13px] transition hover:bg-gray-50/70 dark:hover:bg-white/[0.02]"
                  >
                    <GripVertical className="size-3.5 cursor-grab text-gray-300" />
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="relative flex size-8 shrink-0 items-center justify-center rounded-full bg-gray-200/80 text-gray-500 dark:bg-gray-700 dark:text-gray-300">
                        <UserIcon className="size-4" strokeWidth={1.6} />
                        <span
                          className={`absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-white dark:border-gray-900 ${
                            u.is_active ? 'bg-emerald-500' : 'bg-gray-400'
                          }`}
                        />
                      </div>
                      <div className="min-w-0">
                        <div className="truncate font-normal text-gray-900 dark:text-white">
                          {u.name}
                        </div>
                        <div className="truncate text-[11px] text-gray-500">{u.email}</div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {u.role === 'pending' && (
                        <button
                          type="button"
                          onClick={async () => {
                            const updated = await api.updateUser(u.id, { role: 'user' });
                            setUsers((p) => p.map((x) => (x.id === u.id ? updated : x)));
                            toast.success(isZh ? '已批准用户' : 'Approved user');
                          }}
                          className="inline-flex h-7 items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 text-xs text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                        >
                          <Check className="size-3" />
                          <span>{isZh ? '批准' : 'Approve'}</span>
                        </button>
                      )}
                      <PillSelect
                        value={u.role}
                        options={[
                          { value: 'admin', label: isZh ? '管理员' : 'Admin' },
                          { value: 'user', label: isZh ? '用户' : 'User' },
                          { value: 'pending', label: isZh ? '待审批' : 'Pending' },
                        ]}
                        onChange={async (role) => {
                          try {
                            const updated = await api.updateUser(u.id, { role });
                            setUsers((p) => p.map((x) => (x.id === u.id ? updated : x)));
                            notifyUpdated(isZh, isZh ? '用户角色已更新' : 'Role updated');
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : String(err));
                          }
                        }}
                      />
                    </div>

                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await api.deleteUser(u.id);
                          setUsers((p) => p.filter((x) => x.id !== u.id));
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : String(err));
                        }
                      }}
                      className="rounded-full p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* ANALYTICS */}
        {tab === 'analytics' && analytics && (
          <div className="mx-auto max-w-5xl space-y-6">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { label: 'Total Users', value: analytics.summary.total_users },
                { label: 'Active (7d)', value: analytics.summary.active_users_7d },
                { label: 'Total Messages', value: analytics.summary.total_messages },
                { label: 'Total Tokens', value: analytics.summary.total_tokens.toLocaleString() },
              ].map((card) => (
                <div
                  key={card.label}
                  className="rounded-2xl bg-gray-50 p-4 dark:bg-gray-850/65"
                >
                  <div className="text-xs text-gray-500">{card.label}</div>
                  <div className="mt-1.5 text-2xl font-normal tracking-tight text-gray-900 dark:text-white">
                    {card.value}
                  </div>
                </div>
              ))}
            </div>

            <div className="grid gap-5 lg:grid-cols-2">
              <div className="rounded-2xl bg-gray-50 p-5 dark:bg-gray-850/65">
                <div className="mb-4 text-sm font-normal text-gray-700 dark:text-gray-200">
                  Daily Messages Trend
                </div>
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={analytics.daily_trend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.12)" />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Area
                        type="monotone"
                        dataKey="messages"
                        stroke="#0e385f"
                        fill="rgba(14,56,95,0.18)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="rounded-2xl bg-gray-50 p-5 dark:bg-gray-850/65">
                <div className="mb-4 text-sm font-normal text-gray-700 dark:text-gray-200">
                  Top Models Usage
                </div>
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={analytics.top_models}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.12)" />
                      <XAxis dataKey="model" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="count" fill="#5bc4bf" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* FUNCTIONS */}
        {tab === 'functions' && (
          <div className="mx-auto grid max-w-5xl grid-cols-[repeat(auto-fill,minmax(16.5rem,1fr))] gap-3">
            {functions.map((fn) => (
              <div
                key={fn.id}
                className="group flex flex-col justify-between rounded-2xl bg-gray-50 p-4 transition hover:bg-gray-100/85 dark:bg-gray-850/65 dark:hover:bg-gray-850"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[14px] font-medium text-gray-900 dark:text-white">
                      {fn.name}
                    </span>
                    <span className="rounded-full bg-[#0e385f]/[0.08] px-2 py-0.5 text-[10px] text-[#0e385f] dark:bg-[#2a689e]/20 dark:text-[#84bdf0]">
                      {fn.func_type}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-gray-500">
                    {fn.description || 'Python inlet/outlet pipeline function'}
                  </p>
                </div>
                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    onClick={async () => {
                      await api.deleteFunction(fn.id);
                      await loadData('functions');
                    }}
                    className="text-gray-400 opacity-0 transition group-hover:opacity-100 hover:text-red-600"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* AI NOTICE */}
        {tab === 'terms' && (
          <div className="mx-auto max-w-3xl">
            <SettingSection
              title="Enterprise AI Usage Terms"
              description="Require users to confirm compliance terms before using iBot"
            >
              <SettingRow label="Enable AI Terms Gate">
                <PillSwitch
                  checked={terms.enabled}
                  onChange={async (enabled) => {
                    const next = { ...terms, enabled };
                    setTerms(next);
                    try {
                      await api.updateTerms(next);
                      await refreshUser();
                      notifyUpdated(isZh, isZh ? 'AI 使用须知已更新' : 'AI Terms updated');
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : String(err));
                    }
                  }}
                />
              </SettingRow>
              <SettingRow label="Version">
                <input
                  type="text"
                  value={terms.version}
                  onChange={(e) => setTerms({ ...terms, version: e.target.value })}
                  onBlur={async () => {
                    try {
                      await api.updateTerms(terms);
                      await refreshUser();
                      notifyUpdated(isZh, isZh ? 'AI 使用须知已更新' : 'AI Terms updated');
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : String(err));
                    }
                  }}
                  className="h-8 w-28 rounded-full bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-right text-xs outline-none"
                />
              </SettingRow>
              <div className="px-4 py-3.5">
                <div className="mb-1.5 text-xs text-gray-500">
                  {isZh ? '中文条款（失焦自动保存）' : 'Chinese Content (auto-saves on blur)'}
                </div>
                <textarea
                  rows={5}
                  value={terms.content_zh}
                  onChange={(e) => setTerms({ ...terms, content_zh: e.target.value })}
                  onBlur={async () => {
                    try {
                      await api.updateTerms(terms);
                      await refreshUser();
                      notifyUpdated(isZh, isZh ? 'AI 使用须知已更新' : 'AI Terms updated');
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : String(err));
                    }
                  }}
                  className="w-full resize-none border-0 bg-transparent text-[13px] leading-relaxed outline-none"
                />
              </div>
            </SettingSection>
          </div>
        )}

        {/* LOGS */}
        {tab === 'logs' && (
          <div className="mx-auto max-w-5xl space-y-4">
            <div className="inline-flex rounded-full bg-black/[0.045] p-0.5 text-xs dark:bg-white/[0.06]">
              <button
                type="button"
                onClick={() => setLogView('login')}
                className={`rounded-full px-3.5 py-1 transition ${
                  logView === 'login'
                    ? 'bg-white font-medium text-gray-900 shadow-xs dark:bg-gray-800 dark:text-white'
                    : 'text-gray-500'
                }`}
              >
                Login Logs
              </button>
              <button
                type="button"
                onClick={() => setLogView('operations')}
                className={`rounded-full px-3.5 py-1 transition ${
                  logView === 'operations'
                    ? 'bg-white font-medium text-gray-900 shadow-xs dark:bg-gray-800 dark:text-white'
                    : 'text-gray-500'
                }`}
              >
                Operation Logs
              </button>
            </div>

            <SettingSection>
              {logView === 'login'
                ? loginLogs.slice(0, 30).map((log) => (
                    <SettingRow
                      key={log.id}
                      label={`${log.email || 'unknown'} · ${log.auth_method}`}
                      description={`${new Date(log.created_at * 1000).toLocaleString()} · IP ${log.ip_address || '-'}${log.reason ? ` · ${log.reason}` : ''}`}
                    >
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs ${
                          log.status === 'success'
                            ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'bg-red-500/10 text-red-700 dark:text-red-300'
                        }`}
                      >
                        {log.status}
                      </span>
                    </SettingRow>
                  ))
                : opLogs.slice(0, 30).map((log) => (
                    <SettingRow
                      key={log.id}
                      label={`${log.action} — ${log.summary}`}
                      description={`${log.user_email || 'system'} · ${new Date(log.created_at * 1000).toLocaleString()}`}
                    >
                      <span className="text-xs text-gray-500">{log.module}</span>
                    </SettingRow>
                  ))}
            </SettingSection>
          </div>
        )}
      </div>

      {/* Create / Edit User Group & Granular Permissions Matrix Modal */}
      <Modal
        open={groupModalOpen}
        onClose={() => setGroupModalOpen(false)}
        title={
          editingGroup
            ? isZh
              ? '编辑用户分组与权限'
              : 'Edit User Group & Permissions'
            : isZh
              ? '新建用户分组'
              : 'New User Group'
        }
        maxWidthClass="max-w-lg"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!newGroupName.trim()) return;
            try {
              if (editingGroup) {
                await api.updateGroup(editingGroup.id, {
                  name: newGroupName.trim(),
                  description: newGroupDesc.trim(),
                  permissions: groupPerms,
                });
                toast.success(isZh ? '用户分组及权限已更新' : 'Group & permissions updated');
              } else {
                await api.createGroup({
                  name: newGroupName.trim(),
                  description: newGroupDesc.trim(),
                  permissions: groupPerms,
                });
                toast.success(isZh ? '用户分组创建成功' : 'Group created');
              }
              setGroupModalOpen(false);
              await loadData('users');
            } catch (err) {
              toast.error(err instanceof Error ? err.message : String(err));
            }
          }}
          className="space-y-4 py-1"
        >
          <div className="grid gap-2.5 sm:grid-cols-2">
            <input
              required
              autoFocus
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              onBlur={async () => {
                if (!editingGroup || !newGroupName.trim()) return;
                try {
                  await api.updateGroup(editingGroup.id, {
                    name: newGroupName.trim(),
                    description: newGroupDesc.trim(),
                    permissions: groupPerms,
                  });
                  await loadData('users');
                  notifyUpdated(isZh, isZh ? '分组名称已更新' : 'Group name updated');
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : String(err));
                }
              }}
              placeholder={isZh ? '分组名称（如 PD 研发部）' : 'Group Name'}
              className="h-9 w-full rounded-xl bg-gray-100/80 px-3 text-xs outline-none dark:bg-white/[0.06]"
            />
            <input
              value={newGroupDesc}
              onChange={(e) => setNewGroupDesc(e.target.value)}
              onBlur={async () => {
                if (!editingGroup || !newGroupName.trim()) return;
                try {
                  await api.updateGroup(editingGroup.id, {
                    name: newGroupName.trim(),
                    description: newGroupDesc.trim(),
                    permissions: groupPerms,
                  });
                  await loadData('users');
                  notifyUpdated(isZh, isZh ? '分组描述已更新' : 'Group description updated');
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : String(err));
                }
              }}
              placeholder={isZh ? '分组描述' : 'Description'}
              className="h-9 w-full rounded-xl bg-gray-100/80 px-3 text-xs outline-none dark:bg-white/[0.06]"
            />
          </div>

          <div className="space-y-3 rounded-2xl bg-gray-50 p-3.5 text-xs dark:bg-white/[0.04]">
            <div>
              <div className="mb-2 font-medium text-gray-700 dark:text-gray-200">
                {isZh ? '工作空间访问权限' : 'Workspace Access Permissions'}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['models', isZh ? '智能体' : 'Agents'],
                    ['knowledge', isZh ? '知识库' : 'Knowledge'],
                    ['prompts', isZh ? '提示词' : 'Prompts'],
                    ['skills', isZh ? '技能' : 'Skills'],
                    ['apps', 'APP'],
                    ['tools', isZh ? '工具' : 'Tools'],
                  ] as const
                ).map(([k, label]) => (
                  <label key={k} className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={Boolean(groupPerms.workspace[k])}
                      onChange={async (e) => {
                        const nextPerms = {
                          ...groupPerms,
                          workspace: { ...groupPerms.workspace, [k]: e.target.checked },
                        };
                        setGroupPerms(nextPerms);
                        if (editingGroup) {
                          try {
                            await api.updateGroup(editingGroup.id, {
                              name: newGroupName.trim() || editingGroup.name,
                              description: newGroupDesc.trim(),
                              permissions: nextPerms,
                            });
                            await loadData('users');
                            notifyUpdated(isZh, isZh ? '分组权限已更新' : 'Group permissions updated');
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : String(err));
                          }
                        }
                      }}
                      className="accent-[#0e385f]"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="border-t border-black/[0.05] pt-2.5 dark:border-white/[0.06]">
              <div className="mb-2 font-medium text-gray-700 dark:text-gray-200">
                {isZh ? '资源共享权限' : 'Resource Sharing Permissions'}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['models', isZh ? '共享智能体' : 'Share Agents'],
                    ['knowledge', isZh ? '共享知识库' : 'Share KB'],
                    ['prompts', isZh ? '共享提示词' : 'Share Prompts'],
                    ['skills', isZh ? '共享技能' : 'Share Skills'],
                    ['apps', isZh ? '共享 APP' : 'Share APPs'],
                    ['tools', isZh ? '共享工具' : 'Share Tools'],
                  ] as const
                ).map(([k, label]) => (
                  <label key={k} className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={Boolean(groupPerms.sharing[k])}
                      onChange={async (e) => {
                        const nextPerms = {
                          ...groupPerms,
                          sharing: { ...groupPerms.sharing, [k]: e.target.checked },
                        };
                        setGroupPerms(nextPerms);
                        if (editingGroup) {
                          try {
                            await api.updateGroup(editingGroup.id, {
                              name: newGroupName.trim() || editingGroup.name,
                              description: newGroupDesc.trim(),
                              permissions: nextPerms,
                            });
                            await loadData('users');
                            notifyUpdated(isZh, isZh ? '分组权限已更新' : 'Group permissions updated');
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : String(err));
                          }
                        }
                      }}
                      className="accent-[#0e385f]"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="border-t border-black/[0.05] pt-2.5 dark:border-white/[0.06]">
              <div className="mb-2 font-medium text-gray-700 dark:text-gray-200">
                {isZh ? '对话功能权限' : 'Chat Capabilities'}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['file_upload', isZh ? '上传文件' : 'File Upload'],
                    ['web_search', isZh ? '联网搜索' : 'Web Search'],
                    ['temporary', isZh ? '临时对话' : 'Temporary Chat'],
                  ] as const
                ).map(([k, label]) => (
                  <label key={k} className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={Boolean(groupPerms.chat[k])}
                      onChange={async (e) => {
                        const nextPerms = {
                          ...groupPerms,
                          chat: { ...groupPerms.chat, [k]: e.target.checked },
                        };
                        setGroupPerms(nextPerms);
                        if (editingGroup) {
                          try {
                            await api.updateGroup(editingGroup.id, {
                              name: newGroupName.trim() || editingGroup.name,
                              description: newGroupDesc.trim(),
                              permissions: nextPerms,
                            });
                            await loadData('users');
                            notifyUpdated(isZh, isZh ? '分组权限已更新' : 'Group permissions updated');
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : String(err));
                          }
                        }
                      }}
                      className="accent-[#0e385f]"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            {editingGroup ? (
              <>
                <span className="text-[11px] text-gray-400">
                  {isZh ? '勾选权限即时自动保存' : 'Permission changes auto-save'}
                </span>
                <PrimaryPillButton type="button" onClick={() => setGroupModalOpen(false)}>
                  {isZh ? '完成' : 'Done'}
                </PrimaryPillButton>
              </>
            ) : (
              <>
                <span />
                <div className="flex items-center gap-2">
                  <SecondaryPillButton type="button" onClick={() => setGroupModalOpen(false)}>
                    {isZh ? '取消' : 'Cancel'}
                  </SecondaryPillButton>
                  <PrimaryPillButton type="submit">
                    {isZh ? '创建分组' : 'Create Group'}
                  </PrimaryPillButton>
                </div>
              </>
            )}
          </div>
        </form>
      </Modal>

      {/* Create Function Modal */}
      <Modal
        open={fnModalOpen}
        onClose={() => setFnModalOpen(false)}
        title="New Function"
      >
        <div className="space-y-3 py-1">
          <div className="flex gap-2">
            <input
              value={fnName}
              onChange={(e) => setFnName(e.target.value)}
              placeholder="Function Name"
              className="h-9 flex-1 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
            />
            <PillSelect
              value={fnType}
              onChange={setFnType}
              options={[
                { value: 'filter', label: 'Filter' },
                { value: 'pipe', label: 'Pipe' },
                { value: 'action', label: 'Action' },
              ]}
            />
          </div>
          <input
            value={fnDesc}
            onChange={(e) => setFnDesc(e.target.value)}
            placeholder="Description"
            className="h-9 w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
          />
          <textarea
            rows={7}
            value={fnCode}
            onChange={(e) => setFnCode(e.target.value)}
            className="w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] p-3 font-mono text-xs outline-none"
          />
          <div className="flex justify-end gap-2 pt-2">
            <SecondaryPillButton type="button" onClick={() => setFnModalOpen(false)}>
              Cancel
            </SecondaryPillButton>
            <PrimaryPillButton
              type="button"
              onClick={async () => {
                if (!fnName.trim()) return;
                await api.createFunction({
                  name: fnName,
                  func_type: fnType,
                  description: fnDesc,
                  code: fnCode,
                  is_global: true,
                });
                setFnName('');
                setFnDesc('');
                setFnModalOpen(false);
                await loadData('functions');
              }}
            >
              Save Function
            </PrimaryPillButton>
          </div>
        </div>
      </Modal>
    </div>
  );
}
