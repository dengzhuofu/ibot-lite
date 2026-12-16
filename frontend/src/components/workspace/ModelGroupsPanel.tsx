import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Globe,
  GripVertical,
  Lock,
  Pencil,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { api, type AccessGrant, type ModelGroupItem, type ModelItem } from '@/api/client';
import { Modal } from '@/components/ui/Modal';
import { PrimaryPillButton, SecondaryPillButton } from '@/components/ui/SettingPrimitives';
import { AccessControlModal, AccessControlPanel } from './AccessControlModal';
import { ConfirmDialog } from './ConfirmDialog';
import { getAccessSummary } from './VisibilityBadge';

export const UNGROUPED_ID = '__ungrouped__';

interface ModelGroupsPanelProps {
  groups: ModelGroupItem[];
  models: ModelItem[];
  selectedGroupId: string | null;
  onSelectGroup: (id: string | null) => void;
  draggingModelId: string | null;
  onAssignModelToGroup: (model: ModelItem, groupId: string | null) => Promise<void>;
  onRefresh: () => Promise<void>;
  isZh: boolean;
  isAdmin: boolean;
  canCreateGroup?: boolean;
}

export function ModelGroupsPanel({
  groups,
  models,
  selectedGroupId,
  onSelectGroup,
  draggingModelId,
  onAssignModelToGroup,
  onRefresh,
  isZh,
  isAdmin,
  canCreateGroup = true,
}: ModelGroupsPanelProps) {
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [draggingGroupId, setDraggingGroupId] = useState<string | null>(null);
  const [showAddPicker, setShowAddPicker] = useState(false);
  const [addQuery, setAddQuery] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<ModelGroupItem | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupDesc, setGroupDesc] = useState('');
  const [groupGrants, setGroupGrants] = useState<AccessGrant[]>([]);
  const [accessGroup, setAccessGroup] = useState<ModelGroupItem | null>(null);
  const [deletingGroup, setDeletingGroup] = useState<ModelGroupItem | null>(null);

  const modelsByGroup = useMemo(() => {
    const map = new Map<string, ModelItem[]>();
    for (const g of groups) map.set(g.id, []);
    for (const m of models) {
      if (m.group_id && map.has(m.group_id)) {
        map.get(m.group_id)!.push(m);
      }
    }
    return map;
  }, [groups, models]);

  const selectedGroup =
    selectedGroupId && selectedGroupId !== UNGROUPED_ID
      ? groups.find((g) => g.id === selectedGroupId) ?? null
      : null;

  const draggingModel = useMemo(
    () => (draggingModelId ? models.find((m) => m.id === draggingModelId) ?? null : null),
    [draggingModelId, models]
  );

  const addCandidates = useMemo(() => {
    if (!selectedGroup) return [];
    const q = addQuery.trim().toLowerCase();
    return models
      .filter((m) => m.group_id !== selectedGroup.id)
      .filter((m) => !q || m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q));
  }, [models, selectedGroup, addQuery]);

  const openCreateModal = () => {
    setEditingGroup(null);
    setGroupName('');
    setGroupDesc('');
    setGroupGrants([]);
    setModalOpen(true);
  };

  const openEditModal = (g: ModelGroupItem) => {
    setEditingGroup(g);
    setGroupName(g.name);
    setGroupDesc(g.description || '');
    setGroupGrants(g.access_grants || []);
    setModalOpen(true);
  };

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupName.trim()) return;
    try {
      if (editingGroup) {
        await api.updateModelGroup(editingGroup.id, {
          name: groupName.trim(),
          description: groupDesc.trim(),
          position: editingGroup.position,
          ...(isAdmin ? { access_grants: groupGrants } : {}),
        });
        toast.success(isZh ? '智能体分组已更新' : 'Agent group updated');
      } else {
        const created = await api.createModelGroup({
          name: groupName.trim(),
          description: groupDesc.trim(),
          position: groups.length,
          ...(isAdmin ? { access_grants: groupGrants } : {}),
        });
        toast.success(isZh ? '智能体分组创建成功' : 'Agent group created');
        onSelectGroup(created.id);
        setShowAddPicker(true);
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const confirmDeleteGroup = async () => {
    if (!deletingGroup) return;
    try {
      await api.deleteModelGroup(deletingGroup.id);
      if (selectedGroupId === deletingGroup.id) {
        onSelectGroup(null);
        setShowAddPicker(false);
      }
      toast.success(isZh ? '已删除智能体分组' : 'Agent group deleted');
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setDeletingGroup(null);
    }
  };

  const handleDropOnGroup = async (e: React.DragEvent, targetGroupId: string | null) => {
    e.preventDefault();
    setDragOverTarget(null);

    // Case 1: Reordering group cards
    const draggedGroup = e.dataTransfer.getData('text/ibot-model-group-id') || draggingGroupId;
    if (draggedGroup && targetGroupId && draggedGroup !== targetGroupId) {
      const ids = groups.map((g) => g.id);
      const fromIdx = ids.indexOf(draggedGroup);
      const toIdx = ids.indexOf(targetGroupId);
      if (fromIdx !== -1 && toIdx !== -1) {
        ids.splice(fromIdx, 1);
        ids.splice(toIdx, 0, draggedGroup);
        try {
          await api.reorderModelGroups(ids);
          await onRefresh();
        } catch (err) {
          toast.error(err instanceof Error ? err.message : 'Reorder failed');
        }
      }
      setDraggingGroupId(null);
      return;
    }

    // Case 2: Dropping an agent card into a group
    const modelId = e.dataTransfer.getData('text/ibot-model-id') || draggingModelId;
    if (!modelId) return;
    const model = models.find((m) => m.id === modelId);
    if (!model) return;
    await onAssignModelToGroup(model, targetGroupId);
  };

  return (
    <section className="mt-1 mb-5" aria-label={isZh ? '智能体分组' : 'Agent groups'}>
      <div className="mb-2 flex flex-col gap-2 px-0.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-medium text-gray-500 dark:text-gray-400">
            {isZh ? '智能体分组' : 'Agent groups'}
          </h2>

          {(isAdmin || canCreateGroup) && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2 text-xs text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-850 dark:hover:text-white"
            >
              <Plus className="size-3.5" strokeWidth={2} />
              <span>{isZh ? '新建智能体分组' : 'New Agent Group'}</span>
            </button>
          )}
        </div>

        {groups.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => {
                onSelectGroup(null);
                setShowAddPicker(false);
              }}
              className={`cursor-pointer rounded-full px-2.5 py-1 transition-colors ${
                selectedGroupId === null
                  ? 'bg-gray-200/75 font-medium text-gray-900 dark:bg-gray-800 dark:text-gray-100'
                  : 'text-gray-500 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-850 dark:hover:text-white'
              }`}
            >
              {isZh ? '全部智能体' : 'All Agents'}
            </button>

            <button
              type="button"
              onClick={() => {
                onSelectGroup(selectedGroupId === UNGROUPED_ID ? null : UNGROUPED_ID);
                setShowAddPicker(false);
              }}
              onDragOver={(e) => {
                if (draggingModel?.group_id) {
                  e.preventDefault();
                  setDragOverTarget(UNGROUPED_ID);
                }
              }}
              onDragLeave={() => setDragOverTarget(null)}
              onDrop={(e) => handleDropOnGroup(e, null)}
              className={`cursor-pointer rounded-full px-2.5 py-1 transition-colors ${
                dragOverTarget === UNGROUPED_ID
                  ? 'bg-gray-200 font-medium text-gray-900 ring-1 ring-gray-400 dark:bg-gray-700 dark:text-white'
                  : draggingModel?.group_id
                    ? 'bg-gray-100 text-gray-900 ring-1 ring-gray-300 dark:bg-gray-800 dark:text-white'
                    : selectedGroupId === UNGROUPED_ID
                      ? 'bg-gray-200/75 font-medium text-gray-900 dark:bg-gray-800 dark:text-gray-100'
                      : 'text-gray-500 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-850 dark:hover:text-white'
              }`}
            >
              {dragOverTarget === UNGROUPED_ID
                ? isZh
                  ? '拖放到此取消分组'
                  : 'Drop here to ungroup'
                : isZh
                  ? '未分组'
                  : 'Ungrouped'}
            </button>

            {draggingModelId && (
              <span className="ml-1 text-xs text-gray-500 dark:text-gray-400">
                {isZh ? '拖放到下方分组卡片即可归组' : 'Drop onto a group card below'}
              </span>
            )}
          </div>
        )}
      </div>

      {groups.length === 0 ? (
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-gray-50 px-4 py-3 text-xs text-gray-600 dark:bg-gray-850/65 dark:text-gray-300">
          <span>
            {isZh
              ? '暂无智能体分组。创建一个分组并将智能体归入其中。'
              : 'No agent groups yet. Create one and add agents to it.'}
          </span>
          {(isAdmin || canCreateGroup) && (
            <button
              type="button"
              onClick={openCreateModal}
              className="shrink-0 cursor-pointer font-medium text-gray-900 hover:underline dark:text-gray-100"
            >
              {isZh ? '创建智能体分组' : 'Create Agent Group'}
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-2.5">
          {groups.map((group) => {
            const members = modelsByGroup.get(group.id) || [];
            const isSelected = selectedGroupId === group.id;
            const isDragOver = dragOverTarget === group.id;
            const canEditGroup = isAdmin || group.write_access !== false;
            const canDropModel = Boolean(draggingModelId) && draggingModel?.group_id !== group.id;
            const canDropGroup = Boolean(draggingGroupId) && draggingGroupId !== group.id;

            return (
              <div
                key={group.id}
                role="button"
                tabIndex={0}
                draggable={canEditGroup}
                onDragStart={(e) => {
                  if (!canEditGroup) return;
                  setDraggingGroupId(group.id);
                  e.dataTransfer.setData('text/ibot-model-group-id', group.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragEnd={() => {
                  setDraggingGroupId(null);
                  setDragOverTarget(null);
                }}
                title={group.description || group.name}
                onClick={() => {
                  if (isSelected) {
                    onSelectGroup(null);
                    setShowAddPicker(false);
                  } else {
                    onSelectGroup(group.id);
                    setShowAddPicker(members.length === 0 && canEditGroup);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectGroup(isSelected ? null : group.id);
                  }
                }}
                onDragOver={(e) => {
                  if (canDropModel || canDropGroup) {
                    e.preventDefault();
                    setDragOverTarget(group.id);
                  }
                }}
                onDragLeave={() => {
                  if (dragOverTarget === group.id) setDragOverTarget(null);
                }}
                onDrop={(e) => handleDropOnGroup(e, group.id)}
                className={`group/gcard relative flex cursor-pointer flex-col justify-between rounded-2xl p-3.5 text-left transition-colors ${
                  isDragOver
                    ? 'bg-gray-200/80 ring-1.5 ring-inset ring-gray-900 dark:bg-gray-800 dark:ring-gray-100'
                    : canDropModel
                      ? 'bg-gray-50 ring-1 ring-inset ring-gray-400/80 dark:bg-gray-850/80'
                      : isSelected
                        ? 'bg-gray-100 ring-1 ring-inset ring-gray-900/20 dark:bg-gray-800/90 dark:ring-white/25'
                        : 'bg-gray-50 hover:bg-gray-100/85 dark:bg-gray-850/65 dark:hover:bg-gray-850'
                } ${draggingGroupId === group.id ? 'opacity-50' : ''}`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="min-w-0 truncate text-[0.875rem] leading-5 font-medium text-gray-900 dark:text-gray-100">
                    {group.name}
                  </span>
                  {canEditGroup && (
                    <GripVertical className="size-3.5 shrink-0 text-gray-300 opacity-0 transition group-hover/gcard:opacity-100" />
                  )}
                </div>

                <div className="mt-2.5 min-h-[3.25rem]">
                  {isDragOver && canDropModel ? (
                    <div className="flex h-[3.25rem] items-center text-xs font-medium text-gray-900 dark:text-gray-100">
                      {isZh ? '拖放到此处添加' : 'Drop here to add'}
                    </div>
                  ) : isDragOver && canDropGroup ? (
                    <div className="flex h-[3.25rem] items-center text-xs font-medium text-[#0e385f]">
                      {isZh ? '松开以调整分组顺序' : 'Drop to reorder'}
                    </div>
                  ) : members.length === 0 ? (
                    <div className="flex h-[3.25rem] items-center text-xs text-gray-400 dark:text-gray-500">
                      {isZh ? '拖拽智能体到此或点击添加' : 'Drag agents here or click to add'}
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {members.slice(0, 2).map((m) => (
                        <div key={m.id} className="flex items-center gap-2">
                          <img
                            src={m.profile_image_url || '/ibot-avatar.png'}
                            alt=""
                            className="size-4 shrink-0 rounded-md bg-white object-cover dark:bg-gray-900"
                          />
                          <span className="min-w-0 truncate text-xs leading-4 text-gray-600 dark:text-gray-300">
                            {m.name}
                          </span>
                        </div>
                      ))}
                      {members.length > 2 && (
                        <div className="flex items-center gap-1.5 pt-0.5">
                          <div className="flex items-center -space-x-1">
                            {members.slice(2, 5).map((extra) => (
                              <img
                                key={extra.id}
                                src={extra.profile_image_url || '/ibot-avatar.png'}
                                alt=""
                                className="size-3.5 rounded-full bg-white object-cover ring-1 ring-gray-50 dark:bg-gray-900 dark:ring-gray-850"
                              />
                            ))}
                          </div>
                          <span className="text-[11px] leading-3 text-gray-500 dark:text-gray-400">
                            {isZh ? `还有 ${members.length - 2} 个` : `+${members.length - 2} more`}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div
                  className="mt-3 flex items-center justify-between gap-2 text-[11px] text-gray-500 dark:text-gray-400"
                  onClick={(e) => e.stopPropagation()}
                >
                  {(() => {
                    const summary = getAccessSummary(group.access_grants, isZh);
                    return (
                      <button
                        type="button"
                        disabled={!isAdmin}
                        title={isZh ? '共享与权限' : 'Sharing & Permissions'}
                        onClick={() => setAccessGroup(group)}
                        className="-ml-1 inline-flex min-w-0 cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-gray-600 transition hover:bg-black/[0.04] hover:text-gray-900 disabled:cursor-default dark:text-gray-300 dark:hover:bg-white/[0.06]"
                      >
                        {summary.visibility === 'public' ? (
                          <Globe className="size-3 shrink-0 text-emerald-600" />
                        ) : summary.visibility === 'shared' ? (
                          <Users className="size-3 shrink-0 text-blue-500" />
                        ) : (
                          <Lock className="size-3 shrink-0 text-gray-400" />
                        )}
                        <span className="truncate">{summary.label}</span>
                      </button>
                    );
                  })()}

                  {canEditGroup && (
                    <div
                      className={`flex shrink-0 items-center gap-0.5 transition-opacity ${
                        isSelected
                          ? 'opacity-100'
                          : 'opacity-0 group-hover/gcard:opacity-100 focus-within:opacity-100'
                      }`}
                    >
                      <button
                        type="button"
                        title={isZh ? '编辑分组' : 'Edit group'}
                        onClick={() => openEditModal(group)}
                        className="flex size-5 items-center justify-center rounded-md text-gray-400 hover:text-gray-900 dark:hover:text-white"
                      >
                        <Pencil className="size-3" />
                      </button>
                      <button
                        type="button"
                        title={isZh ? '删除分组' : 'Delete group'}
                        onClick={() => setDeletingGroup(group)}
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

      {/* Active group header & inline add-agent picker */}
      {selectedGroup && (
        <div className="mt-3 rounded-2xl bg-gray-50 px-4 py-3 dark:bg-gray-850/65">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <button
                type="button"
                title={isZh ? '返回全部' : 'Back to all'}
                onClick={() => {
                  onSelectGroup(null);
                  setShowAddPicker(false);
                }}
                className="flex size-7 shrink-0 items-center justify-center rounded-lg text-gray-500 transition hover:bg-black/[0.04] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.06] dark:hover:text-white"
              >
                <ArrowLeft className="size-3.5" strokeWidth={2} />
              </button>
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-gray-900 dark:text-gray-100">
                  {selectedGroup.name}
                </div>
                {selectedGroup.description && (
                  <div className="truncate text-xs text-gray-500 dark:text-gray-400">
                    {selectedGroup.description}
                  </div>
                )}
              </div>
            </div>

            {(isAdmin || selectedGroup.write_access !== false) && (
              <div className="relative flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddPicker((v) => !v)}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-[#0e385f] px-3.5 text-xs font-normal text-white transition hover:bg-[#124575] dark:bg-[#2a689e]"
                >
                  {showAddPicker ? (
                    <>
                      <X className="size-3" strokeWidth={2.2} />
                      <span>{isZh ? '完成' : 'Done'}</span>
                    </>
                  ) : (
                    <>
                      <Plus className="size-3" strokeWidth={2.2} />
                      <span>{isZh ? '添加智能体' : 'Add Agent'}</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          {showAddPicker && (
            <div className="mt-3 rounded-xl border border-black/[0.06] bg-white p-3 dark:border-white/[0.08] dark:bg-gray-900">
              <div className="relative mb-2">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-gray-400" />
                <input
                  value={addQuery}
                  onChange={(e) => setAddQuery(e.target.value)}
                  placeholder={isZh ? '搜索并添加智能体到当前分组...' : 'Search agents to add...'}
                  className="h-8 w-full rounded-lg bg-gray-50 pl-8 pr-3 text-xs outline-none dark:bg-white/[0.05]"
                />
              </div>
              <div className="max-h-44 space-y-1 overflow-y-auto">
                {addCandidates.length === 0 ? (
                  <div className="py-3 text-center text-xs text-gray-400">
                    {isZh ? '暂无可添加的智能体' : 'No agents available to add'}
                  </div>
                ) : (
                  addCandidates.map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-gray-50 dark:hover:bg-white/[0.05]"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <img
                          src={m.profile_image_url || '/ibot-avatar.png'}
                          alt=""
                          className="size-5 rounded-md object-cover"
                        />
                        <span className="truncate font-medium text-gray-800 dark:text-gray-200">
                          {m.name}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void onAssignModelToGroup(m, selectedGroup.id)}
                        className="shrink-0 rounded-full bg-gray-100 px-2.5 py-0.5 text-[11px] font-medium text-gray-700 hover:bg-[#0e385f] hover:text-white"
                      >
                        {isZh ? '添加' : 'Add'}
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Create / Edit Group Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          editingGroup
            ? isZh
              ? '编辑智能体分组'
              : 'Edit Agent Group'
            : isZh
              ? '新建智能体分组'
              : 'New Agent Group'
        }
        size="md"
      >
        <form onSubmit={handleSaveGroup} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-gray-700">{isZh ? '分组名称' : 'Group Name'}</span>
            <input
              required
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder={isZh ? '例如：Document Analyst' : 'e.g. Document Analyst'}
              className="h-9 w-full rounded-xl border border-black/[0.08] bg-gray-50/70 px-3 text-xs outline-none focus:border-[#0e385f]"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-gray-700">{isZh ? '描述' : 'Description'}</span>
            <textarea
              rows={2}
              value={groupDesc}
              onChange={(e) => setGroupDesc(e.target.value)}
              placeholder={isZh ? '可选：描述该分组的适用部门或场景' : 'Optional description'}
              className="w-full rounded-xl border border-black/[0.08] bg-gray-50/70 p-3 text-xs outline-none focus:border-[#0e385f]"
            />
          </label>

          {isAdmin && (
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-gray-700">
                {isZh ? '可见范围与发布' : 'Visibility & Publishing'}
              </span>
              <AccessControlPanel
                accessGrants={groupGrants}
                onChange={setGroupGrants}
                share={true}
                sharePublic={true}
                allowPublicWrite={false}
                isZh={isZh}
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <SecondaryPillButton type="button" onClick={() => setModalOpen(false)}>
              {isZh ? '取消' : 'Cancel'}
            </SecondaryPillButton>
            <PrimaryPillButton type="submit">{isZh ? '保存' : 'Save'}</PrimaryPillButton>
          </div>
        </form>
      </Modal>

      <AccessControlModal
        open={Boolean(accessGroup)}
        onClose={() => setAccessGroup(null)}
        title={`${isZh ? '分组发布权限' : 'Group Publishing'} · ${accessGroup?.name || ''}`}
        accessGrants={accessGroup?.access_grants || []}
        onChange={async (nextGrants) => {
          if (!accessGroup) return;
          try {
            await api.updateModelGroupAccess(accessGroup.id, nextGrants);
            toast.success(isZh ? '分组权限已更新' : 'Group access updated');
            await onRefresh();
            setAccessGroup(null);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
          }
        }}
        share={isAdmin}
        sharePublic={isAdmin}
        allowPublicWrite={false}
        isZh={isZh}
      />

      <ConfirmDialog
        open={Boolean(deletingGroup)}
        title={isZh ? '删除智能体分组？' : 'Delete Agent Group?'}
        message={
          isZh
            ? `确定删除分组“${deletingGroup?.name || ''}”？分组内的智能体不会被删除，将变为未分组。`
            : `Delete group "${deletingGroup?.name || ''}"? Agents inside will remain ungrouped.`
        }
        confirmLabel={isZh ? '确认删除' : 'Delete'}
        isZh={isZh}
        onConfirm={confirmDeleteGroup}
        onCancel={() => setDeletingGroup(null)}
      />
    </section>
  );
}
