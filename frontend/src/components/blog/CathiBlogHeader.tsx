import { useEffect, useRef } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { CathiIcon } from '@/components/blog/CathiIcon';
import { useCathiBlogTheme } from '@/components/blog/CathiBlogThemeContext';
import { getSiteBoot } from '@/lib/site';
import type { BlogStyle, CathiMode } from '@/theme/cathiV4';
import { getBlogPersona } from '@/theme/blogPersona';

const NAV_ITEMS = [
  { label: '首页', url: '/', end: true },
  { label: '文章', url: '/blog/articles' },
  { label: '导航', url: '/nav' },
  { label: '相册', url: '/blog/gallery' },
  { label: '电影', url: '/blog/movies' },
  { label: '游戏', url: '/blog/games' },
  { label: '项目', url: '/blog/projects' },
  { label: '链接', url: '/blog/links' },
  { label: '周边', url: '/blog/products' },
  { label: '日记', url: '/blog/diary' },
  { label: '标签', url: '/blog/tags' },
  { label: '关于', url: '/blog/about' },
];

const MODE_LABELS: Record<CathiMode, string> = {
  light: '亮色',
  dark: '暗色',
  system: '跟随系统',
};

export function CathiBlogHeader() {
  const site = getSiteBoot();
  const { ui, setTheme, setMode, setStyle } = useCathiBlogTheme();
  const stylePickerRef = useRef<HTMLElement | null>(null);
  const themePickerRef = useRef<HTMLElement | null>(null);
  const modePickerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const picker = stylePickerRef.current;
    if (!picker) return;
    const handleSelect = (event: Event) => {
      const item = (event as CustomEvent).detail?.item as HTMLElement | null;
      const style = item?.getAttribute('data-style') as BlogStyle | null;
      if (style === 'classic' || style === 'camp') setStyle(style);
    };
    picker.addEventListener('wa-select', handleSelect);
    return () => picker.removeEventListener('wa-select', handleSelect);
  }, [setStyle]);

  useEffect(() => {
    const picker = themePickerRef.current;
    if (!picker) return;
    const handleSelect = (event: Event) => {
      const item = (event as CustomEvent).detail?.item as HTMLElement | null;
      const id = item?.getAttribute('data-theme');
      if (id) setTheme(id);
    };
    picker.addEventListener('wa-select', handleSelect);
    return () => picker.removeEventListener('wa-select', handleSelect);
  }, [setTheme]);

  useEffect(() => {
    const picker = modePickerRef.current;
    if (!picker) return;
    const handleSelect = (event: Event) => {
      const item = (event as CustomEvent).detail?.item as HTMLElement | null;
      const mode = item?.getAttribute('data-mode') as CathiMode | null;
      if (mode === 'light' || mode === 'dark' || mode === 'system') setMode(mode);
    };
    picker.addEventListener('wa-select', handleSelect);
    return () => picker.removeEventListener('wa-select', handleSelect);
  }, [setMode]);

  const themeName = ui.themeInfo?.name || ui.theme;
  const isDark = ui.resolvedMode === 'dark';
  const styleName = ui.styles.find((s) => s.id === ui.style)?.name || '档案版';
  const copy = getBlogPersona(ui.theme).copy;

  return (
    <header className="app-blog-header">
      <div className="app-blog-utility">
        <div className="app-blog-utility-left cathi-caption">
          <span className="app-blog-signal" aria-hidden="true" />
          {copy.utilityLeft}
          <span className="app-blog-utility-domain">{site.domain || 'BLOG'}</span>
        </div>
        <div className="app-blog-tools">
          <a className="app-blog-rss cathi-caption" href="/rss.xml" target="_blank" rel="noopener noreferrer">
            RSS
          </a>
          <wa-dropdown ref={stylePickerRef as never}>
            <wa-button slot="trigger" size="s" appearance="outlined" aria-label={`切换站点风格，当前 ${styleName}`}>
              <CathiIcon name={ui.style === 'camp' ? 'sparkles' : 'file-text'} size="sm" />
              风格 · {styleName}
            </wa-button>
            {ui.styles.map((style) => (
              <wa-dropdown-item key={style.id} data-style={style.id}>
                {style.name}
                {style.id === ui.style ? ' ✓' : ''}
              </wa-dropdown-item>
            ))}
          </wa-dropdown>
          <wa-dropdown ref={themePickerRef as never}>
            <wa-button slot="trigger" size="s" appearance="outlined" aria-label={`切换主题，当前 ${themeName}`}>
              <CathiIcon name="palette" size="sm" />
              主题 · {themeName}
            </wa-button>
            {ui.themes.map((theme) => (
              <wa-dropdown-item key={theme.id} data-theme={theme.id}>
                {theme.name}
                {theme.id === ui.theme ? ' ✓' : ''}
              </wa-dropdown-item>
            ))}
          </wa-dropdown>
          <wa-dropdown ref={modePickerRef as never}>
            <wa-button
              slot="trigger"
              size="s"
              appearance="outlined"
              aria-label={`切换明暗模式，当前 ${MODE_LABELS[ui.mode]}`}
            >
              <CathiIcon name={isDark ? 'sun' : 'moon'} size="sm" />
              {MODE_LABELS[ui.mode]}
            </wa-button>
            {(['light', 'dark', 'system'] as CathiMode[]).map((mode) => (
              <wa-dropdown-item key={mode} data-mode={mode}>
                {MODE_LABELS[mode]}
                {mode === ui.mode ? ' ✓' : ''}
              </wa-dropdown-item>
            ))}
          </wa-dropdown>
        </div>
      </div>

      <div className="app-blog-masthead">
        <Link to="/" className="app-blog-brand" aria-label={`${site.title} ${copy.brandSub} 首页`}>
          <span className="app-blog-brand-mark" aria-hidden="true">
            <CathiIcon name="book-open" size="md" />
          </span>
          <span className="app-blog-brand-text">
            <span className="cathi-title app-blog-brand-title">{site.title}</span>
            <span className="cathi-caption app-blog-brand-sub">{copy.brandSub}</span>
          </span>
        </Link>

        <Link to="/blog/search" className="app-blog-search-trigger">
          <CathiIcon name="search" size="sm" />
          <span className="cathi-caption">{copy.searchLabel}</span>
          <kbd className="app-blog-kbd">/</kbd>
        </Link>
      </div>

      <nav className="app-blog-nav" aria-label="博客栏目">
        {NAV_ITEMS.map((item, index) => (
          <NavLink
            key={item.url}
            to={item.url}
            end={item.end}
            className={({ isActive }) => `app-blog-nav-link${isActive ? ' is-active' : ''}`}
          >
            <span className="app-blog-nav-index cathi-caption" aria-hidden="true">
              {String(index + 1).padStart(2, '0')}
            </span>
            {item.label}
          </NavLink>
        ))}
      </nav>
    </header>
  );
}