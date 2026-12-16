import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { notifyUpdated } from '@/utils/notify';
import {
  api,
  type MemoryItem,
  type PersonalUsageOverview,
  type SessionItem,
  type UsageHeatmapEntry,
} from '@/api/client';
import {
  PillSwitch,
  PrimaryPillButton,
  SecondaryPillButton,
  SettingRow,
  SettingSection,
} from '@/components/ui/SettingPrimitives';
import { ConfirmDialog } from '@/components/workspace/ConfirmDialog';
import { useAuthStore } from '@/stores/auth';
import { useChatStore } from '@/stores/chat';
import { DEFAULT_SHORTCUTS, useUiStore } from '@/stores/ui';

/* ============================================================================
 * 1. Personalization (Memories with enable switch, search, edit, clear all)
 * ========================================================================== */
export function PersonalPersonalizationTab() {
  const { uiPrefs, updateUiPrefs, locale } = useUiStore();
  const isZh = locale === 'zh-CN';
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [newMemory, setNewMemory] = useState('');
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  const memoriesEnabled = uiPrefs.memoriesEnabled !== false;

  useEffect(() => {
    api.listMemories().then(setMemories).catch(() => {});
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? memories.filter((m) => m.content.toLowerCase().includes(q)) : memories;
  }, [memories, search]);

  return (
    <div className="space-y-5">
      <SettingSection title={isZh ? '记忆功能' : 'Memory'}>
        <SettingRow
          label={isZh ? '启用对话记忆' : 'Enable Memory'}
          description={
            isZh
              ? '允许 iBot 记住您的工作背景与偏好，并在新对话中自动参考'
              : 'Allow iBot to remember preferences and facts across conversations'
          }
        >
          <PillSwitch
            checked={memoriesEnabled}
            onChange={(v) => updateUiPrefs({ memoriesEnabled: v })}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection
        title={isZh ? `已保存记忆 (${memories.length})` : `Saved Memories (${memories.length})`}
      >
        <div className="space-y-2.5 p-4">
          <div className="flex items-center gap-2">
            <input
              value={newMemory}
              onChange={(e) => setNewMemory(e.target.value)}
              placeholder={
                isZh
                  ? '添加一条记忆（如：输出周报时始终使用要点列表）'
                  : 'Add a memory (e.g. Always reply concisely with bullets)'
              }
              className="h-9 flex-1 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-[13px] outline-none"
            />
            <PrimaryPillButton
              type="button"
              onClick={async () => {
                if (!newMemory.trim()) return;
                const item = await api.createMemory(newMemory.trim());
                setMemories((p) => [item, ...p]);
                setNewMemory('');
                toast.success(isZh ? '已添加记忆' : 'Memory added');
              }}
            >
              <Plus className="size-3.5" />
              <span>{isZh ? '添加' : 'Add'}</span>
            </PrimaryPillButton>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex h-8 flex-1 items-center gap-2 rounded-full bg-black/[0.045] px-3 dark:bg-white/[0.06]">
              <Search className="size-3.5 text-gray-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={isZh ? '搜索记忆...' : 'Search memories...'}
                className="w-full bg-transparent text-xs outline-none"
              />
            </div>
            {memories.length > 0 && (
              <button
                type="button"
                onClick={() => setClearConfirmOpen(true)}
                className="inline-flex h-8 items-center gap-1 rounded-full bg-red-500/10 px-3 text-xs text-red-600 hover:bg-red-500/15 dark:text-red-400"
              >
                <Trash2 className="size-3" />
                <span>{isZh ? '清空全部' : 'Clear All'}</span>
              </button>
            )}
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-gray-400">
            {isZh ? '暂无匹配记忆' : 'No stored memories'}
          </div>
        ) : (
          filtered.map((m) => (
            <div
              key={m.id}
              className="flex items-center justify-between gap-3 px-4 py-3 text-[13px]"
            >
              {editingId === m.id ? (
                <div className="flex flex-1 items-center gap-2">
                  <input
                    value={editingText}
                    onChange={(e) => setEditingText(e.target.value)}
                    className="h-8 flex-1 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!editingText.trim()) return;
                      const updated = await api.updateMemory(m.id, editingText.trim(), m.category);
                      setMemories((p) => p.map((x) => (x.id === m.id ? updated : x)));
                      setEditingId(null);
                      toast.success(isZh ? '记忆已更新' : 'Memory updated');
                    }}
                    className="rounded-lg p-1.5 text-emerald-600 hover:bg-emerald-50"
                  >
                    <Check className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingId(null)}
                    className="rounded-lg p-1.5 text-gray-400 hover:bg-black/[0.05]"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              ) : (
                <>
                  <span className="min-w-0 flex-1 text-gray-800 dark:text-gray-200">
                    {m.content}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(m.id);
                        setEditingText(m.content);
                      }}
                      className="rounded-full p-1.5 text-gray-400 hover:bg-black/[0.05] hover:text-gray-700"
                    >
                      <Pencil className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteMemory(m.id);
                        setMemories((p) => p.filter((x) => x.id !== m.id));
                      }}
                      className="rounded-full p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </>
              )}
            </div>
          ))
        )}
      </SettingSection>

      <ConfirmDialog
        open={clearConfirmOpen}
        title={isZh ? '清空全部记忆？' : 'Clear All Memories?'}
        description={isZh ? '清空后无法恢复。' : 'This action cannot be undone.'}
        confirmLabel={isZh ? '清空' : 'Clear'}
        danger
        onClose={() => setClearConfirmOpen(false)}
        onConfirm={async () => {
          await api.clearAllMemories();
          setMemories([]);
          setClearConfirmOpen(false);
          toast.success(isZh ? '记忆已清空' : 'Memories cleared');
        }}
      />
    </div>
  );
}

