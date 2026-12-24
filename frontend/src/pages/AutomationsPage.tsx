import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FileText,
  Hash,
  History,
  Loader2,
  Mail,
  Menu,
  MoreHorizontal,
  PauseCircle,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { api, type AutomationItem, type AutomationRunItem } from '@/api/client';
import { notifyUpdated } from '@/utils/notify';
import {
  buildCronFromState,
  formatCronDetail,
  formatCronSchedule,
  isValidCronExpr,
  parseCronToState,
  SCHEDULE_PRESETS,
  WEEKDAY_OPTIONS,
  type CronScheduleState,
  type ScheduleFrequency,
} from '@/utils/cronSchedule';
import { MarkdownContent } from '@/components/chat/MarkdownContent';
import {
  PillSelect,
  PillSwitch,
  PrimaryPillButton,
  SecondaryPillButton,
} from '@/components/ui/SettingPrimitives';
import { ConfirmDialog } from '@/components/workspace/ConfirmDialog';
import { useAuthStore } from '@/stores/auth';
import { useChatStore } from '@/stores/chat';
import { useUiStore } from '@/stores/ui';

type PageView = 'list' | 'create' | 'edit' | 'detail';
type StatusFilter = 'all' | 'active' | 'paused';

interface StarterTemplate {
  id: string;
  nameZh: string;
  nameEn: string;
  descZh: string;
  descEn: string;
  cron: string;
  promptZh: string;
  promptEn: string;
}

const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    id: 'daily-brief',
    nameZh: '每日业务简报',
    nameEn: 'Daily Operations Brief',
    descZh: '工作日 09:00 汇总重点事项与待办清单',
    descEn: 'Summarize key priorities & action items every weekday at 09:00',
    cron: '0 9 * * 1-5',
    promptZh:
      '请整理今日重点业务关注事项，按「高优先级」「进行中」「待跟进」三部分输出简洁清单，并在末尾给出一条执行建议。',
    promptEn:
      'Summarize today’s key priorities into High Priority, In Progress, and Follow-up sections, ending with one concise recommendation.',
  },
  {
    id: 'weekly-recap',
    nameZh: '每周工作复盘',
    nameEn: 'Weekly Progress Recap',
    descZh: '每周五 17:00 自动生成周报草稿',
    descEn: 'Draft a structured weekly summary every Friday at 17:00',
    cron: '0 17 * * 5',
    promptZh:
      '请按「本周完成」「风险与阻塞」「下周计划」三个维度生成一份清晰、可直接发送给团队的周报模板与总结要点。',
    promptEn:
      'Generate a crisp weekly recap structured into Completed, Risks & Blockers, and Next Week’s Plan, ready to share with the team.',
  },
  {
    id: 'monthly-audit',
    nameZh: '月初巡检提醒',
    nameEn: 'Monthly Check-in Audit',
    descZh: '每月 1 日 09:00 梳理月度目标与例行检查项',
    descEn: 'Review monthly KPIs and checklist on the 1st of every month',
    cron: '0 9 1 * *',
    promptZh:
      '今天是新月第一天，请列出本月例行巡检清单、关键里程碑提醒与需要提前确认的资源事项。',
    promptEn:
      'It is the first day of the month. Prepare a structured monthly audit checklist, key milestone reminders, and resource checks.',
  },
];

function formatRelativeOrDate(tsSeconds: number | null | undefined, isZh: boolean): string {
  if (!tsSeconds) return isZh ? '从未运行' : 'Never run';
  const diffMs = Date.now() - tsSeconds * 1000;
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return isZh ? '刚刚' : 'Just now';
  if (diffMin < 60) return isZh ? `${diffMin} 分钟前` : `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return isZh ? `${diffHours} 小时前` : `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return isZh ? `${diffDays} 天前` : `${diffDays}d ago`;
  return new Date(tsSeconds * 1000).toLocaleDateString(isZh ? 'zh-CN' : 'en-US', {
    month: 'short',
    day: 'numeric',
  });
}

