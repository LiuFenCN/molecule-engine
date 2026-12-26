import { useState, useRef, useEffect } from 'react';
import { Search, ChevronDown, Languages, X } from 'lucide-react';
import { useNavStore } from '@/stores/navStore';
import { useShallow } from 'zustand/react/shallow';
import { useThemeColors } from '@/hooks/useTheme';
import { useViewport } from '@/lib/responsive';
import { safeReadLS, openExternalUrl } from '@/lib/storage';

interface SearchEngine {
  id: string;
  name: string;
  icon: string;
  url: string;
}

const SEARCH_ENGINES: SearchEngine[] = [
  { id: 'bing', name: 'Bing', icon: '/navcathi/searchEngine/bing.svg', url: 'https://www.bing.com/search?q={1}' },
  { id: 'baidu', name: '百度', icon: '/navcathi/searchEngine/baidu.svg', url: 'https://www.baidu.com/s?wd={1}' },
  { id: 'google', name: 'Google', icon: '/navcathi/searchEngine/google.svg', url: 'https://www.google.com/search?q={1}' },
  { id: 'sogou', name: '搜狗', icon: '/navcathi/searchEngine/sogou.svg', url: 'https://www.sogou.com/web?query={1}' },
  { id: 'duckduckgo', name: 'DuckDuckGo', icon: '/navcathi/searchEngine/duckduckgo.svg', url: 'https://duckduckgo.com/?q={1}' },
  { id: 'yandex', name: 'Yandex', icon: '/navcathi/searchEngine/yandex.svg', url: 'https://yandex.com/search/?text={1}' },
];

