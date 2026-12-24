import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Ban,
  BookOpen,
  Check,
  ChevronRight,
  Clock,
  Copy,
  FileText,
  Globe,
  Info,
  Layers,
  Loader2,
  RotateCcw,
  ShieldAlert,
  ThumbsDown,
  ThumbsUp,
  Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import { api, type ChatMessageItem, type ChatSource, type ChatStatusItem } from '@/api/client';
import {
  buildFileMetaIndex,
  extractGeneratedArtifacts,
  GeneratedArtifacts,
} from '@/components/chat/GeneratedArtifacts';
import { MarkdownContent } from '@/components/chat/MarkdownContent';
import { FileTypeBadge, stripFileExtension } from '@/components/ui/FileTypeBadge';
import { Modal } from '@/components/ui/Modal';
import { useChatStore } from '@/stores/chat';
import { useUiStore } from '@/stores/ui';

interface MessagesProps {
  messages: ChatMessageItem[];
  streaming: boolean;
  onRegenerate: (assistantMsg: ChatMessageItem) => void;
  onFeedback: (assistantMsg: ChatMessageItem, val: number) => void;
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDurationMs(ms?: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '';
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
}

function getRelevanceMeta(score: number | undefined, isZh: boolean) {
  if (typeof score !== 'number' || Number.isNaN(score)) return null;
  const isPercentRange = score >= -1 && score <= 1;
  if (!isPercentRange) {
    return {
      isPercent: false as const,
      scoreText: score.toFixed(4),
      label: isZh ? '相关度得分' : 'Relevance score',
      tooltip: isZh
        ? `知识库检索相关度得分：${score.toFixed(4)}（数值越高表示与提问越相关）。`
        : `Retrieval relevance score: ${score.toFixed(4)} (higher indicates a stronger match).`,
      badgeClass: 'bg-black/[0.05] text-gray-600 dark:bg-white/[0.08] dark:text-gray-300',
      dotClass: 'bg-gray-400',
      barClass: 'bg-gray-400',
      percentage: 0,
    };
  }
  const percentage = Math.max(0, Math.min(100, Math.round(score * 10000) / 100));
  if (percentage >= 80) {
    const level = isZh ? '高度相关' : 'High relevance';
    return {
      isPercent: true as const,
      percentage,
      level,
      tooltip: isZh
        ? `该片段与您提问的语义匹配度为 ${percentage.toFixed(2)}%（${level}）。参考标准：≥80% 高度相关，60%–79% 较相关，40%–59% 一般相关，<40% 相关性较低。`
        : `Semantic match: ${percentage.toFixed(2)}% (${level}). Guide: 80%+ High, 60–79% Good, 40–59% Moderate, <40% Low.`,
      badgeClass: 'bg-emerald-500/[0.10] text-emerald-700 dark:bg-emerald-400/[0.12] dark:text-emerald-300',
      dotClass: 'bg-emerald-500 dark:bg-emerald-400',
      barClass: 'bg-emerald-500 dark:bg-emerald-400',
    };
  }
  if (percentage >= 60) {
    const level = isZh ? '较相关' : 'Good relevance';
    return {
      isPercent: true as const,
      percentage,
      level,
      tooltip: isZh
        ? `该片段与您提问的语义匹配度为 ${percentage.toFixed(2)}%（${level}）。参考标准：≥80% 高度相关，60%–79% 较相关，40%–59% 一般相关，<40% 相关性较低。`
        : `Semantic match: ${percentage.toFixed(2)}% (${level}). Guide: 80%+ High, 60–79% Good, 40–59% Moderate, <40% Low.`,
      badgeClass: 'bg-[#0e385f]/[0.08] text-[#0e385f] dark:bg-[#2a689e]/20 dark:text-[#84bdf0]',
      dotClass: 'bg-[#0e385f] dark:bg-[#5ea0da]',
      barClass: 'bg-[#0e385f] dark:bg-[#5ea0da]',
    };
  }
  if (percentage >= 40) {
    const level = isZh ? '一般相关' : 'Moderate relevance';
    return {
      isPercent: true as const,
      percentage,
      level,
      tooltip: isZh
        ? `该片段与您提问的语义匹配度为 ${percentage.toFixed(2)}%（${level}）。参考标准：≥80% 高度相关，60%–79% 较相关，40%–59% 一般相关，<40% 相关性较低。`
        : `Semantic match: ${percentage.toFixed(2)}% (${level}). Guide: 80%+ High, 60–79% Good, 40–59% Moderate, <40% Low.`,
      badgeClass: 'bg-amber-500/[0.11] text-amber-800 dark:bg-amber-400/[0.12] dark:text-amber-300',
      dotClass: 'bg-amber-500 dark:bg-amber-400',
      barClass: 'bg-amber-500 dark:bg-amber-400',
    };
  }
  const level = isZh ? '相关性较低' : 'Low relevance';
  return {
    isPercent: true as const,
    percentage,
    level,
    tooltip: isZh
      ? `该片段与您提问的语义匹配度为 ${percentage.toFixed(2)}%（${level}）。参考标准：≥80% 高度相关，60%–79% 较相关，40%–59% 一般相关，<40% 相关性较低。`
      : `Semantic match: ${percentage.toFixed(2)}% (${level}). Guide: 80%+ High, 60–79% Good, 40–59% Moderate, <40% Low.`,
    badgeClass: 'bg-rose-500/[0.10] text-rose-700 dark:bg-rose-400/[0.12] dark:text-rose-300',
    dotClass: 'bg-rose-500 dark:bg-rose-400',
    barClass: 'bg-rose-500 dark:bg-rose-400',
  };
}

function CitationSourcesBlock({ sources, isZh }: { sources: ChatSource[]; isZh: boolean }) {
  const [activeGroupKey, setActiveGroupKey] = useState<string | null>(null);

  const grouped = useMemo(() => {
    const map = new Map<string, { key: string; title: string; url?: string; isWeb: boolean; items: ChatSource[]; bestScore?: number }>();
    for (const src of sources) {
      const key = `${src.title || ''}::${src.url || ''}`;
      const existing = map.get(key);
      if (existing) {
        existing.items.push(src);
        if (typeof src.score === 'number' && (existing.bestScore === undefined || src.score > existing.bestScore)) {
          existing.bestScore = src.score;
        }
      } else {
        map.set(key, {
          key,
          title: src.title,
          url: src.url,
          isWeb: src.type === 'web' || Boolean(src.external),
          items: [src],
          bestScore: typeof src.score === 'number' ? src.score : undefined,
        });
      }
    }
    return Array.from(map.values()).map((g) => ({
      ...g,
      items: [...g.items].sort((a, b) => (b.score ?? -Infinity) - (a.score ?? -Infinity)),
    }));
  }, [sources]);

  const activeGroup = grouped.find((g) => g.key === activeGroupKey) ?? null;

  return (
    <>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {grouped.map((group) => {
          const rel = getRelevanceMeta(group.bestScore, isZh);
          return (
            <button
              key={group.key}
              type="button"
              title={rel ? `${group.title} · ${rel.tooltip}` : group.title}
              onClick={() => {
                if (group.isWeb && group.url && !group.items.some((i) => i.snippet)) {
                  window.open(group.url, '_blank', 'noreferrer');
                } else {
                  setActiveGroupKey(group.key);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.04] px-2.5 py-1 text-[11px] text-gray-700 transition hover:bg-black/[0.08] dark:bg-white/[0.07] dark:text-gray-200 dark:hover:bg-white/[0.11]"
            >
              {group.isWeb ? (
                <Globe className="size-3 shrink-0 text-sky-500" />
              ) : (
                <FileText className="size-3 shrink-0 text-[#0e385f] dark:text-[#84bdf0]" />
              )}
              <span className="max-w-[180px] truncate">{group.title}</span>
              {rel && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] tabular-nums leading-none ${rel.badgeClass}`}
                >
                  <span className={`size-1.5 rounded-full ${rel.dotClass}`} />
                  {rel.isPercent ? (
                    <span>
                      {isZh ? `相关度 ${rel.percentage.toFixed(1)}%` : `${rel.percentage.toFixed(1)}%`}
                      {' · '}
                      {rel.level}
                    </span>
                  ) : (
                    <span>{rel.scoreText}</span>
                  )}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <Modal
        open={Boolean(activeGroup)}
        onClose={() => setActiveGroupKey(null)}
        title={activeGroup?.title || (isZh ? '引用来源' : 'Citation')}
        size="lg"
      >
        {activeGroup && (
          <div className="space-y-3">
            {activeGroup.bestScore !== undefined && (
              <div className="border-b border-black/[0.05] pb-2.5 text-xs text-gray-500 dark:border-white/[0.06] dark:text-gray-400">
                {isZh
                  ? `命中 ${activeGroup.items.length} 个片段 · 相关度表示内容与提问的语义匹配程度，越高越相关`
                  : `${activeGroup.items.length} matched ${activeGroup.items.length === 1 ? 'excerpt' : 'excerpts'} · Relevance shows how closely each excerpt matches your question (higher is better).`}
              </div>
            )}

            <div className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
              {activeGroup.items.map((item, idx) => {
                const rel = getRelevanceMeta(item.score, isZh);
                return (
                  <div key={idx} className={idx === 0 ? 'pb-4' : 'py-4'}>
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[13px] font-medium text-gray-800 dark:text-gray-200">
                        <span>
                          {activeGroup.items.length > 1
                            ? isZh
                              ? `引用片段 ${idx + 1}`
                              : `Excerpt ${idx + 1}`
                            : isZh
                              ? '引用片段'
                              : 'Excerpt'}
                        </span>
                        {item.page !== undefined && item.page !== null && (
                          <span className="rounded-full bg-black/[0.04] px-2 py-0.5 text-[11px] font-normal tabular-nums text-gray-500 dark:bg-white/[0.06] dark:text-gray-400">
                            {isZh ? `第 ${item.page} 页` : `Page ${item.page}`}
                          </span>
                        )}
                      </div>

                      {rel && (
                        <span
                          title={rel.tooltip}
                          className={`inline-flex items-center gap-2 rounded-full px-2.5 py-0.5 text-xs font-normal tabular-nums ${rel.badgeClass}`}
                        >
                          {rel.isPercent && (
                            <span className="inline-flex h-1.5 w-9 overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/[0.12]">
                              <span
                                className={`h-full rounded-full ${rel.barClass}`}
                                style={{ width: `${Math.max(6, Math.min(100, rel.percentage))}%` }}
                              />
                            </span>
                          )}
                          <span>
                            {rel.isPercent
                              ? `${isZh ? '相关度' : 'Relevance'} ${rel.percentage.toFixed(1)}% · ${rel.level}`
                              : `${rel.label} ${rel.scoreText}`}
                          </span>
                        </span>
                      )}
                    </div>

                    <div className="whitespace-pre-wrap text-[13px] leading-relaxed text-gray-700 dark:text-gray-300">
                      {item.snippet}
                    </div>
                  </div>
                );
              })}
            </div>

            {activeGroup.url && (
              <div className="border-t border-black/[0.05] pt-3 text-right dark:border-white/[0.06]">
                <a
                  href={activeGroup.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs text-[#0e385f] hover:underline dark:text-[#84bdf0]"
                >
                  {isZh ? '打开原始链接 ↗' : 'Open source link ↗'}
                </a>
              </div>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}

function renderStatusIcon(st: ChatStatusItem, isRunning: boolean) {
  if (isRunning) {
    return <Loader2 className="size-3.5 animate-spin text-[#0e385f] dark:text-[#84bdf0]" />;
  }
  if (st.action === 'file_read' || st.action === 'file_analyze') {
    return <FileText className="size-3.5" strokeWidth={1.75} />;
  }
  if (st.action === 'skill_read') {
    return <Layers className="size-3.5" strokeWidth={1.75} />;
  }
  if (st.action === 'knowledge_search') {
    return <BookOpen className="size-3.5" strokeWidth={1.75} />;
  }
  if (st.action === 'web_search') {
    return <Globe className="size-3.5" strokeWidth={1.75} />;
  }
  return <Info className="size-3.5" strokeWidth={1.75} />;
}

function formatToolResult(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return trimmed;
  }
}

function AssistantMessage({
  msg,
  isLastMessage,
  streaming,
  modelName,
  isZh,
  copyLabel,
  regenerateLabel,
  onRegenerate,
  onFeedback,
  onOpenFile,
}: {
  msg: ChatMessageItem;
  isLastMessage: boolean;
  streaming: boolean;
  modelName: string;
  isZh: boolean;
  copyLabel: string;
  regenerateLabel: string;
  onRegenerate: (assistantMsg: ChatMessageItem) => void;
  onFeedback: (assistantMsg: ChatMessageItem, val: number) => void;
  onOpenFile: (fileId: string, filename: string) => void;
}) {
  const isGenerating = !msg.done;
  const visibleStatusHistory = useMemo(
    () =>
      (msg.status_history || []).filter(
        (item) =>
          item &&
          !item.hidden &&
          (item.action === 'thinking' ||
            item.action === 'tool_call' ||
            (typeof item.description === 'string' && item.description.trim().length > 0))
      ),
    [msg.status_history]
  );
  const toolCallMap = useMemo(() => {
    const map = new Map<string, NonNullable<ChatMessageItem['tool_calls']>[number]>();
    for (const tc of msg.tool_calls || []) {
      if (tc?.id) map.set(tc.id, tc);
    }
    return map;
  }, [msg.tool_calls]);

  const hasChronologicalThinking = useMemo(
    () => visibleStatusHistory.some((s) => s.action === 'thinking'),
    [visibleStatusHistory]
  );
  const anchoredToolCallIds = useMemo(() => {
    const ids = new Set<string>();
    for (const s of visibleStatusHistory) {
      if (s.action === 'tool_call' && s.tool_call_id) ids.add(s.tool_call_id);
    }
    return ids;
  }, [visibleStatusHistory]);
  const unanchoredToolCalls = useMemo(
    () => (msg.tool_calls || []).filter((tc) => !tc.id || !anchoredToolCallIds.has(tc.id)),
    [msg.tool_calls, anchoredToolCallIds]
  );

  const hasStatusHistory = visibleStatusHistory.length > 0;
  const hasToolCalls = Boolean(msg.tool_calls && msg.tool_calls.length > 0);
  const hasReasoning = Boolean(msg.reasoning && msg.reasoning.trim());
  const hasProcessContent = hasStatusHistory || hasReasoning || hasToolCalls;
  const totalStepCount = useMemo(() => {
    const statusOps = visibleStatusHistory.filter(
      (s) => s.action !== 'thinking' && s.action !== 'tool_call'
    ).length;
    return statusOps + (msg.tool_calls?.length || 0);
  }, [visibleStatusHistory, msg.tool_calls]);

  // Track live elapsed generation seconds and auto-collapse timeline once done (Antigravity style)
  const startedAtRef = useRef<number>(
    msg.created_at ? Math.min(msg.created_at * 1000, Date.now()) : Date.now()
  );
  const [liveSeconds, setLiveSeconds] = useState(0);
  const [frozenSeconds, setFrozenSeconds] = useState<number | null>(null);
  const [processExpanded, setProcessExpanded] = useState(isGenerating);
  // Explicit user overrides per thinking step; undefined => expanded while actively streaming, collapsed once done
  const [thinkingOverrides, setThinkingOverrides] = useState<Record<string, boolean>>({});
  const [expandedToolIds, setExpandedToolIds] = useState<Record<string, boolean>>({});
  const [copiedToolKey, setCopiedToolKey] = useState<string | null>(null);
  const [resolvingApprovals, setResolvingApprovals] = useState<Record<string, 'approve' | 'approve_all' | 'reject'>>({});
  const [copied, setCopied] = useState(false);
  const prevDoneRef = useRef(Boolean(msg.done));

  useEffect(() => {
    const currentDone = Boolean(msg.done);
    if (currentDone !== prevDoneRef.current) {
      if (currentDone) {
        const elapsed = Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000));
        setFrozenSeconds(elapsed);
        setProcessExpanded(false);
      } else {
        startedAtRef.current = Date.now();
        setFrozenSeconds(null);
        setProcessExpanded(true);
      }
      prevDoneRef.current = currentDone;
    }
  }, [msg.done]);

  useEffect(() => {
    if (!isGenerating) return;
    const tick = () => {
      setLiveSeconds(Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1000)));
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [isGenerating]);

  const finalElapsedSeconds = useMemo(() => {
    if (isGenerating) return liveSeconds;
    const totalMs =
      (Number(msg.usage?.model_time_ms) || 0) + (Number(msg.usage?.tool_time_ms) || 0);
    if (totalMs > 0) return Math.max(1, Math.round(totalMs / 1000));
    if (frozenSeconds !== null) return frozenSeconds;
    return null;
  }, [isGenerating, liveSeconds, msg.usage?.model_time_ms, msg.usage?.tool_time_ms, frozenSeconds]);

  // Dynamic Antigravity-style live focus label shown in the compact header while running
  const liveFocusLabel = useMemo(() => {
    if (!isGenerating) return '';
    const waitingApproval = (msg.tool_calls || []).find((tc) => tc.status === 'requires_approval');
    if (waitingApproval) {
      return isZh
        ? `等待确认执行 ${waitingApproval.name}`
        : `Waiting for approval: ${waitingApproval.name}`;
    }
    const latestStatus =
      visibleStatusHistory.length > 0
        ? visibleStatusHistory[visibleStatusHistory.length - 1]
        : null;
    const runningTool = (msg.tool_calls || []).find((tc) => tc.status === 'running');
    if (latestStatus && latestStatus.done === false) {
      if (latestStatus.action === 'thinking') {
        return isZh ? '正在思考分析' : 'Thinking';
      }
      if (latestStatus.action === 'tool_call') {
        return isZh
          ? `正在执行 ${latestStatus.description}`
          : `Running ${latestStatus.description}`;
      }
      return latestStatus.description;
    }
    if (runningTool) {
      return isZh ? `正在执行 ${runningTool.name}` : `Running ${runningTool.name}`;
    }
    if (msg.content.trim()) {
      return isZh ? '正在生成回复' : 'Writing response';
    }
    if (hasReasoning) {
      return isZh ? '正在思考分析' : 'Thinking';
    }
    return isZh ? '正在准备响应' : 'Preparing';
  }, [isGenerating, visibleStatusHistory, msg.tool_calls, msg.content, hasReasoning, isZh]);

  const completedHeaderLabel = useMemo(() => {
    const timePart =
      finalElapsedSeconds !== null
        ? isZh
          ? `${finalElapsedSeconds}秒`
          : `${finalElapsedSeconds}s`
        : '';
    if (totalStepCount > 0) {
      if (isZh) {
        return timePart
          ? `已完成 ${timePart} · ${totalStepCount} 步`
          : `已完成 · ${totalStepCount} 步`;
      }
      return timePart
        ? `Worked for ${timePart} · ${totalStepCount} ${totalStepCount === 1 ? 'step' : 'steps'}`
        : `Completed · ${totalStepCount} ${totalStepCount === 1 ? 'step' : 'steps'}`;
    }
    if (hasReasoning) {
      if (isZh) return timePart ? `已思考 ${timePart}` : '已完成思考';
      return timePart ? `Thought for ${timePart}` : 'Thought';
    }
    if (isZh) return timePart ? `已完成 ${timePart}` : '已完成';
    return timePart ? `Worked for ${timePart}` : 'Completed';
  }, [finalElapsedSeconds, totalStepCount, hasReasoning, isZh]);

  const fileMetaById = useMemo(
    () => buildFileMetaIndex(msg.attachments, msg.tool_calls),
    [msg.attachments, msg.tool_calls]
  );

  const artifacts = useMemo(
    () => (msg.done ? extractGeneratedArtifacts(msg.attachments, msg.content, fileMetaById) : []),
    [msg.done, msg.attachments, msg.content, fileMetaById]
  );

  const showProcessHeader = isGenerating || hasProcessContent || finalElapsedSeconds !== null;
  const actionVisibility = isLastMessage ? 'visible' : 'hover-reveal';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  const handleCopyToolOutput = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedToolKey(key);
      setTimeout(() => setCopiedToolKey((cur) => (cur === key ? null : cur)), 1500);
    } catch {
      // ignore
    }
  };

  const renderToolCallNode = (
    tc: NonNullable<ChatMessageItem['tool_calls']>[number],
    idxKey: string
  ) => {
    const key = `${msg.id}-${tc.id || idxKey}`;
    const detailOpen = Boolean(expandedToolIds[key]);
    const dur = formatDurationMs(tc.duration_ms);
    const hasArgs = Boolean(tc.arguments && Object.keys(tc.arguments).length > 0);
    const formattedResult = formatToolResult(tc.result);
    const hasResult = formattedResult.length > 0;
    const canExpand = hasArgs || hasResult;
    const isPendingApproval = tc.status === 'requires_approval' && isGenerating;
    const isRunning = tc.status === 'running' && isGenerating;
    const isRejected = tc.status === 'rejected';
    const isError = tc.status === 'error';

    return (
      <div key={key} className="ibot-step-enter flex flex-col">
        <button
          type="button"
          aria-expanded={canExpand ? detailOpen : undefined}
          onClick={() =>
            canExpand &&
            setExpandedToolIds((prev) => ({ ...prev, [key]: !detailOpen }))
          }
          className={`group/step -mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.05] ${
            canExpand ? 'cursor-pointer' : 'cursor-default'
          }`}
        >
          <span className="flex size-3.5 shrink-0 items-center justify-center text-gray-400 dark:text-gray-500">
            {isPendingApproval ? (
              <ShieldAlert className="size-3.5 text-amber-500" />
            ) : isRunning ? (
              <Loader2 className="size-3.5 animate-spin text-[#0e385f] dark:text-[#84bdf0]" />
            ) : isRejected ? (
              <Ban className="size-3.5 text-gray-400 dark:text-gray-500" />
            ) : isError ? (
              <AlertCircle className="size-3.5 text-rose-500" />
            ) : (
              <Wrench className="size-3.5" strokeWidth={1.75} />
            )}
          </span>
          <span className="min-w-0 flex-1 truncate text-[0.8125rem] text-gray-700 transition-colors group-hover/step:text-gray-950 dark:text-gray-300 dark:group-hover/step:text-white">
            {isPendingApproval ? (
              <span className="text-amber-700 dark:text-amber-300">
                {isZh ? `等待确认执行 ${tc.name}...` : `Awaiting approval for ${tc.name}...`}
              </span>
            ) : isRunning ? (
              <span className="shimmer">
                {isZh ? `正在执行 ${tc.name}...` : `Running ${tc.name}...`}
              </span>
            ) : isRejected ? (
              <span className="text-gray-500 dark:text-gray-400">
                {isZh ? `已拒绝执行 ${tc.name}` : `Rejected ${tc.name}`}
              </span>
            ) : isZh ? (
              <>
                查看来自{' '}
                <span className="font-mono text-[0.76rem] text-gray-800 dark:text-gray-200">
                  {tc.name}
                </span>{' '}
                的结果
              </>
            ) : (
              <>
                Result from{' '}
                <span className="font-mono text-[0.76rem] text-gray-800 dark:text-gray-200">
                  {tc.name}
                </span>
              </>
            )}
            {dur && !isRunning && (
              <span className="ml-2 text-[0.72rem] tabular-nums text-gray-400 dark:text-gray-500">
                {dur}
              </span>
            )}
          </span>
          {canExpand && (
            <ChevronRight
              className={`size-3.5 shrink-0 text-gray-400 transition-transform duration-150 dark:text-gray-500 ${
                detailOpen ? 'rotate-90' : ''
              }`}
              strokeWidth={2}
            />
          )}
        </button>
        {detailOpen && canExpand && (
          <div className="my-1.5 ml-5 flex flex-col gap-3 rounded-xl bg-[#f5f6f8] px-3.5 py-3 dark:bg-white/[0.04]">
            {hasArgs && (
              <div>
                <div className="mb-1.5 text-[11px] font-medium text-gray-500 dark:text-gray-400">
                  {isZh ? '输入参数' : 'Arguments'}
                </div>
                <pre className="max-h-40 overflow-auto font-mono text-[11.5px] leading-relaxed text-gray-700 dark:text-gray-300">
                  {JSON.stringify(tc.arguments, null, 2)}
                </pre>
              </div>
            )}
            {hasResult && (
              <div className={hasArgs ? 'border-t border-black/[0.06] pt-2.5 dark:border-white/[0.07]' : ''}>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                    {isZh ? '返回结果' : 'Result'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyToolOutput(key, formattedResult)}
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-gray-400 transition hover:bg-black/[0.05] hover:text-gray-700 dark:hover:bg-white/[0.08] dark:hover:text-gray-200"
                  >
                    {copiedToolKey === key ? (
                      <Check className="size-3 text-emerald-500" />
                    ) : (
                      <Copy className="size-3" />
                    )}
                    <span>{copiedToolKey === key ? (isZh ? '已复制' : 'Copied') : isZh ? '复制' : 'Copy'}</span>
                  </button>
                </div>
                <pre className="max-h-64 overflow-auto font-mono text-[11.5px] leading-relaxed text-gray-700 whitespace-pre-wrap break-words dark:text-gray-300">
                  {formattedResult}
                </pre>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderThinkingBlock = (
    thinkKey: string,
    text: string,
    isStreamingStep: boolean,
    durationMs?: number
  ) => {
    const trimmed = text.trim();
    if (!trimmed && !isStreamingStep) return null;
    const isOpen =
      thinkingOverrides[thinkKey] !== undefined ? thinkingOverrides[thinkKey] : isStreamingStep;
    const durLabel = formatDurationMs(durationMs);

    return (
      <div key={thinkKey} className="ibot-step-enter flex flex-col gap-1">
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={() =>
            setThinkingOverrides((prev) => ({ ...prev, [thinkKey]: !isOpen }))
          }
          className="-ml-1.5 inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[0.8125rem] leading-5 text-gray-500 transition-colors select-none hover:bg-black/[0.04] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.05] dark:hover:text-gray-100"
        >
          {isStreamingStep ? (
            <Loader2 className="size-3.5 shrink-0 animate-spin text-[#0e385f] dark:text-[#84bdf0]" />
          ) : (
            <Clock className="size-3.5 shrink-0 text-gray-400 dark:text-gray-500" strokeWidth={1.75} />
          )}
          <span className={isStreamingStep ? 'shimmer' : ''}>
            {isStreamingStep
              ? isZh
                ? '正在思考...'
                : 'Thinking...'
              : isZh
                ? '思考过程'
                : 'Thought process'}
          </span>
          {durLabel && !isStreamingStep && (
            <span className="text-[0.72rem] tabular-nums text-gray-400 dark:text-gray-500">
              {durLabel}
            </span>
          )}
          <ChevronRight
            className={`size-3 text-gray-400 transition-transform duration-150 dark:text-gray-500 ${
              isOpen ? 'rotate-90' : ''
            }`}
            strokeWidth={2}
          />
        </button>
        {isOpen && trimmed && (
          <div className="reasoning-prose pl-5 text-[0.8125rem] leading-[1.7] text-gray-500 whitespace-pre-wrap dark:text-gray-400">
            {text}
          </div>
        )}
      </div>
    );
  };

  const renderTimelineItem = (st: ChatStatusItem, stIdx: number) => {
    // 1. Chronological per-step thinking block
    if (st.action === 'thinking') {
      const thinkKey = st.id || `think-${stIdx}`;
      const isStreamingStep = st.done === false && isGenerating;
      return renderThinkingBlock(thinkKey, st.content || '', isStreamingStep, st.duration_ms);
    }

    // 2. Chronological anchored tool call
    if (st.action === 'tool_call') {
      const matched = st.tool_call_id ? toolCallMap.get(st.tool_call_id) : undefined;
      if (matched) {
        return renderToolCallNode(matched, st.id || `tc-${stIdx}`);
      }
      return renderToolCallNode(
        {
          id: st.tool_call_id || st.id || `tc-${stIdx}`,
          name: st.description || 'tool',
          status: st.done ? 'done' : 'running',
          duration_ms: st.duration_ms,
        },
        st.id || `tc-${stIdx}`
      );
    }

    // 3. File read / skill load / RAG / Web / Tool progress step
    const isLatestInAll = stIdx === visibleStatusHistory.length - 1;
    const isItemRunning = isLatestInAll && st.done === false && isGenerating;
    const isClickableFile = Boolean(st.file_id && st.filename && st.action === 'file_read');
    const isSkillStep = Boolean(st.filename && st.action === 'skill_read');

    return (
      <div
        key={`${st.id || st.action || 'st'}-${stIdx}`}
        className="ibot-step-enter flex items-start gap-2 py-0.5 text-[0.8125rem] leading-5 text-gray-600 dark:text-gray-400"
      >
        <span className="mt-[3px] flex size-3.5 shrink-0 items-center justify-center text-gray-400 dark:text-gray-500">
          {renderStatusIcon(st, isItemRunning)}
        </span>
        {isClickableFile ? (
          <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
            <span className="shrink-0 text-gray-500 dark:text-gray-400">
              {isItemRunning
                ? isZh
                  ? '正在分析'
                  : 'Analyzing'
                : isZh
                  ? '已读取文件'
                  : 'Read file'}
            </span>
            <button
              type="button"
              onClick={() => onOpenFile(st.file_id!, st.filename!)}
              title={isZh ? '点击在右侧预览该文件' : 'Open in preview panel'}
              className="max-w-full cursor-pointer truncate font-medium text-[#0e385f] underline decoration-[#0e385f]/25 underline-offset-2 transition hover:decoration-[#0e385f]/80 dark:text-[#84bdf0] dark:decoration-[#84bdf0]/30 dark:hover:decoration-[#84bdf0]"
            >
              {st.filename}
            </button>
            {st.detail && (
              <span className="text-[0.75rem] tabular-nums text-gray-400 dark:text-gray-500">
                {st.detail}
              </span>
            )}
          </div>
        ) : isSkillStep ? (
          <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
            <span className="shrink-0 text-gray-500 dark:text-gray-400">
              {isZh ? '加载技能资源' : 'Loaded skill'}
            </span>
            <span className="font-mono text-[0.75rem] text-gray-700 dark:text-gray-200">
              {st.filename}
            </span>
            {st.detail && (
              <span className="text-[0.75rem] text-gray-400 dark:text-gray-500">
                {st.detail}
              </span>
            )}
          </div>
        ) : (
          <span className={`min-w-0 flex-1 ${isItemRunning ? 'shimmer' : ''}`}>
            {st.description}
          </span>
        )}
      </div>
    );
  };

  const pendingApprovals = useMemo(
    () =>
      isGenerating
        ? (msg.tool_calls || []).filter(
            (tc) => tc.status === 'requires_approval' && Boolean(tc.approval_id)
          )
        : [],
    [isGenerating, msg.tool_calls]
  );

  const handleResolveApproval = async (
    approvalId: string,
    action: 'approve' | 'approve_all' | 'reject'
  ) => {
    setResolvingApprovals((prev) => ({ ...prev, [approvalId]: action }));
    try {
      await api.resolveToolApproval(approvalId, action);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      setResolvingApprovals((prev) => {
        const next = { ...prev };
        delete next[approvalId];
        return next;
      });
    }
  };

  return (
    <div className="group flex w-full flex-col">
      {/* Avatar + Model Header (ResponseMessage.svelte parity) */}
      <div className="mb-2 flex items-center gap-2.5">
        <div
          className={`ibot-avatar-badge relative flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-full ring-1 ring-[#0E385F]/15 shadow-[0_1px_2px_rgba(14,56,95,0.14)] transition-all dark:ring-white/20 ${
            isGenerating ? 'ibot-avatar-thinking' : ''
          }`}
        >
          <img
            src="/ibot-avatar.png"
            alt="iBot"
            className="size-full object-cover"
            draggable={false}
          />
        </div>
        <span
          id="response-message-model-name"
          className="line-clamp-1 text-[0.9375rem] font-semibold tracking-tight text-gray-900 dark:text-gray-100"
        >
          {modelName}
        </span>
      </div>

      {/* Antigravity-style Live Focus Header + Strictly Chronological Timeline */}
      {showProcessHeader && (
        <div className="mb-2.5 flex flex-col">
          {hasProcessContent || isGenerating ? (
            <button
              type="button"
              aria-expanded={processExpanded}
              onClick={() => setProcessExpanded((v) => !v)}
              className="-ml-2 inline-flex max-w-full w-fit cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-[0.8125rem] leading-5 font-normal text-gray-500 transition-colors select-none hover:bg-black/[0.04] hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/[0.06] dark:hover:text-white"
            >
              {isGenerating && (
                <span className="ibot-live-dot size-1.5 shrink-0 rounded-full bg-[#0e385f] dark:bg-[#84bdf0]" />
              )}
              <span className={`truncate tabular-nums ${isGenerating ? 'shimmer' : ''}`}>
                {isGenerating ? liveFocusLabel : completedHeaderLabel}
              </span>
              {isGenerating && (
                <span className="shrink-0 text-[0.75rem] tabular-nums text-gray-400 dark:text-gray-500">
                  {isZh ? `${liveSeconds}秒` : `${liveSeconds}s`}
                </span>
              )}
              {hasProcessContent && (
                <ChevronRight
                  className={`size-3.5 shrink-0 text-gray-400 transition-transform duration-150 dark:text-gray-500 ${
                    processExpanded ? 'rotate-90' : ''
                  }`}
                  strokeWidth={2}
                />
              )}
            </button>
          ) : (
            <div className="inline-flex w-fit items-center py-0.5 text-[0.8125rem] leading-5 tabular-nums text-gray-500 select-none dark:text-gray-400">
              {completedHeaderLabel}
            </div>
          )}

          {processExpanded && hasProcessContent && (
            <div className="mt-1 flex flex-col gap-1 pl-2">
              {/* Unified strictly chronological items: File Read -> Think 1 -> Tool Call -> Tool Status -> Think 2 */}
              {visibleStatusHistory.map((st, idx) => renderTimelineItem(st, idx))}

              {/* Legacy fallbacks for older messages persisted prior to chronological status_history */}
              {!hasChronologicalThinking &&
                hasReasoning &&
                renderThinkingBlock('legacy-thinking', msg.reasoning || '', isGenerating)}
              {unanchoredToolCalls.map((tc, idx) =>
                renderToolCallNode(tc, `legacy-tc-${idx}`)
              )}
            </div>
          )}

          {/* Always-visible inline approval cards whenever a tool call pauses for user confirmation */}
          {pendingApprovals.length > 0 && (
            <div className="mt-2 space-y-2">
              {pendingApprovals.map((tc) => {
                const approvalId = tc.approval_id!;
                const busyAction = resolvingApprovals[approvalId];
                const hasArgs = Boolean(tc.arguments && Object.keys(tc.arguments).length > 0);
                return (
                  <div
                    key={approvalId}
                    className="ibot-step-enter rounded-2xl bg-[#f5f6f8] p-4 dark:bg-white/[0.045]"
                  >
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/12 text-amber-600 dark:text-amber-400">
                        <ShieldAlert className="size-4" strokeWidth={1.8} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-medium text-gray-900 dark:text-gray-100">
                            {isZh ? '需要确认后才能执行工具' : 'Confirm tool execution'}
                          </span>
                          <span className="rounded-full bg-black/[0.05] px-2 py-0.5 font-mono text-[11px] text-gray-700 dark:bg-white/[0.08] dark:text-gray-200">
                            {tc.kind === 'mcp' ? 'MCP · ' : ''}
                            {tc.label || tc.name}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                          {isZh
                            ? '请核对下方参数，确认无误后点击允许执行，或拒绝该调用。'
                            : 'Review the arguments below before allowing or rejecting this tool call.'}
                        </p>
                      </div>
                    </div>

                    {hasArgs && (
                      <div className="mt-3 border-t border-black/[0.06] pt-2.5 dark:border-white/[0.07]">
                        <div className="mb-1 text-[11px] font-medium text-gray-500 dark:text-gray-400">
                          {isZh ? '调用参数' : 'Arguments'}
                        </div>
                        <pre className="max-h-40 overflow-auto font-mono text-[11.5px] leading-relaxed text-gray-700 dark:text-gray-300">
                          {JSON.stringify(tc.arguments, null, 2)}
                        </pre>
                      </div>
                    )}

                    <div className="mt-3.5 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => void handleResolveApproval(approvalId, 'approve')}
                        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-[#0e385f] px-3.5 text-xs font-medium text-white transition hover:bg-[#0a2c4b] disabled:opacity-50 dark:bg-white dark:text-gray-900 dark:hover:bg-gray-200"
                      >
                        {busyAction === 'approve' ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Check className="size-3.5" />
                        )}
                        <span>{isZh ? '允许执行' : 'Allow'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => void handleResolveApproval(approvalId, 'approve_all')}
                        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-black/[0.05] px-3 text-xs text-gray-700 transition hover:bg-black/[0.09] disabled:opacity-50 dark:bg-white/[0.08] dark:text-gray-200 dark:hover:bg-white/[0.14]"
                      >
                        {busyAction === 'approve_all' && (
                          <Loader2 className="size-3.5 animate-spin" />
                        )}
                        <span>{isZh ? '本次回复全部允许' : 'Allow all this turn'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => void handleResolveApproval(approvalId, 'reject')}
                        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-rose-500/10 px-3 text-xs text-rose-600 transition hover:bg-rose-500/16 disabled:opacity-50 dark:text-rose-400"
                      >
                        {busyAction === 'reject' ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Ban className="size-3.5" />
                        )}
                        <span>{isZh ? '拒绝' : 'Reject'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Answer Body */}
      {msg.content && (
        <div id="response-content-container" className="relative flex w-full flex-col">
          <MarkdownContent content={msg.content} fileMetaById={fileMetaById} />
        </div>
      )}

      {/* Generated Artifacts: iBot "查看所有文件 (N)" collapsible artifact cards */}
      {artifacts.length > 0 && <GeneratedArtifacts files={artifacts} isZh={isZh} />}

      {/* Citations */}
      {msg.sources && msg.sources.length > 0 && (
        <CitationSourcesBlock sources={msg.sources} isZh={isZh} />
      )}

      {/* Action Bar (ResponseMessage.svelte parity: size-7 buttons, hover-reveal on earlier messages) */}
      {msg.done && (
        <div className="mt-1.5 flex items-center justify-start gap-0.5 text-gray-500/80 dark:text-gray-500/80">
          <button
            type="button"
            onClick={() => void handleCopy()}
            title={copyLabel}
            aria-label={copyLabel}
            className={`${actionVisibility} inline-flex size-7 shrink-0 items-center justify-center rounded-lg p-1.5 transition hover:bg-black/5 hover:text-gray-700 dark:hover:bg-white/5 dark:hover:text-gray-300`}
          >
            {copied ? (
              <Check className="size-3.5 text-emerald-500" />
            ) : (
              <Copy className="size-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => onFeedback(msg, 1)}
            aria-label="Good response"
            className={`${actionVisibility} inline-flex size-7 shrink-0 items-center justify-center rounded-lg p-1.5 transition hover:bg-black/5 dark:hover:bg-white/5 ${
              msg.feedback === 1 ? 'text-[#0e385f] dark:text-[#84bdf0]' : 'hover:text-gray-700 dark:hover:text-gray-300'
            }`}
          >
            <ThumbsUp className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onFeedback(msg, -1)}
            aria-label="Bad response"
            className={`${actionVisibility} inline-flex size-7 shrink-0 items-center justify-center rounded-lg p-1.5 transition hover:bg-black/5 dark:hover:bg-white/5 ${
              msg.feedback === -1 ? 'text-rose-500' : 'hover:text-gray-700 dark:hover:text-gray-300'
            }`}
          >
            <ThumbsDown className="size-3.5" />
          </button>
          <button
            type="button"
            disabled={streaming}
            onClick={() => onRegenerate(msg)}
            title={regenerateLabel}
            aria-label={regenerateLabel}
            className={`${actionVisibility} inline-flex size-7 shrink-0 items-center justify-center rounded-lg p-1.5 transition hover:bg-black/5 hover:text-gray-700 disabled:opacity-40 dark:hover:bg-white/5 dark:hover:text-gray-300`}
          >
            <RotateCcw className="size-3.5" />
          </button>
          {msg.usage?.total_tokens ? (
            <span
              className={`${actionVisibility} ml-1.5 text-[11px] tabular-nums text-gray-400 select-none dark:text-gray-500`}
            >
              {msg.usage.total_tokens} tokens
              {msg.usage.tps ? ` · ${msg.usage.tps} tok/s` : ''}
            </span>
          ) : null}
        </div>
      )}
    </div>
  );
}

export function Messages({ messages, streaming, onRegenerate, onFeedback }: MessagesProps) {
  const { models, openPreview } = useChatStore();
  const { chatBubble, locale, t } = useUiStore();
  const isZh = locale === 'zh-CN';
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleOpenAttachment = (att: {
    id?: string;
    filename?: string;
    name?: string;
    url?: string;
    size_bytes?: number;
    size?: number;
    content_type?: string;
  }) => {
    const url = att.url || (att.id ? `/api/v1/files/${att.id}/download` : '');
    if (!url && !att.id) return;
    openPreview({
      fileId: att.id,
      name: att.filename || att.name || 'file',
      url,
      size: att.size_bytes ?? att.size,
      contentType: att.content_type,
    });
  };

  const handleCopyUser = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="mx-auto max-w-[50rem] space-y-6 px-4 pt-6 pb-8 sm:px-6">
      {messages.map((msg, msgIdx) => {
        if (msg.role === 'user') {
          return (
            <div key={msg.id} className="group user-message flex w-full flex-col">
              {msg.attachments && msg.attachments.length > 0 && (
                <div
                  className={`mb-1.5 flex flex-wrap gap-1.5 ${
                    chatBubble ? 'justify-end' : 'justify-start'
                  }`}
                >
                  {msg.attachments.map((att, idx) => (
                    <button
                      key={att.id || idx}
                      type="button"
                      title={att.filename || att.name}
                      onClick={() => handleOpenAttachment(att)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#f4f4f6] px-2.5 py-1.5 text-xs text-gray-700 transition hover:bg-[#ebebee] hover:text-gray-900 dark:bg-white/[0.07] dark:text-gray-200 dark:hover:bg-white/[0.11]"
                    >
                      <FileTypeBadge
                        filename={att.filename || att.name}
                        contentType={att.content_type}
                      />
                      <span className="max-w-[240px] truncate font-medium">
                        {stripFileExtension(att.filename || att.name)}
                      </span>
                      {(att.size_bytes || att.size) ? (
                        <span className="text-[10.5px] tabular-nums text-gray-400">
                          {formatFileSize(att.size_bytes || att.size)}
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
              )}

              {msg.content.trim() && (
                <div className={`flex w-full ${chatBubble ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={
                      chatBubble
                        ? 'max-w-[82%] rounded-[1.375rem] bg-gray-100/80 px-4 py-2.5 text-[0.90625rem] leading-6 text-gray-900 dark:bg-gray-850 dark:text-gray-100'
                        : 'w-full py-1 text-[0.90625rem] leading-6 text-gray-900 dark:text-gray-100'
                    }
                  >
                    <div className="whitespace-pre-wrap">{msg.content}</div>
                  </div>
                </div>
              )}

              <div
                className={`hover-reveal mt-1 flex items-center gap-2 text-[11px] text-gray-400 ${
                  chatBubble ? 'justify-end' : 'justify-start'
                }`}
              >
                {msg.created_at && (
                  <span className="tabular-nums">
                    {new Date(msg.created_at * 1000).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                )}
                {msg.content.trim() && (
                  <button
                    type="button"
                    onClick={() => void handleCopyUser(msg.id, msg.content)}
                    className="rounded-md p-1 hover:bg-black/[0.05] hover:text-gray-700 dark:hover:bg-white/[0.08]"
                    title={t('chat.copy')}
                  >
                    {copiedId === msg.id ? (
                      <Check className="size-3 text-emerald-500" />
                    ) : (
                      <Copy className="size-3" />
                    )}
                  </button>
                )}
              </div>
            </div>
          );
        }

        const modelName =
          models.find((m) => m.id === msg.model_id)?.name || msg.model_id || 'iBot';

        return (
          <AssistantMessage
            key={msg.id}
            msg={msg}
            isLastMessage={msgIdx === messages.length - 1}
            streaming={streaming}
            modelName={modelName}
            isZh={isZh}
            copyLabel={t('chat.copy')}
            regenerateLabel={t('chat.regenerate')}
            onRegenerate={onRegenerate}
            onFeedback={onFeedback}
            onOpenFile={(fileId, filename) =>
              openPreview({
                fileId,
                name: filename,
                url: `/api/v1/files/${fileId}/download`,
              })
            }
          />
        );
      })}
    </div>
  );
}