/* ============================================================================
 * 2. Shortcuts (enable switch, interactive key recording, reset defaults)
 * ========================================================================== */
export function PersonalShortcutsTab() {
  const { uiPrefs, updateUiPrefs, locale } = useUiStore();
  const isZh = locale === 'zh-CN';
  const [capturingId, setCapturingId] = useState<string | null>(null);

  const enabled = uiPrefs.shortcutsEnabled !== false;
  const customMap = (
    uiPrefs.shortcuts && typeof uiPrefs.shortcuts === 'object' ? uiPrefs.shortcuts : {}
  ) as Record<string, string>;

  useEffect(() => {
    if (!capturingId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
      if (e.key === 'Escape') {
        setCapturingId(null);
        return;
      }
      const parts: string[] = [];
      if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
      if (e.shiftKey) parts.push('Shift');
      if (e.altKey) parts.push('Alt');
      parts.push(e.key.length === 1 ? e.key.toUpperCase() : e.key);
      const combo = parts.join('+');
      updateUiPrefs({ shortcuts: { ...customMap, [capturingId]: combo } });
      setCapturingId(null);
      toast.success(`${isZh ? '已绑定' : 'Bound'} ${combo}`);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [capturingId, customMap, updateUiPrefs, isZh]);

  const groups: { key: 'chat' | 'global' | 'input' | 'message'; title: string }[] = [
    { key: 'chat', title: isZh ? '对话' : 'Chat' },
    { key: 'global', title: isZh ? '全局' : 'Global' },
    { key: 'input', title: isZh ? '输入' : 'Input' },
    { key: 'message', title: isZh ? '消息' : 'Message' },
  ];

  return (
    <div className="space-y-5">
      <SettingSection>
        <SettingRow
          label={isZh ? '启用键盘快捷键' : 'Enable Keyboard Shortcuts'}
          description={isZh ? '点击任意快捷键徽章后按下组合键即可自定义' : 'Click any shortcut badge and press keys to rebind'}
        >
          <div className="flex items-center gap-3">
            <SecondaryPillButton
              type="button"
              onClick={() => {
                updateUiPrefs({ shortcuts: {} });
                toast.success(isZh ? '已恢复默认快捷键' : 'Reset to default shortcuts');
              }}
            >
              <RotateCcw className="size-3" />
              <span>{isZh ? '恢复默认' : 'Reset'}</span>
            </SecondaryPillButton>
            <PillSwitch
              checked={enabled}
              onChange={(v) => updateUiPrefs({ shortcutsEnabled: v })}
            />
          </div>
        </SettingRow>
      </SettingSection>

      {groups.map((grp) => (
        <SettingSection key={grp.key} title={grp.title}>
          {DEFAULT_SHORTCUTS.filter((s) => s.category === grp.key).map((item) => {
            const keys = customMap[item.id] || item.keys;
            const capturing = capturingId === item.id;
            return (
              <SettingRow key={item.id} label={isZh ? item.labelZh : item.labelEn}>
                <button
                  type="button"
                  disabled={!enabled}
                  onClick={() => setCapturingId(capturing ? null : item.id)}
                  className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] transition disabled:opacity-40 ${
                    capturing
                      ? 'border-[#0e385f] bg-[#0e385f]/10 text-[#0e385f] dark:border-[#2a689e] dark:text-[#84bdf0]'
                      : 'border-black/[0.08] bg-gray-50 text-gray-700 hover:bg-gray-100 dark:border-white/[0.12] dark:bg-white/[0.05] dark:text-gray-200'
                  }`}
                >
                  {capturing ? (isZh ? '请按下快捷键 (Esc 取消)...' : 'Press keys...') : keys}
                </button>
              </SettingRow>
            );
          })}
        </SettingSection>
      ))}
    </div>
  );
}

/* ============================================================================
 * 3. Personal Usage Analytics — Faithful port of iBot Usage.svelte
 *    (5-col Overview + GitHub-style Contribution Heatmap + Activity Insights)
 * ========================================================================== */
type HeatmapMode = 'daily' | 'weekly' | 'cumulative';

const USAGE_PALETTES = [
  [
    'bg-gray-100 dark:bg-gray-800',
    'bg-green-100 dark:bg-green-900/40',
    'bg-green-300 dark:bg-green-700/60',
    'bg-green-500 dark:bg-green-600/80',
    'bg-green-700 dark:bg-green-500',
  ],
  [
    'bg-gray-100 dark:bg-gray-800',
    'bg-blue-100 dark:bg-blue-900/40',
    'bg-blue-300 dark:bg-blue-700/60',
    'bg-blue-500 dark:bg-blue-600/80',
    'bg-blue-700 dark:bg-blue-500',
  ],
  [
    'bg-gray-100 dark:bg-gray-800',
    'bg-purple-100 dark:bg-purple-900/40',
    'bg-purple-300 dark:bg-purple-700/60',
    'bg-purple-500 dark:bg-purple-600/80',
    'bg-purple-700 dark:bg-purple-500',
  ],
  [
    'bg-gray-100 dark:bg-gray-800',
    'bg-orange-100 dark:bg-orange-900/40',
    'bg-orange-300 dark:bg-orange-700/60',
    'bg-orange-500 dark:bg-orange-600/80',
    'bg-orange-700 dark:bg-orange-500',
  ],
  [
    'bg-gray-100 dark:bg-gray-800',
    'bg-rose-100 dark:bg-rose-900/40',
    'bg-rose-300 dark:bg-rose-700/60',
    'bg-rose-500 dark:bg-rose-600/80',
    'bg-rose-700 dark:bg-rose-500',
  ],
  [
    'bg-gray-100 dark:bg-gray-800',
    'bg-yellow-100 dark:bg-yellow-900/40',
    'bg-yellow-300 dark:bg-yellow-700/60',
    'bg-yellow-500 dark:bg-yellow-600/80',
    'bg-yellow-700 dark:bg-yellow-500',
  ],
  [
    'bg-gray-100 dark:bg-gray-800',
    'bg-cyan-100 dark:bg-cyan-900/40',
    'bg-cyan-300 dark:bg-cyan-700/60',
    'bg-cyan-500 dark:bg-cyan-600/80',
    'bg-cyan-700 dark:bg-cyan-500',
  ],
  [
    'bg-gray-100 dark:bg-gray-800',
    'bg-red-100 dark:bg-red-900/40',
    'bg-red-300 dark:bg-red-700/60',
    'bg-red-500 dark:bg-red-600/80',
    'bg-red-700 dark:bg-red-500',
  ],
  [
    'bg-gray-100 dark:bg-gray-800',
    'bg-neutral-200 dark:bg-neutral-800',
    'bg-neutral-400 dark:bg-neutral-600',
    'bg-neutral-600 dark:bg-neutral-400',
    'bg-neutral-800 dark:bg-neutral-200',
  ],
];

function formatCompactNumber(num: number): string {
  if (!Number.isFinite(num)) return '0';
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return num.toLocaleString();
}

function formatDuration(seconds: number): string {
  if (!seconds) return '0m';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function weekStartIso(dateString: string): string {
  const date = new Date(`${dateString}T00:00:00`);
  const daysSinceMonday = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - daysSinceMonday);
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${m}-${d}`;
}

function topModelIdFor(entry: UsageHeatmapEntry): string | null {
  const pairs = Object.entries(entry.models || {}).sort((a, b) => b[1] - a[1]);
  return pairs[0]?.[0] ?? null;
}

function paletteForModel(modelId: string | null): string[] {
  if (!modelId) return USAGE_PALETTES[0];
  const code = modelId.toLowerCase().charCodeAt(0);
  const idx = Math.max(0, code - 97) % USAGE_PALETTES.length;
  return USAGE_PALETTES[idx];
}

function cellIntensity(entry: UsageHeatmapEntry): number {
  const c = entry.messages;
  if (c >= 20) return 4;
  if (c >= 10) return 3;
  if (c >= 5) return 2;
  if (c > 0) return 1;
  return 0;
}

export function PersonalUsageTab() {
  const { locale } = useUiStore();
  const models = useChatStore((s) => s.models);
  const isZh = locale === 'zh-CN';

  const [usage, setUsage] = useState<PersonalUsageOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [heatmapMode, setHeatmapMode] = useState<HeatmapMode>('daily');
  const [containerWidth, setContainerWidth] = useState(0);
  const [hoveredCell, setHoveredCell] = useState<{
    entry: UsageHeatmapEntry;
    x: number;
    y: number;
    rectBottom: number;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setLoading(true);
    api
      .getPersonalUsage(365)
      .then((res) => setUsage(res))
      .catch(() => setUsage(null))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setContainerWidth(el.clientWidth);
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(entry.contentRect.width);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [loading]);

  const modelNames = useMemo(
    () => new Map(models.map((m) => [m.id, m.name || m.id])),
    [models]
  );
  const getModelName = (id: string | null) => (id ? (modelNames.get(id) ?? id) : '-');

  const HEATMAP_MIN_CELL_PX = 8;
  const HEATMAP_MAX_CELL_PX = 10;
  const HEATMAP_GAP_PX = 4;
  const MIN_HEATMAP_COLUMNS = 26;
  const DEFAULT_HEATMAP_COLUMNS = 26;
  const MIN_MONTH_LABEL_GAP = 6;

  const { heatmapCells, heatmapColumns, heatmapGridWidth, monthLabels } = useMemo(() => {
    const daily = usage?.heatmap ?? [];
    const weeklyMap = new Map((usage?.weekly_heatmap ?? []).map((e) => [e.date, e]));
    const cumMap = new Map((usage?.cumulative_heatmap ?? []).map((e) => [e.date, e]));

    const displayData: UsageHeatmapEntry[] =
      heatmapMode === 'daily'
        ? daily
        : daily.map((day) => {
            const agg =
              heatmapMode === 'weekly' ? weeklyMap.get(weekStartIso(day.date)) : cumMap.get(day.date);
            return agg ? { ...agg, date: day.date } : day;
          });

    const totalCols = Math.max(Math.ceil(displayData.length / 7), 1);
    const maxCols = containerWidth
      ? Math.max(
          Math.min(totalCols, MIN_HEATMAP_COLUMNS),
          Math.floor((containerWidth + HEATMAP_GAP_PX) / (HEATMAP_MIN_CELL_PX + HEATMAP_GAP_PX))
        )
      : Math.min(totalCols, DEFAULT_HEATMAP_COLUMNS);
    const visibleCols = Math.min(totalCols, maxCols);

    const sliced = displayData.slice(-Math.max(7, visibleCols * 7));
    const blanks = Array.from({ length: (7 - (sliced.length % 7)) % 7 }, () => null);
    const cells: (UsageHeatmapEntry | null)[] = [...sliced, ...blanks];
    const cols = Math.max(Math.ceil(cells.length / 7), 1);
    const gridW = `${cols * HEATMAP_MAX_CELL_PX + (cols - 1) * HEATMAP_GAP_PX}px`;

    const labels: { label: string; column: number; span: number }[] = [];
    let currentMonth = '';
    let lastLabelCol = -MIN_MONTH_LABEL_GAP;
    cells.forEach((entry, idx) => {
      if (!entry) return;
      const month = entry.date.slice(0, 7);
      if (month === currentMonth) return;
      const col = Math.floor(idx / 7) + 1;
      if (col - lastLabelCol < MIN_MONTH_LABEL_GAP) {
        currentMonth = month;
        return;
      }
      labels.push({
        label: new Date(`${entry.date}T00:00:00`).toLocaleString(locale, { month: 'short' }),
        column: col,
        span: Math.min(MIN_MONTH_LABEL_GAP, cols - col + 1),
      });
      lastLabelCol = col;
      currentMonth = month;
    });

    return {
      heatmapCells: cells,
      heatmapColumns: cols,
      heatmapGridWidth: gridW,
      monthLabels: labels,
    };
  }, [usage, heatmapMode, containerWidth, locale]);

  const heatmapLabelFor = (entry: UsageHeatmapEntry) =>
    heatmapMode === 'weekly'
      ? `${isZh ? '当周起于' : 'Week of'} ${weekStartIso(entry.date)}`
      : heatmapMode === 'cumulative'
        ? `${isZh ? '截至' : 'Through'} ${entry.date}`
        : entry.date;

  const tooltipAriaFor = (entry: UsageHeatmapEntry) =>
    `${heatmapLabelFor(entry)}: ${formatCompactNumber(entry.tokens)} tokens, ${entry.messages.toLocaleString()} ${isZh ? '条消息' : 'messages'}, ${entry.chats.toLocaleString()} ${isZh ? '个对话' : 'chats'}`;

  if (loading) {
    return (
      <div className="space-y-4 py-2">
        <div className="h-20 animate-pulse rounded-xl bg-black/[0.04] dark:bg-white/[0.05]" />
        <div className="h-28 animate-pulse rounded-xl bg-black/[0.04] dark:bg-white/[0.05]" />
        <div className="h-44 animate-pulse rounded-xl bg-black/[0.04] dark:bg-white/[0.05]" />
      </div>
    );
  }

  if (!usage) {
    return (
      <div className="py-12 text-center text-xs text-gray-500">
        {isZh ? '加载用量数据失败' : 'Failed to load usage'}
      </div>
    );
  }

  const hasUsage = usage.totals.messages > 0 || usage.totals.lifetime_tokens > 0;

  return (
    <div className="space-y-6">
      {/* 1. Overview — 5-column horizontal KPI row inside a single SettingSection card */}
      <SettingSection title={isZh ? '概述' : 'Overview'}>
        <div className="grid grid-cols-2 gap-x-6 gap-y-3 px-4 py-3.5 md:grid-cols-5">
          <div>
            <div className="text-sm font-medium text-gray-900 dark:text-white">
              {formatCompactNumber(usage.totals.lifetime_tokens)}
            </div>
            <div className="mt-0.5 text-[11px] text-gray-400 dark:text-gray-500">
              {isZh ? '终生 token' : 'Lifetime tokens'}
            </div>
          </div>
          <div>
            <div className="text-sm font-medium text-gray-900 dark:text-white">
              {formatCompactNumber(usage.totals.peak_daily_tokens)}
            </div>
            <div className="mt-0.5 text-[11px] text-gray-400 dark:text-gray-500">
              {isZh ? '峰值 token' : 'Peak tokens'}
            </div>
          </div>
          <div>
            <div className="text-sm font-medium text-gray-900 dark:text-white">
              {formatDuration(usage.totals.longest_chat_seconds)}
            </div>
            <div className="mt-0.5 text-[11px] text-gray-400 dark:text-gray-500">
              {isZh ? '最长活跃对话' : 'Longest active chat'}
            </div>
          </div>
          <div>
            <div className="text-sm font-medium text-gray-900 dark:text-white">
              {usage.totals.current_streak.toLocaleString()}
            </div>
            <div className="mt-0.5 text-[11px] text-gray-400 dark:text-gray-500">
              {isZh ? '当前连续天数' : 'Current streak'}
            </div>
          </div>
          <div>
            <div className="text-sm font-medium text-gray-900 dark:text-white">
              {usage.totals.longest_streak.toLocaleString()}
            </div>
            <div className="mt-0.5 text-[11px] text-gray-400 dark:text-gray-500">
              {isZh ? '最长连续天数' : 'Longest streak'}
            </div>
          </div>
        </div>
      </SettingSection>

      {/* 2. Token Activity — GitHub-style Contribution Heatmap matching old iBot Usage.svelte */}
      <section className="w-full">
        <div className="mb-2 flex min-w-0 items-center justify-between gap-3">
          <h3 className="min-w-0 shrink truncate text-xs text-gray-400 dark:text-gray-500">
            {isZh ? 'Token 活动' : 'Token activity'}
          </h3>
          <div className="flex min-w-0 shrink items-center gap-3 whitespace-nowrap">
            {(
              [
                { value: 'daily', labelZh: '每日', labelEn: 'Daily' },
                { value: 'weekly', labelZh: '每周', labelEn: 'Weekly' },
                { value: 'cumulative', labelZh: '累计', labelEn: 'Cumulative' },
              ] as const
            ).map((mode) => (
              <button
                key={mode.value}
                type="button"
                onClick={() => setHeatmapMode(mode.value)}
                className={`text-xs transition-colors ${
                  heatmapMode === mode.value
                    ? 'text-gray-900 dark:text-white'
                    : 'text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
                }`}
              >
                {isZh ? mode.labelZh : mode.labelEn}
              </button>
            ))}
          </div>
        </div>

        <div className="pb-1">
          <div ref={containerRef} className="w-full min-w-0 overflow-hidden">
            <div
              className="mx-auto grid grid-flow-col"
              style={{
                width: `min(100%, ${heatmapGridWidth})`,
                gap: `${HEATMAP_GAP_PX}px`,
                aspectRatio: `${heatmapColumns} / 7`,
                gridTemplateColumns: `repeat(${heatmapColumns}, minmax(0, 1fr))`,
                gridTemplateRows: 'repeat(7, minmax(0, 1fr))',
              }}
              onMouseLeave={() => setHoveredCell(null)}
            >
              {heatmapCells.map((entry, idx) =>
                entry ? (
                  <div
                    key={`${entry.date}-${idx}`}
                    onMouseEnter={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      setHoveredCell({
                        entry,
                        x: rect.left + rect.width / 2,
                        y: rect.top,
                        rectBottom: rect.bottom,
                      });
                    }}
                    className={`h-full w-full rounded-[2px] transition-transform duration-100 hover:scale-125 hover:ring-1 hover:ring-black/25 dark:hover:ring-white/40 ${
                      paletteForModel(topModelIdFor(entry))[cellIntensity(entry)]
                    }`}
                    role="img"
                    aria-label={tooltipAriaFor(entry)}
                  />
                ) : (
                  <div key={`blank-${idx}`} className="h-full w-full" />
                )
              )}
            </div>

            <div
              className="mx-auto mt-2 grid text-[11px] leading-none text-gray-400 dark:text-gray-500"
              style={{
                width: `min(100%, ${heatmapGridWidth})`,
                columnGap: `${HEATMAP_GAP_PX}px`,
                gridTemplateColumns: `repeat(${heatmapColumns}, minmax(0, 1fr))`,
              }}
            >
              {monthLabels.map((m) => (
                <div
                  key={`${m.label}-${m.column}`}
                  className="truncate"
                  style={{ gridColumn: `${m.column} / span ${m.span}` }}
                >
                  {m.label}
                </div>
              ))}
            </div>
          </div>

          {usage.top_models.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-gray-400 dark:text-gray-500">
              {usage.top_models.slice(0, 6).map((model) => (
                <div key={model.model_id} className="flex min-w-0 items-center gap-1.5">
                  <span
                    className={`size-2 shrink-0 rounded-[2px] ${paletteForModel(model.model_id)[3]}`}
                  />
                  <span className="max-w-28 truncate">{getModelName(model.model_id)}</span>
                </div>
              ))}
            </div>
          )}

          {hoveredCell &&
            createPortal(
              (() => {
                const { entry, x, y, rectBottom } = hoveredCell;
                const modelPairs = Object.entries(entry.models || {})
                  .sort((a, b) => b[1] - a[1])
                  .slice(0, 4);
                const estW = 248;
                const clampedLeft = Math.min(
                  Math.max(x, estW / 2 + 12),
                  window.innerWidth - estW / 2 - 12
                );
                const showBelow = y < 110;
                return (
                  <div
                    role="tooltip"
                    style={{
                      position: 'fixed',
                      left: clampedLeft,
                      top: showBelow ? rectBottom + 8 : y - 8,
                      transform: showBelow ? 'translate(-50%, 0)' : 'translate(-50%, -100%)',
                      zIndex: 10000,
                    }}
                    className="pointer-events-none w-max max-w-[260px] rounded-xl border border-black/[0.08] bg-[#181b22] px-3 py-2 text-[11.5px] leading-snug text-gray-100 shadow-[0_12px_30px_-6px_rgba(0,0,0,0.35)] dark:border-white/[0.12] dark:bg-[#232730]"
                  >
                    <div className="font-medium text-white">{heatmapLabelFor(entry)}</div>
                    <div className="mt-0.5 text-[11px] text-gray-300">
                      {formatCompactNumber(entry.tokens)} tokens ·{' '}
                      {entry.messages.toLocaleString()} {isZh ? '条消息' : 'msgs'} ·{' '}
                      {entry.chats.toLocaleString()} {isZh ? '个对话' : 'chats'}
                    </div>
                    {modelPairs.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-1 border-t border-white/[0.09] pt-1.5 text-[10.5px] text-gray-300">
                        {modelPairs.map(([mid, cnt]) => (
                          <span key={mid} className="inline-flex items-center gap-1">
                            <span
                              className={`size-1.5 shrink-0 rounded-[2px] ${paletteForModel(mid)[3]}`}
                            />
                            <span className="max-w-[120px] truncate">{getModelName(mid)}</span>
                            <span className="text-gray-400">{cnt}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })(),
              document.body
            )}
        </div>
      </section>

      {/* 3. Activity Insights / Top Models / Most Used Tools */}
      {!hasUsage ? (
        <SettingSection title={isZh ? '活动' : 'Activity'}>
          <div className="px-4 py-3.5 text-xs text-gray-500 dark:text-gray-400">
            {isZh ? '暂无使用数据' : 'No usage data found'}
          </div>
        </SettingSection>
      ) : (
        <>
          <SettingSection title={isZh ? '活动分析' : 'Activity Insights'}>
            <SettingRow label={isZh ? '模型' : 'Models'}>
              <span className="text-xs text-gray-900 dark:text-white">
                {usage.totals.models_used.toLocaleString()}
              </span>
            </SettingRow>
            <SettingRow label={isZh ? '每次对话的平均 Token 数' : 'Average tokens per chat'}>
              <span className="text-xs text-gray-900 dark:text-white">
                {formatCompactNumber(usage.insights.average_tokens_per_chat)}
              </span>
            </SettingRow>
            <SettingRow label={isZh ? '每个活跃日的平均消息数' : 'Average messages per active day'}>
              <span className="text-xs text-gray-900 dark:text-white">
                {usage.insights.average_messages_per_active_day.toLocaleString()}
              </span>
            </SettingRow>
            <SettingRow label={isZh ? '用户消息' : 'User messages'}>
              <span className="text-xs text-gray-900 dark:text-white">
                {usage.totals.user_messages.toLocaleString()} · {usage.insights.user_message_share}%
              </span>
            </SettingRow>
            <SettingRow label={isZh ? '助手消息' : 'Assistant messages'}>
              <span className="text-xs text-gray-900 dark:text-white">
                {usage.totals.assistant_messages.toLocaleString()} ·{' '}
                {usage.insights.assistant_message_share}%
              </span>
            </SettingRow>
            <SettingRow label={isZh ? '总对话数' : 'Total chats'}>
              <span className="text-xs text-gray-900 dark:text-white">
                {usage.totals.total_chats.toLocaleString()}
              </span>
            </SettingRow>
          </SettingSection>

          <SettingSection title={isZh ? '热门模型' : 'Top Models'}>
            {usage.top_models.length === 0 ? (
              <div className="px-4 py-3.5 text-xs text-gray-500 dark:text-gray-400">
                {isZh ? '暂无模型使用记录' : 'No model usage found'}
              </div>
            ) : (
              usage.top_models.map((model) => (
                <SettingRow key={model.model_id} label={getModelName(model.model_id)}>
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    {model.messages.toLocaleString()} {isZh ? '条消息' : 'messages'} ·{' '}
                    {formatCompactNumber(model.total_tokens)}
                  </span>
                </SettingRow>
              ))
            )}
          </SettingSection>

          {usage.top_tools.length > 0 && (
            <SettingSection title={isZh ? '最常用工具' : 'Most Used Tools'}>
              {usage.top_tools.map((tool) => (
                <SettingRow key={tool.name} label={tool.name}>
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    {tool.count.toLocaleString()} {isZh ? '次运行' : 'runs'}
                  </span>
                </SettingRow>
              ))}
            </SettingSection>
          )}
        </>
      )}

      <div className="text-right text-[11px] text-gray-400 dark:text-gray-500">
        {isZh
          ? 'Token 数为估算值，可能与实际接口用量不一致'
          : 'Token counts are estimates and may not reflect actual API usage'}
      </div>
    </div>
  );
}

/* ============================================================================
 * 4. Personal Direct Connections & Direct Tool Servers (when admin enables)
 * ========================================================================== */
interface DirectEndpoint {
  id: string;
  name: string;
  url: string;
  key: string;
  enabled: boolean;
}

export function PersonalDirectConnectionsTab({ mode }: { mode: 'models' | 'tools' }) {
  const { user, refreshUser } = useAuthStore();
  const { locale } = useUiStore();
  const isZh = locale === 'zh-CN';

  const settingKey = mode === 'models' ? 'directConnections' : 'directToolServers';
  const saved = (user?.settings || {}) as Record<string, unknown>;
  const [items, setItems] = useState<DirectEndpoint[]>(() =>
    Array.isArray(saved[settingKey]) ? (saved[settingKey] as DirectEndpoint[]) : []
  );
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');

  const persist = async (next: DirectEndpoint[]) => {
    setItems(next);
    await api.updateMe({ settings: { [settingKey]: next } });
    await refreshUser();
    notifyUpdated(isZh, isZh ? '个人连接已更新' : 'Personal connection updated');
  };

  return (
    <SettingSection
      title={
        mode === 'models'
          ? isZh
            ? '个人直连模型端点 (OpenAI 兼容)'
            : 'Personal Direct Model Connections'
          : isZh
            ? '个人外部工具服务 (MCP / OpenAPI)'
            : 'Personal External Tool Servers'
      }
      description={
        mode === 'models'
          ? isZh
            ? '仅对您本人可见的私有 OpenAI 兼容模型地址'
            : 'Private OpenAI-compatible endpoints visible only to your account'
          : isZh
            ? '仅对您本人可用的外部工具服务连接'
            : 'Private OpenAPI / MCP tool server connections for your account'
      }
    >
      <div className="grid gap-2.5 p-4 sm:grid-cols-3">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={isZh ? '名称' : 'Name'}
          className="h-9 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
        />
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://.../v1"
          className="h-9 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
        />
        <input
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="API Key / Bearer Token"
          className="h-9 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
        />
      </div>
      <div className="flex justify-end px-4 pb-3">
        <PrimaryPillButton
          type="button"
          onClick={async () => {
            if (!url.trim()) return;
            await persist([
              ...items,
              {
                id: crypto.randomUUID(),
                name: name.trim() || url.trim(),
                url: url.trim(),
                key: key.trim(),
                enabled: true,
              },
            ]);
            setName('');
            setUrl('');
            setKey('');
          }}
        >
          <Plus className="size-3.5" />
          <span>{isZh ? '添加连接' : 'Add Connection'}</span>
        </PrimaryPillButton>
      </div>
      {items.length === 0 ? (
        <div className="px-4 py-6 text-center text-xs text-gray-400">
          {isZh ? '暂未配置个人连接' : 'No personal connections configured'}
        </div>
      ) : (
        items.map((item) => (
          <SettingRow key={item.id} label={item.name} description={item.url}>
            <div className="flex items-center gap-2">
              <PillSwitch
                checked={item.enabled}
                onChange={(v) =>
                  persist(items.map((x) => (x.id === item.id ? { ...x, enabled: v } : x)))
                }
              />
              <button
                type="button"
                onClick={() => persist(items.filter((x) => x.id !== item.id))}
                className="rounded-full p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
          </SettingRow>
        ))
      )}
    </SettingSection>
  );
}

/* ============================================================================
 * 5. Sessions & About
 * ========================================================================== */
export function PersonalSessionsTab() {
  const { locale, t } = useUiStore();
  const isZh = locale === 'zh-CN';
  const [sessions, setSessions] = useState<SessionItem[]>([]);

  useEffect(() => {
    api.getSessions().then(setSessions).catch(() => {});
  }, []);

  return (
    <SettingSection
      title={t('settings.sessions')}
      description={isZh ? '管理您当前在各设备上的登录会话' : 'Manage active multi-device login sessions'}
    >
      {sessions.map((s) => (
        <SettingRow
          key={s.id}
          label={`${s.auth_method.toUpperCase()} · ${s.ip_address || 'local'}`}
          description={`${s.user_agent || 'Browser'} · ${isZh ? '最近活跃' : 'Last active'} ${new Date(s.last_used_at * 1000).toLocaleString()}`}
        >
          {s.is_current ? (
            <span className="rounded-full bg-[#0e385f]/[0.09] px-3 py-1 text-xs text-[#0e385f] dark:bg-[#2a689e]/20 dark:text-[#84bdf0]">
              {isZh ? '当前设备' : 'Current'}
            </span>
          ) : (
            <SecondaryPillButton
              type="button"
              onClick={async () => {
                await api.revokeSession(s.id);
                setSessions((p) => p.filter((x) => x.id !== s.id));
                toast.success(isZh ? '会话已注销' : 'Session revoked');
              }}
            >
              {isZh ? '注销' : 'Revoke'}
            </SecondaryPillButton>
          )}
        </SettingRow>
      ))}
    </SettingSection>
  );
}

export function PersonalAboutTab() {
  const { config } = useAuthStore();
  const { locale } = useUiStore();
  const isZh = locale === 'zh-CN';

  return (
    <div className="space-y-4">
      <SettingSection title="iBot">
        <SettingRow label="iBot Enterprise" description="Top Form Group">
          <span className="rounded-full bg-black/[0.05] px-3 py-1 text-xs dark:bg-white/[0.08]">
            v{config?.version || '1.0.0'}
          </span>
        </SettingRow>
        <SettingRow
          label={isZh ? '支持的向量数据库' : 'Vector Databases'}
          description="PostgreSQL pgvector · ChromaDB · Milvus · Qdrant"
        >
          <span className="text-xs text-gray-500">4 Backends</span>
        </SettingRow>
        <SettingRow
          label={isZh ? '联网搜索引擎' : 'Web Search Engines'}
          description="Tavily & SearXNG"
        >
          <span className="text-xs text-gray-500">2 Engines</span>
        </SettingRow>
      </SettingSection>
    </div>
  );
}
