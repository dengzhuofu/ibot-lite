import { create } from 'zustand';
import { api, type PublicConfig, type UserProfile } from '@/api/client';
import { useUiStore } from '@/stores/ui';

interface AuthState {
  config: PublicConfig | null;
  user: UserProfile | null;
  token: string | null;
  loading: boolean;
  initialized: boolean;
  bootstrap: () => Promise<void>;
  setSession: (token: string, user: UserProfile) => void;
  refreshUser: () => Promise<void>;
  logout: () => Promise<void>;
}

function readCookie(name: string): string | null {
  const match = document.cookie.match(
    new RegExp('(?:^|; )' + name.replace(/([.$?*|{}()[\]\\/+^])/g, '\\$1') + '=([^;]*)')
  );
  return match ? decodeURIComponent(match[1]) : null;
}

export const useAuthStore = create<AuthState>((set) => ({
  config: null,
  user: null,
  token: localStorage.getItem('ibot_token'),
  loading: true,
  initialized: false,

  bootstrap: async () => {
    set({ loading: true });
    try {
      const config = await api.getConfig();
      // Promote SSO callback cookie to localStorage token just like iBot
      const cookieToken = readCookie('token');
      let token = localStorage.getItem('ibot_token');
      if (cookieToken && cookieToken !== token) {
        localStorage.setItem('ibot_token', cookieToken);
        token = cookieToken;
      }

      let user: UserProfile | null = null;
      if (token) {
        try {
          user = await api.getMe();
        } catch {
          localStorage.removeItem('ibot_token');
          token = null;
        }
      }
      set({ config, user, token, loading: false, initialized: true });
      useUiStore
        .getState()
        .hydrateFromServer(user?.settings, config?.ui?.default_interface_settings);
    } catch {
      set({ loading: false, initialized: true });
    }
  },

  setSession: (token, user) => {
    localStorage.setItem('ibot_token', token);
    set({ token, user });
  },

  refreshUser: async () => {
    const user = await api.getMe();
    const config = await api.getConfig();
    set({ user, config });
    useUiStore
      .getState()
      .hydrateFromServer(user?.settings, config?.ui?.default_interface_settings);
  },

  logout: async () => {
    try {
      await api.signOut();
    } catch {
      // ignore signout error
    }
    localStorage.removeItem('ibot_token');
    document.cookie = 'token=; Max-Age=0; path=/';
    set({ user: null, token: null });
  },
}));
