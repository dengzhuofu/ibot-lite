import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Archive,
  Check,
  CheckCheck,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  EyeOff,
  Folder as FolderIcon,
  FolderOpen,
  Hash,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Share2,
  Sparkles,
  SquarePen,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  AgentGroupSparklesIcon,
  AutomationsIcon,
  BellIcon,
  CalendarIcon,
  FolderOpenOutlineIcon,
  FolderOutlineIcon,
  FolderPlusOutlineIcon,
  NewChatIcon,
  NotesIcon,
  SidebarToggleIcon,
  WorkspaceIcon,
} from '@/components/layout/SidebarIcons';
import { toast } from 'sonner';
import { notifyUpdated } from '@/utils/notify';
import {
  api,
  type AccessGrant,
  type ChatSummary,
  type FolderItem,
  type WebAppGroupItem,
  type WebAppItem,
} from '@/api/client';
import { UserMenu } from '@/components/layout/UserMenu';
import { AccessControlPanel } from '@/components/workspace/AccessControlModal';
import { WebAppAvatar } from '@/components/workspace/AppsSection';
import { ConfirmDialog } from '@/components/workspace/ConfirmDialog';
import { Modal } from '@/components/ui/Modal';
import { PrimaryPillButton, SecondaryPillButton } from '@/components/ui/SettingPrimitives';
import { useAuthStore } from '@/stores/auth';
import { useChatStore } from '@/stores/chat';
import { useUiStore } from '@/stores/ui';

function formatCompactTimeAgo(epochSeconds: number): string {
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - epochSeconds));
  if (diff < 60) return 'now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  if (diff < 2592000) return `${Math.floor(diff / 86400)}d`;
  return `${Math.floor(diff / 2592000)}mo`;
}

function getTimeRangeBucket(epochSeconds: number): string {
  const now = new Date();
  const d = new Date(epochSeconds * 1000);
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const ts = d.getTime();
  const dayMs = 86400000;
  if (ts >= startToday) return 'time.today';
  if (ts >= startToday - dayMs) return 'time.yesterday';
  if (ts >= startToday - 7 * dayMs) return 'time.prev7';
  if (ts >= startToday - 30 * dayMs) return 'time.prev30';
  return 'time.older';
}

function triggerFileDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function Sidebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, config } = useAuthStore();
  const {
    models,
    modelGroups,
    chats,
    folders,
    channels,
    activeChatId,
    notifications,
    unreadNotifications,
    newChat,
    refreshChats,
    refreshNotifications,
    loadWorkspaceMeta,
    setSearchModalOpen,
    setSelectedModelId,
    updateChatTitle,
  } = useChatStore();
  const {
    sidebarOpen,
    sidebarWidth,
    toggleSidebar,
    setSidebarWidth,
    pinnedMenuItems,
    pinnedModelIds,
    togglePinnedModel,
    locale,
    theme,
    t,
  } = useUiStore();
  const isZh = locale === 'zh-CN';
  const features = config?.features;

  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const collapsedUserTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [webApps, setWebApps] = useState<WebAppItem[]>([]);
  const [webAppGroups, setWebAppGroups] = useState<WebAppGroupItem[]>([]);
  const [appsExpanded, setAppsExpanded] = useState(true);
  const [sbDragOverModelGroup, setSbDragOverModelGroup] = useState<string | null>(null);
  const [sbDragOverAppGroup, setSbDragOverAppGroup] = useState<string | null>(null);
  const [sbGroupMenuKey, setSbGroupMenuKey] = useState<string | null>(null);

  const reloadWebApps = async () => {
    const [wa, wag] = await Promise.all([
      api.listWebApps().catch(() => []),
      api.listWebAppGroups().catch(() => []),
    ]);
    setWebApps(wa);
    setWebAppGroups(wag);
  };

  useEffect(() => {
    void reloadWebApps();
  }, [location.pathname]);
  const expandedUserTriggerRef = useRef<HTMLButtonElement | null>(null);

  const [inboxOpen, setInboxOpen] = useState(false);
  const [agentsExpanded, setAgentsExpanded] = useState(true);
  const [agentGroupsExpanded, setAgentGroupsExpanded] = useState(true);
  const [channelsExpanded, setChannelsExpanded] = useState(true);
  const [foldersExpanded, setFoldersExpanded] = useState(true);
  const [chatsExpanded, setChatsExpanded] = useState(true);
  const [pinnedExpanded, setPinnedExpanded] = useState(true);
  const [expandedFolderIds, setExpandedFolderIds] = useState<Record<string, boolean>>(() =>
    readJsonStorage<Record<string, boolean>>('ibot_sb_expanded_folders', {})
  );
  const [collapsedGroupKeys, setCollapsedGroupKeys] = useState<Record<string, boolean>>(() =>
    readJsonStorage<Record<string, boolean>>('ibot_sb_collapsed_groups', {})
  );
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [dragOverZone, setDragOverZone] = useState<'pinned' | 'chats' | 'agents' | null>(null);
  const [draggingChat, setDraggingChat] = useState<{
    id: string;
    folderId: string | null;
    pinned: boolean;
  } | null>(null);

  // Portal-anchored menus (chat row, folder row, chats header)
  const [chatMenuState, setChatMenuState] = useState<{
    chat: ChatSummary;
    top: number;
    left: number;
    sub: 'none' | 'download' | 'move';
  } | null>(null);
  const [folderMenuState, setFolderMenuState] = useState<{
    folder: FolderItem;
    top: number;
    left: number;
  } | null>(null);
  const [chatsHeaderMenuPos, setChatsHeaderMenuPos] = useState<{ top: number; left: number } | null>(
    null
  );

  // Inline rename for chats & folders
  const [renamingChatId, setRenamingChatId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameFolderValue, setRenameFolderValue] = useState('');

  // Multi-select bulk chat management
  const [selectMode, setSelectMode] = useState(false);
  const [selectedChatIds, setSelectedChatIds] = useState<string[]>([]);
  const [selectionAnchorId, setSelectionAnchorId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Unified ConfirmDialog
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  // Clean modals (no window.prompt)
  const [createChannelOpen, setCreateChannelOpen] = useState(false);
  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelDesc, setNewChannelDesc] = useState('');
  const [newChannelPrivate, setNewChannelPrivate] = useState(false);

  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const [createGroupKind, setCreateGroupKind] = useState<'agent' | 'app' | null>(null);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');
  const [newGroupGrants, setNewGroupGrants] = useState<AccessGrant[]>([]);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const groupInputRef = useRef<HTMLInputElement | null>(null);

  const canCreateAgentGroup =
    user?.role === 'admin' || user?.permissions?.workspace?.models !== false;
  const canCreateAppGroup =
    user?.role === 'admin' || user?.permissions?.workspace?.apps !== false;

  const openCreateGroupModal = (kind: 'agent' | 'app') => {
    setNewGroupName('');
    setNewGroupDesc('');
    setNewGroupGrants([]);
    setCreatingGroup(false);
    setCreateGroupKind(kind);
  };

  const closeCreateGroupModal = () => {
    if (creatingGroup) return;
    setCreateGroupKind(null);
    setNewGroupName('');
    setNewGroupDesc('');
    setNewGroupGrants([]);
  };

  useEffect(() => {
    if (createGroupKind) {
      requestAnimationFrame(() => groupInputRef.current?.focus());
    }
  }, [createGroupKind]);

  const handleCreateSidebarGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newGroupName.trim();
    if (!trimmed || !createGroupKind || creatingGroup) return;
    setCreatingGroup(true);
    try {
      const isAdminUser = user?.role === 'admin';
      if (createGroupKind === 'agent') {
        await api.createModelGroup({
          name: trimmed,
          description: newGroupDesc.trim(),
          position: modelGroups.length,
          ...(isAdminUser ? { access_grants: newGroupGrants } : {}),
        });
        setAgentGroupsExpanded(true);
        await loadWorkspaceMeta();
        notifyUpdated(isZh, isZh ? '智能体分组创建成功' : 'Agent group created');
      } else {
        await api.createWebAppGroup({
          name: trimmed,
          description: newGroupDesc.trim(),
          position: webAppGroups.length,
          ...(isAdminUser ? { access_grants: newGroupGrants } : {}),
        });
        setAppsExpanded(true);
        await reloadWebApps();
        notifyUpdated(isZh, isZh ? 'APP 分组创建成功' : 'APP group created');
      }
      setCreateGroupKind(null);
      setNewGroupName('');
      setNewGroupDesc('');
      setNewGroupGrants([]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingGroup(false);
    }
  };

  const openCreateFolderModal = () => {
    setNewFolderName('');
    setCreatingFolder(false);
    setCreateFolderOpen(true);
  };

  const closeCreateFolderModal = () => {
    if (creatingFolder) return;
    setCreateFolderOpen(false);
    setNewFolderName('');
  };

  useEffect(() => {
    if (createFolderOpen) {
      requestAnimationFrame(() => folderInputRef.current?.focus());
    }
  }, [createFolderOpen]);

  const resizing = useRef(false);

  const toggleFolderExpanded = (folderId: string, force?: boolean) => {
    setExpandedFolderIds((prev) => {
      const next = { ...prev, [folderId]: force !== undefined ? force : !prev[folderId] };
      localStorage.setItem('ibot_sb_expanded_folders', JSON.stringify(next));
      return next;
    });
  };

  const toggleGroupCollapsed = (key: string) => {
    setCollapsedGroupKeys((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      localStorage.setItem('ibot_sb_collapsed_groups', JSON.stringify(next));
      return next;
    });
  };

  useEffect(() => {
    loadWorkspaceMeta();
  }, [loadWorkspaceMeta]);

  useEffect(() => {
    if (!chatMenuState && !folderMenuState && !chatsHeaderMenuPos && !sbGroupMenuKey) return;
    const onDown = () => {
      setChatMenuState(null);
      setFolderMenuState(null);
      setChatsHeaderMenuPos(null);
      setSbGroupMenuKey(null);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [chatMenuState, folderMenuState, chatsHeaderMenuPos, sbGroupMenuKey]);

  // Global keyboard shortcuts matching iBot (Ctrl/Cmd+K, Ctrl/Cmd+Shift+O, Ctrl/Cmd+B, Escape)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchModalOpen(true);
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        newChat();
        navigate('/');
      } else if (mod && !e.shiftKey && e.key.toLowerCase() === 'b') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
          e.preventDefault();
          toggleSidebar();
        }
      } else if (e.key === 'Escape') {
        setChatMenuState(null);
        setFolderMenuState(null);
        setChatsHeaderMenuPos(null);
        if (selectMode) {
          setSelectMode(false);
          setSelectedChatIds([]);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [newChat, navigate, setSearchModalOpen, toggleSidebar, selectMode]);

  const navRegistry = useMemo(
    () => [
      {
        id: 'notes',
        label: t('nav.notes'),
        href: '/notes',
        icon: NotesIcon,
        enabled: features?.notes !== false,
      },
      {
        id: 'workspace',
        label: t('nav.workspace'),
        href: '/workspace',
        icon: WorkspaceIcon,
        enabled: true,
      },
      {
        id: 'calendar',
        label: t('nav.calendar'),
        href: '/calendar',
        icon: CalendarIcon,
        enabled: features?.calendar !== false,
      },
    ],
    [t, features]
  );

  const visiblePinnedNav = navRegistry.filter(
    (item) => item.enabled && pinnedMenuItems.includes(item.id)
  );

  const sidebarAgents = useMemo(() => {
    if (pinnedModelIds.length > 0) {
      return models.filter((m) => pinnedModelIds.includes(m.id));
    }
    return models.filter((m) => m.is_custom).slice(0, 5);
  }, [models, pinnedModelIds]);

  const pinnedChats = useMemo(() => chats.filter((c) => c.pinned), [chats]);
  const ungroupedChats = useMemo(
    () => chats.filter((c) => !c.pinned && !c.folder_id),
    [chats]
  );

  const groupedChatBuckets = useMemo(() => {
    const order = ['time.today', 'time.yesterday', 'time.prev7', 'time.prev30', 'time.older'];
    const map: Record<string, ChatSummary[]> = {};
    for (const c of ungroupedChats) {
      const key = getTimeRangeBucket(c.updated_at || c.created_at);
      if (!map[key]) map[key] = [];
      map[key].push(c);
    }
    return order.filter((k) => map[k]?.length).map((k) => ({ key: k, items: map[k] }));
  }, [ungroupedChats]);

  const isActiveRoute = (href: string) =>
    href === '/' ? location.pathname === '/' && !activeChatId : location.pathname.startsWith(href);

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    resizing.current = true;
    const onMove = (ev: PointerEvent) => {
      if (resizing.current) setSidebarWidth(ev.clientX);
    };
    const onUp = () => {
      resizing.current = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChannelName.trim()) return;
    try {
      const created = await api.createChannel({
        name: newChannelName.trim(),
        description: newChannelDesc.trim(),
        is_private: newChannelPrivate,
      });
      setCreateChannelOpen(false);
      setNewChannelName('');
      setNewChannelDesc('');
      setNewChannelPrivate(false);
      await loadWorkspaceMeta();
      navigate(`/channels/${created.id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed || creatingFolder) return;
    setCreatingFolder(true);
    try {
      await api.createFolder(trimmed);
      setCreateFolderOpen(false);
      setNewFolderName('');
      setFoldersExpanded(true);
      await loadWorkspaceMeta();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingFolder(false);
    }
  };

  const submitRenameChat = async (chat: ChatSummary) => {
    const next = renameValue.trim();
    setRenamingChatId(null);
    if (!next || next === chat.title) return;
    try {
      await api.updateChat(chat.id, { title: next });
      updateChatTitle(chat.id, next);
      await refreshChats();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const regenerateChatTitle = async (chat: ChatSummary) => {
    setChatMenuState(null);
    const tid = toast.loading(isZh ? '正在生成归纳标题…' : 'Generating title…');
    try {
      const updated = await api.generateChatTitle(chat.id);
      updateChatTitle(updated.id, updated.title);
      toast.success(isZh ? `标题已更新：${updated.title}` : `Title updated: ${updated.title}`, {
        id: tid,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err), { id: tid });
    }
  };

  const regenerateAllChatTitles = async () => {
    setChatsHeaderMenuPos(null);
    const tid = toast.loading(isZh ? '正在智能归纳所有对话标题…' : 'Summarizing all chat titles…');
    try {
      const res = await api.regenerateChatTitles(40);
      await refreshChats();
      const activeUpdated = res.chats.find((c) => c.id === activeChatId);
      if (activeUpdated) {
        updateChatTitle(activeUpdated.id, activeUpdated.title);
      }
      toast.success(
        isZh ? `已更新 ${res.updated} 条对话标题` : `Updated ${res.updated} chat titles`,
        { id: tid }
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err), { id: tid });
    }
  };

  const togglePinChat = async (chat: ChatSummary) => {
    setChatMenuState(null);
    await api.updateChat(chat.id, { pinned: !chat.pinned });
    await refreshChats();
  };

  const archiveChatItem = async (chat: ChatSummary) => {
    setChatMenuState(null);
    try {
      await api.updateChat(chat.id, { archived: true });
      if (activeChatId === chat.id) {
        newChat();
        navigate('/');
      }
      await refreshChats();
      toast.success(isZh ? '已归档对话' : 'Chat archived');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const cloneChatItem = async (chat: ChatSummary) => {
    setChatMenuState(null);
    try {
      const cloned = await api.cloneChat(chat.id);
      await refreshChats();
      navigate(`/c/${cloned.id}`);
      toast.success(isZh ? '已克隆对话' : 'Chat cloned');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const exportSingleChat = async (chat: ChatSummary, format: 'json' | 'txt') => {
    setChatMenuState(null);
    try {
      const detail = await api.getChat(chat.id);
      const safeName = (detail.title || 'chat').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
      if (format === 'json') {
        const blob = new Blob([JSON.stringify([detail], null, 2)], { type: 'application/json' });
        triggerFileDownload(blob, `${safeName}.json`);
      } else {
        const text = (detail.messages || [])
          .map((m) => `### ${m.role.toUpperCase()}\n${m.content || ''}\n`)
          .join('\n');
        const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
        triggerFileDownload(blob, `${safeName}.txt`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const exportFolderChats = async (folder: FolderItem) => {
    setFolderMenuState(null);
    const folderChats = chats.filter((c) => c.folder_id === folder.id);
    if (folderChats.length === 0) {
      toast(isZh ? '该工作区暂无对话可导出' : 'No chats to export in this workspace');
      return;
    }
    try {
      const details = await Promise.all(folderChats.map((c) => api.getChat(c.id)));
      const safeName = (folder.name || 'workspace').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
      const blob = new Blob([JSON.stringify(details, null, 2)], { type: 'application/json' });
      triggerFileDownload(blob, `workspace-${safeName}.json`);
      toast.success(isZh ? `已导出 ${details.length} 条对话` : `Exported ${details.length} chats`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const exportAllChats = async () => {
    setChatsHeaderMenuPos(null);
    try {
      const data = await api.exportUserChats();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      triggerFileDownload(blob, `ibot-chats-${Date.now()}.json`);
      toast.success(isZh ? '已导出全部对话' : 'All chats exported');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const submitRenameFolder = async (folder: FolderItem) => {
    const next = renameFolderValue.trim();
    setRenamingFolderId(null);
    if (!next || next === folder.name) return;
    try {
      await api.updateFolder(folder.id, { name: next });
      await loadWorkspaceMeta();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const createChatInFolder = async (folder: FolderItem) => {
    setFolderMenuState(null);
    try {
      const created = await api.createChat({
        title: isZh ? '新对话' : 'New Chat',
        folder_id: folder.id,
      });
      toggleFolderExpanded(folder.id, true);
      await refreshChats();
      navigate(`/c/${created.id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const shareChatItem = async (chat: ChatSummary) => {
    setChatMenuState(null);
    try {
      const res = await api.shareChat(chat.id);
      await navigator.clipboard.writeText(`${window.location.origin}${res.url}`);
      toast.success(t('chat.sharedCopied'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const moveChatToFolder = async (chatId: string, folderId: string | null) => {
    setChatMenuState(null);
    try {
      await api.updateChat(chatId, { folder_id: folderId });
      if (folderId) {
        setFoldersExpanded(true);
        toggleFolderExpanded(folderId, true);
      }
      await refreshChats();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const performDeleteChat = async (chatId: string) => {
    await api.deleteChat(chatId);
    if (activeChatId === chatId) {
      newChat();
      navigate('/');
    }
    await refreshChats();
  };

  const requestDeleteChat = (chat: ChatSummary, bypassConfirm = false) => {
    setChatMenuState(null);
    if (bypassConfirm) {
      void performDeleteChat(chat.id);
      return;
    }
    setConfirmState({
      title: isZh ? '删除对话' : 'Delete Chat',
      message: isZh
        ? `确定永久删除对话“${chat.title || '新对话'}”？此操作不可恢复。`
        : `Permanently delete "${chat.title || 'New Chat'}"?`,
      onConfirm: () => performDeleteChat(chat.id),
    });
  };

  const orderedChatIds = useMemo(() => {
    const ids: string[] = [];
    for (const c of pinnedChats) ids.push(c.id);
    for (const b of groupedChatBuckets) {
      for (const c of b.items) ids.push(c.id);
    }
    for (const f of folders) {
      for (const c of chats) {
        if (c.folder_id === f.id && !ids.includes(c.id)) ids.push(c.id);
      }
    }
    return ids;
  }, [pinnedChats, groupedChatBuckets, folders, chats]);

  const toggleSelectChat = (chatId: string, shiftKey: boolean) => {
    setSelectedChatIds((prev) => {
      if (shiftKey && selectionAnchorId) {
        const a = orderedChatIds.indexOf(selectionAnchorId);
        const b = orderedChatIds.indexOf(chatId);
        if (a !== -1 && b !== -1) {
          const [start, end] = a < b ? [a, b] : [b, a];
          const range = orderedChatIds.slice(start, end + 1);
          return Array.from(new Set([...prev, ...range]));
        }
      }
      return prev.includes(chatId) ? prev.filter((x) => x !== chatId) : [...prev, chatId];
    });
    if (!shiftKey) setSelectionAnchorId(chatId);
  };

  const applyBulkChatAction = async (action: 'archive' | 'delete') => {
    if (selectedChatIds.length === 0 || bulkBusy) return;
    const ids = [...selectedChatIds];
    const run = async () => {
      setBulkBusy(true);
      try {
        await Promise.all(
          ids.map((id) =>
            action === 'archive' ? api.updateChat(id, { archived: true }) : api.deleteChat(id)
          )
        );
        if (activeChatId && ids.includes(activeChatId)) {
          newChat();
          navigate('/');
        }
        setSelectedChatIds([]);
        setSelectMode(false);
        await refreshChats();
        toast.success(
          action === 'archive'
            ? isZh
              ? `已归档 ${ids.length} 条对话`
              : `Archived ${ids.length} chats`
            : isZh
              ? `已删除 ${ids.length} 条对话`
              : `Deleted ${ids.length} chats`
        );
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      } finally {
        setBulkBusy(false);
      }
    };

    if (action === 'delete') {
      setConfirmState({
        title: isZh ? '批量删除对话' : 'Delete Selected Chats',
        message: isZh
          ? `确定永久删除已选中的 ${ids.length} 条对话？此操作不可恢复。`
          : `Permanently delete ${ids.length} selected chats?`,
        onConfirm: run,
      });
    } else {
      await run();
    }
  };

  const renderChatRow = (chat: ChatSummary) => {
    const selected = activeChatId === chat.id;
    const isRenaming = renamingChatId === chat.id;
    const menuOpen = chatMenuState?.chat.id === chat.id;
    const isChecked = selectedChatIds.includes(chat.id);

    return (
      <div
        key={chat.id}
        id="sidebar-chat-item"
        draggable={!isRenaming && !selectMode}
        onDragStart={(e) => {
          e.dataTransfer.setData('text/ibot-chat-id', chat.id);
          e.dataTransfer.effectAllowed = 'move';
          setDraggingChat({
            id: chat.id,
            folderId: chat.folder_id ?? null,
            pinned: Boolean(chat.pinned),
          });
        }}
        onDragEnd={() => {
          setDraggingChat(null);
          setDragOverFolderId(null);
          setDragOverZone(null);
        }}
        onDoubleClick={() => {
          if (selectMode) return;
          setRenamingChatId(chat.id);
          setRenameValue(chat.title);
        }}
        data-active={selected ? 'true' : undefined}
        className={`group relative flex w-full items-center justify-between rounded-xl px-2 py-1.5 text-[0.9375rem] leading-5 transition ${
          isChecked
            ? 'bg-[#0e385f]/[0.08] text-gray-950 dark:bg-[#2a689e]/20 dark:text-white'
            : selected
              ? 'selected bg-black/[0.035] font-normal text-gray-950 dark:bg-white/[0.045] dark:text-white'
              : 'hover:bg-gray-100 dark:hover:bg-gray-900'
        }`}
      >
        {isRenaming ? (
          <input
            autoFocus
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onBlur={() => submitRenameChat(chat)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitRenameChat(chat);
              if (e.key === 'Escape') setRenamingChatId(null);
            }}
            className="w-full rounded-md bg-black/[0.04] px-1.5 py-0.5 text-[0.9375rem] outline-none dark:bg-white/[0.08]"
          />
        ) : selectMode ? (
          <button
            type="button"
            onClick={(e) => toggleSelectChat(chat.id, e.shiftKey)}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            <span
              className={`flex size-4 shrink-0 items-center justify-center rounded border transition ${
                isChecked
                  ? 'border-[#0e385f] bg-[#0e385f] text-white dark:border-[#2a689e] dark:bg-[#2a689e]'
                  : 'border-black/20 bg-transparent dark:border-white/25'
              }`}
            >
              {isChecked && <Check className="size-2.5" strokeWidth={2.5} />}
            </span>
            <span className="min-w-0 flex-1 truncate">{chat.title || t('chat.newChat')}</span>
          </button>
        ) : (
          <>
            <Link
              to={`/c/${chat.id}`}
              className="min-w-0 flex-1 truncate"
              title={chat.title}
            >
              {chat.title || t('chat.newChat')}
            </Link>

            <span className="ml-2 shrink-0 text-[11px] text-gray-400 group-hover:hidden dark:text-gray-500">
              {formatCompactTimeAgo(chat.updated_at || chat.created_at)}
            </span>

            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (menuOpen) {
                  setChatMenuState(null);
                  return;
                }
                const rect = e.currentTarget.getBoundingClientRect();
                const menuH = 270;
                const top =
                  rect.bottom + menuH > window.innerHeight
                    ? Math.max(12, rect.top - menuH)
                    : rect.bottom + 4;
                const left = Math.min(window.innerWidth - 200, Math.max(12, rect.right - 176));
                setFolderMenuState(null);
                setChatsHeaderMenuPos(null);
                setChatMenuState({ chat, top, left, sub: 'none' });
              }}
              aria-label="Chat actions"
              className={`ml-1 items-center justify-center rounded-md p-0.5 text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white ${
                menuOpen ? 'flex' : 'hidden group-hover:flex'
              }`}
            >
              <MoreHorizontal className="size-3.5" />
            </button>
          </>
        )}
      </div>
    );
  };

  return (
    <>
      {!sidebarOpen ? (
        <aside
          id="sidebar"
          onClick={(e) => {
            if (e.target === e.currentTarget) toggleSidebar();
          }}
          className="flex h-full w-[calc(42px*var(--app-text-scale,1))] shrink-0 flex-col items-center justify-between border-e-[0.5px] border-gray-50 bg-gray-50 px-1 py-2.5 text-gray-700 select-none transition-all hover:bg-gray-50/30 dark:border-gray-850/30 dark:bg-gray-950 dark:text-gray-300 dark:hover:bg-gray-800/30"
        >
          <div className="flex flex-col items-center gap-1">
            <button
              id="sidebar-open-button"
              type="button"
              onClick={toggleSidebar}
              title={t('nav.openSidebar')}
              className="group relative flex size-8.5 items-center justify-center rounded-lg transition hover:bg-gray-100 dark:hover:bg-gray-900"
            >
              {theme !== 'retro-terminal' && (
                <img
                  src="/ibot-avatar.png"
                  alt="iBot"
                  className="sidebar-new-chat-icon size-5.5 group-hover:hidden"
                  draggable={false}
                />
              )}
              <SidebarToggleIcon
                className={`size-[17px] ${theme === 'retro-terminal' ? 'block' : 'hidden group-hover:block'}`}
                strokeWidth={1.5}
              />
              {unreadNotifications > 0 && (
                <span className="absolute top-1 right-1 size-2 rounded-full bg-red-500" />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                newChat();
                navigate('/');
              }}
              title={t('nav.newChat')}
              className="flex size-8 items-center justify-center rounded-lg text-gray-600 transition hover:bg-gray-100 hover:text-gray-900 dark:text-gray-300 dark:hover:bg-gray-900 dark:hover:text-white"
            >
              <NewChatIcon className="size-[17px]" strokeWidth={1.5} />
            </button>

            {features?.automations !== false && (
              <Link
                to="/automations"
                title={t('nav.automations')}
                data-active={isActiveRoute('/automations') ? 'true' : undefined}
                className={`flex size-8 items-center justify-center rounded-lg text-gray-600 transition dark:text-gray-300 ${
                  isActiveRoute('/automations')
                    ? 'selected bg-black/[0.045] text-gray-900 dark:bg-white/[0.08] dark:text-white'
                    : 'hover:bg-gray-100 hover:text-gray-900 dark:hover:bg-gray-900 dark:hover:text-white'
                }`}
              >
                <AutomationsIcon className="size-[17px]" strokeWidth={1.5} />
              </Link>
            )}

            {visiblePinnedNav.map((item) => {
              const Icon = item.icon;
              const active = isActiveRoute(item.href);
              return (
                <Link
                  key={item.id}
                  to={item.href}
                  title={item.label}
                  data-active={active ? 'true' : undefined}
                  className={`flex size-8 items-center justify-center rounded-lg text-gray-600 transition dark:text-gray-300 ${
                    active
                      ? 'selected bg-black/[0.045] text-gray-900 dark:bg-white/[0.08] dark:text-white'
                      : 'hover:bg-gray-100 hover:text-gray-900 dark:hover:bg-gray-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="size-[17px]" strokeWidth={1.5} />
                </Link>
              );
            })}
          </div>

          <button
            ref={collapsedUserTriggerRef}
            type="button"
            onClick={() => setUserMenuOpen((v) => !v)}
            title={user?.name || t('nav.settings')}
            className="relative flex size-7 items-center justify-center rounded-full bg-gray-200/80 text-gray-500 transition hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300"
          >
            <UserIcon className="size-4" strokeWidth={1.6} />
            <span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-gray-50 bg-emerald-500 dark:border-gray-950" />
          </button>

          <UserMenu
            open={userMenuOpen}
            anchorEl={collapsedUserTriggerRef.current}
            onClose={() => setUserMenuOpen(false)}
          />
        </aside>
      ) : (
        <div className="relative flex h-full shrink-0">
          <aside
            id="sidebar"
            style={{ width: sidebarWidth }}
            className="relative flex h-full shrink-0 flex-col bg-gray-50 text-[0.9375rem] leading-5 text-gray-700 select-none dark:bg-gray-950 dark:text-gray-300"
          >
            {/* Header: Two-tone iBot Wordmark + Inbox + Collapse */}
            <div className="sidebar sticky top-0 z-10 flex h-12 shrink-0 items-center justify-between px-2.5">
              <button
                type="button"
                onClick={() => {
                  newChat();
                  navigate('/');
                }}
                className="flex items-center rounded-xl px-2.5 py-1 transition hover:bg-gray-100 dark:hover:bg-gray-900"
              >
                <span
                  id="sidebar-webui-name"
                  className="text-[1.4375rem] leading-7 font-bold tracking-tight"
                >
                  <span className="ibot-wordmark-i">i</span>
                  <span className="ibot-wordmark-bot">Bot</span>
                </span>
              </button>

              <div className="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  title={t('nav.notifications')}
                  aria-label={t('nav.notifications')}
                  onClick={() => {
                    setInboxOpen((v) => !v);
                    refreshNotifications();
                  }}
                  className="relative flex size-7.5 items-center justify-center rounded-lg text-gray-500 transition hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-900 dark:hover:text-white"
                >
                  <BellIcon className="size-[17px]" strokeWidth={1.5} />
                  {unreadNotifications > 0 && (
                    <span className="absolute top-0.5 right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-medium text-white">
                      {unreadNotifications > 9 ? '9+' : unreadNotifications}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={toggleSidebar}
                  title={t('nav.closeSidebar')}
                  aria-label={t('nav.closeSidebar')}
                  className="flex size-7.5 items-center justify-center rounded-lg text-gray-500 transition hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-900 dark:hover:text-white"
                >
                  <SidebarToggleIcon className="size-[17px]" strokeWidth={1.5} />
                </button>
              </div>

              {inboxOpen && (
                <div className="absolute top-12 right-2 left-2 z-50 rounded-2xl bg-white p-2.5 text-gray-800 shadow-[0_16px_40px_-8px_rgba(14,56,95,0.2)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:text-gray-100 dark:ring-white/[0.08]">
                  <div className="mb-2 flex items-center justify-between px-1">
                    <span className="text-xs font-medium">
                      {t('nav.notifications')} ({unreadNotifications})
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.markAllNotificationsRead();
                        await refreshNotifications();
                      }}
                      className="inline-flex items-center gap-1 text-[11px] text-[#0e385f] hover:underline dark:text-[#84bdf0]"
                    >
                      <CheckCheck className="size-3" />
                      <span>Mark read</span>
                    </button>
                  </div>
                  <div className="max-h-64 space-y-1 overflow-y-auto">
                    {notifications.length === 0 ? (
                      <div className="py-5 text-center text-xs text-gray-400">
                        No notifications
                      </div>
                    ) : (
                      notifications.slice(0, 12).map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            setInboxOpen(false);
                            if (n.link) navigate(n.link);
                          }}
                          className={`w-full rounded-xl px-2.5 py-2 text-left text-xs transition hover:bg-black/[0.04] dark:hover:bg-white/[0.06] ${
                            !n.is_read ? 'bg-[#0e385f]/[0.05] dark:bg-[#2a689e]/15' : ''
                          }`}
                        >
                          <div className="font-medium text-gray-900 dark:text-white">{n.title}</div>
                          {n.content && (
                            <div className="mt-0.5 line-clamp-2 text-[11px] text-gray-500 dark:text-gray-400">
                              {n.content}
                            </div>
                          )}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Primary Nav */}
            <div className="shrink-0 space-y-0.5 border-b border-gray-50 px-2.5 pt-1 pb-2 dark:border-gray-850/30">
              <button
                id="sidebar-new-chat-button"
                type="button"
                onClick={() => {
                  newChat();
                  navigate('/');
                }}
                className="flex w-full items-center space-x-2.5 rounded-xl px-2.5 py-1.5 text-left transition hover:bg-gray-100 dark:hover:bg-gray-900"
              >
                <NewChatIcon
                  className="size-[18px] shrink-0 text-gray-600 dark:text-gray-300"
                  strokeWidth={1.5}
                />
                <span className="text-[0.9375rem] leading-5">{t('nav.newChat')}</span>
              </button>

              {features?.automations !== false && (
                <Link
                  id="sidebar-automations-button"
                  to="/automations"
                  data-active={isActiveRoute('/automations') ? 'true' : undefined}
                  className={`flex items-center space-x-2.5 rounded-xl px-2.5 py-1.5 transition ${
                    isActiveRoute('/automations')
                      ? 'selected bg-black/[0.035] dark:bg-white/[0.045]'
                      : 'hover:bg-gray-100 dark:hover:bg-gray-900'
                  }`}
                >
                  <AutomationsIcon
                    className="size-[18px] shrink-0 text-gray-600 dark:text-gray-300"
                    strokeWidth={1.5}
                  />
                  <span className="text-[0.9375rem] leading-5">{t('nav.automations')}</span>
                </Link>
              )}

              {visiblePinnedNav.map((item) => {
                const Icon = item.icon;
                const active = isActiveRoute(item.href);
                return (
                  <Link
                    key={item.id}
                    id={`sidebar-${item.id}-button`}
                    to={item.href}
                    data-active={active ? 'true' : undefined}
                    className={`flex items-center space-x-2.5 rounded-xl px-2.5 py-1.5 transition ${
                      active
                        ? 'selected bg-black/[0.035] dark:bg-white/[0.045]'
                        : 'hover:bg-gray-100 dark:hover:bg-gray-900'
                    }`}
                  >
                    <Icon
                      className="size-[18px] shrink-0 text-gray-600 dark:text-gray-300"
                      strokeWidth={1.5}
                    />
                    <span className="text-[0.9375rem] leading-5">{item.label}</span>
                  </Link>
                );
              })}
            </div>

            {/* Scrollable Sections matching 01_home_newchat.png (quiet headers, no noisy left chevrons) */}
            <div className="scrollbar-hidden flex-1 space-y-3 overflow-y-auto px-2.5 pt-2 pb-3">
              {/* Agents (draggable into Agent Groups; drop here to ungroup) */}
              {sidebarAgents.length > 0 && (
                <div
                  onDragOver={(e) => {
                    if (e.dataTransfer.types.includes('text/ibot-sb-model-id')) {
                      e.preventDefault();
                      setDragOverZone('agents');
                    }
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                      setDragOverZone((z) => (z === 'agents' ? null : z));
                    }
                  }}
                  onDrop={async (e) => {
                    e.preventDefault();
                    setDragOverZone(null);
                    const dragModelId = e.dataTransfer.getData('text/ibot-sb-model-id');
                    if (dragModelId) {
                      const targetModel = models.find((x) => x.id === dragModelId);
                      if (targetModel && targetModel.group_id) {
                        try {
                          await api.upsertModel({ ...targetModel, group_id: null });
                          await loadWorkspaceMeta();
                          notifyUpdated(
                            isZh,
                            isZh
                              ? `已将“${targetModel.name}”移出分组`
                              : `Removed "${targetModel.name}" from group`
                          );
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : 'Move failed');
                        }
                      }
                    }
                  }}
                  className={`rounded-xl transition ${
                    dragOverZone === 'agents' ? 'bg-[#0e385f]/[0.06] ring-1 ring-[#0e385f]/25' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setAgentsExpanded((v) => !v)}
                    className="group/sec flex w-full items-center gap-1 px-2 py-1 text-left text-[13px] font-normal text-gray-400 transition hover:text-gray-600 dark:text-gray-500 dark:hover:text-gray-300"
                  >
                    <span>{t('nav.agents')}</span>
                    <ChevronRight
                      className={`size-3 shrink-0 opacity-0 transition-all duration-150 group-hover/sec:opacity-100 ${
                        agentsExpanded ? 'rotate-90' : ''
                      }`}
                      strokeWidth={1.75}
                    />
                  </button>
                  {agentsExpanded && (
                    <div className="mt-0.5 space-y-0.5">
                      {sidebarAgents.map((agent) => {
                        const isPinned = pinnedModelIds.includes(agent.id);
                        return (
                          <div
                            key={agent.id}
                            draggable
                            onDragStart={(e) => {
                              e.stopPropagation();
                              e.dataTransfer.setData('text/ibot-sb-model-id', agent.id);
                              e.dataTransfer.effectAllowed = 'move';
                            }}
                            className="group/sbagent flex cursor-grab items-center gap-1 rounded-xl pr-1 transition hover:bg-gray-100 active:cursor-grabbing dark:hover:bg-gray-900"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedModelId(agent.id);
                                newChat();
                                navigate('/');
                              }}
                              className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-[0.9375rem]"
                            >
                              <img
                                src={agent.profile_image_url || '/ibot-avatar.png'}
                                alt=""
                                draggable={false}
                                className="size-4.5 shrink-0 rounded-full object-cover"
                              />
                              <span className="truncate">{agent.name}</span>
                            </button>
                            {isPinned && (
                              <button
                                type="button"
                                title={isZh ? '取消置顶' : 'Unpin'}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  togglePinnedModel(agent.id);
                                }}
                                className="rounded p-1 text-gray-400 opacity-0 transition hover:text-gray-800 group-hover/sbagent:opacity-100 dark:hover:text-gray-100"
                              >
                                <PinOff className="size-3" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Agent Groups (with drag-to-group, drag-to-reorder & group menu) */}
              {(modelGroups.length > 0 || canCreateAgentGroup) && (
                <div>
                  <div className="group/sec flex items-center justify-between px-2 py-1 text-[13px] font-normal text-gray-400 dark:text-gray-500">
                    <button
                      type="button"
                      onClick={() => setAgentGroupsExpanded((v) => !v)}
                      className="flex min-w-0 flex-1 items-center gap-1 text-left transition hover:text-gray-600 dark:hover:text-gray-300"
                    >
                      <span>{t('nav.agentGroups')}</span>
                      <ChevronRight
                        className={`size-3 shrink-0 opacity-0 transition-all duration-150 group-hover/sec:opacity-100 ${
                          agentGroupsExpanded ? 'rotate-90' : ''
                        }`}
                        strokeWidth={1.75}
                      />
                    </button>
                    {canCreateAgentGroup && (
                      <button
                        type="button"
                        onClick={() => openCreateGroupModal('agent')}
                        title={isZh ? '新建智能体分组' : 'New Agent Group'}
                        className="rounded p-0.5 transition hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-900 dark:hover:text-gray-200"
                      >
                        <Plus className="size-3.5" />
                      </button>
                    )}
                  </div>
                  {agentGroupsExpanded && (
                    <div className="mt-0.5 space-y-1.5">
                      {modelGroups.map((grp) => {
                        const groupModels = models.filter((m) => m.group_id === grp.id);
                        const canEditGrp = user?.role === 'admin' || grp.write_access !== false;
                        const menuKey = `mg:${grp.id}`;
                        return (
                          <div
                            key={grp.id}
                            draggable={canEditGrp}
                            onDragStart={(e) => {
                              if (!canEditGrp) return;
                              e.dataTransfer.setData('text/ibot-sb-mg-id', grp.id);
                            }}
                            onDragOver={(e) => {
                              e.preventDefault();
                              setSbDragOverModelGroup(grp.id);
                            }}
                            onDragLeave={(e) => {
                              if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                                if (sbDragOverModelGroup === grp.id) setSbDragOverModelGroup(null);
                              }
                            }}
                            onDrop={async (e) => {
                              e.preventDefault();
                              setSbDragOverModelGroup(null);
                              const dragGrpId = e.dataTransfer.getData('text/ibot-sb-mg-id');
                              if (dragGrpId && dragGrpId !== grp.id) {
                                const ids = modelGroups.map((x) => x.id);
                                const from = ids.indexOf(dragGrpId);
                                const to = ids.indexOf(grp.id);
                                if (from !== -1 && to !== -1) {
                                  ids.splice(from, 1);
                                  ids.splice(to, 0, dragGrpId);
                                  await api.reorderModelGroups(ids).catch(() => {});
                                  await loadWorkspaceMeta();
                                }
                                return;
                              }
                              const dragModelId = e.dataTransfer.getData('text/ibot-sb-model-id');
                              if (dragModelId && canEditGrp) {
                                const targetModel = models.find((x) => x.id === dragModelId);
                                if (targetModel && targetModel.group_id !== grp.id) {
                                  try {
                                    await api.upsertModel({ ...targetModel, group_id: grp.id });
                                    setCollapsedGroupKeys((prev) => {
                                      const next = { ...prev, [menuKey]: false };
                                      localStorage.setItem(
                                        'ibot_sb_collapsed_groups',
                                        JSON.stringify(next)
                                      );
                                      return next;
                                    });
                                    await loadWorkspaceMeta();
                                    notifyUpdated(
                                      isZh,
                                      isZh
                                        ? `已将“${targetModel.name}”移入“${grp.name}”`
                                        : `Moved "${targetModel.name}" to "${grp.name}"`
                                    );
                                  } catch (err) {
                                    toast.error(err instanceof Error ? err.message : 'Move failed');
                                  }
                                }
                              }
                            }}
                            className={`rounded-xl transition ${
                              sbDragOverModelGroup === grp.id
                                ? 'bg-[#0e385f]/[0.07] ring-1 ring-[#0e385f]/30'
                                : ''
                            }`}
                          >
                            <div className="group/sbg relative flex items-center justify-between gap-1 rounded-xl px-2 py-1.5 text-[0.9375rem] font-normal text-gray-800 transition hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-900">
                              <button
                                type="button"
                                onClick={() => toggleGroupCollapsed(menuKey)}
                                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                              >
                                <span className="relative flex size-4 shrink-0 items-center justify-center text-gray-400">
                                  <AgentGroupSparklesIcon
                                    className="size-4 transition-opacity duration-150 group-hover/sbg:opacity-0"
                                    strokeWidth={1.5}
                                  />
                                  <ChevronRight
                                    className={`absolute size-3.5 text-gray-500 opacity-0 transition-all duration-150 group-hover/sbg:opacity-100 dark:text-gray-400 ${
                                      collapsedGroupKeys[menuKey] ? '' : 'rotate-90'
                                    }`}
                                    strokeWidth={1.75}
                                  />
                                </span>
                                <span className="truncate">{grp.name}</span>
                                <span className="text-xs font-normal text-gray-400">
                                  {groupModels.length}
                                </span>
                              </button>
                              {canEditGrp && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSbGroupMenuKey(sbGroupMenuKey === menuKey ? null : menuKey);
                                  }}
                                  className="rounded p-0.5 text-gray-400 opacity-0 hover:bg-black/[0.05] hover:text-gray-800 group-hover/sbg:opacity-100 dark:hover:text-white"
                                >
                                  <MoreHorizontal className="size-3.5" />
                                </button>
                              )}
                              {sbGroupMenuKey === menuKey && (
                                <div
                                  onMouseDown={(e) => e.stopPropagation()}
                                  className="absolute right-1 top-full z-50 mt-0.5 w-36 rounded-xl bg-white p-1 text-[13px] shadow-lg ring-1 ring-black/[0.06] dark:bg-[#232327] dark:ring-white/[0.08]"
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSbGroupMenuKey(null);
                                      navigate('/workspace/models');
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-gray-100 dark:hover:bg-white/[0.06]"
                                  >
                                    <Pencil className="size-3" />
                                    <span>{isZh ? '管理分组' : 'Manage Group'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSbGroupMenuKey(null);
                                      setConfirmState({
                                        title: isZh ? '删除智能体分组' : 'Delete Agent Group',
                                        message: isZh
                                          ? `确定删除分组“${grp.name}”？分组内的智能体不会被删除。`
                                          : `Delete group "${grp.name}"? Agents inside will be ungrouped.`,
                                        onConfirm: async () => {
                                          await api.deleteModelGroup(grp.id);
                                          await loadWorkspaceMeta();
                                        },
                                      });
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10"
                                  >
                                    <Trash2 className="size-3" />
                                    <span>{isZh ? '删除分组' : 'Delete Group'}</span>
                                  </button>
                                </div>
                              )}
                            </div>
                            {!collapsedGroupKeys[menuKey] && groupModels.length > 0 && (
                              <div className="space-y-0.5 pl-2">
                                {groupModels.map((m) => (
                                  <button
                                    key={m.id}
                                    type="button"
                                    draggable
                                    onDragStart={(e) => {
                                      e.stopPropagation();
                                      e.dataTransfer.setData('text/ibot-sb-model-id', m.id);
                                    }}
                                    onClick={() => {
                                      setSelectedModelId(m.id);
                                      newChat();
                                      navigate('/');
                                    }}
                                    className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left text-[0.875rem] text-gray-700 transition hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-900"
                                  >
                                    <img
                                      src={m.profile_image_url || '/ibot-avatar.png'}
                                      alt=""
                                      className="size-4 shrink-0 rounded-full object-cover"
                                    />
                                    <span className="truncate">{m.name}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Embedded Enterprise APPs Section (per-user in_sidebar, favicon, drag reorder/group) */}
              {features?.apps !== false && (
              <div>
                <div className="group/sec flex items-center justify-between px-2 py-1 text-[13px] font-normal text-gray-400 dark:text-gray-500">
                  <button
                    type="button"
                    onClick={() => setAppsExpanded((v) => !v)}
                    className="flex min-w-0 flex-1 items-center gap-1 text-left transition hover:text-gray-600 dark:hover:text-gray-300"
                  >
                    <span>APP</span>
                    <ChevronRight
                      className={`size-3 shrink-0 opacity-0 transition-all duration-150 group-hover/sec:opacity-100 ${
                        appsExpanded ? 'rotate-90' : ''
                      }`}
                      strokeWidth={1.75}
                    />
                  </button>
                  {canCreateAppGroup && (
                    <button
                      type="button"
                      onClick={() => openCreateGroupModal('app')}
                      title={isZh ? '新建 APP 分组' : 'New APP Group'}
                      className="rounded p-0.5 transition hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-900 dark:hover:text-gray-200"
                    >
                      <Plus className="size-3.5" />
                    </button>
                  )}
                </div>
                {appsExpanded && (
                  <div className="mt-0.5 space-y-1">
                    {webAppGroups.map((grp) => {
                      const groupApps = webApps.filter(
                        (a) =>
                          a.group_id === grp.id &&
                          a.is_active &&
                          (a.in_sidebar ?? a.show_in_sidebar)
                      );
                      const canEditGrp = user?.role === 'admin' || grp.write_access;
                      if (groupApps.length === 0 && !canEditGrp) return null;
                      const menuKey = `ag:${grp.id}`;
                      return (
                        <div
                          key={grp.id}
                          draggable={canEditGrp}
                          onDragStart={(e) => {
                            if (!canEditGrp) return;
                            e.dataTransfer.setData('text/ibot-sb-ag-id', grp.id);
                          }}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setSbDragOverAppGroup(grp.id);
                          }}
                          onDragLeave={() => {
                            if (sbDragOverAppGroup === grp.id) setSbDragOverAppGroup(null);
                          }}
                          onDrop={async (e) => {
                            e.preventDefault();
                            setSbDragOverAppGroup(null);
                            const dragAgId = e.dataTransfer.getData('text/ibot-sb-ag-id');
                            if (dragAgId && dragAgId !== grp.id) {
                              const ids = webAppGroups.map((x) => x.id);
                              const from = ids.indexOf(dragAgId);
                              const to = ids.indexOf(grp.id);
                              if (from !== -1 && to !== -1) {
                                ids.splice(from, 1);
                                ids.splice(to, 0, dragAgId);
                                await api.reorderWebAppGroups(ids).catch(() => {});
                                await reloadWebApps();
                              }
                              return;
                            }
                            const dragAppId = e.dataTransfer.getData('text/ibot-sb-app-id');
                            if (dragAppId && canEditGrp) {
                              try {
                                await api.updateWebApp(dragAppId, { group_id: grp.id });
                                await reloadWebApps();
                              } catch (err) {
                                toast.error(err instanceof Error ? err.message : 'Move failed');
                              }
                            }
                          }}
                          className={`rounded-xl transition ${
                            sbDragOverAppGroup === grp.id
                              ? 'bg-[#0e385f]/[0.07] ring-1 ring-[#0e385f]/30'
                              : ''
                          }`}
                        >
                          <div className="group/sbag relative flex items-center justify-between gap-1 rounded-xl px-2 py-1.5 text-[0.9375rem] font-normal text-gray-800 transition hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-900">
                            <button
                              type="button"
                              onClick={() => toggleGroupCollapsed(menuKey)}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left"
                            >
                              <span className="relative flex size-4 shrink-0 items-center justify-center text-gray-400">
                                <FolderOutlineIcon
                                  className="size-3.5 transition-opacity duration-150 group-hover/sbag:opacity-0"
                                  strokeWidth={1.5}
                                />
                                <ChevronRight
                                  className={`absolute size-3.5 text-gray-500 opacity-0 transition-all duration-150 group-hover/sbag:opacity-100 dark:text-gray-400 ${
                                    collapsedGroupKeys[menuKey] ? '' : 'rotate-90'
                                  }`}
                                  strokeWidth={1.75}
                                />
                              </span>
                              <span className="truncate">{grp.name}</span>
                              <span className="text-xs font-normal text-gray-400">
                                {groupApps.length}
                              </span>
                            </button>
                            {canEditGrp && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSbGroupMenuKey(sbGroupMenuKey === menuKey ? null : menuKey);
                                }}
                                className="rounded p-0.5 text-gray-400 opacity-0 hover:bg-black/[0.05] hover:text-gray-800 group-hover/sbag:opacity-100 dark:hover:text-white"
                              >
                                <MoreHorizontal className="size-3.5" />
                              </button>
                            )}
                            {sbGroupMenuKey === menuKey && (
                              <div
                                onMouseDown={(e) => e.stopPropagation()}
                                className="absolute right-1 top-full z-50 mt-0.5 w-36 rounded-xl bg-white p-1 text-[13px] shadow-lg ring-1 ring-black/[0.06] dark:bg-[#232327] dark:ring-white/[0.08]"
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSbGroupMenuKey(null);
                                    navigate('/workspace/apps');
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-gray-100 dark:hover:bg-white/[0.06]"
                                >
                                  <Pencil className="size-3" />
                                  <span>{isZh ? '管理分组' : 'Manage Group'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSbGroupMenuKey(null);
                                    setConfirmState({
                                      title: isZh ? '删除 APP 分组' : 'Delete APP Group',
                                      message: isZh
                                        ? `确定删除分组“${grp.name}”？分组内的应用不会被删除。`
                                        : `Delete group "${grp.name}"?`,
                                      onConfirm: async () => {
                                        await api.deleteWebAppGroup(grp.id);
                                        await reloadWebApps();
                                      },
                                    });
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10"
                                >
                                  <Trash2 className="size-3" />
                                  <span>{isZh ? '删除分组' : 'Delete Group'}</span>
                                </button>
                              </div>
                            )}
                          </div>
                          {!collapsedGroupKeys[menuKey] && (
                          <div className="space-y-0.5 pl-2">
                            {groupApps.map((a) => {
                              const active = location.pathname === `/apps/${a.id}`;
                              return (
                                <div
                                  key={a.id}
                                  draggable
                                  onDragStart={(e) => {
                                    e.stopPropagation();
                                    e.dataTransfer.setData('text/ibot-sb-app-id', a.id);
                                  }}
                                  className={`group/sbapp flex items-center gap-1 rounded-xl pr-1 transition ${
                                    active
                                      ? 'selected bg-black/[0.035] dark:bg-white/[0.045]'
                                      : 'hover:bg-gray-100 dark:hover:bg-gray-900'
                                  }`}
                                >
                                  <Link
                                    to={`/apps/${a.id}`}
                                    data-active={active ? 'true' : undefined}
                                    className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-[0.875rem]"
                                  >
                                    <WebAppAvatar name={a.name} url={a.url} className="size-4 rounded-md" textClassName="text-[9px]" />
                                    <span className="truncate">{a.name}</span>
                                  </Link>
                                  <button
                                    type="button"
                                    title="从侧边栏隐藏"
                                    onClick={async () => {
                                      await api.setWebAppSidebar(a.id, false);
                                      await reloadWebApps();
                                    }}
                                    className="rounded p-1 text-gray-400 opacity-0 hover:text-gray-800 group-hover/sbapp:opacity-100"
                                  >
                                    <EyeOff className="size-3" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                          )}
                        </div>
                      );
                    })}

                    {webApps
                      .filter(
                        (a) =>
                          !a.group_id &&
                          a.is_active &&
                          (a.in_sidebar ?? a.show_in_sidebar)
                      )
                      .map((a) => {
                        const active = location.pathname === `/apps/${a.id}`;
                        return (
                          <div
                            key={a.id}
                            draggable
                            onDragStart={(e) => {
                              e.stopPropagation();
                              e.dataTransfer.setData('text/ibot-sb-app-id', a.id);
                            }}
                            className={`group/sbapp flex items-center gap-1 rounded-xl pr-1 transition ${
                              active
                                ? 'selected bg-black/[0.035] dark:bg-white/[0.045]'
                                : 'hover:bg-gray-100 dark:hover:bg-gray-900'
                            }`}
                          >
                            <Link
                              to={`/apps/${a.id}`}
                              data-active={active ? 'true' : undefined}
                              className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-[0.9375rem]"
                            >
                              <WebAppAvatar name={a.name} url={a.url} className="size-4 rounded-md" textClassName="text-[9px]" />
                              <span className="truncate">{a.name}</span>
                            </Link>
                            <button
                              type="button"
                              title="从侧边栏隐藏"
                              onClick={async () => {
                                await api.setWebAppSidebar(a.id, false);
                                await reloadWebApps();
                              }}
                              className="rounded p-1 text-gray-400 opacity-0 hover:text-gray-800 group-hover/sbapp:opacity-100"
                            >
                              <EyeOff className="size-3" />
                            </button>
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>
              )}

              {/* Channels */}
              {features?.channels !== false && (
              <div>
                <div className="group/sec flex items-center justify-between px-2 py-1 text-[13px] font-normal text-gray-400 dark:text-gray-500">
                  <button
                    type="button"
                    onClick={() => setChannelsExpanded((v) => !v)}
                    className="flex min-w-0 flex-1 items-center gap-1 text-left transition hover:text-gray-600 dark:hover:text-gray-300"
                  >
                    <span>{t('nav.channels')}</span>
                    <ChevronRight
                      className={`size-3 shrink-0 opacity-0 transition-all duration-150 group-hover/sec:opacity-100 ${
                        channelsExpanded ? 'rotate-90' : ''
                      }`}
                      strokeWidth={1.75}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreateChannelOpen(true)}
                    title="Create Channel"
                    className="rounded p-0.5 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-900"
                  >
                    <Plus className="size-3.5" />
                  </button>
                </div>
                {channelsExpanded && (
                  <div className="mt-0.5 space-y-0.5">
                    {channels.map((ch) => {
                      const active = location.pathname === `/channels/${ch.id}`;
                      return (
                        <Link
                          key={ch.id}
                          to={`/channels/${ch.id}`}
                          data-active={active ? 'true' : undefined}
                          className={`flex items-center gap-2 rounded-xl px-2 py-1.5 text-[0.9375rem] transition ${
                            active
                              ? 'selected bg-black/[0.035] dark:bg-white/[0.045]'
                              : 'hover:bg-gray-100 dark:hover:bg-gray-900'
                          }`}
                        >
                          <Hash className="size-3.5 shrink-0 opacity-70" />
                          <span className="truncate">{ch.name}</span>
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
              )}

              {/* Folders */}
              {features?.folders !== false && (
              <div>
                <div className="group/sec flex items-center justify-between px-2 py-1 text-[13px] font-normal text-gray-400 dark:text-gray-500">
                  <button
                    type="button"
                    onClick={() => setFoldersExpanded((v) => !v)}
                    className="flex min-w-0 flex-1 items-center gap-1 text-left transition hover:text-gray-600 dark:hover:text-gray-300"
                  >
                    <span>{t('nav.folders')}</span>
                    <ChevronRight
                      className={`size-3 shrink-0 opacity-0 transition-all duration-150 group-hover/sec:opacity-100 ${
                        foldersExpanded ? 'rotate-90' : ''
                      }`}
                      strokeWidth={1.75}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={openCreateFolderModal}
                    title={isZh ? '新建工作区' : 'New Workspace'}
                    className="rounded p-0.5 transition hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-900 dark:hover:text-gray-200"
                  >
                    <FolderPlusOutlineIcon className="size-4" strokeWidth={1.5} />
                  </button>
                </div>
                {foldersExpanded && (
                  <div className="mt-0.5 space-y-0.5">
                    {folders.map((folder) => {
                      const open = Boolean(expandedFolderIds[folder.id]);
                      const folderChats = chats.filter((c) => c.folder_id === folder.id);
                      const isRenamingFolder = renamingFolderId === folder.id;
                      const isFolderMenuOpen = folderMenuState?.folder.id === folder.id;
                      return (
                        <div
                          key={folder.id}
                          onDragOver={(e) => {
                            if (!e.dataTransfer.types.includes('text/ibot-chat-id')) return;
                            if (draggingChat?.folderId === folder.id) return;
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            if (dragOverFolderId !== folder.id) setDragOverFolderId(folder.id);
                          }}
                          onDragLeave={(e) => {
                            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                              setDragOverFolderId((curr) => (curr === folder.id ? null : curr));
                            }
                          }}
                          onDrop={async (e) => {
                            const droppedChatId = e.dataTransfer.getData('text/ibot-chat-id');
                            if (!droppedChatId) return;
                            e.preventDefault();
                            setDragOverFolderId(null);
                            setDraggingChat(null);
                            if (draggingChat?.folderId === folder.id) return;
                            await moveChatToFolder(droppedChatId, folder.id);
                            toggleFolderExpanded(folder.id, true);
                          }}
                          className={`rounded-xl transition ${
                            dragOverFolderId === folder.id
                              ? 'bg-[#0e385f]/[0.07] ring-1 ring-[#0e385f]/25 dark:bg-[#2a689e]/20 dark:ring-[#5ba4e5]/30'
                              : ''
                          }`}
                        >
                          <div className="group flex items-center justify-between rounded-xl px-2 py-1.5 text-[0.9375rem] transition hover:bg-gray-100 dark:hover:bg-gray-900">
                            {isRenamingFolder ? (
                              <input
                                autoFocus
                                value={renameFolderValue}
                                onChange={(e) => setRenameFolderValue(e.target.value)}
                                onBlur={() => submitRenameFolder(folder)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') submitRenameFolder(folder);
                                  if (e.key === 'Escape') setRenamingFolderId(null);
                                }}
                                className="w-full rounded-md bg-black/[0.04] px-1.5 py-0.5 text-[0.9375rem] outline-none dark:bg-white/[0.08]"
                              />
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => toggleFolderExpanded(folder.id)}
                                  onDoubleClick={() => {
                                    setRenamingFolderId(folder.id);
                                    setRenameFolderValue(folder.name);
                                  }}
                                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                                >
                                  {open ? (
                                    <FolderOpenOutlineIcon
                                      className="size-4 shrink-0 text-gray-500 dark:text-gray-400"
                                      strokeWidth={1.5}
                                    />
                                  ) : (
                                    <FolderOutlineIcon
                                      className="size-4 shrink-0 text-gray-500 dark:text-gray-400"
                                      strokeWidth={1.5}
                                    />
                                  )}
                                  <span className="truncate">{folder.name}</span>
                                  {folderChats.length > 0 && (
                                    <span className="text-xs text-gray-400">
                                      {folderChats.length}
                                    </span>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    if (isFolderMenuOpen) {
                                      setFolderMenuState(null);
                                      return;
                                    }
                                    const rect = e.currentTarget.getBoundingClientRect();
                                    const top =
                                      rect.bottom + 180 > window.innerHeight
                                        ? Math.max(12, rect.top - 180)
                                        : rect.bottom + 4;
                                    const left = Math.min(
                                      window.innerWidth - 190,
                                      Math.max(12, rect.right - 168)
                                    );
                                    setChatMenuState(null);
                                    setChatsHeaderMenuPos(null);
                                    setFolderMenuState({ folder, top, left });
                                  }}
                                  aria-label={isZh ? '工作区选项' : 'Workspace options'}
                                  className={`ml-1 items-center justify-center rounded-md p-0.5 text-gray-400 hover:text-gray-900 dark:hover:text-white ${
                                    isFolderMenuOpen ? 'flex' : 'hidden group-hover:flex'
                                  }`}
                                >
                                  <MoreHorizontal className="size-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                          {open && (
                            <div className="ml-4 space-y-0.5">
                              {folderChats.length > 0 ? (
                                folderChats.map(renderChatRow)
                              ) : (
                                <div className="px-2 py-1 text-xs text-gray-400">
                                  {isZh ? '拖入对话至此工作区' : 'Drop chats here'}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              )}

              {/* Chats */}
              <div
                onDragOver={(e) => {
                  if (!e.dataTransfer.types.includes('text/ibot-chat-id')) return;
                  if (draggingChat && !draggingChat.folderId && !draggingChat.pinned) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverZone !== 'chats') setDragOverZone('chats');
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setDragOverZone((z) => (z === 'chats' ? null : z));
                  }
                }}
                onDrop={async (e) => {
                  const droppedChatId = e.dataTransfer.getData('text/ibot-chat-id');
                  if (!droppedChatId) return;
                  e.preventDefault();
                  setDragOverZone(null);
                  setDraggingChat(null);
                  if (draggingChat && !draggingChat.folderId && !draggingChat.pinned) return;
                  await api.updateChat(droppedChatId, { pinned: false, folder_id: null });
                  await refreshChats();
                }}
                className={`min-h-[84px] rounded-xl transition ${
                  dragOverZone === 'chats'
                    ? 'bg-[#0e385f]/[0.06] ring-1 ring-[#0e385f]/20 dark:bg-[#2a689e]/15 dark:ring-[#5ba4e5]/25'
                    : ''
                }`}
              >
                <div className="group/sec flex items-center justify-between rounded-lg px-2 py-1 text-[13px] font-normal text-gray-400 transition dark:text-gray-500">
                  <button
                    type="button"
                    onClick={() => setChatsExpanded((v) => !v)}
                    className="flex min-w-0 flex-1 items-center gap-1 text-left transition hover:text-gray-600 dark:hover:text-gray-300"
                  >
                    <span>{t('nav.chats')}</span>
                    <ChevronRight
                      className={`size-3 shrink-0 opacity-0 transition-all duration-150 group-hover/sec:opacity-100 ${
                        chatsExpanded ? 'rotate-90' : ''
                      }`}
                      strokeWidth={1.75}
                    />
                  </button>
                  <button
                    type="button"
                    title={isZh ? '更多对话操作' : 'More chat actions'}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (chatsHeaderMenuPos) {
                        setChatsHeaderMenuPos(null);
                        return;
                      }
                      const rect = e.currentTarget.getBoundingClientRect();
                      setChatMenuState(null);
                      setFolderMenuState(null);
                      setChatsHeaderMenuPos({
                        top: rect.bottom + 4,
                        left: Math.min(window.innerWidth - 190, Math.max(12, rect.right - 168)),
                      });
                    }}
                    className="rounded p-0.5 transition hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-900 dark:hover:text-gray-200"
                  >
                    <MoreHorizontal className="size-3.5" />
                  </button>
                </div>

                {chatsExpanded && (
                  <div className="mt-0.5 space-y-1">
                    {pinnedChats.length > 0 && (
                      <div
                        className={`mb-1 rounded-xl transition ${
                          dragOverZone === 'pinned' ? 'bg-[#0e385f]/[0.07] ring-1 ring-[#0e385f]/25' : ''
                        }`}
                        onDragOver={(e) => {
                          if (!e.dataTransfer.types.includes('text/ibot-chat-id')) return;
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect = 'move';
                          if (dragOverZone !== 'pinned') setDragOverZone('pinned');
                        }}
                        onDragLeave={(e) => {
                          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                            setDragOverZone((z) => (z === 'pinned' ? null : z));
                          }
                        }}
                        onDrop={async (e) => {
                          const droppedChatId = e.dataTransfer.getData('text/ibot-chat-id');
                          if (!droppedChatId) return;
                          e.preventDefault();
                          e.stopPropagation();
                          setDragOverZone(null);
                          setDraggingChat(null);
                          await api.updateChat(droppedChatId, { pinned: true });
                          await refreshChats();
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => setPinnedExpanded((v) => !v)}
                          className="flex items-center gap-1.5 px-2 py-1 text-[13px] text-gray-500"
                        >
                          {pinnedExpanded ? (
                            <ChevronDown className="size-3" />
                          ) : (
                            <ChevronRight className="size-3" />
                          )}
                          <span>{t('nav.pinned')}</span>
                        </button>
                        {pinnedExpanded && (
                          <div className="ml-3 space-y-0.5">
                            {pinnedChats.map(renderChatRow)}
                          </div>
                        )}
                      </div>
                    )}

                    {groupedChatBuckets.map((bucket, idx) => (
                      <div key={bucket.key}>
                        <h3
                          className={`w-full pl-2.5 text-[13px] font-normal text-gray-500 dark:text-gray-500 ${
                            idx === 0 ? 'pt-0.5' : 'pt-3'
                          } pb-1`}
                        >
                          {t(bucket.key)}
                        </h3>
                        <div className="space-y-0.5">{bucket.items.map(renderChatRow)}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Bulk Selection Action Bar (when multi-select mode is active) */}
            {selectMode && (
              <div className="mx-2.5 mb-2 flex items-center justify-between gap-1.5 rounded-2xl bg-white px-2.5 py-2 text-xs shadow-[0_8px_24px_-6px_rgba(14,56,95,0.16)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:ring-white/[0.08]">
                <span className="truncate font-medium text-gray-700 dark:text-gray-200">
                  {isZh ? `已选 ${selectedChatIds.length} 项` : `${selectedChatIds.length} selected`}
                </span>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    disabled={selectedChatIds.length === 0 || bulkBusy}
                    onClick={() => applyBulkChatAction('archive')}
                    title={isZh ? '归档选中对话' : 'Archive selected'}
                    className="rounded-lg p-1.5 text-gray-600 transition hover:bg-black/[0.05] disabled:opacity-40 dark:text-gray-300 dark:hover:bg-white/[0.08]"
                  >
                    <Archive className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={selectedChatIds.length === 0 || bulkBusy}
                    onClick={() => applyBulkChatAction('delete')}
                    title={isZh ? '删除选中对话' : 'Delete selected'}
                    className="rounded-lg p-1.5 text-red-600 transition hover:bg-red-500/10 disabled:opacity-40 dark:text-red-400"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectMode(false);
                      setSelectedChatIds([]);
                    }}
                    title={isZh ? '退出批量选择' : 'Cancel selection'}
                    className="rounded-lg p-1.5 text-gray-400 transition hover:bg-black/[0.05] hover:text-gray-700 dark:hover:bg-white/[0.08] dark:hover:text-gray-200"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Sticky Bottom User Trigger */}
            <div className="sidebar sticky bottom-0 z-10 -mt-2 px-2.5 pt-1.5 pb-2.5">
              <div className="pointer-events-none absolute inset-0 -top-6 -z-10 bg-linear-to-t from-gray-50 from-50% to-transparent dark:from-gray-950" />
              <button
                ref={expandedUserTriggerRef}
                type="button"
                onClick={() => setUserMenuOpen((v) => !v)}
                className="flex w-full items-center rounded-xl px-2.5 py-2 transition hover:bg-gray-100 dark:hover:bg-gray-900"
              >
                <div className="relative mr-2.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-gray-200/80 text-gray-500 dark:bg-gray-700 dark:text-gray-300">
                  <UserIcon className="size-3.5" strokeWidth={1.6} />
                  <span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-white bg-emerald-500 dark:border-gray-900" />
                </div>
                <span className="truncate text-left text-[0.9375rem] font-normal">
                  {user?.name || user?.email}
                </span>
              </button>

              <UserMenu
                open={userMenuOpen}
                anchorEl={expandedUserTriggerRef.current}
                onClose={() => setUserMenuOpen(false)}
              />
            </div>
            {/* Resizer overlay (no layout gap between sidebar and main chrome) */}
            <div
              id="sidebar-resizer"
              onPointerDown={startResize}
              role="separator"
              aria-orientation="vertical"
              className="absolute inset-y-0 right-0 z-20 w-1.5 cursor-col-resize bg-transparent transition-colors hover:bg-black/[0.08] dark:hover:bg-white/[0.12]"
            />
          </aside>
        </div>
      )}

      {/* Portal-anchored Chat Row Menu */}
      {chatMenuState &&
        createPortal(
          <div
            onMouseDown={(e) => e.stopPropagation()}
            style={{ position: 'fixed', top: chatMenuState.top, left: chatMenuState.left, zIndex: 10060 }}
            className="w-48 rounded-2xl bg-white p-1.5 text-[13px] text-gray-800 shadow-[0_14px_38px_-8px_rgba(14,56,95,0.22)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:text-gray-100 dark:ring-white/[0.08]"
          >
            <button
              type="button"
              onClick={() => shareChatItem(chatMenuState.chat)}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
            >
              <Share2 className="size-3.5 shrink-0" />
              <span>{t('chat.share')}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                setChatMenuState((s) =>
                  s ? { ...s, sub: s.sub === 'download' ? 'none' : 'download' } : null
                )
              }
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
            >
              <span className="flex items-center gap-2">
                <Download className="size-3.5 shrink-0" />
                <span>{isZh ? '导出' : 'Download'}</span>
              </span>
              <ChevronRight
                className={`size-3 text-gray-400 transition-transform ${
                  chatMenuState.sub === 'download' ? 'rotate-90' : ''
                }`}
              />
            </button>
            {chatMenuState.sub === 'download' && (
              <div className="mb-1 ml-3 space-y-0.5 border-l border-black/[0.06] pl-2 dark:border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => exportSingleChat(chatMenuState.chat, 'json')}
                  className="flex w-full items-center rounded-lg px-2 py-1 text-left text-[11.5px] text-gray-600 hover:bg-black/[0.04] dark:text-gray-300 dark:hover:bg-white/[0.06]"
                >
                  {isZh ? '导出 JSON (.json)' : 'Export JSON (.json)'}
                </button>
                <button
                  type="button"
                  onClick={() => exportSingleChat(chatMenuState.chat, 'txt')}
                  className="flex w-full items-center rounded-lg px-2 py-1 text-left text-[11.5px] text-gray-600 hover:bg-black/[0.04] dark:text-gray-300 dark:hover:bg-white/[0.06]"
                >
                  {isZh ? '纯文本 (.txt)' : 'Plain text (.txt)'}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                const target = chatMenuState.chat;
                setChatMenuState(null);
                setRenamingChatId(target.id);
                setRenameValue(target.title);
              }}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
            >
              <Pencil className="size-3.5 shrink-0" />
              <span>{t('chat.rename')}</span>
            </button>

            <button
              type="button"
              onClick={() => regenerateChatTitle(chatMenuState.chat)}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
            >
              <Sparkles className="size-3.5 shrink-0" />
              <span>{isZh ? 'AI 生成标题' : 'Generate Title'}</span>
            </button>

            <div className="my-1 h-px bg-black/[0.05] dark:bg-white/[0.07]" />

            <button
              type="button"
              onClick={() => togglePinChat(chatMenuState.chat)}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
            >
              {chatMenuState.chat.pinned ? (
                <PinOff className="size-3.5 shrink-0" />
              ) : (
                <Pin className="size-3.5 shrink-0" />
              )}
              <span>{chatMenuState.chat.pinned ? t('chat.unpin') : t('chat.pin')}</span>
            </button>

            <button
              type="button"
              onClick={() => cloneChatItem(chatMenuState.chat)}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
            >
              <Copy className="size-3.5 shrink-0" />
              <span>{isZh ? '克隆对话' : 'Clone'}</span>
            </button>

            {(folders.length > 0 || chatMenuState.chat.folder_id) && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setChatMenuState((s) =>
                      s ? { ...s, sub: s.sub === 'move' ? 'none' : 'move' } : null
                    )
                  }
                  className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                >
                  <span className="flex items-center gap-2">
                    <FolderIcon className="size-3.5 shrink-0" />
                    <span>{isZh ? '移动到工作区' : 'Move to workspace'}</span>
                  </span>
                  <ChevronRight
                    className={`size-3 text-gray-400 transition-transform ${
                      chatMenuState.sub === 'move' ? 'rotate-90' : ''
                    }`}
                  />
                </button>
                {chatMenuState.sub === 'move' && (
                  <div className="mb-1 ml-3 max-h-36 space-y-0.5 overflow-y-auto border-l border-black/[0.06] pl-2 dark:border-white/[0.08]">
                    {chatMenuState.chat.folder_id && (
                      <button
                        type="button"
                        onClick={() => moveChatToFolder(chatMenuState.chat.id, null)}
                        className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-[11.5px] text-gray-500 hover:bg-black/[0.04] dark:text-gray-400 dark:hover:bg-white/[0.06]"
                      >
                        <FolderOpen className="size-3 shrink-0" />
                        <span className="truncate">{isZh ? '移出工作区' : 'Remove from workspace'}</span>
                      </button>
                    )}
                    {folders.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => moveChatToFolder(chatMenuState.chat.id, f.id)}
                        className="flex w-full items-center justify-between gap-1.5 rounded-lg px-2 py-1 text-left text-[11.5px] text-gray-700 hover:bg-black/[0.04] dark:text-gray-200 dark:hover:bg-white/[0.06]"
                      >
                        <span className="truncate">{f.name}</span>
                        {chatMenuState.chat.folder_id === f.id && (
                          <Check className="size-3 shrink-0 text-[#0e385f] dark:text-[#84bdf0]" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            <button
              type="button"
              onClick={() => archiveChatItem(chatMenuState.chat)}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
            >
              <Archive className="size-3.5 shrink-0" />
              <span>{isZh ? '归档' : 'Archive'}</span>
            </button>

            <div className="my-1 h-px bg-black/[0.05] dark:bg-white/[0.07]" />

            <button
              type="button"
              onClick={(e) => requestDeleteChat(chatMenuState.chat, e.shiftKey)}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-red-600 hover:bg-red-500/[0.08] dark:text-red-400"
            >
              <Trash2 className="size-3.5 shrink-0" />
              <span>{t('chat.delete')}</span>
            </button>
          </div>,
          document.body
        )}

      {/* Portal-anchored Folder Row Menu */}
      {folderMenuState &&
        createPortal(
          <div
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: folderMenuState.top,
              left: folderMenuState.left,
              zIndex: 10060,
            }}
            className="w-44 rounded-2xl bg-white p-1.5 text-[13px] text-gray-800 shadow-[0_14px_38px_-8px_rgba(14,56,95,0.22)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:text-gray-100 dark:ring-white/[0.08]"
          >
            <button
              type="button"
              onClick={() => createChatInFolder(folderMenuState.folder)}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
            >
              <SquarePen className="size-3.5 shrink-0" />
              <span>{isZh ? '在此新建对话' : 'New Chat Here'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const target = folderMenuState.folder;
                setFolderMenuState(null);
                setRenamingFolderId(target.id);
                setRenameFolderValue(target.name);
              }}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
            >
              <Pencil className="size-3.5 shrink-0" />
              <span>{isZh ? '重命名' : 'Rename'}</span>
            </button>
            <button
              type="button"
              onClick={() => exportFolderChats(folderMenuState.folder)}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
            >
              <Download className="size-3.5 shrink-0" />
              <span>{isZh ? '导出对话' : 'Export Chats'}</span>
            </button>
            <div className="my-1 h-px bg-black/[0.05] dark:bg-white/[0.07]" />
            <button
              type="button"
              onClick={() => {
                const target = folderMenuState.folder;
                setFolderMenuState(null);
                setConfirmState({
                  title: isZh ? '删除工作区' : 'Delete Workspace',
                  message: isZh
                    ? `确定删除工作区“${target.name}”？其中的对话将保留在对话列表中。`
                    : `Delete workspace "${target.name}"? Chats inside will remain in your chat list.`,
                  onConfirm: async () => {
                    await api.deleteFolder(target.id);
                    await Promise.all([loadWorkspaceMeta(), refreshChats()]);
                  },
                });
              }}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-red-600 hover:bg-red-500/[0.08] dark:text-red-400"
            >
              <Trash2 className="size-3.5 shrink-0" />
              <span>{isZh ? '删除' : 'Delete'}</span>
            </button>
          </div>,
          document.body
        )}

      {/* Portal-anchored Chats Header Menu */}
      {chatsHeaderMenuPos &&
        createPortal(
          <div
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: chatsHeaderMenuPos.top,
              left: chatsHeaderMenuPos.left,
              zIndex: 10060,
            }}
            className="w-44 rounded-2xl bg-white p-1.5 text-[13px] text-gray-800 shadow-[0_14px_38px_-8px_rgba(14,56,95,0.22)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:text-gray-100 dark:ring-white/[0.08]"
          >
            <button
              type="button"
              onClick={() => {
                setChatsHeaderMenuPos(null);
                setSelectMode((v) => !v);
                setSelectedChatIds([]);
              }}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
            >
              <CheckSquare className="size-3.5 shrink-0" />
              <span>
                {selectMode
                  ? isZh
                    ? '退出批量管理'
                    : 'Exit Bulk Select'
                  : isZh
                    ? '批量管理对话'
                    : 'Select Chats'}
              </span>
            </button>
            {features?.folders !== false && (
              <button
                type="button"
                onClick={() => {
                  setChatsHeaderMenuPos(null);
                  openCreateFolderModal();
                }}
                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
              >
                <FolderIcon className="size-3.5 shrink-0" />
                <span>{isZh ? '新建工作区' : 'New Workspace'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={regenerateAllChatTitles}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
            >
              <Sparkles className="size-3.5 shrink-0" />
              <span>{isZh ? '智能归纳标题' : 'Summarize Titles'}</span>
            </button>
            <button
              type="button"
              onClick={exportAllChats}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
            >
              <Download className="size-3.5 shrink-0" />
              <span>{isZh ? '导出全部对话' : 'Export All Chats'}</span>
            </button>
          </div>,
          document.body
        )}

      {/* Unified ConfirmDialog */}
      {confirmState && (
        <ConfirmDialog
          open={true}
          title={confirmState.title}
          message={confirmState.message}
          danger
          confirmLabel={isZh ? '确认删除' : 'Delete'}
          cancelLabel={t('settings.cancel')}
          onClose={() => setConfirmState(null)}
          onConfirm={async () => {
            const fn = confirmState.onConfirm;
            setConfirmState(null);
            await fn();
          }}
        />
      )}

      {/* Create Channel Modal */}
      <Modal
        open={createChannelOpen}
        onClose={() => setCreateChannelOpen(false)}
        title={t('nav.channels')}
        maxWidthClass="max-w-md"
      >
        <form id="create-channel-form" onSubmit={handleCreateChannel} className="space-y-4 py-1">
          <div>
            <label className="mb-1 block text-xs text-gray-500">Name</label>
            <input
              required
              autoFocus
              value={newChannelName}
              onChange={(e) => setNewChannelName(e.target.value)}
              placeholder="e.g. engineering"
              className="h-9 w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-sm outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-gray-500">Description</label>
            <input
              value={newChannelDesc}
              onChange={(e) => setNewChannelDesc(e.target.value)}
              placeholder="Optional description"
              className="h-9 w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-sm outline-none"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
            <input
              type="checkbox"
              checked={newChannelPrivate}
              onChange={(e) => setNewChannelPrivate(e.target.checked)}
              className="accent-[#0e385f]"
            />
            <span>Private channel</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <SecondaryPillButton type="button" onClick={() => setCreateChannelOpen(false)}>
              {t('settings.cancel')}
            </SecondaryPillButton>
            <PrimaryPillButton type="submit">Create</PrimaryPillButton>
          </div>
        </form>
      </Modal>

      {/* Create Agent / APP Group Modal */}
      <Modal
        open={Boolean(createGroupKind)}
        onClose={closeCreateGroupModal}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleCreateSidebarGroup} className="pt-3 pb-3.5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-[15px] font-medium tracking-tight text-gray-900 dark:text-gray-100">
              {createGroupKind === 'agent'
                ? isZh
                  ? '新建智能体分组'
                  : 'New Agent Group'
                : isZh
                  ? '新建 APP 分组'
                  : 'New APP Group'}
            </h2>
            <button
              type="button"
              onClick={closeCreateGroupModal}
              aria-label={isZh ? '关闭' : 'Close'}
              className="-mr-1 flex size-7 items-center justify-center rounded-lg text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700 dark:text-gray-500 dark:hover:bg-white/[0.08] dark:hover:text-gray-200"
            >
              <X className="size-4" strokeWidth={1.75} />
            </button>
          </div>

          <div className="space-y-3">
            <input
              ref={groupInputRef}
              required
              maxLength={60}
              autoComplete="off"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder={
                createGroupKind === 'agent'
                  ? isZh
                    ? '输入智能体分组名称'
                    : 'Enter agent group name'
                  : isZh
                    ? '输入 APP 分组名称'
                    : 'Enter APP group name'
              }
              aria-label={isZh ? '分组名称' : 'Group name'}
              className="h-9 w-full rounded-lg bg-black/[0.045] px-3 text-[13.5px] text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:bg-black/[0.07] dark:bg-white/[0.06] dark:text-gray-100 dark:placeholder:text-gray-500 dark:focus:bg-white/[0.09]"
            />

            <textarea
              rows={2}
              maxLength={200}
              value={newGroupDesc}
              onChange={(e) => setNewGroupDesc(e.target.value)}
              placeholder={isZh ? '描述（可选）' : 'Description (optional)'}
              aria-label={isZh ? '分组描述' : 'Group description'}
              className="w-full resize-none rounded-lg bg-black/[0.045] px-3 py-2 text-[13px] text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:bg-black/[0.07] dark:bg-white/[0.06] dark:text-gray-100 dark:placeholder:text-gray-500 dark:focus:bg-white/[0.09]"
            />

            {user?.role === 'admin' && (
              <AccessControlPanel
                accessGrants={newGroupGrants}
                onChange={setNewGroupGrants}
                share={true}
                sharePublic={true}
                allowWriteRole={createGroupKind === 'agent'}
                allowPublicWrite={false}
                readLabel={createGroupKind === 'app' ? (isZh ? '可使用' : 'Use') : undefined}
                isZh={isZh}
              />
            )}
          </div>

          <div className="mt-5 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={creatingGroup}
              onClick={closeCreateGroupModal}
              className="h-8 cursor-pointer rounded-lg px-3.5 text-[13px] text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 disabled:opacity-40 dark:text-gray-400 dark:hover:bg-white/[0.08] dark:hover:text-gray-100"
            >
              {t('settings.cancel')}
            </button>
            <button
              type="submit"
              disabled={!newGroupName.trim() || creatingGroup}
              className="inline-flex h-8 cursor-pointer items-center justify-center rounded-lg bg-[#0e385f] px-4 text-[13px] font-medium text-white transition-colors hover:bg-[#0a2a47] disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-400 dark:bg-[#2a689e] dark:hover:bg-[#3579b5] dark:disabled:bg-white/[0.07] dark:disabled:text-gray-500"
            >
              {creatingGroup
                ? isZh
                  ? '创建中…'
                  : 'Creating…'
                : isZh
                  ? '创建'
                  : 'Create'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Create Workspace Modal */}
      <Modal
        open={createFolderOpen}
        onClose={closeCreateFolderModal}
        maxWidthClass="max-w-[380px]"
      >
        <form id="create-folder-form" onSubmit={handleCreateFolder} className="pt-3 pb-3.5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-[15px] font-medium tracking-tight text-gray-900 dark:text-gray-100">
              {isZh ? '新建工作区' : 'New Workspace'}
            </h2>
            <button
              type="button"
              onClick={closeCreateFolderModal}
              aria-label={isZh ? '关闭' : 'Close'}
              className="-mr-1 flex size-7 items-center justify-center rounded-lg text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700 dark:text-gray-500 dark:hover:bg-white/[0.08] dark:hover:text-gray-200"
            >
              <X className="size-4" strokeWidth={1.75} />
            </button>
          </div>

          <input
            ref={folderInputRef}
            required
            maxLength={60}
            autoComplete="off"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder={isZh ? '输入工作区名称' : 'Enter workspace name'}
            aria-label={isZh ? '工作区名称' : 'Workspace name'}
            className="h-9 w-full rounded-lg bg-black/[0.045] px-3 text-[13.5px] text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:bg-black/[0.07] dark:bg-white/[0.06] dark:text-gray-100 dark:placeholder:text-gray-500 dark:focus:bg-white/[0.09]"
          />

          <div className="mt-5 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={creatingFolder}
              onClick={closeCreateFolderModal}
              className="h-8 cursor-pointer rounded-lg px-3.5 text-[13px] text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 disabled:opacity-40 dark:text-gray-400 dark:hover:bg-white/[0.08] dark:hover:text-gray-100"
            >
              {t('settings.cancel')}
            </button>
            <button
              type="submit"
              disabled={!newFolderName.trim() || creatingFolder}
              className="inline-flex h-8 cursor-pointer items-center justify-center rounded-lg bg-[#0e385f] px-4 text-[13px] font-medium text-white transition-colors hover:bg-[#0a2a47] disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-400 dark:bg-[#2a689e] dark:hover:bg-[#3579b5] dark:disabled:bg-white/[0.07] dark:disabled:text-gray-500"
            >
              {creatingFolder
                ? isZh
                  ? '创建中…'
                  : 'Creating…'
                : isZh
                  ? '创建'
                  : 'Create'}
            </button>
          </div>
        </form>
      </Modal>
    </>
  );
}
