import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AnalyticsDailyBucket, AnalyticsGranularity } from '@/api/client';

export type ChartViewMode = 'volume' | 'calendar';

export function modelColor(id: string): string {
  let hash = 0;
  for (const ch of id) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) | 0;
  return `hsl(${((hash % 360) + 360) % 360} 65% 52%)`;
}

export function usageShare(value: number, total: number): string {
  if (total <= 0 || value <= 0) return '0%';
  const share = (value / total) * 100;
  if (share < 0.1) return '<0.1%';
  if (share >= 99.95) return '100%';
  return `${share.toFixed(1)}%`;
}

export function formatCompact(value: number, isZh: boolean): string {
  if (!Number.isFinite(value)) return '0';
  if (isZh) {
    if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(1).replace(/\.0$/, '')}亿`;
    if (value >= 10_000) return `${(value / 10_000).toFixed(1).replace(/\.0$/, '')}万`;
    return value.toLocaleString();
  }
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return value.toLocaleString();
}

function chartCeiling(max: number): number {
  if (max <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(max));
  return Math.ceil(max / step) * step;
}

function pad2(n: number) {
  return String(n).padStart(2, '0');
}

function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function formatAxisDate(dateStr: string, granularity: AnalyticsGranularity, isZh: boolean): string {
  const iso = dateStr.length === 10 ? `${dateStr}T00:00:00` : dateStr.replace(' ', 'T');
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return dateStr;
  if (granularity === 'daily') {
    return isZh
      ? `${d.getMonth() + 1}月${d.getDate()}日`
      : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return isZh
    ? `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`
    : `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${hm}`;
}

const CALENDAR_WEEKS = 53;

interface CalendarDay {
  date: string;
  models: Record<string, number>;
  value: number;
  inRange: boolean;
  level: 0 | 1 | 2 | 3 | 4;
}

const CAL_LEVEL_CLASSES = [
  'bg-slate-900/[0.065] dark:bg-white/[0.065]',
  'bg-sky-300 dark:bg-sky-900',
  'bg-sky-500 dark:bg-sky-600',
  'bg-sky-700 dark:bg-sky-400',
  'bg-[#0e385f] dark:bg-sky-200',
];

export function UsageChart({
  data,
  calendarData,
  granularity,
  metricLabel,
  modelNames,
  selectedModel,
  onSelectModel,
  view,
  isZh,
}: {
  data: AnalyticsDailyBucket[];
  calendarData: AnalyticsDailyBucket[];
  granularity: AnalyticsGranularity;
  metricLabel: string;
  modelNames: Record<string, string>;
  selectedModel: string | null;
  onSelectModel: (id: string | null) => void;
  view: ChartViewMode;
  isZh: boolean;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [chartWidth, setChartWidth] = useState(800);
  const [legendExpanded, setLegendExpanded] = useState(false);
  const [hoverInfo, setHoverInfo] = useState<{
    title: string;
    total: number;
    models: Record<string, number>;
    x: number;
    y: number;
    rectBottom: number;
    index?: number;
    calDate?: string;
  } | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setChartWidth(el.clientWidth || 800);
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setChartWidth(entry.contentRect.width || 800);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    setHoverInfo(null);
  }, [data, calendarData, selectedModel, view]);

  const nameOf = (id: string) => modelNames[id] || id;

  const activeData = view === 'calendar' ? calendarData : data;

  const { totals, ids } = useMemo(() => {
    const t: Record<string, number> = {};
    for (const bucket of activeData) {
      for (const [mid, val] of Object.entries(bucket.models)) {
        t[mid] = (t[mid] ?? 0) + val;
      }
    }
    const sorted = Object.keys(t).sort((a, b) => (t[b] ?? 0) - (t[a] ?? 0) || a.localeCompare(b));
    return { totals: t, ids: sorted };
  }, [activeData]);

  useEffect(() => {
    if (selectedModel && ids.length > 0 && !ids.includes(selectedModel)) {
      onSelectModel(null);
    }
  }, [selectedModel, ids, onSelectModel]);

  const visibleIds = useMemo(
    () => (selectedModel ? [selectedModel] : ids),
    [selectedModel, ids]
  );

  // Time-series points for volume & activity views
  const series = useMemo(
    () =>
      data.map((b) => {
        const filteredModels = selectedModel
          ? { [selectedModel]: b.models[selectedModel] ?? 0 }
          : b.models;
        const value = selectedModel
          ? (b.models[selectedModel] ?? 0)
          : Object.values(b.models).reduce((acc, v) => acc + v, 0);
        return { date: b.date, models: filteredModels, rawModels: b.models, value };
      }),
    [data, selectedModel]
  );

  const ceiling = useMemo(
    () => chartCeiling(series.reduce((m, p) => Math.max(m, p.value), 0)),
    [series]
  );

  const axisIndices = useMemo(() => {
    if (series.length === 0) return [];
    if (series.length === 1) return [0];
    const pts =
      chartWidth >= 480
        ? [0, Math.floor((series.length - 1) / 2), series.length - 1]
        : [0, series.length - 1];
    return [...new Set(pts)];
  }, [series.length, chartWidth]);

  // Fixed 53-week (12-month) full-width calendar grid decoupled from period filter
  const { calendarWeeks, calendarMonths, calCell, calRowGap } = useMemo(() => {
    const dailyMap = new Map<string, Record<string, number>>();
    for (const b of calendarData) {
      const key = b.date.slice(0, 10);
      let m = dailyMap.get(key);
      if (!m) {
        m = {};
        dailyMap.set(key, m);
      }
      for (const [mid, val] of Object.entries(b.models)) {
        m[mid] = (m[mid] ?? 0) + val;
      }
    }

    const now = new Date();
    const maxKey = toIsoDate(now);
    const endDow = now.getDay();
    const gridEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (6 - endDow));
    const gridStart = new Date(
      gridEnd.getFullYear(),
      gridEnd.getMonth(),
      gridEnd.getDate() - (CALENDAR_WEEKS * 7 - 1)
    );

    const rawDays: Omit<CalendarDay, 'level'>[] = [];
    let peak = 0;
    for (let i = 0; i < CALENDAR_WEEKS * 7; i++) {
      const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      const key = toIsoDate(d);
      const inRange = key <= maxKey;
      const rawModels = inRange ? (dailyMap.get(key) ?? {}) : {};
      const models = selectedModel
        ? { [selectedModel]: rawModels[selectedModel] ?? 0 }
        : rawModels;
      const value = selectedModel
        ? (rawModels[selectedModel] ?? 0)
        : Object.values(rawModels).reduce((acc, v) => acc + v, 0);
      if (inRange && value > peak) peak = value;
      rawDays.push({ date: key, models, value, inRange });
    }

    const weeks: CalendarDay[][] = [];
    for (let i = 0; i < rawDays.length; i += 7) {
      weeks.push(
        rawDays.slice(i, i + 7).map((d) => {
          let level: 0 | 1 | 2 | 3 | 4 = 0;
          if (d.inRange && d.value > 0 && peak > 0) {
            const ratio = Math.sqrt(d.value / peak);
            level = ratio <= 0.25 ? 1 : ratio <= 0.5 ? 2 : ratio <= 0.75 ? 3 : 4;
          }
          return { ...d, level };
        })
      );
    }

    const availW = Math.max(320, chartWidth);
    const cell = Math.max(
      6,
      Math.min(18, Math.floor((availW - (CALENDAR_WEEKS - 1) * 4) / CALENDAR_WEEKS))
    );
    const rowGap = Math.max(
      3,
      Math.min(
        6,
        Math.round((availW - CALENDAR_WEEKS * cell) / (CALENDAR_WEEKS - 1)),
        Math.floor((160 - 7 * cell) / 6)
      )
    );

    const months: { col: number; leftPct: number; label: string }[] = [];
    let lastPct = -100;
    let lastMonth = '';
    const minGapPct = chartWidth > 0 ? Math.max(7, (56 / chartWidth) * 100) : 10;
    for (let col = 0; col < weeks.length; col++) {
      const wk = weeks[col];
      const firstOfMonth = wk.find((d) => d.inRange && d.date.endsWith('-01'));
      const target = firstOfMonth ?? (col === 0 ? wk.find((d) => d.inRange) : undefined);
      if (!target) continue;
      const mKey = target.date.slice(0, 7);
      if (mKey === lastMonth) continue;
      const leftPct = (col / CALENDAR_WEEKS) * 100;
      if (leftPct > 95 || leftPct - lastPct < minGapPct) continue;
      lastMonth = mKey;
      lastPct = leftPct;
      const mNum = Number(target.date.slice(5, 7));
      months.push({
        col,
        leftPct,
        label: isZh
          ? `${mNum}月`
          : new Date(Number(target.date.slice(0, 4)), mNum - 1, 1).toLocaleString('en-US', {
              month: 'short',
            }),
      });
    }

    return { calendarWeeks: weeks, calendarMonths: months, calCell: cell, calRowGap: rowGap };
  }, [calendarData, selectedModel, chartWidth, isZh]);

  const legendColumns = Math.max(1, Math.floor((chartWidth + 16) / 256));
  const legendLimit = legendColumns * 2;
  const legendIds = legendExpanded ? ids : ids.slice(0, legendLimit);

  const toggleIsolate = (id: string) => {
    onSelectModel(selectedModel === id ? null : id);
  };

  return (
    <div ref={containerRef} className="min-w-0 text-[13px] font-normal text-gray-500 dark:text-gray-400">
      {/* Status row (fixed h-6) */}
      <div className="mb-2 flex h-6 min-w-0 items-center justify-between gap-3 text-xs tabular-nums">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate">
            {hoverInfo ? hoverInfo.title : selectedModel ? nameOf(selectedModel) : ''}
          </span>
          {selectedModel && !hoverInfo && (
            <button
              type="button"
              onClick={() => onSelectModel(null)}
              className="shrink-0 rounded-full px-1 text-gray-400 hover:text-gray-800 dark:hover:text-gray-100"
              aria-label={isZh ? '取消筛选' : 'Clear'}
            >
              ×
            </button>
          )}
        </div>
        <span className="shrink-0 whitespace-nowrap">
          {hoverInfo
            ? `${hoverInfo.total.toLocaleString()} ${metricLabel.toLowerCase()}`
            : metricLabel}
        </span>
      </div>

      {/* Plot area — strictly locked to h-40 (160px) across ALL 3 views to prevent jitter */}
      <div className="relative" onMouseLeave={() => setHoverInfo(null)}>
        {view === 'volume' && (
          <div className="relative h-40 pl-14">
            {[ceiling, ceiling * 0.75, ceiling * 0.5, ceiling * 0.25, 0].map((tickVal, idx) => (
              <div
                key={idx}
                className="pointer-events-none absolute inset-x-0 flex translate-y-1/2 items-center gap-2"
                style={{ bottom: `${(tickVal / ceiling) * 100}%` }}
              >
                <span className="w-12 shrink-0 text-right text-xs tabular-nums">
                  {formatCompact(Math.round(tickVal), isZh)}
                </span>
                <span className="h-px flex-1 bg-gray-100 dark:bg-gray-800/60" />
              </div>
            ))}
            <div className="relative flex h-full items-end gap-[2px]">
              {series.map((pt, idx) => {
                const stacked = visibleIds.filter((id) => (pt.models[id] ?? 0) > 0);
                const dimmed = hoverInfo?.index !== undefined && hoverInfo.index !== idx;
                return (
                  <button
                    key={pt.date}
                    type="button"
                    onMouseEnter={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      setHoverInfo({
                        title: formatAxisDate(pt.date, granularity, isZh),
                        total: pt.value,
                        models: pt.models,
                        x: rect.left + rect.width / 2,
                        y: rect.top,
                        rectBottom: rect.bottom,
                        index: idx,
                      });
                    }}
                    className="flex h-full min-w-0 flex-1 items-end justify-center focus:outline-none"
                  >
                    <span
                      className="flex h-full w-3/4 max-w-12 flex-col-reverse justify-start transition-opacity"
                      style={{ opacity: dimmed ? 0.42 : 1 }}
                    >
                      {stacked.map((id) => (
                        <span
                          key={id}
                          className="block w-full shrink-0"
                          style={{
                            height: `${(pt.models[id] / ceiling) * 100}%`,
                            backgroundColor: modelColor(id),
                          }}
                        />
                      ))}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {view === 'calendar' && (
          <div className="flex h-40 w-full min-w-0 items-center">
            <div className="flex w-full items-start justify-between">
              {calendarWeeks.map((week, colIdx) => (
                <div key={colIdx} className="flex shrink-0 flex-col" style={{ gap: `${calRowGap}px` }}>
                  {week.map((day) =>
                    day.inRange ? (
                      <button
                        key={day.date}
                        type="button"
                        onMouseEnter={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setHoverInfo({
                            title: isZh
                              ? `${Number(day.date.slice(5, 7))}月${Number(day.date.slice(8, 10))}日`
                              : new Date(`${day.date}T00:00:00`).toLocaleDateString('en-US', {
                                  month: 'short',
                                  day: 'numeric',
                                  year: 'numeric',
                                }),
                            total: day.value,
                            models: day.models,
                            x: rect.left + rect.width / 2,
                            y: rect.top,
                            rectBottom: rect.bottom,
                            calDate: day.date,
                          });
                        }}
                        className={`block rounded-[3px] transition-opacity focus:outline-none ${
                          selectedModel && day.level > 0 ? '' : CAL_LEVEL_CLASSES[day.level]
                        }`}
                        style={{
                          width: `${calCell}px`,
                          height: `${calCell}px`,
                          backgroundColor:
                            selectedModel && day.level > 0 ? modelColor(selectedModel) : undefined,
                          opacity:
                            (selectedModel && day.level > 0 ? 0.25 * day.level : 1) *
                            (hoverInfo?.calDate && hoverInfo.calDate !== day.date ? 0.55 : 1),
                        }}
                      />
                    ) : (
                      <span
                        key={day.date}
                        className="pointer-events-none block opacity-0"
                        style={{ width: `${calCell}px`, height: `${calCell}px` }}
                      />
                    )
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* X-axis row (fixed mt-2 h-5 across both views) */}
      <div
        className="relative mt-2 h-5 overflow-hidden text-xs tabular-nums"
        style={{
          marginLeft: view === 'calendar' ? '0' : '3.5rem',
        }}
      >
        {view === 'calendar'
          ? calendarMonths.map((m) => (
              <span
                key={m.col}
                className="absolute whitespace-nowrap"
                style={{ left: `${m.leftPct}%` }}
              >
                {m.label}
              </span>
            ))
          : axisIndices.map((idx) => (
              <span
                key={idx}
                className="absolute whitespace-nowrap"
                style={{
                  left:
                    series.length === 1
                      ? '50%'
                      : `${(idx / Math.max(1, series.length - 1)) * 100}%`,
                  transform:
                    series.length === 1
                      ? 'translateX(-50%)'
                      : idx === 0
                        ? 'none'
                        : idx === series.length - 1
                          ? 'translateX(-100%)'
                          : 'translateX(-50%)',
                }}
              >
                {formatAxisDate(series[idx].date, granularity, isZh)}
              </span>
            ))}
      </div>

      {/* Bottom model legend (no "All models" placeholder) */}
      {legendIds.length > 0 && (
        <div
          className="mt-2.5 grid items-center gap-x-4 gap-y-1 text-[13px]"
          style={{ gridTemplateColumns: `repeat(${legendColumns}, minmax(0, 1fr))` }}
        >
          {legendIds.map((id) => {
            const val = hoverInfo ? (hoverInfo.models[id] ?? 0) : (totals[id] ?? 0);
            return (
              <button
                key={id}
                type="button"
                onClick={() => toggleIsolate(id)}
                className="flex min-w-0 max-w-full items-center gap-2 py-1 text-left transition-opacity hover:text-gray-900 dark:hover:text-gray-100"
                style={{ opacity: selectedModel && selectedModel !== id ? 0.45 : 1 }}
              >
                <span className="size-2.5 shrink-0" style={{ backgroundColor: modelColor(id) }} />
                <span className="max-w-44 truncate" title={nameOf(id)}>
                  {nameOf(id)}
                </span>
                <span
                  className="ml-auto w-16 shrink-0 text-right tabular-nums text-gray-400 dark:text-gray-500"
                  title={val.toLocaleString()}
                >
                  {formatCompact(val, isZh)}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {ids.length > legendLimit && (
        <button
          type="button"
          onClick={() => setLegendExpanded((v) => !v)}
          className="mt-1 py-1 text-xs hover:text-gray-900 dark:hover:text-gray-100"
        >
          {legendExpanded ? (isZh ? '收起' : 'Show less') : isZh ? '显示更多' : 'Show more'}
        </button>
      )}

      {/* Portal dark tooltip */}
      {hoverInfo &&
        createPortal(
          (() => {
            const rows = Object.entries(hoverInfo.models)
              .filter(([, v]) => v > 0)
              .sort((a, b) => b[1] - a[1]);
            const estW = 264;
            const clampedLeft = Math.min(
              Math.max(hoverInfo.x, estW / 2 + 12),
              window.innerWidth - estW / 2 - 12
            );
            const showBelow = hoverInfo.y < 140;
            return (
              <div
                style={{
                  position: 'fixed',
                  left: clampedLeft,
                  top: showBelow ? hoverInfo.rectBottom + 8 : hoverInfo.y - 8,
                  transform: showBelow ? 'translate(-50%, 0)' : 'translate(-50%, -100%)',
                  zIndex: 10050,
                }}
                className="pointer-events-none w-64 max-w-[calc(100vw-1.5rem)] rounded-xl bg-[#181b22] px-3 py-2 text-xs leading-5 text-gray-100 shadow-[0_12px_30px_-6px_rgba(0,0,0,0.35)] dark:bg-[#232730]"
              >
                <div className="truncate text-gray-400">{hoverInfo.title}</div>
                <div className="mt-1 max-h-48 space-y-0.5 overflow-y-auto">
                  {rows.length > 0 ? (
                    rows.map(([mid, val]) => (
                      <div key={mid} className="flex items-center justify-between gap-3">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span
                            className="size-1.5 shrink-0"
                            style={{ backgroundColor: modelColor(mid) }}
                          />
                          <span className="min-w-0 truncate">{nameOf(mid)}</span>
                        </span>
                        <span className="shrink-0 whitespace-nowrap tabular-nums">
                          {val.toLocaleString()}{' '}
                          <span className="text-gray-400">({usageShare(val, hoverInfo.total)})</span>
                        </span>
                      </div>
                    ))
                  ) : (
                    <div className="text-gray-400">
                      {isZh ? '当日无记录' : 'No activity'}
                    </div>
                  )}
                </div>
              </div>
            );
          })(),
          document.body
        )}
    </div>
  );
}
