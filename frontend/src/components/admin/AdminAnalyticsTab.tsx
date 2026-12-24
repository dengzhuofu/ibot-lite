import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, RotateCcw, User as UserIcon } from 'lucide-react';
import {
  api,
  type AnalyticsDailyBucket,
  type AnalyticsGranularity,
  type AnalyticsModelEntry,
  type AnalyticsSource,
  type AnalyticsSummaryResponse,
  type AnalyticsUserEntry,
  type GroupItem,
} from '@/api/client';
import { PillSelect } from '@/components/ui/SettingPrimitives';
import { useChatStore } from '@/stores/chat';
import { ModelUsersModal, UserModelsModal } from './analytics/AnalyticsModals';
import { AnalyticsPagination } from './analytics/AnalyticsPagination';
import { DateRangePicker } from './analytics/DateRangePicker';
import { SessionExplorer } from './analytics/SessionExplorer';
import {
  formatCompact,
  modelColor,
  UsageChart,
  usageShare,
  type ChartViewMode,
} from './analytics/UsageChart';

function pad2(n: number) {
  return String(n).padStart(2, '0');
}

function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function defaultInterval(period: string): AnalyticsGranularity {
  if (period === '24h') return '10m';
  if (period === '7d') return 'hourly';
  if (period === '30d') return '6h';
  return 'daily';
}

function computeDateRange(
  period: string,
  customStart: string,
  customEnd: string
): { start: number | null; end: number | null } {
  const now = Math.floor(Date.now() / 1000);
  const day = 86400;
  switch (period) {
    case '24h':
      return { start: now - day, end: now };
    case '7d':
      return { start: now - 7 * day, end: now };
    case '30d':
      return { start: now - 30 * day, end: now };
    case '90d':
      return { start: now - 90 * day, end: now };
    case 'ytd': {
      const y = new Date();
      return { start: Math.floor(new Date(y.getFullYear(), 0, 1).getTime() / 1000), end: now };
    }
    case '1y':
      return { start: now - 365 * day, end: now };
    case 'custom': {
      const s = customStart ? Math.floor(new Date(`${customStart}T00:00:00`).getTime() / 1000) : null;
      const e = customEnd ? Math.floor(new Date(`${customEnd}T23:59:59`).getTime() / 1000) : null;
      return { start: s, end: e };
    }
    default:
      return { start: null, end: null };
  }
}