function formatFullTimestamp(tsSeconds: number | null | undefined, isZh: boolean): string {
  if (!tsSeconds) return isZh ? '从未运行' : 'Never';
  return new Date(tsSeconds * 1000).toLocaleString(isZh ? 'zh-CN' : 'en-US', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AutomationsPage() {
  const { config } = useAuthStore();
  const { models, channels, refreshNotifications, setSearchModalOpen } = useChatStore();
  const { sidebarOpen, toggleSidebar, locale, t } = useUiStore();
  const isZh = locale === 'zh-CN';

  const [items, setItems] = useState<AutomationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<PageView>('list');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [query, setQuery] = useState('');

  // Active item for edit/detail
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailRuns, setDetailRuns] = useState<AutomationRunItem[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);

  // Per-row & global action states
  const [runningIds, setRunningIds] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedRunId, setCopiedRunId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AutomationItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [bulkMenuOpen, setBulkMenuOpen] = useState(false);
  const bulkMenuRef = useRef<HTMLDivElement | null>(null);

  // Full-page form fields
  const [formName, setFormName] = useState('');
  const [formPrompt, setFormPrompt] = useState('');
  const [formModelId, setFormModelId] = useState('default');
  const [formChannelId, setFormChannelId] = useState('');
  const [formNotifyEmail, setFormNotifyEmail] = useState('');
  const [formActive, setFormActive] = useState(true);
  const [schedule, setSchedule] = useState<CronScheduleState>(() =>
    parseCronToState('0 9 * * 1-5')
  );

  const loadItems = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await api.listAutomations();
      setItems(data);
    } catch {
      if (!silent) setItems([]);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    void loadItems();
  }, []);

  useEffect(() => {
    if (!bulkMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!bulkMenuRef.current?.contains(e.target as Node)) {
        setBulkMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [bulkMenuOpen]);

  const selectedItem = useMemo(
    () => items.find((i) => i.id === selectedId) ?? null,
    [items, selectedId]
  );

  const activeCount = useMemo(() => items.filter((i) => i.is_active).length, [items]);
  const pausedCount = items.length - activeCount;

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter === 'active' && !item.is_active) return false;
      if (statusFilter === 'paused' && item.is_active) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        (item.prompt || '').toLowerCase().includes(q) ||
        (item.cron_expr || '').toLowerCase().includes(q)
      );
    });
  }, [items, statusFilter, query]);

  const currentCron = useMemo(() => buildCronFromState(schedule), [schedule]);
  const cronValid = useMemo(() => isValidCronExpr(currentCron), [currentCron]);

  const effectiveDefaultModel = useMemo(() => {
    const configuredIds = config?.ui?.default_models || [];
    for (const id of configuredIds) {
      if (id && id !== 'default') {
        const matched = models.find((m) => m.id === id);
        return { id, name: matched?.name || id, configured: true };
      }
    }
    if (models.length > 0) {
      return { id: models[0].id, name: models[0].name, configured: false };
    }
    return null;
  }, [config, models]);

  const defaultModelOptionLabel = effectiveDefaultModel
    ? isZh
      ? `默认模型（${effectiveDefaultModel.name}）`
      : `Default Model (${effectiveDefaultModel.name})`
    : isZh
      ? '默认模型'
      : 'Default Model';

  const resolveModelName = (modelId?: string | null) => {
    if (!modelId || modelId === 'default') return defaultModelOptionLabel;
    const found = models.find((m) => m.id === modelId);
    return found?.name || modelId;
  };

  const resolveChannelName = (channelId?: string | null) => {
    if (!channelId) return null;
    const found = channels.find((c) => c.id === channelId);
    return found ? `#${found.name}` : null;
  };

  const openCreateForm = (prefill?: {
    name?: string;
    prompt?: string;
    cron?: string;
    modelId?: string;
    channelId?: string;
    notifyEmail?: string;
    isActive?: boolean;
  }) => {
    setSelectedId(null);
    setFormName(prefill?.name ?? '');
    setFormPrompt(prefill?.prompt ?? '');
    setFormModelId(prefill?.modelId || 'default');
    setFormChannelId(prefill?.channelId || '');
    setFormNotifyEmail(prefill?.notifyEmail || '');
    setFormActive(prefill?.isActive ?? true);
    setSchedule(parseCronToState(prefill?.cron || '0 9 * * 1-5'));
    setView('create');
  };

  const openEditForm = (item: AutomationItem) => {
    setSelectedId(item.id);
    setFormName(item.name);
    setFormPrompt(item.prompt || '');
    setFormModelId(item.model_id || 'default');
    setFormChannelId(item.notify_channel_id || '');
    setFormNotifyEmail(item.notify_email || '');
    setFormActive(item.is_active);
    setSchedule(parseCronToState(item.cron_expr || '0 9 * * 1-5'));
    setView('edit');
  };

  const loadRunsFor = async (id: string) => {
    setRunsLoading(true);
    try {
      const runs = await api.listAutomationRuns(id);
      setDetailRuns(runs);
    } catch {
      setDetailRuns([]);
    } finally {
      setRunsLoading(false);
    }
  };

  const openDetailView = (item: AutomationItem) => {
    setSelectedId(item.id);
    setView('detail');
    void loadRunsFor(item.id);
  };

  const handleToggleActive = async (item: AutomationItem, nextActive: boolean) => {
    setItems((prev) =>
      prev.map((x) => (x.id === item.id ? { ...x, is_active: nextActive } : x))
    );
    try {
      await api.updateAutomation(item.id, { is_active: nextActive });
      notifyUpdated(
        isZh,
        nextActive
          ? isZh
            ? '已启用定时任务'
            : 'Automation enabled'
          : isZh
            ? '已暂停定时任务'
            : 'Automation paused'
      );
    } catch (err) {
      setItems((prev) =>
        prev.map((x) => (x.id === item.id ? { ...x, is_active: !nextActive } : x))
      );
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleBulkToggle = async (targetActive: boolean) => {
    setBulkMenuOpen(false);
    const toUpdate = items.filter((i) => i.is_active !== targetActive);
    if (toUpdate.length === 0) return;

    setItems((prev) => prev.map((x) => ({ ...x, is_active: targetActive })));
    try {
      await Promise.all(
        toUpdate.map((item) => api.updateAutomation(item.id, { is_active: targetActive }))
      );
      toast.success(
        targetActive
          ? isZh
            ? `已全部启用 ${toUpdate.length} 项任务`
            : `Enabled ${toUpdate.length} automations`
          : isZh
            ? `已全部暂停 ${toUpdate.length} 项任务`
            : `Paused ${toUpdate.length} automations`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      await loadItems(true);
    }
  };

  const handleRunNow = async (item: AutomationItem) => {
    if (runningIds[item.id]) return;
    setRunningIds((prev) => ({ ...prev, [item.id]: true }));
    try {
      const res = await api.runAutomation(item.id);
      if (res.status === 'failed' || res.error) {
        toast.error(
          isZh
            ? `「${item.name}」执行失败：${res.error || res.status}`
            : `"${item.name}" failed: ${res.error || res.status}`
        );
      } else {
        toast.success(
          isZh
            ? `「${item.name}」执行完成（${res.status}）`
            : `"${item.name}" finished (${res.status})`
        );
      }
      await loadItems(true);
      await refreshNotifications();
      if (view === 'detail' && selectedId === item.id) {
        await loadRunsFor(item.id);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
  };

  const handleSaveForm = async () => {
    const trimmedName = formName.trim();
    const trimmedPrompt = formPrompt.trim();
    if (!trimmedName) {
      toast.error(isZh ? '请输入任务名称' : 'Please enter a task name');
      return;
    }
    if (!trimmedPrompt) {
      toast.error(isZh ? '请输入执行指令（Prompt）' : 'Please enter prompt instructions');
      return;
    }
    if (!cronValid) {
      toast.error(
        isZh ? 'Cron 表达式格式不正确（需为 5 段）' : 'Invalid 5-field cron expression'
      );
      return;
    }

    setSaving(true);
    try {
      if (view === 'edit' && selectedId) {
        await api.updateAutomation(selectedId, {
          name: trimmedName,
          cron_expr: currentCron,
          prompt: trimmedPrompt,
          model_id: formModelId,
          notify_channel_id: formChannelId || null,
          notify_email: formNotifyEmail.trim() || null,
          is_active: formActive,
        });
        toast.success(isZh ? '定时任务已更新' : 'Automation updated');
        await loadItems(true);
        setView('detail');
        void loadRunsFor(selectedId);
      } else {
        const created = await api.createAutomation({
          name: trimmedName,
          cron_expr: currentCron,
          prompt: trimmedPrompt,
          model_id: formModelId,
          notify_channel_id: formChannelId || null,
          notify_email: formNotifyEmail.trim() || null,
        });
        if (!formActive && created?.id) {
          await api.updateAutomation(created.id, { is_active: false }).catch(() => {});
        }
        toast.success(isZh ? '定时任务已创建' : 'Automation created');
        await loadItems(true);
        setView('list');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteAutomation(deleteTarget.id);
      toast.success(isZh ? '已删除定时任务' : 'Automation deleted');
      const wasViewing = selectedId === deleteTarget.id;
      setDeleteTarget(null);
      await loadItems(true);
      if (wasViewing) {
        setSelectedId(null);
        setView('list');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setDeleting(false);
    }
  };

  const handleClone = (item: AutomationItem) => {
    openCreateForm({
      name: `${item.name}${isZh ? '（副本）' : ' (Copy)'}`,
      prompt: item.prompt,
      cron: item.cron_expr,
      modelId: item.model_id || 'default',
      channelId: item.notify_channel_id || '',
      notifyEmail: item.notify_email || '',
      isActive: false,
    });
  };

  const handleCopyPrompt = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 1600);
    } catch {
      toast.error(isZh ? '复制失败' : 'Copy failed');
    }
  };

  const handleCopyRunOutput = async (runId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedRunId(runId);
      setTimeout(() => setCopiedRunId((curr) => (curr === runId ? null : curr)), 1600);
    } catch {
      toast.error(isZh ? '复制失败' : 'Copy failed');
    }
  };

  const formatRunStatusLabel = (status: string, hasError: boolean) => {
    if (hasError || status === 'failed' || status === 'error') {
      return isZh ? '执行失败' : 'Failed';
    }
    if (status === 'running') {
      return isZh ? '运行中' : 'Running';
    }
    return isZh ? '执行成功' : 'Success';
  };

  const updateSchedule = (patch: Partial<CronScheduleState>) => {
    setSchedule((prev) => {
      const next = { ...prev, ...patch };
      if (next.frequency !== 'custom') {
        next.rawCron = buildCronFromState(next);
      }
      return next;
    });
  };

  const toggleWeekday = (dow: number) => {
    const exists = schedule.weekdays.includes(dow);
    const nextDays = exists
      ? schedule.weekdays.filter((d) => d !== dow)
      : [...schedule.weekdays, dow];
    if (nextDays.length === 0) return;
    updateSchedule({ frequency: 'weekly', weekdays: nextDays });
  };

  const timeValue = `${String(schedule.hour).padStart(2, '0')}:${String(schedule.minute).padStart(2, '0')}`;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-white dark:bg-gray-900">
      {/* Unified Top Bar with Breadcrumb & Top-Right Search */}
      <nav
        data-chat-topbar=""
        className="sticky top-0 z-20 flex h-12 w-full shrink-0 items-center justify-between gap-2 bg-white px-4 dark:bg-gray-900"
      >
        <div className="flex min-w-0 items-center gap-2 text-[13.5px]">
          {!sidebarOpen && (
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={t('nav.openSidebar')}
              className="mr-1 flex size-7 shrink-0 items-center justify-center rounded-lg text-gray-500 transition hover:bg-black/[0.05] hover:text-gray-800 md:hidden dark:text-gray-400 dark:hover:bg-white/[0.08]"
            >
              <Menu className="size-4" />
            </button>
          )}

          {view === 'list' ? (
            <div className="flex items-center gap-2">
              <span className="font-medium text-gray-900 dark:text-gray-100">
                {isZh ? '定时任务' : 'Automations'}
              </span>
              <span className="rounded-full bg-[#f5f6f8] px-2 py-0.5 text-[11px] font-medium text-gray-500 dark:bg-white/[0.06] dark:text-gray-400">
                {items.length}
              </span>
            </div>
          ) : (
            <div className="flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setView('list')}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-gray-500 transition hover:bg-black/[0.04] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.07] dark:hover:text-white"
              >
                <ArrowLeft className="size-3.5" />
                <span>{isZh ? '定时任务' : 'Automations'}</span>
              </button>
              <span className="text-gray-300 dark:text-gray-600">/</span>
              <span className="truncate font-medium text-gray-900 dark:text-gray-100">
                {view === 'create'
                  ? isZh
                    ? '新建定时任务'
                    : 'New Automation'
                  : view === 'edit'
                    ? isZh
                      ? '编辑定时任务'
                      : 'Edit Automation'
                    : selectedItem?.name || (isZh ? '任务详情' : 'Details')}
              </span>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            id="topbar-search-button"
            type="button"
            onClick={() => setSearchModalOpen(true)}
            title={`${t('nav.search')} (Ctrl+K)`}
            aria-label={t('nav.search')}
            className="flex size-8 items-center justify-center rounded-full text-gray-500 transition hover:bg-black/[0.05] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <Search className="size-[15px]" strokeWidth={1.75} />
          </button>
        </div>
      </nav>

      {/* Main Scrollable Content Area */}
      <div className="flex-1 overflow-y-auto">
        {view === 'list' && (
          <div className="mx-auto w-full max-w-5xl px-5 pt-4 pb-12 sm:px-8">
            {/* Page Hero Header */}
            <div className="flex flex-wrap items-start justify-between gap-4 pb-6">
              <div>
                <h1 className="text-xl font-semibold tracking-tight text-gray-900 dark:text-white">
                  {isZh ? '定时任务' : 'Scheduled Automations'}
                </h1>
                <p className="mt-1 text-[13px] text-gray-500 dark:text-gray-400">
                  {isZh
                    ? '按计划自动运行 AI 指令，定时汇总信息或推送至频道与邮箱。'
                    : 'Run AI prompts on a recurring schedule and deliver results automatically.'}
                </p>
              </div>

              <div className="flex items-center gap-2">
                {items.length > 0 && (
                  <div ref={bulkMenuRef} className="relative">
                    <button
                      type="button"
                      onClick={() => setBulkMenuOpen((v) => !v)}
                      title={isZh ? '批量操作' : 'More actions'}
                      className="flex size-9 items-center justify-center rounded-full bg-[#f5f6f8] text-gray-600 transition hover:bg-black/[0.07] hover:text-gray-900 dark:bg-white/[0.06] dark:text-gray-300 dark:hover:bg-white/[0.11] dark:hover:text-white"
                    >
                      <MoreHorizontal className="size-4" />
                    </button>
                    {bulkMenuOpen && (
                      <div
                        role="menu"
                        className="absolute right-0 z-30 mt-1.5 w-44 rounded-2xl bg-white p-1.5 shadow-[0_14px_36px_-8px_rgba(14,56,95,0.18)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:ring-white/[0.08]"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => void handleBulkToggle(true)}
                          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs text-gray-700 transition hover:bg-black/[0.045] dark:text-gray-200 dark:hover:bg-white/[0.08]"
                        >
                          <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                          <span>{isZh ? '全部启用' : 'Enable all'}</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => void handleBulkToggle(false)}
                          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs text-gray-700 transition hover:bg-black/[0.045] dark:text-gray-200 dark:hover:bg-white/[0.08]"
                        >
                          <PauseCircle className="size-3.5 text-gray-500" />
                          <span>{isZh ? '全部暂停' : 'Pause all'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <PrimaryPillButton
                  type="button"
                  onClick={() => openCreateForm()}
                  className="!h-9 !px-4"
                >
                  <Plus className="size-3.5" strokeWidth={2} />
                  <span>{isZh ? '新建定时任务' : 'New Automation'}</span>
                </PrimaryPillButton>
              </div>
            </div>

            {/* Filter Tabs + Inline Search Bar */}
            {items.length > 0 && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div
                  role="tablist"
                  className="inline-flex items-center gap-0.5 rounded-full bg-[#f5f6f8] p-1 dark:bg-white/[0.045]"
                >
                  {(
                    [
                      { id: 'all', label: isZh ? '全部' : 'All', count: items.length },
                      { id: 'active', label: isZh ? '运行中' : 'Active', count: activeCount },
                      { id: 'paused', label: isZh ? '已暂停' : 'Paused', count: pausedCount },
                    ] as const
                  ).map((tab) => {
                    const active = statusFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setStatusFilter(tab.id)}
                        className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs transition ${
                          active
                            ? 'bg-white font-medium text-gray-900 shadow-xs dark:bg-white/[0.12] dark:text-white'
                            : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span
                          className={`text-[11px] tabular-nums ${
                            active
                              ? 'text-[#0e385f] dark:text-[#84bdf0]'
                              : 'text-gray-400 dark:text-gray-500'
                          }`}
                        >
                          {tab.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex h-9 w-full items-center gap-2 rounded-full bg-[#f5f6f8] px-3.5 text-gray-400 transition focus-within:bg-[#eceef2] sm:w-64 dark:bg-white/[0.045] dark:focus-within:bg-white/[0.08]">
                  <Search className="size-3.5 shrink-0" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={isZh ? '筛选任务名称或指令…' : 'Filter by name or prompt…'}
                    className="w-full bg-transparent text-xs text-gray-800 outline-none placeholder:text-gray-400 dark:text-gray-200"
                  />
                </div>
              </div>
            )}

            {/* List / Empty State */}
            {loading ? (
              <div className="flex items-center justify-center py-20 text-xs text-gray-400">
                <Loader2 className="mr-2 size-4 animate-spin" />
                <span>{isZh ? '正在加载定时任务…' : 'Loading automations…'}</span>
              </div>
            ) : items.length === 0 ? (
              <div className="space-y-6">
                <div className="rounded-2xl bg-[#f5f6f8] px-6 py-10 text-center dark:bg-white/[0.035]">
                  <div className="mx-auto flex size-11 items-center justify-center rounded-2xl bg-white text-[#0e385f] shadow-xs dark:bg-white/[0.08] dark:text-[#84bdf0]">
                    <CalendarClock className="size-5" strokeWidth={1.75} />
                  </div>
                  <h2 className="mt-4 text-[15px] font-medium text-gray-900 dark:text-white">
                    {isZh ? '还没有定时任务' : 'No scheduled automations yet'}
                  </h2>
                  <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-gray-500 dark:text-gray-400">
                    {isZh
                      ? '创建一个自动执行的 AI 任务，或从下方常用模板一键开始。'
                      : 'Create your first scheduled workflow or start with one of the templates below.'}
                  </p>
                  <div className="mt-5">
                    <PrimaryPillButton
                      type="button"
                      onClick={() => openCreateForm()}
                      className="!h-9 !px-5"
                    >
                      <Plus className="size-3.5" />
                      <span>{isZh ? '新建定时任务' : 'Create Automation'}</span>
                    </PrimaryPillButton>
                  </div>
                </div>

                <div>
                  <div className="mb-2.5 flex items-center gap-1.5 text-xs font-medium text-gray-500 dark:text-gray-400">
                    <Sparkles className="size-3.5 text-[#0e385f] dark:text-[#84bdf0]" />
                    <span>{isZh ? '快速开始模板' : 'Quick-Start Templates'}</span>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {STARTER_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() =>
                          openCreateForm({
                            name: isZh ? tpl.nameZh : tpl.nameEn,
                            cron: tpl.cron,
                            prompt: isZh ? tpl.promptZh : tpl.promptEn,
                            isActive: true,
                          })
                        }
                        className="group flex flex-col justify-between rounded-2xl bg-[#f5f6f8] p-4 text-left transition hover:bg-[#eceef2] dark:bg-white/[0.035] dark:hover:bg-white/[0.065]"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[13.5px] font-medium text-gray-900 dark:text-gray-100">
                              {isZh ? tpl.nameZh : tpl.nameEn}
                            </span>
                            <Plus className="size-3.5 shrink-0 text-gray-400 transition group-hover:text-[#0e385f] dark:group-hover:text-[#84bdf0]" />
                          </div>
                          <p className="mt-1.5 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
                            {isZh ? tpl.descZh : tpl.descEn}
                          </p>
                        </div>
                        <div className="mt-3 inline-flex w-fit items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-[11px] text-gray-600 dark:bg-white/[0.07] dark:text-gray-300">
                          <Clock className="size-3 text-[#0e385f] dark:text-[#84bdf0]" />
                          <span>{formatCronSchedule(tpl.cron, isZh)}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="rounded-2xl bg-[#f5f6f8] py-14 text-center text-xs text-gray-500 dark:bg-white/[0.035] dark:text-gray-400">
                {isZh ? '没有符合筛选条件的定时任务' : 'No matching automations'}
              </div>
            ) : (
              <div className="overflow-hidden rounded-2xl bg-[#f5f6f8] divide-y divide-black/[0.045] dark:bg-white/[0.035] dark:divide-white/[0.05]">
                {filteredItems.map((item) => {
                  const isRunning = Boolean(runningIds[item.id]);
                  const chName = resolveChannelName(item.notify_channel_id);
                  return (
                    <div
                      key={item.id}
                      onClick={() => openDetailView(item)}
                      className="group flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5 transition hover:bg-black/[0.025] dark:hover:bg-white/[0.03]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`size-2 shrink-0 rounded-full ${
                              item.is_active
                                ? 'bg-emerald-500'
                                : 'bg-gray-300 dark:bg-gray-600'
                            }`}
                          />
                          <span className="truncate text-[14px] font-medium text-gray-900 dark:text-gray-100">
                            {item.name}
                          </span>
                          <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-0.5 text-[11px] font-normal text-gray-600 dark:bg-white/[0.07] dark:text-gray-300">
                            <Clock className="size-3 text-[#0e385f] dark:text-[#84bdf0]" />
                            <span>{formatCronSchedule(item.cron_expr, isZh)}</span>
                          </span>
                          {chName && (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-white px-2 py-0.5 text-[11px] text-gray-500 dark:bg-white/[0.06] dark:text-gray-400">
                              <Hash className="size-2.5" />
                              <span>{chName.replace(/^#/, '')}</span>
                            </span>
                          )}
                          {item.notify_email && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[11px] text-gray-500 dark:bg-white/[0.06] dark:text-gray-400">
                              <Mail className="size-2.5" />
                              <span className="max-w-[140px] truncate">{item.notify_email}</span>
                            </span>
                          )}
                        </div>

                        {item.prompt && (
                          <p className="mt-1 truncate pl-4 text-xs text-gray-500 dark:text-gray-400">
                            {item.prompt}
                          </p>
                        )}

                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 pl-4 text-[11px] text-gray-400 dark:text-gray-500">
                          <span>{resolveModelName(item.model_id)}</span>
                          <span>·</span>
                          <span>
                            {isZh ? '上次运行：' : 'Last run: '}
                            {formatRelativeOrDate(item.last_run_at, isZh)}
                          </span>
                        </div>
                      </div>

                      <div
                        className="flex shrink-0 items-center gap-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center gap-0.5 opacity-100 transition sm:opacity-0 sm:group-hover:opacity-100">
                          <button
                            type="button"
                            disabled={isRunning}
                            title={isZh ? '立即运行' : 'Run now'}
                            onClick={() => void handleRunNow(item)}
                            className="flex size-8 items-center justify-center rounded-full text-gray-500 transition hover:bg-white hover:text-[#0e385f] disabled:opacity-50 dark:text-gray-400 dark:hover:bg-white/[0.1] dark:hover:text-[#84bdf0]"
                          >
                            {isRunning ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <Play className="size-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            title={isZh ? '编辑' : 'Edit'}
                            onClick={() => openEditForm(item)}
                            className="flex size-8 items-center justify-center rounded-full text-gray-500 transition hover:bg-white hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.1] dark:hover:text-white"
                          >
                            <Pencil className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            title={isZh ? '复制任务' : 'Duplicate'}
                            onClick={() => handleClone(item)}
                            className="flex size-8 items-center justify-center rounded-full text-gray-500 transition hover:bg-white hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.1] dark:hover:text-white"
                          >
                            <Copy className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            title={isZh ? '删除' : 'Delete'}
                            onClick={() => setDeleteTarget(item)}
                            className="flex size-8 items-center justify-center rounded-full text-gray-400 transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/15 dark:hover:text-red-400"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>

                        <PillSwitch
                          checked={item.is_active}
                          ariaLabel={item.name}
                          onChange={(next) => void handleToggleActive(item, next)}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {(view === 'create' || view === 'edit') && (
          <div className="mx-auto w-full max-w-5xl px-5 pt-4 pb-12 sm:px-8">
            {/* Form Header */}
            <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h1 className="text-xl font-semibold tracking-tight text-gray-900 dark:text-white">
                  {view === 'edit'
                    ? isZh
                      ? '编辑定时任务'
                      : 'Edit Automation'
                    : isZh
                      ? '新建定时任务'
                      : 'Create Automation'}
                </h1>
                <p className="mt-1 text-[13px] text-gray-500 dark:text-gray-400">
                  {isZh
                    ? '配置执行指令、触发周期和结果通知方式。'
                    : 'Configure prompt instructions, schedule cadence, and delivery targets.'}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <SecondaryPillButton
                  type="button"
                  disabled={saving}
                  onClick={() => setView(view === 'edit' && selectedId ? 'detail' : 'list')}
                  className="!h-9 !px-4"
                >
                  {isZh ? '取消' : 'Cancel'}
                </SecondaryPillButton>
                <PrimaryPillButton
                  type="button"
                  disabled={saving || !formName.trim() || !formPrompt.trim() || !cronValid}
                  onClick={() => void handleSaveForm()}
                  className="!h-9 !px-5"
                >
                  {saving && <Loader2 className="size-3.5 animate-spin" />}
                  <span>
                    {view === 'edit'
                      ? isZh
                        ? '保存修改'
                        : 'Save Changes'
                      : isZh
                        ? '创建任务'
                        : 'Create Task'}
                  </span>
                </PrimaryPillButton>
              </div>
            </div>

            {/* 2-Column Full-Page Editor */}
            <div className="grid gap-5 lg:grid-cols-12">
              {/* Left Column: Task Name + Prompt */}
              <div className="space-y-4 lg:col-span-7">
                <div className="rounded-2xl bg-[#f5f6f8] p-5 dark:bg-white/[0.035]">
                  <h2 className="text-[13px] font-medium text-gray-800 dark:text-gray-200">
                    {isZh ? '任务内容' : 'Task Definition'}
                  </h2>

                  <div className="mt-4 space-y-4">
                    <div>
                      <label className="mb-1.5 block text-xs text-gray-500 dark:text-gray-400">
                        {isZh ? '任务名称' : 'Task Name'}
                      </label>
                      <input
                        value={formName}
                        onChange={(e) => setFormName(e.target.value)}
                        placeholder={
                          isZh ? '例如：每日产线异常汇总' : 'e.g., Daily Operations Summary'
                        }
                        className="h-10 w-full rounded-xl bg-white px-3.5 text-[13px] text-gray-900 outline-none transition placeholder:text-gray-400 focus:ring-2 focus:ring-[#0e385f]/20 dark:bg-white/[0.06] dark:text-gray-100 dark:focus:ring-[#2a689e]/35"
                      />
                    </div>

                    <div>
                      <div className="mb-1.5 flex items-center justify-between">
                        <label className="text-xs text-gray-500 dark:text-gray-400">
                          {isZh ? '执行指令（Prompt）' : 'Prompt Instructions'}
                        </label>
                        <span className="text-[11px] tabular-nums text-gray-400">
                          {formPrompt.length} {isZh ? '字' : 'chars'}
                        </span>
                      </div>
                      <textarea
                        rows={12}
                        value={formPrompt}
                        onChange={(e) => setFormPrompt(e.target.value)}
                        placeholder={
                          isZh
                            ? '详细描述每次定时触发时，希望 iBot 执行的任务与输出格式…'
                            : 'Describe what iBot should do and how the response should be formatted each run…'
                        }
                        className="w-full resize-y rounded-xl bg-white p-3.5 text-[13px] leading-relaxed text-gray-900 outline-none transition placeholder:text-gray-400 focus:ring-2 focus:ring-[#0e385f]/20 dark:bg-white/[0.06] dark:text-gray-100 dark:focus:ring-[#2a689e]/35"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Column: Visual Schedule Builder + Execution Settings */}
              <div className="space-y-4 lg:col-span-5">
                {/* Visual Schedule Builder Card */}
                <div className="rounded-2xl bg-[#f5f6f8] p-5 dark:bg-white/[0.035]">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-[13px] font-medium text-gray-800 dark:text-gray-200">
                      {isZh ? '执行计划' : 'Schedule'}
                    </h2>
                    <span className="text-[11px] text-gray-400">
                      {formatCronDetail(currentCron, isZh)}
                    </span>
                  </div>

                  {/* Quick Presets */}
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {SCHEDULE_PRESETS.map((preset) => {
                      const active = currentCron === preset.cron;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => setSchedule(parseCronToState(preset.cron))}
                          className={`rounded-full px-2.5 py-1 text-[11.5px] transition ${
                            active
                              ? 'bg-[#0e385f] font-medium text-white dark:bg-[#2a689e]'
                              : 'bg-white text-gray-600 hover:bg-black/[0.05] hover:text-gray-900 dark:bg-white/[0.06] dark:text-gray-300 dark:hover:bg-white/[0.1]'
                          }`}
                        >
                          {isZh ? preset.labelZh : preset.labelEn}
                        </button>
                      );
                    })}
                  </div>

                  {/* Frequency Tabs */}
                  <div className="mt-4 grid grid-cols-5 gap-1 rounded-xl bg-white p-1 dark:bg-white/[0.05]">
                    {(
                      [
                        { id: 'hourly', zh: '每小时', en: 'Hourly' },
                        { id: 'daily', zh: '每天', en: 'Daily' },
                        { id: 'weekly', zh: '每周', en: 'Weekly' },
                        { id: 'monthly', zh: '每月', en: 'Monthly' },
                        { id: 'custom', zh: '自定义', en: 'Custom' },
                      ] as { id: ScheduleFrequency; zh: string; en: string }[]
                    ).map((freq) => {
                      const active = schedule.frequency === freq.id;
                      return (
                        <button
                          key={freq.id}
                          type="button"
                          onClick={() => updateSchedule({ frequency: freq.id })}
                          className={`h-7 rounded-lg text-[11.5px] transition ${
                            active
                              ? 'bg-[#0e385f] font-medium text-white dark:bg-[#2a689e]'
                              : 'text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100'
                          }`}
                        >
                          {isZh ? freq.zh : freq.en}
                        </button>
                      );
                    })}
                  </div>

                  {/* Frequency-specific controls */}
                  <div className="mt-4 space-y-3">
                    {schedule.frequency === 'hourly' && (
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="mb-1 block text-[11.5px] text-gray-500 dark:text-gray-400">
                            {isZh ? '间隔小时' : 'Every N hours'}
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={23}
                            value={schedule.intervalHours}
                            onChange={(e) =>
                              updateSchedule({
                                intervalHours: Math.max(1, Math.min(23, Number(e.target.value) || 1)),
                              })
                            }
                            className="h-9 w-full rounded-xl bg-white px-3 text-xs text-gray-900 outline-none dark:bg-white/[0.06] dark:text-gray-100"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11.5px] text-gray-500 dark:text-gray-400">
                            {isZh ? '触发分钟' : 'At minute'}
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={59}
                            value={schedule.minute}
                            onChange={(e) =>
                              updateSchedule({
                                minute: Math.max(0, Math.min(59, Number(e.target.value) || 0)),
                              })
                            }
                            className="h-9 w-full rounded-xl bg-white px-3 text-xs text-gray-900 outline-none dark:bg-white/[0.06] dark:text-gray-100"
                          />
                        </div>
                      </div>
                    )}

                    {(schedule.frequency === 'daily' ||
                      schedule.frequency === 'weekly' ||
                      schedule.frequency === 'monthly') && (
                      <div>
                        <label className="mb-1 block text-[11.5px] text-gray-500 dark:text-gray-400">
                          {isZh ? '执行时间' : 'Run Time'}
                        </label>
                        <input
                          type="time"
                          value={timeValue}
                          onChange={(e) => {
                            const [hh, mm] = e.target.value.split(':').map(Number);
                            if (!Number.isNaN(hh) && !Number.isNaN(mm)) {
                              updateSchedule({ hour: hh, minute: mm });
                            }
                          }}
                          className="h-9 w-full rounded-xl bg-white px-3 text-xs text-gray-900 outline-none dark:bg-white/[0.06] dark:text-gray-100"
                        />
                      </div>
                    )}

                    {schedule.frequency === 'weekly' && (
                      <div>
                        <label className="mb-1.5 block text-[11.5px] text-gray-500 dark:text-gray-400">
                          {isZh ? '重复星期' : 'Repeat On'}
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                          {WEEKDAY_OPTIONS.map((day) => {
                            const selected = schedule.weekdays.includes(day.value);
                            return (
                              <button
                                key={day.value}
                                type="button"
                                onClick={() => toggleWeekday(day.value)}
                                className={`h-8 min-w-[44px] rounded-full px-2.5 text-xs font-medium transition ${
                                  selected
                                    ? 'bg-[#0e385f] text-white dark:bg-[#2a689e]'
                                    : 'bg-white text-gray-600 hover:bg-black/[0.05] hover:text-gray-900 dark:bg-white/[0.06] dark:text-gray-300 dark:hover:bg-white/[0.1]'
                                }`}
                              >
                                {isZh ? day.labelZh : day.labelEn}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {schedule.frequency === 'monthly' && (
                      <div>
                        <label className="mb-1 block text-[11.5px] text-gray-500 dark:text-gray-400">
                          {isZh ? '每月日期（1–31）' : 'Day of Month (1–31)'}
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={31}
                          value={schedule.monthDay}
                          onChange={(e) =>
                            updateSchedule({
                              monthDay: Math.max(1, Math.min(31, Number(e.target.value) || 1)),
                            })
                          }
                          className="h-9 w-full rounded-xl bg-white px-3 text-xs text-gray-900 outline-none dark:bg-white/[0.06] dark:text-gray-100"
                        />
                      </div>
                    )}

                    {schedule.frequency === 'custom' && (
                      <div>
                        <label className="mb-1 block text-[11.5px] text-gray-500 dark:text-gray-400">
                          {isZh ? 'Cron 表达式（分 时 日 月 周）' : 'Cron Expression (5 fields)'}
                        </label>
                        <input
                          value={schedule.rawCron}
                          onChange={(e) =>
                            setSchedule((prev) => ({
                              ...prev,
                              frequency: 'custom',
                              rawCron: e.target.value,
                            }))
                          }
                          placeholder="0 9 * * 1-5"
                          className="h-9 w-full rounded-xl bg-white px-3 font-mono text-xs text-gray-900 outline-none dark:bg-white/[0.06] dark:text-gray-100"
                        />
                        {!cronValid && (
                          <p className="mt-1 text-[11px] text-red-500">
                            {isZh
                              ? '请输入标准 5 段 Cron（例如 0 9 * * 1-5）'
                              : 'Enter a valid 5-field cron (e.g. 0 9 * * 1-5)'}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Live Preview Pill */}
                    <div className="flex items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-xs dark:bg-white/[0.06]">
                      <span className="text-gray-400">{isZh ? '计划预览' : 'Summary'}</span>
                      <span className="font-medium text-[#0e385f] dark:text-[#84bdf0]">
                        {formatCronSchedule(currentCron, isZh)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Execution Config Card */}
                <div className="rounded-2xl bg-[#f5f6f8] p-5 dark:bg-white/[0.035]">
                  <h2 className="text-[13px] font-medium text-gray-800 dark:text-gray-200">
                    {isZh ? '运行与通知配置' : 'Execution & Delivery'}
                  </h2>

                  <div className="mt-4 space-y-3.5">
                    <div>
                      <label className="mb-1 block text-xs text-gray-500 dark:text-gray-400">
                        {isZh ? '执行模型' : 'Model'}
                      </label>
                      <PillSelect
                        variant="field"
                        value={formModelId}
                        onChange={setFormModelId}
                        className="!bg-white dark:!bg-white/[0.06]"
                        options={[
                          { value: 'default', label: defaultModelOptionLabel },
                          ...models.map((m) => ({ value: m.id, label: m.name })),
                        ]}
                      />
                      <p className="mt-1 text-[11px] text-gray-400">
                        {isZh
                          ? '选择「默认模型」将自动使用「管理后台 → 设置 → 模型」中配置的全站默认模型（未配置时自动取首个可用模型）。'
                          : 'Default Model uses the site default configured in Admin → Settings → Models (or the first available model).'}
                      </p>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs text-gray-500 dark:text-gray-400">
                        {isZh ? '结果推送频道（可选）' : 'Post to Channel (optional)'}
                      </label>
                      <PillSelect
                        variant="field"
                        value={formChannelId}
                        onChange={setFormChannelId}
                        className="!bg-white dark:!bg-white/[0.06]"
                        options={[
                          { value: '', label: isZh ? '不推送频道' : 'No channel post' },
                          ...channels.map((c) => ({ value: c.id, label: `#${c.name}` })),
                        ]}
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs text-gray-500 dark:text-gray-400">
                        {isZh ? '通知邮箱（可选）' : 'Notify Email (optional)'}
                      </label>
                      <input
                        type="email"
                        value={formNotifyEmail}
                        onChange={(e) => setFormNotifyEmail(e.target.value)}
                        placeholder={isZh ? 'name@company.com' : 'name@company.com'}
                        className="h-9 w-full rounded-xl bg-white px-3 text-xs text-gray-900 outline-none placeholder:text-gray-400 dark:bg-white/[0.06] dark:text-gray-100"
                      />
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <div>
                        <div className="text-xs font-medium text-gray-800 dark:text-gray-200">
                          {isZh ? '启用定时任务' : 'Enable Automation'}
                        </div>
                        <div className="text-[11px] text-gray-400">
                          {isZh
                            ? '保存后按计划自动触发'
                            : 'Automatically trigger on schedule after saving'}
                        </div>
                      </div>
                      <PillSwitch checked={formActive} onChange={setFormActive} />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {view === 'detail' && selectedItem && (
          <div className="mx-auto w-full max-w-4xl px-5 pt-5 pb-12 sm:px-8">
            {/* Detail Hero Header */}
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <h1 className="truncate text-[20px] font-semibold tracking-tight text-gray-900 dark:text-white">
                  {selectedItem.name}
                </h1>
                <span
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                    selectedItem.is_active
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                      : 'bg-[#f5f6f8] text-gray-500 dark:bg-white/[0.07] dark:text-gray-400'
                  }`}
                >
                  <span
                    className={`size-1.5 rounded-full ${
                      selectedItem.is_active ? 'bg-emerald-500' : 'bg-gray-400'
                    }`}
                  />
                  {selectedItem.is_active
                    ? isZh
                      ? '运行中'
                      : 'Active'
                    : isZh
                      ? '已暂停'
                      : 'Paused'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <PrimaryPillButton
                  type="button"
                  disabled={Boolean(runningIds[selectedItem.id])}
                  onClick={() => void handleRunNow(selectedItem)}
                  className="!h-8.5 !px-3.5"
                >
                  {runningIds[selectedItem.id] ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Play className="size-3.5" />
                  )}
                  <span>{isZh ? '立即运行' : 'Run Now'}</span>
                </PrimaryPillButton>

                <SecondaryPillButton
                  type="button"
                  onClick={() => openEditForm(selectedItem)}
                  className="!h-8.5 !px-3.5"
                >
                  <Pencil className="size-3.5" />
                  <span>{isZh ? '编辑' : 'Edit'}</span>
                </SecondaryPillButton>

                <button
                  type="button"
                  title={isZh ? '复制任务' : 'Duplicate'}
                  onClick={() => handleClone(selectedItem)}
                  className="flex size-8.5 items-center justify-center rounded-full bg-[#f5f6f8] text-gray-600 transition hover:bg-black/[0.07] hover:text-gray-900 dark:bg-white/[0.06] dark:text-gray-300 dark:hover:bg-white/[0.1] dark:hover:text-white"
                >
                  <Copy className="size-3.5" />
                </button>

                <button
                  type="button"
                  title={isZh ? '删除任务' : 'Delete'}
                  onClick={() => setDeleteTarget(selectedItem)}
                  className="flex size-8.5 items-center justify-center rounded-full bg-[#f5f6f8] text-gray-500 transition hover:bg-red-50 hover:text-red-600 dark:bg-white/[0.06] dark:text-gray-400 dark:hover:bg-red-500/15 dark:hover:text-red-400"
                >
                  <Trash2 className="size-3.5" />
                </button>

                <div className="inline-flex h-8.5 items-center gap-2 rounded-full bg-[#f5f6f8] pr-1.5 pl-3 dark:bg-white/[0.06]">
                  <span className="text-[11.5px] text-gray-500 dark:text-gray-400">
                    {selectedItem.is_active
                      ? isZh
                        ? '已启用'
                        : 'On'
                      : isZh
                        ? '已暂停'
                        : 'Off'}
                  </span>
                  <PillSwitch
                    checked={selectedItem.is_active}
                    ariaLabel={selectedItem.name}
                    onChange={(next) => void handleToggleActive(selectedItem, next)}
                  />
                </div>
              </div>
            </div>

            {/* Unified 4-Column Metadata Strip */}
            <div className="mb-5 grid grid-cols-2 overflow-hidden rounded-2xl bg-[#f5f6f8] sm:grid-cols-4 sm:divide-x sm:divide-black/[0.05] dark:bg-white/[0.035] dark:sm:divide-white/[0.06]">
              <div className="p-4" title={selectedItem.cron_expr}>
                <div className="flex items-center gap-1.5 text-[11px] text-gray-400">
                  <Clock className="size-3 text-[#0e385f] dark:text-[#84bdf0]" />
                  <span>{isZh ? '执行计划' : 'Schedule'}</span>
                </div>
                <div className="mt-1.5 truncate text-[13.5px] font-medium text-gray-900 dark:text-gray-100">
                  {formatCronSchedule(selectedItem.cron_expr, isZh)}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-gray-400">
                  {formatCronDetail(selectedItem.cron_expr, isZh)}
                </div>
              </div>

              <div className="p-4">
                <div className="flex items-center gap-1.5 text-[11px] text-gray-400">
                  <History className="size-3 text-[#0e385f] dark:text-[#84bdf0]" />
                  <span>{isZh ? '上次运行' : 'Last Run'}</span>
                </div>
                <div className="mt-1.5 truncate text-[13.5px] font-medium text-gray-900 dark:text-gray-100">
                  {formatRelativeOrDate(selectedItem.last_run_at, isZh)}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-gray-400">
                  {formatFullTimestamp(selectedItem.last_run_at, isZh)}
                </div>
              </div>

              <div className="p-4">
                <div className="flex items-center gap-1.5 text-[11px] text-gray-400">
                  <Sparkles className="size-3 text-[#0e385f] dark:text-[#84bdf0]" />
                  <span>{isZh ? '执行模型' : 'Model'}</span>
                </div>
                <div className="mt-1.5 truncate text-[13.5px] font-medium text-gray-900 dark:text-gray-100">
                  {resolveModelName(selectedItem.model_id)}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-gray-400">
                  {!selectedItem.model_id || selectedItem.model_id === 'default'
                    ? isZh
                      ? '跟随全站默认配置'
                      : 'Site default model'
                    : isZh
                      ? '指定模型'
                      : 'Pinned model'}
                </div>
              </div>

              <div className="p-4">
                <div className="flex items-center gap-1.5 text-[11px] text-gray-400">
                  <Mail className="size-3 text-[#0e385f] dark:text-[#84bdf0]" />
                  <span>{isZh ? '通知目标' : 'Delivery'}</span>
                </div>
                <div className="mt-1.5 truncate text-[13.5px] font-medium text-gray-900 dark:text-gray-100">
                  {resolveChannelName(selectedItem.notify_channel_id) ||
                    selectedItem.notify_email ||
                    (isZh ? '仅站内记录' : 'In-app only')}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-gray-400">
                  {resolveChannelName(selectedItem.notify_channel_id) && selectedItem.notify_email
                    ? selectedItem.notify_email
                    : resolveChannelName(selectedItem.notify_channel_id)
                      ? isZh
                        ? '自动推送至频道'
                        : 'Posts to channel'
                      : selectedItem.notify_email
                        ? isZh
                          ? '结果发送邮件'
                          : 'Sends email digest'
                        : isZh
                          ? '完成后写入运行历史'
                          : 'Saved to run history'}
                </div>
              </div>
            </div>

            {/* Balanced Full-Width Stacked Sections: Prompt + Execution History */}
            <div className="space-y-5">
              {/* Prompt Card */}
              <div className="rounded-2xl bg-[#f5f6f8] p-5 dark:bg-white/[0.035]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[13px] font-medium text-gray-800 dark:text-gray-200">
                    <FileText className="size-3.5 text-[#0e385f] dark:text-[#84bdf0]" />
                    <span>{isZh ? '执行指令' : 'Prompt Instructions'}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleCopyPrompt(selectedItem.prompt || '')}
                      className="inline-flex h-7 items-center gap-1 rounded-full bg-white px-2.5 text-[11px] text-gray-600 transition hover:text-gray-900 dark:bg-white/[0.07] dark:text-gray-300 dark:hover:text-white"
                    >
                      {copiedPrompt ? (
                        <Check className="size-3 text-emerald-600" />
                      ) : (
                        <Copy className="size-3" />
                      )}
                      <span>
                        {copiedPrompt ? (isZh ? '已复制' : 'Copied') : isZh ? '复制' : 'Copy'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditForm(selectedItem)}
                      className="inline-flex h-7 items-center gap-1 rounded-full bg-white px-2.5 text-[11px] text-gray-600 transition hover:text-gray-900 dark:bg-white/[0.07] dark:text-gray-300 dark:hover:text-white"
                    >
                      <Pencil className="size-3" />
                      <span>{isZh ? '编辑' : 'Edit'}</span>
                    </button>
                  </div>
                </div>
                <div className="mt-3 max-h-52 overflow-y-auto whitespace-pre-wrap rounded-xl bg-white px-4 py-3 text-[13px] leading-relaxed text-gray-700 dark:bg-white/[0.05] dark:text-gray-200">
                  {selectedItem.prompt || (isZh ? '（无指令内容）' : '(No prompt)')}
                </div>
              </div>

              {/* Execution History Card */}
              <div className="rounded-2xl bg-[#f5f6f8] p-5 dark:bg-white/[0.035]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[13px] font-medium text-gray-800 dark:text-gray-200">
                    <History className="size-3.5 text-[#0e385f] dark:text-[#84bdf0]" />
                    <span>{isZh ? '执行历史' : 'Execution History'}</span>
                    <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-normal tabular-nums text-gray-500 dark:bg-white/[0.07] dark:text-gray-400">
                      {detailRuns.length}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={runsLoading}
                    onClick={() => void loadRunsFor(selectedItem.id)}
                    className="inline-flex h-7 items-center gap-1 rounded-full bg-white px-2.5 text-[11px] text-gray-600 transition hover:text-gray-900 disabled:opacity-50 dark:bg-white/[0.07] dark:text-gray-300 dark:hover:text-white"
                  >
                    <RefreshCw className={`size-3 ${runsLoading ? 'animate-spin' : ''}`} />
                    <span>{isZh ? '刷新' : 'Refresh'}</span>
                  </button>
                </div>

                <div className="mt-3 space-y-3">
                  {runsLoading ? (
                    <div className="flex items-center justify-center py-12 text-xs text-gray-400">
                      <Loader2 className="mr-2 size-3.5 animate-spin" />
                      <span>{isZh ? '加载历史记录…' : 'Loading runs…'}</span>
                    </div>
                  ) : detailRuns.length === 0 ? (
                    <div className="rounded-xl bg-white py-12 text-center text-xs text-gray-400 dark:bg-white/[0.04]">
                      {isZh
                        ? '暂无执行记录，可点击上方「立即运行」进行测试。'
                        : 'No runs recorded yet. Click "Run Now" above to test.'}
                    </div>
                  ) : (
                    detailRuns.map((run) => {
                      const isFailed =
                        run.status === 'failed' || run.status === 'error' || Boolean(run.error);
                      const durationSec =
                        run.finished_at && run.started_at
                          ? Math.max(0, Math.round(run.finished_at - run.started_at))
                          : null;
                      const rawOutput = run.error || run.output || '';
                      return (
                        <div
                          key={run.id}
                          className="rounded-xl bg-white p-4 dark:bg-white/[0.05]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 text-[11.5px]">
                            <div className="flex items-center gap-2">
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-medium ${
                                  isFailed
                                    ? 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-300'
                                    : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                                }`}
                              >
                                {isFailed ? (
                                  <XCircle className="size-3" />
                                ) : (
                                  <CheckCircle2 className="size-3" />
                                )}
                                <span>{formatRunStatusLabel(run.status, Boolean(run.error))}</span>
                              </span>
                              {durationSec !== null && (
                                <span className="text-gray-400 tabular-nums">
                                  {isZh ? `耗时 ${durationSec} 秒` : `${durationSec}s`}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-2 text-gray-400">
                              <span className="tabular-nums">
                                {formatFullTimestamp(run.started_at, isZh)}
                              </span>
                              {rawOutput && (
                                <button
                                  type="button"
                                  onClick={() => void handleCopyRunOutput(run.id, rawOutput)}
                                  title={isZh ? '复制输出' : 'Copy output'}
                                  className="inline-flex size-6 items-center justify-center rounded-full text-gray-400 transition hover:bg-black/[0.05] hover:text-gray-700 dark:hover:bg-white/[0.08] dark:hover:text-gray-200"
                                >
                                  {copiedRunId === run.id ? (
                                    <Check className="size-3 text-emerald-600" />
                                  ) : (
                                    <Copy className="size-3" />
                                  )}
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="max-h-72 overflow-y-auto border-t border-black/[0.045] pt-3 dark:border-white/[0.06]">
                            {run.error ? (
                              <div className="whitespace-pre-wrap text-xs leading-relaxed text-red-600 dark:text-red-300">
                                {run.error}
                              </div>
                            ) : run.output ? (
                              <div className="text-[13px] [&_.markdown-prose]:text-[13px] [&_.markdown-prose]:leading-relaxed">
                                <MarkdownContent content={run.output} />
                              </div>
                            ) : (
                              <div className="text-xs text-gray-400">
                                {isZh ? '（无输出内容）' : '(empty output)'}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        isZh={isZh}
        loading={deleting}
        title={isZh ? '删除定时任务' : 'Delete Automation'}
        description={
          deleteTarget
            ? isZh
              ? `确定要删除「${deleteTarget.name}」吗？删除后将停止后续计划执行。`
              : `Delete "${deleteTarget.name}"? Scheduled runs will stop permanently.`
            : ''
        }
        confirmLabel={isZh ? '删除' : 'Delete'}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
