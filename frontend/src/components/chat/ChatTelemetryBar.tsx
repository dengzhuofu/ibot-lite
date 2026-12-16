import { useMemo, useState } from 'react';
import { Database, Gauge } from 'lucide-react';
import type { ChatMessageItem } from '@/api/client';
import { useUiStore } from '@/stores/ui';

interface ChatTelemetryBarProps {
  messages: ChatMessageItem[];
}

function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) {
    const v = n / 1_000_000;
    return v % 1 === 0 ? `${v.toFixed(0)}M` : `${v.toFixed(1)}M`;
  }
  if (n >= 1_000) {
    const v = n / 1_000;
    return v >= 100 ? `${Math.round(v)}K` : `${v.toFixed(1)}K`;
  }
  return String(Math.round(n));
}

function formatSeconds(ms: number): string {
  if (!ms || ms <= 0) return '0.0';
  return (ms / 1000).toFixed(1);
}

export function ChatTelemetryBar({ messages }: ChatTelemetryBarProps) {
  const { locale } = useUiStore();
  const isZh = locale === 'zh-CN';
  const [openCard, setOpenCard] = useState<'session' | 'tokens' | 'context' | null>(null);

  const stats = useMemo(() => {
    const assistantMsgs = messages.filter((m) => m.role === 'assistant');
    const turns = assistantMsgs.length;
    if (turns === 0) return null;

    let totalSteps = 0;
    let totalModelMs = 0;
    let totalToolMs = 0;
    let ttftSum = 0;
    let ttftCount = 0;
    let tpsWeightedSum = 0;
    let tpsWeight = 0;

    let promptTokens = 0;
    let cachedTokens = 0;
    let completionTokens = 0;

    let contextWindow = 131072;
    let lastSystemTokens = 0;
    let lastToolsTokens = 0;
    let lastMessagesTokens = 0;

    for (const m of assistantMsgs) {
      const u = (m.usage || {}) as Record<string, number>;
      const steps = Number(u.steps || 1);
      totalSteps += steps;
      const modelMs = Number(u.model_time_ms || 0);
      const toolMs = Number(u.tool_time_ms || 0);
      const ttftMs = Number(u.ttft_ms || 0);
      const tps = Number(u.tps || 0);

      totalModelMs += modelMs;
      totalToolMs += toolMs;
      if (ttftMs > 0) {
        ttftSum += ttftMs;
        ttftCount += 1;
      }

      const pTok = Number(u.prompt_tokens || 0);
      const cTok = Number(u.completion_tokens || 0);
      const cached = Number(u.cached_tokens || 0);
      promptTokens += pTok;
      cachedTokens += Math.min(cached, pTok);
      completionTokens += cTok;

      if (tps > 0) {
        const w = Math.max(1, cTok);
        tpsWeightedSum += tps * w;
        tpsWeight += w;
      }

      if (u.context_window && Number(u.context_window) > 0) {
        contextWindow = Number(u.context_window);
      }
      if (u.system_tokens !== undefined) lastSystemTokens = Number(u.system_tokens || 0);
      if (u.tools_tokens !== undefined) lastToolsTokens = Number(u.tools_tokens || 0);
      if (u.messages_tokens !== undefined) lastMessagesTokens = Number(u.messages_tokens || 0);
    }

    // Fallback estimates if messages came from older history without breakdown fields
    if (lastMessagesTokens === 0) {
      const totalChars = messages.reduce((acc, m) => acc + (m.content?.length || 0), 0);
      lastMessagesTokens = Math.max(1, Math.round(totalChars / 3.2));
    }

    const totalTokens = promptTokens + completionTokens;
    const uncachedInput = Math.max(0, promptTokens - cachedTokens);
    const cacheHitPct = promptTokens > 0 ? Math.round((cachedTokens / promptTokens) * 100) : 0;
    const avgTtftMs = ttftCount > 0 ? ttftSum / ttftCount : 0;
    const avgTps =
      tpsWeight > 0
        ? Math.round(tpsWeightedSum / tpsWeight)
        : totalModelMs > 0 && completionTokens > 0
          ? Math.round(completionTokens / (totalModelMs / 1000))
          : 0;

    const ctxUsed = lastSystemTokens + lastToolsTokens + lastMessagesTokens;
    const ctxPctRaw = contextWindow > 0 ? (ctxUsed / contextWindow) * 100 : 0;
    const ctxPct = ctxUsed > 0 ? Math.min(100, Math.max(1, Math.round(ctxPctRaw))) : 0;

    const segTotal = Math.max(1, contextWindow);
    const sysWidthPct = Math.min(100, (lastSystemTokens / segTotal) * 100);
    const toolsWidthPct = Math.min(100 - sysWidthPct, (lastToolsTokens / segTotal) * 100);
    const msgWidthPct = Math.min(
      100 - sysWidthPct - toolsWidthPct,
      (lastMessagesTokens / segTotal) * 100
    );

    return {
      turns,
      totalSteps,
      totalModelMs,
      totalToolMs,
      avgTtftMs,
      avgTps,
      promptTokens,
      cachedTokens,
      uncachedInput,
      completionTokens,
      totalTokens,
      cacheHitPct,
      contextWindow,
      ctxUsed,
      ctxPct,
      lastSystemTokens,
      lastToolsTokens,
      lastMessagesTokens,
      sysWidthPct,
      toolsWidthPct,
      msgWidthPct,
    };
  }, [messages]);

  if (!stats) return null;

  const ringRadius = 5.5;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - stats.ctxPct / 100);

  return (
    <div className="mx-auto flex w-full max-w-[48rem] flex-wrap items-center justify-center gap-1.5 px-4 pt-1.5 text-[11.5px] text-gray-500 select-none dark:text-gray-400">
      {/* 1. Session Stats & TPS */}
      <div
        className="relative"
        onMouseEnter={() => setOpenCard('session')}
        onMouseLeave={() => setOpenCard((c) => (c === 'session' ? null : c))}
      >
        <button
          type="button"
          onClick={() => setOpenCard((c) => (c === 'session' ? null : 'session'))}
          className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 transition-colors ${
            openCard === 'session'
              ? 'bg-black/[0.06] text-gray-800 dark:bg-white/[0.1] dark:text-gray-100'
              : 'hover:bg-black/[0.04] hover:text-gray-700 dark:hover:bg-white/[0.06] dark:hover:text-gray-200'
          }`}
        >
          <Gauge className="size-3.5 shrink-0 opacity-75" strokeWidth={1.75} />
          <span className="tabular-nums">
            {isZh
              ? `${stats.turns} 轮 ${stats.totalSteps} 步 · ${stats.avgTps} tok/s`
              : `${stats.turns} turn · ${stats.totalSteps} step · ${stats.avgTps} tok/s`}
          </span>
        </button>

        {openCard === 'session' && (
          <div className="absolute bottom-full left-1/2 z-40 mb-2 w-64 -translate-x-1/2 rounded-2xl bg-white p-3.5 text-xs text-gray-700 shadow-[0_14px_36px_-8px_rgba(14,56,95,0.2)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:text-gray-200 dark:ring-white/[0.08]">
            <div className="flex items-center justify-between pb-2.5 text-[12.5px] font-medium text-gray-900 dark:text-white">
              <span className="inline-flex items-center gap-1.5">
                <Gauge className="size-3.5 opacity-80" strokeWidth={1.8} />
                <span>{isZh ? '会话统计' : 'Session Stats'}</span>
              </span>
              <span className="tabular-nums">
                {isZh
                  ? `${stats.turns} 轮 ${stats.totalSteps} 步`
                  : `${stats.turns}T ${stats.totalSteps}S`}
              </span>
            </div>
            <div className="h-px bg-black/[0.06] dark:bg-white/[0.08]" />
            <div className="mt-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-gray-500 dark:text-gray-400">
                  {isZh ? '模型用时' : 'Model Time'}
                </span>
                <span className="tabular-nums text-gray-700 dark:text-gray-200">
                  {formatSeconds(stats.totalModelMs)}
                  {isZh ? '秒' : 's'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-gray-500 dark:text-gray-400">
                  {isZh ? '工具调用用时' : 'Tool Time'}
                </span>
                <span className="tabular-nums text-gray-700 dark:text-gray-200">
                  {formatSeconds(stats.totalToolMs)}
                  {isZh ? '秒' : 's'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-gray-500 dark:text-gray-400">
                  {isZh ? '首 token 平均 (TTFT)' : 'Avg TTFT'}
                </span>
                <span className="tabular-nums text-gray-700 dark:text-gray-200">
                  {formatSeconds(stats.avgTtftMs)}
                  {isZh ? '秒' : 's'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-gray-500 dark:text-gray-400">
                  {isZh ? '输出速度 (TPS)' : 'Output Speed (TPS)'}
                </span>
                <span className="tabular-nums text-gray-700 dark:text-gray-200">
                  {stats.avgTps} tok/s
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 2. Token Usage & Cache Hit Rate */}
      <div
        className="relative"
        onMouseEnter={() => setOpenCard('tokens')}
        onMouseLeave={() => setOpenCard((c) => (c === 'tokens' ? null : c))}
      >
        <button
          type="button"
          onClick={() => setOpenCard((c) => (c === 'tokens' ? null : 'tokens'))}
          className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 transition-colors ${
            openCard === 'tokens'
              ? 'bg-black/[0.06] text-gray-800 dark:bg-white/[0.1] dark:text-gray-100'
              : 'hover:bg-black/[0.04] hover:text-gray-700 dark:hover:bg-white/[0.06] dark:hover:text-gray-200'
          }`}
        >
          <Database className="size-3.5 shrink-0 opacity-75" strokeWidth={1.75} />
          <span className="tabular-nums">
            {isZh
              ? `${formatCompactTokens(stats.totalTokens)} tok · 缓存命中 ${stats.cacheHitPct}%`
              : `${formatCompactTokens(stats.totalTokens)} tok · Cache ${stats.cacheHitPct}%`}
          </span>
        </button>

        {openCard === 'tokens' && (
          <div className="absolute bottom-full left-1/2 z-40 mb-2 w-64 -translate-x-1/2 rounded-2xl bg-white p-3.5 text-xs text-gray-700 shadow-[0_14px_36px_-8px_rgba(14,56,95,0.2)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:text-gray-200 dark:ring-white/[0.08]">
            <div className="flex items-center justify-between pb-2.5 text-[12.5px] font-medium text-gray-900 dark:text-white">
              <span className="inline-flex items-center gap-1.5">
                <Database className="size-3.5 opacity-80" strokeWidth={1.8} />
                <span>{isZh ? 'Token 用量' : 'Token Usage'}</span>
              </span>
              <span className="tabular-nums">{stats.totalTokens.toLocaleString()} tok</span>
            </div>
            <div className="h-px bg-black/[0.06] dark:bg-white/[0.08]" />
            <div className="mt-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-gray-500 dark:text-gray-400">
                  {isZh ? '缓存命中' : 'Cache Hit'}
                </span>
                <span className="tabular-nums text-gray-700 dark:text-gray-200">
                  {stats.cacheHitPct}%
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-gray-500 dark:text-gray-400">
                  {isZh ? '未缓存输入' : 'Uncached Input'}
                </span>
                <span className="tabular-nums text-gray-700 dark:text-gray-200">
                  {stats.uncachedInput.toLocaleString()} tok
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-gray-500 dark:text-gray-400">
                  {isZh ? '缓存读取' : 'Cache Read'}
                </span>
                <span className="tabular-nums text-gray-700 dark:text-gray-200">
                  {stats.cachedTokens.toLocaleString()} tok
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-gray-500 dark:text-gray-400">
                  {isZh ? '输出' : 'Output'}
                </span>
                <span className="tabular-nums text-gray-700 dark:text-gray-200">
                  {stats.completionTokens.toLocaleString()} tok
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 3. Context Window Usage */}
      <div
        className="relative"
        onMouseEnter={() => setOpenCard('context')}
        onMouseLeave={() => setOpenCard((c) => (c === 'context' ? null : c))}
      >
        <button
          type="button"
          onClick={() => setOpenCard((c) => (c === 'context' ? null : 'context'))}
          className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 transition-colors ${
            openCard === 'context'
              ? 'bg-black/[0.06] text-gray-800 dark:bg-white/[0.1] dark:text-gray-100'
              : 'hover:bg-black/[0.04] hover:text-gray-700 dark:hover:bg-white/[0.06] dark:hover:text-gray-200'
          }`}
        >
          <svg className="size-3.5 -rotate-90 shrink-0" viewBox="0 0 16 16" aria-hidden="true">
            <circle
              cx="8"
              cy="8"
              r={ringRadius}
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.22"
              strokeWidth="2"
            />
            <circle
              cx="8"
              cy="8"
              r={ringRadius}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={ringCircumference}
              strokeDashoffset={ringOffset}
            />
          </svg>
          <span className="tabular-nums">{stats.ctxPct}%</span>
        </button>

        {openCard === 'context' && (
          <div className="absolute bottom-full left-1/2 z-40 mb-2 w-64 -translate-x-1/2 rounded-2xl bg-white p-3.5 text-xs text-gray-700 shadow-[0_14px_36px_-8px_rgba(14,56,95,0.2)] ring-1 ring-black/[0.06] dark:bg-[#232327] dark:text-gray-200 dark:ring-white/[0.08]">
            <div className="flex items-center justify-between text-[12.5px]">
              <span className="text-gray-500 dark:text-gray-400">
                {isZh ? '上下文已用' : 'Context Used'}{' '}
                <span className="font-medium text-gray-900 dark:text-white">{stats.ctxPct}%</span>
              </span>
              <span className="font-medium tabular-nums text-gray-900 dark:text-white">
                ~{formatCompactTokens(stats.ctxUsed)} / {formatCompactTokens(stats.contextWindow)}
              </span>
            </div>

            {/* Multi-segment bar */}
            <div className="mt-2.5 flex h-1.5 w-full overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
              {stats.lastSystemTokens > 0 && (
                <div
                  className="h-full bg-gray-400"
                  style={{ width: `${Math.max(1.5, stats.sysWidthPct)}%` }}
                />
              )}
              {stats.lastToolsTokens > 0 && (
                <div
                  className="h-full bg-violet-400"
                  style={{ width: `${Math.max(1.5, stats.toolsWidthPct)}%` }}
                />
              )}
              {stats.lastMessagesTokens > 0 && (
                <div
                  className="h-full bg-blue-500"
                  style={{ width: `${Math.max(1.5, stats.msgWidthPct)}%` }}
                />
              )}
            </div>

            <div className="mt-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-gray-600 dark:text-gray-300">
                  <span className="size-2 rounded-[3px] bg-gray-400" />
                  <span>{isZh ? '系统提示词' : 'System Prompt'}</span>
                </span>
                <span className="tabular-nums text-gray-700 dark:text-gray-200">
                  ~{formatCompactTokens(stats.lastSystemTokens)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-gray-600 dark:text-gray-300">
                  <span className="size-2 rounded-[3px] bg-violet-400" />
                  <span>{isZh ? '工具定义' : 'Tool Definitions'}</span>
                </span>
                <span className="tabular-nums text-gray-700 dark:text-gray-200">
                  ~{formatCompactTokens(stats.lastToolsTokens)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-gray-600 dark:text-gray-300">
                  <span className="size-2 rounded-[3px] bg-blue-500" />
                  <span>{isZh ? '对话消息' : 'Messages'}</span>
                </span>
                <span className="tabular-nums text-gray-700 dark:text-gray-200">
                  ~{formatCompactTokens(stats.lastMessagesTokens)}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
