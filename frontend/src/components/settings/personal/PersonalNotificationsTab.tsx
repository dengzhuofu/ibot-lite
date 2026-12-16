import { useState } from 'react';
import { Bell, Play, Plus, Send, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { notifyUpdated } from '@/utils/notify';
import {
  PillSelect,
  PillSwitch,
  PrimaryPillButton,
  SecondaryPillButton,
  SettingRow,
  SettingSection,
} from '@/components/ui/SettingPrimitives';
import { useAuthStore } from '@/stores/auth';
import { useUiStore } from '@/stores/ui';

interface WebhookTarget {
  id: string;
  url: string;
  enabled: boolean;
  events: string[];
  delivery: 'away' | 'always';
}

function playPreviewTone(style: string) {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    const now = ctx.currentTime;
    if (style === 'bell') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.exponentialRampToValueAtTime(660, now + 0.25);
    } else if (style === 'pop') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(980, now + 0.12);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.setValueAtTime(880, now + 0.1);
    }
    gain.gain.setValueAtTime(0.15, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    osc.start(now);
    osc.stop(now + 0.32);
  } catch {
    // ignore Web Audio failure
  }
}

export function PersonalNotificationsTab() {
  const { user, config, refreshUser } = useAuthStore();
  const { uiPrefs, updateUiPrefs, locale } = useUiStore();
  const isZh = locale === 'zh-CN';

  const info = (user?.info || {}) as Record<string, unknown>;
  const [notifEmail, setNotifEmail] = useState(
    typeof info.notification_email === 'string' ? info.notification_email : ''
  );
  const [emailDelivery, setEmailDelivery] = useState<'away' | 'always'>(
    info.notification_email_delivery === 'away' ? 'away' : 'always'
  );
  const [webhooks, setWebhooks] = useState<WebhookTarget[]>(() => {
    const raw = info.notification_webhooks;
    return Array.isArray(raw) ? (raw as WebhookTarget[]) : [];
  });
  const [newHookUrl, setNewHookUrl] = useState('');
  const [newHookDelivery, setNewHookDelivery] = useState<'away' | 'always'>('away');
  const [newHookEvents, setNewHookEvents] = useState<string[]>(['chat.finished', 'chat.failed']);
  const [busy, setBusy] = useState(false);

  const notifEnabled = Boolean(uiPrefs.notificationEnabled);
  const soundEnabled = uiPrefs.notificationSound !== false;
  const soundType = String(uiPrefs.notificationSoundType || 'chime');

  const canUseEmail = Boolean(config?.features?.email_notifications) || user?.role === 'admin';
  const canUseWebhooks = config?.features?.user_webhooks !== false;
  const minDuration = config?.features?.email_notify_min_duration ?? 0;

  const toggleDesktopNotif = async (next: boolean) => {
    if (!next) {
      updateUiPrefs({ notificationEnabled: false });
      return;
    }
    if (!('Notification' in window)) {
      toast.error(isZh ? '当前浏览器不支持桌面通知' : 'Browser notifications are not supported');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      updateUiPrefs({ notificationEnabled: true });
      toast.success(isZh ? '桌面通知已开启' : 'Desktop notifications enabled');
    } else {
      toast.error(
        isZh
          ? '浏览器拒绝了通知权限，请在浏览器设置中允许'
          : 'Notification permission denied in browser settings'
      );
    }
  };

  const persistNotificationInfo = async (nextHooks: WebhookTarget[], nextEmail = notifEmail, nextDelivery = emailDelivery) => {
    setBusy(true);
    try {
      await api.updateMe({
        info: {
          notification_email: nextEmail.trim(),
          notification_email_delivery: nextDelivery,
          notification_webhooks: nextHooks,
        },
      });
      await refreshUser();
      notifyUpdated(isZh, isZh ? '通知配置已更新' : 'Notification settings updated');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Desktop & Sound */}
      <SettingSection title={isZh ? '浏览器与声音提醒' : 'Browser & Sound Alerts'}>
        <SettingRow
          label={isZh ? '浏览器桌面通知' : 'Desktop Notifications'}
          description={isZh ? '当长任务或对话生成完成时弹出系统通知' : 'Show OS notification when responses complete'}
        >
          <PillSwitch checked={notifEnabled} onChange={toggleDesktopNotif} />
        </SettingRow>
        <SettingRow
          label={isZh ? '完成提示音' : 'Notification Sound'}
          description={isZh ? '对话回复完成后播放轻柔提示音' : 'Play a subtle sound when a reply finishes'}
        >
          <PillSwitch
            checked={soundEnabled}
            onChange={(v) => updateUiPrefs({ notificationSound: v })}
          />
        </SettingRow>
        {soundEnabled && (
          <SettingRow label={isZh ? '提示音风格' : 'Sound Style'}>
            <div className="flex items-center gap-2">
              <PillSelect
                value={soundType}
                onChange={(v) => updateUiPrefs({ notificationSoundType: v })}
                options={[
                  { value: 'chime', label: isZh ? '清脆风铃 (Chime)' : 'Chime' },
                  { value: 'bell', label: isZh ? '轻柔钟声 (Bell)' : 'Bell' },
                  { value: 'pop', label: isZh ? '气泡提示 (Pop)' : 'Pop' },
                ]}
              />
              <SecondaryPillButton type="button" onClick={() => playPreviewTone(soundType)}>
                <Play className="size-3" />
                <span>{isZh ? '试听' : 'Preview'}</span>
              </SecondaryPillButton>
            </div>
          </SettingRow>
        )}
      </SettingSection>

      {/* Personal Email Notifications (matching iBot commit 7bec3fa) */}
      {canUseEmail && (
        <SettingSection
          title={isZh ? '个人邮件通知' : 'Email Notifications'}
          description={
            minDuration > 0
              ? isZh
                ? `管理员已设置仅对耗时超过 ${minDuration} 秒的长任务发送邮件提醒`
                : `Triggered for runs taking longer than ${minDuration}s`
              : isZh
                ? '将对话完成或自动化执行结果发送到您的指定邮箱'
                : 'Deliver chat completion notifications to your inbox'
          }
        >
          <SettingRow
            label={isZh ? '接收邮箱' : 'Recipient Email'}
            description={isZh ? `留空则默认使用账号邮箱 (${user?.email || ''})` : `Defaults to ${user?.email || ''}`}
          >
            <input
              type="email"
              value={notifEmail}
              onChange={(e) => setNotifEmail(e.target.value)}
              onBlur={() => void persistNotificationInfo(webhooks, notifEmail, emailDelivery)}
              placeholder={user?.email || 'you@company.com'}
              className="h-8 w-60 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
            />
          </SettingRow>
          <SettingRow
            label={isZh ? '触发策略' : 'Delivery Mode'}
            description={isZh ? '选择离开标签页时发送，或每次完成都发送' : 'Send only when away or on every run'}
          >
            <PillSelect
              value={emailDelivery}
              onChange={(v) => {
                const next = v as 'away' | 'always';
                setEmailDelivery(next);
                void persistNotificationInfo(webhooks, notifEmail, next);
              }}
              options={[
                { value: 'always', label: isZh ? '始终发送' : 'Always' },
                { value: 'away', label: isZh ? '仅离开页面时' : 'Only when away' },
              ]}
            />
          </SettingRow>
          <div className="flex items-center justify-end gap-2 px-4 py-3">
            <SecondaryPillButton
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await api.testUserNotificationEmail(notifEmail.trim() || undefined);
                  toast.success(isZh ? `测试邮件已发送至 ${res.to}` : `Test email sent to ${res.to}`);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : String(err));
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Send className="size-3" />
              <span>{isZh ? '发送测试邮件' : 'Test Email'}</span>
            </SecondaryPillButton>
          </div>
        </SettingSection>
      )}

      {/* Personal Webhooks */}
      {canUseWebhooks && (
        <SettingSection
          title={isZh ? '个人 Webhook 通知目标' : 'Personal Webhook Targets'}
          description={isZh ? '支持推送到企业微信、飞书、Teams 或自定义 Webhook 地址' : 'Send chat event payloads to Teams, Slack, WeCom, or custom webhooks'}
        >
          <div className="space-y-2.5 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={newHookUrl}
                onChange={(e) => setNewHookUrl(e.target.value)}
                placeholder="https://hooks.example.com/..."
                className="h-9 min-w-[220px] flex-1 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
              />
              <PillSelect
                value={newHookDelivery}
                onChange={(v) => setNewHookDelivery(v as 'away' | 'always')}
                options={[
                  { value: 'away', label: isZh ? '离开时' : 'Away' },
                  { value: 'always', label: isZh ? '始终' : 'Always' },
                ]}
              />
              <PrimaryPillButton
                type="button"
                disabled={busy}
                onClick={async () => {
                  const url = newHookUrl.trim();
                  if (!url.startsWith('http')) {
                    toast.error(isZh ? '请输入有效的 http(s) Webhook 地址' : 'Enter a valid http(s) URL');
                    return;
                  }
                  const next: WebhookTarget[] = [
                    ...webhooks,
                    {
                      id: crypto.randomUUID(),
                      url,
                      enabled: true,
                      events: newHookEvents,
                      delivery: newHookDelivery,
                    },
                  ];
                  setWebhooks(next);
                  setNewHookUrl('');
                  await persistNotificationInfo(next);
                }}
              >
                <Plus className="size-3.5" />
                <span>{isZh ? '添加' : 'Add'}</span>
              </PrimaryPillButton>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
              <span>{isZh ? '订阅事件：' : 'Events:'}</span>
              {[
                { id: 'chat.finished', label: isZh ? '对话完成 (chat.finished)' : 'Chat finished' },
                { id: 'chat.failed', label: isZh ? '对话失败 (chat.failed)' : 'Chat failed' },
              ].map((ev) => {
                const checked = newHookEvents.includes(ev.id);
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() =>
                      setNewHookEvents((p) =>
                        checked ? p.filter((x) => x !== ev.id) : [...p, ev.id]
                      )
                    }
                    className={`rounded-full px-2.5 py-0.5 text-[11px] ${
                      checked
                        ? 'bg-[#0e385f]/10 text-[#0e385f] dark:bg-[#2a689e]/25 dark:text-[#84bdf0]'
                        : 'bg-black/[0.04] text-gray-500 dark:bg-white/[0.06]'
                    }`}
                  >
                    {ev.label}
                  </button>
                );
              })}
            </div>
          </div>

          {webhooks.length === 0 ? (
            <div className="flex items-center justify-center gap-2 px-4 py-5 text-xs text-gray-400">
              <Bell className="size-3.5" />
              <span>{isZh ? '暂未配置个人 Webhook 目标' : 'No personal webhooks configured'}</span>
            </div>
          ) : (
            webhooks.map((hook) => (
              <SettingRow
                key={hook.id}
                label={hook.url}
                description={`${hook.events.join(', ')} · ${hook.delivery === 'away' ? (isZh ? '离开时推送' : 'When away') : isZh ? '始终推送' : 'Always'}`}
              >
                <div className="flex items-center gap-2">
                  <SecondaryPillButton
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await api.testUserNotificationWebhook(hook.url);
                        if (res.ok) toast.success(`HTTP ${res.status_code} OK`);
                        else toast.error(`HTTP ${res.status_code}`);
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : String(err));
                      }
                    }}
                  >
                    {isZh ? '测试' : 'Test'}
                  </SecondaryPillButton>
                  <PillSwitch
                    checked={hook.enabled}
                    onChange={async (v) => {
                      const next = webhooks.map((w) => (w.id === hook.id ? { ...w, enabled: v } : w));
                      setWebhooks(next);
                      await persistNotificationInfo(next);
                    }}
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const next = webhooks.filter((w) => w.id !== hook.id);
                      setWebhooks(next);
                      await persistNotificationInfo(next);
                    }}
                    className="rounded-full p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </SettingRow>
            ))
          )}
        </SettingSection>
      )}
    </div>
  );
}