export function NavSearchBar() {
  const { searchQuery, setSearchQuery } = useNavStore(useShallow((s) => ({ searchQuery: s.searchQuery, setSearchQuery: s.setSearchQuery })));
  const tc = useThemeColors();
  const vp = useViewport();
  const [engine, setEngine] = useState<SearchEngine>(() =>
    safeReadLS<SearchEngine | null>('nav_search_engine', null) || SEARCH_ENGINES[0]
  );
  const [showEngines, setShowEngines] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const handleSearch = () => {
    if (!searchQuery.trim()) return;
    openExternalUrl(engine.url.replace('{1}', encodeURIComponent(searchQuery)));
  };

  const handleTranslate = () => {
    if (!searchQuery.trim()) return;
    openExternalUrl(`https://fanyi.baidu.com/#auto/zh/${encodeURIComponent(searchQuery)}`);
  };

  // Close dropdown on click outside
  useEffect(() => {
    if (!showEngines) return;
    const handler = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowEngines(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showEngines]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName || '')) {
        e.preventDefault();
        inputRef.current?.focus();
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    const focusHandler = () => inputRef.current?.focus();
    window.addEventListener('keydown', handler);
    document.addEventListener('nav-action', (e) => {
      if ((e as CustomEvent).detail === 'focus-search') focusHandler();
    });
    return () => {
      window.removeEventListener('keydown', handler);
    };
  }, []);

  // ★ 2026-12-18 Apple 化：搜索框按 HIG 的 Search Field 重排 ——
  //   左侧放大镜、右侧工具图标、聚焦时 accent 描边 + 3px 柔光环（不是整块变亮），
  //   高度走 44px 命中区，圆角 12px。旧版是「通栏胶囊 + 6 个裸图标」，
  //   命中区不足 32px，且圆角 999 与页面里其他圆角毫无关系。
  const searchScale = 0.86 + (vp.scale - 0.62) * 0.28;
  const fieldH = Math.round(44 * searchScale);

  return (
    <div className="relative z-20 flex justify-center px-4" style={{ paddingTop: Math.round(26 * searchScale) }}>
      <style>{`
        .nav-search input::placeholder { color: ${tc.textMuted}; opacity: 0.9; }
        .nav-search input:focus, .nav-search input:focus-visible { outline: none !important; box-shadow: none !important; }
      `}</style>
      <div
        className="nav-search flex w-full items-center"
        style={{
          maxWidth: Math.min(560, Math.round(560 * (0.72 + (vp.scale - 0.62) * 0.42))),
          minHeight: fieldH,
          paddingLeft: 14,
          paddingRight: 6,
          gap: 6,
          borderRadius: 12,
          background: tc.searchBg,
          backdropFilter: 'blur(24px) saturate(180%)',
          WebkitBackdropFilter: 'blur(24px) saturate(180%)',
          border: `1px solid ${focused ? (tc.isDark ? 'rgba(255,255,255,0.24)' : 'rgba(0,0,0,0.16)') : tc.searchBorder}`,
          // 聚焦只用中性描边 + 极淡的中性光晕，不再使用蓝色 accent 外框
          boxShadow: focused
            ? `0 0 0 3.5px ${tc.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'}, ${tc.shadow}`
            : tc.shadow,
          transition: 'border-color 140ms linear, box-shadow 140ms linear',
        }}
      >
        <Search size={16} strokeWidth={2.2} style={{ color: tc.textMuted, flexShrink: 0 }} />
        <input
          ref={inputRef}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
          onFocus={() => { setShowSuggestions(true); setFocused(true); }}
          onBlur={() => { setShowSuggestions(false); setFocused(false); }}
          placeholder="搜索或输入网址"
          className="min-w-0 flex-1 bg-transparent outline-none"
          style={{
            color: tc.textPrimary,
            fontSize: 15,
            fontWeight: 400,
            letterSpacing: '-0.002em',
            height: fieldH - 2,
          }}
        />
        {/* 快捷键提示：只在空输入框且未聚焦时出现，聚焦后让位给内容 */}
        {!searchQuery && !focused && (
          <kbd
            className="hidden shrink-0 select-none items-center justify-center sm:flex"
            style={{
              minWidth: 20,
              height: 20,
              padding: '0 5px',
              borderRadius: 5,
              fontSize: 11,
              fontWeight: 500,
              color: tc.textMuted,
              background: tc.isDark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.05)',
              boxShadow: `inset 0 0 0 0.5px ${tc.isDark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.06)'}`,
              fontFamily: 'inherit',
            }}
          >
            /
          </kbd>
        )}
        {searchQuery && (
          <button
            onClick={() => { setSearchQuery(''); inputRef.current?.focus(); }}
            aria-label="清空"
            className="ap-press flex shrink-0 items-center justify-center rounded-full"
            style={{ width: 24, height: 24, color: tc.textMuted, background: tc.isDark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.06)' }}
          >
            <X size={13} strokeWidth={2.4} />
          </button>
        )}
        <button
          onClick={handleTranslate}
          aria-label="翻译"
          title="翻译"
          className="ap-press flex shrink-0 items-center justify-center rounded-lg"
          style={{ width: 30, height: 30, color: tc.textMuted }}
        >
          <Languages size={16} strokeWidth={1.9} />
        </button>
        {/* 发丝分隔：引擎选择是"模式"，与搜索动作不是同一类操作，用 0.5px 线分开 */}
        <span style={{ width: 0.5, height: 18, background: tc.glassBorder, flexShrink: 0 }} />
        <div ref={dropdownRef} className="relative shrink-0">
          <button
            onClick={() => setShowEngines((v) => !v)}
            aria-label={`搜索引擎：${engine.name}`}
            aria-expanded={showEngines}
            className="ap-press flex shrink-0 items-center gap-1 rounded-lg"
            style={{ height: 30, paddingLeft: 4, paddingRight: 4, color: tc.textSecondary }}
          >
            <img
              src={engine.icon}
              alt=""
              className="h-4 w-4 rounded"
              style={{ borderRadius: 3 }}
              onError={(e) => (e.currentTarget.style.display = 'none')}
            />
            <ChevronDown size={11} strokeWidth={2.4} style={{ opacity: 0.7 }} />
          </button>
          {/* 面板：Apple 的菜单是厚材质 + 12px 圆角 + 4px 内边距 + 28px 行高 */}
          <div
            className="absolute right-0 top-full z-50 mt-2 flex flex-col p-1"
            style={{
              minWidth: 156,
              borderRadius: 12,
              background: tc.isDark ? 'rgba(38, 38, 40, 0.92)' : 'rgba(252, 252, 253, 0.94)',
              backdropFilter: 'blur(30px) saturate(180%)',
              WebkitBackdropFilter: 'blur(30px) saturate(180%)',
              border: `0.5px solid ${tc.glassBorder}`,
              boxShadow: tc.shadowLg,
              opacity: showEngines ? 1 : 0,
              transform: showEngines ? 'translateY(0) scale(1)' : 'translateY(-4px) scale(0.98)',
              transformOrigin: 'top right',
              pointerEvents: showEngines ? 'auto' : 'none',
              visibility: showEngines ? 'visible' : 'hidden',
              transition: 'opacity 140ms linear, transform 140ms cubic-bezier(0.32,0.72,0,1), visibility 140ms',
            }}
          >
            {SEARCH_ENGINES.map((eng) => {
              const active = engine.id === eng.id;
              return (
                <button
                  key={eng.id}
                  onClick={() => {
                    setEngine(eng);
                    setShowEngines(false);
                    localStorage.setItem('nav_search_engine', JSON.stringify(eng));
                  }}
                  className="flex items-center gap-2 whitespace-nowrap text-left"
                  style={{
                    height: 30,
                    padding: '0 8px',
                    borderRadius: 6,
                    fontSize: 13,
                    fontWeight: active ? 600 : 400,
                    color: active ? tc.accent : tc.textPrimary,
                    background: active
                      ? (tc.isDark ? 'rgba(10,132,255,0.18)' : 'rgba(0,113,227,0.10)')
                      : 'transparent',
                  }}
                  onMouseEnter={(e) => { if (!active) e.currentTarget.style.background = tc.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'; }}
                  onMouseLeave={(e) => { if (!active) e.currentTarget.style.background = 'transparent'; }}
                >
                  <img
                    src={eng.icon}
                    alt=""
                    className="h-4 w-4"
                    style={{ borderRadius: 3 }}
                    onError={(e) => (e.currentTarget.style.display = 'none')}
                  />
                  <span className="flex-1">{eng.name}</span>
                  {active && <span style={{ fontSize: 12 }}>✓</span>}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
