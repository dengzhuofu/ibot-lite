import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { useAuthStore } from '@/stores/auth';
import { useUiStore } from '@/stores/ui';

/**
 * 1:1 faithful replica of iBot's customized AuthPage.svelte.
 * - `/auth` renders the clean Top Form + iBot Microsoft SSO card exclusively.
 * - `/auth/test-login` renders the password sign-in / sign-up form + SSO fallback.
 */
export function AuthPage({ allowPasswordLogin = false }: { allowPasswordLogin?: boolean }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { config, user, setSession, bootstrap } = useAuthStore();
  const { locale, theme, t } = useUiStore();

  // Exact match to iBot: only expose password form on /auth/test-login
  const showPasswordForm = allowPasswordLogin;
  const isOnboarding = Boolean(config?.onboarding);

  const [mode, setMode] = useState<'signin' | 'signup'>(
    allowPasswordLogin && isOnboarding ? 'signup' : 'signin'
  );
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');

  useEffect(() => {
    if (allowPasswordLogin && isOnboarding) {
      setMode('signup');
    }
  }, [allowPasswordLogin, isOnboarding]);

  useEffect(() => {
    if (user && searchParams.get('state') !== 'logout') {
      if (user.role === 'pending') return;
      navigate('/', { replace: true });
    }
  }, [user, navigate, searchParams]);

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const res =
        mode === 'signup'
          ? await api.signUp(name, email, password)
          : await api.signIn(email, password);

      if (res.mfa_required && res.mfa_token) {
        setMfaToken(res.mfa_token);
        setPassword('');
        return;
      }

      if (res.token && res.user) {
        setSession(res.token, res.user);
        await bootstrap();
        if (res.user.role === 'pending') {
          toast.info(t('auth.pendingTitle'));
        } else {
          toast.success(locale === 'zh-CN' ? '登录成功' : "You're now logged in.");
          navigate('/', { replace: true });
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleMfaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaToken || submitting) return;
    setSubmitting(true);
    try {
      const res = await api.verifyMfaChallenge(mfaToken, mfaCode);
      if (res.token && res.user) {
        setSession(res.token, res.user);
        await bootstrap();
        navigate('/', { replace: true });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const isPending = user?.role === 'pending' || searchParams.has('pending');

  return (
    <div className="relative h-dvh w-full text-white" id="auth-page">
      <div className="absolute top-0 left-0 h-full w-full bg-[#F8FAFC] dark:bg-gray-950" />

      <div
        className="fixed inset-0 z-50 h-dvh w-full overflow-y-auto bg-transparent text-black dark:text-white"
        id="auth-container"
      >
        <div className="flex min-h-full w-full flex-col p-6 text-center">
          {mfaToken ? (
            <div className="my-auto mx-auto w-full shrink-0 sm:max-w-md">
              <div className="rounded-[24px] bg-white px-8 py-10 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_8px_20px_-6px_rgba(15,23,42,0.06),0_24px_48px_-16px_rgba(15,23,42,0.08)] dark:bg-gray-900">
                <form onSubmit={handleMfaSubmit} className="space-y-5">
                  <div>
                    <h1 className="text-[1.375rem] font-medium tracking-tight text-gray-900 dark:text-white">
                      {t('auth.mfaTitle')}
                    </h1>
                    <p className="mt-1.5 text-[0.8125rem] text-gray-500 dark:text-gray-400">
                      {t('auth.mfaDesc')}
                    </p>
                  </div>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    placeholder="000000"
                    required
                    autoFocus
                    className="w-full rounded-xl bg-black/[0.04] transition-colors focus:bg-black/[0.06] dark:bg-white/[0.06] dark:focus:bg-white/[0.09] px-4 py-3 text-center font-mono text-lg tracking-[0.4em] outline-none"
                  />
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full rounded-full bg-[#0e385f] py-2.5 text-[0.875rem] font-normal text-white transition hover:bg-[#0a2a47] disabled:opacity-50 dark:bg-[#2a689e]"
                  >
                    {t('auth.mfaVerify')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMfaToken(null);
                      setMfaCode('');
                    }}
                    className="text-xs text-gray-500 underline hover:text-gray-800 dark:text-gray-400"
                  >
                    {t('auth.backToLogin')}
                  </button>
                </form>
              </div>
            </div>
          ) : isPending ? (
            <div className="my-auto space-y-4">
              <p className="text-sm text-gray-500 dark:text-gray-400">{t('auth.pendingDesc')}</p>
              <button
                type="button"
                onClick={async () => {
                  await useAuthStore.getState().logout();
                  navigate('/auth?state=logout', { replace: true });
                }}
                className="rounded-full bg-black/[0.05] px-5 py-2 text-xs text-gray-700 hover:bg-black/[0.09] dark:bg-white/[0.08] dark:text-gray-200"
              >
                {t('auth.backToLogin')}
              </button>
            </div>
          ) : (
            <div className="my-auto flex w-full flex-col items-center justify-center py-6">
              {/* Topform Brand Logo above card */}
              <div className="mb-8 flex justify-center">
                <img
                  id="logo"
                  src="/static/topform-logo-light.png"
                  className="h-14 w-auto select-none sm:h-16 dark:hidden"
                  alt="Top Form Group"
                  draggable={false}
                />
                <img
                  src="/static/topform-logo-dark.png"
                  className="hidden h-14 w-auto select-none sm:h-16 dark:block"
                  alt="Top Form Group"
                  draggable={false}
                />
              </div>

              {/* Centered Floating Card */}
              <div
                id="auth-login-card"
                className="w-full max-w-[400px] rounded-[24px] bg-white px-8 py-10 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_8px_20px_-6px_rgba(15,23,42,0.06),0_24px_48px_-16px_rgba(15,23,42,0.08)] sm:px-10 sm:py-11 dark:bg-gray-900 dark:text-gray-100 dark:shadow-[0_1px_2px_rgba(0,0,0,0.3),0_12px_28px_-8px_rgba(0,0,0,0.45),0_28px_56px_-16px_rgba(0,0,0,0.55)]"
              >
                <form className="flex flex-col justify-center" onSubmit={handlePasswordSubmit}>
                  <div className="text-center">
                    <h1 className="text-[1.375rem] font-medium tracking-tight text-gray-900 sm:text-[1.5rem] dark:text-white">
                      {!showPasswordForm || mode === 'signin'
                        ? t('auth.welcome')
                        : isOnboarding
                          ? t('auth.createAdmin')
                          : t('auth.signUp')}
                    </h1>

                    {!showPasswordForm && (
                      <>
                        {theme !== 'retro-terminal' && (
                          <div className="mt-6 mb-4 flex justify-center">
                            <img
                              src="/ibot-logo.png"
                              className="h-[104px] w-auto object-contain select-none"
                              alt="iBot"
                              draggable={false}
                            />
                          </div>
                        )}
                        <p className="mx-auto max-w-[260px] text-balance text-[0.8125rem] leading-relaxed text-gray-500 dark:text-gray-400">
                          {t('auth.ssoHint')}
                        </p>
                      </>
                    )}
                  </div>

                  {showPasswordForm && (
                    <div className="mt-4 flex flex-col text-left">
                      {mode === 'signup' && (
                        <div className="mb-2">
                          <label
                            htmlFor="name"
                            className="mb-1 block text-left text-[0.8125rem] leading-5 font-normal"
                          >
                            {t('auth.name')}
                          </label>
                          <input
                            id="name"
                            type="text"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            className="my-0.5 w-full bg-transparent text-[0.8125rem] leading-5 outline-none placeholder:text-gray-300 dark:placeholder:text-gray-600"
                            autoComplete="name"
                            placeholder={t('auth.namePlaceholder')}
                            required
                          />
                        </div>
                      )}

                      <div className="mb-2">
                        <label
                          htmlFor="email"
                          className="mb-1 block text-left text-[0.8125rem] leading-5 font-normal"
                        >
                          {t('auth.email')}
                        </label>
                        <input
                          id="email"
                          type="email"
                          inputMode="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          className="my-0.5 w-full bg-transparent text-[0.8125rem] leading-5 outline-none placeholder:text-gray-300 dark:placeholder:text-gray-600"
                          autoComplete="email"
                          placeholder={t('auth.emailPlaceholder')}
                          required
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="password"
                          className="mb-1 block text-left text-[0.8125rem] leading-5 font-normal"
                        >
                          {t('auth.password')}
                        </label>
                        <input
                          id="password"
                          type="password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className="my-0.5 w-full bg-transparent text-[0.8125rem] leading-5 outline-none placeholder:text-gray-300 dark:placeholder:text-gray-600"
                          autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                          placeholder={t('auth.passwordPlaceholder')}
                          required
                          minLength={mode === 'signup' ? 6 : 1}
                        />
                      </div>

                      <div className="mt-5">
                        <button
                          className="flex w-full justify-center rounded-full bg-gray-700/5 py-2.5 text-[0.8125rem] leading-5 font-normal transition hover:bg-gray-700/10 disabled:opacity-50 dark:bg-gray-100/5 dark:text-gray-300 dark:hover:bg-gray-100/10 dark:hover:text-white"
                          type="submit"
                          disabled={submitting}
                        >
                          {mode === 'signin'
                            ? t('auth.signIn')
                            : isOnboarding
                              ? t('auth.createAdmin')
                              : t('auth.createAccount')}
                        </button>

                        {config?.features.enable_signup && (
                          <div className="mt-4 text-center text-[0.8125rem] leading-5">
                            {mode === 'signin' ? t('auth.noAccount') : t('auth.hasAccount')}{' '}
                            <button
                              className="font-normal underline"
                              type="button"
                              onClick={() => setMode(mode === 'signin' ? 'signup' : 'signin')}
                            >
                              {mode === 'signin' ? t('auth.signUp') : t('auth.signIn')}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </form>

                {(config?.features.enable_sso ?? true) && (
                  <>
                    {showPasswordForm && (
                      <div className="inline-flex w-full items-center justify-center">
                        <hr className="my-4 h-px w-32 border-0 bg-gray-700/10 dark:bg-gray-100/10" />
                        <span className="bg-transparent px-3 text-sm font-normal text-gray-900 dark:text-white">
                          {t('auth.or')}
                        </span>
                        <hr className="my-4 h-px w-32 border-0 bg-gray-700/10 dark:bg-gray-100/10" />
                      </div>
                    )}
                    <div className={`flex flex-col space-y-3 ${!showPasswordForm ? 'mt-6' : ''}`}>
                      <button
                        id="btn-microsoft-sso"
                        type="button"
                        className="flex h-11 w-full cursor-pointer items-center justify-center rounded-full border border-black/[0.12] bg-white px-5 text-[0.875rem] font-medium text-gray-800 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all hover:border-black/[0.18] hover:bg-black/[0.03] hover:shadow-[0_2px_8px_-2px_rgba(15,23,42,0.08)] focus-visible:ring-2 focus-visible:ring-[#0e385f]/25 focus-visible:outline-none active:scale-[0.99] dark:border-white/[0.14] dark:bg-white/[0.06] dark:text-gray-100 dark:hover:border-white/[0.22] dark:hover:bg-white/[0.1] dark:focus-visible:ring-[#2a689e]/40"
                        onClick={() => {
                          window.location.href = '/api/v1/auths/sso/login';
                        }}
                      >
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox="0 0 21 21"
                          className="mr-2.5 size-[18px] shrink-0"
                          aria-hidden="true"
                        >
                          <rect x="1" y="1" width="9" height="9" fill="#f25022" />
                          <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
                          <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
                          <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
                        </svg>
                        <span>{t('auth.signInMicrosoft')}</span>
                      </button>
                    </div>
                  </>
                )}

                {!showPasswordForm && (config?.features.enable_sso ?? true) && (
                  <div className="mt-7 flex select-none items-center justify-center gap-1.5 border-t border-black/[0.06] pt-5 text-xs text-gray-400 dark:border-white/[0.07] dark:text-gray-500">
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 20 20"
                      fill="currentColor"
                      className="size-3.5 shrink-0"
                      aria-hidden="true"
                    >
                      <path
                        fillRule="evenodd"
                        d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0ZM8.94 6.94a.75.75 0 1 1-1.061-1.061 3 3 0 1 1 2.871 5.026v.345a.75.75 0 0 1-1.5 0v-.5c0-.72.57-1.172 1.081-1.287A1.5 1.5 0 1 0 8.94 6.94ZM10 15a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z"
                        clipRule="evenodd"
                      />
                    </svg>
                    <span>
                      {locale === 'zh-CN'
                        ? '登录遇到问题？请联系 IT 支持'
                        : 'Trouble signing in? Contact IT Support'}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
