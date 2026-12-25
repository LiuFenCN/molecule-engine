import { create } from 'zustand';

type ThemeMode = 'light' | 'dark' | 'auto';

function resolveAutoTheme(): 'light' | 'dark' {
  const hour = new Date().getHours();
  return hour >= 6 && hour < 18 ? 'light' : 'dark';
}

function applyTheme(mode: ThemeMode) {
  if (typeof window === 'undefined') return;
  const effective = mode === 'auto' ? resolveAutoTheme() : mode;
  document.documentElement.classList.toggle('dark', effective === 'dark');
}

interface UIState {
  sidebarOpen: boolean;
  themeMode: ThemeMode;
  searchOpen: boolean;
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;
  setThemeMode: (mode: ThemeMode) => void;
  cycleTheme: () => void;
  setSearchOpen: (open: boolean) => void;
  toggleSearch: () => void;
}

export const useUIStore = create<UIState>((set) => ({
  sidebarOpen: false,
  themeMode: (localStorage.getItem('nav_theme_mode') as ThemeMode) || 'auto',
  searchOpen: false,

  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
  setSidebarOpen: (open) => set({ sidebarOpen: open }),

  setThemeMode: (mode) => {
    applyTheme(mode);
    localStorage.setItem('nav_theme_mode', mode);
    set({ themeMode: mode });
  },

  cycleTheme: () =>
    set((s) => {
      const order: ThemeMode[] = ['light', 'dark', 'auto'];
      const next = order[(order.indexOf(s.themeMode) + 1) % 3];
      applyTheme(next);
      localStorage.setItem('nav_theme_mode', next);
      return { themeMode: next };
    }),

  setSearchOpen: (open) => set({ searchOpen: open }),
  toggleSearch: () => set((s) => ({ searchOpen: !s.searchOpen })),
}));
