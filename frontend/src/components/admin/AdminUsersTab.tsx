import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Folder,
  FolderOpen,
  GripVertical,
  Pencil,
  Plus,
  Search,
  Shield,
  Trash2,
  UserMinus,
  UserPlus,
  Users as UsersIcon,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { api, type GroupItem, type UserProfile } from '@/api/client';
import { Modal } from '@/components/ui/Modal';
import {
  PillSelect,
  PillSwitch,
  PrimaryPillButton,
  SecondaryPillButton,
} from '@/components/ui/SettingPrimitives';
import { useAuthStore } from '@/stores/auth';

type PermMatrix = Record<string, Record<string, boolean>>;

const DEFAULT_PERMS: PermMatrix = {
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
};

const PERM_GROUPS: {
  key: keyof typeof DEFAULT_PERMS;
  zh: string;
  en: string;
  items: { key: string; zh: string; en: string }[];
}[] = [
  {
    key: 'workspace',
    zh: '工作空间权限',
    en: 'Workspace Permissions',
    items: [
      { key: 'models', zh: '创建/管理智能体', en: 'Models / Agents' },
      { key: 'knowledge', zh: '知识库访问', en: 'Knowledge Base' },
      { key: 'prompts', zh: '提示词库', en: 'Prompts' },
      { key: 'skills', zh: '技能管理', en: 'Skills' },
      { key: 'apps', zh: '企业应用', en: 'Enterprise Apps' },
      { key: 'tools', zh: 'Python 工具开发', en: 'Python Tools' },
    ],
  },
  {
    key: 'sharing',
    zh: '共享与发布权限',
    en: 'Sharing Permissions',
    items: [
      { key: 'models', zh: '分享智能体', en: 'Share Models' },
      { key: 'knowledge', zh: '分享知识库', en: 'Share Knowledge' },
      { key: 'prompts', zh: '分享提示词', en: 'Share Prompts' },
      { key: 'skills', zh: '分享技能', en: 'Share Skills' },
      { key: 'apps', zh: '分享应用', en: 'Share Apps' },
      { key: 'tools', zh: '分享工具', en: 'Share Tools' },
      { key: 'public_models', zh: '全员公开智能体', en: 'Public Models' },
      { key: 'public_knowledge', zh: '全员公开知识库', en: 'Public Knowledge' },
      { key: 'public_prompts', zh: '全员公开提示词', en: 'Public Prompts' },
      { key: 'public_skills', zh: '全员公开技能', en: 'Public Skills' },
      { key: 'public_apps', zh: '全员公开应用', en: 'Public Apps' },
      { key: 'public_tools', zh: '全员公开工具', en: 'Public Tools' },
    ],
  },
  {
    key: 'chat',
    zh: '对话功能权限',
    en: 'Chat Permissions',
    items: [
      { key: 'file_upload', zh: '允许上传文件', en: 'File Upload' },
      { key: 'web_search', zh: '允许联网搜索', en: 'Web Search' },
      { key: 'temporary', zh: '允许临时对话', en: 'Temporary Chat' },
    ],
  },
];

function normalizePermissions(raw?: Record<string, unknown> | null): PermMatrix {
  const src = (raw || {}) as Record<string, Record<string, boolean> | undefined>;
  const out: PermMatrix = { workspace: {}, sharing: {}, chat: {} };
  for (const grp of PERM_GROUPS) {
    const def = DEFAULT_PERMS[grp.key];
    for (const item of grp.items) {
      out[grp.key][item.key] = src[grp.key]?.[item.key] ?? def[item.key] ?? false;
    }
  }
  return out;
}

