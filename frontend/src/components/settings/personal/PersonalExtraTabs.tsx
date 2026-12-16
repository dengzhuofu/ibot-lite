import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { notifyUpdated } from '@/utils/notify';
import {
  api,
  type MemoryItem,
  type PersonalUsageOverview,
  type SessionItem,
} from '@/api/client';
import {
  PillSelect,
  PillSwitch,
  PrimaryPillButton,
  SecondaryPillButton,
  SettingRow,
  SettingSection,
} from '@/components/ui/SettingPrimitives';
import { ConfirmDialog } from '@/components/workspace/ConfirmDialog';
import { useAuthStore } from '@/stores/auth';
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
              className="h-9 flex-1 rounded-xl border border-black/[0.08] bg-transparent px-3 text-[13px] outline-none dark:border-white/[0.12]"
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
                    className="h-8 flex-1 rounded-xl border border-[#0e385f]/35 bg-transparent px-3 text-xs outline-none dark:border-[#2a689e]/50"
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
 * 3. Personal Usage Analytics (Recharts + Top Models + Top Tools)
 * ========================================================================== */
export function PersonalUsageTab() {
  const { locale } = useUiStore();
  const isZh = locale === 'zh-CN';
  const [days, setDays] = useState(30);
  const [data, setData] = useState<PersonalUsageOverview | null>(null);

  useEffect(() => {
    api.getPersonalUsage(days).then(setData).catch(() => {});
  }, [days]);

  const s = data?.summary;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <span className="text-xs text-gray-500">
          {isZh ? '个人使用统计仅对您本人可见' : 'Your personal activity overview'}
        </span>
        <PillSelect
          value={String(days)}
          onChange={(v) => setDays(Number(v))}
          options={[
            { value: '7', label: isZh ? '近 7 天' : 'Last 7 days' },
            { value: '30', label: isZh ? '近 30 天' : 'Last 30 days' },
            { value: '90', label: isZh ? '近 90 天' : 'Last 90 days' },
          ]}
        />
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: isZh ? '总对话数' : 'Total Chats', value: s?.total_chats ?? 0 },
          {
            label: isZh ? '消息总数' : 'Messages',
            value: (s?.user_messages ?? 0) + (s?.assistant_messages ?? 0),
          },
          {
            label: isZh ? '消耗 Token' : 'Total Tokens',
            value: (s?.total_tokens ?? 0).toLocaleString(),
          },
          {
            label: isZh ? '活跃天数' : 'Active Days',
            value: s?.active_days ?? 0,
          },
        ].map((card) => (
          <div
            key={card.label}
            className="rounded-2xl border border-black/[0.06] bg-gray-50/70 px-4 py-3 dark:border-white/[0.07] dark:bg-white/[0.03]"
          >
            <div className="text-[11px] text-gray-500">{card.label}</div>
            <div className="mt-1 text-lg font-medium text-gray-900 dark:text-white">
              {card.value}
            </div>
          </div>
        ))}
      </div>

      <SettingSection title={isZh ? '近 14 天活跃趋势' : '14-Day Activity'}>
        <div className="h-44 p-4">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data?.daily_trend || []}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.12)" />
              <XAxis dataKey="date" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
              <Tooltip />
              <Area
                type="monotone"
                dataKey="messages"
                stroke="#0e385f"
                fill="#0e385f"
                fillOpacity={0.14}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </SettingSection>

      <SettingSection title={isZh ? '活动洞察' : 'Activity Insights'}>
        <SettingRow label={isZh ? '平均每对话 Token 数' : 'Average tokens per chat'}>
          <span className="text-xs font-medium">{(s?.avg_tokens_per_chat ?? 0).toLocaleString()}</span>
        </SettingRow>
        <SettingRow label={isZh ? '活跃日均消息数' : 'Average messages per active day'}>
          <span className="text-xs font-medium">{s?.avg_messages_per_active_day ?? 0}</span>
        </SettingRow>
        <SettingRow label={isZh ? '用户消息 / 助手回复' : 'User / Assistant messages'}>
          <span className="text-xs font-medium">
            {s?.user_messages ?? 0} / {s?.assistant_messages ?? 0}
          </span>
        </SettingRow>
      </SettingSection>

      <SettingSection title={isZh ? '最常用模型' : 'Top Models'}>
        {(data?.top_models || []).length === 0 ? (
          <div className="px-4 py-5 text-center text-xs text-gray-400">
            {isZh ? '暂无模型调用记录' : 'No model activity yet'}
          </div>
        ) : (
          (data?.top_models || []).map((m) => (
            <SettingRow key={m.model} label={m.model}>
              <span className="rounded-full bg-black/[0.05] px-2.5 py-0.5 text-xs dark:bg-white/[0.08]">
                {m.count} {isZh ? '次' : 'msgs'}
              </span>
            </SettingRow>
          ))
        )}
      </SettingSection>

      {(data?.top_tools || []).length > 0 && (
        <SettingSection title={isZh ? '最常用工具' : 'Most Used Tools'}>
          {(data?.top_tools || []).map((t) => (
            <SettingRow key={t.name} label={t.name}>
              <span className="rounded-full bg-black/[0.05] px-2.5 py-0.5 text-xs dark:bg-white/[0.08]">
                {t.count}
              </span>
            </SettingRow>
          ))}
        </SettingSection>
      )}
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
          className="h-9 rounded-xl border border-black/[0.08] bg-transparent px-3 text-xs outline-none dark:border-white/[0.12]"
        />
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://.../v1"
          className="h-9 rounded-xl border border-black/[0.08] bg-transparent px-3 text-xs outline-none dark:border-white/[0.12]"
        />
        <input
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="API Key / Bearer Token"
          className="h-9 rounded-xl border border-black/[0.08] bg-transparent px-3 text-xs outline-none dark:border-white/[0.12]"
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
