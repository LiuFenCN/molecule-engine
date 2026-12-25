import { Link, useLocation } from 'react-router-dom';
import { useState } from 'react';
import { motion } from 'framer-motion';
import {
  Search,
  Moon,
  Sun,
  Menu,
  X,
  Home,
  FileText,
  Compass,
  Camera,
  Film,
  Gamepad2,
  Rocket,
  LinkIcon,
  ShoppingBag,
  BookOpen,
  Tag,
  User,
  CircleDot,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useUIStore } from '@/stores/uiStore';
import { getSiteBoot } from '@/lib/site';

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  '/blog': Home,
  '/blog/articles': FileText,
  '/nav': Compass,
  '/blog/gallery': Camera,
  '/blog/movies': Film,
  '/blog/games': Gamepad2,
  '/blog/projects': Rocket,
  '/blog/links': LinkIcon,
  '/blog/products': ShoppingBag,
  '/blog/diary': BookOpen,
  '/blog/tags': Tag,
  '/blog/about': User,
};

const NAV_ITEMS = [
  { label: '首页', url: '/blog' },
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

export function Header() {
  const location = useLocation();
  const pathname = location.pathname;
  const { themeMode, cycleTheme, sidebarOpen, toggleSidebar, setSearchOpen } =
    useUIStore();
  const [hovered, setHovered] = useState<string | null>(null);
  const site = getSiteBoot();

  return (
    <header className="sticky top-0 z-50 glass">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4">
        <Link to="/" className="flex items-center gap-2 font-bold text-xl">
          <span className="text-gradient truncate max-w-[12rem]">{site.title}</span>
        </Link>

        <nav className="hidden lg:flex items-center gap-1">
          {NAV_ITEMS.map((item) => {
            const Icon = ICON_MAP[item.url];
            const isActive = pathname === item.url;
            return (
              <Link
                key={item.url}
                to={item.url}
                onMouseEnter={() => setHovered(item.url)}
                onMouseLeave={() => setHovered(null)}
                className={cn(
                  'relative flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors',
                  isActive
                    ? 'text-primary'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {Icon && <Icon className="h-4 w-4" />}
                {item.label}
                {(isActive || hovered === item.url) && (
                  <motion.div
                    layoutId="nav-hover"
                    className="absolute inset-0 rounded-lg bg-primary/10"
                    transition={{ type: 'spring', duration: 0.3 }}
                  />
                )}
              </Link>
            );
          })}
        </nav>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setSearchOpen(true)}
            className="rounded-lg p-2 hover:bg-muted transition-colors"
          >
            <Search className="h-5 w-5" />
          </button>
          <button
            onClick={cycleTheme}
            className="rounded-lg p-2 hover:bg-muted transition-colors"
            title={themeMode === 'light' ? '浅色' : themeMode === 'dark' ? '深色' : '自动'}
          >
            {themeMode === 'light' ? (
              <Sun className="h-5 w-5" />
            ) : themeMode === 'dark' ? (
              <Moon className="h-5 w-5" />
            ) : (
              <CircleDot className="h-5 w-5" />
            )}
          </button>
          <button
            onClick={toggleSidebar}
            className="rounded-lg p-2 hover:bg-muted transition-colors lg:hidden"
          >
            {sidebarOpen ? (
              <X className="h-5 w-5" />
            ) : (
              <Menu className="h-5 w-5" />
            )}
          </button>
        </div>
      </div>

      {sidebarOpen && (
        <motion.div
          initial={{ opacity: 0, x: -20 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -20 }}
          className="fixed inset-0 top-16 z-40 bg-background/80 backdrop-blur-sm lg:hidden"
          onClick={toggleSidebar}
        >
          <nav className="flex flex-col p-4 gap-1">
            {NAV_ITEMS.map((item) => {
              const Icon = ICON_MAP[item.url];
              const isActive = pathname === item.url;
              return (
                <Link
                  key={item.url}
                  to={item.url}
                  onClick={toggleSidebar}
                  className={cn(
                    'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
                    isActive
                      ? 'bg-primary/10 text-primary'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                  )}
                >
                  {Icon && <Icon className="h-5 w-5" />}
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </motion.div>
      )}
    </header>
  );
}