export function AdminAnalyticsTab({ isZh }: { isZh: boolean }) {
  const storeModels = useChatStore((s) => s.models);

  const [analyticsView, setAnalyticsView] = useState<'overview' | 'sessions'>('overview');
  const [selectedPeriod, setSelectedPeriod] = useState<string>(() => {
    try {
      return localStorage.getItem('ibotLiteAnalyticsPeriod') || '30d';
    } catch {
      return '30d';
    }
  });
  const [customStart, setCustomStart] = useState<string>(() => {
    try {
      return localStorage.getItem('ibotLiteAnalyticsCustomStart') || '';
    } catch {
      return '';
    }
  });
  const [customEnd, setCustomEnd] = useState<string>(() => {
    try {
      return localStorage.getItem('ibotLiteAnalyticsCustomEnd') || '';
    } catch {
      return '';
    }
  });
  const [groups, setGroups] = useState<GroupItem[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [selectedSource, setSelectedSource] = useState<string>('all');

  const [selectedMetric, setSelectedMetric] = useState<'tokens' | 'messages'>('tokens');
  const [granularity, setGranularity] = useState<AnalyticsGranularity>(() =>
    defaultInterval(selectedPeriod)
  );
  const [chartView, setChartView] = useState<ChartViewMode>('volume');
  const [chartModel, setChartModel] = useState<string | null>(null);

  const [selectedLeaderboard, setSelectedLeaderboard] = useState<'models' | 'users'>('models');
  const [modelOrderBy, setModelOrderBy] = useState<string>('total_tokens');
  const [modelDirection, setModelDirection] = useState<'asc' | 'desc'>('desc');
  const [userOrderBy, setUserOrderBy] = useState<string>('total_tokens');
  const [userDirection, setUserDirection] = useState<'asc' | 'desc'>('desc');
  const [modelPage, setModelPage] = useState(1);
  const [userPage, setUserPage] = useState(1);
  const [perPage, setPerPage] = useState(10);

  // Data
  const [summary, setSummary] = useState<AnalyticsSummaryResponse>({
    total_messages: 0,
    total_chats: 0,
    total_models: 0,
    total_users: 0,
    total_temporary_calls: 0,
    total_input_tokens: 0,
    total_output_tokens: 0,
    total_tokens: 0,
  });
  const [modelStats, setModelStats] = useState<AnalyticsModelEntry[]>([]);
  const [userStats, setUserStats] = useState<AnalyticsUserEntry[]>([]);
  const [dailyStats, setDailyStats] = useState<AnalyticsDailyBucket[]>([]);
  const [calendarStats, setCalendarStats] = useState<AnalyticsDailyBucket[]>([]);
  const [calendarLoading, setCalendarLoading] = useState(false);
  const calendarCacheKeyRef = useRef('');

  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);

  // Drill-down modals
  const [selectedModel, setSelectedModel] = useState<{ id: string; name: string } | null>(null);
  const [selectedUser, setSelectedUser] = useState<{
    id: string | null;
    name?: string | null;
    email?: string | null;
  } | null>(null);

  // Persist period & auto-fill custom dates so mm/dd/yyyy never appears
  useEffect(() => {
    try {
      localStorage.setItem('ibotLiteAnalyticsPeriod', selectedPeriod);
    } catch {
      // ignore
    }
    setGranularity(defaultInterval(selectedPeriod));
    if (selectedPeriod === 'custom' && (!customStart || !customEnd)) {
      const today = new Date();
      const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29);
      setCustomEnd((prev) => prev || toIsoDate(today));
      setCustomStart((prev) => prev || toIsoDate(start));
    }
  }, [selectedPeriod, customStart, customEnd]);

  useEffect(() => {
    try {
      localStorage.setItem('ibotLiteAnalyticsCustomStart', customStart);
      localStorage.setItem('ibotLiteAnalyticsCustomEnd', customEnd);
    } catch {
      // ignore
    }
  }, [customStart, customEnd]);

  useEffect(() => {
    api
      .listGroups()
      .then(setGroups)
      .catch(() => {});
  }, []);

  const dateRange = useMemo(
    () => computeDateRange(selectedPeriod, customStart, customEnd),
    [selectedPeriod, customStart, customEnd]
  );

  const sourceFilter: AnalyticsSource =
    selectedSource === 'all' ? null : (selectedSource as AnalyticsSource);
  const groupFilter = selectedGroupId || null;

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const [sumRes, modRes, usrRes, dayRes] = await Promise.all([
        api.getAnalyticsSummary({
          start_date: dateRange.start,
          end_date: dateRange.end,
          group_id: groupFilter,
          source: sourceFilter,
        }),
        api.getAnalyticsModels({
          start_date: dateRange.start,
          end_date: dateRange.end,
          group_id: groupFilter,
          source: sourceFilter,
        }),
        api.getAnalyticsUsers({
          start_date: dateRange.start,
          end_date: dateRange.end,
          limit: 500,
          group_id: groupFilter,
          metric: selectedMetric,
          source: sourceFilter,
        }),
        api.getAnalyticsDaily({
          start_date: dateRange.start,
          end_date: dateRange.end,
          granularity,
          group_id: groupFilter,
          metric: selectedMetric,
          source: sourceFilter,
        }),
      ]);
      setSummary(sumRes);
      setModelStats(modRes.models || []);
      setUserStats(usrRes.users || []);
      setDailyStats(dayRes.data || []);
      setHasLoaded(true);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [dateRange.start, dateRange.end, groupFilter, sourceFilter, selectedMetric, granularity]);

  useEffect(() => {
    if (analyticsView !== 'overview') return;
    setModelPage(1);
    setUserPage(1);
    void loadDashboard();
  }, [analyticsView, loadDashboard]);

  // Decoupled 53-week (12-month) calendar panorama
  useEffect(() => {
    if (analyticsView !== 'overview' || chartView !== 'calendar') return;
    const now = new Date();
    const endDay = toIsoDate(now);
    const cacheKey = `${groupFilter ?? ''}|${sourceFilter ?? ''}|${selectedMetric}|${endDay}`;
    if (cacheKey === calendarCacheKeyRef.current && calendarStats.length > 0) return;

    let cancelled = false;
    setCalendarLoading(true);
    const endDow = now.getDay();
    const gridEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (6 - endDow));
    const gridStart = new Date(
      gridEnd.getFullYear(),
      gridEnd.getMonth(),
      gridEnd.getDate() - (53 * 7 - 1)
    );
    const startTs = Math.floor(gridStart.getTime() / 1000);
    const endTs = Math.floor(
      new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59).getTime() / 1000
    );

    api
      .getAnalyticsDaily({
        start_date: startTs,
        end_date: endTs,
        granularity: 'daily',
        group_id: groupFilter,
        metric: selectedMetric,
        source: sourceFilter,
      })
      .then((res) => {
        if (cancelled) return;
        setCalendarStats(res.data || []);
        calendarCacheKeyRef.current = cacheKey;
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setCalendarLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [analyticsView, chartView, groupFilter, sourceFilter, selectedMetric, calendarStats.length]);

  const modelNames = useMemo(() => {
    const map: Record<string, string> = {};
    for (const m of storeModels) map[m.id] = m.name || m.id;
    for (const m of modelStats) map[m.model_id] = m.name || m.model_id;
    return map;
  }, [storeModels, modelStats]);

  const periodOptions = useMemo(
    () => [
      { value: '24h', label: isZh ? '最近' : 'Recent' },
      { value: '7d', label: isZh ? '最近 7 天' : 'Last 7 days' },
      { value: '30d', label: isZh ? '最近 30 天' : 'Last 30 days' },
      { value: '90d', label: isZh ? '最近 90 天' : 'Last 90 days' },
      { value: 'ytd', label: isZh ? '今年以来' : 'Year to date' },
      { value: '1y', label: isZh ? '最近 12 个月' : 'Last 12 months' },
      { value: 'all', label: isZh ? '全部时间' : 'All time' },
      { value: 'custom', label: isZh ? '自定义范围' : 'Custom range' },
    ],
    [isZh]
  );

  const sourceOptions = useMemo(
    () => [
      { value: 'all', label: isZh ? '全部来源' : 'All Sources' },
      { value: 'chat', label: isZh ? '常规对话' : 'Saved Chats' },
      { value: 'temporary', label: isZh ? '临时对话' : 'Temporary Chats' },
      { value: 'api', label: isZh ? 'API / 自动化' : 'API Calls' },
    ],
    [isZh]
  );

  const groupOptions = useMemo(
    () => [
      { value: '', label: isZh ? '所有用户' : 'All Users' },
      ...groups.map((g) => ({ value: g.id, label: g.name })),
    ],
    [groups, isZh]
  );

  const intervalOptions = useMemo(() => {
    const opts: { value: AnalyticsGranularity; label: string }[] = [];
    if (selectedPeriod === '24h') opts.push({ value: '10m', label: isZh ? '10 分钟' : '10 min' });
    if (['24h', '7d', '30d'].includes(selectedPeriod))
      opts.push({ value: 'hourly', label: isZh ? '每小时' : 'Hourly' });
    if (selectedPeriod === '30d') {
      opts.push({ value: '3h', label: isZh ? '3 小时' : '3 hours' });
      opts.push({ value: '6h', label: isZh ? '6 小时' : '6 hours' });
    }
    opts.push({ value: 'daily', label: isZh ? '每日' : 'Daily' });
    return opts;
  }, [selectedPeriod, isZh]);

  const hasActiveFilters =
    selectedGroupId !== '' ||
    selectedSource !== 'all' ||
    selectedPeriod !== '30d' ||
    chartModel !== null;

  const resetFilters = () => {
    setSelectedGroupId('');
    setSelectedSource('all');
    setSelectedPeriod('30d');
    setCustomStart('');
    setCustomEnd('');
    setChartModel(null);
  };

  const selectMetric = (metric: 'tokens' | 'messages') => {
    setSelectedMetric(metric);
    setModelOrderBy(metric === 'tokens' ? 'total_tokens' : 'count');
    setUserOrderBy(metric === 'tokens' ? 'total_tokens' : 'count');
    setModelDirection('desc');
    setUserDirection('desc');
  };

  const toggleModelSort = (key: string) => {
    if (modelOrderBy === key) setModelDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setModelOrderBy(key);
      setModelDirection(key === 'name' ? 'asc' : 'desc');
    }
    setModelPage(1);
  };

  const toggleUserSort = (key: string) => {
    if (userOrderBy === key) setUserDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setUserOrderBy(key);
      setUserDirection(key === 'name' ? 'asc' : 'desc');
    }
    setUserPage(1);
  };

  const metricTotal = selectedMetric === 'tokens' ? summary.total_tokens : summary.total_messages;
  const metricLabel = selectedMetric === 'tokens' ? 'Tokens' : isZh ? '消息' : 'Messages';

  const sortedModels = useMemo(() => {
    return [...modelStats].sort((a, b) => {
      if (modelOrderBy === 'name') {
        return modelDirection === 'asc'
          ? a.name.localeCompare(b.name)
          : b.name.localeCompare(a.name);
      }
      if (modelOrderBy === 'percentage') {
        const va = selectedMetric === 'tokens' ? a.total_tokens : a.count;
        const vb = selectedMetric === 'tokens' ? b.total_tokens : b.count;
        return modelDirection === 'asc' ? va - vb : vb - va;
      }
      const keyMap: Record<string, keyof AnalyticsModelEntry> = {
        count: 'count',
        users: 'unique_users',
        chats: 'unique_chats',
        input_tokens: 'input_tokens',
        output_tokens: 'output_tokens',
        total_tokens: 'total_tokens',
      };
      const field = keyMap[modelOrderBy] || 'count';
      const va = Number(a[field] ?? 0);
      const vb = Number(b[field] ?? 0);
      return modelDirection === 'asc' ? va - vb : vb - va;
    });
  }, [modelStats, modelOrderBy, modelDirection, selectedMetric]);

  const sortedUsers = useMemo(() => {
    return [...userStats].sort((a, b) => {
      if (userOrderBy === 'name') {
        const na = a.name || a.email || a.user_id || '';
        const nb = b.name || b.email || b.user_id || '';
        return userDirection === 'asc' ? na.localeCompare(nb) : nb.localeCompare(na);
      }
      if (userOrderBy === 'percentage') {
        const va = selectedMetric === 'tokens' ? a.total_tokens : a.count;
        const vb = selectedMetric === 'tokens' ? b.total_tokens : b.count;
        return userDirection === 'asc' ? va - vb : vb - va;
      }
      const keyMap: Record<string, keyof AnalyticsUserEntry> = {
        count: 'count',
        input_tokens: 'input_tokens',
        output_tokens: 'output_tokens',
        total_tokens: 'total_tokens',
      };
      const field = keyMap[userOrderBy] || 'count';
      const va = Number(a[field] ?? 0);
      const vb = Number(b[field] ?? 0);
      return userDirection === 'asc' ? va - vb : vb - va;
    });
  }, [userStats, userOrderBy, userDirection, selectedMetric]);

  const paginatedModels = useMemo(
    () => sortedModels.slice((modelPage - 1) * perPage, modelPage * perPage),
    [sortedModels, modelPage, perPage]
  );

  const paginatedUsers = useMemo(
    () => sortedUsers.slice((userPage - 1) * perPage, userPage * perPage),
    [sortedUsers, userPage, perPage]
  );

  const renderSortIcon = (active: boolean, dir: 'asc' | 'desc') =>
    active ? (
      dir === 'asc' ? (
        <ChevronUp className="size-3" />
      ) : (
        <ChevronDown className="size-3" />
      )
    ) : (
      <ChevronUp className="invisible size-3" />
    );

  return (
    <div className="w-full px-2 pt-1 pb-10 sm:px-4 lg:px-6">
      {/* Top row: Segmented Overview/Sessions switcher + compact pill filters + Reset */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div
          className="inline-flex h-8 items-center rounded-full bg-black/[0.045] p-0.5 dark:bg-white/[0.07]"
          role="tablist"
        >
          {(
            [
              { id: 'overview', label: isZh ? '概览' : 'Overview' },
              { id: 'sessions', label: isZh ? '会话' : 'Sessions' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={analyticsView === item.id}
              onClick={() => setAnalyticsView(item.id)}
              className={`h-7 rounded-full px-3.5 text-[13px] transition-all ${
                analyticsView === item.id
                  ? 'bg-white font-medium text-gray-900 shadow-2xs dark:bg-gray-800 dark:text-white'
                  : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          {groups.length > 0 && (
            <PillSelect
              value={selectedGroupId}
              options={groupOptions}
              onChange={setSelectedGroupId}
            />
          )}
          {analyticsView === 'overview' && (
            <PillSelect
              value={selectedSource}
              options={sourceOptions}
              onChange={setSelectedSource}
            />
          )}
          {selectedPeriod === 'custom' && customStart && customEnd && (
            <DateRangePicker
              startDate={customStart}
              endDate={customEnd}
              isZh={isZh}
              onChange={(s, e) => {
                setCustomStart(s);
                setCustomEnd(e);
              }}
            />
          )}
          <PillSelect
            value={selectedPeriod}
            options={periodOptions}
            onChange={setSelectedPeriod}
          />
          <button
            type="button"
            disabled={!hasActiveFilters}
            onClick={resetFilters}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] transition-colors ${
              hasActiveFilters
                ? 'text-gray-600 hover:bg-black/[0.05] hover:text-gray-900 dark:text-gray-300 dark:hover:bg-white/[0.08] dark:hover:text-white'
                : 'cursor-default text-gray-300 dark:text-gray-600'
            }`}
          >
            <RotateCcw className="size-3.5 shrink-0" />
            <span>{isZh ? '重置' : 'Reset'}</span>
          </button>
        </div>
      </div>

      {analyticsView === 'sessions' ? (
        <SessionExplorer
          startDate={dateRange.start}
          endDate={dateRange.end}
          groupId={groupFilter}
          modelNames={modelNames}
          isZh={isZh}
        />
      ) : (
        <>
          <ModelUsersModal
            open={Boolean(selectedModel)}
            model={selectedModel}
            startDate={dateRange.start}
            endDate={dateRange.end}
            groupId={groupFilter}
            source={sourceFilter}
            metric={selectedMetric}
            isZh={isZh}
            onClose={() => setSelectedModel(null)}
            onSelectUser={(u) => {
              setSelectedModel(null);
              setSelectedUser(u);
            }}
          />

          <UserModelsModal
            open={Boolean(selectedUser)}
            user={selectedUser}
            startDate={dateRange.start}
            endDate={dateRange.end}
            source={sourceFilter}
            metric={selectedMetric}
            isZh={isZh}
            onClose={() => setSelectedUser(null)}
            onSelectModel={(m) => {
              setSelectedUser(null);
              setSelectedModel(m);
            }}
          />

          {loadError ? (
            <div className="my-12 text-center text-sm text-gray-500">
              {isZh ? '加载统计数据失败，请重试。' : 'Unable to load analytics.'}
              <button
                type="button"
                onClick={() => void loadDashboard()}
                className="ml-2 underline underline-offset-2"
              >
                {isZh ? '重试' : 'Retry'}
              </button>
            </div>
          ) : loading && !hasLoaded ? (
            <div className="space-y-4">
              <div className="h-8 w-2/3 animate-pulse rounded-lg bg-black/[0.04] dark:bg-white/[0.05]" />
              <div className="h-44 animate-pulse rounded-xl bg-black/[0.04] dark:bg-white/[0.05]" />
              <div className="h-52 animate-pulse rounded-xl bg-black/[0.04] dark:bg-white/[0.05]" />
            </div>
          ) : (
            <>
              <div
                className={`transition-opacity duration-150 ${
                  loading || (chartView === 'calendar' && calendarLoading) ? 'opacity-60' : ''
                }`}
              >
                {/* Inline highlighted KPI summary */}
                <dl className="flex flex-wrap items-baseline gap-x-7 gap-y-2 text-sm text-gray-500 dark:text-gray-400">
                  {[
                    {
                      key: 'tokens',
                      label: 'Tokens',
                      value: formatCompact(summary.total_tokens, isZh),
                      exact: summary.total_tokens,
                      emphasis: selectedMetric === 'tokens' ? 'primary' : 'key',
                    },
                    {
                      key: 'input',
                      label: isZh ? '输入' : 'Input',
                      value: formatCompact(summary.total_input_tokens, isZh),
                      exact: summary.total_input_tokens,
                      emphasis: 'normal',
                    },
                    {
                      key: 'output',
                      label: isZh ? '输出' : 'Output',
                      value: formatCompact(summary.total_output_tokens, isZh),
                      exact: summary.total_output_tokens,
                      emphasis: 'normal',
                    },
                    {
                      key: 'messages',
                      label: isZh ? '消息' : 'Messages',
                      value: summary.total_messages.toLocaleString(),
                      exact: summary.total_messages,
                      emphasis: selectedMetric === 'messages' ? 'primary' : 'key',
                    },
                    {
                      key: 'chats',
                      label: isZh ? '对话' : 'Chats',
                      value: summary.total_chats.toLocaleString(),
                      exact: summary.total_chats,
                      emphasis: 'normal',
                    },
                    {
                      key: 'users',
                      label: isZh ? '用户' : 'Users',
                      value: summary.total_users.toLocaleString(),
                      exact: summary.total_users,
                      emphasis: 'key',
                    },
                  ].map((m) => (
                    <div key={m.key} className="flex items-baseline gap-2 whitespace-nowrap">
                      <dt>{m.label}</dt>
                      <dd
                        title={m.exact.toLocaleString()}
                        className={`tabular-nums ${
                          m.emphasis === 'primary'
                            ? 'text-base font-semibold text-[#0e385f] dark:text-[#5ba4e5]'
                            : m.emphasis === 'key'
                              ? 'text-[15px] font-semibold text-gray-900 dark:text-white'
                              : 'text-sm font-medium text-gray-700 dark:text-gray-200'
                        }`}
                      >
                        {m.value}
                      </dd>
                    </div>
                  ))}
                </dl>

                {/* Chart section */}
                <section className="mt-6 min-w-0">
                  <div className="mb-3 flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
                    <div className="flex items-center gap-3.5">
                      {(
                        [
                          { key: 'tokens', label: 'Tokens' },
                          { key: 'messages', label: isZh ? '消息' : 'Messages' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.key}
                          type="button"
                          onClick={() => selectMetric(m.key)}
                          className={`py-1 text-sm transition-colors ${
                            selectedMetric === m.key
                              ? 'text-gray-900 dark:text-gray-100'
                              : 'text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                      {intervalOptions.length > 1 && chartView !== 'calendar' && (
                        <PillSelect
                          value={granularity}
                          options={intervalOptions}
                          onChange={(v) => setGranularity(v as AnalyticsGranularity)}
                        />
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-sm text-gray-500 dark:text-gray-400">
                        {isZh ? '用量' : 'Usage'}
                      </span>
                      <div className="inline-flex items-center gap-0.5 rounded-md bg-black/[0.04] p-0.5 dark:bg-white/[0.06]">
                        <button
                          type="button"
                          title={isZh ? '柱状图' : 'Bar chart'}
                          onClick={() => setChartView('volume')}
                          className={`rounded p-1 transition-colors ${
                            chartView === 'volume'
                              ? 'bg-white text-gray-900 dark:bg-gray-800 dark:text-white'
                              : 'text-gray-400 hover:text-gray-700 dark:text-gray-500 dark:hover:text-gray-200'
                          }`}
                        >
                          <svg className="size-3.5" viewBox="0 0 16 16" fill="currentColor">
                            <rect x="2" y="8" width="2.75" height="6" rx="0.75" />
                            <rect x="6.625" y="3" width="2.75" height="11" rx="0.75" />
                            <rect x="11.25" y="5.5" width="2.75" height="8.5" rx="0.75" />
                          </svg>
                        </button>
                        <button
                          type="button"
                          title={isZh ? '日历热力图' : 'Calendar heatmap'}
                          onClick={() => setChartView('calendar')}
                          className={`rounded p-1 transition-colors ${
                            chartView === 'calendar'
                              ? 'bg-white text-gray-900 dark:bg-gray-800 dark:text-white'
                              : 'text-gray-400 hover:text-gray-700 dark:text-gray-500 dark:hover:text-gray-200'
                          }`}
                        >
                          <svg className="size-3.5" viewBox="0 0 16 16" fill="currentColor">
                            <rect x="2" y="2" width="3" height="3" rx="0.75" opacity="0.4" />
                            <rect x="6.5" y="2" width="3" height="3" rx="0.75" opacity="0.8" />
                            <rect x="11" y="2" width="3" height="3" rx="0.75" opacity="0.3" />
                            <rect x="2" y="6.5" width="3" height="3" rx="0.75" opacity="0.7" />
                            <rect x="6.5" y="6.5" width="3" height="3" rx="0.75" />
                            <rect x="11" y="6.5" width="3" height="3" rx="0.75" opacity="0.55" />
                            <rect x="2" y="11" width="3" height="3" rx="0.75" opacity="0.3" />
                            <rect x="6.5" y="11" width="3" height="3" rx="0.75" opacity="0.55" />
                            <rect x="11" y="11" width="3" height="3" rx="0.75" opacity="0.85" />
                          </svg>
                        </button>
                      </div>
                    </div>
                  </div>

                  {chartView === 'calendar' || (dailyStats.length > 0 && summary.total_messages > 0) ? (
                    <UsageChart
                      data={dailyStats}
                      calendarData={calendarStats}
                      granularity={granularity}
                      metricLabel={metricLabel}
                      modelNames={modelNames}
                      selectedModel={chartModel}
                      onSelectModel={setChartModel}
                      view={chartView}
                      isZh={isZh}
                    />
                  ) : (
                    <div className="flex h-40 items-center justify-center text-sm text-gray-400">
                      {isZh ? '该时间段内暂无活动' : 'No activity in this period'}
                    </div>
                  )}
                </section>
              </div>

              {/* Leaderboard section */}
              <div className={`mt-7 min-w-0 transition-opacity duration-150 ${loading ? 'opacity-60' : ''}`}>
                <div className="mb-3 flex items-center gap-3.5">
                  {(
                    [
                      { key: 'models', label: isZh ? '模型' : 'Models' },
                      { key: 'users', label: isZh ? '用户' : 'Users' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setSelectedLeaderboard(tab.key)}
                      className={`py-1 text-sm transition-colors ${
                        selectedLeaderboard === tab.key
                          ? 'font-medium text-gray-900 dark:text-gray-100'
                          : 'text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {selectedLeaderboard === 'models' ? (
                  <div>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[780px] table-fixed text-left text-sm tabular-nums text-gray-500 dark:text-gray-400">
                        <colgroup>
                          <col className="w-10" />
                          <col className="w-[24%]" />
                          <col className="w-[9%]" />
                          <col className="w-[8%]" />
                          <col className="w-[8%]" />
                          <col className="w-[10%]" />
                          <col className="w-[10%]" />
                          <col className="w-[11%]" />
                          <col className="w-[20%]" />
                        </colgroup>
                        <thead className="text-xs text-gray-500 dark:text-gray-400">
                          <tr>
                            <th className="px-2.5 py-2 font-normal">#</th>
                            <th className="font-normal">
                              <button type="button" onClick={() => toggleModelSort('name')} className="flex w-full items-center gap-1.5 px-2.5 py-1.5">
                                {isZh ? '模型' : 'Model'}
                                {renderSortIcon(modelOrderBy === 'name', modelDirection)}
                              </button>
                            </th>
                            <th className="text-right font-normal">
                              <button type="button" onClick={() => toggleModelSort('count')} className="flex w-full items-center justify-end gap-1.5 px-2.5 py-1.5">
                                {isZh ? '消息' : 'Messages'}
                                {renderSortIcon(modelOrderBy === 'count', modelDirection)}
                              </button>
                            </th>
                            <th className="text-right font-normal">
                              <button type="button" onClick={() => toggleModelSort('users')} className="flex w-full items-center justify-end gap-1.5 px-2.5 py-1.5">
                                {isZh ? '用户' : 'Users'}
                                {renderSortIcon(modelOrderBy === 'users', modelDirection)}
                              </button>
                            </th>
                            <th className="text-right font-normal">
                              <button type="button" onClick={() => toggleModelSort('chats')} className="flex w-full items-center justify-end gap-1.5 px-2.5 py-1.5">
                                {isZh ? '对话' : 'Chats'}
                                {renderSortIcon(modelOrderBy === 'chats', modelDirection)}
                              </button>
                            </th>
                            <th className="text-right font-normal">
                              <button type="button" onClick={() => toggleModelSort('input_tokens')} className="flex w-full items-center justify-end gap-1.5 px-2.5 py-1.5">
                                {isZh ? '输入' : 'Input'}
                                {renderSortIcon(modelOrderBy === 'input_tokens', modelDirection)}
                              </button>
                            </th>
                            <th className="text-right font-normal">
                              <button type="button" onClick={() => toggleModelSort('output_tokens')} className="flex w-full items-center justify-end gap-1.5 px-2.5 py-1.5">
                                {isZh ? '输出' : 'Output'}
                                {renderSortIcon(modelOrderBy === 'output_tokens', modelDirection)}
                              </button>
                            </th>
                            <th className="text-right font-normal">
                              <button type="button" onClick={() => toggleModelSort('total_tokens')} className="flex w-full items-center justify-end gap-1.5 px-2.5 py-1.5">
                                {isZh ? '总计' : 'Total'}
                                {renderSortIcon(modelOrderBy === 'total_tokens', modelDirection)}
                              </button>
                            </th>
                            <th className="text-right font-normal">
                              <button type="button" onClick={() => toggleModelSort('percentage')} className="flex w-full items-center justify-end gap-1.5 px-2.5 py-1.5">
                                {selectedMetric === 'tokens'
                                  ? isZh
                                    ? 'Token 占比'
                                    : 'Token share'
                                  : isZh
                                    ? '消息占比'
                                    : 'Message share'}
                                {renderSortIcon(modelOrderBy === 'percentage', modelDirection)}
                              </button>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {paginatedModels.map((model, idx) => {
                            const globalIdx = (modelPage - 1) * perPage + idx;
                            const shareVal =
                              selectedMetric === 'tokens' ? model.total_tokens : model.count;
                            return (
                              <tr
                                key={model.model_id}
                                onClick={() =>
                                  setSelectedModel({ id: model.model_id, name: model.name })
                                }
                                className="cursor-pointer transition-colors hover:bg-gray-50 dark:hover:bg-gray-800/60"
                              >
                                <td
                                  className={`px-3 py-2.5 ${
                                    globalIdx === 0
                                      ? 'font-semibold text-[#0e385f] dark:text-[#5ba4e5]'
                                      : globalIdx < 3
                                        ? 'font-medium text-gray-700 dark:text-gray-300'
                                        : 'text-gray-400'
                                  }`}
                                >
                                  {globalIdx + 1}
                                </td>
                                <td className="px-3 py-2.5 text-gray-900 dark:text-white">
                                  <div className="flex min-w-0 items-center gap-2.5">
                                    <span
                                      className="size-2.5 shrink-0 rounded-full"
                                      style={{ backgroundColor: modelColor(model.model_id) }}
                                    />
                                    <span className="min-w-0 flex-1 truncate font-medium" title={model.name}>
                                      {model.name}
                                    </span>
                                  </div>
                                </td>
                                <td
                                  className={`px-3 py-2.5 text-right ${
                                    selectedMetric === 'messages'
                                      ? 'font-semibold text-[#0e385f] dark:text-[#5ba4e5]'
                                      : 'font-medium text-gray-800 dark:text-gray-200'
                                  }`}
                                >
                                  {model.count.toLocaleString()}
                                </td>
                                <td className="px-3 py-2.5 text-right">
                                  {model.unique_users.toLocaleString()}
                                </td>
                                <td className="px-3 py-2.5 text-right">
                                  {model.unique_chats.toLocaleString()}
                                </td>
                                <td className="px-3 py-2.5 text-right">
                                  {formatCompact(model.input_tokens, isZh)}
                                </td>
                                <td className="px-3 py-2.5 text-right">
                                  {formatCompact(model.output_tokens, isZh)}
                                </td>
                                <td
                                  className={`px-3 py-2.5 text-right ${
                                    selectedMetric === 'tokens'
                                      ? 'font-semibold text-[#0e385f] dark:text-[#5ba4e5]'
                                      : 'font-medium text-gray-800 dark:text-gray-200'
                                  }`}
                                >
                                  {formatCompact(model.total_tokens, isZh)}
                                </td>
                                <td className="px-3 py-2.5 text-right">
                                  <div className="flex items-center justify-end gap-2.5">
                                    <div className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
                                      <div
                                        className="h-full rounded-full"
                                        style={{
                                          backgroundColor: modelColor(model.model_id),
                                          width: `${metricTotal > 0 ? (shareVal / metricTotal) * 100 : 0}%`,
                                        }}
                                      />
                                    </div>
                                    <span className="w-14 shrink-0 whitespace-nowrap font-medium text-gray-700 dark:text-gray-200">
                                      {usageShare(shareVal, metricTotal)}
                                    </span>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                          {sortedModels.length === 0 && (
                            <tr>
                              <td colSpan={9} className="px-3 py-6 text-center text-gray-400">
                                {isZh ? '暂无数据' : 'No data'}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                    <AnalyticsPagination
                      page={modelPage}
                      total={sortedModels.length}
                      perPage={perPage}
                      onPageChange={setModelPage}
                      onPerPageChange={setPerPage}
                      isZh={isZh}
                      disabled={loading}
                    />
                  </div>
                ) : (
                  <div>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[680px] table-fixed text-left text-sm tabular-nums text-gray-500 dark:text-gray-400">
                        <colgroup>
                          <col className="w-10" />
                          <col className="w-[28%]" />
                          <col className="w-[11%]" />
                          <col className="w-[12%]" />
                          <col className="w-[12%]" />
                          <col className="w-[13%]" />
                          <col className="w-[24%]" />
                        </colgroup>
                        <thead className="text-xs text-gray-500 dark:text-gray-400">
                          <tr>
                            <th className="px-2.5 py-2 font-normal">#</th>
                            <th className="font-normal">
                              <button type="button" onClick={() => toggleUserSort('name')} className="flex w-full items-center gap-1.5 px-2.5 py-1.5">
                                {isZh ? '用户' : 'User'}
                                {renderSortIcon(userOrderBy === 'name', userDirection)}
                              </button>
                            </th>
                            <th className="text-right font-normal">
                              <button type="button" onClick={() => toggleUserSort('count')} className="flex w-full items-center justify-end gap-1.5 px-2.5 py-1.5">
                                {isZh ? '消息' : 'Messages'}
                                {renderSortIcon(userOrderBy === 'count', userDirection)}
                              </button>
                            </th>
                            <th className="text-right font-normal">
                              <button type="button" onClick={() => toggleUserSort('input_tokens')} className="flex w-full items-center justify-end gap-1.5 px-2.5 py-1.5">
                                {isZh ? '输入' : 'Input'}
                                {renderSortIcon(userOrderBy === 'input_tokens', userDirection)}
                              </button>
                            </th>
                            <th className="text-right font-normal">
                              <button type="button" onClick={() => toggleUserSort('output_tokens')} className="flex w-full items-center justify-end gap-1.5 px-2.5 py-1.5">
                                {isZh ? '输出' : 'Output'}
                                {renderSortIcon(userOrderBy === 'output_tokens', userDirection)}
                              </button>
                            </th>
                            <th className="text-right font-normal">
                              <button type="button" onClick={() => toggleUserSort('total_tokens')} className="flex w-full items-center justify-end gap-1.5 px-2.5 py-1.5">
                                {isZh ? '总计' : 'Total'}
                                {renderSortIcon(userOrderBy === 'total_tokens', userDirection)}
                              </button>
                            </th>
                            <th className="text-right font-normal">
                              <button type="button" onClick={() => toggleUserSort('percentage')} className="flex w-full items-center justify-end gap-1.5 px-2.5 py-1.5">
                                {selectedMetric === 'tokens'
                                  ? isZh
                                    ? 'Token 占比'
                                    : 'Token share'
                                  : isZh
                                    ? '消息占比'
                                    : 'Message share'}
                                {renderSortIcon(userOrderBy === 'percentage', userDirection)}
                              </button>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {paginatedUsers.map((u, idx) => {
                            const globalIdx = (userPage - 1) * perPage + idx;
                            const shareVal =
                              selectedMetric === 'tokens' ? u.total_tokens : u.count;
                            const displayName =
                              u.name ||
                              u.email ||
                              (u.user_id ? u.user_id.slice(0, 8) : isZh ? '匿名用户' : 'Anonymous');
                            return (
                              <tr
                                key={u.user_id ?? `anon-${idx}`}
                                onClick={() =>
                                  setSelectedUser({ id: u.user_id, name: u.name, email: u.email })
                                }
                                className="cursor-pointer transition-colors hover:bg-gray-50 dark:hover:bg-gray-800/60"
                              >
                                <td
                                  className={`px-3 py-2.5 ${
                                    globalIdx === 0
                                      ? 'font-semibold text-[#0e385f] dark:text-[#5ba4e5]'
                                      : globalIdx < 3
                                        ? 'font-medium text-gray-700 dark:text-gray-300'
                                        : 'text-gray-400'
                                  }`}
                                >
                                  {globalIdx + 1}
                                </td>
                                <td className="px-3 py-2.5 text-gray-900 dark:text-white">
                                  <div className="flex min-w-0 items-center gap-2.5">
                                    {u.profile_image_url ? (
                                      <img
                                        src={u.profile_image_url}
                                        alt=""
                                        className="size-6 shrink-0 rounded-full object-cover"
                                      />
                                    ) : (
                                      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-gray-100 text-gray-500 dark:bg-gray-800">
                                        <UserIcon className="size-3.5" />
                                      </span>
                                    )}
                                    <span
                                      className="min-w-0 flex-1 truncate font-medium"
                                      title={u.email || displayName}
                                    >
                                      {displayName}
                                    </span>
                                  </div>
                                </td>
                                <td
                                  className={`px-3 py-2.5 text-right ${
                                    selectedMetric === 'messages'
                                      ? 'font-semibold text-[#0e385f] dark:text-[#5ba4e5]'
                                      : 'font-medium text-gray-800 dark:text-gray-200'
                                  }`}
                                >
                                  {u.count.toLocaleString()}
                                </td>
                                <td className="px-3 py-2.5 text-right">
                                  {formatCompact(u.input_tokens, isZh)}
                                </td>
                                <td className="px-3 py-2.5 text-right">
                                  {formatCompact(u.output_tokens, isZh)}
                                </td>
                                <td
                                  className={`px-3 py-2.5 text-right ${
                                    selectedMetric === 'tokens'
                                      ? 'font-semibold text-[#0e385f] dark:text-[#5ba4e5]'
                                      : 'font-medium text-gray-800 dark:text-gray-200'
                                  }`}
                                >
                                  {formatCompact(u.total_tokens, isZh)}
                                </td>
                                <td className="px-3 py-2.5 text-right">
                                  <div className="flex items-center justify-end gap-2.5">
                                    <div className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
                                      <div
                                        className="h-full rounded-full bg-[#0e385f]/70 dark:bg-[#5ba4e5]/80"
                                        style={{
                                          width: `${metricTotal > 0 ? (shareVal / metricTotal) * 100 : 0}%`,
                                        }}
                                      />
                                    </div>
                                    <span className="w-14 shrink-0 whitespace-nowrap font-medium text-gray-700 dark:text-gray-200">
                                      {usageShare(shareVal, metricTotal)}
                                    </span>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                          {sortedUsers.length === 0 && (
                            <tr>
                              <td colSpan={7} className="px-3 py-6 text-center text-gray-400">
                                {isZh ? '暂无数据' : 'No data'}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                    <AnalyticsPagination
                      page={userPage}
                      total={sortedUsers.length}
                      perPage={perPage}
                      onPageChange={setUserPage}
                      onPerPageChange={setPerPage}
                      isZh={isZh}
                      disabled={loading}
                    />
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
