import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Globe, Lock, Plus, Search, User as UserIcon, Users, X } from 'lucide-react';
import {
  api,
  type AccessGrant,
  type DirectoryGroupItem,
  type DirectoryUserItem,
} from '@/api/client';
import { Modal } from '@/components/ui/Modal';
import { PillSwitch, PrimaryPillButton, SecondaryPillButton } from '@/components/ui/SettingPrimitives';
import { getAccessSummary } from './VisibilityBadge';

interface AccessControlPanelProps {
  accessGrants: AccessGrant[];
  onChange: (next: AccessGrant[]) => void;
  isZh: boolean;
  allowWriteRole?: boolean;
  allowPublicWrite?: boolean;
  allowPublic?: boolean;
  share?: boolean;
  sharePublic?: boolean;
  readLabel?: string;
  emptyText?: string;
}

function dedupeGrants(grants: AccessGrant[]): AccessGrant[] {
  const map = new Map<string, AccessGrant>();
  for (const g of grants) {
    if (!g.principal_type || !g.principal_id || !g.permission) continue;
    map.set(`${g.principal_type}:${g.principal_id}:${g.permission}`, g);
  }
  return Array.from(map.values());
}

export function AccessControlPanel({
  accessGrants,
  onChange,
  isZh,
  allowWriteRole = true,
  allowPublicWrite = false,
  allowPublic = true,
  share = true,
  sharePublic,
  readLabel,
  emptyText,
}: AccessControlPanelProps) {
  const effectiveAllowPublic = share && (sharePublic !== undefined ? sharePublic : allowPublic);
  const [users, setUsers] = useState<DirectoryUserItem[]>([]);
  const [groups, setGroups] = useState<DirectoryGroupItem[]>([]);
  const [visOpen, setVisOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);

  useEffect(() => {
    Promise.all([
      api.listUserDirectory().catch(() => []),
      api.listGroupDirectory().catch(() => []),
    ]).then(([u, g]) => {
      setUsers(u);
      setGroups(g);
    });
  }, []);

  const userMap = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const groupMap = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);

  const isPublic = accessGrants.some(
    (g) => g.principal_type === 'user' && g.principal_id === '*' && g.permission === 'read'
  );
  const isPublicWrite = accessGrants.some(
    (g) => g.principal_type === 'user' && g.principal_id === '*' && g.permission === 'write'
  );

  // Deduplicated list of specific principals (groups + users excluding '*')
  const principals = useMemo(() => {
    const map = new Map<
      string,
      { principal_type: 'user' | 'group'; principal_id: string; canWrite: boolean }
    >();
    for (const g of accessGrants) {
      if (g.principal_id === '*' || (g.principal_type !== 'user' && g.principal_type !== 'group')) {
        continue;
      }
      const key = `${g.principal_type}:${g.principal_id}`;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          principal_type: g.principal_type,
          principal_id: g.principal_id,
          canWrite: g.permission === 'write',
        });
      } else if (g.permission === 'write') {
        existing.canWrite = true;
      }
    }
    return Array.from(map.values());
  }, [accessGrants]);

  const setVisibility = (mode: 'private' | 'public') => {
    setVisOpen(false);
    const filtered = accessGrants.filter(
      (g) => !((g.principal_type === 'user' || g.principal_type === 'anyone') && g.principal_id === '*')
    );
    if (mode === 'public') {
      filtered.push({ principal_type: 'user', principal_id: '*', permission: 'read' });
    }
    onChange(dedupeGrants(filtered));
  };

  const togglePublicWrite = (checked: boolean) => {
    let next = accessGrants.filter(
      (g) => !(g.principal_type === 'user' && g.principal_id === '*' && g.permission === 'write')
    );
    if (checked) {
      next = [
        ...next,
        { principal_type: 'user', principal_id: '*', permission: 'read' },
        { principal_type: 'user', principal_id: '*', permission: 'write' },
      ];
    }
    onChange(dedupeGrants(next));
  };

  const setPrincipalRole = (
    ptype: 'user' | 'group',
    pid: string,
    role: 'read' | 'write'
  ) => {
    let next = accessGrants.filter(
      (g) => !(g.principal_type === ptype && g.principal_id === pid)
    );
    next.push({ principal_type: ptype, principal_id: pid, permission: 'read' });
    if (role === 'write') {
      next.push({ principal_type: ptype, principal_id: pid, permission: 'write' });
    }
    onChange(dedupeGrants(next));
  };

  const removePrincipal = (ptype: 'user' | 'group', pid: string) => {
    onChange(accessGrants.filter((g) => !(g.principal_type === ptype && g.principal_id === pid)));
  };

  const handleAddSelected = () => {
    const additions: AccessGrant[] = [];
    for (const gid of selectedGroupIds) {
      additions.push({ principal_type: 'group', principal_id: gid, permission: 'read' });
    }
    for (const uid of selectedUserIds) {
      additions.push({ principal_type: 'user', principal_id: uid, permission: 'read' });
    }
    if (additions.length > 0) {
      onChange(dedupeGrants([...accessGrants, ...additions]));
    }
    setSelectedGroupIds([]);
    setSelectedUserIds([]);
    setPickerQuery('');
    setPickerOpen(false);
  };

  const pq = pickerQuery.trim().toLowerCase();
  const availableGroups = groups.filter(
    (g) =>
      !principals.some((p) => p.principal_type === 'group' && p.principal_id === g.id) &&
      (!pq || g.name.toLowerCase().includes(pq))
  );
  const availableUsers = users.filter(
    (u) =>
      !principals.some((p) => p.principal_type === 'user' && p.principal_id === u.id) &&
      (!pq || u.name.toLowerCase().includes(pq) || u.email.toLowerCase().includes(pq))
  );

  return (
    <div className="space-y-3">
      {/* Visibility Selector Card matching 03_models_group_modal.png */}
      <div className="relative rounded-2xl bg-gray-50 p-3 dark:bg-white/[0.04]">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={!effectiveAllowPublic}
            onClick={() => setVisOpen((v) => !v)}
            className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-gray-800 disabled:cursor-default dark:text-gray-100"
          >
            {isPublic ? (
              <Globe className="size-3.5 text-emerald-600" />
            ) : (
              <Lock className="size-3.5 text-gray-500" />
            )}
            <span>
              {isPublic
                ? isZh
                  ? '所有用户可见'
                  : 'Everyone'
                : isZh
                  ? '指定人员可见'
                  : 'Restricted'}
            </span>
            {effectiveAllowPublic && <ChevronDown className="size-3 text-gray-400" />}
          </button>

          {isPublic && allowWriteRole && allowPublicWrite && (
            <label className="flex items-center gap-2 text-[11px] text-gray-500">
              <span>{isZh ? '允许所有人编辑' : 'Allow everyone to edit'}</span>
              <PillSwitch checked={isPublicWrite} onChange={togglePublicWrite} />
            </label>
          )}
        </div>

        <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">
          {isPublic
            ? isZh
              ? '所有已登录成员均可访问此资源。'
              : 'All signed-in workspace users can access this resource.'
            : isZh
              ? '仅你本人可访问，可在下方添加共享对象。'
              : 'Only you can access this unless shared with specific people or groups below.'}
        </p>

        {visOpen && effectiveAllowPublic && (
          <div className="absolute top-10 left-3 z-30 w-52 rounded-2xl bg-white p-1.5 text-xs shadow-lg ring-1 ring-black/[0.06] dark:bg-[#232327] dark:ring-white/[0.08]">
            <button
              type="button"
              onClick={() => setVisibility('private')}
              className="flex h-8 w-full items-center justify-between rounded-xl px-2.5 text-left hover:bg-gray-100 dark:hover:bg-white/[0.08]"
            >
              <span className="flex items-center gap-2">
                <Lock className="size-3.5 text-gray-500" />
                <span>{isZh ? '指定人员可见' : 'Restricted'}</span>
              </span>
              {!isPublic && <Check className="size-3.5 text-[#0e385f] dark:text-[#84bdf0]" />}
            </button>
            <button
              type="button"
              onClick={() => setVisibility('public')}
              className="flex h-8 w-full items-center justify-between rounded-xl px-2.5 text-left hover:bg-gray-100 dark:hover:bg-white/[0.08]"
            >
              <span className="flex items-center gap-2">
                <Globe className="size-3.5 text-emerald-600" />
                <span>{isZh ? '所有用户可见' : 'Everyone'}</span>
              </span>
              {isPublic && <Check className="size-3.5 text-[#0e385f] dark:text-[#84bdf0]" />}
            </button>
          </div>
        )}
      </div>

      {/* Shared Principals List */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-medium text-gray-600 dark:text-gray-300">
            {isZh ? '已共享给' : 'Shared with'}
          </span>
          {share && (
            <button
              type="button"
              onClick={() => setPickerOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs text-gray-500 transition hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.06] dark:hover:text-white"
            >
              <Plus className="size-3.5" />
              <span>{isZh ? '添加成员或组' : 'Add people or groups'}</span>
            </button>
          )}
        </div>

        {/* Inline Member/Group Picker */}
        {pickerOpen && (
          <div className="mb-3 space-y-2 rounded-2xl border border-black/[0.08] bg-gray-50/70 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
            <div className="flex items-center gap-2 rounded-xl bg-white px-2.5 py-1.5 dark:bg-gray-900">
              <Search className="size-3.5 text-gray-400" />
              <input
                autoFocus
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                placeholder={isZh ? '搜索用户或用户组...' : 'Search users or groups...'}
                className="w-full bg-transparent text-xs outline-none"
              />
            </div>

            <div className="max-h-40 space-y-1 overflow-y-auto text-xs">
              {availableGroups.length > 0 && (
                <div>
                  <div className="px-2 py-0.5 text-[10px] font-medium text-gray-400">
                    {isZh ? '用户组' : 'Groups'}
                  </div>
                  {availableGroups.map((g) => {
                    const checked = selectedGroupIds.includes(g.id);
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() =>
                          setSelectedGroupIds((prev) =>
                            checked ? prev.filter((x) => x !== g.id) : [...prev, g.id]
                          )
                        }
                        className="flex w-full items-center justify-between rounded-xl px-2 py-1.5 text-left hover:bg-white dark:hover:bg-gray-900"
                      >
                        <span className="flex items-center gap-2">
                          <Users className="size-3.5 text-blue-500" />
                          <span>{g.name}</span>
                          <span className="text-[10px] text-gray-400">({g.member_count})</span>
                        </span>
                        {checked && <Check className="size-3.5 text-[#0e385f] dark:text-[#84bdf0]" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {availableUsers.length > 0 && (
                <div>
                  <div className="px-2 py-0.5 text-[10px] font-medium text-gray-400">
                    {isZh ? '用户' : 'Users'}
                  </div>
                  {availableUsers.map((u) => {
                    const checked = selectedUserIds.includes(u.id);
                    return (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() =>
                          setSelectedUserIds((prev) =>
                            checked ? prev.filter((x) => x !== u.id) : [...prev, u.id]
                          )
                        }
                        className="flex w-full items-center justify-between rounded-xl px-2 py-1.5 text-left hover:bg-white dark:hover:bg-gray-900"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <UserIcon className="size-3.5 shrink-0 text-gray-400" />
                          <span className="truncate">{u.name}</span>
                          <span className="truncate text-[10px] text-gray-400">{u.email}</span>
                        </span>
                        {checked && <Check className="size-3.5 text-[#0e385f] dark:text-[#84bdf0]" />}
                      </button>
                    );
                  })}
                </div>
              )}

              {availableGroups.length === 0 && availableUsers.length === 0 && (
                <div className="py-3 text-center text-gray-400">
                  {isZh ? '没有更多可添加的成员或用户组' : 'No more users or groups'}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-1.5 pt-1">
              <SecondaryPillButton type="button" onClick={() => setPickerOpen(false)}>
                {isZh ? '取消' : 'Cancel'}
              </SecondaryPillButton>
              <PrimaryPillButton
                type="button"
                disabled={selectedGroupIds.length + selectedUserIds.length === 0}
                onClick={handleAddSelected}
              >
                {isZh ? '添加' : 'Add'}
              </PrimaryPillButton>
            </div>
          </div>
        )}

        {principals.length === 0 ? (
          <div className="py-4 text-center text-xs text-gray-400">
            {emptyText ||
              (isPublic
                ? isZh
                  ? '已对所有用户开放访问'
                  : 'Accessible to all users'
                : isZh
                  ? '暂未共享，目前仅你本人可见'
                  : 'Not shared yet, only visible to you')}
          </div>
        ) : (
          <div className="max-h-48 space-y-1 overflow-y-auto">
            {principals.map((p) => {
              const label =
                p.principal_type === 'group'
                  ? groupMap.get(p.principal_id)?.name || p.principal_id
                  : userMap.get(p.principal_id)?.name || p.principal_id;
              const sub =
                p.principal_type === 'user' ? userMap.get(p.principal_id)?.email : undefined;
              return (
                <div
                  key={`${p.principal_type}:${p.principal_id}`}
                  className="flex items-center justify-between gap-2 rounded-xl bg-gray-50 px-3 py-2 text-xs dark:bg-white/[0.04]"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {p.principal_type === 'group' ? (
                      <Users className="size-3.5 shrink-0 text-blue-500" />
                    ) : (
                      <UserIcon className="size-3.5 shrink-0 text-gray-400" />
                    )}
                    <div className="min-w-0">
                      <div className="truncate font-medium text-gray-800 dark:text-gray-100">
                        {label}
                      </div>
                      {sub && <div className="truncate text-[10px] text-gray-400">{sub}</div>}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {allowWriteRole ? (
                      <select
                        value={p.canWrite ? 'write' : 'read'}
                        onChange={(e) =>
                          setPrincipalRole(
                            p.principal_type,
                            p.principal_id,
                            e.target.value as 'read' | 'write'
                          )
                        }
                        className="h-7 rounded-lg bg-white px-2 text-[11px] outline-none ring-1 ring-black/[0.08] dark:bg-gray-900 dark:ring-white/[0.1]"
                      >
                        <option value="read">{readLabel || (isZh ? '仅查看' : 'Read')}</option>
                        <option value="write">{isZh ? '可编辑' : 'Write'}</option>
                      </select>
                    ) : (
                      <span className="rounded-lg bg-black/[0.04] px-2 py-0.5 text-[11px] text-gray-500 dark:bg-white/[0.06]">
                        {readLabel || (isZh ? '可使用' : 'Read')}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => removePrincipal(p.principal_type, p.principal_id)}
                      className="rounded-md p-1 text-gray-400 hover:bg-red-50 hover:text-red-500"
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

interface AccessControlModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  initialGrants?: AccessGrant[];
  accessGrants?: AccessGrant[];
  isZh: boolean;
  allowWriteRole?: boolean;
  allowPublicWrite?: boolean;
  share?: boolean;
  sharePublic?: boolean;
  readLabel?: string;
  onSave?: (grants: AccessGrant[]) => Promise<void> | void;
  onChange?: (grants: AccessGrant[]) => Promise<void> | void;
}

export function AccessControlModal({
  open,
  onClose,
  title,
  initialGrants,
  accessGrants,
  isZh,
  allowWriteRole = true,
  allowPublicWrite = false,
  share = true,
  sharePublic = true,
  readLabel,
  onSave,
  onChange,
}: AccessControlModalProps) {
  const sourceGrants = initialGrants ?? accessGrants ?? [];
  const [draft, setDraft] = useState<AccessGrant[]>(sourceGrants);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const wasOpenRef = useRef(false);
  const badgeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setDraft(sourceGrants);
      setSaveState('idle');
    }
    wasOpenRef.current = open;
  }, [open, sourceGrants]);

  useEffect(() => {
    return () => {
      if (badgeTimerRef.current) window.clearTimeout(badgeTimerRef.current);
    };
  }, []);

  const handleDraftChange = async (next: AccessGrant[]) => {
    setDraft(next);
    if (!share) return;
    setSaveState('saving');
    try {
      if (onSave) await onSave(next);
      else if (onChange) await onChange(next);
      setSaveState('saved');
      if (badgeTimerRef.current) window.clearTimeout(badgeTimerRef.current);
      badgeTimerRef.current = window.setTimeout(() => {
        setSaveState((prev) => (prev === 'saved' ? 'idle' : prev));
      }, 1800);
    } catch {
      setSaveState('idle');
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title || (isZh ? '共享与权限' : 'Sharing & Permissions')}
      maxWidthClass="max-w-md"
    >
      <div className="space-y-4">
        <AccessControlPanel
          accessGrants={draft}
          onChange={(next) => {
            void handleDraftChange(next);
          }}
          isZh={isZh}
          allowWriteRole={allowWriteRole}
          allowPublicWrite={allowPublicWrite}
          share={share}
          sharePublic={sharePublic}
          readLabel={readLabel}
        />
        <div className="flex items-center justify-between gap-2 pt-2">
          <div className="min-h-5">
            {saveState !== 'idle' && (
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] ${
                  saveState === 'saving'
                    ? 'bg-black/[0.04] text-gray-500 dark:bg-white/[0.06] dark:text-gray-400'
                    : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {saveState === 'saving'
                  ? isZh
                    ? '保存中...'
                    : 'Saving...'
                  : isZh
                    ? '✓ 已自动保存'
                    : '✓ Saved'}
              </span>
            )}
          </div>
          <PrimaryPillButton type="button" onClick={onClose}>
            {isZh ? '完成' : 'Done'}
          </PrimaryPillButton>
        </div>
      </div>
    </Modal>
  );
}

interface AccessButtonProps {
  accessGrants?: AccessGrant[];
  isZh: boolean;
  onClick: () => void;
}

export function AccessButton({ accessGrants, isZh, onClick }: AccessButtonProps) {
  const { visibility, label } = getAccessSummary(accessGrants, isZh);
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full bg-gray-100 px-3 text-xs text-gray-700 transition hover:bg-gray-200/80 dark:bg-white/[0.06] dark:text-gray-200 dark:hover:bg-white/[0.1]"
    >
      {visibility === 'public' ? (
        <Globe className="size-3.5 text-emerald-600" />
      ) : visibility === 'shared' ? (
        <Users className="size-3.5 text-blue-500" />
      ) : (
        <Lock className="size-3.5 text-gray-400" />
      )}
      <span className="max-w-[11rem] truncate">{label}</span>
    </button>
  );
}
