import { useEffect, useState } from 'react';
import { History, Play, Plus, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api, type AutomationItem, type AutomationRunItem } from '@/api/client';
import { notifyUpdated } from '@/utils/notify';
import { Modal } from '@/components/ui/Modal';
import {
  PillSelect,
  PillSwitch,
  PrimaryPillButton,
  SecondaryPillButton,
} from '@/components/ui/SettingPrimitives';
import { useChatStore } from '@/stores/chat';
import { useUiStore } from '@/stores/ui';

export function AutomationsPage() {
  const { models, channels, refreshNotifications } = useChatStore();
  const { locale } = useUiStore();
  const isZh = locale === 'zh-CN';

  const [items, setItems] = useState<AutomationItem[]>([]);
  const [query, setQuery] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [historyTitle, setHistoryTitle] = useState('');
  const [historyRuns, setHistoryRuns] = useState<AutomationRunItem[] | null>(null);

  const [name, setName] = useState('');
  const [cron, setCron] = useState('0 9 * * 1-5');
  const [prompt, setPrompt] = useState('');
  const [modelId, setModelId] = useState('default');
  const [channelId, setChannelId] = useState('');
  const [notifyEmail, setNotifyEmail] = useState('');

  const load = async () => {
    setItems(await api.listAutomations().catch(() => []));
  };

  useEffect(() => {
    load();
  }, []);

  const filtered = items.filter(
    (a) => !query.trim() || a.name.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div className="flex h-full flex-col overflow-hidden bg-white dark:bg-gray-900">
      {/* Header matching 14_automations.png */}
      <div className="flex shrink-0 items-center justify-between px-5 pt-3.5 pb-1.5">
        <div className="flex items-center gap-2">
          <h1 className="text-[14px] font-normal text-gray-900 dark:text-white">
            {isZh ? '自动化任务' : 'Automations'}
          </h1>
          <span className="text-sm text-gray-400">{items.length}</span>
        </div>
        <PrimaryPillButton type="button" onClick={() => setCreateOpen(true)} className="!h-9 !px-4">
          <Plus className="size-3.5" />
          <span>{isZh ? '创建' : 'Create'}</span>
        </PrimaryPillButton>
      </div>

      {/* Borderless inline search matching 14_automations.png */}
      <div className="flex shrink-0 items-center justify-between px-5 py-1.5">
        <div className="flex flex-1 items-center gap-2 text-gray-400">
          <Search className="size-3.5 shrink-0" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isZh ? '搜索自动化任务' : 'Search automations'}
            className="w-full max-w-sm bg-transparent text-xs text-gray-800 outline-none placeholder:text-gray-400 dark:text-gray-200"
          />
        </div>
      </div>

      {/* Clean unboxed full-width rows matching 14_automations.png */}
      <div className="flex-1 overflow-y-auto px-5 py-2">
        {filtered.length === 0 ? (
          <div className="py-16 text-center text-xs text-gray-400">
            {isZh ? '暂无自动化任务，点击右上角「创建」添加定时工作流。' : 'No automations yet.'}
          </div>
        ) : (
          <div className="space-y-0.5">
            {filtered.map((a) => {
              const ch = channels.find((c) => c.id === a.notify_channel_id);
              return (
                <div
                  key={a.id}
                  className="group flex min-h-10 items-center justify-between gap-4 rounded-xl px-2.5 py-2 transition hover:bg-gray-50 dark:hover:bg-gray-850/60"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="truncate text-[0.875rem] text-gray-900 dark:text-gray-100">
                      {a.name}
                    </span>
                    {a.last_run_at && (
                      <span className="shrink-0 text-[11px] text-gray-400">
                        {new Date(a.last_run_at * 1000).toLocaleDateString()}
                      </span>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    <span className="hidden text-xs text-gray-400 sm:inline">
                      {a.cron_expr}
                      {ch ? ` · #${ch.name}` : ''}
                    </span>

                    <div className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
                      <button
                        type="button"
                        title="Run Now"
                        onClick={async () => {
                          try {
                            const res = await api.runAutomation(a.id);
                            toast.success(`Run ${res.status}`);
                            await refreshNotifications();
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : String(err));
                          }
                        }}
                        className="rounded-lg p-1.5 text-gray-500 hover:bg-black/[0.05] hover:text-gray-900 dark:hover:bg-white/[0.08]"
                      >
                        <Play className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        title="History"
                        onClick={async () => {
                          setHistoryTitle(a.name);
                          setHistoryRuns(await api.listAutomationRuns(a.id));
                        }}
                        className="rounded-lg p-1.5 text-gray-500 hover:bg-black/[0.05] hover:text-gray-900 dark:hover:bg-white/[0.08]"
                      >
                        <History className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Delete"
                        onClick={async () => {
                          await api.deleteAutomation(a.id);
                          await load();
                        }}
                        className="rounded-lg p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>

                    <PillSwitch
                      checked={a.is_active}
                      onChange={async (nextActive) => {
                        setItems((prev) =>
                          prev.map((x) => (x.id === a.id ? { ...x, is_active: nextActive } : x))
                        );
                        try {
                          await api.updateAutomation(a.id, { is_active: nextActive });
                          notifyUpdated(
                            isZh,
                            nextActive
                              ? isZh
                                ? '已启用自动化任务'
                                : 'Automation enabled'
                              : isZh
                                ? '已停用自动化任务'
                                : 'Automation paused'
                          );
                        } catch (err) {
                          setItems((prev) =>
                            prev.map((x) => (x.id === a.id ? { ...x, is_active: !nextActive } : x))
                          );
                          toast.error(err instanceof Error ? err.message : String(err));
                        }
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={isZh ? '新建自动化任务' : 'New Scheduled Automation'}
      >
        <div className="space-y-3 py-1">
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={isZh ? '任务名称' : 'Automation Name'}
              className="h-9 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
            />
            <input
              value={cron}
              onChange={(e) => setCron(e.target.value)}
              placeholder="Cron (0 9 * * 1-5)"
              className="h-9 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 font-mono text-xs outline-none"
            />
            <PillSelect
              value={modelId}
              onChange={setModelId}
              options={[
                { value: 'default', label: 'Default Model' },
                ...models.map((m) => ({ value: m.id, label: m.name })),
              ]}
            />
            <PillSelect
              value={channelId}
              onChange={setChannelId}
              options={[
                { value: '', label: isZh ? '不推送频道' : 'No Channel Post' },
                ...channels.map((c) => ({ value: c.id, label: `#${c.name}` })),
              ]}
            />
          </div>
          <input
            value={notifyEmail}
            onChange={(e) => setNotifyEmail(e.target.value)}
            placeholder={isZh ? '通知邮箱（可选）' : 'Notify Email (optional)'}
            className="h-9 w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
          />
          <textarea
            rows={4}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={isZh ? '定时执行的提示词指令...' : 'Prompt instructions...'}
            className="w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] p-3 text-xs outline-none"
          />
          <div className="flex justify-end gap-2 pt-2">
            <SecondaryPillButton type="button" onClick={() => setCreateOpen(false)}>
              {isZh ? '取消' : 'Cancel'}
            </SecondaryPillButton>
            <PrimaryPillButton
              type="button"
              onClick={async () => {
                if (!name.trim() || !prompt.trim()) return;
                await api.createAutomation({
                  name: name.trim(),
                  cron_expr: cron.trim(),
                  prompt: prompt.trim(),
                  model_id: modelId,
                  notify_channel_id: channelId || null,
                  notify_email: notifyEmail.trim() || null,
                });
                setName('');
                setPrompt('');
                setCreateOpen(false);
                toast.success(isZh ? '任务已创建' : 'Automation created');
                await load();
              }}
            >
              {isZh ? '创建' : 'Create'}
            </PrimaryPillButton>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(historyRuns)}
        onClose={() => setHistoryRuns(null)}
        title={`${isZh ? '执行历史' : 'Execution History'} · ${historyTitle}`}
      >
        <div className="space-y-2 py-1 text-xs">
          {(historyRuns || []).length === 0 ? (
            <div className="py-8 text-center text-gray-400">
              {isZh ? '暂无执行记录' : 'No runs recorded yet'}
            </div>
          ) : (
            (historyRuns || []).map((r) => (
              <div key={r.id} className="rounded-xl bg-gray-50 p-3 dark:bg-gray-850/65">
                <div className="flex items-center justify-between text-[11px] text-gray-500">
                  <span className="font-medium capitalize">{r.status}</span>
                  <span>{new Date(r.started_at * 1000).toLocaleString()}</span>
                </div>
                <div className="mt-1 whitespace-pre-wrap text-gray-700 dark:text-gray-300">
                  {r.output || r.error || '(empty output)'}
                </div>
              </div>
            ))
          )}
        </div>
      </Modal>
    </div>
  );
}
