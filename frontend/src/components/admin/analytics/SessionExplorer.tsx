import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, ExternalLink, Search, User as UserIcon, X } from 'lucide-react';
import {
  api,
  type AnalyticsSessionDetailResponse,
  type AnalyticsSessionItem,
  type AnalyticsSessionOverview,
} from '@/api/client';
import { Modal } from '@/components/ui/Modal';
import { PillSelect, PrimaryPillButton } from '@/components/ui/SettingPrimitives';
import { AnalyticsPagination } from './AnalyticsPagination';
import { formatCompact, modelColor } from './UsageChart';

const SESSION_TOKEN_RANGES = [
  { min: 0, max: 1, label: '0' },
  { min: 1, max: 1000, label: '<1K' },
  { min: 1000, max: 10000, label: '1K–10K' },
  { min: 10000, max: 100000, label: '10K–100K' },
  { min: 100000, max: 1000000, label: '100K–1M' },
  { min: 1000000, max: null as number | null, label: '≥1M' },
];

type SessionOrder = 'title' | 'user' | 'recent' | 'responses' | 'tokens' | 'errors' | 'duration';

function formatSpan(seconds: number | null, isZh: boolean): string {
  if (seconds === null) return isZh ? '未记录' : 'Not logged';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  return `${(seconds / 3600).toFixed(1)}h`;
}

