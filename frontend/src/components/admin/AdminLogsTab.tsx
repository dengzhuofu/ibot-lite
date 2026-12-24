import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  api,
  type UnifiedLogCategory,
  type UnifiedLogItem,
} from '@/api/client';
import { Modal } from '@/components/ui/Modal';
import {
  PillSelect,
  PrimaryPillButton,
  SecondaryPillButton,
} from '@/components/ui/SettingPrimitives';

const CATEGORY_ITEMS: { id: UnifiedLogCategory; zh: string; en: string }[] = [
  { id: 'all', zh: '全部日志', en: 'All Logs' },
  { id: 'auth', zh: '登录认证', en: 'Login & Auth' },
  { id: 'create', zh: '创建', en: 'Create' },
  { id: 'update', zh: '更新', en: 'Update' },
  { id: 'delete', zh: '删除', en: 'Delete' },
  { id: 'import_export', zh: '导入导出', en: 'Import & Export' },
  { id: 'system', zh: '系统与安全', en: 'System & Security' },
];

const MODULE_LABELS: Record<string, { zh: string; en: string }> = {
  auth: { zh: '认证', en: 'Auth' },
  users: { zh: '用户', en: 'Users' },
  groups: { zh: '分组', en: 'Groups' },
  chats: { zh: '对话', en: 'Chats' },
  files: { zh: '文件', en: 'Files' },
  knowledge: { zh: '知识库', en: 'Knowledge' },
  models: { zh: '智能体', en: 'Models' },
  prompts: { zh: '提示词', en: 'Prompts' },
  tools: { zh: '工具', en: 'Tools' },
  skills: { zh: '技能', en: 'Skills' },
  terms: { zh: 'AI 须知', en: 'AI Notice' },
  settings: { zh: '系统设置', en: 'Settings' },
  logs: { zh: '日志', en: 'Logs' },
  other: { zh: '其他', en: 'Other' },
};

