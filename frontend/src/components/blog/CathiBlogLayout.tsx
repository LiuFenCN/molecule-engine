import { useEffect, useMemo, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { CathiBlogHeader } from '@/components/blog/CathiBlogHeader';
import { CathiBlogFooter } from '@/components/blog/CathiBlogFooter';
import { CathiBlogThemeContext } from '@/components/blog/CathiBlogThemeContext';
import {
  currentUiState,
  enterCathiBlogScope,
  leaveCathiBlogScope,
  preloadCathiV4,
  readCathiPref,
  syncCathiDocument,
  writeBlogStyle,
  type BlogStyle,
  type CathiMode,
  type CathiUiState,
} from '@/theme/cathiV4';
import { getBlogPersona } from '@/theme/blogPersona';

export default function CathiBlogLayout() {
  const [ui, setUi] = useState<CathiUiState>(() => currentUiState());

  useEffect(() => {
    enterCathiBlogScope();
    let alive = true;

    const onThemeChange = (event: Event) => {
      const detail = (event as CustomEvent).detail as
        | { theme: string; mode: CathiMode; resolvedMode: 'light' | 'dark' }
        | undefined;
      if (!detail) return;
      syncCathiDocument(detail.resolvedMode);
      const next = currentUiState();
      if (alive) {
        setUi({
          ...next,
          theme: detail.theme,
          mode: detail.mode,
          resolvedMode: detail.resolvedMode,
        });
      }
    };
    document.addEventListener('cathi:themechange', onThemeChange);

    preloadCathiV4().then(async () => {
      if (!alive) return;
      syncCathiDocument(currentUiState().resolvedMode);
      const runtime = window.CathiTheme;
      if (runtime) {
        try {
          const result = await runtime.set(readCathiPref());
          if (!alive) return;
          syncCathiDocument(result.resolvedMode);
          setUi(currentUiState());
        } catch {
          /* ignore */
        }
      }
    });

    return () => {
      alive = false;
      document.removeEventListener('cathi:themechange', onThemeChange);
      leaveCathiBlogScope();
    };
  }, []);

  const value = useMemo(
    () => ({
      ui,
      setTheme: (theme: string) => {
        void window.CathiTheme?.set({ theme });
      },
      setMode: (mode: CathiMode) => {
        void window.CathiTheme?.set({ mode });
      },
      setStyle: (style: BlogStyle) => {
        writeBlogStyle(style);
        setUi((prev) => ({ ...prev, style }));
        // 切换为 3D 风格或在经典首页切换风格时，直接回到根路径重渲染对应首页
        if (style === 'camp' || window.location.pathname === '/') {
          window.location.assign('/');
        }
      },
    }),
    [ui]
  );

  const persona = getBlogPersona(ui.theme);

  return (
    <CathiBlogThemeContext.Provider value={value}>
      <div className="app-blog-shell" data-blog-persona={persona.id}>
        <a className="app-blog-skip cathi-label" href="#app-blog-main">
          跳到正文
        </a>
        <CathiBlogHeader />
        <main id="app-blog-main" className="app-blog-main">
          <Outlet />
        </main>
        <CathiBlogFooter />
      </div>
    </CathiBlogThemeContext.Provider>
  );
}