function formatDateTime(ts: number | null, isZh: boolean): string {
  if (!ts) return '-';
  const d = new Date(ts * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return isZh
    ? `${d.getMonth() + 1}月${d.getDate()}日 ${p(d.getHours())}:${p(d.getMinutes())}`
    : `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function SessionExplorer({
  startDate,
  endDate,
  groupId,
  modelNames,
  isZh,
}: {
  startDate: number | null;
  endDate: number | null;
  groupId: string | null;
  modelNames: Record<string, string>;
  isZh: boolean;
}) {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [modelId, setModelId] = useState('');
  const [tokenRange, setTokenRange] = useState<number | null>(null);
  const [orderBy, setOrderBy] = useState<SessionOrder>('tokens');
  const [direction, setDirection] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);

  const [items, setItems] = useState<AnalyticsSessionItem[]>([]);
  const [total, setTotal] = useState(0);
  const [overview, setOverview] = useState<AnalyticsSessionOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);

  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detail, setDetail] = useState<AnalyticsSessionDetailResponse | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), 200);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    setTokenRange(null);
    setPage(1);
  }, [startDate, endDate, groupId, debouncedQuery, modelId]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const rangeObj = tokenRange !== null ? SESSION_TOKEN_RANGES[tokenRange] : null;
    api
      .getAnalyticsSessions({
        start_date: startDate,
        end_date: endDate,
        group_id: groupId,
        query: debouncedQuery || undefined,
        model_id: modelId || undefined,
        order_by: orderBy,
        direction,
        token_min: rangeObj ? rangeObj.min : undefined,
        token_max: rangeObj && rangeObj.max !== null ? rangeObj.max : undefined,
        skip: (page - 1) * perPage,
        limit: perPage,
      })
      .then((res) => {
        if (cancelled) return;
        setItems(res.items || []);
        setTotal(res.total || 0);
        setOverview(res.overview || null);
        setHasLoaded(true);
      })
      .catch(() => {
        if (!cancelled) {
          setItems([]);
          setTotal(0);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [startDate, endDate, groupId, debouncedQuery, modelId, tokenRange, orderBy, direction, page, perPage]);

  useEffect(() => {
    if (!activeSessionId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    api
      .getAnalyticsSessionDetail(activeSessionId)
      .then((res) => {
        if (!cancelled) setDetail(res);
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSessionId]);

  const toggleSort = (key: SessionOrder) => {
    if (orderBy === key) setDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setOrderBy(key);
      setDirection(key === 'title' || key === 'user' ? 'asc' : 'desc');
    }
    setPage(1);
  };

  const modelOptions = useMemo(
    () => [
      { value: '', label: isZh ? '全部模型' : 'All models' },
      ...Object.entries(modelNames)
        .sort((a, b) => a[1].localeCompare(b[1]))
        .map(([id, name]) => ({ value: id, label: name })),
    ],
    [modelNames, isZh]
  );

  const dist = overview?.token_distribution ?? [];
  const distPeak = Math.max(1, ...dist);
  const tickUnit = Math.max(1, 10 ** Math.floor(Math.log10(Math.max(1, distPeak / 4))));
  const distCeiling = Math.ceil(distPeak / 4 / tickUnit) * tickUnit * 4;

  const columns: { key: SessionOrder; label: string; numeric?: boolean }[] = [
    { key: 'title', label: isZh ? '会话' : 'Session' },
    { key: 'user', label: isZh ? '用户' : 'User' },
    { key: 'recent', label: isZh ? '最近活跃' : 'Last active' },
    { key: 'responses', label: isZh ? '回复' : 'Responses', numeric: true },
    { key: 'tokens', label: 'Tokens', numeric: true },
    { key: 'errors', label: isZh ? '错误' : 'Errors', numeric: true },
    { key: 'duration', label: isZh ? '时长' : 'Span', numeric: true },
  ];

  return (
    <div className="min-w-0 text-sm text-gray-500 dark:text-gray-400">
      {/* Session KPI summary + token distribution bar chart */}
      {overview && (
        <section className="mb-6">
          <dl className="flex flex-wrap items-baseline gap-x-7 gap-y-2">
            {[
              {
                label: isZh ? '会话' : 'Sessions',
                val: formatCompact(overview.sessions, isZh),
                emphasis: 'primary' as const,
              },
              {
                label: isZh ? '提问' : 'Prompts',
                val: formatCompact(overview.prompts, isZh),
                emphasis: 'normal' as const,
              },
              {
                label: isZh ? '已记录 Token' : 'Recorded tokens',
                val: overview.recorded_responses ? formatCompact(overview.tokens, isZh) : '-',
                emphasis: 'key' as const,
              },
              {
                label: isZh ? '错误率' : 'Error rate',
                val: overview.responses
                  ? `${((overview.errors / overview.responses) * 100).toFixed(1)}%`
                  : '-',
                emphasis: overview.errors > 0 ? ('warn' as const) : ('normal' as const),
              },
            ].map((stat) => (
              <div key={stat.label} className="flex items-baseline gap-2 whitespace-nowrap">
                <dt>{stat.label}</dt>
                <dd
                  className={`tabular-nums ${
                    stat.emphasis === 'primary'
                      ? 'text-base font-semibold text-[#0e385f] dark:text-[#5ba4e5]'
                      : stat.emphasis === 'key'
                        ? 'text-[15px] font-semibold text-gray-900 dark:text-white'
                        : stat.emphasis === 'warn'
                          ? 'text-sm font-semibold text-red-600 dark:text-red-400'
                          : 'text-sm font-medium text-gray-700 dark:text-gray-200'
                  }`}
                >
                  {stat.val}
                </dd>
              </div>
            ))}
          </dl>

          {dist.some((c) => c > 0) && (
            <div className="mt-6">
              <div className="mb-3 flex items-center justify-between gap-3 text-xs">
                <span>{isZh ? '按 Token 消耗分布' : 'Sessions by recorded token usage'}</span>
                {tokenRange !== null ? (
                  <button
                    type="button"
                    onClick={() => {
                      setTokenRange(null);
                      setPage(1);
                    }}
                    className="text-gray-700 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white"
                  >
                    {isZh ? '全部会话' : 'All sessions'}
                  </button>
                ) : (
                  <span>{isZh ? '会话' : 'Sessions'}</span>
                )}
              </div>
              <div className="relative h-40 pl-14">
                {[distCeiling, distCeiling * 0.75, distCeiling * 0.5, distCeiling * 0.25, 0].map(
                  (tickVal, idx) => (
                    <div
                      key={idx}
                      className="pointer-events-none absolute inset-x-0 flex translate-y-1/2 items-center gap-2"
                      style={{ bottom: `${(100 * tickVal) / distCeiling}%` }}
                    >
                      <span className="w-12 shrink-0 text-right text-xs tabular-nums">
                        {formatCompact(Math.round(tickVal), isZh)}
                      </span>
                      <span className="h-px flex-1 bg-gray-100 dark:bg-gray-800/60" />
                    </div>
                  )
                )}
                <div className="relative flex h-full">
                  {SESSION_TOKEN_RANGES.map((range, idx) => (
                    <button
                      key={range.label}
                      type="button"
                      disabled={!dist[idx]}
                      onClick={() => {
                        setTokenRange((cur) => (cur === idx ? null : idx));
                        setPage(1);
                      }}
                      className="relative flex min-w-0 flex-1 items-end justify-center focus:outline-none"
                    >
                      <span
                        className="relative w-3/4 max-w-12 rounded-t-[3px] bg-[#0e385f]/80 transition-opacity dark:bg-[#2a689e]"
                        style={{
                          height: `${(100 * (dist[idx] ?? 0)) / distCeiling}%`,
                          opacity: tokenRange === null || tokenRange === idx ? 1 : 0.28,
                        }}
                      >
                        {(dist[idx] ?? 0) > 0 && (
                          <span className="absolute bottom-full left-1/2 mb-1.5 w-max -translate-x-1/2 whitespace-nowrap text-xs font-medium tabular-nums text-gray-700 dark:text-gray-200">
                            {formatCompact(dist[idx], isZh)}
                          </span>
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="ml-14 mt-2 flex text-xs tabular-nums">
                {SESSION_TOKEN_RANGES.map((r) => (
                  <span key={r.label} className="min-w-0 flex-1 whitespace-nowrap text-center">
                    {r.label}
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Search & model filter bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex h-8 w-full items-center gap-2 rounded-full bg-black/[0.045] px-3.5 transition-colors focus-within:bg-black/[0.07] sm:w-64 dark:bg-white/[0.07] dark:focus-within:bg-white/[0.11]">
          <Search className="size-3.5 shrink-0 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isZh ? '搜索会话、用户或文件夹' : 'Search sessions, users or folders'}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-gray-900 outline-none placeholder:text-gray-400 dark:text-gray-100"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="shrink-0 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
        <PillSelect value={modelId} options={modelOptions} onChange={setModelId} />
      </div>

      {/* Sessions table */}
      <div className={`min-h-40 transition-opacity duration-150 ${loading && hasLoaded ? 'opacity-60' : ''}`}>
        {loading && !hasLoaded ? (
          <div className="space-y-2 py-4">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="h-10 animate-pulse rounded-lg bg-black/[0.04] dark:bg-white/[0.05]" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="py-12 text-center text-sm text-gray-400">
            {isZh ? '暂无符合条件的会话' : 'No sessions match these filters.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] table-fixed text-left text-sm tabular-nums whitespace-nowrap">
              <colgroup>
                <col className="w-[30%]" />
                <col className="w-[15%]" />
                <col className="w-[13%]" />
                <col className="w-[9%]" />
                <col className="w-[17%]" />
                <col className="w-[8%]" />
                <col className="w-[8%]" />
              </colgroup>
              <thead className="text-xs text-gray-500 dark:text-gray-400">
                <tr>
                  {columns.map((col) => (
                    <th key={col.key} className="font-normal">
                      <button
                        type="button"
                        onClick={() => toggleSort(col.key)}
                        className={`flex w-full cursor-pointer select-none items-center gap-1.5 px-3 py-2 font-normal ${
                          col.numeric ? 'justify-end' : 'justify-start'
                        }`}
                      >
                        {col.label}
                        {orderBy === col.key ? (
                          direction === 'asc' ? (
                            <ChevronUp className="size-3" />
                          ) : (
                            <ChevronDown className="size-3" />
                          )
                        ) : (
                          <ChevronUp className="invisible size-3" />
                        )}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.map((session) => (
                  <tr
                    key={session.id}
                    onClick={() => setActiveSessionId(session.id)}
                    className="cursor-pointer transition-colors hover:bg-gray-50 dark:hover:bg-gray-800/60"
                  >
                    <td className="px-3 py-2.5">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-gray-900 dark:text-gray-100" title={session.title}>
                          {session.title || (isZh ? '未命名对话' : 'Untitled chat')}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-xs text-gray-400 dark:text-gray-500">
                          <span className="truncate">
                            {session.folder_name ||
                              (session.model_id
                                ? modelNames[session.model_id] || session.model_id
                                : isZh
                                  ? '未记录模型'
                                  : 'No model recorded')}
                          </span>
                          {!session.folder_name && session.model_count > 1 && (
                            <span className="shrink-0">+{session.model_count - 1}</span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        {session.profile_image_url ? (
                          <img
                            src={session.profile_image_url}
                            alt=""
                            className="size-5 shrink-0 rounded-full object-cover"
                          />
                        ) : (
                          <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-gray-100 text-gray-500 dark:bg-gray-800">
                            <UserIcon className="size-3" />
                          </span>
                        )}
                        <span className="min-w-0 truncate text-gray-700 dark:text-gray-200">
                          {session.user_name || '-'}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5">{formatDateTime(session.last_active, isZh)}</td>
                    <td className="px-3 py-2.5 text-right font-medium text-gray-800 dark:text-gray-200">
                      {session.responses.toLocaleString()}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="flex items-center justify-end gap-2.5">
                        <span className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
                          {session.recorded_responses > 0 && overview && overview.max_tokens > 0 && (
                            <span
                              className="block h-full rounded-full"
                              style={{
                                width: `${(100 * session.tokens) / overview.max_tokens}%`,
                                backgroundColor:
                                  session.model_count === 1 && session.model_id
                                    ? modelColor(session.model_id)
                                    : '#0e385f',
                              }}
                            />
                          )}
                        </span>
                        <span
                          className={`min-w-12 ${
                            session.recorded_responses > 0
                              ? 'font-semibold text-[#0e385f] dark:text-[#5ba4e5]'
                              : 'text-gray-400'
                          }`}
                        >
                          {session.recorded_responses > 0 ? formatCompact(session.tokens, isZh) : '-'}
                        </span>
                      </div>
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right ${
                        session.errors > 0
                          ? 'font-semibold text-red-600 dark:text-red-400'
                          : 'text-gray-400'
                      }`}
                    >
                      {session.errors}
                    </td>
                    <td className="px-3 py-2.5 text-right">{formatSpan(session.span_seconds, isZh)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <AnalyticsPagination
        page={page}
        total={total}
        perPage={perPage}
        onPageChange={setPage}
        onPerPageChange={setPerPage}
        isZh={isZh}
        disabled={loading}
      />

      {/* Session Detail Modal */}
      <Modal
        open={Boolean(activeSessionId)}
        onClose={() => setActiveSessionId(null)}
        title={detail?.session.title || (isZh ? '会话详情' : 'Session details')}
        maxWidthClass="max-w-2xl"
        footer={
          <div className="flex w-full items-center justify-between">
            {detail ? (
              <a
                href={`/c/${encodeURIComponent(detail.session.id)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[13px] text-[#0e385f] hover:opacity-80 dark:text-[#5ba4e5]"
              >
                <span>{isZh ? '打开对话' : 'Open chat'}</span>
                <ExternalLink className="size-3.5" />
              </a>
            ) : (
              <span />
            )}
            <PrimaryPillButton type="button" onClick={() => setActiveSessionId(null)}>
              {isZh ? '关闭' : 'Close'}
            </PrimaryPillButton>
          </div>
        }
      >
        {detailLoading ? (
          <div className="py-12 text-center text-xs text-gray-400">
            {isZh ? '加载中...' : 'Loading...'}
          </div>
        ) : !detail ? (
          <div className="py-12 text-center text-xs text-gray-400">
            {isZh ? '无法加载会话详情' : 'Unable to load session.'}
          </div>
        ) : (
          <div className="space-y-4 text-[13px] text-gray-500 dark:text-gray-400">
            <dl className="flex flex-wrap items-baseline gap-x-5 gap-y-1.5 text-sm">
              <div className="flex gap-1.5">
                <dt>{isZh ? '用户' : 'User'}</dt>
                <dd className="font-medium text-gray-900 dark:text-white">
                  {detail.session.user_name || '-'}
                </dd>
              </div>
              <div className="flex gap-1.5">
                <dt>{isZh ? '提问' : 'Prompts'}</dt>
                <dd className="tabular-nums font-medium text-gray-900 dark:text-white">
                  {detail.session.prompts}
                </dd>
              </div>
              <div className="flex gap-1.5">
                <dt>{isZh ? '回复' : 'Responses'}</dt>
                <dd className="tabular-nums font-medium text-gray-900 dark:text-white">
                  {detail.session.responses}
                </dd>
              </div>
              <div className="flex gap-1.5">
                <dt>Tokens</dt>
                <dd className="tabular-nums font-semibold text-[#0e385f] dark:text-[#5ba4e5]">
                  {formatCompact(detail.session.tokens, isZh)}
                </dd>
              </div>
            </dl>

            <div className="max-h-[360px] space-y-1.5 overflow-y-auto">
              {detail.items.length === 0 ? (
                <div className="py-8 text-center text-xs text-gray-400">
                  {isZh ? '暂无调用记录' : 'No responses recorded'}
                </div>
              ) : (
                detail.items.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl px-3 py-2 transition-colors hover:bg-gray-50 dark:hover:bg-gray-800/50"
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className="size-2 shrink-0 rounded-full"
                        style={{
                          backgroundColor: item.model_id ? modelColor(item.model_id) : '#9ca3af',
                        }}
                      />
                      <span className="min-w-0 flex-1 truncate font-medium text-gray-900 dark:text-gray-100">
                        {item.model_name}
                      </span>
                      {item.is_error && (
                        <span className="text-xs font-medium text-red-600 dark:text-red-400">
                          {isZh ? '错误' : 'Error'}
                        </span>
                      )}
                      {item.total_tokens > 0 && (
                        <span className="shrink-0 text-xs tabular-nums text-[#0e385f] dark:text-[#5ba4e5]">
                          {formatCompact(item.total_tokens, isZh)} tokens
                        </span>
                      )}
                      <span className="shrink-0 text-xs tabular-nums text-gray-400">
                        {formatDateTime(item.created_at, isZh)}
                      </span>
                    </div>
                    {item.tool_calls.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-2 pl-4 text-xs text-gray-400">
                        {item.tool_calls.map((tc, i) => (
                          <span key={`${tc.name}-${i}`} className="rounded bg-black/[0.04] px-1.5 py-0.5 dark:bg-white/[0.06]">
                            {tc.name}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
