import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowUpDown,
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  Folder,
  Globe,
  GripVertical,
  LayoutGrid,
  List,
  Lock,
  MoreHorizontal,
  PanelLeft,
  Pencil,
  Plus,
  Search,
  Shield,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { notifyUpdated } from '@/utils/notify';
import {
  api,
  type AccessGrant,
  type WebAppGroupItem,
  type WebAppItem,
} from '@/api/client';
import { EmptyState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';
import {
  PillSelect,
  PillSwitch,
  PrimaryPillButton,
  SecondaryPillButton,
} from '@/components/ui/SettingPrimitives';
import {
  AccessButton,
  AccessControlModal,
  AccessControlPanel,
} from './AccessControlModal';
import { ConfirmDialog } from './ConfirmDialog';
import { getAccessSummary, VisibilityBadge } from './VisibilityBadge';

const UNGROUPED_ID = '__ungrouped__';
const DEFAULT_PUBLIC_GRANTS: AccessGrant[] = [
  { principal_type: 'user', principal_id: '*', permission: 'read' },
];

const AVATAR_TONES = [
  'bg-[#0e385f]/[0.09] text-[#0e385f] dark:bg-[#2a689e]/25 dark:text-[#84bdf0]',
  'bg-slate-900/[0.06] text-slate-700 dark:bg-white/[0.1] dark:text-slate-200',
  'bg-sky-900/[0.08] text-sky-800 dark:bg-sky-500/20 dark:text-sky-300',
  'bg-teal-900/[0.08] text-teal-800 dark:bg-teal-500/20 dark:text-teal-300',
  'bg-indigo-900/[0.08] text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-300',
  'bg-amber-900/[0.08] text-amber-800 dark:bg-amber-500/20 dark:text-amber-300',
];

export function appAvatarTone(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
}

export function appHostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function WebAppAvatar({
  name,
  url,
  className = 'size-8 rounded-xl',
  textClassName = 'text-xs',
}: {
  name: string;
  url: string;
  className?: string;
  textClassName?: string;
}) {
  const [idx, setIdx] = useState(0);
  const [loaded, setLoaded] = useState(false);

  const candidates = useMemo(() => {
    try {
      const origin = new URL(url).origin;
      return [`${origin}/favicon.ico`, `${origin}/apple-touch-icon.png`];
    } catch {
      return [];
    }
  }, [url]);

  const src = candidates[idx] || '';

  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden ring-1 ring-inset ring-black/[0.06] dark:ring-white/[0.08] ${appAvatarTone(name)} ${className}`}
    >
      <span className={`select-none font-semibold leading-none ${textClassName}`}>
        {(name || '?').trim().charAt(0).toUpperCase()}
      </span>
      {src && (
        <img
          src={src}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onLoad={() => setLoaded(true)}
          onError={() => setIdx((n) => n + 1)}
          className={`absolute inset-0 size-full object-contain p-[16%] transition-opacity duration-150 ${
            loaded ? 'bg-white opacity-100 dark:bg-gray-900' : 'bg-transparent opacity-0'
          }`}
        />
      )}
    </span>
  );
}

interface AppsSectionProps {
  apps: WebAppItem[];
  groups: WebAppGroupItem[];
  isZh: boolean;
  isAdmin: boolean;
  canShare?: boolean;
  canSharePublic?: boolean;
  createModalOpen: boolean;
  onCloseCreateModal: () => void;
  onRefresh: () => Promise<void>;
}

export function AppsSection({
  apps,
  groups,
  isZh,
  isAdmin,
  canShare = true,
  canSharePublic = true,
  createModalOpen,
  onCloseCreateModal,
  onRefresh,
}: AppsSectionProps) {
  const navigate = useNavigate();
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [sortBy, setSortBy] = useState<'updated' | 'name'>('updated');
  const [query, setQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [showPreviews, setShowPreviews] = useState(false);

  const [draggingAppId, setDraggingAppId] = useState<string | null>(null);
  const [draggingGroupId, setDraggingGroupId] = useState<string | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [showAddPicker, setShowAddPicker] = useState(false);
  const [addQuery, setAddQuery] = useState('');
  const [assignMenuAppId, setAssignMenuAppId] = useState<string | null>(null);
  const [cardMenuAppId, setCardMenuAppId] = useState<string | null>(null);
  const [deletingApp, setDeletingApp] = useState<WebAppItem | null>(null);
  const [deletingGroup, setDeletingGroup] = useState<WebAppGroupItem | null>(null);

  // Create / Edit Group modal
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<WebAppGroupItem | null>(null);
  const [grpName, setGrpName] = useState('');
  const [grpDesc, setGrpDesc] = useState('');
  const [grpGrants, setGrpGrants] = useState<AccessGrant[]>([]);

  // Create / Edit APP modal
  const [editingApp, setEditingApp] = useState<WebAppItem | null>(null);
  const [localEditModalOpen, setLocalEditModalOpen] = useState(false);
  const [appName, setAppName] = useState('');
  const [appUrl, setAppUrl] = useState('');
  const [appDesc, setAppDesc] = useState('');
  const [appGroupId, setAppGroupId] = useState('');
  const [appShowSidebar, setAppShowSidebar] = useState(true);
  const [appGrants, setAppGrants] = useState<AccessGrant[]>(DEFAULT_PUBLIC_GRANTS);
  const [appModalAccessOpen, setAppModalAccessOpen] = useState(false);

  // Standalone AccessControl modal for quick access edit on cards/groups
  const [accessTarget, setAccessTarget] = useState<{
    kind: 'app' | 'group';
    id: string;
    name: string;
    grants: AccessGrant[];
  } | null>(null);

  const isAppModalVisible = createModalOpen || localEditModalOpen;

  const openEditAppModal = (app: WebAppItem) => {
    setEditingApp(app);
    setAppName(app.name);
    setAppUrl(app.url);
    setAppDesc(app.description || '');
    setAppGroupId(app.group_id || '');
    setAppShowSidebar(app.show_in_sidebar);
    setAppGrants(app.access_grants || []);
    setLocalEditModalOpen(true);
  };

  const closeAppModal = () => {
    setLocalEditModalOpen(false);
    setEditingApp(null);
    setAppName('');
    setAppUrl('');
    setAppDesc('');
    setAppGroupId(
      selectedGroupId && selectedGroupId !== UNGROUPED_ID ? selectedGroupId : ''
    );
    setAppShowSidebar(true);
    setAppGrants(DEFAULT_PUBLIC_GRANTS);
    onCloseCreateModal();
  };

  const groupMap = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);
  const appsByGroup = useMemo(() => {
    const map = new Map<string, WebAppItem[]>();
    for (const g of groups) map.set(g.id, []);
    for (const a of apps) {
      if (a.group_id && map.has(a.group_id)) map.get(a.group_id)!.push(a);
    }
    return map;
  }, [apps, groups]);

  const selectedGroup =
    selectedGroupId && selectedGroupId !== UNGROUPED_ID
      ? groupMap.get(selectedGroupId) ?? null
      : null;

  const filteredApps = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = apps.filter((a) => {
      if (statusFilter === 'active' && !a.is_active) return false;
      if (statusFilter === 'inactive' && a.is_active) return false;
      if (selectedGroupId === UNGROUPED_ID && a.group_id) return false;
      if (selectedGroup && a.group_id !== selectedGroup.id) return false;
      if (
        q &&
        !a.name.toLowerCase().includes(q) &&
        !a.url.toLowerCase().includes(q) &&
        !(a.description || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    return [...list].sort((a, b) =>
      sortBy === 'name'
        ? a.name.localeCompare(b.name)
        : (b.updated_at || 0) - (a.updated_at || 0)
    );
  }, [apps, statusFilter, selectedGroupId, selectedGroup, query, sortBy]);

  const addCandidates = useMemo(() => {
    if (!selectedGroup) return [];
    const q = addQuery.trim().toLowerCase();
    return apps
      .filter((a) => a.group_id !== selectedGroup.id)
      .filter((a) => !q || a.name.toLowerCase().includes(q) || a.url.toLowerCase().includes(q));
  }, [apps, selectedGroup, addQuery]);

  const handleAssignAppToGroup = async (app: WebAppItem, targetGroupId: string | null) => {
    if (app.group_id === targetGroupId) return;
    try {
      await api.updateWebApp(app.id, {
        group_id: targetGroupId,
        clear_group: targetGroupId === null,
      });
      await onRefresh();
      toast.success(
        targetGroupId
          ? isZh
            ? `已归入分组 "${groupMap.get(targetGroupId)?.name || ''}"`
            : `Added to "${groupMap.get(targetGroupId)?.name || ''}"`
          : isZh
            ? '已移出分组'
            : 'Removed from group'
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grpName.trim()) return;
    try {
      if (editingGroup) {
        await api.updateWebAppGroup(editingGroup.id, {
          name: grpName.trim(),
          description: grpDesc.trim(),
          position: editingGroup.position,
          ...(isAdmin ? { access_grants: grpGrants } : {}),
        });
        toast.success(isZh ? 'APP 分组已更新' : 'APP group updated');
      } else {
        const created = await api.createWebAppGroup({
          name: grpName.trim(),
          description: grpDesc.trim(),
          ...(isAdmin ? { access_grants: grpGrants } : {}),
        });
        setSelectedGroupId(created.id);
        setShowAddPicker(true);
        toast.success(isZh ? 'APP 分组创建成功' : 'APP group created');
      }
      setGroupModalOpen(false);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appName.trim() || !appUrl.trim()) return;
    try {
      if (editingApp) {
        await api.updateWebApp(editingApp.id, {
          name: appName.trim(),
          url: appUrl.trim(),
          description: appDesc.trim(),
          group_id: appGroupId || null,
          clear_group: !appGroupId,
          show_in_sidebar: appShowSidebar,
          access_grants: appGrants,
        });
        toast.success(isZh ? 'APP 已更新' : 'APP updated');
      } else {
        await api.createWebApp({
          name: appName.trim(),
          url: appUrl.trim(),
          description: appDesc.trim(),
          group_id: appGroupId || null,
          show_in_sidebar: appShowSidebar,
          access_grants: appGrants,
        });
        toast.success(isZh ? 'APP 创建成功' : 'APP created');
      }
      closeAppModal();
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      className="space-y-0"
      onClick={() => {
        setAssignMenuAppId(null);
        setCardMenuAppId(null);
      }}
    >
      {/* APP GROUPS PANEL */}
      <section className="mt-1 mb-5">
        <div className="mb-2 flex flex-col gap-2 px-0.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-medium text-gray-500 dark:text-gray-400">
              {isZh ? 'APP 分组' : 'APP Groups'}
            </h2>
            <button
              type="button"
              onClick={() => {
                setEditingGroup(null);
                setGrpName('');
                setGrpDesc('');
                setGrpGrants([]);
                setGroupModalOpen(true);
              }}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2 text-xs text-gray-500 transition hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-850 dark:hover:text-white"
            >
              <Plus className="size-3.5" strokeWidth={2} />
              <span>{isZh ? '新建 APP 分组' : 'New APP Group'}</span>
            </button>
          </div>

          {groups.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setSelectedGroupId(null);
                  setShowAddPicker(false);
                }}
                className={`cursor-pointer rounded-full px-2.5 py-1 transition ${
                  selectedGroupId === null
                    ? 'bg-gray-200/75 font-medium text-gray-900 dark:bg-gray-800 dark:text-white'
                    : 'text-gray-500 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-850'
                }`}
              >
                {isZh ? '全部 APP' : 'All APPs'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedGroupId(selectedGroupId === UNGROUPED_ID ? null : UNGROUPED_ID);
                  setShowAddPicker(false);
                }}
                onDragOver={(e) => {
                  if (draggingAppId) {
                    e.preventDefault();
                    setDragOverTarget(UNGROUPED_ID);
                  }
                }}
                onDragLeave={() => setDragOverTarget(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverTarget(null);
                  const aid = e.dataTransfer.getData('text/ibot-app-id') || draggingAppId;
                  const target = apps.find((x) => x.id === aid);
                  if (target) handleAssignAppToGroup(target, null);
                }}
                className={`cursor-pointer rounded-full px-2.5 py-1 transition ${
                  dragOverTarget === UNGROUPED_ID
                    ? 'bg-gray-200 font-medium text-gray-900 ring-1 ring-gray-400'
                    : selectedGroupId === UNGROUPED_ID
                      ? 'bg-gray-200/75 font-medium text-gray-900 dark:bg-gray-800 dark:text-white'
                      : 'text-gray-500 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-850'
                }`}
              >
                {isZh ? '未分组' : 'Ungrouped'}
              </button>
            </div>
          )}
        </div>

        {groups.length === 0 ? (
          <EmptyState
            variant="compact"
            icon={<Folder className="size-4" strokeWidth={1.6} />}
            title={isZh ? '暂无 APP 分组' : 'No APP groups yet'}
            description={isZh ? '分组归类并共享到侧边栏' : 'Organize and share web apps'}
            actionLabel={isZh ? '创建 APP 分组' : 'Create APP Group'}
            onAction={() => {
              setEditingGroup(null);
              setGrpName('');
              setGrpDesc('');
              setGrpGrants([]);
              setGroupModalOpen(true);
            }}
          />
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-2.5">
            {groups.map((grp) => {
              const members = appsByGroup.get(grp.id) || [];
              const isSelected = selectedGroupId === grp.id;
              const isDragOver = dragOverTarget === grp.id;
              const summary = getAccessSummary(grp.access_grants, isZh);
              const canDragGroup = isAdmin || grp.write_access;
              return (
                <div
                  key={grp.id}
                  role="button"
                  tabIndex={0}
                  draggable={canDragGroup}
                  onDragStart={(e) => {
                    if (!canDragGroup) return;
                    setDraggingGroupId(grp.id);
                    e.dataTransfer.setData('text/ibot-app-group-id', grp.id);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragEnd={() => {
                    setDraggingGroupId(null);
                    setDragOverTarget(null);
                  }}
                  onClick={() => {
                    if (isSelected) {
                      setSelectedGroupId(null);
                      setShowAddPicker(false);
                    } else {
                      setSelectedGroupId(grp.id);
                      setShowAddPicker(members.length === 0 && canDragGroup);
                    }
                  }}
                  onDragOver={(e) => {
                    if (draggingAppId || (draggingGroupId && draggingGroupId !== grp.id)) {
                      e.preventDefault();
                      setDragOverTarget(grp.id);
                    }
                  }}
                  onDragLeave={() => {
                    if (dragOverTarget === grp.id) setDragOverTarget(null);
                  }}
                  onDrop={async (e) => {
                    e.preventDefault();
                    setDragOverTarget(null);
                    const gid = e.dataTransfer.getData('text/ibot-app-group-id') || draggingGroupId;
                    if (gid && gid !== grp.id) {
                      const ids = groups.map((x) => x.id);
                      const fromIdx = ids.indexOf(gid);
                      const toIdx = ids.indexOf(grp.id);
                      if (fromIdx !== -1 && toIdx !== -1) {
                        ids.splice(fromIdx, 1);
                        ids.splice(toIdx, 0, gid);
                        try {
                          await api.reorderWebAppGroups(ids);
                          await onRefresh();
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : 'Reorder failed');
                        }
                      }
                      setDraggingGroupId(null);
                      return;
                    }
                    const aid = e.dataTransfer.getData('text/ibot-app-id') || draggingAppId;
                    const target = apps.find((x) => x.id === aid);
                    if (target) await handleAssignAppToGroup(target, grp.id);
                  }}
                  className={`group/gcard relative flex cursor-pointer flex-col justify-between rounded-2xl p-3.5 text-left transition-colors ${
                    isDragOver
                      ? 'bg-gray-200/80 ring-1.5 ring-inset ring-gray-900 dark:bg-gray-800'
                      : isSelected
                        ? 'bg-gray-100 ring-1 ring-inset ring-gray-900/20 dark:bg-gray-800/90 dark:ring-white/25'
                        : 'bg-gray-50 hover:bg-gray-100/85 dark:bg-gray-850/65 dark:hover:bg-gray-850'
                  } ${draggingGroupId === grp.id ? 'opacity-50' : ''}`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="truncate text-[0.875rem] font-medium text-gray-900 dark:text-gray-100">
                      {grp.name}
                    </div>
                    {canDragGroup && (
                      <GripVertical className="size-3.5 shrink-0 text-gray-300 opacity-0 transition group-hover/gcard:opacity-100" />
                    )}
                  </div>
                  <div className="mt-2.5 min-h-[3.25rem]">
                    {members.length === 0 ? (
                      <div className="flex h-[3.25rem] items-center text-xs text-gray-400">
                        {isZh ? '拖拽 APP 到此或点击添加' : 'Drag APPs here or click to add'}
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {members.slice(0, 2).map((a) => (
                          <div key={a.id} className="flex items-center gap-2">
                            <WebAppAvatar name={a.name} url={a.url} className="size-4 rounded-md" textClassName="text-[9px]" />
                            <span className="truncate text-xs text-gray-600 dark:text-gray-300">
                              {a.name}
                            </span>
                          </div>
                        ))}
                        {members.length > 2 && (
                          <div className="text-[11px] text-gray-500">
                            {isZh ? `还有 ${members.length - 2} 个` : `+${members.length - 2} more`}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  <div
                    className="mt-3 flex items-center justify-between gap-2 text-[11px] text-gray-500"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      disabled={!isAdmin}
                      onClick={() =>
                        setAccessTarget({
                          kind: 'group',
                          id: grp.id,
                          name: grp.name,
                          grants: grp.access_grants || [],
                        })
                      }
                      className="inline-flex min-w-0 items-center gap-1 rounded-md px-1 -ml-1 py-0.5 hover:bg-black/[0.04] hover:text-gray-900 disabled:cursor-default dark:hover:bg-white/[0.06]"
                    >
                      {summary.visibility === 'public' ? (
                        <Globe className="size-3 text-emerald-600" />
                      ) : summary.visibility === 'shared' ? (
                        <Users className="size-3 text-blue-500" />
                      ) : (
                        <Lock className="size-3 text-gray-400" />
                      )}
                      <span className="truncate">{summary.label}</span>
                    </button>

                    {grp.write_access && (
                      <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover/gcard:opacity-100">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingGroup(grp);
                            setGrpName(grp.name);
                            setGrpDesc(grp.description || '');
                            setGrpGrants(grp.access_grants || []);
                            setGroupModalOpen(true);
                          }}
                          className="flex size-5 items-center justify-center rounded-md text-gray-400 hover:text-gray-900 dark:hover:text-white"
                        >
                          <Pencil className="size-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingGroup(grp)}
                          className="flex size-5 items-center justify-center rounded-md text-gray-400 hover:text-red-500"
                        >
                          <Trash2 className="size-3" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Active Group Bar */}
        {selectedGroup && (
          <div className="mt-3 rounded-2xl bg-gray-50 px-4 py-3 dark:bg-gray-850/65">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedGroupId(null);
                    setShowAddPicker(false);
                  }}
                  className="flex size-7 items-center justify-center rounded-lg text-gray-500 hover:bg-black/[0.04]"
                >
                  <ArrowLeft className="size-3.5" />
                </button>
                <span className="text-sm font-medium text-gray-900 dark:text-white">
                  {selectedGroup.name}
                </span>
              </div>
              {selectedGroup.write_access && (
                <button
                  type="button"
                  onClick={() => setShowAddPicker((v) => !v)}
                  className="inline-flex h-7 items-center gap-1 rounded-full bg-[#0e385f] px-3.5 text-xs text-white hover:bg-[#124575]"
                >
                  {showAddPicker ? <X className="size-3" /> : <Plus className="size-3" />}
                  <span>
                    {showAddPicker ? (isZh ? '完成' : 'Done') : isZh ? '添加 APP' : 'Add APP'}
                  </span>
                </button>
              )}
            </div>
            {showAddPicker && (
              <div className="mt-3 border-t border-gray-200/70 pt-3 dark:border-gray-800">
                <div className="flex items-center gap-2 rounded-xl bg-white px-3 py-1.5 dark:bg-gray-900">
                  <Search className="size-3.5 text-gray-400" />
                  <input
                    value={addQuery}
                    onChange={(e) => setAddQuery(e.target.value)}
                    placeholder={isZh ? '搜索要添加的 APP' : 'Search APPs to add'}
                    className="w-full bg-transparent text-xs outline-none"
                  />
                </div>
                <div className="mt-1.5 max-h-40 space-y-0.5 overflow-y-auto">
                  {addCandidates.length === 0 ? (
                    <div className="py-3 text-center text-xs text-gray-400">
                      {isZh ? '没有可添加的 APP' : 'No more APPs to add'}
                    </div>
                  ) : (
                    addCandidates.map((cand) => (
                      <button
                        key={cand.id}
                        type="button"
                        onClick={() => handleAssignAppToGroup(cand, selectedGroup.id)}
                        className="flex w-full items-center justify-between rounded-xl px-2 py-1.5 text-left text-xs hover:bg-white dark:hover:bg-gray-900"
                      >
                        <span className="truncate font-medium">{cand.name}</span>
                        <Plus className="size-3.5 text-gray-400" />
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* APPS TOOLBAR */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs">
          {(
            [
              { key: 'all', label: isZh ? '全部' : 'All' },
              { key: 'active', label: isZh ? '已启用' : 'Enabled' },
              { key: 'inactive', label: isZh ? '已禁用' : 'Disabled' },
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setStatusFilter(item.key)}
              className={`cursor-pointer rounded-full px-2.5 py-1 transition ${
                statusFilter === item.key
                  ? 'bg-gray-200/75 font-medium text-gray-900 dark:bg-gray-800 dark:text-white'
                  : 'text-gray-500 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <div className="flex h-8 w-48 items-center gap-1.5 rounded-xl bg-gray-50 px-2.5 dark:bg-gray-850/70">
            <Search className="size-3.5 text-gray-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={isZh ? '搜索 APP' : 'Search APPs'}
              className="w-full bg-transparent text-xs outline-none placeholder:text-gray-400"
            />
          </div>

          <button
            type="button"
            onClick={() => setSortBy((s) => (s === 'updated' ? 'name' : 'updated'))}
            className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs text-gray-500 transition hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400"
          >
            <ArrowUpDown className="size-3" />
            <span>{sortBy === 'updated' ? (isZh ? '更新于' : 'Updated') : isZh ? '名称' : 'Name'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowPreviews((v) => !v)}
            title={isZh ? '切换实时网页预览' : 'Toggle live preview'}
            className={`inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs transition ${
              showPreviews
                ? 'bg-gray-200/80 text-gray-900 dark:bg-gray-800 dark:text-white'
                : 'text-gray-500 hover:bg-gray-100 dark:text-gray-400'
            }`}
          >
            {showPreviews ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
            <span>{isZh ? '预览' : 'Preview'}</span>
          </button>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`flex size-7 items-center justify-center rounded-lg ${
                viewMode === 'grid'
                  ? 'bg-gray-100 text-gray-900 dark:bg-gray-850 dark:text-white'
                  : 'text-gray-400 hover:text-gray-700'
              }`}
            >
              <LayoutGrid className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`flex size-7 items-center justify-center rounded-lg ${
                viewMode === 'list'
                  ? 'bg-gray-100 text-gray-900 dark:bg-gray-850 dark:text-white'
                  : 'text-gray-400 hover:text-gray-700'
              }`}
            >
              <List className="size-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* APPS GRID / LIST */}
      {filteredApps.length === 0 ? (
        <EmptyState
          variant="page"
          icon={<LayoutGrid className="size-5" strokeWidth={1.6} />}
          title={isZh ? '暂无 APP' : 'No APPs yet'}
          description={
            isZh
              ? '添加内嵌企业应用，统一挂载到工作空间与侧边栏'
              : 'Add embedded enterprise apps to your workspace'
          }
          actionLabel={isZh ? '创建 APP' : 'Create APP'}
          onAction={() => {
            setEditingApp(null);
            setAppName('');
            setAppUrl('');
            setAppDesc('');
            setAppGroupId(
              selectedGroupId && selectedGroupId !== UNGROUPED_ID ? selectedGroupId : ''
            );
            setLocalEditModalOpen(true);
          }}
        />
      ) : (
        <div
          className={
            viewMode === 'grid'
              ? 'grid grid-cols-[repeat(auto-fill,minmax(16.5rem,1fr))] gap-3'
              : 'space-y-1.5'
          }
        >
          {filteredApps.map((app) => {
            const currentGroup = app.group_id ? groupMap.get(app.group_id) ?? null : null;
            return (
              <div
                key={app.id}
                draggable={groups.length > 0 && app.write_access}
                onDragStart={(e) => {
                  e.dataTransfer.setData('text/ibot-app-id', app.id);
                  setDraggingAppId(app.id);
                }}
                onDragEnd={() => setDraggingAppId(null)}
                onClick={() => navigate(`/apps/${app.id}`)}
                className={`group/app relative flex cursor-pointer flex-col overflow-hidden rounded-2xl bg-gray-50 transition hover:bg-gray-100/90 dark:bg-gray-850/65 dark:hover:bg-gray-850 ${
                  !app.is_active ? 'opacity-65' : ''
                }`}
              >
                {showPreviews && viewMode === 'grid' && (
                  <div className="relative aspect-video w-full overflow-hidden border-b border-black/[0.05] bg-white dark:bg-gray-900">
                    <iframe
                      src={app.url}
                      title={app.name}
                      className="pointer-events-none h-[800px] w-[1280px] origin-top-left scale-[0.25] border-0"
                    />
                  </div>
                )}

                <div className="flex flex-1 flex-col p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <WebAppAvatar name={app.name} url={app.url} className="size-8 rounded-xl" textClassName="text-xs" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[0.875rem] font-medium text-gray-900 group-hover/app:underline dark:text-white">
                            {app.name}
                          </span>
                          <VisibilityBadge accessGrants={app.access_grants} isZh={isZh} />
                        </div>
                        <div className="truncate text-[11px] text-gray-400">{appHostOf(app.url)}</div>
                      </div>
                    </div>

                    <div
                      className="relative flex shrink-0 items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => setCardMenuAppId(cardMenuAppId === app.id ? null : app.id)}
                        className="flex size-6 items-center justify-center rounded-lg text-gray-400 opacity-0 transition group-hover/app:opacity-100 hover:bg-black/[0.05] hover:text-gray-800"
                      >
                        <MoreHorizontal className="size-4" />
                      </button>
                      {app.write_access && (
                        <PillSwitch
                          checked={app.is_active}
                          onChange={async (v) => {
                            try {
                              await api.updateWebApp(app.id, { is_active: v });
                              await onRefresh();
                              notifyUpdated(
                                isZh,
                                v
                                  ? isZh
                                    ? `已启用 APP「${app.name}」`
                                    : `Enabled "${app.name}"`
                                  : isZh
                                    ? `已停用 APP「${app.name}」`
                                    : `Disabled "${app.name}"`
                              );
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : 'Update failed');
                            }
                          }}
                        />
                      )}

                      {cardMenuAppId === app.id && (
                        <div className="absolute top-full right-0 z-40 mt-1 w-44 rounded-2xl bg-white p-1.5 text-xs text-gray-800 shadow-lg ring-1 ring-black/[0.06] dark:bg-[#232327] dark:text-gray-100 dark:ring-white/[0.08]">
                          {app.write_access && (
                            <button
                              type="button"
                              onClick={() => {
                                setCardMenuAppId(null);
                                openEditAppModal(app);
                              }}
                              className="flex h-7 w-full items-center gap-2 rounded-xl px-2 text-left hover:bg-gray-100 dark:hover:bg-white/[0.08]"
                            >
                              <Pencil className="size-3.5" />
                              <span>{isZh ? '编辑' : 'Edit'}</span>
                            </button>
                          )}
                          {app.write_access && canShare && (
                            <button
                              type="button"
                              onClick={() => {
                                setCardMenuAppId(null);
                                setAccessTarget({
                                  kind: 'app',
                                  id: app.id,
                                  name: app.name,
                                  grants: app.access_grants || [],
                                });
                              }}
                              className="flex h-7 w-full items-center gap-2 rounded-xl px-2 text-left hover:bg-gray-100 dark:hover:bg-white/[0.08]"
                            >
                              <Shield className="size-3.5" />
                              <span>{isZh ? '共享与权限' : 'Sharing & Permissions'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={async () => {
                              setCardMenuAppId(null);
                              const curInSidebar = app.in_sidebar ?? app.show_in_sidebar;
                              await api.setWebAppSidebar(app.id, !curInSidebar);
                              await onRefresh();
                              toast.success(
                                !curInSidebar
                                  ? isZh
                                    ? '已在我的侧边栏显示'
                                    : 'Shown in your sidebar'
                                  : isZh
                                    ? '已从我的侧边栏隐藏'
                                    : 'Hidden from your sidebar'
                              );
                            }}
                            className="flex h-7 w-full items-center gap-2 rounded-xl px-2 text-left hover:bg-gray-100 dark:hover:bg-white/[0.08]"
                          >
                            <PanelLeft className="size-3.5" />
                            <span>
                              {(app.in_sidebar ?? app.show_in_sidebar)
                                ? isZh
                                  ? '从我的侧边栏隐藏'
                                  : 'Hide from sidebar'
                                : isZh
                                  ? '显示在我的侧边栏'
                                  : 'Show in sidebar'}
                            </span>
                          </button>
                          <a
                            href={app.url}
                            target="_blank"
                            rel="noreferrer"
                            className="flex h-7 w-full items-center gap-2 rounded-xl px-2 text-left hover:bg-gray-100 dark:hover:bg-white/[0.08]"
                          >
                            <ExternalLink className="size-3.5" />
                            <span>{isZh ? '新标签页打开' : 'Open in new tab'}</span>
                          </a>
                          {app.write_access && (
                            <>
                              <div className="mx-1 my-0.5 h-px bg-gray-100 dark:bg-white/[0.08]" />
                              <button
                                type="button"
                                onClick={() => {
                                  setCardMenuAppId(null);
                                  setDeletingApp(app);
                                }}
                                className="flex h-7 w-full items-center gap-2 rounded-xl px-2 text-left text-red-600 hover:bg-red-50"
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

                  <p className="mt-2.5 line-clamp-2 min-h-[2rem] flex-1 text-xs leading-5 text-gray-500 dark:text-gray-400">
                    {app.description}
                  </p>

                  <div
                    className="mt-3 flex items-center justify-between gap-2 pt-0.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="relative min-w-0">
                      {groups.length > 0 && app.write_access ? (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setAssignMenuAppId(assignMenuAppId === app.id ? null : app.id)
                            }
                            className="-ml-1.5 inline-flex h-6 max-w-[10.5rem] items-center gap-1 rounded-lg px-1.5 text-xs text-gray-400 hover:bg-black/[0.04] hover:text-gray-900"
                          >
                            {currentGroup ? (
                              <>
                                <Folder className="size-3 shrink-0" />
                                <span className="truncate">{currentGroup.name}</span>
                              </>
                            ) : (
                              <>
                                <Plus className="size-3 shrink-0" />
                                <span>{isZh ? '归入分组' : 'Add to group'}</span>
                              </>
                            )}
                          </button>
                          {assignMenuAppId === app.id && (
                            <div className="absolute top-full left-0 z-40 mt-1 min-w-[11rem] rounded-2xl bg-white p-1.5 text-xs shadow-lg ring-1 ring-black/[0.06] dark:bg-[#232327]">
                              {groups.map((g) => (
                                <button
                                  key={g.id}
                                  type="button"
                                  onClick={() => {
                                    setAssignMenuAppId(null);
                                    handleAssignAppToGroup(app, g.id);
                                  }}
                                  className="flex h-7 w-full items-center justify-between gap-2 rounded-xl px-2 text-left hover:bg-gray-100 dark:hover:bg-white/[0.08]"
                                >
                                  <span className="truncate">{g.name}</span>
                                  {g.id === app.group_id && <Check className="size-3.5" />}
                                </button>
                              ))}
                              {currentGroup && (
                                <>
                                  <div className="mx-1 my-1 h-px bg-gray-100" />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAssignMenuAppId(null);
                                      handleAssignAppToGroup(app, null);
                                    }}
                                    className="flex h-7 w-full items-center gap-2 rounded-xl px-2 text-left text-red-600 hover:bg-red-50"
                                  >
                                    <X className="size-3.5" />
                                    <span>{isZh ? '移出分组' : 'Remove from group'}</span>
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </>
                      ) : currentGroup ? (
                        <span className="inline-flex items-center gap-1 text-xs text-gray-400">
                          <Folder className="size-3" />
                          <span>{currentGroup.name}</span>
                        </span>
                      ) : (
                        <span />
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => navigate(`/apps/${app.id}`)}
                      className="-mr-1.5 inline-flex h-6 items-center rounded-lg px-2 text-xs font-medium text-gray-500 hover:bg-black/[0.05] hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
                    >
                      {isZh ? '打开' : 'Open'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit APP Group Modal */}
      <Modal
        open={groupModalOpen}
        onClose={() => setGroupModalOpen(false)}
        title={
          editingGroup
            ? isZh
              ? '编辑 APP 分组'
              : 'Edit APP Group'
            : isZh
              ? '创建 APP 分组'
              : 'Create APP Group'
        }
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSaveGroup} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-gray-700 dark:text-gray-300">
              {isZh ? 'APP 分组名称' : 'APP Group Name'}
            </label>
            <input
              required
              autoFocus
              value={grpName}
              onChange={(e) => setGrpName(e.target.value)}
              placeholder={isZh ? '输入 APP 分组名称' : 'Enter APP group name'}
              className="h-10 w-full rounded-xl bg-gray-100/80 px-3 text-sm outline-none dark:bg-white/[0.06]"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-gray-700 dark:text-gray-300">
              {isZh ? '描述' : 'Description'}
            </label>
            <input
              value={grpDesc}
              onChange={(e) => setGrpDesc(e.target.value)}
              placeholder={isZh ? '描述这个 APP 分组的用途' : 'Describe this APP group'}
              className="h-10 w-full rounded-xl bg-gray-100/80 px-3 text-sm outline-none dark:bg-white/[0.06]"
            />
          </div>
          {isAdmin && (
            <AccessControlPanel
              accessGrants={grpGrants}
              onChange={setGrpGrants}
              isZh={isZh}
              allowWriteRole={false}
              readLabel={isZh ? '可使用' : 'Use'}
            />
          )}
          <div className="flex justify-end gap-2 pt-2">
            <SecondaryPillButton type="button" onClick={() => setGroupModalOpen(false)}>
              {isZh ? '取消' : 'Cancel'}
            </SecondaryPillButton>
            <PrimaryPillButton type="submit">{isZh ? '保存' : 'Save'}</PrimaryPillButton>
          </div>
        </form>
      </Modal>

      {/* Create / Edit APP Modal matching WebAppModal.svelte */}
      <Modal
        open={isAppModalVisible}
        onClose={closeAppModal}
        title={editingApp ? (isZh ? '编辑 APP' : 'Edit APP') : isZh ? '创建 APP' : 'Create APP'}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSaveApp} className="space-y-3.5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-gray-700 dark:text-gray-300">
              {isZh ? 'APP 名称' : 'APP Name'}
            </label>
            <input
              required
              autoFocus
              value={appName}
              onChange={(e) => setAppName(e.target.value)}
              placeholder={isZh ? '输入 APP 名称' : 'Enter APP name'}
              className="h-10 w-full rounded-xl bg-gray-100/80 px-3 text-sm outline-none dark:bg-white/[0.06]"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-gray-700 dark:text-gray-300">
              {isZh ? '网站地址 (URL)' : 'Website URL'}
            </label>
            <input
              required
              type="url"
              value={appUrl}
              onChange={(e) => setAppUrl(e.target.value)}
              placeholder="https://internal.topform.group/app"
              className="h-10 w-full rounded-xl bg-gray-100/80 px-3 text-sm outline-none dark:bg-white/[0.06]"
            />
            <p className="mt-1 text-[11px] text-gray-400">
              {isZh
                ? '应用将在对话区域内嵌打开，并自动签发安全 handoff 票据；若目标站点禁止嵌入，可点击右上角新标签页打开。'
                : 'Opens embedded inside iBot with a signed handoff ticket.'}
            </p>
          </div>

          {groups.length > 0 && (
            <div className="flex items-center justify-between gap-3">
              <label className="text-xs font-medium text-gray-700 dark:text-gray-300">
                {isZh ? 'APP 分组' : 'APP Group'}
              </label>
              <PillSelect
                variant="pill"
                value={appGroupId}
                onChange={async (nextGroup) => {
                  setAppGroupId(nextGroup);
                  if (editingApp) {
                    try {
                      await api.updateWebApp(editingApp.id, { group_id: nextGroup || null });
                      await onRefresh();
                      notifyUpdated(isZh, isZh ? 'APP 分组已更新' : 'APP group updated');
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : 'Update failed');
                    }
                  }
                }}
                options={[
                  { value: '', label: isZh ? '未分组' : 'Ungrouped' },
                  ...groups.map((g) => ({ value: g.id, label: g.name })),
                ]}
              />
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-gray-700 dark:text-gray-300">
              {isZh ? '描述' : 'Description'}
            </label>
            <textarea
              rows={2}
              value={appDesc}
              onChange={(e) => setAppDesc(e.target.value)}
              placeholder={isZh ? '简短描述该应用的功能与用途' : 'Describe this web app'}
              className="w-full rounded-xl bg-gray-100/80 p-3 text-xs outline-none dark:bg-white/[0.06]"
            />
          </div>

          <div className="flex items-center justify-between rounded-xl bg-gray-50 px-3 py-2 text-xs dark:bg-white/[0.04]">
            <span>{isZh ? '显示在侧边栏' : 'Show in sidebar'}</span>
            <PillSwitch
              checked={appShowSidebar}
              onChange={async (v) => {
                setAppShowSidebar(v);
                if (editingApp) {
                  try {
                    await api.updateWebApp(editingApp.id, { show_in_sidebar: v });
                    await onRefresh();
                    notifyUpdated(isZh, isZh ? '侧边栏显示已更新' : 'Sidebar visibility updated');
                  } catch (err) {
                    setAppShowSidebar(!v);
                    toast.error(err instanceof Error ? err.message : 'Update failed');
                  }
                }
              }}
            />
          </div>

          <div className="flex items-center justify-between rounded-xl bg-gray-50 px-3 py-2 text-xs dark:bg-white/[0.04]">
            <span>{isZh ? '谁可以使用此 APP？' : 'Who can use this APP?'}</span>
            <AccessButton
              accessGrants={appGrants}
              isZh={isZh}
              onClick={() => setAppModalAccessOpen(true)}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <SecondaryPillButton type="button" onClick={closeAppModal}>
              {isZh ? '取消' : 'Cancel'}
            </SecondaryPillButton>
            <PrimaryPillButton type="submit">{isZh ? '保存' : 'Save'}</PrimaryPillButton>
          </div>
        </form>
      </Modal>

      {/* Nested Access Modal for Create/Edit APP */}
      <AccessControlModal
        open={appModalAccessOpen}
        onClose={() => setAppModalAccessOpen(false)}
        title={isZh ? '谁可以使用此 APP？' : 'Who can use this APP?'}
        initialGrants={appGrants}
        isZh={isZh}
        share={canShare}
        sharePublic={canSharePublic}
        allowWriteRole={false}
        readLabel={isZh ? '可使用' : 'Use'}
        onSave={(grants) => setAppGrants(grants)}
      />

      {/* Quick Access Modal for APP / APP Group cards */}
      <AccessControlModal
        open={Boolean(accessTarget)}
        onClose={() => setAccessTarget(null)}
        title={
          accessTarget
            ? `${isZh ? '共享与权限' : 'Sharing & Permissions'} · ${accessTarget.name}`
            : undefined
        }
        initialGrants={accessTarget?.grants || []}
        isZh={isZh}
        share={accessTarget?.kind === 'group' ? isAdmin : canShare}
        sharePublic={accessTarget?.kind === 'group' ? isAdmin : canSharePublic}
        allowWriteRole={false}
        readLabel={isZh ? '可使用' : 'Use'}
        onSave={async (grants) => {
          if (!accessTarget) return;
          try {
            if (accessTarget.kind === 'group') {
              await api.updateWebAppGroupAccess(accessTarget.id, grants);
              notifyUpdated(isZh, isZh ? '分组权限已更新' : 'Group permissions updated');
            } else {
              const res = await api.updateWebAppAccess(accessTarget.id, grants);
              if (res.removed_from_groups?.length) {
                toast.success(
                  isZh
                    ? `已更新。因权限范围缩小，已移出共享分组：${res.removed_from_groups.join('、')}`
                    : `Updated. Removed from shared groups: ${res.removed_from_groups.join(', ')}`
                );
              } else {
                notifyUpdated(isZh, isZh ? 'APP 权限已更新' : 'APP permissions updated');
              }
            }
            await onRefresh();
          } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(deletingApp)}
        title={isZh ? '删除 APP？' : 'Delete APP?'}
        message={
          isZh
            ? `确定删除内嵌应用“${deletingApp?.name || ''}”？此操作不可撤销。`
            : `Delete "${deletingApp?.name || ''}"? This cannot be undone.`
        }
        confirmLabel={isZh ? '确认删除' : 'Delete'}
        isZh={isZh}
        onConfirm={async () => {
          if (!deletingApp) return;
          try {
            await api.deleteWebApp(deletingApp.id);
            await onRefresh();
            toast.success(isZh ? '已删除 APP' : 'APP deleted');
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Delete failed');
          } finally {
            setDeletingApp(null);
          }
        }}
        onCancel={() => setDeletingApp(null)}
      />

      <ConfirmDialog
        open={Boolean(deletingGroup)}
        title={isZh ? '删除 APP 分组？' : 'Delete APP Group?'}
        message={
          isZh
            ? `确定删除分组“${deletingGroup?.name || ''}”？组内的 APP 不会被删除，将变为未分组。`
            : `Delete group "${deletingGroup?.name || ''}"? APPs inside will become ungrouped.`
        }
        confirmLabel={isZh ? '确认删除' : 'Delete'}
        isZh={isZh}
        onConfirm={async () => {
          if (!deletingGroup) return;
          try {
            await api.deleteWebAppGroup(deletingGroup.id);
            if (selectedGroupId === deletingGroup.id) setSelectedGroupId(null);
            await onRefresh();
            toast.success(isZh ? '已删除 APP 分组' : 'APP group deleted');
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Delete failed');
          } finally {
            setDeletingGroup(null);
          }
        }}
        onCancel={() => setDeletingGroup(null)}
      />
    </div>
  );
}