function formatTime(ts: number): string {
  if (!ts) return '-';
  const d = new Date(ts * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function getTimeRangeStart(range: string): number | undefined {
  const now = Math.floor(Date.now() / 1000);
  if (range === 'today') {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return Math.floor(start.getTime() / 1000);
  }
  if (range === '7d') return now - 7 * 86400;
  if (range === '30d') return now - 30 * 86400;
  return undefined;
}

function categoryBadgeClass(cat: string): string {
  switch (cat) {
    case 'auth':
      return 'bg-[#0e385f]/[0.08] text-[#0e385f] dark:bg-[#2a689e]/20 dark:text-[#84bdf0]';
    case 'delete':
      return 'bg-rose-500/[0.09] text-rose-700 dark:text-rose-300';
    case 'create':
      return 'bg-emerald-500/[0.09] text-emerald-700 dark:text-emerald-300';
    default:
      return 'bg-black/[0.045] text-gray-600 dark:bg-white/[0.07] dark:text-gray-300';
  }
}

function authMethodLabel(method: string, isZh: boolean): string {
  const lower = method.toLowerCase();
  if (lower.startsWith('sso')) return isZh ? 'SSO 登录' : 'SSO Login';
  if (lower === 'local' || lower === 'password') return isZh ? '密码登录' : 'Password Login';
  if (lower.includes('mfa')) return isZh ? 'MFA 验证' : 'MFA Verify';
  return method;
}

export function AdminLogsTab({ isZh }: { isZh: boolean }) {
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [category, setCategory] = useState<UnifiedLogCategory>('all');
  const [moduleFilter, setModuleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [timeRange, setTimeRange] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const [total, setTotal] = useState(0);
  const [logs, setLogs] = useState<UnifiedLogItem[]>([]);
  const [statsTotal, setStatsTotal] = useState(0);
  const [catCounts, setCatCounts] = useState<Record<string, number>>({});
  const [availableModules, setAvailableModules] = useState<string[]>([]);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [activeLog, setActiveLog] = useState<UnifiedLogItem | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [copiedPayload, setCopiedPayload] = useState(false);

  const debounceRef = useRef<number | null>(null);

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listUnifiedLogs({
        category,
        module: moduleFilter,
        status: statusFilter,
        q: searchQuery,
        start_time: getTimeRangeStart(timeRange),
        page,
        limit: perPage,
      });
      setLogs(res.items || []);
      setTotal(res.total || 0);
      setStatsTotal(res.stats?.total || 0);
      setCatCounts(res.stats?.categories || {});
      setAvailableModules(res.stats?.modules || []);
      setSelectedIds(new Set());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [category, moduleFilter, statusFilter, searchQuery, timeRange, page, perPage]);

  useEffect(() => {
    void fetchLogs();
  }, [fetchLogs]);

  const handleSearchChange = (val: string) => {
    setSearchInput(val);
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      setPage(1);
      setSearchQuery(val.trim());
    }, 280);
  };

  const catLabel = (id: string) => {
    const found = CATEGORY_ITEMS.find((c) => c.id === id);
    return found ? (isZh ? found.zh : found.en) : id;
  };

  const modLabel = (mod: string) => {
    const found = MODULE_LABELS[mod];
    return found ? (isZh ? found.zh : found.en) : mod;
  };

  const moduleOptions = useMemo(() => {
    const allMods = Array.from(new Set([...Object.keys(MODULE_LABELS), ...availableModules]));
    return [
      { value: 'all', label: isZh ? '全部模块' : 'All Modules' },
      ...allMods.map((m) => ({ value: m, label: modLabel(m) })),
    ];
  }, [availableModules, isZh]);

  const allSelected = logs.length > 0 && logs.every((l) => selectedIds.has(l.id));
  const selectedCount = selectedIds.size;
  const totalPages = Math.max(1, Math.ceil(total / perPage));

  const toggleAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(logs.map((l) => l.id)));
    }
  };

  const toggleRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await api.exportUnifiedLogsCsv({
        ids: selectedCount > 0 ? Array.from(selectedIds) : undefined,
        category,
        module: moduleFilter,
        status: statusFilter,
        q: searchQuery,
        start_time: getTimeRangeStart(timeRange),
      });
      toast.success(
        selectedCount > 0
          ? isZh
            ? `已导出选中的 ${selectedCount} 条日志`
            : `Exported ${selectedCount} selected logs`
          : isZh
            ? '已导出当前筛选的日志 CSV'
            : 'Exported filtered logs CSV'
      );
      setSelectedIds(new Set());
      void fetchLogs();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  const handleDeleteSelected = async () => {
    if (deleting || selectedCount === 0) return;
    setDeleting(true);
    try {
      const res = await api.deleteUnifiedLogs(Array.from(selectedIds));
      toast.success(
        isZh ? `已永久删除 ${res.deleted} 条日志` : `Deleted ${res.deleted} log entries`
      );
      setConfirmDeleteOpen(false);
      setSelectedIds(new Set());
      void fetchLogs();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setDeleting(false);
    }
  };

  const formattedDetail = useMemo(() => {
    if (!activeLog?.detail || Object.keys(activeLog.detail).length === 0) return '';
    return JSON.stringify(activeLog.detail, null, 2);
  }, [activeLog]);

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5 lg:flex-row">
      {/* Left Category Navigation Rail */}
      <aside className="flex flex-row gap-1.5 overflow-x-auto lg:w-44 lg:shrink-0 lg:flex-col">
        {CATEGORY_ITEMS.map((cat) => {
          const count = cat.id === 'all' ? statsTotal : catCounts[cat.id] ?? 0;
          const active = category === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => {
                setCategory(cat.id);
                setPage(1);
              }}
              className={`flex min-w-fit items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[13px] transition ${
                active
                  ? 'bg-[#0e385f]/[0.09] font-medium text-[#0e385f] dark:bg-[#2a689e]/20 dark:text-[#84bdf0]'
                  : 'text-gray-500 hover:bg-black/[0.035] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.05] dark:hover:text-white'
              }`}
            >
              <span className="truncate">{isZh ? cat.zh : cat.en}</span>
              <span className="text-xs tabular-nums opacity-70">{count.toLocaleString()}</span>
            </button>
          );
        })}
      </aside>

      {/* Right Audit Console */}
      <div className="min-w-0 flex-1 space-y-4">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex h-8 w-full items-center gap-2 rounded-full bg-black/[0.045] px-3 sm:w-56 dark:bg-white/[0.07]">
              <Search className="size-3.5 shrink-0 text-gray-400" />
              <input
                value={searchInput}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder={isZh ? '搜索用户、操作、目标、IP...' : 'Search user, action, IP...'}
                className="w-full bg-transparent text-xs outline-none placeholder:text-gray-400"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => handleSearchChange('')}
                  className="text-gray-400 hover:text-gray-700"
                >
                  <X className="size-3" />
                </button>
              )}
            </div>

            <PillSelect
              variant="compact"
              value={moduleFilter}
              options={moduleOptions}
              onChange={(v) => {
                setModuleFilter(v);
                setPage(1);
              }}
            />
            <PillSelect
              variant="compact"
              value={statusFilter}
              options={[
                { value: 'all', label: isZh ? '全部状态' : 'All Statuses' },
                { value: 'success', label: isZh ? '成功' : 'Success' },
                { value: 'failure', label: isZh ? '失败' : 'Failed' },
              ]}
              onChange={(v) => {
                setStatusFilter(v);
                setPage(1);
              }}
            />
            <PillSelect
              variant="compact"
              value={timeRange}
              options={[
                { value: 'all', label: isZh ? '全部时间' : 'All Time' },
                { value: 'today', label: isZh ? '今天' : 'Today' },
                { value: '7d', label: isZh ? '近 7 天' : 'Last 7 Days' },
                { value: '30d', label: isZh ? '近 30 天' : 'Last 30 Days' },
              ]}
              onChange={(v) => {
                setTimeRange(v);
                setPage(1);
              }}
            />
          </div>

          <div className="flex items-center gap-1.5">
            {selectedCount > 0 && (
              <>
                <span className="text-xs tabular-nums text-gray-500">
                  {isZh ? `已选 ${selectedCount} 条` : `${selectedCount} selected`}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="mr-1 text-xs text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                >
                  {isZh ? '清空' : 'Clear'}
                </button>
              </>
            )}

            <button
              type="button"
              disabled={loading}
              onClick={() => void fetchLogs()}
              title={isZh ? '刷新' : 'Refresh'}
              className="inline-flex size-8 items-center justify-center rounded-lg text-gray-500 transition hover:bg-black/[0.05] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.07]"
            >
              <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              disabled={selectedCount === 0 || deleting}
              onClick={() => setConfirmDeleteOpen(true)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs transition disabled:cursor-not-allowed disabled:opacity-40 ${
                selectedCount > 0
                  ? 'bg-rose-500/10 text-rose-600 hover:bg-rose-500/15 dark:text-rose-400'
                  : 'bg-black/[0.045] text-gray-500 dark:bg-white/[0.07]'
              }`}
            >
              <Trash2 className="size-3.5" />
              <span>
                {selectedCount > 0
                  ? isZh
                    ? `删除 (${selectedCount})`
                    : `Delete (${selectedCount})`
                  : isZh
                    ? '删除'
                    : 'Delete'}
              </span>
            </button>

            <PrimaryPillButton
              type="button"
              disabled={exporting || total === 0}
              onClick={() => void handleExport()}
            >
              <Download className="size-3.5" />
              <span>
                {exporting
                  ? isZh
                    ? '导出中...'
                    : 'Exporting...'
                  : selectedCount > 0
                    ? isZh
                      ? `导出 (${selectedCount})`
                      : `Export (${selectedCount})`
                    : isZh
                      ? '导出 CSV'
                      : 'Export CSV'}
              </span>
            </PrimaryPillButton>
          </div>
        </div>

        {/* Clean Borderless Table */}
        {loading && logs.length === 0 ? (
          <div className="py-16 text-center text-xs text-gray-400">
            {isZh ? '正在加载日志...' : 'Loading logs...'}
          </div>
        ) : logs.length === 0 ? (
          <div className="rounded-2xl bg-black/[0.025] py-16 text-center text-xs text-gray-500 dark:bg-white/[0.03] dark:text-gray-400">
            {isZh ? '暂无符合条件的审计日志' : 'No audit logs found'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-black/[0.06] text-[11.5px] font-medium text-gray-400 dark:border-white/[0.07] dark:text-gray-500">
                  <th className="w-9 py-2.5 pr-2 pl-2">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={allSelected ? true : selectedCount > 0 ? 'mixed' : false}
                      aria-label={isZh ? '全选当前页' : 'Select all'}
                      onClick={toggleAll}
                      className={`flex size-4 cursor-pointer items-center justify-center rounded-full border transition-colors ${
                        allSelected || selectedCount > 0
                          ? 'border-[#0e385f] bg-[#0e385f] text-white dark:border-[#5ca4e6] dark:bg-[#5ca4e6] dark:text-gray-950'
                          : 'border-gray-300 bg-transparent hover:border-gray-400 dark:border-gray-600 dark:hover:border-gray-500'
                      }`}
                    >
                      {allSelected ? (
                        <Check className="size-2.5" strokeWidth={3} />
                      ) : selectedCount > 0 ? (
                        <span className="h-[1.5px] w-2 rounded-full bg-current" />
                      ) : null}
                    </button>
                  </th>
                  <th className="py-2.5 pr-3 pl-1 whitespace-nowrap">{isZh ? '操作人' : 'Operator'}</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">{isZh ? '分类 / 模块' : 'Category'}</th>
                  <th className="px-3 py-2.5">{isZh ? '操作摘要' : 'Action'}</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">{isZh ? '状态' : 'Status'}</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">{isZh ? 'IP 地址' : 'IP'}</th>
                  <th className="py-2.5 pr-2 pl-3 text-right whitespace-nowrap">
                    {isZh ? '时间' : 'Time'}
                  </th>
                </tr>
              </thead>
              <tbody className="text-[13px] text-gray-800 dark:text-gray-200">
                {logs.map((item) => {
                  const checked = selectedIds.has(item.id);
                  return (
                    <tr
                      key={item.id}
                      onClick={() => setActiveLog(item)}
                      className={`cursor-pointer border-b border-black/[0.05] transition-[background-color] duration-150 last:border-b-0 dark:border-white/[0.06] ${
                        checked
                          ? 'bg-[#0e385f]/[0.045] dark:bg-[#2a689e]/15'
                          : 'hover:bg-black/[0.025] dark:hover:bg-white/[0.03]'
                      }`}
                    >
                      <td
                        className="w-9 py-3 pr-2 pl-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          aria-label={isZh ? '选择此日志' : 'Select log'}
                          onClick={() => toggleRow(item.id)}
                          className={`flex size-4 cursor-pointer items-center justify-center rounded-full border transition-colors ${
                            checked
                              ? 'border-[#0e385f] bg-[#0e385f] text-white dark:border-[#5ca4e6] dark:bg-[#5ca4e6] dark:text-gray-950'
                              : 'border-gray-300 bg-transparent hover:border-gray-400 dark:border-gray-600 dark:hover:border-gray-500'
                          }`}
                        >
                          {checked && <Check className="size-2.5" strokeWidth={3} />}
                        </button>
                      </td>
                      <td className="max-w-[175px] py-3 pr-3 pl-1">
                        <div className="truncate font-medium text-gray-900 dark:text-gray-100">
                          {item.user_name}
                        </div>
                        {item.user_email && (
                          <div className="truncate text-[11px] text-gray-500">
                            {item.user_email}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium ${categoryBadgeClass(
                              item.category
                            )}`}
                          >
                            {catLabel(item.category)}
                          </span>
                          <span className="text-xs text-gray-500">{modLabel(item.module)}</span>
                        </div>
                      </td>
                      <td className="max-w-[260px] px-3 py-3">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-gray-900 dark:text-gray-100">
                            {item.summary}
                          </span>
                          {item.auth_method && (
                            <span className="shrink-0 rounded-md bg-black/[0.045] px-1.5 py-0.5 text-[10.5px] text-gray-600 dark:bg-white/[0.08] dark:text-gray-300">
                              {authMethodLabel(item.auth_method, isZh)}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[11px] text-gray-400">
                          {item.action}
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs ${
                            item.status === 'success'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          <span
                            className={`size-1.5 rounded-full ${
                              item.status === 'success' ? 'bg-emerald-500' : 'bg-rose-500'
                            }`}
                          />
                          {item.status === 'success'
                            ? isZh
                              ? '成功'
                              : 'Success'
                            : isZh
                              ? '失败'
                              : 'Failed'}
                        </span>
                      </td>
                      <td className="px-3 py-3 font-mono text-xs tabular-nums whitespace-nowrap text-gray-500">
                        {item.ip_address || '-'}
                      </td>
                      <td className="py-3 pr-2 pl-3 text-right text-xs tabular-nums whitespace-nowrap text-gray-500 dark:text-gray-400">
                        {formatTime(item.created_at)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Bar */}
        {total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-gray-500">
            <div className="flex items-center gap-2 tabular-nums">
              <span>{isZh ? `共 ${total.toLocaleString()} 条记录` : `Total ${total.toLocaleString()} records`}</span>
              <PillSelect
                variant="compact"
                value={String(perPage)}
                options={[
                  { value: '10', label: isZh ? '10 条/页' : '10 / page' },
                  { value: '20', label: isZh ? '20 条/页' : '20 / page' },
                  { value: '50', label: isZh ? '50 条/页' : '50 / page' },
                ]}
                onChange={(v) => {
                  setPerPage(Number(v) || 10);
                  setPage(1);
                }}
              />
            </div>

            <div className="flex items-center gap-1.5 tabular-nums">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="flex size-7 items-center justify-center rounded-lg bg-black/[0.04] text-gray-600 transition hover:bg-black/[0.08] disabled:opacity-40 dark:bg-white/[0.06] dark:text-gray-300"
              >
                <ChevronLeft className="size-3.5" />
              </button>
              <span className="px-2">
                {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="flex size-7 items-center justify-center rounded-lg bg-black/[0.04] text-gray-600 transition hover:bg-black/[0.08] disabled:opacity-40 dark:bg-white/[0.06] dark:text-gray-300"
              >
                <ChevronRight className="size-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Log Detail Modal */}
      <Modal
        open={Boolean(activeLog)}
        onClose={() => setActiveLog(null)}
        title={activeLog?.summary || (isZh ? '日志详情' : 'Log Details')}
        maxWidthClass="max-w-xl"
      >
        {activeLog && (
          <div className="space-y-4 py-1 text-[13px]">
            <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
              <span
                className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                  activeLog.status === 'success'
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                }`}
              >
                <span
                  className={`size-1.5 rounded-full ${
                    activeLog.status === 'success' ? 'bg-emerald-500' : 'bg-rose-500'
                  }`}
                />
                {activeLog.status === 'success' ? (isZh ? '成功' : 'Success') : isZh ? '失败' : 'Failed'}
                {' · '}
                {activeLog.status_code}
              </span>
              <span className="tabular-nums">{formatTime(activeLog.created_at)}</span>
              <span className="font-mono text-[11px]">{activeLog.action}</span>
            </div>

            <div className="grid grid-cols-1 gap-3.5 rounded-xl bg-black/[0.03] p-4 sm:grid-cols-2 dark:bg-white/[0.04]">
              <div>
                <div className="mb-0.5 text-[11px] text-gray-400">{isZh ? '操作人' : 'Operator'}</div>
                <div className="font-medium text-gray-900 dark:text-white">
                  {activeLog.user_name}
                  {activeLog.user_role && (
                    <span className="ml-1.5 rounded bg-black/[0.06] px-1.5 py-0.5 text-[10px] font-normal text-gray-600 dark:bg-white/[0.1] dark:text-gray-300">
                      {activeLog.user_role}
                    </span>
                  )}
                </div>
                {activeLog.user_email && (
                  <div className="text-xs text-gray-500">{activeLog.user_email}</div>
                )}
              </div>
              <div>
                <div className="mb-0.5 text-[11px] text-gray-400">{isZh ? '分类 / 模块' : 'Category / Module'}</div>
                <div className="text-gray-900 dark:text-gray-100">
                  {catLabel(activeLog.category)} · {modLabel(activeLog.module)}
                </div>
              </div>
              <div>
                <div className="mb-0.5 text-[11px] text-gray-400">{isZh ? 'IP 地址' : 'IP Address'}</div>
                <div className="font-mono text-xs tabular-nums text-gray-800 dark:text-gray-200">
                  {activeLog.ip_address || '-'}
                </div>
              </div>
              {activeLog.auth_method && (
                <div>
                  <div className="mb-0.5 text-[11px] text-gray-400">{isZh ? '认证方式' : 'Auth Method'}</div>
                  <div className="text-gray-900 dark:text-gray-100">
                    {authMethodLabel(activeLog.auth_method, isZh)}
                  </div>
                </div>
              )}
              {(activeLog.target_type || activeLog.target_id) && (
                <div className="sm:col-span-2">
                  <div className="mb-0.5 text-[11px] text-gray-400">{isZh ? '目标对象' : 'Target'}</div>
                  <div className="font-mono text-xs break-all text-gray-700 dark:text-gray-300">
                    {[activeLog.target_type, activeLog.target_id].filter(Boolean).join(' · ')}
                  </div>
                </div>
              )}
              {activeLog.user_agent && (
                <div className="sm:col-span-2">
                  <div className="mb-0.5 text-[11px] text-gray-400">User-Agent</div>
                  <div className="text-xs break-all text-gray-600 dark:text-gray-400">
                    {activeLog.user_agent}
                  </div>
                </div>
              )}
            </div>

            {formattedDetail && (
              <div className="rounded-xl bg-black/[0.03] p-3.5 dark:bg-white/[0.04]">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-medium text-gray-500">
                    {isZh ? '详情载荷 (JSON)' : 'Detail Payload'}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(formattedDetail);
                      setCopiedPayload(true);
                      setTimeout(() => setCopiedPayload(false), 1500);
                    }}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-gray-500 hover:bg-black/[0.06] hover:text-gray-900 dark:hover:bg-white/[0.08]"
                  >
                    {copiedPayload ? <Check className="size-3 text-emerald-500" /> : <Copy className="size-3" />}
                    <span>{copiedPayload ? (isZh ? '已复制' : 'Copied') : isZh ? '复制' : 'Copy'}</span>
                  </button>
                </div>
                <pre className="max-h-56 overflow-auto font-mono text-[11.5px] leading-relaxed text-gray-700 dark:text-gray-300">
                  {formattedDetail}
                </pre>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Confirm Delete Logs Modal */}
      <Modal
        open={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        title={isZh ? '确认删除选中日志' : 'Delete Selected Logs'}
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-4 py-1 text-xs text-gray-600 dark:text-gray-300">
          <p>
            {isZh
              ? `确定永久删除选中的 ${selectedCount} 条审计日志吗？此操作不可撤销。`
              : `Permanently delete ${selectedCount} selected log entries? This cannot be undone.`}
          </p>
          <div className="flex justify-end gap-2">
            <SecondaryPillButton type="button" onClick={() => setConfirmDeleteOpen(false)}>
              {isZh ? '取消' : 'Cancel'}
            </SecondaryPillButton>
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleDeleteSelected()}
              className="inline-flex h-8 items-center rounded-full bg-rose-600 px-4 text-xs font-medium text-white transition hover:bg-rose-700 disabled:opacity-50"
            >
              {deleting ? (isZh ? '删除中...' : 'Deleting...') : isZh ? '确认删除' : 'Delete'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
