import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, User as UserIcon } from 'lucide-react';
import {
  api,
  type AnalyticsModelUsersResponse,
  type AnalyticsSource,
  type AnalyticsUserModelsResponse,
} from '@/api/client';
import { Modal } from '@/components/ui/Modal';
import { PrimaryPillButton } from '@/components/ui/SettingPrimitives';
import { formatCompact, modelColor, usageShare } from './UsageChart';

type SortKey = 'name' | 'count' | 'temporary_count' | 'input_tokens' | 'output_tokens' | 'total_tokens' | 'share';

export function ModelUsersModal({
  open,
  model,
  startDate,
  endDate,
  groupId,
  source,
  metric,
  isZh,
  onClose,
  onSelectUser,
}: {
  open: boolean;
  model: { id: string; name: string } | null;
  startDate: number | null;
  endDate: number | null;
  groupId: string | null;
  source: AnalyticsSource;
  metric: 'messages' | 'tokens';
  isZh: boolean;
  onClose: () => void;
  onSelectUser: (user: { id: string | null; name?: string | null; email?: string | null }) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<AnalyticsModelUsersResponse | null>(null);
  const [orderBy, setOrderBy] = useState<SortKey>(metric === 'tokens' ? 'total_tokens' : 'count');
  const [direction, setDirection] = useState<'asc' | 'desc'>('desc');

  useEffect(() => {
    if (!open || !model?.id) return;
    let cancelled = false;
    setLoading(true);
    setOrderBy(metric === 'tokens' ? 'total_tokens' : 'count');
    setDirection('desc');
    api
      .getAnalyticsModelUsers(model.id, {
        start_date: startDate,
        end_date: endDate,
        group_id: groupId,
        source,
        metric,
      })
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch(() => {
        if (!cancelled) setData(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, model?.id, startDate, endDate, groupId, source, metric]);

  const toggleSort = (key: SortKey) => {
    if (orderBy === key) setDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setOrderBy(key);
      setDirection(key === 'name' ? 'asc' : 'desc');
    }
  };

  const denom = metric === 'tokens' ? (data?.total_tokens ?? 0) : (data?.total_calls ?? 0);

  const sortedRows = useMemo(() => {
    const list = [...(data?.users ?? [])];
    return list.sort((a, b) => {
      if (orderBy === 'name') {
        const na = a.name || a.email || a.user_id || '';
        const nb = b.name || b.email || b.user_id || '';
        return direction === 'asc' ? na.localeCompare(nb) : nb.localeCompare(na);
      }
      if (orderBy === 'share') {
        const va = metric === 'tokens' ? a.total_tokens : a.count;
        const vb = metric === 'tokens' ? b.total_tokens : b.count;
        return direction === 'asc' ? va - vb : vb - va;
      }
      const va = Number(a[orderBy] ?? 0);
      const vb = Number(b[orderBy] ?? 0);
      return direction === 'asc' ? va - vb : vb - va;
    });
  }, [data, orderBy, direction, metric]);

  const renderSortIcon = (key: SortKey) =>
    orderBy === key ? (
      direction === 'asc' ? (
        <ChevronUp className="size-3" />
      ) : (
        <ChevronDown className="size-3" />
      )
    ) : (
      <ChevronUp className="invisible size-3" />
    );

  return (
    <Modal
      open={open && Boolean(model)}
      onClose={onClose}
      title={model?.name || ''}
      maxWidthClass="max-w-3xl"
      footer={
        <PrimaryPillButton type="button" onClick={onClose}>
          {isZh ? '关闭' : 'Close'}
        </PrimaryPillButton>
      }
    >
      {data && !loading && (
        <dl className="mb-4 flex flex-wrap items-baseline gap-x-5 gap-y-1.5 text-[13px] text-gray-500 dark:text-gray-400">
          {[
            { label: isZh ? '调用' : 'Calls', val: data.total_calls.toLocaleString(), hi: metric === 'messages' },
            { label: isZh ? '临时' : 'Temporary', val: data.total_temporary_calls.toLocaleString(), hi: false },
            { label: isZh ? '用户' : 'Users', val: data.total.toLocaleString(), hi: false },
            { label: isZh ? '输入' : 'Input', val: formatCompact(data.total_input_tokens, isZh), hi: false },
            { label: isZh ? '输出' : 'Output', val: formatCompact(data.total_output_tokens, isZh), hi: false },
            { label: isZh ? '总计' : 'Total', val: formatCompact(data.total_tokens, isZh), hi: metric === 'tokens' },
          ].map((item) => (
            <div key={item.label} className="flex items-baseline gap-1.5 whitespace-nowrap">
              <dt>{item.label}</dt>
              <dd
                className={`tabular-nums ${
                  item.hi
                    ? 'font-semibold text-[#0e385f] dark:text-[#5ba4e5]'
                    : 'font-medium text-gray-900 dark:text-gray-100'
                }`}
              >
                {item.val}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {loading ? (
        <div className="py-12 text-center text-xs text-gray-400">
          {isZh ? '加载中...' : 'Loading...'}
        </div>
      ) : sortedRows.length === 0 ? (
        <div className="py-12 text-center text-xs text-gray-400">
          {isZh ? '暂无数据' : 'No data'}
        </div>
      ) : (
        <div className="max-h-[400px] overflow-auto">
          <table className="w-full table-auto text-left text-[13px] tabular-nums text-gray-500 dark:text-gray-400">
            <thead className="sticky top-0 bg-white text-xs text-gray-500 dark:bg-[#1c1c1f] dark:text-gray-400">
              <tr>
                <th className="w-8 px-2 py-2 font-normal">#</th>
                <th className="font-normal">
                  <button type="button" onClick={() => toggleSort('name')} className="flex w-full items-center gap-1 px-2 py-2">
                    {isZh ? '用户' : 'User'}
                    {renderSortIcon('name')}
                  </button>
                </th>
                <th className="text-right font-normal">
                  <button type="button" onClick={() => toggleSort('count')} className="flex w-full items-center justify-end gap-1 px-2 py-2">
                    {isZh ? '调用' : 'Calls'}
                    {renderSortIcon('count')}
                  </button>
                </th>
                <th className="text-right font-normal">
                  <button type="button" onClick={() => toggleSort('temporary_count')} className="flex w-full items-center justify-end gap-1 px-2 py-2">
                    {isZh ? '临时' : 'Temp'}
                    {renderSortIcon('temporary_count')}
                  </button>
                </th>
                <th className="text-right font-normal">
                  <button type="button" onClick={() => toggleSort('input_tokens')} className="flex w-full items-center justify-end gap-1 px-2 py-2">
                    {isZh ? '输入' : 'Input'}
                    {renderSortIcon('input_tokens')}
                  </button>
                </th>
                <th className="text-right font-normal">
                  <button type="button" onClick={() => toggleSort('output_tokens')} className="flex w-full items-center justify-end gap-1 px-2 py-2">
                    {isZh ? '输出' : 'Output'}
                    {renderSortIcon('output_tokens')}
                  </button>
                </th>
                <th className="text-right font-normal">
                  <button type="button" onClick={() => toggleSort('total_tokens')} className="flex w-full items-center justify-end gap-1 px-2 py-2">
                    {isZh ? '总计' : 'Total'}
                    {renderSortIcon('total_tokens')}
                  </button>
                </th>
                <th className="w-36 whitespace-nowrap text-right font-normal">
                  <button type="button" onClick={() => toggleSort('share')} className="flex w-full items-center justify-end gap-1 whitespace-nowrap px-2 py-2">
                    {metric === 'tokens' ? (isZh ? 'Token 占比' : 'Token share') : isZh ? '调用占比' : 'Call share'}
                    {renderSortIcon('share')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {sortedRows.map((row, idx) => {
                const shareVal = metric === 'tokens' ? row.total_tokens : row.count;
                const displayName =
                  row.name || row.email || (row.user_id ? row.user_id.slice(0, 8) : isZh ? '匿名用户' : 'Anonymous');
                return (
                  <tr
                    key={row.user_id ?? `anon-${idx}`}
                    onClick={() => onSelectUser({ id: row.user_id, name: row.name, email: row.email })}
                    className="cursor-pointer transition-colors hover:bg-gray-50 dark:hover:bg-gray-800/60"
                  >
                    <td className="px-2 py-2 text-gray-400">{idx + 1}</td>
                    <td className="px-2 py-2 text-gray-900 dark:text-white">
                      <div className="flex items-center gap-2">
                        {row.profile_image_url ? (
                          <img src={row.profile_image_url} alt="" className="size-5 shrink-0 rounded-full object-cover" />
                        ) : (
                          <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-gray-100 text-gray-500 dark:bg-gray-800">
                            <UserIcon className="size-3" />
                          </span>
                        )}
                        <span className="max-w-[11rem] truncate font-medium" title={row.email || undefined}>
                          {displayName}
                        </span>
                      </div>
                    </td>
                    <td className="px-2 py-2 text-right font-medium text-gray-900 dark:text-gray-100">
                      {row.count.toLocaleString()}
                    </td>
                    <td className="px-2 py-2 text-right">{row.temporary_count.toLocaleString()}</td>
                    <td className="px-2 py-2 text-right">{formatCompact(row.input_tokens, isZh)}</td>
                    <td className="px-2 py-2 text-right">{formatCompact(row.output_tokens, isZh)}</td>
                    <td className="px-2 py-2 text-right font-semibold text-[#0e385f] dark:text-[#5ba4e5]">
                      {formatCompact(row.total_tokens, isZh)}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <div className="h-1 w-12 shrink-0 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
                          <div
                            className="h-full rounded-full bg-[#0e385f] dark:bg-[#2a689e]"
                            style={{ width: `${denom > 0 ? Math.min(100, (shareVal / denom) * 100) : 0}%` }}
                          />
                        </div>
                        <span className="min-w-[3.25rem] shrink-0 whitespace-nowrap text-right text-gray-700 dark:text-gray-200">
                          {usageShare(shareVal, denom)}
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

export function UserModelsModal({
  open,
  user,
  startDate,
  endDate,
  source,
  metric,
  isZh,
  onClose,
  onSelectModel,
}: {
  open: boolean;
  user: { id: string | null; name?: string | null; email?: string | null } | null;
  startDate: number | null;
  endDate: number | null;
  source: AnalyticsSource;
  metric: 'messages' | 'tokens';
  isZh: boolean;
  onClose: () => void;
  onSelectModel: (model: { id: string; name: string }) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<AnalyticsUserModelsResponse | null>(null);
  const [orderBy, setOrderBy] = useState<SortKey>(metric === 'tokens' ? 'total_tokens' : 'count');
  const [direction, setDirection] = useState<'asc' | 'desc'>('desc');

  useEffect(() => {
    if (!open || !user) return;
    let cancelled = false;
    setLoading(true);
    setOrderBy(metric === 'tokens' ? 'total_tokens' : 'count');
    setDirection('desc');
    api
      .getAnalyticsUserModels(user.id, {
        start_date: startDate,
        end_date: endDate,
        source,
        metric,
      })
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch(() => {
        if (!cancelled) setData(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, user, startDate, endDate, source, metric]);

  const toggleSort = (key: SortKey) => {
    if (orderBy === key) setDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setOrderBy(key);
      setDirection(key === 'name' ? 'asc' : 'desc');
    }
  };

  const denom = metric === 'tokens' ? (data?.total_tokens ?? 0) : (data?.total_calls ?? 0);

  const sortedRows = useMemo(() => {
    const list = [...(data?.models ?? [])];
    return list.sort((a, b) => {
      if (orderBy === 'name') {
        return direction === 'asc' ? a.name.localeCompare(b.name) : b.name.localeCompare(a.name);
      }
      if (orderBy === 'share') {
        const va = metric === 'tokens' ? a.total_tokens : a.count;
        const vb = metric === 'tokens' ? b.total_tokens : b.count;
        return direction === 'asc' ? va - vb : vb - va;
      }
      const va = Number(a[orderBy] ?? 0);
      const vb = Number(b[orderBy] ?? 0);
      return direction === 'asc' ? va - vb : vb - va;
    });
  }, [data, orderBy, direction, metric]);

  const displayName =
    user?.name || user?.email || (user?.id ? user.id.slice(0, 8) : isZh ? '匿名用户' : 'Anonymous');

  const renderSortIcon = (key: SortKey) =>
    orderBy === key ? (
      direction === 'asc' ? (
        <ChevronUp className="size-3" />
      ) : (
        <ChevronDown className="size-3" />
      )
    ) : (
      <ChevronUp className="invisible size-3" />
    );

  return (
    <Modal
      open={open && Boolean(user)}
      onClose={onClose}
      title={displayName}
      subtitle={user?.name && user?.email ? user.email : undefined}
      maxWidthClass="max-w-3xl"
      footer={
        <PrimaryPillButton type="button" onClick={onClose}>
          {isZh ? '关闭' : 'Close'}
        </PrimaryPillButton>
      }
    >
      {data && !loading && (
        <dl className="mb-4 flex flex-wrap items-baseline gap-x-5 gap-y-1.5 text-[13px] text-gray-500 dark:text-gray-400">
          {[
            { label: isZh ? '调用' : 'Calls', val: data.total_calls.toLocaleString(), hi: metric === 'messages' },
            { label: isZh ? '临时' : 'Temporary', val: data.total_temporary_calls.toLocaleString(), hi: false },
            { label: isZh ? '模型' : 'Models', val: data.total.toLocaleString(), hi: false },
            { label: isZh ? '输入' : 'Input', val: formatCompact(data.total_input_tokens, isZh), hi: false },
            { label: isZh ? '输出' : 'Output', val: formatCompact(data.total_output_tokens, isZh), hi: false },
            { label: isZh ? '总计' : 'Total', val: formatCompact(data.total_tokens, isZh), hi: metric === 'tokens' },
          ].map((item) => (
            <div key={item.label} className="flex items-baseline gap-1.5 whitespace-nowrap">
              <dt>{item.label}</dt>
              <dd
                className={`tabular-nums ${
                  item.hi
                    ? 'font-semibold text-[#0e385f] dark:text-[#5ba4e5]'
                    : 'font-medium text-gray-900 dark:text-gray-100'
                }`}
              >
                {item.val}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {loading ? (
        <div className="py-12 text-center text-xs text-gray-400">
          {isZh ? '加载中...' : 'Loading...'}
        </div>
      ) : sortedRows.length === 0 ? (
        <div className="py-12 text-center text-xs text-gray-400">
          {isZh ? '暂无数据' : 'No data'}
        </div>
      ) : (
        <div className="max-h-[400px] overflow-auto">
          <table className="w-full table-auto text-left text-[13px] tabular-nums text-gray-500 dark:text-gray-400">
            <thead className="sticky top-0 bg-white text-xs text-gray-500 dark:bg-[#1c1c1f] dark:text-gray-400">
              <tr>
                <th className="w-8 px-2 py-2 font-normal">#</th>
                <th className="font-normal">
                  <button type="button" onClick={() => toggleSort('name')} className="flex w-full items-center gap-1 px-2 py-2">
                    {isZh ? '模型' : 'Model'}
                    {renderSortIcon('name')}
                  </button>
                </th>
                <th className="text-right font-normal">
                  <button type="button" onClick={() => toggleSort('count')} className="flex w-full items-center justify-end gap-1 px-2 py-2">
                    {isZh ? '调用' : 'Calls'}
                    {renderSortIcon('count')}
                  </button>
                </th>
                <th className="text-right font-normal">
                  <button type="button" onClick={() => toggleSort('temporary_count')} className="flex w-full items-center justify-end gap-1 px-2 py-2">
                    {isZh ? '临时' : 'Temp'}
                    {renderSortIcon('temporary_count')}
                  </button>
                </th>
                <th className="text-right font-normal">
                  <button type="button" onClick={() => toggleSort('input_tokens')} className="flex w-full items-center justify-end gap-1 px-2 py-2">
                    {isZh ? '输入' : 'Input'}
                    {renderSortIcon('input_tokens')}
                  </button>
                </th>
                <th className="text-right font-normal">
                  <button type="button" onClick={() => toggleSort('output_tokens')} className="flex w-full items-center justify-end gap-1 px-2 py-2">
                    {isZh ? '输出' : 'Output'}
                    {renderSortIcon('output_tokens')}
                  </button>
                </th>
                <th className="text-right font-normal">
                  <button type="button" onClick={() => toggleSort('total_tokens')} className="flex w-full items-center justify-end gap-1 px-2 py-2">
                    {isZh ? '总计' : 'Total'}
                    {renderSortIcon('total_tokens')}
                  </button>
                </th>
                <th className="w-36 whitespace-nowrap text-right font-normal">
                  <button type="button" onClick={() => toggleSort('share')} className="flex w-full items-center justify-end gap-1 whitespace-nowrap px-2 py-2">
                    {metric === 'tokens' ? (isZh ? 'Token 占比' : 'Token share') : isZh ? '调用占比' : 'Call share'}
                    {renderSortIcon('share')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {sortedRows.map((row, idx) => {
                const shareVal = metric === 'tokens' ? row.total_tokens : row.count;
                return (
                  <tr
                    key={row.model_id}
                    onClick={() => onSelectModel({ id: row.model_id, name: row.name })}
                    className="cursor-pointer transition-colors hover:bg-gray-50 dark:hover:bg-gray-800/60"
                  >
                    <td className="px-2 py-2 text-gray-400">{idx + 1}</td>
                    <td className="px-2 py-2 text-gray-900 dark:text-white">
                      <div className="flex items-center gap-2">
                        <span
                          className="size-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: modelColor(row.model_id) }}
                        />
                        <span className="max-w-[11rem] truncate font-medium" title={row.model_id}>
                          {row.name}
                        </span>
                      </div>
                    </td>
                    <td className="px-2 py-2 text-right font-medium text-gray-900 dark:text-gray-100">
                      {row.count.toLocaleString()}
                    </td>
                    <td className="px-2 py-2 text-right">{row.temporary_count.toLocaleString()}</td>
                    <td className="px-2 py-2 text-right">{formatCompact(row.input_tokens, isZh)}</td>
                    <td className="px-2 py-2 text-right">{formatCompact(row.output_tokens, isZh)}</td>
                    <td className="px-2 py-2 text-right font-semibold text-[#0e385f] dark:text-[#5ba4e5]">
                      {formatCompact(row.total_tokens, isZh)}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <div className="h-1 w-12 shrink-0 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
                          <div
                            className="h-full rounded-full bg-[#0e385f] dark:bg-[#2a689e]"
                            style={{ width: `${denom > 0 ? Math.min(100, (shareVal / denom) * 100) : 0}%` }}
                          />
                        </div>
                        <span className="min-w-[3.25rem] shrink-0 whitespace-nowrap text-right text-gray-700 dark:text-gray-200">
                          {usageShare(shareVal, denom)}
                        </span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