function formatDate(ts?: number | null): string {
  if (!ts) return '-';
  const d = new Date(ts * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function formatDateTime(ts?: number | null): string {
  if (!ts) return '-';
  const d = new Date(ts * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function formatRelativeTime(ts: number | undefined | null, isZh: boolean): string {
  if (!ts) return '-';
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  if (diff < 60) return isZh ? '刚刚' : 'Just now';
  if (diff < 3600) {
    const m = Math.floor(diff / 60);
    return isZh ? `${m} 分钟前` : `${m}m ago`;
  }
  if (diff < 86400) {
    const h = Math.floor(diff / 3600);
    return isZh ? `${h} 小时前` : `${h}h ago`;
  }
  if (diff < 86400 * 30) {
    const days = Math.floor(diff / 86400);
    return isZh ? `${days} 天前` : `${days}d ago`;
  }
  return formatDate(ts);
}

function isUserOnline(lastActiveAt?: number | null): boolean {
  if (!lastActiveAt) return false;
  return Date.now() / 1000 - lastActiveAt < 180;
}

function roleLabel(role: string, isZh: boolean): string {
  if (role === 'admin') return isZh ? '管理员' : 'Admin';
  if (role === 'pending') return isZh ? '待审批' : 'Pending';
  return isZh ? '用户' : 'User';
}

function roleBadgeClass(role: string): string {
  if (role === 'admin') {
    return 'bg-[#0e385f]/[0.1] text-[#0e385f] dark:bg-[#2a689e]/25 dark:text-[#84bdf0]';
  }
  if (role === 'pending') {
    return 'bg-amber-500/[0.12] text-amber-700 dark:text-amber-300';
  }
  return 'bg-black/[0.05] text-gray-700 dark:bg-white/[0.08] dark:text-gray-300';
}

interface GroupTreeRow {
  group: GroupItem;
  depth: number;
  hasChildren: boolean;
}

type SortKey = 'name' | 'role' | 'created_at' | 'last_active_at';

function SortArrow({
  col,
  sortBy,
  sortOrder,
}: {
  col: SortKey;
  sortBy: SortKey;
  sortOrder: 'asc' | 'desc';
}) {
  const active = sortBy === col;
  return (
    <span className="inline-flex size-3.5 shrink-0 items-center justify-center">
      <ArrowUp
        className={`size-3 transition-transform duration-150 ${
          active
            ? sortOrder === 'desc'
              ? 'rotate-180 text-[#0e385f] opacity-90 dark:text-[#84bdf0]'
              : 'rotate-0 text-[#0e385f] opacity-90 dark:text-[#84bdf0]'
            : 'opacity-0 group-hover/th:opacity-35'
        }`}
      />
    </span>
  );
}

function PermissionEditor({
  value,
  onChange,
  isZh,
}: {
  value: PermMatrix;
  onChange: (next: PermMatrix) => void;
  isZh: boolean;
}) {
  return (
    <div className="space-y-4">
      {PERM_GROUPS.map((grp) => (
        <div key={grp.key} className="space-y-2">
          <div className="text-[11px] font-medium tracking-wider text-gray-400 uppercase dark:text-gray-500">
            {isZh ? grp.zh : grp.en}
          </div>
          <div className="grid grid-cols-1 gap-1.5 rounded-2xl bg-black/[0.025] p-3 sm:grid-cols-2 dark:bg-white/[0.035]">
            {grp.items.map((item) => {
              const checked = Boolean(value[grp.key]?.[item.key]);
              return (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 transition hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
                >
                  <span className="truncate text-[13px] text-gray-700 dark:text-gray-200">
                    {isZh ? item.zh : item.en}
                  </span>
                  <PillSwitch
                    checked={checked}
                    onChange={(v) =>
                      onChange({
                        ...value,
                        [grp.key]: {
                          ...value[grp.key],
                          [item.key]: v,
                        },
                      })
                    }
                  />
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export function AdminUsersTab({ isZh }: { isZh: boolean }) {
  const { user: currentUser } = useAuthStore();

  const [loading, setLoading] = useState(true);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [groups, setGroups] = useState<GroupItem[]>([]);

  // Navigation & filter state
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [dragOverGroupId, setDragOverGroupId] = useState<string | null>(null);
  const [roleFilter, setRoleFilter] = useState<'all' | 'pending' | 'user' | 'admin'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Sort & Pagination
  const [sortBy, setSortBy] = useState<SortKey>('created_at');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);

  // Add User modal
  const [addUserOpen, setAddUserOpen] = useState(false);
  const [addName, setAddName] = useState('');
  const [addEmail, setAddEmail] = useState('');
  const [addPassword, setAddPassword] = useState('');
  const [addRole, setAddRole] = useState<'user' | 'admin' | 'pending'>('user');
  const [submittingAddUser, setSubmittingAddUser] = useState(false);

  // Edit User modal
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editRole, setEditRole] = useState<'user' | 'admin' | 'pending'>('user');
  const [editActive, setEditActive] = useState(true);
  const [editPassword, setEditPassword] = useState('');
  const [submittingEditUser, setSubmittingEditUser] = useState(false);

  // Group Create/Edit modal
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<GroupItem | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [groupParentId, setGroupParentId] = useState<string>('');
  const [groupPerms, setGroupPerms] = useState<PermMatrix>(normalizePermissions(null));
  const [submittingGroup, setSubmittingGroup] = useState(false);

  // Group Members modal
  const [membersModalGroup, setMembersModalGroup] = useState<GroupItem | null>(null);
  const [selectedMemberIds, setSelectedMemberIds] = useState<Set<string>>(new Set());
  const [memberSearch, setMemberSearch] = useState('');
  const [submittingMembers, setSubmittingMembers] = useState(false);

  // Default Permissions modal
  const [defaultPermsOpen, setDefaultPermsOpen] = useState(false);
  const [defaultPerms, setDefaultPerms] = useState<PermMatrix>(normalizePermissions(null));
  const [loadingDefaultPerms, setLoadingDefaultPerms] = useState(false);
  const [savingDefaultPerms, setSavingDefaultPerms] = useState(false);

  // Confirmation modal
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [u, g] = await Promise.all([api.listUsers(), api.listGroups()]);
      setUsers(u);
      setGroups(g);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Build hierarchical tree for groups rail
  const groupTreeRows = useMemo<GroupTreeRow[]>(() => {
    const byId = new Map(groups.map((g) => [g.id, g]));
    const childrenMap = new Map<string | null, GroupItem[]>();
    for (const g of groups) {
      const pid = g.parent_group_id && byId.has(g.parent_group_id) ? g.parent_group_id : null;
      const list = childrenMap.get(pid) || [];
      list.push(g);
      childrenMap.set(pid, list);
    }
    for (const list of childrenMap.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name));
    }

    const rows: GroupTreeRow[] = [];
    const visited = new Set<string>();
    const walk = (parentId: string | null, depth: number) => {
      const children = childrenMap.get(parentId) || [];
      for (const grp of children) {
        if (visited.has(grp.id)) continue;
        visited.add(grp.id);
        const kids = childrenMap.get(grp.id) || [];
        rows.push({ group: grp, depth, hasChildren: kids.length > 0 });
        const isExpanded = expandedGroups[grp.id] !== false;
        if (kids.length > 0 && isExpanded) {
          walk(grp.id, depth + 1);
        }
      }
    };
    walk(null, 0);
    return rows;
  }, [groups, expandedGroups]);

  const selectedGroup = useMemo(
    () => (selectedGroupId ? groups.find((g) => g.id === selectedGroupId) ?? null : null),
    [groups, selectedGroupId]
  );

  // Breadcrumb path for selected group
  const groupBreadcrumb = useMemo<GroupItem[]>(() => {
    if (!selectedGroup) return [];
    const byId = new Map(groups.map((g) => [g.id, g]));
    const chain: GroupItem[] = [];
    const seen = new Set<string>();
    let cursor: GroupItem | undefined = selectedGroup;
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      chain.unshift(cursor);
      cursor = cursor.parent_group_id ? byId.get(cursor.parent_group_id) : undefined;
    }
    return chain;
  }, [groups, selectedGroup]);

  // Excluded parent IDs when editing a group (self + all descendants)
  const disallowedParentIds = useMemo(() => {
    const out = new Set<string>();
    if (!editingGroup) return out;
    out.add(editingGroup.id);
    let added = true;
    while (added) {
      added = false;
      for (const g of groups) {
        if (g.parent_group_id && out.has(g.parent_group_id) && !out.has(g.id)) {
          out.add(g.id);
          added = true;
        }
      }
    }
    return out;
  }, [editingGroup, groups]);

  const pendingCount = useMemo(() => users.filter((u) => u.role === 'pending').length, [users]);

  const filteredAndSortedUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = users.filter((u) => {
      if (selectedGroup && !selectedGroup.member_ids.includes(u.id)) return false;
      if (!selectedGroup && roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (q && !u.name.toLowerCase().includes(q) && !u.email.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    const roleRank: Record<string, number> = { admin: 0, user: 1, pending: 2 };
    list.sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'name') {
        cmp = a.name.localeCompare(b.name);
      } else if (sortBy === 'role') {
        cmp = (roleRank[a.role] ?? 9) - (roleRank[b.role] ?? 9);
      } else if (sortBy === 'created_at') {
        cmp = (a.created_at || 0) - (b.created_at || 0);
      } else if (sortBy === 'last_active_at') {
        cmp = (a.last_active_at || 0) - (b.last_active_at || 0);
      }
      return sortOrder === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [users, selectedGroup, roleFilter, searchQuery, sortBy, sortOrder]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSortedUsers.length / perPage));
  const safePage = Math.min(page, totalPages);
  const pagedUsers = useMemo(() => {
    const start = (safePage - 1) * perPage;
    return filteredAndSortedUsers.slice(start, start + perPage);
  }, [filteredAndSortedUsers, safePage, perPage]);

  useEffect(() => {
    setPage(1);
  }, [selectedGroupId, roleFilter, searchQuery, perPage]);

  const toggleSort = (key: SortKey) => {
    if (sortBy === key) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(key);
      setSortOrder(key === 'name' || key === 'role' ? 'asc' : 'desc');
    }
  };

  // Handlers
  const handleOpenAddUser = () => {
    setAddName('');
    setAddEmail('');
    setAddPassword('');
    setAddRole('user');
    setAddUserOpen(true);
  };

  const handleCreateUser = async () => {
    if (!addName.trim() || !addEmail.trim()) {
      toast.error(isZh ? '请填写姓名和邮箱' : 'Name and email are required');
      return;
    }
    if (addPassword.length < 6) {
      toast.error(isZh ? '密码长度至少 6 位' : 'Password must be at least 6 characters');
      return;
    }
    setSubmittingAddUser(true);
    try {
      const created = await api.createUser({
        name: addName.trim(),
        email: addEmail.trim(),
        password: addPassword,
        role: addRole,
      });
      setUsers((prev) => [created, ...prev]);
      setAddUserOpen(false);
      toast.success(isZh ? `已添加用户 ${created.name}` : `Added user ${created.name}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmittingAddUser(false);
    }
  };

  const handleOpenEditUser = (u: UserProfile) => {
    setEditingUser(u);
    setEditName(u.name);
    setEditEmail(u.email);
    setEditRole(u.role);
    setEditActive(u.is_active);
    setEditPassword('');
  };

  const handleSaveEditUser = async () => {
    if (!editingUser) return;
    if (!editName.trim() || !editEmail.trim()) {
      toast.error(isZh ? '姓名和邮箱不能为空' : 'Name and email cannot be empty');
      return;
    }
    if (editPassword && editPassword.length < 6) {
      toast.error(isZh ? '新密码长度至少 6 位' : 'New password must be at least 6 characters');
      return;
    }
    setSubmittingEditUser(true);
    try {
      const payload: {
        name?: string;
        email?: string;
        role?: string;
        is_active?: boolean;
        password?: string;
      } = {
        name: editName.trim(),
        email: editEmail.trim(),
        role: editRole,
        is_active: editActive,
      };
      if (editPassword.trim()) {
        payload.password = editPassword.trim();
      }
      const updated = await api.updateUser(editingUser.id, payload);
      setUsers((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setEditingUser(null);
      toast.success(isZh ? '用户信息已更新' : 'User updated');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmittingEditUser(false);
    }
  };

  const handleApprovePending = async (u: UserProfile) => {
    try {
      const updated = await api.updateUser(u.id, { role: 'user', is_active: true });
      setUsers((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      toast.success(isZh ? `已批准 ${u.name}` : `Approved ${u.name}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const requestDeleteUser = (u: UserProfile, isReject = false) => {
    setConfirmState({
      title: isReject
        ? isZh
          ? '拒绝注册申请'
          : 'Reject Pending User'
        : isZh
          ? '删除用户'
          : 'Delete User',
      message: isReject
        ? isZh
          ? `确定拒绝并移除待审批账号「${u.name} (${u.email})」吗？此操作无法撤销。`
          : `Reject and remove pending account "${u.name} (${u.email})"? This cannot be undone.`
        : isZh
          ? `确定删除用户「${u.name} (${u.email})」吗？其会话与关联分组关系将一并清理。`
          : `Delete user "${u.name} (${u.email})"? Their sessions and group memberships will be removed.`,
      confirmLabel: isReject ? (isZh ? '确认拒绝' : 'Reject') : isZh ? '确认删除' : 'Delete',
      danger: true,
      onConfirm: async () => {
        await api.deleteUser(u.id);
        setUsers((prev) => prev.filter((item) => item.id !== u.id));
        setGroups((prev) =>
          prev.map((g) => ({ ...g, member_ids: g.member_ids.filter((mid) => mid !== u.id) }))
        );
        toast.success(
          isReject
            ? isZh
              ? '已拒绝并移除该用户'
              : 'Pending user rejected'
            : isZh
              ? '用户已删除'
              : 'User deleted'
        );
      },
    });
  };

  const handleOpenGroupModal = (g?: GroupItem | null) => {
    setEditingGroup(g || null);
    setGroupName(g?.name || '');
    setGroupDesc(g?.description || '');
    setGroupParentId(g?.parent_group_id || '');
    setGroupPerms(normalizePermissions(g?.permissions));
    setGroupModalOpen(true);
  };

  const handleSaveGroup = async () => {
    if (!groupName.trim()) {
      toast.error(isZh ? '请输入分组名称' : 'Group name is required');
      return;
    }
    setSubmittingGroup(true);
    try {
      if (editingGroup) {
        const updated = await api.updateGroup(editingGroup.id, {
          name: groupName.trim(),
          description: groupDesc.trim(),
          parent_group_id: groupParentId || '',
          permissions: groupPerms,
        });
        setGroups((prev) => prev.map((g) => (g.id === updated.id ? updated : g)));
        toast.success(isZh ? '分组已更新' : 'Group updated');
      } else {
        const created = await api.createGroup({
          name: groupName.trim(),
          description: groupDesc.trim(),
          parent_group_id: groupParentId || null,
          permissions: groupPerms,
        });
        setGroups((prev) => [...prev, created]);
        toast.success(isZh ? `已创建分组「${created.name}」` : `Created group "${created.name}"`);
      }
      setGroupModalOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmittingGroup(false);
    }
  };

  const requestDeleteGroup = (g: GroupItem) => {
    setConfirmState({
      title: isZh ? '删除用户分组' : 'Delete Group',
      message: isZh
        ? `确定删除分组「${g.name}」吗？该分组内的用户不会被删除。`
        : `Delete group "${g.name}"? Users inside this group will not be deleted.`,
      confirmLabel: isZh ? '确认删除' : 'Delete',
      danger: true,
      onConfirm: async () => {
        await api.deleteGroup(g.id);
        setGroups((prev) =>
          prev
            .filter((item) => item.id !== g.id)
            .map((item) =>
              item.parent_group_id === g.id ? { ...item, parent_group_id: null } : item
            )
        );
        if (selectedGroupId === g.id) {
          setSelectedGroupId(null);
        }
        toast.success(isZh ? '分组已删除' : 'Group deleted');
      },
    });
  };

  const handleDropUserOnGroup = async (groupId: string, userId: string) => {
    const grp = groups.find((g) => g.id === groupId);
    if (!grp) return;
    if (grp.member_ids.includes(userId)) {
      toast.info(isZh ? '该用户已在此分组中' : 'User is already in this group');
      return;
    }
    try {
      const updated = await api.updateGroupMembers(groupId, [...grp.member_ids, userId]);
      setGroups((prev) => prev.map((g) => (g.id === updated.id ? updated : g)));
      toast.success(isZh ? `已加入分组「${grp.name}」` : `Added to "${grp.name}"`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRemoveUserFromSelectedGroup = async (userId: string) => {
    if (!selectedGroup) return;
    try {
      const updated = await api.updateGroupMembers(
        selectedGroup.id,
        selectedGroup.member_ids.filter((id) => id !== userId)
      );
      setGroups((prev) => prev.map((g) => (g.id === updated.id ? updated : g)));
      toast.success(isZh ? '已移出当前分组' : 'Removed from group');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenMembersModal = (grp: GroupItem) => {
    setMembersModalGroup(grp);
    setSelectedMemberIds(new Set(grp.member_ids));
    setMemberSearch('');
  };

  const handleSaveMembers = async () => {
    if (!membersModalGroup) return;
    setSubmittingMembers(true);
    try {
      const updated = await api.updateGroupMembers(
        membersModalGroup.id,
        Array.from(selectedMemberIds)
      );
      setGroups((prev) => prev.map((g) => (g.id === updated.id ? updated : g)));
      setMembersModalGroup(null);
      toast.success(isZh ? '分组成员已更新' : 'Group members updated');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmittingMembers(false);
    }
  };

  const handleOpenDefaultPerms = async () => {
    setDefaultPermsOpen(true);
    setLoadingDefaultPerms(true);
    try {
      const data = await api.getDefaultPermissions();
      setDefaultPerms(normalizePermissions(data));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingDefaultPerms(false);
    }
  };

  const handleSaveDefaultPerms = async () => {
    setSavingDefaultPerms(true);
    try {
      await api.updateDefaultPermissions(defaultPerms);
      setDefaultPermsOpen(false);
      toast.success(isZh ? '默认用户权限已保存' : 'Default permissions saved');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingDefaultPerms(false);
    }
  };

  const modalFilteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) => u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)
    );
  }, [users, memberSearch]);

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 lg:flex-row">
      {/* Left Navigation Rail: All Users, Default Permissions, Hierarchical Groups */}
      <aside className="w-full shrink-0 space-y-1.5 lg:w-56">
        <button
          type="button"
          onClick={() => setSelectedGroupId(null)}
          className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[13px] transition ${
            selectedGroupId === null
              ? 'bg-[#0e385f]/[0.09] font-medium text-[#0e385f] dark:bg-[#2a689e]/20 dark:text-[#84bdf0]'
              : 'text-gray-600 hover:bg-black/[0.035] hover:text-gray-900 dark:text-gray-300 dark:hover:bg-white/[0.05] dark:hover:text-white'
          }`}
        >
          <span className="flex items-center gap-2">
            <UsersIcon className="size-4 opacity-75" />
            <span>{isZh ? '全部用户' : 'All Users'}</span>
          </span>
          <span className="text-xs tabular-nums opacity-70">{users.length}</span>
        </button>

        <button
          type="button"
          onClick={handleOpenDefaultPerms}
          className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[13px] text-gray-600 transition hover:bg-black/[0.035] hover:text-gray-900 dark:text-gray-300 dark:hover:bg-white/[0.05] dark:hover:text-white"
        >
          <span className="flex items-center gap-2">
            <Shield className="size-4 opacity-75" />
            <span>{isZh ? '默认权限' : 'Default Permissions'}</span>
          </span>
        </button>

        <div className="flex items-center justify-between px-2 pt-3 pb-1 text-[11px] font-medium tracking-wider text-gray-400 uppercase dark:text-gray-500">
          <span>{isZh ? '用户分组' : 'Groups'}</span>
          <button
            type="button"
            onClick={() => handleOpenGroupModal(null)}
            title={isZh ? '新建分组' : 'Create group'}
            className="rounded-lg p-1 text-gray-500 transition hover:bg-black/[0.05] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <Plus className="size-3.5" />
          </button>
        </div>

        <div className="space-y-1">
          {groupTreeRows.length === 0 ? (
            <div className="rounded-xl bg-black/[0.025] px-3 py-4 text-center text-xs text-gray-400 dark:bg-white/[0.03] dark:text-gray-500">
              {isZh ? '暂无用户分组，点击右上角 + 创建' : 'No groups yet'}
            </div>
          ) : (
            groupTreeRows.map(({ group: g, depth, hasChildren }) => {
              const active = selectedGroupId === g.id;
              const isDragOver = dragOverGroupId === g.id;
              const isExpanded = expandedGroups[g.id] !== false;
              return (
                <div
                  key={g.id}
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
                  style={{ paddingLeft: `${depth * 14}px` }}
                  className="group/row"
                >
                  <div
                    onClick={() => setSelectedGroupId(g.id)}
                    className={`flex cursor-pointer items-center justify-between gap-1.5 rounded-xl px-2.5 py-2 text-[13px] transition ${
                      isDragOver
                        ? 'bg-[#0e385f]/[0.14] text-[#0e385f] dark:bg-[#2a689e]/30 dark:text-[#93c5fd]'
                        : active
                          ? 'bg-[#0e385f]/[0.09] font-medium text-[#0e385f] dark:bg-[#2a689e]/20 dark:text-[#84bdf0]'
                          : 'text-gray-600 hover:bg-black/[0.035] dark:text-gray-300 dark:hover:bg-white/[0.05]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      {hasChildren ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedGroups((prev) => ({ ...prev, [g.id]: !isExpanded }));
                          }}
                          className="flex size-4 shrink-0 items-center justify-center rounded text-gray-400 hover:bg-black/[0.06] hover:text-gray-700 dark:hover:bg-white/[0.08]"
                        >
                          {isExpanded ? (
                            <ChevronDown className="size-3" />
                          ) : (
                            <ChevronRight className="size-3" />
                          )}
                        </button>
                      ) : (
                        <span className="size-4 shrink-0" />
                      )}
                      {active ? (
                        <FolderOpen className="size-3.5 shrink-0 text-[#0e385f] dark:text-[#84bdf0]" />
                      ) : (
                        <Folder className="size-3.5 shrink-0 opacity-60" />
                      )}
                      <span className="truncate">{g.name}</span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <span className="text-[11px] text-gray-400 tabular-nums group-hover/row:hidden">
                        {g.member_ids.length}
                      </span>
                      <div className="hidden items-center gap-0.5 group-hover/row:flex">
                        <button
                          type="button"
                          title={isZh ? '管理成员' : 'Manage members'}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenMembersModal(g);
                          }}
                          className="rounded-md p-1 text-gray-500 hover:bg-black/[0.06] hover:text-gray-900 dark:hover:bg-white/[0.1] dark:hover:text-white"
                        >
                          <UsersIcon className="size-3" />
                        </button>
                        <button
                          type="button"
                          title={isZh ? '编辑分组与权限' : 'Edit group'}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenGroupModal(g);
                          }}
                          className="rounded-md p-1 text-gray-500 hover:bg-black/[0.06] hover:text-gray-900 dark:hover:bg-white/[0.1] dark:hover:text-white"
                        >
                          <Pencil className="size-3" />
                        </button>
                        <button
                          type="button"
                          title={isZh ? '删除分组' : 'Delete group'}
                          onClick={(e) => {
                            e.stopPropagation();
                            requestDeleteGroup(g);
                          }}
                          className="rounded-md p-1 text-gray-500 hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
                        >
                          <Trash2 className="size-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <p className="px-2 pt-2 text-[11px] leading-relaxed text-gray-400 dark:text-gray-500">
          {isZh
            ? '提示：可拖拽右侧用户行直接放入左侧分组。'
            : 'Tip: Drag any user row onto a group on the left to add them.'}
        </p>
      </aside>

      {/* Right Main User Directory */}
      <section className="min-w-0 flex-1 space-y-4">
        {/* Top Context & Filter Bar */}
        {selectedGroup ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-black/[0.025] px-4 py-3 dark:bg-white/[0.035]">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-gray-400">
                <button
                  type="button"
                  onClick={() => setSelectedGroupId(null)}
                  className="hover:text-gray-700 dark:hover:text-gray-200"
                >
                  {isZh ? '全部用户' : 'All Users'}
                </button>
                {groupBreadcrumb.map((node, idx) => (
                  <span key={node.id} className="flex items-center gap-1.5">
                    <span>/</span>
                    <button
                      type="button"
                      onClick={() => setSelectedGroupId(node.id)}
                      className={
                        idx === groupBreadcrumb.length - 1
                          ? 'font-medium text-gray-900 dark:text-white'
                          : 'hover:text-gray-700 dark:hover:text-gray-200'
                      }
                    >
                      {node.name}
                    </button>
                  </span>
                ))}
                <span className="ml-1 rounded-full bg-black/[0.06] px-2 py-0.5 text-[11px] text-gray-600 tabular-nums dark:bg-white/[0.1] dark:text-gray-300">
                  {selectedGroup.member_ids.length} {isZh ? '人' : 'members'}
                </span>
              </div>
              {selectedGroup.description && (
                <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                  {selectedGroup.description}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <SecondaryPillButton
                type="button"
                onClick={() => handleOpenMembersModal(selectedGroup)}
              >
                <UsersIcon className="size-3.5" />
                <span>{isZh ? '管理成员' : 'Members'}</span>
              </SecondaryPillButton>
              <SecondaryPillButton
                type="button"
                onClick={() => handleOpenGroupModal(selectedGroup)}
              >
                <Shield className="size-3.5" />
                <span>{isZh ? '编辑权限' : 'Permissions'}</span>
              </SecondaryPillButton>
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-3">
          {!selectedGroup ? (
            <div className="flex flex-wrap items-center gap-1 rounded-full bg-black/[0.035] p-1 dark:bg-white/[0.05]">
              {(
                [
                  { key: 'all', label: isZh ? '全部' : 'All', count: users.length },
                  { key: 'pending', label: isZh ? '待审批' : 'Pending', count: pendingCount },
                  {
                    key: 'user',
                    label: isZh ? '用户' : 'User',
                    count: users.filter((u) => u.role === 'user').length,
                  },
                  {
                    key: 'admin',
                    label: isZh ? '管理员' : 'Admin',
                    count: users.filter((u) => u.role === 'admin').length,
                  },
                ] as const
              ).map((item) => {
                const active = roleFilter === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setRoleFilter(item.key)}
                    className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs transition ${
                      active
                        ? 'bg-white font-medium text-gray-900 shadow-xs dark:bg-gray-800 dark:text-white'
                        : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
                    }`}
                  >
                    <span>{item.label}</span>
                    {item.key === 'pending' && item.count > 0 ? (
                      <span className="rounded-full bg-amber-500/15 px-1.5 py-0.2 text-[10px] font-medium text-amber-700 tabular-nums dark:text-amber-300">
                        {item.count}
                      </span>
                    ) : (
                      <span className="text-[11px] opacity-55 tabular-nums">{item.count}</span>
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="text-xs text-gray-500 dark:text-gray-400">
              {isZh ? '分组成员列表' : 'Group Members'}
            </div>
          )}

          <div className="flex flex-1 items-center justify-end gap-2 sm:flex-initial">
            <div className="relative w-full max-w-xs sm:w-56">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={isZh ? '搜索姓名或邮箱...' : 'Search name or email...'}
                className="h-8 w-full rounded-full bg-black/[0.045] pr-8 pl-8 text-xs text-gray-800 outline-none transition-colors placeholder:text-gray-400 focus:bg-black/[0.065] dark:bg-white/[0.07] dark:text-gray-100 dark:focus:bg-white/[0.1]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>

            {!selectedGroup && (
              <PrimaryPillButton type="button" onClick={handleOpenAddUser}>
                <UserPlus className="size-3.5" />
                <span>{isZh ? '添加用户' : 'Add User'}</span>
              </PrimaryPillButton>
            )}
          </div>
        </div>

        {/* Clean Borderless Users Table */}
        <div className="overflow-x-auto">
          <table className="w-full table-fixed border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-black/[0.06] text-[11.5px] font-medium text-gray-400 dark:border-white/[0.07] dark:text-gray-500">
                <th className="w-6 py-2.5 pr-1" />
                <th className="py-2.5 pr-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('name')}
                    className={`group/th inline-flex select-none items-center gap-1 transition-colors hover:text-gray-800 dark:hover:text-gray-200 ${
                      sortBy === 'name' ? 'text-gray-800 dark:text-gray-200' : ''
                    }`}
                  >
                    <span>{isZh ? '用户' : 'User'}</span>
                    <SortArrow col="name" sortBy={sortBy} sortOrder={sortOrder} />
                  </button>
                </th>
                <th className="w-[100px] py-2.5 pr-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('role')}
                    className={`group/th inline-flex select-none items-center gap-1 transition-colors hover:text-gray-800 dark:hover:text-gray-200 ${
                      sortBy === 'role' ? 'text-gray-800 dark:text-gray-200' : ''
                    }`}
                  >
                    <span>{isZh ? '角色' : 'Role'}</span>
                    <SortArrow col="role" sortBy={sortBy} sortOrder={sortOrder} />
                  </button>
                </th>
                <th className="hidden w-[124px] py-2.5 pr-3 md:table-cell">
                  <button
                    type="button"
                    onClick={() => toggleSort('created_at')}
                    className={`group/th inline-flex select-none items-center gap-1 transition-colors hover:text-gray-800 dark:hover:text-gray-200 ${
                      sortBy === 'created_at' ? 'text-gray-800 dark:text-gray-200' : ''
                    }`}
                  >
                    <span>{isZh ? '创建时间' : 'Created'}</span>
                    <SortArrow col="created_at" sortBy={sortBy} sortOrder={sortOrder} />
                  </button>
                </th>
                <th className="hidden w-[116px] py-2.5 pr-3 sm:table-cell">
                  <button
                    type="button"
                    onClick={() => toggleSort('last_active_at')}
                    className={`group/th inline-flex select-none items-center gap-1 transition-colors hover:text-gray-800 dark:hover:text-gray-200 ${
                      sortBy === 'last_active_at' ? 'text-gray-800 dark:text-gray-200' : ''
                    }`}
                  >
                    <span>{isZh ? '最后活跃' : 'Last Active'}</span>
                    <SortArrow col="last_active_at" sortBy={sortBy} sortOrder={sortOrder} />
                  </button>
                </th>
                <th className="w-[136px] py-2.5 text-right">{isZh ? '操作' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="text-gray-800 dark:text-gray-200">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-xs text-gray-400">
                    {isZh ? '正在加载用户数据...' : 'Loading users...'}
                  </td>
                </tr>
              ) : pagedUsers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-xs text-gray-400">
                    {selectedGroup
                      ? isZh
                        ? '该分组暂无成员，可拖拽用户加入或点击「管理成员」'
                        : 'No members in this group yet.'
                      : isZh
                        ? '没有匹配的用户'
                        : 'No matching users found.'}
                  </td>
                </tr>
              ) : (
                pagedUsers.map((u) => {
                  const online = isUserOnline(u.last_active_at);
                  const isSelf = currentUser?.id === u.id;
                  const initials = (u.name || u.email || '?').slice(0, 1).toUpperCase();

                  return (
                    <tr
                      key={u.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/ibot-user-id', u.id);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      className="group border-b border-black/[0.05] transition-[background-color] duration-150 last:border-b-0 hover:bg-black/[0.025] dark:border-white/[0.05] dark:hover:bg-white/[0.03]"
                    >
                      <td className="py-3 pr-1 align-middle text-gray-300 dark:text-gray-600">
                        <GripVertical className="size-3.5 cursor-grab opacity-0 transition group-hover:opacity-100" />
                      </td>

                      {/* User Identity */}
                      <td className="py-3 pr-3 align-middle">
                        <div className="flex items-center gap-2.5">
                          <div className="relative flex size-8 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-xs font-medium text-gray-700 dark:bg-white/[0.09] dark:text-gray-200">
                            {u.profile_image_url ? (
                              <img
                                src={u.profile_image_url}
                                alt={u.name}
                                className="size-8 rounded-full object-cover"
                              />
                            ) : (
                              initials
                            )}
                            {online && (
                              <span
                                title={isZh ? '在线' : 'Online'}
                                className="absolute right-0 bottom-0 size-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-gray-900"
                              />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate font-medium text-gray-900 dark:text-gray-100">
                                {u.name}
                              </span>
                              {!u.is_active && (
                                <span className="rounded-full bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-medium text-rose-600 dark:text-rose-400">
                                  {isZh ? '已停用' : 'Disabled'}
                                </span>
                              )}
                              {u.auth_source && u.auth_source !== 'local' && (
                                <span className="rounded-full bg-black/[0.05] px-1.5 py-0.5 text-[10px] text-gray-500 uppercase dark:bg-white/[0.08] dark:text-gray-400">
                                  {u.auth_source}
                                </span>
                              )}
                              {isSelf && (
                                <span className="rounded-full bg-black/[0.05] px-1.5 py-0.5 text-[10px] text-gray-500 dark:bg-white/[0.08] dark:text-gray-400">
                                  {isZh ? '当前账号' : 'You'}
                                </span>
                              )}
                            </div>
                            <div className="truncate text-xs text-gray-500 dark:text-gray-400">
                              {u.email}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Role Pill */}
                      <td className="py-3 pr-3 align-middle">
                        <button
                          type="button"
                          onClick={() => handleOpenEditUser(u)}
                          title={isZh ? '点击编辑角色与资料' : 'Click to edit user'}
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium transition hover:opacity-85 ${roleBadgeClass(u.role)}`}
                        >
                          {roleLabel(u.role, isZh)}
                        </button>
                      </td>

                      {/* Created At */}
                      <td
                        className="hidden py-3 pr-3 align-middle text-xs text-gray-500 tabular-nums md:table-cell dark:text-gray-400"
                        title={formatDateTime(u.created_at)}
                      >
                        {formatDate(u.created_at)}
                      </td>

                      {/* Last Active */}
                      <td
                        className="hidden py-3 pr-3 align-middle text-xs text-gray-500 tabular-nums sm:table-cell dark:text-gray-400"
                        title={formatDateTime(u.last_active_at)}
                      >
                        <span className={online ? 'text-emerald-600 dark:text-emerald-400' : ''}>
                          {formatRelativeTime(u.last_active_at, isZh)}
                        </span>
                      </td>

                      {/* Row Actions */}
                      <td className="py-3 text-right align-middle">
                        <div className="inline-flex items-center justify-end gap-1">
                          {u.role === 'pending' && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleApprovePending(u)}
                                className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2.5 py-1 text-xs font-medium text-emerald-700 transition hover:bg-emerald-500/20 dark:text-emerald-300"
                              >
                                <Check className="size-3" />
                                <span>{isZh ? '批准' : 'Approve'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => requestDeleteUser(u, true)}
                                className="inline-flex items-center gap-1 rounded-full bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-600 transition hover:bg-rose-500/18 dark:text-rose-400"
                              >
                                <X className="size-3" />
                                <span>{isZh ? '拒绝' : 'Reject'}</span>
                              </button>
                            </>
                          )}

                          <button
                            type="button"
                            title={isZh ? '编辑用户' : 'Edit user'}
                            onClick={() => handleOpenEditUser(u)}
                            className="rounded-lg p-1.5 text-gray-400 transition hover:bg-black/[0.05] hover:text-gray-800 dark:hover:bg-white/[0.08] dark:hover:text-gray-100"
                          >
                            <Pencil className="size-3.5" />
                          </button>

                          {selectedGroup && (
                            <button
                              type="button"
                              title={isZh ? '移出分组' : 'Remove from group'}
                              onClick={() => handleRemoveUserFromSelectedGroup(u.id)}
                              className="rounded-lg p-1.5 text-gray-400 transition hover:bg-amber-500/10 hover:text-amber-600 dark:hover:text-amber-400"
                            >
                              <UserMinus className="size-3.5" />
                            </button>
                          )}

                          {u.role !== 'pending' && !isSelf && (
                            <button
                              type="button"
                              title={isZh ? '删除用户' : 'Delete user'}
                              onClick={() => requestDeleteUser(u, false)}
                              className="rounded-lg p-1.5 text-gray-400 transition hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Bar */}
        {filteredAndSortedUsers.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-gray-500 dark:text-gray-400">
            <div className="flex items-center gap-2">
              <span className="tabular-nums">
                {isZh
                  ? `共 ${filteredAndSortedUsers.length} 位用户 · 第 ${safePage} / ${totalPages} 页`
                  : `${filteredAndSortedUsers.length} users · Page ${safePage} of ${totalPages}`}
              </span>
              <PillSelect
                value={String(perPage)}
                onChange={(v) => setPerPage(Number(v))}
                options={[
                  { value: '10', label: isZh ? '10 条/页' : '10 / page' },
                  { value: '20', label: isZh ? '20 条/页' : '20 / page' },
                  { value: '50', label: isZh ? '50 条/页' : '50 / page' },
                ]}
              />
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="flex size-7 items-center justify-center rounded-full bg-black/[0.04] text-gray-600 transition hover:bg-black/[0.08] disabled:opacity-35 dark:bg-white/[0.06] dark:text-gray-300 dark:hover:bg-white/[0.12]"
              >
                <ChevronLeft className="size-3.5" />
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="flex size-7 items-center justify-center rounded-full bg-black/[0.04] text-gray-600 transition hover:bg-black/[0.08] disabled:opacity-35 dark:bg-white/[0.06] dark:text-gray-300 dark:hover:bg-white/[0.12]"
              >
                <ChevronRight className="size-3.5" />
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Add User Modal */}
      <Modal
        open={addUserOpen}
        onClose={() => setAddUserOpen(false)}
        title={isZh ? '添加用户' : 'Add User'}
        subtitle={isZh ? '创建本地账号并分配初始角色' : 'Create a local account and assign a role'}
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <SecondaryPillButton type="button" onClick={() => setAddUserOpen(false)}>
              {isZh ? '取消' : 'Cancel'}
            </SecondaryPillButton>
            <PrimaryPillButton type="button" disabled={submittingAddUser} onClick={handleCreateUser}>
              {submittingAddUser ? (isZh ? '创建中...' : 'Creating...') : isZh ? '创建用户' : 'Create'}
            </PrimaryPillButton>
          </div>
        }
      >
        <div className="space-y-3.5 py-2">
          <div className="space-y-1">
            <label className="text-xs font-medium text-gray-600 dark:text-gray-300">
              {isZh ? '姓名' : 'Name'}
            </label>
            <input
              type="text"
              value={addName}
              onChange={(e) => setAddName(e.target.value)}
              placeholder={isZh ? '请输入用户姓名' : 'Full name'}
              className="w-full rounded-xl bg-black/[0.04] px-3.5 py-2 text-sm text-gray-900 outline-none focus:bg-black/[0.06] dark:bg-white/[0.06] dark:text-white"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-gray-600 dark:text-gray-300">
              {isZh ? '邮箱' : 'Email'}
            </label>
            <input
              type="email"
              value={addEmail}
              onChange={(e) => setAddEmail(e.target.value)}
              placeholder="name@company.com"
              className="w-full rounded-xl bg-black/[0.04] px-3.5 py-2 text-sm text-gray-900 outline-none focus:bg-black/[0.06] dark:bg-white/[0.06] dark:text-white"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-gray-600 dark:text-gray-300">
              {isZh ? '初始密码' : 'Password'}
            </label>
            <input
              type="password"
              value={addPassword}
              onChange={(e) => setAddPassword(e.target.value)}
              placeholder={isZh ? '至少 6 位字符' : 'At least 6 characters'}
              className="w-full rounded-xl bg-black/[0.04] px-3.5 py-2 text-sm text-gray-900 outline-none focus:bg-black/[0.06] dark:bg-white/[0.06] dark:text-white"
            />
          </div>
          <div className="flex items-center justify-between rounded-xl bg-black/[0.025] px-3.5 py-2.5 dark:bg-white/[0.035]">
            <span className="text-xs font-medium text-gray-600 dark:text-gray-300">
              {isZh ? '角色' : 'Role'}
            </span>
            <PillSelect
              value={addRole}
              onChange={(v) => setAddRole(v as 'user' | 'admin' | 'pending')}
              options={[
                { value: 'user', label: isZh ? '普通用户' : 'User' },
                { value: 'admin', label: isZh ? '管理员' : 'Admin' },
                { value: 'pending', label: isZh ? '待审批' : 'Pending' },
              ]}
            />
          </div>
        </div>
      </Modal>

      {/* Edit User Modal */}
      <Modal
        open={Boolean(editingUser)}
        onClose={() => setEditingUser(null)}
        title={isZh ? '编辑用户' : 'Edit User'}
        subtitle={editingUser?.email}
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <SecondaryPillButton type="button" onClick={() => setEditingUser(null)}>
              {isZh ? '取消' : 'Cancel'}
            </SecondaryPillButton>
            <PrimaryPillButton
              type="button"
              disabled={submittingEditUser}
              onClick={handleSaveEditUser}
            >
              {submittingEditUser ? (isZh ? '保存中...' : 'Saving...') : isZh ? '保存' : 'Save'}
            </PrimaryPillButton>
          </div>
        }
      >
        <div className="space-y-3.5 py-2">
          <div className="space-y-1">
            <label className="text-xs font-medium text-gray-600 dark:text-gray-300">
              {isZh ? '姓名' : 'Name'}
            </label>
            <input
              type="text"
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className="w-full rounded-xl bg-black/[0.04] px-3.5 py-2 text-sm text-gray-900 outline-none focus:bg-black/[0.06] dark:bg-white/[0.06] dark:text-white"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-gray-600 dark:text-gray-300">
              {isZh ? '邮箱' : 'Email'}
            </label>
            <input
              type="email"
              value={editEmail}
              onChange={(e) => setEditEmail(e.target.value)}
              className="w-full rounded-xl bg-black/[0.04] px-3.5 py-2 text-sm text-gray-900 outline-none focus:bg-black/[0.06] dark:bg-white/[0.06] dark:text-white"
            />
          </div>
          <div className="flex items-center justify-between rounded-xl bg-black/[0.025] px-3.5 py-2.5 dark:bg-white/[0.035]">
            <span className="text-xs font-medium text-gray-600 dark:text-gray-300">
              {isZh ? '角色' : 'Role'}
            </span>
            <PillSelect
              value={editRole}
              onChange={(v) => setEditRole(v as 'user' | 'admin' | 'pending')}
              options={[
                { value: 'user', label: isZh ? '普通用户' : 'User' },
                { value: 'admin', label: isZh ? '管理员' : 'Admin' },
                { value: 'pending', label: isZh ? '待审批' : 'Pending' },
              ]}
            />
          </div>
          <div className="flex items-center justify-between rounded-xl bg-black/[0.025] px-3.5 py-2.5 dark:bg-white/[0.035]">
            <div>
              <div className="text-xs font-medium text-gray-700 dark:text-gray-200">
                {isZh ? '启用账号' : 'Account Active'}
              </div>
              <div className="text-[11px] text-gray-400">
                {isZh ? '停用后用户将无法登录或访问接口' : 'Disabled users cannot sign in'}
              </div>
            </div>
            <PillSwitch
              checked={editActive}
              disabled={editingUser?.id === currentUser?.id}
              onChange={setEditActive}
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-gray-600 dark:text-gray-300">
              {isZh ? '重置密码（可选）' : 'Reset Password (optional)'}
            </label>
            <input
              type="password"
              value={editPassword}
              onChange={(e) => setEditPassword(e.target.value)}
              placeholder={isZh ? '留空表示不修改密码' : 'Leave blank to keep current password'}
              className="w-full rounded-xl bg-black/[0.04] px-3.5 py-2 text-sm text-gray-900 outline-none focus:bg-black/[0.06] dark:bg-white/[0.06] dark:text-white"
            />
          </div>
        </div>
      </Modal>

      {/* Group Create/Edit Modal */}
      <Modal
        open={groupModalOpen}
        onClose={() => setGroupModalOpen(false)}
        title={
          editingGroup
            ? isZh
              ? '编辑用户分组'
              : 'Edit Group'
            : isZh
              ? '新建用户分组'
              : 'Create Group'
        }
        subtitle={
          isZh
            ? '设置分组层级及该分组的细粒度功能权限'
            : 'Configure group hierarchy and granular permissions'
        }
        maxWidthClass="max-w-2xl"
        footer={
          <div className="flex justify-end gap-2">
            <SecondaryPillButton type="button" onClick={() => setGroupModalOpen(false)}>
              {isZh ? '取消' : 'Cancel'}
            </SecondaryPillButton>
            <PrimaryPillButton type="button" disabled={submittingGroup} onClick={handleSaveGroup}>
              {submittingGroup ? (isZh ? '保存中...' : 'Saving...') : isZh ? '保存分组' : 'Save Group'}
            </PrimaryPillButton>
          </div>
        }
      >
        <div className="space-y-4 py-2">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-xs font-medium text-gray-600 dark:text-gray-300">
                {isZh ? '分组名称' : 'Group Name'}
              </label>
              <input
                type="text"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder={isZh ? '例如：研发团队' : 'e.g. Engineering'}
                className="w-full rounded-xl bg-black/[0.04] px-3.5 py-2 text-sm text-gray-900 outline-none focus:bg-black/[0.06] dark:bg-white/[0.06] dark:text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-gray-600 dark:text-gray-300">
                {isZh ? '上级分组（可选）' : 'Parent Group (optional)'}
              </label>
              <select
                value={groupParentId}
                onChange={(e) => setGroupParentId(e.target.value)}
                className="w-full rounded-xl bg-black/[0.04] px-3.5 py-2 text-sm text-gray-900 outline-none focus:bg-black/[0.06] dark:bg-white/[0.06] dark:text-white"
              >
                <option value="">{isZh ? '无（顶级分组）' : 'None (Top-level)'}</option>
                {groups
                  .filter((g) => !disallowedParentIds.has(g.id))
                  .map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-medium text-gray-600 dark:text-gray-300">
              {isZh ? '描述' : 'Description'}
            </label>
            <input
              type="text"
              value={groupDesc}
              onChange={(e) => setGroupDesc(e.target.value)}
              placeholder={isZh ? '简述该分组的职责或权限范围' : 'Describe this group'}
              className="w-full rounded-xl bg-black/[0.04] px-3.5 py-2 text-sm text-gray-900 outline-none focus:bg-black/[0.06] dark:bg-white/[0.06] dark:text-white"
            />
          </div>

          <PermissionEditor value={groupPerms} onChange={setGroupPerms} isZh={isZh} />
        </div>
      </Modal>

      {/* Group Members Modal */}
      <Modal
        open={Boolean(membersModalGroup)}
        onClose={() => setMembersModalGroup(null)}
        title={
          membersModalGroup
            ? isZh
              ? `管理成员 · ${membersModalGroup.name}`
              : `Members · ${membersModalGroup.name}`
            : ''
        }
        subtitle={
          isZh
            ? `已选择 ${selectedMemberIds.size} 位用户`
            : `${selectedMemberIds.size} user(s) selected`
        }
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <SecondaryPillButton type="button" onClick={() => setMembersModalGroup(null)}>
              {isZh ? '取消' : 'Cancel'}
            </SecondaryPillButton>
            <PrimaryPillButton
              type="button"
              disabled={submittingMembers}
              onClick={handleSaveMembers}
            >
              {submittingMembers ? (isZh ? '保存中...' : 'Saving...') : isZh ? '保存成员' : 'Save'}
            </PrimaryPillButton>
          </div>
        }
      >
        <div className="space-y-3 py-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={memberSearch}
              onChange={(e) => setMemberSearch(e.target.value)}
              placeholder={isZh ? '搜索用户姓名或邮箱...' : 'Filter users...'}
              className="w-full rounded-full bg-black/[0.04] py-1.5 pr-3 pl-8 text-xs text-gray-800 outline-none focus:bg-black/[0.06] dark:bg-white/[0.06] dark:text-gray-100"
            />
          </div>

          <div className="max-h-72 divide-y divide-black/[0.04] overflow-y-auto rounded-2xl bg-black/[0.02] dark:divide-white/[0.05] dark:bg-white/[0.03]">
            {modalFilteredMembers.map((u) => {
              const checked = selectedMemberIds.has(u.id);
              return (
                <label
                  key={u.id}
                  className="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 transition hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        setSelectedMemberIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(u.id)) next.delete(u.id);
                          else next.add(u.id);
                          return next;
                        });
                      }}
                      className="sr-only"
                    />
                    <span
                      className={`flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                        checked
                          ? 'border-[#0e385f] bg-[#0e385f] text-white dark:border-[#5ca4e6] dark:bg-[#5ca4e6] dark:text-gray-950'
                          : 'border-gray-300 bg-transparent dark:border-gray-600'
                      }`}
                    >
                      {checked && <Check className="size-2.5" strokeWidth={3} />}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-medium text-gray-800 dark:text-gray-100">
                        {u.name}
                      </div>
                      <div className="truncate text-[11px] text-gray-500 dark:text-gray-400">
                        {u.email}
                      </div>
                    </div>
                  </div>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] ${roleBadgeClass(u.role)}`}>
                    {roleLabel(u.role, isZh)}
                  </span>
                </label>
              );
            })}
            {modalFilteredMembers.length === 0 && (
              <div className="py-8 text-center text-xs text-gray-400">
                {isZh ? '没有匹配的用户' : 'No matching users'}
              </div>
            )}
          </div>
        </div>
      </Modal>

      {/* Default Permissions Modal */}
      <Modal
        open={defaultPermsOpen}
        onClose={() => setDefaultPermsOpen(false)}
        title={isZh ? '默认用户权限' : 'Default User Permissions'}
        subtitle={
          isZh
            ? '应用于所有未分配特定分组权限的普通用户'
            : 'Baseline permissions applied to standard users without group overrides'
        }
        maxWidthClass="max-w-2xl"
        footer={
          <div className="flex justify-end gap-2">
            <SecondaryPillButton type="button" onClick={() => setDefaultPermsOpen(false)}>
              {isZh ? '取消' : 'Cancel'}
            </SecondaryPillButton>
            <PrimaryPillButton
              type="button"
              disabled={loadingDefaultPerms || savingDefaultPerms}
              onClick={handleSaveDefaultPerms}
            >
              {savingDefaultPerms ? (isZh ? '保存中...' : 'Saving...') : isZh ? '保存默认权限' : 'Save'}
            </PrimaryPillButton>
          </div>
        }
      >
        <div className="py-2">
          {loadingDefaultPerms ? (
            <div className="py-10 text-center text-xs text-gray-400">
              {isZh ? '正在读取默认权限...' : 'Loading default permissions...'}
            </div>
          ) : (
            <PermissionEditor value={defaultPerms} onChange={setDefaultPerms} isZh={isZh} />
          )}
        </div>
      </Modal>

      {/* Confirmation Modal */}
      <Modal
        open={Boolean(confirmState)}
        onClose={() => !confirmBusy && setConfirmState(null)}
        title={confirmState?.title}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <SecondaryPillButton
              type="button"
              disabled={confirmBusy}
              onClick={() => setConfirmState(null)}
            >
              {isZh ? '取消' : 'Cancel'}
            </SecondaryPillButton>
            <button
              type="button"
              disabled={confirmBusy}
              onClick={async () => {
                if (!confirmState) return;
                setConfirmBusy(true);
                try {
                  await confirmState.onConfirm();
                  setConfirmState(null);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : String(err));
                } finally {
                  setConfirmBusy(false);
                }
              }}
              className={`rounded-full px-4 py-1.5 text-xs font-medium text-white transition disabled:opacity-50 ${
                confirmState?.danger
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : 'bg-[#0e385f] hover:bg-[#0b2c4c]'
              }`}
            >
              {confirmBusy ? (isZh ? '处理中...' : 'Working...') : confirmState?.confirmLabel}
            </button>
          </div>
        }
      >
        <p className="py-2 text-sm leading-relaxed text-gray-600 dark:text-gray-300">
          {confirmState?.message}
        </p>
      </Modal>
    </div>
  );
}
