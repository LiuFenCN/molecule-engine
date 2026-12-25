import { create } from 'zustand';
import type { User } from '@/types';
import { login as apiLogin, logout as apiLogout } from '@/lib/api';

interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  checkAuth: () => Promise<void>;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  isAuthenticated: false,
  isLoading: true,

  login: async (username: string, password: string) => {
    await apiLogin(username, password);
    set({ isAuthenticated: true });
  },

  logout: async () => {
    try {
      await apiLogout();
    } finally {
      set({ user: null, isAuthenticated: false });
    }
  },

  checkAuth: async () => {
    try {
      const res = await fetch('/api/auth/check', {
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      set({ isAuthenticated: res.ok && data.ok !== false, isLoading: false });
    } catch {
      set({ isAuthenticated: false, isLoading: false });
    }
  },
}));
