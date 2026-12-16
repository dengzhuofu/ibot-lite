import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  RefreshCw,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { notifyUpdated } from '@/utils/notify';
import {
  PillSelect,
  PrimaryPillButton,
  SecondaryPillButton,
  SettingRow,
  SettingSection,
} from '@/components/ui/SettingPrimitives';
import { ConfirmDialog } from '@/components/workspace/ConfirmDialog';
import { useAuthStore } from '@/stores/auth';
import { useUiStore } from '@/stores/ui';

interface UserVariable {
  key: string;
  value: string;
}

async function compressAvatarToWebp(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const size = 250;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas not supported');
  const minSide = Math.min(bitmap.width, bitmap.height);
  const sx = (bitmap.width - minSide) / 2;
  const sy = (bitmap.height - minSide) / 2;
  ctx.drawImage(bitmap, sx, sy, minSide, minSide, 0, 0, size, size);
  return canvas.toDataURL('image/webp', 0.85);
}

export function PersonalAccountTab() {
  const { user, config, token, refreshUser } = useAuthStore();
  const { locale, t } = useUiStore();
  const isZh = locale === 'zh-CN';
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  const info = (user?.info || {}) as Record<string, unknown>;
  const [name, setName] = useState(user?.name || '');
  const [avatarUrl, setAvatarUrl] = useState<string>(user?.profile_image_url || '');
  const [bio, setBio] = useState(typeof info.bio === 'string' ? info.bio : '');
  const [gender, setGender] = useState(typeof info.gender === 'string' ? info.gender : '');
  const [birthDate, setBirthDate] = useState(
    typeof info.birth_date === 'string' ? info.birth_date : ''
  );
  const [variables, setVariables] = useState<UserVariable[]>(() => {
    const raw = info.variables;
    if (Array.isArray(raw)) {
      return raw.filter(
        (x): x is UserVariable =>
          Boolean(x) && typeof x === 'object' && typeof (x as UserVariable).key === 'string'
      );
    }
    return [];
  });

  // Password
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');

  // MFA
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; qr_data_url: string } | null>(null);
  const [mfaCode, setMfaCode] = useState('');

  // API Key & JWT
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [showApiKey, setShowApiKey] = useState(false);
  const [showJwt, setShowJwt] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [revokeConfirmOpen, setRevokeConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const canUseApiKeys = user?.role === 'admin' || config?.features?.enable_api_keys !== false;

  useEffect(() => {
    if (canUseApiKeys) {
      api.getApiKey().then((res) => setApiKey(res.api_key)).catch(() => {});
    }
  }, [canUseApiKeys]);

  const copyText = (val: string, id: string) => {
    navigator.clipboard.writeText(val);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
    toast.success(isZh ? '已复制' : 'Copied');
  };

  const [profileSaveState, setProfileSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');

  const handleSaveProfile = async (
    overrides?: Partial<{
      name: string;
      avatarUrl: string;
      bio: string;
      gender: string;
      birthDate: string;
      variables: UserVariable[];
    }>
  ) => {
    const nextName = overrides?.name ?? name;
    const nextAvatar = overrides?.avatarUrl ?? avatarUrl;
    const nextBio = overrides?.bio ?? bio;
    const nextGender = overrides?.gender ?? gender;
    const nextBirth = overrides?.birthDate ?? birthDate;
    const nextVars = overrides?.variables ?? variables;

    const seen = new Set<string>();
    const cleanedVars: UserVariable[] = [];
    for (const v of nextVars) {
      const k = v.key.trim();
      if (!k) continue;
      if (!/^[a-z][a-z0-9_]*$/.test(k)) {
        toast.error(
          isZh
            ? `变量名 "${k}" 必须使用小写蛇形命名 (snake_case)`
            : `Variable key "${k}" must use lowercase snake_case`
        );
        return;
      }
      if (seen.has(k)) {
        toast.error(isZh ? `变量名 "${k}" 重复` : `Duplicate variable key "${k}"`);
        return;
      }
      seen.add(k);
      cleanedVars.push({ key: k, value: v.value });
    }

    setProfileSaveState('saving');
    try {
      await api.updateMe({
        name: nextName.trim() || user?.name,
        profile_image_url: nextAvatar || '',
        info: {
          bio: nextBio.trim(),
          gender: nextGender,
          birth_date: nextBirth,
          variables: cleanedVars,
        },
      });
      await refreshUser();
      setProfileSaveState('saved');
      notifyUpdated(isZh, isZh ? '个人资料已更新' : 'Profile updated');
      window.setTimeout(() => {
        setProfileSaveState((prev) => (prev === 'saved' ? 'idle' : prev));
      }, 1800);
    } catch (err) {
      setProfileSaveState('idle');
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleChangePassword = async () => {
    if (!curPw || !newPw) {
      toast.error(isZh ? '请填写当前密码和新密码' : 'Please enter current and new passwords');
      return;
    }
    if (newPw.length < 6) {
      toast.error(isZh ? '新密码至少 6 位' : 'New password must be at least 6 characters');
      return;
    }
    if (newPw !== confirmPw) {
      toast.error(isZh ? '两次输入的新密码不一致' : 'New passwords do not match');
      return;
    }
    setBusy(true);
    try {
      await api.updatePassword(curPw, newPw);
      setCurPw('');
      setNewPw('');
      setConfirmPw('');
      toast.success(isZh ? '密码已更新' : 'Password updated');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Profile Section */}
      <SettingSection title={isZh ? '个人资料' : 'Profile'}>
        <div className="flex items-center gap-4 px-4 py-4">
          <div className="relative">
            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt={name}
                className="size-16 rounded-full border border-black/[0.08] object-cover dark:border-white/[0.12]"
              />
            ) : (
              <div className="flex size-16 items-center justify-center rounded-full bg-gray-200/80 text-gray-500 dark:bg-gray-700 dark:text-gray-300">
                <UserIcon className="size-7" strokeWidth={1.5} />
              </div>
            )}
            <button
              type="button"
              onClick={() => avatarInputRef.current?.click()}
              className="absolute -right-1 -bottom-1 flex size-6 items-center justify-center rounded-full bg-[#0e385f] text-white shadow-sm hover:bg-[#0a2a47] dark:bg-[#2a689e]"
              title={isZh ? '上传头像' : 'Upload avatar'}
            >
              <Camera className="size-3" />
            </button>
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  const dataUrl = await compressAvatarToWebp(f);
                  setAvatarUrl(dataUrl);
                  void handleSaveProfile({ avatarUrl: dataUrl });
                } catch {
                  toast.error(isZh ? '头像处理失败' : 'Failed to process image');
                }
                e.target.value = '';
              }}
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-medium text-gray-900 dark:text-white">{user?.name}</div>
            <div className="text-xs text-gray-500">{user?.email}</div>
            <div className="mt-1.5 flex items-center gap-2">
              <span className="rounded-full bg-[#0e385f]/[0.09] px-2.5 py-0.5 text-[11px] text-[#0e385f] dark:bg-[#2a689e]/20 dark:text-[#84bdf0]">
                {user?.role} · {user?.auth_source}
              </span>
              {avatarUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setAvatarUrl('');
                    void handleSaveProfile({ avatarUrl: '' });
                  }}
                  className="text-[11px] text-gray-400 hover:text-red-500"
                >
                  {isZh ? '移除头像' : 'Remove photo'}
                </button>
              )}
            </div>
          </div>
        </div>

        <SettingRow label={isZh ? '显示名称' : 'Name'}>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => void handleSaveProfile()}
            className="h-8 w-56 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
          />
        </SettingRow>
        <SettingRow
          label={isZh ? '个人简介' : 'Bio'}
          description={isZh ? '简要介绍您的岗位或偏好' : 'Share your background or preferences'}
        >
          <input
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            onBlur={() => void handleSaveProfile()}
            placeholder={isZh ? '例如：供应链运营 / 偏向简洁要点输出' : 'e.g. Product Engineer'}
            className="h-8 w-64 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
          />
        </SettingRow>
        <SettingRow label={isZh ? '性别' : 'Gender'}>
          <PillSelect
            value={gender}
            onChange={(v) => {
              setGender(v);
              void handleSaveProfile({ gender: v });
            }}
            options={[
              { value: '', label: isZh ? '暂不透露' : 'Prefer not to say' },
              { value: 'male', label: isZh ? '男' : 'Male' },
              { value: 'female', label: isZh ? '女' : 'Female' },
              { value: 'other', label: isZh ? '其他' : 'Other' },
            ]}
          />
        </SettingRow>
        <SettingRow label={isZh ? '出生日期' : 'Date of Birth'}>
          <input
            type="date"
            value={birthDate}
            onChange={(e) => {
              const v = e.target.value;
              setBirthDate(v);
              void handleSaveProfile({ birthDate: v });
            }}
            className="h-8 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
          />
        </SettingRow>
      </SettingSection>

      {/* Personal Prompt Variables */}
      <SettingSection
        title={isZh ? '个人自定义提示词变量' : 'Custom User Variables'}
        description={
          isZh
            ? '在提示词中使用 {{variable_key}} 时将自动替换为您设定的值'
            : 'Use {{variable_key}} in prompts to inject your custom values'
        }
      >
        <div className="space-y-2 p-4">
          {variables.length === 0 ? (
            <div className="py-2 text-xs text-gray-400">
              {isZh ? '暂未配置个人变量' : 'No custom variables configured'}
            </div>
          ) : (
            variables.map((v, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  value={v.key}
                  onChange={(e) =>
                    setVariables((p) =>
                      p.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r))
                    )
                  }
                  onBlur={() => void handleSaveProfile()}
                  placeholder="department_name"
                  className="h-8 w-40 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2.5 font-mono text-xs outline-none"
                />
                <input
                  value={v.value}
                  onChange={(e) =>
                    setVariables((p) =>
                      p.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r))
                    )
                  }
                  onBlur={() => void handleSaveProfile()}
                  placeholder={isZh ? '变量值' : 'Value'}
                  className="h-8 flex-1 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-2.5 text-xs outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    const next = variables.filter((_, i) => i !== idx);
                    setVariables(next);
                    void handleSaveProfile({ variables: next });
                  }}
                  className="rounded-full p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            ))
          )}
          <div className="flex items-center justify-between pt-1">
            <SecondaryPillButton
              type="button"
              onClick={() => setVariables((p) => [...p, { key: '', value: '' }])}
            >
              <Plus className="size-3.5" />
              <span>{isZh ? '添加变量' : 'Add Variable'}</span>
            </SecondaryPillButton>
            {profileSaveState !== 'idle' && (
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] ${
                  profileSaveState === 'saving'
                    ? 'bg-black/[0.04] text-gray-500 dark:bg-white/[0.06] dark:text-gray-400'
                    : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {profileSaveState === 'saving'
                  ? isZh
                    ? '保存中...'
                    : 'Saving...'
                  : isZh
                    ? '✓ 已自动保存'
                    : '✓ Saved'}
              </span>
            )}
          </div>
        </div>
      </SettingSection>

      {/* Password Section (Local Accounts) */}
      {user?.auth_source === 'local' && (
        <SettingSection title={isZh ? '修改密码' : 'Update Password'}>
          <div className="grid gap-3 p-4 sm:grid-cols-3">
            <input
              type="password"
              value={curPw}
              onChange={(e) => setCurPw(e.target.value)}
              placeholder={isZh ? '当前密码' : 'Current Password'}
              className="h-9 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
            />
            <input
              type="password"
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              placeholder={isZh ? '新密码 (至少6位)' : 'New Password (min 6)'}
              className="h-9 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
            />
            <input
              type="password"
              value={confirmPw}
              onChange={(e) => setConfirmPw(e.target.value)}
              placeholder={isZh ? '确认新密码' : 'Confirm New Password'}
              className="h-9 rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
            />
          </div>
          <div className="flex justify-end px-4 pb-3">
            <SecondaryPillButton type="button" disabled={busy} onClick={handleChangePassword}>
              {isZh ? '更新密码' : 'Update Password'}
            </SecondaryPillButton>
          </div>
        </SettingSection>
      )}

      {/* MFA Section */}
      <SettingSection title={isZh ? '双因素认证 (MFA)' : 'Multi-Factor Authentication'}>
        <SettingRow label={t('settings.mfa')} description={t('settings.mfaDesc')}>
          {user?.mfa_enabled ? (
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs text-emerald-700 dark:text-emerald-300">
                {t('settings.mfaEnabledBadge')}
              </span>
              <input
                type="text"
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                placeholder="6-digit code"
                className="h-8 w-28 rounded-full bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-xs outline-none"
              />
              <SecondaryPillButton
                disabled={busy}
                onClick={async () => {
                  if (!mfaCode.trim()) return toast.error('Enter 6-digit code');
                  setBusy(true);
                  try {
                    await api.disableMfa(mfaCode);
                    setMfaCode('');
                    await refreshUser();
                    toast.success(t('settings.saved'));
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : String(err));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {t('settings.mfaDisable')}
              </SecondaryPillButton>
            </div>
          ) : (
            <PrimaryPillButton
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await api.setupMfa();
                  setMfaSetup({ secret: res.secret, qr_data_url: res.qr_data_url });
                  setMfaCode('');
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : String(err));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {t('settings.mfaEnable')}
            </PrimaryPillButton>
          )}
        </SettingRow>

        {mfaSetup && !user?.mfa_enabled && (
          <div className="flex flex-col items-center gap-3 px-4 py-4">
            <img
              src={mfaSetup.qr_data_url}
              alt="TOTP QR"
              className="size-40 rounded-xl border border-black/[0.06] bg-white p-2"
            />
            <code className="text-xs text-gray-500">{mfaSetup.secret}</code>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                placeholder="6-digit code"
                className="h-8 w-36 rounded-full bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-3 text-center text-xs outline-none"
              />
              <PrimaryPillButton
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await api.enableMfa(mfaCode);
                    setMfaSetup(null);
                    setMfaCode('');
                    await refreshUser();
                    toast.success(t('settings.saved'));
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : String(err));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {t('settings.save')}
              </PrimaryPillButton>
            </div>
          </div>
        )}
      </SettingSection>

      {/* API Keys & JWT Token */}
      <SettingSection
        title={isZh ? 'API 密钥与会话令牌' : 'API Keys & Tokens'}
        description={isZh ? '用于脚本、IDE 插件或外部系统调用 iBot 接口' : 'Authenticate external scripts and integrations with iBot'}
      >
        {canUseApiKeys && (
          <SettingRow
            label={isZh ? '个人 API 密钥' : 'Personal API Key'}
            description={isZh ? '以 Bearer Token 方式携带，请妥善保管' : 'Use as Authorization: Bearer <key>'}
          >
            {apiKey ? (
              <div className="flex items-center gap-1.5">
                <code className="max-w-[180px] truncate rounded-lg bg-black/[0.04] px-2.5 py-1 text-xs dark:bg-white/[0.06]">
                  {showApiKey ? apiKey : `${apiKey.slice(0, 10)}••••••••`}
                </code>
                <button
                  type="button"
                  onClick={() => setShowApiKey((v) => !v)}
                  className="rounded-lg p-1.5 text-gray-400 hover:bg-black/[0.05] hover:text-gray-700"
                >
                  {showApiKey ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => copyText(apiKey, 'apiKey')}
                  className="rounded-lg p-1.5 text-gray-400 hover:bg-black/[0.05] hover:text-gray-700"
                >
                  {copiedId === 'apiKey' ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
                </button>
                <button
                  type="button"
                  title={isZh ? '重新生成密钥' : 'Rotate key'}
                  onClick={async () => {
                    const res = await api.createApiKey();
                    setApiKey(res.api_key);
                    setShowApiKey(true);
                    toast.success(isZh ? '已重新生成 API 密钥' : 'New API key generated');
                  }}
                  className="rounded-lg p-1.5 text-gray-400 hover:bg-black/[0.05] hover:text-gray-700"
                >
                  <RefreshCw className="size-3.5" />
                </button>
                <button
                  type="button"
                  title={isZh ? '吊销密钥' : 'Revoke key'}
                  onClick={() => setRevokeConfirmOpen(true)}
                  className="rounded-lg p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            ) : (
              <SecondaryPillButton
                type="button"
                onClick={async () => {
                  try {
                    const res = await api.createApiKey();
                    setApiKey(res.api_key);
                    setShowApiKey(true);
                    toast.success(isZh ? 'API 密钥已创建' : 'API key created');
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : String(err));
                  }
                }}
              >
                <KeyRound className="size-3.5" />
                <span>{isZh ? '生成 API 密钥' : 'Create API Key'}</span>
              </SecondaryPillButton>
            )}
          </SettingRow>
        )}

        {token && (
          <SettingRow
            label={isZh ? '当前 JWT 令牌' : 'JWT Token'}
            description={isZh ? '当前浏览器登录态临时凭证' : 'Current browser session token'}
          >
            <div className="flex items-center gap-1.5">
              <code className="max-w-[180px] truncate rounded-lg bg-black/[0.04] px-2.5 py-1 text-xs dark:bg-white/[0.06]">
                {showJwt ? token : `${token.slice(0, 12)}••••••••`}
              </code>
              <button
                type="button"
                onClick={() => setShowJwt((v) => !v)}
                className="rounded-lg p-1.5 text-gray-400 hover:bg-black/[0.05] hover:text-gray-700"
              >
                {showJwt ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => copyText(token, 'jwt')}
                className="rounded-lg p-1.5 text-gray-400 hover:bg-black/[0.05] hover:text-gray-700"
              >
                {copiedId === 'jwt' ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
              </button>
            </div>
          </SettingRow>
        )}
      </SettingSection>

      <ConfirmDialog
        open={revokeConfirmOpen}
        title={isZh ? '吊销个人 API 密钥？' : 'Revoke API Key?'}
        description={
          isZh
            ? '吊销后使用该密钥的所有外部脚本和插件将立即失效。'
            : 'Any integrations using this key will immediately stop working.'
        }
        confirmLabel={isZh ? '吊销' : 'Revoke'}
        danger
        onClose={() => setRevokeConfirmOpen(false)}
        onConfirm={async () => {
          await api.revokeApiKey();
          setApiKey(null);
          setRevokeConfirmOpen(false);
          toast.success(isZh ? 'API 密钥已吊销' : 'API key revoked');
        }}
      />
    </div>
  );
}
