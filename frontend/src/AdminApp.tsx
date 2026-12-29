import { useState, useEffect, useCallback, useRef } from 'react';
import { toast } from 'sonner';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { getSiteBoot } from '@/lib/site';
import './admin.css';

// ===== Design System =====
// 中性石墨底 + 按站点模板切换强调色（博客橙 / 论坛薄荷绿 / 导航蓝）
const T_DARK = {
  bg: '#0b0e13', sidebar: '#11151c', topbar: 'rgba(17,21,28,0.86)', card: '#161b22', cardHover: '#1d232c',
  input: '#0f141a', inputFocus: '#141a22',
  border: 'rgba(255,255,255,0.08)', borderHover: 'rgba(255,255,255,0.15)', borderFocus: 'rgba(255,255,255,0.32)',
  text: '#f2f5f8', textSecondary: '#9aa6b4', textMuted: '#6b7887', textDim: '#46515e',
  red: '#e8632c', redLight: '#ff8a55', redDark: '#c94f1c', redBg: 'rgba(232,99,44,0.13)',
  green: '#30d158', greenBg: 'rgba(48,209,88,0.12)',
  yellow: '#ffd60a', yellowBg: 'rgba(255,214,10,0.12)',
  blue: '#4c8dff', blueBg: 'rgba(76,141,255,0.13)',
  purple: '#bf5af2', purpleBg: 'rgba(191,90,242,0.12)',
  pink: '#ff375f', pinkBg: 'rgba(255,55,95,0.12)',
};

const T_LIGHT = {
  bg: '#f3f5f8', sidebar: '#ffffff', topbar: 'rgba(255,255,255,0.88)', card: '#ffffff', cardHover: '#f8fafc',
  input: '#f2f4f7', inputFocus: '#eef2f6',
  border: 'rgba(15,23,42,0.09)', borderHover: 'rgba(15,23,42,0.16)', borderFocus: 'rgba(15,23,42,0.32)',
  text: '#111827', textSecondary: '#5b6573', textMuted: '#8b95a3', textDim: '#b6bec9',
  red: '#e8632c', redLight: '#ff8a55', redDark: '#c94f1c', redBg: 'rgba(232,99,44,0.10)',
  green: '#1fa855', greenBg: 'rgba(31,168,85,0.10)',
  yellow: '#c58b00', yellowBg: 'rgba(197,139,0,0.10)',
  blue: '#3b77e8', blueBg: 'rgba(59,119,232,0.10)',
  purple: '#9b45cf', purpleBg: 'rgba(155,69,207,0.10)',
  pink: '#e63563', pinkBg: 'rgba(230,53,99,0.10)',
};

const TEMPLATE_ACCENTS: Record<string, { red: string; redLight: string; redDark: string; redBg: string }> = {
  blog: { red: '#e8632c', redLight: '#ff8a55', redDark: '#c94f1c', redBg: 'rgba(232,99,44,0.13)' },
  forum: { red: '#35c896', redLight: '#5fe0b1', redDark: '#239d73', redBg: 'rgba(53,200,150,0.13)' },
  nav: { red: '#4c8dff', redLight: '#77a9ff', redDark: '#3570d9', redBg: 'rgba(76,141,255,0.13)' },
};

let _adminTheme: 'light' | 'dark' | 'auto' = (localStorage.getItem('admin_theme') as 'light' | 'dark' | 'auto') || 'dark';
let _adminTemplate: string = (getSiteBoot().template || 'blog').toLowerCase();
let _adminThemeListeners: Set<() => void> = new Set();

function getAdminTheme(): 'light' | 'dark' { return _adminTheme === 'auto' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : _adminTheme; }
function getT() {
  const base = getAdminTheme() === 'dark' ? T_DARK : T_LIGHT;
  const accent = TEMPLATE_ACCENTS[_adminTemplate] || TEMPLATE_ACCENTS.blog;
  return { ...base, ...accent };
}
function setAdminTemplate(template: string) {
  const next = (template || 'blog').toLowerCase();
  if (next === _adminTemplate) return;
  _adminTemplate = next;
  _adminThemeListeners.forEach(fn => fn());
}
function useAdminTheme() {
  const [, forceUpdate] = useState(0);
  useEffect(() => {
    const listener = () => forceUpdate(n => n + 1);
    _adminThemeListeners.add(listener);
    return () => { _adminThemeListeners.delete(listener); };
  }, []);
  return getT();
}
function setAdminTheme(mode: 'light' | 'dark' | 'auto') {
  _adminTheme = mode;
  localStorage.setItem('admin_theme', mode);
  _adminThemeListeners.forEach(fn => fn());
}
function cycleAdminTheme() {
  const order: ('light' | 'dark' | 'auto')[] = ['dark', 'light', 'auto'];
  const next = order[(order.indexOf(_adminTheme) + 1) % 3];
  setAdminTheme(next);
}

function useAdminThemeHook() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const listener = () => setTick(t => t + 1);
    _adminThemeListeners.add(listener);
    return () => { _adminThemeListeners.delete(listener); };
  }, []);
  return getT();
}

// T as a Proxy that always reads current theme
const T = new Proxy({} as typeof T_DARK, {
  get(_, key: string) {
    return (getT() as any)[key];
  }
});

// ===== Spacing System =====
const S = {
  xs: '4px', sm: '8px', md: '12px', lg: '16px', xl: '24px', xxl: '32px',
};

// ===== Typography =====
const F = {
  display: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif",
  body: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif",
  mono: "'JetBrains Mono', 'Fira Code', 'SF Mono', monospace",
};

// ===== Animation =====
const A = {
  fast: '150ms ease',
  normal: '200ms ease',
  slow: '300ms ease',
  spring: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
};

// ===== Reusable Components =====
function DInput({ className = '', ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`w-full px-3.5 py-2.5 rounded-[10px] text-sm outline-none transition-all ${className}`}
      style={{
        background: T.input,
        border: `1px solid ${T.border}`,
        color: T.text,
        fontFamily: F.body,
        ...props.style,
      }}
      onFocus={(e) => {
        e.currentTarget.style.borderColor = T.borderFocus;
        e.currentTarget.style.background = T.inputFocus;
        props.onFocus?.(e);
      }}
      onBlur={(e) => {
        e.currentTarget.style.borderColor = T.border;
        e.currentTarget.style.background = T.input;
        props.onBlur?.(e);
      }}
    />
  );
}

function DTextarea({ className = '', ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={`w-full px-3.5 py-2.5 rounded-[10px] text-sm outline-none transition-all resize-none ${className}`}
      style={{
        background: T.input,
        border: `1px solid ${T.border}`,
        color: T.text,
        fontFamily: F.body,
        ...props.style,
      }}
      onFocus={(e) => {
        e.currentTarget.style.borderColor = T.borderFocus;
        e.currentTarget.style.background = T.inputFocus;
        props.onFocus?.(e);
      }}
      onBlur={(e) => {
        e.currentTarget.style.borderColor = T.border;
        e.currentTarget.style.background = T.input;
        props.onBlur?.(e);
      }}
    />
  );
}

function DCard({ children, className = '', hover = false, style, ...props }: React.HTMLAttributes<HTMLDivElement> & { hover?: boolean }) {
  const [isHovered, setIsHovered] = useState(false);
  return (
    <div
      className={`rounded-2xl transition-all duration-200 ${className}`}
      style={{
        background: hover && isHovered ? T.cardHover : T.card,
        border: `1px solid ${hover && isHovered ? T.borderHover : T.border}`,
        boxShadow: hover && isHovered ? '0 10px 30px rgba(0,0,0,0.12)' : '0 1px 2px rgba(0,0,0,0.06)',
        ...style,
      }}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      {...props}
    >
      {children}
    </div>
  );
}

function DPageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between mb-6">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight" style={{ color: T.text, fontFamily: F.display }}>{title}</h1>
        {subtitle && <p className="text-sm mt-1.5" style={{ color: T.textSecondary }}>{subtitle}</p>}
      </div>
      {action && <div className="flex items-center gap-2 shrink-0">{action}</div>}
    </div>
  );
}

function DSectionHeader({ title, extra }: { title: string; extra?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between mb-4">
      <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: T.textMuted }}>{title}</h3>
      {extra}
    </div>
  );
}

function DButton({
  children,
  variant = 'primary',
  size = 'md',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
}) {
  const [isHovered, setIsHovered] = useState(false);
  const [isActive, setIsActive] = useState(false);

  const variants = {
    primary: {
      background: isActive ? T.redDark : isHovered ? T.red : T.red,
      color: '#fff',
      border: 'none',
    },
    secondary: {
      background: isActive ? T.borderHover : isHovered ? T.borderHover : T.card,
      color: T.text,
      border: `1px solid ${T.border}`,
    },
    ghost: {
      background: isHovered ? T.border : 'transparent',
      color: T.textSecondary,
      border: 'none',
    },
    danger: {
      background: isHovered ? 'rgba(239,68,68,0.15)' : 'transparent',
      color: isHovered ? T.red : T.textSecondary,
      border: 'none',
    },
  };

  const sizes = {
    sm: 'px-2.5 py-1.5 text-xs',
    md: 'px-3 py-2 text-sm',
  };

  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-all ${sizes[size]} ${props.className || ''}`}
      style={{
        ...variants[variant],
        fontFamily: F.body,
        cursor: props.disabled ? 'not-allowed' : 'pointer',
        opacity: props.disabled ? 0.5 : 1,
        ...props.style,
      }}
      onMouseEnter={() => !props.disabled && setIsHovered(true)}
      onMouseLeave={() => { setIsHovered(false); setIsActive(false); }}
      onMouseDown={() => !props.disabled && setIsActive(true)}
      onMouseUp={() => setIsActive(false)}
    >
      {children}
    </button>
  );
}

function DEmpty({ text, icon }: { text: string; icon?: string }) {
  return (
    <div className="py-16 text-center">
      {icon && <div className="text-4xl mb-3">{icon}</div>}
      <p className="text-sm" style={{ color: T.textMuted }}>{text}</p>
    </div>
  );
}

function DLoading() {
  return (
    <div className="py-16 text-center">
      <div
        className="h-6 w-6 mx-auto animate-spin rounded-full"
        style={{ border: `2px solid ${T.border}`, borderTopColor: T.red }}
      />
    </div>
  );
}

// ===== API =====
// 读取指定名称的 Cookie 值（用于双提交 CSRF）
function getCookie(name: string): string | null {
  const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : null;
}

// 不安全方法（写操作）需要附带 X-CSRF-Token 头，值与登录下发的 csrf_token Cookie 一致
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'DELETE', 'PATCH']);

async function api(path: string, opts?: RequestInit) {
  const method = (opts?.method || 'GET').toUpperCase();
  const headers: Record<string, string> = { ...(opts?.headers as any) };
  // 站点级管理：管理目标站点由后台切换器选择（localStorage.admin_site_id），
  // 后端按 X-Site-Id 把请求路由到目标站点。
  if (path.startsWith('/admin/')) {
    const siteId = localStorage.getItem('admin_site_id');
    if (siteId) headers['X-Site-Id'] = siteId;
  }
  if (UNSAFE_METHODS.has(method)) {
    const csrf = getCookie('csrf_token');
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }
  const res = await fetch(path, {
    credentials: 'include',
    ...opts,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
  if (res.status === 303 || res.status === 302) {
    window.location.href = '/admin';
    throw new Error('unauthorized');
  }
  return res.json();
}

// ===== Auth =====
function useAuth() {
  const [auth, setAuth] = useState<{ ok: boolean; username: string; role?: string; role_label?: string; is_admin?: boolean } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api('/api/auth/check')
      .then((d) => { setAuth(d); setLoading(false); })
      .catch(() => { setAuth({ ok: false, username: '', is_admin: false }); setLoading(false); });
  }, []);

  const login = async (u: string, p: string) => {
    const d = await api('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: u, password: p }),
    });
    if (!d?.ok) return false;
    // 登录成功后重新拉取角色，后台只允许管理员进入
    try {
      const chk = await api('/api/auth/check');
      if (chk?.ok) { setAuth(chk); return true; }
    } catch { /* noop */ }
    setAuth({ ok: true, username: u, is_admin: false });
    return true;
  };

  const logout = async () => {
    await api('/api/auth/logout').catch(() => {});
    setAuth({ ok: false, username: '', is_admin: false });
  };

  return { auth, loading, login, logout };
}

function AdminForbiddenPage({ username, roleLabel, onLogout }: { username: string; roleLabel?: string; onLogout: () => void }) {
  return (
    <div
      className="min-h-screen flex items-center justify-center px-6"
      style={{
        background: '#0b0e13', fontFamily: F.body,
        ['--admin-accent' as any]: T.red,
        ['--admin-text' as any]: T.text,
        ['--admin-text-secondary' as any]: T.textSecondary,
        ['--admin-border' as any]: T.border,
        ['--admin-card' as any]: '#11151c',
        ['--admin-input' as any]: '#0f141a',
      }}
    >
      <div className="w-full max-w-[420px] rounded-2xl p-7 text-center" style={{ background: '#11151c', border: '1px solid rgba(255,255,255,0.08)' }}>
        <div className="w-12 h-12 mx-auto rounded-xl flex items-center justify-center text-xl font-bold" style={{ background: T.red, color: '#fff' }}>分</div>
        <h1 className="mt-4 text-xl font-semibold" style={{ color: T.text }}>需要管理员权限</h1>
        <p className="mt-2 text-sm leading-relaxed" style={{ color: T.textSecondary }}>
          当前登录账号 <strong style={{ color: T.text }}>{username}</strong>（{roleLabel || '普通用户'}）没有管理后台权限，后台仅对管理员开放。
        </p>
        <div className="mt-6 flex flex-col gap-2">
          <button type="button" className="admin-solid-btn w-full py-2.5" onClick={onLogout}>退出并换管理员登录</button>
          <a href="/" className="admin-outline-btn w-full py-2.5">返回站点</a>
        </div>
      </div>
    </div>
  );
}

// ===== Login Page =====
function LoginPage({ onLogin }: { onLogin: (u: string, p: string) => Promise<boolean> }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    const ok = await onLogin(username, password);
    if (!ok) setError('用户名或密码错误');
    setSubmitting(false);
  };

  return (
    <div className="min-h-screen flex" style={{ background: '#000', fontFamily: F.body }}>
      {/* Left Panel - Branding */}
      <div className="hidden lg:flex flex-1 items-center justify-center relative overflow-hidden">
        <div className="absolute inset-0" style={{ background: 'linear-gradient(135deg, #000 0%, #1a1a2e 50%, #000 100%)' }} />
        <div className="absolute inset-0" style={{ background: 'radial-gradient(circle at 30% 50%, rgba(10,132,255,0.12) 0%, transparent 50%)' }} />
        <div className="relative z-10 text-center px-12">
          <div className="w-24 h-24 mx-auto mb-6 rounded-2xl flex items-center justify-center" style={{ background: T.red, boxShadow: '0 20px 40px rgba(255,59,48,0.25)' }}>
            <span className="text-4xl font-black text-white">分</span>
          </div>
          <h2 className="text-3xl font-bold tracking-tight" style={{ color: T.text }}>分子引擎</h2>
          <p className="mt-2 text-base" style={{ color: T.textSecondary }}>站点管理后台</p>
        </div>
      </div>

      {/* Right Panel - Form */}
      <div className="flex-1 flex items-center justify-center px-6">
        <div style={{ width: '100%', maxWidth: '320px' }}>
          {/* Mobile Logo */}
          <div className="lg:hidden mb-10 text-center">
            <div className="w-16 h-16 mx-auto mb-4 rounded-xl flex items-center justify-center" style={{ background: T.red }}>
              <span className="text-2xl font-black text-white">分</span>
            </div>
          </div>

          <h1 className="text-2xl font-bold mb-1" style={{ color: T.text }}>登录</h1>
          <p className="text-sm mb-8" style={{ color: T.textSecondary }}>输入凭据以访问管理面板</p>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium mb-2" style={{ color: T.textMuted }}>用户名</label>
              <DInput
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="输入用户名"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-2" style={{ color: T.textMuted }}>密码</label>
              <DInput
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="输入密码"
                required
              />
            </div>

            {error && (
              <p className="text-sm py-2 px-3 rounded-lg" style={{ color: T.red, background: T.redBg }}>
                {error}
              </p>
            )}

            <DButton
              type="submit"
              disabled={submitting}
              className="w-full py-2.5"
            >
              {submitting ? '登录中...' : '登录'}
            </DButton>
          </form>

          <a
            href="/"
            className="block text-center text-sm mt-6 transition-colors hover:opacity-80"
            style={{ color: T.textSecondary }}
          >
            ← 返回首页
          </a>
        </div>
      </div>
    </div>
  );
}

// ===== Navigation =====
const NAV_DEFS: Record<string, { label: string; path: string }> = {
  dashboard: { label: '仪表盘', path: 'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z' },
  posts: { label: '文章', path: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M16 13H8 M16 17H8 M10 9H8' },
  comments: { label: '评论', path: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' },
  movies: { label: '电影', path: 'M18 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zM6 3v14 M22 7H2 M22 11H2 M22 15H2' },
  games: { label: '游戏', path: 'M6 12h4M8 10v4M15 13h.01M18 11h.01 M2 6h20v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6z' },
  projects: { label: '项目', path: 'M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0 M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5' },
  links: { label: '友情链接', path: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71 M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' },
  products: { label: '周边', path: 'M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z M3 6h18 M16 10a4 4 0 0 1-8 0' },
  diary: { label: '日记', path: 'M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z' },
  media: { label: '媒体', path: 'M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z' },
  tags: { label: '标签', path: 'M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z M7 7h.01' },
  users: { label: '用户', path: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M23 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75' },
  stats: { label: '统计', path: 'M18 20V10 M12 20V4 M6 20v-6' },
  forum: { label: '论坛管理', path: 'M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M9 22V12h6v10' },
  backup: { label: '备份', path: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M7 10l5 5 5-5 M12 15V3' },
  settings: { label: '站点基础设置', path: 'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z' },
  changelog: { label: '更新日志', path: 'M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z' },
  'nav-overview': { label: '模板概览', path: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z M16.24 7.76l-2.12 6.36-6.36 2.12 2.12-6.36 6.36-2.12z' },
  'nav-manage': { label: '导航内容管理', path: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71 M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71 M8 16h8 M16 8h.01' },
};

type AdminNavGroup = { title: string; items: string[] };

const TEMPLATE_META: Record<string, { name: string; desc: string }> = {
  blog: { name: '博客站点', desc: '文章、评论、收藏与个人内容' },
  forum: { name: '论坛社区', desc: '帖子、成员、商城装扮与论坛设置' },
  nav: { name: '导航站点', desc: '导航目录展示与站点基础配置' },
};

const ADMIN_NAV: Record<string, AdminNavGroup[]> = {
  blog: [
    { title: '概览', items: ['dashboard', 'stats'] },
    { title: '内容', items: ['posts', 'comments', 'diary', 'media', 'tags'] },
    { title: '收藏与页面', items: ['movies', 'games', 'projects', 'links', 'products'] },
    { title: '成员', items: ['users'] },
    { title: '系统', items: ['backup', 'settings', 'changelog'] },
  ],
  forum: [
    { title: '论坛', items: ['forum'] },
    { title: '成员与资源', items: ['users', 'media'] },
    { title: '系统', items: ['backup', 'settings', 'changelog'] },
  ],
  nav: [
    { title: '导航站', items: ['nav-overview', 'nav-manage'] },
    { title: '系统', items: ['backup', 'settings', 'changelog'] },
  ],
};

function templateMeta(template?: string) {
  return TEMPLATE_META[(template || 'blog').toLowerCase()] || { name: template || '未知模板', desc: '站点管理' };
}

function defaultPageForTemplate(template?: string) {
  const tpl = (template || 'blog').toLowerCase();
  if (tpl === 'forum') return 'forum';
  if (tpl === 'nav') return 'nav-overview';
  return 'dashboard';
}

// SVG 图标组件
function Icon({ path, size = 18, color }: { path: string; size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color || 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
      <path d={path} />
    </svg>
  );
}

// ===== 导航模板概览 =====
function NavTemplateOverviewPage({ site }: { site?: { id: string; domain: string; title: string; template: string; default?: boolean } }) {
  return (
    <div className="admin-page">
      <DPageHeader
        title="导航站概览"
        subtitle={`${site?.title || '当前导航站点'} · 导航模板（nav）只负责导航目录展示，不包含文章、评论、商城等博客/论坛功能`}
        action={
          <a href="/" target="_blank" rel="noreferrer" className="admin-outline-btn">打开导航站 ↗</a>
        }
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <DCard className="p-5 lg:col-span-2 space-y-4">
          <div className="admin-kicker">TEMPLATE · NAV</div>
          <div>
            <h2 className="text-lg font-semibold" style={{ color: T.text }}>这个后台只管理导航站相关配置</h2>
            <p className="text-sm mt-2 leading-relaxed" style={{ color: T.textSecondary }}>
              说明：后台菜单已按模板收窄，左侧只保留导航站相关入口，避免混入博客文章、评论、收藏、论坛商品等无关入口。
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="admin-info-tile">
              <div className="admin-info-tile-title">站点标题</div>
              <div className="admin-info-tile-value">{site?.title || '未命名导航站'}</div>
            </div>
            <div className="admin-info-tile">
              <div className="admin-info-tile-title">绑定域名</div>
              <div className="admin-info-tile-value font-mono text-[13px]">{site?.domain || window.location.host}</div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <button className="admin-solid-btn" onClick={() => (window as any).__adminNav?.('nav-manage')}>管理导航内容</button>
            <button className="admin-outline-btn" onClick={() => (window as any).__adminNav?.('settings')}>站点基础设置</button>
            <button className="admin-outline-btn" onClick={() => (window as any).__adminNav?.('backup')}>备份与迁移</button>
          </div>
        </DCard>
        <DCard className="p-5 space-y-4">
          <div className="admin-kicker">管理范围</div>
          <div className="space-y-3 text-sm" style={{ color: T.textSecondary }}>
            <div className="flex items-start gap-2.5">
              <span className="admin-dot" />
              <p><strong style={{ color: T.text }}>导航内容管理</strong>：编辑顶部页面、文件夹分组、书签链接与站点标题描述，保存前自动备份。</p>
            </div>
            <div className="flex items-start gap-2.5">
              <span className="admin-dot" />
              <p><strong style={{ color: T.text }}>站点基础设置</strong>：站点标题、描述、域名、模板预设等基础信息。</p>
            </div>
            <div className="flex items-start gap-2.5">
              <span className="admin-dot" />
              <p><strong style={{ color: T.text }}>备份与更新日志</strong>：整站备份、快照与版本记录。</p>
            </div>
            <div className="flex items-start gap-2.5">
              <span className="admin-dot" />
              <p><strong style={{ color: T.text }}>组件与工具栏</strong>：日历等挂件和底部工具栏数据保持原样，后台只统计组件数量。</p>
            </div>
          </div>
        </DCard>
      </div>
    </div>
  );
}

// ===== 导航内容管理 =====
type NavPageItem = { id: string; name: string; src: string; sort: number };
type NavFolderItem = { id: string; name: string; src: string; sort: number; pageGroup: string; pid: string };
type NavLinkItem = { id: string; name: string; url: string; desc: string; src: string; sort: number; pageGroup: string; pid: string };
type NavAdminData = {
  site: { title: string; description: string };
  pages: NavPageItem[];
  folders: NavFolderItem[];
  links: NavLinkItem[];
  stats: { pages: number; folders: number; links: number; components: number };
  modified_at?: string;
};
type NavModal =
  | { kind: 'link'; id: string; name: string; url: string; desc: string; src: string; pageGroup: string; pid: string; sort: string }
  | { kind: 'page'; id: string; name: string; src: string; sort: string }
  | { kind: 'folder'; id: string; name: string; pageGroup: string; pid: string; src: string; sort: string };

async function navAdminReq(path: string, body?: any) {
  const res = await api(path, body === undefined ? undefined : { method: 'POST', body: JSON.stringify(body) });
  if (!res?.success) throw new Error(res?.error || '操作失败');
  return res.data;
}

function NavManagePage() {
  const [data, setData] = useState<NavAdminData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'links' | 'pages' | 'site'>('links');

  const [pageFilter, setPageFilter] = useState('');
  const [folderFilter, setFolderFilter] = useState('');
  const [query, setQuery] = useState('');
  const [pageIndex, setPageIndex] = useState(0);
  const PAGE_SIZE = 24;

  const [folderPageFilter, setFolderPageFilter] = useState('');
  const [modal, setModal] = useState<NavModal | null>(null);
  const [siteTitle, setSiteTitle] = useState('');
  const [siteDesc, setSiteDesc] = useState('');

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const d = await navAdminReq('/admin/nav/overview/');
      setData(d);
      setLoadError('');
    } catch (e: any) {
      setLoadError(e?.message || '加载导航数据失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!data) return;
    setSiteTitle(data.site.title || '');
    setSiteDesc(data.site.description || '');
    if (pageFilter && !data.pages.some(p => p.id === pageFilter)) setPageFilter('');
    if (folderPageFilter && !data.pages.some(p => p.id === folderPageFilter)) setFolderPageFilter('');
    if (folderFilter && folderFilter !== '__root__' && !data.folders.some(f => f.id === folderFilter)) setFolderFilter('');
  }, [data]);

  useEffect(() => {
    if (!pageFilter) return;
    if (folderFilter && folderFilter !== '__root__') {
      const f = data?.folders.find(x => x.id === folderFilter);
      if (f && f.pageGroup !== pageFilter) setFolderFilter('');
    }
  }, [pageFilter, folderFilter, data]);

  useEffect(() => { setPageIndex(0); }, [pageFilter, folderFilter, query, tab]);

  useEffect(() => {
    if (!modal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) setModal(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modal, busy]);

  const pages = data?.pages || [];
  const folders = data?.folders || [];
  const links = data?.links || [];
  const stats = data?.stats || { pages: 0, folders: 0, links: 0, components: 0 };

  const pageName = (id: string) => pages.find(p => p.id === id)?.name || '未归属页面';
  const folderById = new Map(folders.map(f => [f.id, f]));
  const folderPath = (id: string): string => {
    if (!id) return '';
    const names: string[] = [];
    let cur = folderById.get(id);
    let guard = 0;
    while (cur && guard < 12) {
      names.unshift(cur.name);
      cur = cur.pid ? folderById.get(cur.pid) : undefined;
      guard += 1;
    }
    return names.join(' / ');
  };
  const pageLinkCount = (pageId: string) => links.filter(l => l.pageGroup === pageId).length;
  const pageFolderCount = (pageId: string) => folders.filter(f => f.pageGroup === pageId).length;
  const folderLinkCount = (folderId: string) => links.filter(l => l.pid === folderId).length;
  const childFolderCount = (folderId: string) => folders.filter(f => f.pid === folderId).length;

  const filteredLinks = links.filter(l => {
    if (pageFilter && l.pageGroup !== pageFilter) return false;
    if (folderFilter === '__root__' && l.pid) return false;
    if (folderFilter && folderFilter !== '__root__' && l.pid !== folderFilter) return false;
    const q = query.trim().toLowerCase();
    if (q) {
      const hay = `${l.name} ${l.url} ${l.desc} ${pageName(l.pageGroup)} ${folderPath(l.pid)}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const totalPages = Math.max(1, Math.ceil(filteredLinks.length / PAGE_SIZE));
  const curPage = Math.min(pageIndex, totalPages - 1);
  const visibleLinks = filteredLinks.slice(curPage * PAGE_SIZE, curPage * PAGE_SIZE + PAGE_SIZE);

  const folderFilterOptions = folders
    .filter(f => !pageFilter || f.pageGroup === pageFilter)
    .sort((a, b) => pageName(a.pageGroup).localeCompare(pageName(b.pageGroup)) || a.sort - b.sort);

  const folderPageName = (f: NavFolderItem) => pageName(f.pageGroup);

  const runAction = async (fn: () => Promise<any>, okMsg: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      await load(true);
      toast.success(okMsg);
    } catch (e: any) {
      toast.error(e?.message || '操作失败');
    } finally {
      setBusy(false);
    }
  };

  const openNewPage = () => setModal({ kind: 'page', id: '', name: '', src: '/navcathi/static/home.svg', sort: '' });

  const openNewFolder = (pageId?: string) => {
    const pg = pageId || folderPageFilter || pageFilter || pages[0]?.id || '';
    if (!pg) { toast.error('请先创建一个导航页面'); setTab('pages'); return; }
    setModal({ kind: 'folder', id: '', name: '', pageGroup: pg, pid: '', src: '', sort: '' });
  };

  const openNewLink = () => {
    const pg = pageFilter || pages[0]?.id || '';
    if (!pg) { toast.error('请先在「页面与文件夹」里创建页面'); setTab('pages'); return; }
    const pid = folderFilter && folderFilter !== '__root__' ? folderFilter : '';
    setModal({ kind: 'link', id: '', name: '', url: '', desc: '', src: '', pageGroup: pg, pid, sort: '' });
  };

  const openEditLink = (l: NavLinkItem) => setModal({
    kind: 'link', id: l.id, name: l.name, url: l.url, desc: l.desc || '', src: l.src || '',
    pageGroup: l.pageGroup, pid: l.pid || '', sort: String(l.sort),
  });
  const openEditPage = (p: NavPageItem) => setModal({ kind: 'page', id: p.id, name: p.name, src: p.src || '', sort: String(p.sort) });
  const openEditFolder = (f: NavFolderItem) => setModal({
    kind: 'folder', id: f.id, name: f.name, pageGroup: f.pageGroup, pid: f.pid || '', src: f.src || '', sort: String(f.sort),
  });

  const submitModal = async () => {
    if (!modal || busy) return;
    let path = '';
    let payload: any = {};
    let okMsg = '';
    if (modal.kind === 'link') {
      if (!modal.name.trim()) return toast.error('请填写书签名称');
      if (!modal.url.trim()) return toast.error('请填写链接地址');
      if (!modal.pageGroup) return toast.error('请选择所属页面');
      path = '/admin/nav/link/save/';
      payload = {
        id: modal.id, name: modal.name.trim(), url: modal.url.trim(), desc: modal.desc.trim(),
        src: modal.src.trim(), pageGroup: modal.pageGroup, pid: modal.pid || '',
      };
      if (modal.sort.trim() !== '') payload.sort = Number(modal.sort) || 0;
      okMsg = modal.id ? '书签已更新' : '书签已添加';
    } else if (modal.kind === 'page') {
      if (!modal.name.trim()) return toast.error('请填写页面名称');
      path = '/admin/nav/page/save/';
      payload = { id: modal.id, name: modal.name.trim(), src: modal.src.trim() };
      if (modal.sort.trim() !== '') payload.sort = Number(modal.sort) || 0;
      okMsg = modal.id ? '页面已更新' : '页面已创建';
    } else {
      if (!modal.name.trim()) return toast.error('请填写文件夹名称');
      if (!modal.pageGroup) return toast.error('请选择所属页面');
      path = '/admin/nav/folder/save/';
      payload = {
        id: modal.id, name: modal.name.trim(), pageGroup: modal.pageGroup,
        pid: modal.pid || '', src: modal.src.trim(),
      };
      if (modal.sort.trim() !== '') payload.sort = Number(modal.sort) || 0;
      okMsg = modal.id ? '文件夹已更新' : '文件夹已创建';
    }
    setBusy(true);
    try {
      await navAdminReq(path, payload);
      setModal(null);
      await load(true);
      toast.success(okMsg);
    } catch (e: any) {
      toast.error(e?.message || '保存失败');
    } finally {
      setBusy(false);
    }
  };

  const saveSite = async () => {
    if (busy) return;
    if (!siteTitle.trim()) return toast.error('请填写导航站标题');
    setBusy(true);
    try {
      await navAdminReq('/admin/nav/site/save/', { title: siteTitle.trim(), description: siteDesc.trim() });
      await load(true);
      toast.success('导航站信息已保存');
    } catch (e: any) {
      toast.error(e?.message || '保存失败');
    } finally {
      setBusy(false);
    }
  };

  const deleteLink = (l: NavLinkItem) => {
    if (!confirm(`确定删除书签「${l.name}」？此操作不可撤销。`)) return;
    runAction(() => navAdminReq('/admin/nav/link/delete/', { id: l.id }), '书签已删除');
  };

  const deletePage = (p: NavPageItem) => {
    const lc = pageLinkCount(p.id);
    const fc = pageFolderCount(p.id);
    if (!confirm(`删除页面「${p.name}」会同时删除该页面下的 ${fc} 个文件夹和 ${lc} 个书签（组件也会一并移除），且不可撤销。确定删除？`)) return;
    if (pageFilter === p.id) setPageFilter('');
    if (folderPageFilter === p.id) setFolderPageFilter('');
    runAction(() => navAdminReq('/admin/nav/page/delete/', { id: p.id }), '页面已删除');
  };

  const deleteFolder = (f: NavFolderItem) => {
    const total = folderLinkCount(f.id) + childFolderCount(f.id);
    if (!confirm(`确定删除文件夹「${f.name}」？其中的 ${total} 项会移到上一级，不会删除书签。`)) return;
    runAction(() => navAdminReq('/admin/nav/folder/delete/', { id: f.id }), '文件夹已删除');
  };

  const clearFilters = () => { setPageFilter(''); setFolderFilter(''); setQuery(''); };

  const modifiedText = (() => {
    if (!data?.modified_at) return '—';
    const d = new Date(data.modified_at);
    return isNaN(d.getTime()) ? data.modified_at : d.toLocaleString('zh-CN', { hour12: false });
  })();

  if (loading && !data) {
    return (
      <div className="admin-page">
        <DPageHeader title="导航内容管理" subtitle="管理导航页面、文件夹与书签" />
        <DCard className="p-10 text-center text-sm" style={{ color: T.textSecondary }}>正在加载导航数据…</DCard>
      </div>
    );
  }

  if (loadError && !data) {
    return (
      <div className="admin-page">
        <DPageHeader title="导航内容管理" subtitle="管理导航页面、文件夹与书签" />
        <DCard className="p-8 space-y-3">
          <div className="text-sm" style={{ color: T.red }}>{loadError}</div>
          <button type="button" className="admin-solid-btn" onClick={() => load()}>重试</button>
        </DCard>
      </div>
    );
  }

  const folderOptionsForModal = modal?.kind === 'folder'
    ? folders.filter(f => f.pageGroup === modal.pageGroup && f.id !== modal.id)
    : modal?.kind === 'link'
      ? folders.filter(f => f.pageGroup === modal.pageGroup)
      : [];

  return (
    <div className="admin-page">
      <DPageHeader
        title="导航内容管理"
        subtitle={`${data?.site.title || '导航站'} · 管理顶部页面、文件夹与书签链接（保存后自动备份）`}
        action={
          <div className="flex items-center gap-2">
            <button type="button" className="admin-outline-btn" onClick={() => load(true)} disabled={busy}>{loading ? '刷新中…' : '刷新'}</button>
            {tab === 'links' && <button type="button" className="admin-solid-btn" onClick={openNewLink} disabled={busy}>＋ 添加书签</button>}
            {tab === 'pages' && (
              <>
                <button type="button" className="admin-outline-btn" onClick={() => openNewFolder()} disabled={busy}>＋ 新建文件夹</button>
                <button type="button" className="admin-solid-btn" onClick={openNewPage} disabled={busy}>＋ 新建页面</button>
              </>
            )}
          </div>
        }
      />

      <div className="navm-summary">
        <div className="navm-summary-item"><span>页面</span><strong>{stats.pages}</strong></div>
        <div className="navm-summary-item"><span>书签</span><strong>{stats.links}</strong></div>
        <div className="navm-summary-item"><span>文件夹</span><strong>{stats.folders}</strong></div>
        <div className="navm-summary-item"><span>组件</span><strong>{stats.components}</strong></div>
        <div className="navm-summary-item navm-summary-wide"><span>最近保存</span><strong className="is-time">{modifiedText}</strong></div>
      </div>

      <div className="navm-segment" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'links'} className={tab === 'links' ? 'is-active' : ''} onClick={() => setTab('links')}>
          书签管理 <span>{stats.links}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'pages'} className={tab === 'pages' ? 'is-active' : ''} onClick={() => setTab('pages')}>
          页面与文件夹 <span>{stats.pages} / {stats.folders}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'site'} className={tab === 'site' ? 'is-active' : ''} onClick={() => setTab('site')}>
          站点信息
        </button>
      </div>

      {/* ===== 书签管理 ===== */}
      {tab === 'links' && (
        <div className="space-y-4">
          <DCard className="p-4">
            <div className="navm-filters">
              <div className="navm-field">
                <label>所属页面</label>
                <select value={pageFilter} onChange={(e) => { setPageFilter(e.target.value); setFolderFilter(''); }} style={{ background: T.input, borderColor: T.border, color: T.text }}>
                  <option value="">全部页面</option>
                  {pages.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <div className="navm-field">
                <label>文件夹</label>
                <select value={folderFilter} onChange={(e) => setFolderFilter(e.target.value)} style={{ background: T.input, borderColor: T.border, color: T.text }}>
                  <option value="">全部文件夹</option>
                  <option value="__root__">未放入文件夹</option>
                  {folderFilterOptions.map(f => (
                    <option key={f.id} value={f.id}>
                      {(pageFilter ? '' : `${pageName(f.pageGroup)} / `) + folderPath(f.id)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="navm-field navm-field-grow">
                <label>搜索</label>
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索名称、网址、描述或文件夹…"
                  style={{ background: T.input, borderColor: T.border, color: T.text }}
                />
              </div>
              <div className="navm-filter-foot">
                <span>共 <strong style={{ color: T.text }}>{filteredLinks.length}</strong> 个书签</span>
                {(pageFilter || folderFilter || query) && (
                  <button type="button" className="admin-text-btn" onClick={clearFilters}>清除筛选</button>
                )}
              </div>
            </div>
          </DCard>

          {pages.length === 0 ? (
            <DCard className="p-10 text-center space-y-3">
              <div className="text-sm" style={{ color: T.textSecondary }}>还没有导航页面，先创建一个页面才能添加书签。</div>
              <button type="button" className="admin-solid-btn" onClick={() => { setTab('pages'); openNewPage(); }}>新建第一个页面</button>
            </DCard>
          ) : filteredLinks.length === 0 ? (
            <DCard className="p-10 text-center space-y-3">
              <div className="text-sm" style={{ color: T.textSecondary }}>没有找到符合条件的书签。</div>
              <div className="flex items-center justify-center gap-2">
                {(pageFilter || folderFilter || query) && <button type="button" className="admin-outline-btn" onClick={clearFilters}>清除筛选</button>}
                <button type="button" className="admin-solid-btn" onClick={openNewLink}>＋ 添加书签</button>
              </div>
            </DCard>
          ) : (
            <DCard className="overflow-hidden">
              <div className="navm-link-list">
                {visibleLinks.map(l => (
                  <div key={l.id} className="navm-link-row">
                    <div className="navm-favicon">
                      <span>{l.name.slice(0, 1).toUpperCase() || '?'}</span>
                      {l.src && (
                        <img
                          src={l.src}
                          alt=""
                          loading="lazy"
                          onError={(e) => { e.currentTarget.style.display = 'none'; }}
                        />
                      )}
                    </div>
                    <div className="navm-link-main">
                      <div className="navm-link-name" style={{ color: T.text }} title={l.name}>{l.name}</div>
                      <div className="navm-link-url" title={l.url}>{l.url}</div>
                      {l.desc && <div className="navm-link-desc" title={l.desc}>{l.desc}</div>}
                    </div>
                    <div className="navm-link-tags">
                      <span className="navm-tag" style={{ background: T.input, color: T.textSecondary }}>{pageName(l.pageGroup)}</span>
                      <span className="navm-tag" style={{ background: T.input, color: T.textSecondary }}>
                        {l.pid && folderById.has(l.pid) ? folderPath(l.pid) : '未分组'}
                      </span>
                    </div>
                    <div className="navm-link-sort">排序 {l.sort}</div>
                    <div className="navm-row-actions">
                      <button type="button" className="navm-action-btn" onClick={() => openEditLink(l)} disabled={busy}>编辑</button>
                      <button type="button" className="navm-action-btn is-danger" onClick={() => deleteLink(l)} disabled={busy}>删除</button>
                    </div>
                  </div>
                ))}
              </div>
              {totalPages > 1 && (
                <div className="navm-pagination" style={{ borderTopColor: T.border }}>
                  <button type="button" className="admin-outline-btn admin-btn-sm" disabled={curPage === 0} onClick={() => setPageIndex(curPage - 1)}>上一页</button>
                  <span className="navm-page-info">第 {curPage + 1} / {totalPages} 页</span>
                  <button type="button" className="admin-outline-btn admin-btn-sm" disabled={curPage >= totalPages - 1} onClick={() => setPageIndex(curPage + 1)}>下一页</button>
                </div>
              )}
            </DCard>
          )}
        </div>
      )}

      {/* ===== 页面与文件夹 ===== */}
      {tab === 'pages' && (
        <div className="space-y-6">
          <section className="space-y-3">
            <div className="navm-section-head">
              <div>
                <h2 className="text-base font-semibold" style={{ color: T.text }}>顶部页面</h2>
                <p className="text-xs mt-1" style={{ color: T.textSecondary }}>决定导航站顶部切换的页面分组；删除页面会一并删除页面内的文件夹与书签。</p>
              </div>
            </div>
            {pages.length === 0 ? (
              <DCard className="p-8 text-center space-y-3">
                <div className="text-sm" style={{ color: T.textSecondary }}>还没有页面。</div>
                <button type="button" className="admin-solid-btn" onClick={openNewPage}>＋ 新建页面</button>
              </DCard>
            ) : (
              <div className="navm-page-grid">
                {pages.map(p => (
                  <DCard key={p.id} className="navm-page-card">
                    <div className="navm-page-card-top">
                      <div className="navm-favicon">
                        <span>{p.name.slice(0, 1).toUpperCase() || '?'}</span>
                        {p.src && <img src={p.src} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
                      </div>
                      <div className="min-w-0">
                        <div className="navm-page-name" style={{ color: T.text }} title={p.name}>{p.name}</div>
                        <div className="navm-page-meta">排序 {p.sort}</div>
                      </div>
                    </div>
                    <div className="navm-page-counts">
                      <div><strong>{pageLinkCount(p.id)}</strong><span>书签</span></div>
                      <div><strong>{pageFolderCount(p.id)}</strong><span>文件夹</span></div>
                    </div>
                    <div className="navm-card-actions">
                      <button type="button" className="navm-action-btn" onClick={() => { setPageFilter(p.id); setFolderFilter(''); setQuery(''); setTab('links'); }}>查看书签</button>
                      <button type="button" className="navm-action-btn" onClick={() => openEditPage(p)} disabled={busy}>编辑</button>
                      <button type="button" className="navm-action-btn is-danger" onClick={() => deletePage(p)} disabled={busy}>删除</button>
                    </div>
                  </DCard>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-3">
            <div className="navm-section-head">
              <div>
                <h2 className="text-base font-semibold" style={{ color: T.text }}>文件夹</h2>
                <p className="text-xs mt-1" style={{ color: T.textSecondary }}>书签可以放进文件夹归类；删除文件夹时，里面的内容会自动移到上一级。</p>
              </div>
              <div className="navm-inline-filter">
                <label className="text-xs" style={{ color: T.textSecondary }}>按页面筛选</label>
                <select value={folderPageFilter} onChange={(e) => setFolderPageFilter(e.target.value)} style={{ background: T.input, borderColor: T.border, color: T.text }}>
                  <option value="">全部页面</option>
                  {pages.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
            </div>
            {folders.filter(f => !folderPageFilter || f.pageGroup === folderPageFilter).length === 0 ? (
              <DCard className="p-8 text-center space-y-3">
                <div className="text-sm" style={{ color: T.textSecondary }}>{pages.length === 0 ? '创建页面后再来添加文件夹。' : '当前筛选下没有文件夹。'}</div>
                {pages.length > 0 && <button type="button" className="admin-outline-btn" onClick={() => openNewFolder(folderPageFilter || undefined)}>＋ 新建文件夹</button>}
              </DCard>
            ) : (
              <DCard className="overflow-hidden">
                <div className="navm-folder-list">
                  {folders
                    .filter(f => !folderPageFilter || f.pageGroup === folderPageFilter)
                    .map(f => (
                      <div key={f.id} className="navm-folder-row">
                        <div className="navm-favicon is-folder"><span>夹</span></div>
                        <div className="navm-link-main">
                          <div className="navm-link-name" style={{ color: T.text }}>{f.name}</div>
                          <div className="navm-link-url">{folderPageName(f)} / {f.pid && folderById.has(f.pid) ? `${folderPath(f.pid)} / ` : ''}排序 {f.sort}</div>
                        </div>
                        <div className="navm-folder-counts">{folderLinkCount(f.id)} 个书签{childFolderCount(f.id) > 0 ? ` · ${childFolderCount(f.id)} 个子文件夹` : ''}</div>
                        <div className="navm-row-actions">
                          <button type="button" className="navm-action-btn" onClick={() => { setPageFilter(f.pageGroup); setFolderFilter(f.id); setQuery(''); setTab('links'); }}>查看书签</button>
                          <button type="button" className="navm-action-btn" onClick={() => openEditFolder(f)} disabled={busy}>编辑</button>
                          <button type="button" className="navm-action-btn is-danger" onClick={() => deleteFolder(f)} disabled={busy}>删除</button>
                        </div>
                      </div>
                    ))}
                </div>
              </DCard>
            )}
          </section>
        </div>
      )}

      {/* ===== 站点信息 ===== */}
      {tab === 'site' && (
        <div className="grid gap-4 lg:grid-cols-5">
          <DCard className="p-5 lg:col-span-3 space-y-4">
            <div>
              <div className="admin-kicker">NAV SITE</div>
              <h2 className="text-base font-semibold mt-1" style={{ color: T.text }}>导航站标题与描述</h2>
              <p className="text-xs mt-1" style={{ color: T.textSecondary }}>对应导航数据里的 site.title / site.description，保存后前台刷新即可看到。</p>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium" style={{ color: T.textSecondary }}>站点标题</label>
              <DInput value={siteTitle} onChange={(e) => setSiteTitle(e.target.value)} maxLength={60} placeholder="例如：六分link" />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium" style={{ color: T.textSecondary }}>站点描述</label>
              <DTextarea value={siteDesc} onChange={(e) => setSiteDesc(e.target.value)} maxLength={300} rows={4} placeholder="一句话介绍这个导航站" style={{ minHeight: 108 }} />
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button type="button" className="admin-solid-btn" onClick={saveSite} disabled={busy}>{busy ? '保存中…' : '保存站点信息'}</button>
              <button type="button" className="admin-outline-btn" onClick={() => { setSiteTitle(data?.site.title || ''); setSiteDesc(data?.site.description || ''); }} disabled={busy}>还原</button>
            </div>
          </DCard>
          <DCard className="p-5 lg:col-span-2 space-y-3">
            <div className="admin-kicker">数据与备份</div>
            <div className="space-y-2.5 text-sm" style={{ color: T.textSecondary }}>
              <p>数据保存在站点的导航 JSON 文件中；每次在后台保存前，服务端都会自动把旧版本备份为 <code className="navm-code">all.json.bak</code>。</p>
              <p>最近保存时间：<span style={{ color: T.text }}>{modifiedText}</span></p>
              <p>导航页里的「组件」（如日历、番茄钟）和底部工具栏数据保持原样，只在这里统计，不会被书签管理覆盖。</p>
              <p>失败时可直接把 <code className="navm-code">all.json.bak</code> 改名回 <code className="navm-code">all.json</code> 还原上一版。</p>
            </div>
          </DCard>
        </div>
      )}

      {/* ===== 弹窗 ===== */}
      {modal && (
        <div className="navm-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) setModal(null); }}>
          <div className="navm-modal" style={{ background: T.card, borderColor: T.border }} role="dialog" aria-modal="true">
            <div className="navm-modal-head" style={{ borderBottomColor: T.border }}>
              <div>
                <div className="admin-kicker">{modal.kind === 'link' ? 'BOOKMARK' : modal.kind === 'page' ? 'PAGE' : 'FOLDER'}</div>
                <h2 className="text-base font-semibold mt-1" style={{ color: T.text }}>
                  {modal.kind === 'link' ? (modal.id ? '编辑书签' : '添加书签') : modal.kind === 'page' ? (modal.id ? '编辑页面' : '新建页面') : (modal.id ? '编辑文件夹' : '新建文件夹')}
                </h2>
              </div>
              <button type="button" className="navm-modal-close" onClick={() => setModal(null)} disabled={busy} aria-label="关闭">×</button>
            </div>
            <div className="navm-modal-body">
              {modal.kind === 'link' && (
                <>
                  <div className="navm-form-grid">
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium" style={{ color: T.textSecondary }}>书签名称 <b style={{ color: T.red }}>*</b></label>
                      <DInput value={modal.name} onChange={(e) => setModal({ ...modal, name: e.target.value })} maxLength={80} placeholder="例如：GitHub" autoFocus />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium" style={{ color: T.textSecondary }}>链接地址 <b style={{ color: T.red }}>*</b></label>
                      <DInput value={modal.url} onChange={(e) => setModal({ ...modal, url: e.target.value })} maxLength={1200} placeholder="https://…（也支持 tab://background 等）" />
                    </div>
                  </div>
                  <div className="navm-form-grid">
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium" style={{ color: T.textSecondary }}>所属页面 <b style={{ color: T.red }}>*</b></label>
                      <select
                        value={modal.pageGroup}
                        onChange={(e) => setModal({ ...modal, pageGroup: e.target.value, pid: '' })}
                        style={{ background: T.input, borderColor: T.border, color: T.text }}
                      >
                        {pages.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium" style={{ color: T.textSecondary }}>文件夹</label>
                      <select
                        value={modal.pid}
                        onChange={(e) => setModal({ ...modal, pid: e.target.value })}
                        style={{ background: T.input, borderColor: T.border, color: T.text }}
                      >
                        <option value="">不放入文件夹（页面根级）</option>
                        {folderOptionsForModal.map(f => <option key={f.id} value={f.id}>{folderPath(f.id)}</option>)}
                      </select>
                    </div>
                  </div>
                  <div className="navm-form-grid">
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium" style={{ color: T.textSecondary }}>图标地址（可选）</label>
                      <DInput value={modal.src} onChange={(e) => setModal({ ...modal, src: e.target.value })} maxLength={600} placeholder="留空自动按名称匹配图标" />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium" style={{ color: T.textSecondary }}>排序值（可选）</label>
                      <DInput value={modal.sort} onChange={(e) => setModal({ ...modal, sort: e.target.value })} type="number" placeholder="留空自动排到最后" />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" style={{ color: T.textSecondary }}>描述（可选）</label>
                    <DInput value={modal.desc} onChange={(e) => setModal({ ...modal, desc: e.target.value })} maxLength={300} placeholder="一句话说明这个链接是做什么的" />
                  </div>
                </>
              )}

              {modal.kind === 'page' && (
                <>
                  <div className="navm-form-grid">
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium" style={{ color: T.textSecondary }}>页面名称 <b style={{ color: T.red }}>*</b></label>
                      <DInput value={modal.name} onChange={(e) => setModal({ ...modal, name: e.target.value })} maxLength={40} placeholder="例如：设计" autoFocus />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium" style={{ color: T.textSecondary }}>排序值</label>
                      <DInput value={modal.sort} onChange={(e) => setModal({ ...modal, sort: e.target.value })} type="number" placeholder="越小越靠前，留空自动排到最后" />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" style={{ color: T.textSecondary }}>页面图标地址</label>
                    <DInput value={modal.src} onChange={(e) => setModal({ ...modal, src: e.target.value })} maxLength={600} placeholder="/navcathi/static/home.svg" />
                  </div>
                  <p className="text-xs" style={{ color: T.textMuted }}>新建页面默认使用 /navcathi/static/home.svg，可改成 /navcathi/static/ 下其他图标或图片地址。</p>
                </>
              )}

              {modal.kind === 'folder' && (
                <>
                  <div className="navm-form-grid">
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium" style={{ color: T.textSecondary }}>文件夹名称 <b style={{ color: T.red }}>*</b></label>
                      <DInput value={modal.name} onChange={(e) => setModal({ ...modal, name: e.target.value })} maxLength={60} placeholder="例如：设计工具" autoFocus />
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium" style={{ color: T.textSecondary }}>所属页面 <b style={{ color: T.red }}>*</b></label>
                      <select
                        value={modal.pageGroup}
                        onChange={(e) => setModal({ ...modal, pageGroup: e.target.value, pid: '' })}
                        style={{ background: T.input, borderColor: T.border, color: T.text }}
                      >
                        {pages.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    </div>
                  </div>
                  <div className="navm-form-grid">
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium" style={{ color: T.textSecondary }}>上级文件夹（可选）</label>
                      <select
                        value={modal.pid}
                        onChange={(e) => setModal({ ...modal, pid: e.target.value })}
                        style={{ background: T.input, borderColor: T.border, color: T.text }}
                      >
                        <option value="">无（直接放在页面下）</option>
                        {folderOptionsForModal.map(f => <option key={f.id} value={f.id}>{folderPath(f.id)}</option>)}
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium" style={{ color: T.textSecondary }}>排序值（可选）</label>
                      <DInput value={modal.sort} onChange={(e) => setModal({ ...modal, sort: e.target.value })} type="number" placeholder="留空自动排到最后" />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" style={{ color: T.textSecondary }}>文件夹图标地址（可选）</label>
                    <DInput value={modal.src} onChange={(e) => setModal({ ...modal, src: e.target.value })} maxLength={600} placeholder="留空使用默认文件夹图标" />
                  </div>
                  {modal.id && <p className="text-xs" style={{ color: T.textMuted }}>更换所属页面时，子文件夹和其中的书签会一起迁移到新页面。</p>}
                </>
              )}
            </div>
            <div className="navm-modal-foot" style={{ borderTopColor: T.border }}>
              <button type="button" className="admin-outline-btn" onClick={() => setModal(null)} disabled={busy}>取消</button>
              <button type="button" className="admin-solid-btn" onClick={submitModal} disabled={busy}>{busy ? '保存中…' : '保存'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ===== Dashboard =====
function DashboardPage({ bgTimestamp, onBgUpdate }: { bgTimestamp: number; onBgUpdate: () => void }) {
  const [stats, setStats] = useState<any>(null);
  const [posts, setPosts] = useState<any[]>([]);
  const [comments, setComments] = useState<any[]>([]);

  useEffect(() => {
    api('/admin/stats/list/').then(setStats).catch(() => {});
    api('/admin/posts/list/').then(d => setPosts((d.items || d.posts || []).slice(0, 5))).catch(() => {});
    api('/admin/comments/list/').then(d => setComments((d.comments || d || []).slice(0, 5))).catch(() => {});
  }, []);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好';

  const dailyStats: any[] = stats?.daily_stats || [];
  const today = new Date();
  const last30Days = Array.from({ length: 30 }, (_, i) => {
    const d = new Date(today);
    d.setDate(d.getDate() - (29 - i));
    return d.toISOString().slice(0, 10);
  });
  const dailyMap = new Map(dailyStats.map((d: any) => [d.date, d]));
  const chartData = last30Days.map(dateStr => {
    const d: any = dailyMap.get(dateStr);
    const md = dateStr.slice(5).replace('-', '/');
    return {
      date: `${parseInt(md.split('/')[0])}/${parseInt(md.split('/')[1])}`,
      views: d?.page_views || 0,
      visitors: d?.unique_visitors || 0,
    };
  });

  const statCards = [
    { label: '总浏览量', value: stats?.total_views || 0, color: T.red, icon: '👁' },
    { label: '总访客数', value: stats?.total_visitors || 0, color: T.blue, icon: '👤' },
    { label: '文章总数', value: stats?.total_posts || 0, color: T.green, icon: '📝' },
    { label: '评论总数', value: stats?.total_comments || 0, color: T.purple, icon: '💬' },
    { label: '今日浏览', value: stats?.today_views || 0, color: T.yellow, icon: '📊' },
    { label: '今日访客', value: stats?.today_visitors || 0, color: T.pink, icon: '🔥' },
  ];

  const quickActions = [
    { label: '新建文章', icon: '◻', target: 'posts', color: T.red },
    { label: '媒体管理', icon: '⊞', target: 'media', color: T.blue },
    { label: '创建备份', icon: '⊟', target: 'backup', color: T.green },
    { label: '站点设置', icon: '⚙', target: 'settings', color: T.purple },
  ];

  return (
    <div className="space-y-6" style={{ fontFamily: F.body }}>
      <DCard className="p-6 relative overflow-hidden" style={{ minHeight: '120px', cursor: 'pointer' }}
        onDoubleClick={() => (document.getElementById('bg-upload') as HTMLInputElement)?.click()}>
        <div className="absolute inset-0 z-0" style={{
          backgroundImage: stats?.admin_bg ? `url(${stats.admin_bg}?t=${bgTimestamp})` : 'none',
          backgroundSize: 'cover',
          backgroundPosition: 'center',
          opacity: 0.15,
        }} />
        <div className="relative z-10 flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold" style={{ color: T.text }}>{greeting}</h1>
            <p className="mt-1 text-sm" style={{ color: T.textSecondary }}>欢迎回到 {getSiteBoot().title} 管理面板</p>
          </div>
          <div className="flex gap-6">
            <div className="text-right">
              <p className="text-xs" style={{ color: T.textMuted }}>今日浏览</p>
              <p className="text-2xl font-bold" style={{ color: T.text }}>{stats?.today_views || 0}</p>
            </div>
            <div className="text-right">
              <p className="text-xs" style={{ color: T.textMuted }}>今日访客</p>
              <p className="text-2xl font-bold" style={{ color: T.text }}>{stats?.today_visitors || 0}</p>
            </div>
          </div>
        </div>
        <input id="bg-upload" type="file" accept="image/*" className="hidden" onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const fd = new FormData();
          fd.append('file', file);
          const d = await api('/admin/settings/upload-bg/', { method: 'POST', body: fd });
          if (d.ok) { toast.success('背景已更新'); onBgUpdate(); api('/admin/stats/list/').then(setStats); }
        }} />
      </DCard>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {statCards.map((card, i) => (
          <DCard key={i} hover className="p-4">
            <div className="flex items-start justify-between mb-2">
              <span className="text-xs" style={{ color: T.textMuted }}>{card.label}</span>
              <span style={{ fontSize: '16px' }}>{card.icon}</span>
            </div>
            <p className="text-2xl font-bold" style={{ color: card.color }}>{card.value.toLocaleString()}</p>
          </DCard>
        ))}
      </div>

      <DCard>
        <div className="px-5 py-3 flex items-center justify-between" style={{ borderBottom: `1px solid ${T.border}` }}>
          <h3 className="text-sm font-medium" style={{ color: T.text }}>访问趋势（近30天）</h3>
          <div className="flex gap-3 text-xs" style={{ color: T.textMuted }}>
            <span className="flex items-center gap-1"><span style={{ display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', background: '#ef4444' }} />浏览量</span>
            <span className="flex items-center gap-1"><span style={{ display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', background: '#3b82f6' }} />访客数</span>
          </div>
        </div>
        <div className="p-5">
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={chartData} margin={{ top: 10, right: 20, left: 0, bottom: 5 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={getAdminTheme() === 'dark' ? '#1f1f1f' : '#e5e5e5'} />
              <XAxis dataKey="date" tick={{ fontSize: 11, fill: T.textMuted }} tickLine={false} axisLine={{ stroke: T.border }} interval={4} />
              <YAxis yAxisId="views" tick={{ fontSize: 11, fill: T.textMuted }} tickLine={false} axisLine={false} width={40} />
              <YAxis yAxisId="visitors" orientation="right" tick={{ fontSize: 11, fill: T.textMuted }} tickLine={false} axisLine={false} width={30} />
              <Tooltip
                contentStyle={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: '8px', fontSize: '12px', backdropFilter: 'blur(20px)' }}
                labelStyle={{ color: T.textSecondary }}
                itemStyle={{ padding: '2px 0' }}
              />
              <Line yAxisId="views" type="monotone" dataKey="views" stroke="#ef4444" strokeWidth={2} dot={{ r: 2, fill: '#ef4444' }} activeDot={{ r: 5 }} name="浏览量" />
              <Line yAxisId="visitors" type="monotone" dataKey="visitors" stroke="#3b82f6" strokeWidth={2} dot={{ r: 2, fill: '#3b82f6' }} activeDot={{ r: 5 }} name="访客数" />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </DCard>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6" style={{ alignItems: 'stretch' }}>
        <div className="lg:col-span-2 flex flex-col">
          <DCard className="flex-1 flex flex-col">
            <div className="px-4 py-3 flex items-center justify-between shrink-0" style={{ borderBottom: `1px solid ${T.border}` }}>
              <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: T.textMuted }}>最近文章</h3>
              <DButton variant="ghost" size="sm" onClick={() => (window as any).__adminNav?.('posts')}>
                查看全部 →
              </DButton>
            </div>
            <div className="flex-1 overflow-auto">
              {posts.length === 0 ? (
                <div className="py-12 text-center">
                  <p className="text-sm" style={{ color: T.textMuted }}>暂无文章</p>
                </div>
              ) : (
                <div>
                  {posts.map((p: any, i: number) => (
                    <div
                      key={p.slug}
                      className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-white/[0.02]"
                      style={{ borderBottom: i < posts.length - 1 ? `1px solid ${T.border}` : 'none' }}
                    >
                      <div
                        className="w-6 h-6 rounded flex items-center justify-center text-xs font-bold shrink-0"
                        style={{ background: T.redBg, color: T.red }}
                      >
                        {String(i + 1).padStart(2, '0')}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium truncate" style={{ color: T.text }}>
                          {p.title}
                        </p>
                        <p className="text-xs mt-0.5" style={{ color: T.textMuted }}>
                          {p.date}
                        </p>
                      </div>
                      <div className="flex gap-1.5 shrink-0">
                        {(p.tags || []).slice(0, 2).map((t: string) => (
                          <span
                            key={t}
                            className="px-2 py-1 rounded text-xs"
                            style={{ background: T.border, color: T.textSecondary }}
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </DCard>
        </div>

        <div className="flex flex-col">
          <DCard className="flex-1 flex flex-col">
            <div className="px-4 py-3 shrink-0" style={{ borderBottom: `1px solid ${T.border}` }}>
              <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: T.textMuted }}>最近评论</h3>
            </div>
            <div className="flex-1 flex items-center justify-center overflow-auto">
              {comments.length === 0 ? (
                <div className="py-12 text-center">
                  <p className="text-sm" style={{ color: T.textMuted }}>暂无评论</p>
                </div>
              ) : (
                <div className="w-full">
                  {comments.map((c: any, i: number) => (
                    <div
                      key={c.id}
                      className="px-4 py-3 transition-colors hover:bg-white/[0.02]"
                      style={{ borderBottom: i < comments.length - 1 ? `1px solid ${T.border}` : 'none' }}
                    >
                      <div className="flex items-center gap-2 mb-1">
                        <div
                          className="w-5 h-5 rounded-full flex items-center justify-center text-xs font-bold"
                          style={{ background: T.purpleBg, color: T.purple }}
                        >
                          {c.author?.[0] || '?'}
                        </div>
                        <span className="text-xs font-medium" style={{ color: T.text }}>
                          {c.author}
                        </span>
                        <span className="text-xs ml-auto" style={{ color: T.textDim }}>
                          {c.date}
                        </span>
                      </div>
                      <p className="text-xs line-clamp-2 ml-7" style={{ color: T.textSecondary }}>
                        {c.content}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </DCard>
        </div>
      </div>

      <div>
        <DSectionHeader title="快捷操作" />
        <div className="flex flex-wrap gap-3">
          {quickActions.map((action) => (
            <button
              key={action.target}
              onClick={() => (window as any).__adminNav?.(action.target)}
              className="h-9 rounded-lg px-4 transition-all hover:scale-[1.02]"
              style={{
                background: T.card,
                border: `1px solid ${T.border}`,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = action.color;
                e.currentTarget.style.boxShadow = `0 0 0 1px ${action.color}`;
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = T.border;
                e.currentTarget.style.boxShadow = 'none';
              }}
            >
              <span style={{ color: T.text, lineHeight: '1' }}>{action.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ===== Posts Page =====
function PostsPage() {
  const [posts, setPosts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<'new' | 'edit' | null>(null);
  const [form, setForm] = useState({ title: '', content: '', slug: '', tags: '', excerpt: '', cover: '' });
  const [saving, setSaving] = useState(false);

  const load = () => {
    api('/admin/posts/list/')
      .then(d => { setPosts(d.items || d.posts || []); setLoading(false); })
      .catch(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const save = async () => {
    if (!form.title || !form.content) { toast.error('标题和内容不能为空'); return; }
    setSaving(true);
    try {
      const res = await api('/admin/posts/save/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: form.title,
          content: form.content,
          slug: form.slug || undefined,
          tags: form.tags ? form.tags.split(',').map(t => t.trim()) : [],
          excerpt: form.excerpt,
          cover: form.cover,
        }),
      });
      if (res.ok) {
        toast.success('保存成功');
        setEditing(null);
        setForm({ title: '', content: '', slug: '', tags: '', excerpt: '', cover: '' });
        load();
      } else {
        toast.error('保存失败: ' + (res.error || '未知错误'));
      }
    } catch (e: any) {
      toast.error('保存失败: ' + (e.message || '网络错误'));
    }
    setSaving(false);
  };

  const del = async (s: string) => {
    if (!confirm('确定删除？')) return;
    await api('/admin/posts/delete/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: s }),
    });
    toast.success('已删除');
    load();
  };

  if (editing) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <DPageHeader title={editing === 'new' ? '新建文章' : '编辑文章'} />
          <DButton variant="ghost" onClick={() => setEditing(null)}>← 返回列表</DButton>
        </div>
        <DCard className="p-5 space-y-4">
          <DInput
            placeholder="标题"
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
          <div className="grid grid-cols-2 gap-4">
            <DInput
              placeholder="Slug（可选）"
              value={form.slug}
              onChange={(e) => setForm({ ...form, slug: e.target.value })}
            />
            <DInput
              placeholder="标签（逗号分隔）"
              value={form.tags}
              onChange={(e) => setForm({ ...form, tags: e.target.value })}
            />
          </div>
          <DInput
            placeholder="摘要（可选）"
            value={form.excerpt}
            onChange={(e) => setForm({ ...form, excerpt: e.target.value })}
          />
          <DInput
            placeholder="封面图 URL（可选）"
            value={form.cover}
            onChange={(e) => setForm({ ...form, cover: e.target.value })}
          />
          {form.cover && (
            <div className="relative rounded-lg overflow-hidden" style={{ height: '160px' }}>
              <img src={form.cover} alt="封面预览" className="w-full h-full object-cover" />
            </div>
          )}
          <DTextarea
            placeholder="内容（Markdown）"
            value={form.content}
            onChange={(e) => setForm({ ...form, content: e.target.value })}
            rows={15}
            style={{ fontFamily: F.mono, fontSize: '13px' }}
          />
          <div className="flex gap-3 pt-2">
            <DButton onClick={save} disabled={saving}>
              {saving ? '保存中...' : '保存文章'}
            </DButton>
            <DButton variant="ghost" onClick={() => setEditing(null)}>取消</DButton>
          </div>
        </DCard>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <DPageHeader
        title="文章管理"
        subtitle={`${posts.length} 篇文章`}
        action={
          <DButton onClick={() => { setEditing('new'); setForm({ title: '', content: '', slug: '', tags: '', excerpt: '', cover: '' }); }}>
            + 新建文章
          </DButton>
        }
      />

      {loading ? (
        <DLoading />
      ) : posts.length === 0 ? (
        <DCard className="p-12">
          <DEmpty text="暂无文章，点击上方按钮新建" icon="◻" />
        </DCard>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4" style={{ maxWidth: '1200px' }}>
          {posts.map((p) => (
            <DCard key={p.slug} hover className="flex flex-col">
              <div className="p-4 flex-1">
                <h3 className="text-sm font-medium line-clamp-2 mb-2" style={{ color: T.text }}>
                  {p.title}
                </h3>
                <p className="text-xs line-clamp-2 mb-3" style={{ color: T.textSecondary }}>
                  {p.excerpt || '暂无摘要'}
                </p>
                <div className="flex flex-wrap gap-1">
                  {(p.tags || []).slice(0, 3).map((t: string) => (
                    <span
                      key={t}
                      className="px-1.5 py-0.5 rounded text-xs"
                      style={{ background: T.border, color: T.textSecondary }}
                    >
                      {t}
                    </span>
                  ))}
                </div>
              </div>
              <div className="px-4 py-2.5 flex items-center justify-between" style={{ borderTop: `1px solid ${T.border}` }}>
                <span className="text-xs" style={{ color: T.textMuted }}>{p.date}</span>
                <div className="flex gap-1">
                  <DButton
                    variant="ghost"
                    size="sm"
                    onClick={async () => {
                      setEditing('edit');
                      setForm({
                        title: p.title,
                        content: '加载中...',
                        slug: p.slug,
                        tags: (p.tags || []).join(', '),
                        excerpt: p.excerpt || '',
                        cover: p.cover || '',
                      });
                      try {
                        const detail = await api(`/admin/posts/load/?slug=${encodeURIComponent(p.slug)}`);
                        if (detail.ok) {
                          const raw = detail.content || '';
                          const body = raw.replace(/^---[\s\S]*?---\n?/, '').trim();
                          setForm(f => ({
                            ...f,
                            content: body,
                            title: detail.title || p.title,
                            cover: detail.cover || f.cover,
                            excerpt: detail.excerpt || f.excerpt,
                            tags: (detail.tags || []).join(', ') || f.tags,
                          }));
                        }
                      } catch { /* keep placeholder */ }
                    }}
                  >
                    编辑
                  </DButton>
                  <DButton variant="danger" size="sm" onClick={() => del(p.slug)}>删除</DButton>
                </div>
              </div>
            </DCard>
          ))}
        </div>
      )}
    </div>
  );
}

// ===== Comments Page =====
function CommentsPage() {
  const [comments, setComments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const load = () => {
    api('/admin/comments/list/')
      .then(d => { setComments(d.comments || d || []); setLoading(false); })
      .catch(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const approve = async (id: string) => {
    await api('/admin/comments/approve/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    toast.success('已通过');
    load();
  };

  const del = async (id: string) => {
    if (!confirm('确定删除？')) return;
    await api('/admin/comments/delete/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    toast.success('已删除');
    load();
  };

  return (
    <div className="space-y-4">
      <DPageHeader title="评论管理" subtitle={`${comments.length} 条评论`} />
      <DCard className="overflow-hidden">
        {loading ? (
          <DLoading />
        ) : comments.length === 0 ? (
          <DEmpty text="暂无评论" icon="💬" />
        ) : (
          comments.map((c: any) => (
            <div
              key={c.id}
              className="px-5 py-4 transition-colors hover:bg-white/[0.02]"
              style={{ borderBottom: `1px solid ${T.border}` }}
            >
              <div className="flex items-center gap-2 mb-2">
                <div
                  className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold"
                  style={{ background: T.purpleBg, color: T.purple }}
                >
                  {c.author?.[0] || '?'}
                </div>
                <span className="text-sm font-medium" style={{ color: T.text }}>{c.author}</span>
                <span className="text-xs ml-auto" style={{ color: T.textDim }}>{c.date}</span>
              </div>
              <p className="text-sm ml-9" style={{ color: T.textSecondary }}>{c.content}</p>
              <div className="flex gap-2 mt-3 ml-9">
                {!c.approved && (
                  <DButton variant="ghost" size="sm" onClick={() => approve(c.id)}>
                    ✓ 通过
                  </DButton>
                )}
                <DButton variant="danger" size="sm" onClick={() => del(c.id)}>删除</DButton>
              </div>
            </div>
          ))
        )}
      </DCard>
    </div>
  );
}

// ===== Collection Page =====
function CollectionPage({ type, label }: { type: string; label: string }) {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState<any>({});
  const [saving, setSaving] = useState(false);
  const [githubUser, setGithubUser] = useState('');
  const [githubSaving, setGithubSaving] = useState(false);

  const load = () => {
    api(`/admin/${type}/list/`)
      .then(d => { setItems(d.items || d || []); setLoading(false); })
      .catch(() => setLoading(false));
  };

  useEffect(() => { load(); }, [type]);

  useEffect(() => {
    if (type === 'projects') {
      fetch('/api/heatmap/github-user')
        .then(r => r.json())
        .then(d => { if (d.username) setGithubUser(d.username); })
        .catch(() => {});
    }
  }, [type]);

  const saveGithubUser = async () => {
    setGithubSaving(true);
    try {
      const res = await fetch('/api/heatmap/github-user-save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: githubUser.trim() }),
      });
      const d = await res.json();
      if (d.success || d.ok) {
        toast.success('已保存');
      } else {
        toast.error(d.error || '保存失败');
      }
    } catch {
      toast.error('保存失败');
    }
    setGithubSaving(false);
  };

  const save = async () => {
    if (!form.title) { toast.error('请输入标题'); return; }
    setSaving(true);
    const body = { ...form, id: editId };
    await api(`/admin/${type}/add/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    toast.success(editId ? '更新成功' : '添加成功');
    setEditing(false);
    setEditId(null);
    setForm({});
    setSaving(false);
    load();
  };

  const edit = (item: any) => {
    setEditing(true);
    setEditId(item.id);
    setForm({
      title: item.title || '',
      description: item.description || '',
      url: item.url || '',
      cover: item.cover || '',
      category: item.category || '',
    });
  };

  const del = async (id: string) => {
    if (!confirm('确定删除？')) return;
    await api(`/admin/${type}/delete/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    toast.success('已删除');
    load();
  };

  if (editing) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <DPageHeader title={editId ? `编辑${label}` : `新增${label}`} />
          <DButton variant="ghost" onClick={() => { setEditing(false); setEditId(null); }}>← 返回</DButton>
        </div>
        <DCard className="p-5 space-y-4">
          {(['title', 'description', 'url', 'cover', 'category'] as const).map(f => (
            <div key={f}>
              <label className="block text-xs font-medium mb-1.5 uppercase tracking-wider" style={{ color: T.textMuted }}>
                {f}
              </label>
              <DInput
                placeholder={f}
                value={form[f] || ''}
                onChange={(e) => setForm({ ...form, [f]: e.target.value })}
              />
            </div>
          ))}
          <div className="flex gap-3 pt-2">
            <DButton onClick={save} disabled={saving}>
              {saving ? '保存中...' : '保存'}
            </DButton>
            <DButton variant="ghost" onClick={() => { setEditing(false); setEditId(null); }}>取消</DButton>
          </div>
        </DCard>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <DPageHeader
        title={`${label}管理`}
        subtitle={`${items.length} 项`}
        action={<DButton onClick={() => { setEditing(true); setEditId(null); setForm({}); }}>+ 新增</DButton>}
      />
      {type === 'projects' && (
        <DCard className="p-5">
          <h3 className="text-sm font-medium mb-3" style={{ color: T.text }}>热力图设置</h3>
          <p className="text-xs mb-3" style={{ color: T.textMuted }}>
            设置 GitHub 用户名，用于项目页面展示贡献热力图
          </p>
          <div className="flex gap-3">
            <DInput
              value={githubUser}
              onChange={(e) => setGithubUser(e.target.value)}
              placeholder="GitHub 用户名，如 LiuFenCN"
              className="flex-1"
            />
            <DButton onClick={saveGithubUser} disabled={githubSaving}>
              {githubSaving ? '保存中...' : '保存'}
            </DButton>
          </div>
        </DCard>
      )}
      <DCard className="overflow-hidden">
        {loading ? (
          <DLoading />
        ) : items.length === 0 ? (
          <DEmpty text={`暂无${label}`} icon="📦" />
        ) : (
          <div>
            {items.map((item: any) => (
              <div
                key={item.id}
                className="flex items-center justify-between px-5 py-4 transition-colors hover:bg-white/[0.02]"
                style={{ borderBottom: `1px solid ${T.border}` }}
              >
                <div className="min-w-0 flex-1">
                  <p className="font-medium truncate" style={{ color: T.text }}>{item.title}</p>
                  <p className="text-xs truncate mt-0.5" style={{ color: T.textMuted }}>
                    {item.description || item.url || ''}
                  </p>
                </div>
                <div className="flex gap-2 ml-4">
                  <DButton variant="ghost" size="sm" onClick={() => edit(item)}>编辑</DButton>
                  <DButton variant="danger" size="sm" onClick={() => del(item.id)}>删除</DButton>
                </div>
              </div>
            ))}
          </div>
        )}
      </DCard>
    </div>
  );
}

// ===== Diary Page =====
function DiaryPage() {
  const [entries, setEntries] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<any>({});
  const [saving, setSaving] = useState(false);

  const load = () => {
    api('/admin/diary/list/')
      .then(d => { setEntries(d.entries || d || []); setLoading(false); })
      .catch(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const save = async () => {
    if (!form.title) { toast.error('请输入标题'); return; }
    setSaving(true);
    await api('/admin/diary/add/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form),
    });
    toast.success('保存成功');
    setEditing(false);
    setForm({});
    setSaving(false);
    load();
  };

  const del = async (id: string) => {
    if (!confirm('确定删除？')) return;
    await api('/admin/diary/delete/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    toast.success('已删除');
    load();
  };

  if (editing) {
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <DPageHeader title="写日记" />
          <DButton variant="ghost" onClick={() => setEditing(false)}>← 返回</DButton>
        </div>
        <DCard className="p-5 space-y-4">
          <DInput
            placeholder="标题"
            value={form.title || ''}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
          <DInput
            placeholder="心情（如 😊）"
            value={form.mood || ''}
            onChange={(e) => setForm({ ...form, mood: e.target.value })}
          />
          <DTextarea
            placeholder="内容"
            value={form.content || ''}
            onChange={(e) => setForm({ ...form, content: e.target.value })}
            rows={12}
          />
          <div className="flex gap-3 pt-2">
            <DButton onClick={save} disabled={saving}>
              {saving ? '保存中...' : '保存'}
            </DButton>
            <DButton variant="ghost" onClick={() => setEditing(false)}>取消</DButton>
          </div>
        </DCard>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <DPageHeader
        title="日记管理"
        subtitle={`${entries.length} 篇日记`}
        action={<DButton onClick={() => { setEditing(true); setForm({}); }}>+ 写日记</DButton>}
      />
      <DCard className="overflow-hidden">
        {loading ? (
          <DLoading />
        ) : entries.length === 0 ? (
          <DEmpty text="暂无日记" icon="📖" />
        ) : (
          entries.map((e: any) => (
            <div
              key={e.id}
              className="px-5 py-4 transition-colors hover:bg-white/[0.02]"
              style={{ borderBottom: `1px solid ${T.border}` }}
            >
              <div className="flex justify-between">
                <span className="font-medium" style={{ color: T.text }}>{e.mood} {e.title}</span>
                <span className="text-xs" style={{ color: T.textDim }}>{e.date}</span>
              </div>
              <p className="text-sm mt-1 line-clamp-2" style={{ color: T.textSecondary }}>{e.content}</p>
              <div className="flex gap-2 mt-3">
                <DButton variant="danger" size="sm" onClick={() => del(e.id)}>删除</DButton>
              </div>
            </div>
          ))
        )}
      </DCard>
    </div>
  );
}

// ===== Media Page =====
function MediaPage() {
  const [albums, setAlbums] = useState<any[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [images, setImages] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [newName, setNewName] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [covers, setCovers] = useState<Record<string, string>>({});
  const ref = useRef<HTMLInputElement>(null);

  const loadAlbums = () => {
    api('/admin/gallery/albums/')
      .then(d => {
        const list = d.albums || [];
        setAlbums(list);
        setLoading(false);
        // Load first image of each album as cover
        list.forEach((a: any) => {
          api(`/admin/media/album-images/?slug=${encodeURIComponent(a.slug)}`)
            .then(img => {
              const first = (img.images || [])[0];
              if (first) setCovers(prev => ({ ...prev, [a.slug]: first.url }));
            }).catch(() => {});
        });
      })
      .catch(() => setLoading(false));
  };

  const loadImages = (slug: string) => {
    setImages([]);
    api(`/admin/media/album-images/?slug=${encodeURIComponent(slug)}`)
      .then(d => setImages(d.images || []))
      .catch(() => setImages([]));
  };

  useEffect(() => { loadAlbums(); }, []);
  useEffect(() => { if (selected) loadImages(selected); }, [selected]);

  const createAlbum = async () => {
    if (!newName.trim()) return;
    await api('/admin/media/album/create/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName }),
    });
    toast.success('相册已创建');
    setNewName('');
    setShowNew(false);
    loadAlbums();
  };

  const deleteAlbum = async (slug: string) => {
    if (!confirm('确定删除此相册？')) return;
    await api('/admin/media/album/delete/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug }),
    });
    toast.success('已删除');
    setSelected(null);
    loadAlbums();
  };

  const renameAlbum = async (slug: string) => {
    const name = prompt('新名称:');
    if (!name) return;
    await api('/admin/media/album/rename/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug, new_name: name }),
    });
    toast.success('已重命名');
    loadAlbums();
  };

  const uploadFiles = async (files: FileList | null) => {
    if (!files || !selected) return;
    setUploading(true);
    for (const f of Array.from(files)) {
      const fd = new FormData();
      fd.append('file', f);
      fd.append('album', selected);
      await api('/admin/media/album/upload/', { method: 'POST', body: fd }).catch(() => {});
    }
    setUploading(false);
    toast.success('上传完成');
    loadImages(selected);
  };

  const deleteImage = async (url: string) => {
    if (!confirm('确定删除此图片？')) return;
    await api('/admin/media/delete/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    toast.success('已删除');
    if (selected) loadImages(selected);
  };

  return (
    <div className="space-y-4">
      <DPageHeader
        title="媒体管理"
        subtitle={`${albums.length} 个相册`}
        action={<DButton onClick={() => setShowNew(true)}>+ 新建相册</DButton>}
      />

      {showNew && (
        <DCard className="p-4 flex gap-3">
          <DInput
            placeholder="相册名称"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            className="flex-1"
          />
          <DButton onClick={createAlbum}>创建</DButton>
          <DButton variant="ghost" onClick={() => setShowNew(false)}>取消</DButton>
        </DCard>
      )}

      {/* Album Grid */}
      {loading ? (
        <DLoading />
      ) : albums.length === 0 ? (
        <DEmpty text="暂无相册" />
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: '8px' }}>
          {albums.map((a: any) => (
            <div
              key={a.slug}
              className="group relative overflow-hidden cursor-pointer transition-all hover:ring-2 hover:ring-red-500/50"
              style={{
                background: T.input,
                borderRadius: '8px',
                outline: selected === a.slug ? '2px solid rgba(239,68,68,0.5)' : undefined,
                aspectRatio: '3/2',
                position: 'relative',
              }}
              onClick={() => setSelected(selected === a.slug ? null : a.slug)}
            >
              {covers[a.slug] ? (
                <img src={covers[a.slug]} alt={a.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} loading="lazy" />
              ) : (
                <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '24px', color: T.textMuted }}>📁</div>
              )}
              <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, background: 'linear-gradient(transparent, rgba(0,0,0,0.8))', padding: '4px 6px 3px' }}>
                <div style={{ fontSize: '11px', fontWeight: 500, color: '#fff', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</div>
                <div style={{ fontSize: '9px', color: 'rgba(255,255,255,0.6)' }}>{a.image_count} 张</div>
              </div>
              <div className="absolute top-2 right-2 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                <button
                  onClick={(e) => { e.stopPropagation(); renameAlbum(a.slug); }}
                  className="w-6 h-6 rounded-full text-xs flex items-center justify-center bg-black/60 text-white hover:bg-black/80"
                >✎</button>
                <button
                  onClick={(e) => { e.stopPropagation(); deleteAlbum(a.slug); }}
                  className="w-6 h-6 rounded-full text-xs flex items-center justify-center bg-red-600/80 text-white hover:bg-red-600"
                >✕</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Selected Album Images */}
      {selected && (
        <DCard className="overflow-hidden">
          <div className="p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-medium" style={{ color: T.text }}>
                {albums.find(a => a.slug === selected)?.name}
                <span className="ml-2 text-xs" style={{ color: T.textMuted }}>({images.length} 张)</span>
              </h3>
              <div className="flex gap-2">
                <input ref={ref} type="file" multiple accept="image/*" className="hidden" onChange={e => uploadFiles(e.target.files)} />
                <DButton onClick={() => ref.current?.click()} disabled={uploading}>
                  {uploading ? '上传中...' : '上传图片'}
                </DButton>
                <DButton variant="ghost" onClick={() => setSelected(null)}>关闭</DButton>
              </div>
            </div>
            {images.length === 0 ? (
              <DEmpty text="暂无图片" icon="🖼️" />
            ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(8, 1fr)', gap: '4px' }}>
                  {images.map((img: any, i: number) => (
                    <div
                      key={i}
                      className="group relative overflow-hidden"
                      style={{ borderRadius: '4px', background: T.input, aspectRatio: '1', position: 'relative' }}
                    >
                      <img src={img.url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} loading="lazy" />
                      <button
                        onClick={() => deleteImage(img.url)}
                        className="absolute top-1 right-1 w-5 h-5 rounded-full text-xs opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center"
                        style={{ background: T.red, color: '#fff' }}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
            )}
          </div>
        </DCard>
      )}
    </div>
  );
}

// ===== Tags Page =====
function TagsPage() {
  const [tags, setTags] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [mergeMode, setMergeMode] = useState(false);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [mergeTarget, setMergeTarget] = useState('');
  const [saving, setSaving] = useState(false);

  const load = () => {
    api('/admin/tags/list/')
      .then(d => { setTags(d.tags || d || []); setLoading(false); })
      .catch(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const startRename = (name: string) => {
    setRenaming(name);
    setRenameValue(name);
  };

  const doRename = async () => {
    if (!renaming || !renameValue.trim()) return;
    setSaving(true);
    try {
      const d = await api('/admin/tags/rename/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ old_name: renaming, new_name: renameValue.trim() }),
      });
      if (d.ok) {
        toast.success(`已更新 ${d.updated_posts || 0} 篇文章`);
        setRenaming(null);
        load();
      } else {
        toast.error(d.error || '重命名失败');
      }
    } catch {
      toast.error('重命名失败');
    }
    setSaving(false);
  };

  const toggleSelect = (name: string) => {
    setSelectedTags(prev =>
      prev.includes(name) ? prev.filter(t => t !== name) : [...prev, name]
    );
  };

  const doMerge = async () => {
    if (selectedTags.length < 1 || !mergeTarget.trim()) {
      toast.error('请选择源标签并输入目标标签');
      return;
    }
    setSaving(true);
    try {
      const d = await api('/admin/tags/merge/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source_tags: selectedTags, target_tag: mergeTarget.trim() }),
      });
      if (d.ok) {
        toast.success(`已合并 ${d.updated_posts || 0} 篇文章`);
        setMergeMode(false);
        setSelectedTags([]);
        setMergeTarget('');
        load();
      } else {
        toast.error(d.error || '合并失败');
      }
    } catch {
      toast.error('合并失败');
    }
    setSaving(false);
  };

  return (
    <div className="space-y-4">
      <DPageHeader
        title="标签管理"
        subtitle={`${tags.length} 个标签`}
        action={
          <div className="flex gap-2">
            <DButton variant={mergeMode ? 'primary' : 'ghost'} onClick={() => setMergeMode(!mergeMode)}>
              {mergeMode ? '取消合并' : '合并标签'}
            </DButton>
          </div>
        }
      />

      {mergeMode && (
        <DCard className="p-5 space-y-4">
          <p className="text-sm" style={{ color: T.textSecondary }}>
            已选择 <strong style={{ color: T.red }}>{selectedTags.length}</strong> 个标签，
            将它们合并为：
          </p>
          <div className="flex gap-3">
            <DInput
              value={mergeTarget}
              onChange={(e) => setMergeTarget(e.target.value)}
              placeholder="输入目标标签名"
              className="flex-1"
            />
            <DButton onClick={doMerge} disabled={saving || selectedTags.length === 0}>
              {saving ? '合并中...' : '确认合并'}
            </DButton>
          </div>
          {selectedTags.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-2">
              {selectedTags.map(t => (
                <span
                  key={t}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs"
                  style={{ background: T.redBg, color: T.red }}
                >
                  {t}
                  <button onClick={() => toggleSelect(t)} className="hover:opacity-70">×</button>
                </span>
              ))}
            </div>
          )}
        </DCard>
      )}

      <DCard className="p-5">
        {loading ? (
          <DLoading />
        ) : tags.length === 0 ? (
          <DEmpty text="暂无标签" icon="🏷️" />
        ) : (
          <div className="flex flex-wrap gap-2">
            {tags.map((t: any) => (
              <div
                key={t.name}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-sm transition-colors"
                style={{
                  background: mergeMode && selectedTags.includes(t.name) ? T.red : T.redBg,
                  color: mergeMode && selectedTags.includes(t.name) ? '#fff' : T.red,
                  cursor: mergeMode ? 'pointer' : 'default',
                }}
                onClick={() => mergeMode && toggleSelect(t.name)}
              >
                {renaming === t.name ? (
                  <input
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && doRename()}
                    autoFocus
                    onClick={(e) => e.stopPropagation()}
                    className="bg-transparent outline-none w-24 text-sm"
                    style={{ color: 'inherit' }}
                  />
                ) : (
                  <span>{t.name}</span>
                )}
                <span className="text-xs opacity-60">({t.count})</span>
                {!mergeMode && renaming !== t.name && (
                  <>
                    <button
                      onClick={(e) => { e.stopPropagation(); startRename(t.name); }}
                      className="hover:opacity-70 text-xs"
                    >
                      ✏
                    </button>
                  </>
                )}
                {renaming === t.name && (
                  <button
                    onClick={(e) => { e.stopPropagation(); doRename(); }}
                    className="hover:opacity-70 text-xs font-bold"
                  >
                    ✓
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </DCard>
    </div>
  );
}

// ===== Users Page =====
function UsersPage() {
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ username: '', display_name: '', password: '', email: '', role: 'subscriber', bio: '' });
  const [saving, setSaving] = useState(false);

  const roles: Record<string, string> = {
    subscriber: '订阅者',
    author: '作者',
    editor: '编辑',
    admin: '管理员',
  };

  const load = () => {
    api('/admin/users/list/')
      .then(d => { setUsers(d.users || []); setLoading(false); })
      .catch(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const resetForm = () => {
    setForm({ username: '', display_name: '', password: '', email: '', role: 'subscriber', bio: '' });
  };

  const openEdit = (u: any) => {
    setEditingId(u.id);
    setForm({
      username: u.username || '',
      display_name: u.display_name || '',
      password: '',
      email: u.email || '',
      role: u.role || 'subscriber',
      bio: u.bio || '',
    });
  };

  const add = async () => {
    if (!form.username || !form.password) { toast.error('用户名和密码不能为空'); return; }
    setSaving(true);
    const d = await api('/admin/users/add/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form),
    });
    setSaving(false);
    if (d.ok) {
      toast.success('添加成功');
      setAdding(false);
      resetForm();
      load();
    } else {
      toast.error(d.error || '添加失败');
    }
  };

  const update = async () => {
    if (!editingId) return;
    if (!form.username) { toast.error('用户名不能为空'); return; }
    setSaving(true);
    const d = await api('/admin/users/update/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: editingId, ...form }),
    });
    setSaving(false);
    if (d.ok) {
      toast.success('更新成功');
      setEditingId(null);
      resetForm();
      load();
    } else {
      toast.error(d.error || '更新失败');
    }
  };

  const del = async (id: string) => {
    if (!confirm('确定删除？')) return;
    const d = await api('/admin/users/delete/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (d.ok) {
      toast.success('已删除');
      load();
    } else {
      toast.error(d.error || '删除失败');
    }
  };

  const renderForm = (mode: 'add' | 'edit') => (
    <DCard className="p-5 space-y-4">
      {(['username', 'display_name', 'email', 'password'] as const).map(f => (
        <div key={f}>
          <label className="block text-xs font-medium mb-1.5 uppercase tracking-wider" style={{ color: T.textMuted }}>
            {f === 'username' ? '用户名' : f === 'display_name' ? '显示名称' : f === 'email' ? '邮箱' : mode === 'edit' ? '新密码（留空不修改）' : '密码'}
          </label>
          <DInput
            placeholder={f}
            type={f === 'password' ? 'password' : 'text'}
            value={(form as any)[f]}
            onChange={(e) => setForm({ ...form, [f]: e.target.value })}
          />
        </div>
      ))}
      <div>
        <label className="block text-xs font-medium mb-1.5 uppercase tracking-wider" style={{ color: T.textMuted }}>简介</label>
        <textarea
          value={form.bio}
          onChange={(e) => setForm({ ...form, bio: e.target.value })}
          className="w-full px-3 py-2 rounded-lg text-sm outline-none resize-none"
          style={{ background: T.input, border: `1px solid ${T.border}`, color: T.text, minHeight: '80px' }}
          placeholder="用户简介"
        />
      </div>
      <div>
        <label className="block text-xs font-medium mb-1.5 uppercase tracking-wider" style={{ color: T.textMuted }}>角色</label>
        <select
          value={form.role}
          onChange={(e) => setForm({ ...form, role: e.target.value })}
          className="w-full px-3 py-2 rounded-lg text-sm outline-none transition-all"
          style={{ background: T.input, border: `1px solid ${T.border}`, color: T.text }}
        >
          {Object.entries(roles).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
      </div>
      <div className="flex gap-3 pt-2">
        <DButton onClick={mode === 'add' ? add : update} disabled={saving}>
          {saving ? '保存中...' : mode === 'add' ? '确认添加' : '确认更新'}
        </DButton>
        <DButton variant="ghost" onClick={() => { mode === 'add' ? setAdding(false) : setEditingId(null); resetForm(); }}>
          取消
        </DButton>
      </div>
    </DCard>
  );

  return (
    <div className="space-y-4">
      <DPageHeader
        title="用户管理"
        subtitle={`${users.length} 个用户`}
        action={<DButton onClick={() => { setAdding(true); setEditingId(null); resetForm(); }}>+ 添加用户</DButton>}
      />

      {adding && renderForm('add')}

      <DCard className="overflow-hidden">
        {loading ? (
          <DLoading />
        ) : users.length === 0 ? (
          <DEmpty text="暂无用户" icon="👥" />
        ) : (
          users.map((u: any) => (
            <div key={u.id}>
              {editingId === u.id ? (
                <div className="p-5" style={{ borderBottom: `1px solid ${T.border}` }}>
                  {renderForm('edit')}
                </div>
              ) : (
                <div
                  className="flex items-center justify-between px-5 py-4 transition-colors hover:bg-white/[0.02]"
                  style={{ borderBottom: `1px solid ${T.border}` }}
                >
                  <div className="flex items-center gap-3">
                    <div
                      className="w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold"
                      style={{ background: T.redBg, color: T.red }}
                    >
                      {(u.display_name || u.username)?.[0]?.toUpperCase()}
                    </div>
                    <div>
                      <p className="text-sm font-medium" style={{ color: T.text }}>
                        {u.display_name || u.username}
                      </p>
                      <p className="text-xs" style={{ color: T.textMuted }}>
                        {u.email} · {roles[u.role] || u.role}
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <DButton variant="ghost" size="sm" onClick={() => openEdit(u)}>编辑</DButton>
                    <DButton variant="danger" size="sm" onClick={() => del(u.id)}>删除</DButton>
                  </div>
                </div>
              )}
            </div>
          ))
        )}
      </DCard>
    </div>
  );
}

// ===== Stats Page =====
function StatsPage() {
  const [stats, setStats] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api('/admin/stats/list/')
      .then(d => { setStats(d); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  const overviewCards = [
    { label: '总浏览量', value: stats?.total_views || 0, icon: '👁', color: T.red },
    { label: '总访客数', value: stats?.total_visitors || 0, icon: '👤', color: T.blue },
    { label: '今日浏览', value: stats?.today_views || 0, icon: '📈', color: T.green },
    { label: '今日访客', value: stats?.today_visitors || 0, icon: '🔥', color: T.yellow },
    { label: '文章总数', value: stats?.total_posts || 0, icon: '📝', color: T.purple },
    { label: '评论总数', value: stats?.total_comments || 0, icon: '💬', color: T.pink },
    { label: '相册图片', value: stats?.total_gallery_images || 0, icon: '🖼', color: T.green },
    { label: '用户总数', value: stats?.total_users || 0, icon: '👥', color: T.blue },
  ];

  const renderStatList = (data: any[], labelKey: string, valueKey: string) => {
    if (!data || !Array.isArray(data) || data.length === 0) {
      return <p className="text-sm py-4 text-center" style={{ color: T.textMuted }}>暂无数据</p>;
    }
    return (
      <div>
        {data.map((item: any, i: number) => (
          <div
            key={i}
            className="flex items-center justify-between py-2"
            style={{ borderBottom: i < data.length - 1 ? `1px solid ${T.border}` : 'none' }}
          >
            <span className="text-sm truncate" style={{ color: T.textSecondary }}>
              {item[labelKey] || item.date || item.name || '-'}
            </span>
            <span className="text-sm font-medium shrink-0 ml-3" style={{ color: T.text }}>
              {item[valueKey] ?? item.count ?? 0}
            </span>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <DPageHeader title="访问统计" subtitle="站点数据概览" />
      
      {loading ? (
        <DLoading />
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {overviewCards.map((card, i) => (
              <DCard key={i} hover className="p-4">
                <div className="flex items-start justify-between mb-2">
                  <span className="text-xs" style={{ color: T.textMuted }}>{card.label}</span>
                  <span style={{ fontSize: '16px' }}>{card.icon}</span>
                </div>
                <p className="text-2xl font-bold" style={{ color: card.color }}>
                  {Number(card.value).toLocaleString()}
                </p>
              </DCard>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <DCard>
              <div className="px-5 py-3" style={{ borderBottom: `1px solid ${T.border}` }}>
                <h3 className="text-sm font-medium" style={{ color: T.text }}>热门页面</h3>
              </div>
              <div className="p-5">
                {renderStatList(stats?.top_pages, 'path', 'views')}
              </div>
            </DCard>

            <DCard>
              <div className="px-5 py-3" style={{ borderBottom: `1px solid ${T.border}` }}>
                <h3 className="text-sm font-medium" style={{ color: T.text }}>设备分布</h3>
              </div>
              <div className="p-5">
                {renderStatList(stats?.device_stats, 'device', 'count')}
              </div>
            </DCard>

            <DCard>
              <div className="px-5 py-3" style={{ borderBottom: `1px solid ${T.border}` }}>
                <h3 className="text-sm font-medium" style={{ color: T.text }}>浏览器分布</h3>
              </div>
              <div className="p-5">
                {renderStatList(stats?.browser_stats, 'browser', 'count')}
              </div>
            </DCard>

            <DCard>
              <div className="px-5 py-3" style={{ borderBottom: `1px solid ${T.border}` }}>
                <h3 className="text-sm font-medium" style={{ color: T.text }}>操作系统分布</h3>
              </div>
              <div className="p-5">
                {renderStatList(stats?.os_stats, 'os', 'count')}
              </div>
            </DCard>
          </div>

          <DCard>
            <div className="px-5 py-3" style={{ borderBottom: `1px solid ${T.border}` }}>
              <h3 className="text-sm font-medium" style={{ color: T.text }}>来源统计</h3>
            </div>
            <div className="p-5">
              {renderStatList(stats?.referrer_stats, 'referrer', 'count')}
            </div>
          </DCard>
        </>
      )}
    </div>
  );
}

// ===== Backup + Site Migration Page =====
function BackupPage() {
  const [backups, setBackups] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [progress, setProgress] = useState<any>(null);
  const [pollTimer, setPollTimer] = useState<any>(null);

  // 站点导出 / 导入 / 重启
  const [sites, setSites] = useState<Array<{ id: string; domain: string; title: string; template: string; default: boolean }>>([]);
  const [currentSiteId, setCurrentSiteId] = useState('');
  const [exportSiteId, setExportSiteId] = useState('');
  const [exporting, setExporting] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importId, setImportId] = useState('');
  const [importDomain, setImportDomain] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');
  const [importResult, setImportResult] = useState<any>(null);
  const [preview, setPreview] = useState<any>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [allowReplace, setAllowReplace] = useState(false);
  const [exportingInstance, setExportingInstance] = useState(false);
  const [snapshots, setSnapshots] = useState<any[]>([]);
  const [snapshotConfig, setSnapshotConfig] = useState<any>(null);
  const [creatingSnapshot, setCreatingSnapshot] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [restartStatus, setRestartStatus] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const load = () => {
    api('/admin/backup/list/')
      .then(d => { setBackups(d.backups || []); setLoading(false); })
      .catch(() => setLoading(false));
  };

  const loadSnapshots = () => {
    api('/admin/instance-snapshots/list/')
      .then(d => {
        if (!d?.success) return;
        setSnapshots(Array.isArray(d.snapshots) ? d.snapshots : []);
        setSnapshotConfig(d.config || null);
      })
      .catch(() => {});
  };

  const createSnapshotNow = async () => {
    if (creatingSnapshot) return;
    setCreatingSnapshot(true);
    try {
      const res = await api('/admin/instance-snapshots/create/', { method: 'POST' });
      if (res?.success) {
        const removed = res.data?.deleted?.length || 0;
        toast.success(`整实例快照已创建${removed ? `，按保留策略清理了 ${removed} 份旧快照` : ''}`);
        loadSnapshots();
      } else {
        toast.error(res?.error || '创建快照失败');
      }
    } catch {
      toast.error('创建快照失败，请重试');
    } finally {
      setCreatingSnapshot(false);
    }
  };

  const deleteSnapshot = async (filename: string) => {
    if (!confirm(`确定删除快照 ${filename} 吗？`)) return;
    const res = await api('/admin/instance-snapshots/delete/', {
      method: 'POST',
      body: JSON.stringify({ filename }),
    });
    if (res?.success) {
      toast.success('快照已删除');
      loadSnapshots();
    } else {
      toast.error(res?.error || '删除失败');
    }
  };

  const loadSites = () => {
    api('/admin/sites/list/')
      .then(d => {
        if (!d?.success) return;
        const list = Array.isArray(d.sites) ? d.sites : [];
        setSites(list);
        const cur = String(d.current || '');
        setCurrentSiteId(cur);
        setExportSiteId(prev => prev || cur || (list[0]?.id || ''));
      })
      .catch(() => {});
  };

  const checkStatus = () => {
    api('/admin/backup/status/')
      .then(d => {
        setProgress(d);
        if (d && d.status === 'running') {
          setCreating(true);
        } else if (d && (d.status === 'done' || d.status === 'error')) {
          setCreating(false);
          if (d.status === 'done') {
            toast.success('备份完成');
          } else if (d.error) {
            toast.error('备份失败: ' + d.error);
          }
          if (pollTimer) {
            clearInterval(pollTimer);
            setPollTimer(null);
          }
          load();
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    load();
    loadSnapshots();
    checkStatus();
    loadSites();
    return () => {
      if (pollTimer) clearInterval(pollTimer);
    };
  }, []);

  const create = async () => {
    if (creating) return;
    const res = await api('/admin/backup/create/', { method: 'POST' });
    if (res && res.ok) {
      setCreating(true);
      toast.info('备份任务已启动');
      const t = setInterval(checkStatus, 1000);
      setPollTimer(t);
    } else if (res && res.error) {
      toast.error(res.error);
    }
  };

  const del = async (name: string) => {
    if (!confirm('确定删除？')) return;
    await api('/admin/backup/delete/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    toast.success('已删除');
    load();
  };

  const downloadSiteExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const qs = exportSiteId ? `?id=${encodeURIComponent(exportSiteId)}` : '';
      const res = await fetch(`/admin/site/export/${qs}`, { credentials: 'include', cache: 'no-store' });
      if (!res.ok) {
        let msg = '导出失败';
        try {
          const d = await res.json();
          if (d?.error) msg = d.error;
        } catch {}
        toast.error(msg);
        return;
      }
      const blob = await res.blob();
      const cd = res.headers.get('content-disposition') || '';
      const matched = cd.match(/filename="([^"]+)"/);
      const filename = matched ? matched[1] : 'site-export.zip';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast.success('站点数据包已导出');
    } catch {
      toast.error('导出失败，请检查网络后重试');
    } finally {
      setExporting(false);
    }
  };

  const downloadInstanceExport = async () => {
    if (exportingInstance) return;
    setExportingInstance(true);
    try {
      const res = await fetch('/admin/instance/export/', { credentials: 'include', cache: 'no-store' });
      if (!res.ok) {
        let msg = '导出整实例快照失败';
        try {
          const d = await res.json();
          if (d?.error) msg = d.error;
        } catch {}
        toast.error(msg);
        return;
      }
      const blob = await res.blob();
      const cd = res.headers.get('content-disposition') || '';
      const matched = cd.match(/filename="([^"]+)"/);
      const filename = matched ? matched[1] : 'molecule-instance.zip';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      const siteCount = res.headers.get('x-instance-export-sites');
      toast.success(siteCount ? `整实例快照已导出（${siteCount} 个站点）` : '整实例快照已导出');
    } catch {
      toast.error('导出整实例快照失败，请检查网络后重试');
    } finally {
      setExportingInstance(false);
    }
  };

  const restartEngine = async () => {
    if (restarting) return;
    if (!confirm('确定重启分子引擎吗？重启期间所有站点会短暂不可访问。')) return;
    setRestarting(true);
    setRestartStatus('正在请求重启…');
    try {
      let beforeBoot = '';
      try {
        const beforeRes = await fetch('/api/setup/status', { credentials: 'include', cache: 'no-store' });
        const before = await beforeRes.json();
        beforeBoot = before?.boot_id ? String(before.boot_id) : '';
      } catch {}
      const res = await api('/admin/restart/', { method: 'POST' });
      if (!res || res.ok !== true) {
        toast.error(res?.error || '重启请求失败');
        setRestarting(false);
        setRestartStatus('');
        return;
      }
      setRestartStatus('引擎正在重启，等待恢复…');
      let attempts = 0;
      const poll = async () => {
        attempts++;
        try {
          const r = await fetch('/api/setup/status', { credentials: 'include', cache: 'no-store' });
          if (!r.ok) throw new Error('not ready');
          const d = await r.json();
          const newBoot = d?.boot_id ? String(d.boot_id) : '';
          if (newBoot && newBoot !== beforeBoot) {
            setRestartStatus('重启完成，页面即将刷新…');
            toast.success('引擎已重启');
            setTimeout(() => window.location.reload(), 900);
            return;
          }
          setRestartStatus(attempts > 5 ? '仍在等待引擎恢复…' : '引擎正在重启，等待恢复…');
        } catch {
          setRestartStatus('引擎正在重启，等待恢复…');
        }
        if (attempts < 90) {
          setTimeout(poll, 700);
          return;
        }
        setRestarting(false);
        setRestartStatus('');
        toast.error('等待引擎恢复超时：请确认进程守护已开启，或手动重启引擎');
      };
      setTimeout(poll, 700);
    } catch {
      setRestarting(false);
      setRestartStatus('');
      toast.error('无法连接服务器，重启请求失败');
    }
  };

  const archiveHeaders = (): Record<string, string> => {
    const headers: Record<string, string> = { 'X-CSRF-Token': getCookie('csrf_token') || '' };
    const sid = localStorage.getItem('admin_site_id');
    if (sid) headers['X-Site-Id'] = sid;
    return headers;
  };

  const requestPreview = async (
    file: File | null,
    idValue: string,
    domainValue: string,
    allow: boolean,
  ) => {
    if (!file) {
      setPreview(null);
      setPreviewError('');
      return;
    }
    if (!/\.zip$/i.test(file.name)) {
      setPreviewError('归档需要是 .zip 文件。');
      setPreview(null);
      return;
    }
    setPreviewing(true);
    setPreviewError('');
    const fd = new FormData();
    fd.append('file', file, file.name);
    if (idValue.trim()) fd.append('target_id', idValue.trim());
    if (domainValue.trim()) fd.append('target_domain', domainValue.trim());
    fd.append('allow_replace', allow ? 'true' : 'false');
    try {
      const res = await fetch('/admin/site/preview/', {
        method: 'POST',
        credentials: 'include',
        headers: archiveHeaders(),
        body: fd,
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || d.success === false) {
        setPreviewError(d.error || '无法解析这个归档包');
        setPreview(null);
      } else {
        setPreview(d.data);
      }
    } catch {
      setPreviewError('无法连接服务器，预览失败');
      setPreview(null);
    } finally {
      setPreviewing(false);
    }
  };

  const importSite = async () => {
    if (importing) return;
    if (!importFile) {
      setImportError('请先选择要导入的数据包（.zip）。');
      return;
    }
    if (!preview) {
      setImportError('请先完成归档预览，确认冲突已解决后再导入。');
      return;
    }
    if (!preview.can_import) {
      setImportError('预览中仍有阻止导入的冲突，请先按提示调整。');
      return;
    }
    setImportError('');
    setImportResult(null);
    setImporting(true);
    const kind = preview.kind === 'instance' ? 'instance' : 'site';
    const fd = new FormData();
    fd.append('file', importFile, importFile.name);
    if (kind === 'instance') {
      fd.append('allow_replace', allowReplace ? 'true' : 'false');
    } else {
      if (importId.trim()) fd.append('target_id', importId.trim());
      if (importDomain.trim()) fd.append('target_domain', importDomain.trim());
    }
    try {
      const res = await fetch(kind === 'instance' ? '/admin/instance/import/' : '/admin/site/import/', {
        method: 'POST',
        credentials: 'include',
        headers: archiveHeaders(),
        body: fd,
      });
      const d = await res.json().catch(() => ({}));
      const ok = d.success === true || d.ok === true;
      if (!res.ok || !ok) {
        setImportError(d.error || '导入失败，请检查数据包');
        return;
      }
      setImportResult({ kind, ...d });
      setImportFile(null);
      setPreview(null);
      setImportId('');
      setImportDomain('');
      setAllowReplace(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      toast.success(kind === 'instance' ? '整实例快照已恢复' : '站点数据包已导入');
      if (confirm('导入已完成，需要重启引擎后生效。现在立即重启吗？')) {
        restartEngine();
      }
    } catch {
      setImportError('无法连接服务器，请稍后重试');
    } finally {
      setImporting(false);
    }
  };

  const fmtSize = (b: number) => {
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    return (b / 1024 / 1024).toFixed(1) + ' MB';
  };

  const pct = progress && progress.total > 0
    ? Math.round((progress.processed / progress.total) * 100)
    : 0;

  const currentSite = sites.find(s => s.id === currentSiteId);
  const exportSiteInfo = sites.find(s => s.id === exportSiteId);

  return (
    <div className="space-y-4">
      <DPageHeader
        title="备份与站点迁移"
        subtitle={`${backups.length} 个旧版备份 · 当前管理站点：${currentSite?.title || currentSiteId || '当前域名站点'}`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <DButton variant="secondary" onClick={downloadSiteExport} disabled={exporting}>
              {exporting ? '导出中…' : '导出站点数据包'}
            </DButton>
            <DButton onClick={create} disabled={creating}>{creating ? '创建中...' : '+ 创建备份'}</DButton>
            <DButton variant="secondary" onClick={restartEngine} disabled={restarting}>
              {restarting ? '重启中…' : '重启引擎'}
            </DButton>
          </div>
        }
      />

      {(restarting || restartStatus) && (
        <DCard className="p-4">
          <div className="flex items-center gap-3">
            {restarting && (
              <span className="h-4 w-4 animate-spin rounded-full shrink-0" style={{ border: `2px solid ${T.border}`, borderTopColor: T.red }} />
            )}
            <span className="text-sm" style={{ color: T.text }}>{restartStatus || '正在请求重启…'}</span>
          </div>
        </DCard>
      )}

      <DCard className="p-5">
        <DSectionHeader title="整实例快照（多站点 + 全局用户）" />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs leading-relaxed max-w-3xl" style={{ color: T.textSecondary }}>
            把当前实例的全部站点配置、站点内容、运行数据（SQLite 一致快照）、全局管理员账号与导航站数据一次打包。适合整机迁移或在全新部署页面一键恢复；也可以在当前实例明确确认后覆盖恢复（导入前自动备份，失败自动回滚）。
          </p>
          <DButton onClick={downloadInstanceExport} disabled={exportingInstance}>
            {exportingInstance ? '正在打包整实例…' : '导出整实例快照'}
          </DButton>
        </div>
      </DCard>

      <DCard className="p-5">
        <DSectionHeader title="站点数据包（可迁移 / 可恢复）" />
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-lg p-4" style={{ background: T.input, border: `1px solid ${T.border}` }}>
            <div className="text-sm font-medium mb-1" style={{ color: T.text }}>导出单个站点</div>
            <p className="text-xs leading-relaxed mb-3" style={{ color: T.textSecondary }}>
              把站点内容、运行数据（SQLite 自动生成一致快照）和站点配置打成 zip，可用于新实例恢复或迁移到其他引擎实例。
            </p>
            {sites.length > 1 ? (
              <div className="mb-3">
                <label className="block mb-1 text-xs" style={{ color: T.textMuted }}>选择要导出的站点</label>
                <select
                  value={exportSiteId}
                  onChange={(e) => setExportSiteId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg text-sm outline-none"
                  style={{ background: T.card, border: `1px solid ${T.border}`, color: T.text }}
                >
                  {sites.map(s => (
                    <option key={s.id} value={s.id}>{s.title}（{s.id} / {s.template}）</option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="mb-3 text-xs" style={{ color: T.textMuted }}>
                当前站点：{exportSiteInfo?.title || currentSite?.title || currentSiteId || '当前域名站点'}
              </div>
            )}
            <DButton onClick={downloadSiteExport} disabled={exporting || !exportSiteId}>
              {exporting ? '正在打包导出…' : '下载站点数据包'}
            </DButton>
          </div>

          <div className="rounded-lg p-4" style={{ background: T.input, border: `1px solid ${T.border}` }}>
            <div className="text-sm font-medium mb-1" style={{ color: T.text }}>导入归档（先预览，再恢复）</div>
            <p className="text-xs leading-relaxed mb-3" style={{ color: T.textSecondary }}>
              支持单站点包和整实例快照。选择文件后会先解析并列出站点与冲突；单站点包会追加为独立站点，整实例快照需要勾选覆盖当前实例。导入失败会自动回滚。
            </p>
            <div className="space-y-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".zip,application/zip"
                onChange={(e) => {
                  const f = e.target.files?.[0] || null;
                  setImportFile(f);
                  setImportError('');
                  setImportResult(null);
                  setPreview(null);
                  setAllowReplace(false);
                  if (f) requestPreview(f, importId, importDomain, false);
                }}
                className="block w-full text-xs"
                style={{ color: T.textSecondary }}
              />
              {previewing && (
                <div className="flex items-center gap-2 text-xs" style={{ color: T.textSecondary }}>
                  <span className="h-3 w-3 animate-spin rounded-full" style={{ border: `2px solid ${T.border}`, borderTopColor: T.red }} />
                  正在解析归档并检查冲突…
                </div>
              )}
              {previewError && <p className="text-xs" style={{ color: T.red }}>{previewError}</p>}
              {!previewing && preview?.kind === 'site' && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <DInput
                    placeholder="站点 ID（可选，冲突时填新的）"
                    value={importId}
                    onChange={(e) => setImportId(e.target.value)}
                    onBlur={() => requestPreview(importFile, importId, importDomain, allowReplace)}
                  />
                  <DInput
                    placeholder="域名（可选，如 blog.example.com）"
                    value={importDomain}
                    onChange={(e) => setImportDomain(e.target.value)}
                    onBlur={() => requestPreview(importFile, importId, importDomain, allowReplace)}
                  />
                </div>
              )}
              {!previewing && preview?.kind === 'instance' && (
                <label className="flex items-start gap-2 text-xs cursor-pointer" style={{ color: T.textSecondary }}>
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={allowReplace}
                    onChange={(e) => {
                      const v = e.target.checked;
                      setAllowReplace(v);
                      requestPreview(importFile, importId, importDomain, v);
                    }}
                  />
                  <span>覆盖当前实例（整实例恢复会替换现有全部站点、内容、数据与配置；当前站点数量：{preview.existing_sites?.length || 0}）</span>
                </label>
              )}
              {preview && (
                <div className="rounded-lg p-3 space-y-2" style={{ background: T.card, border: `1px solid ${T.border}` }}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium" style={{ color: T.text }}>
                      {preview.kind === 'instance' ? '整实例快照' : '单站点包'} · {preview.sites?.length || 0} 个站点 · 用户 {preview.shared_users_count || 0}
                    </span>
                    <button
                      type="button"
                      onClick={() => requestPreview(importFile, importId, importDomain, allowReplace)}
                      className="text-[11px] px-2 py-1 rounded"
                      style={{ background: T.input, color: T.textSecondary }}
                    >
                      重新预览
                    </button>
                  </div>
                  <div className="text-[11px] space-y-0.5" style={{ color: T.textSecondary }}>
                    {(preview.sites || []).map((s: any) => (
                      <div key={s.id}>· {s.title || s.id}（{s.id} · {s.template} · {s.domain || '任意域名'} · 内容目录 {s.content_dir}）</div>
                    ))}
                  </div>
                  {(preview.conflicts || []).length > 0 && (
                    <div className="space-y-1">
                      {(preview.conflicts || []).map((c: any, idx: number) => (
                        <div key={idx} className="text-[11px] flex items-start gap-1.5" style={{ color: c.severity === 'error' ? T.red : T.yellow }}>
                          <span>{c.severity === 'error' ? '✕' : '!'}</span>
                          <span>{c.message}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="text-[11px]" style={{ color: preview.can_import ? T.green : T.red }}>
                    {preview.can_import ? '预览通过：可以导入' : '存在阻止导入的冲突，请按上方提示处理'}
                  </div>
                </div>
              )}
              {importError && <p className="text-xs" style={{ color: T.red }}>{importError}</p>}
              {importResult && (
                <p className="text-xs" style={{ color: T.green }}>
                  {importResult.kind === 'instance'
                    ? `已恢复整实例快照：${importResult.data?.site_count || 0} 个站点，内容 ${Number(importResult.data?.content_files || 0)} 个 / 数据 ${Number(importResult.data?.data_files || 0)} 个 / 用户 ${Number(importResult.data?.local_users_count || 0)} 个，重启后生效。`
                    : `已导入站点「${importResult.site?.title || importResult.site?.id}」（内容 ${Number(importResult.restored?.content_files || 0)} 个 / 数据 ${Number(importResult.restored?.data_files || 0)} 个），重启后生效。`}
                </p>
              )}
              <DButton variant="secondary" onClick={importSite} disabled={importing || !importFile || !preview?.can_import || previewing}>
                {importing ? '正在导入并恢复…' : preview?.kind === 'instance' ? '恢复整实例快照' : '导入站点数据包'}
              </DButton>
              {importResult?.needs_restart && (
                <DButton variant="secondary" onClick={restartEngine} disabled={restarting}>
                  {restarting ? '重启中…' : '立即重启引擎'}
                </DButton>
              )}
            </div>
          </div>
        </div>
      </DCard>

      <DSectionHeader
        title="自动整实例快照"
        extra={
          <span className="text-xs" style={{ color: T.textMuted }}>
            {snapshotConfig
              ? `${snapshotConfig.enabled ? `每 ${snapshotConfig.backup_interval_hours} 小时自动备份` : '自动备份已关闭'} · 保留 ${snapshotConfig.backup_retention_count || '不限'} 份${snapshotConfig.backup_retention_days ? ` / ${snapshotConfig.backup_retention_days} 天` : ''}`
              : '加载中…'}
          </span>
        }
      />
      <DCard className="overflow-hidden">
        <div className="px-5 py-3 flex flex-wrap items-center justify-between gap-2" style={{ borderBottom: snapshots.length ? `1px solid ${T.border}` : 'none' }}>
          <p className="text-xs" style={{ color: T.textSecondary }}>
            自动快照保存在 data/backups/instance-snapshots，包含全部站点、全局用户与数据库一致快照；调度与保留份数可在「设置 → 定时任务」里修改。
          </p>
          <DButton size="sm" onClick={createSnapshotNow} disabled={creatingSnapshot}>
            {creatingSnapshot ? '正在创建…' : '立即创建快照'}
          </DButton>
        </div>
        {snapshots.length === 0 ? (
          <div className="px-5 py-6 text-center text-xs" style={{ color: T.textMuted }}>暂无自动/手动快照</div>
        ) : snapshots.map((snap: any, i: number) => (
          <div
            key={snap.filename}
            className="flex items-center justify-between gap-3 px-5 py-3"
            style={{ borderTop: i > 0 ? `1px solid ${T.border}` : 'none' }}
          >
            <div className="min-w-0">
              <div className="text-sm truncate" style={{ color: T.text }}>{snap.filename}</div>
              <div className="text-xs mt-0.5" style={{ color: T.textMuted }}>{snap.created || ''} · {fmtSize(snap.size || 0)}</div>
            </div>
            <div className="flex gap-2 shrink-0">
              <DButton size="sm" onClick={() => window.open(`/admin/instance-snapshots/download/?name=${encodeURIComponent(snap.filename)}`, '_blank')}>下载</DButton>
              <DButton variant="danger" size="sm" onClick={() => deleteSnapshot(snap.filename)}>删除</DButton>
            </div>
          </div>
        ))}
      </DCard>

      <DSectionHeader
        title="旧版文件备份"
        extra={<span className="text-xs" style={{ color: T.textMuted }}>旧版备份不含 SQLite 一致快照；站点迁移优先使用上方数据包</span>}
      />

      {progress && progress.status === 'running' && (
        <DCard className="p-5">
          <div className="flex items-center justify-between mb-3">
            <span className="text-sm font-medium" style={{ color: T.text }}>{progress.message || '正在备份...'}</span>
            <span className="text-xs" style={{ color: T.textMuted }}>{pct}%</span>
          </div>
          <div
            className="w-full h-2 rounded-full overflow-hidden"
            style={{ backgroundColor: T.border }}
          >
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{ width: `${pct}%`, backgroundColor: T.red }}
            />
          </div>
          {progress.current_item && (
            <p className="text-xs mt-2 truncate" style={{ color: T.textMuted }}>
              当前: {progress.current_item}
            </p>
          )}
        </DCard>
      )}
      <DCard className="overflow-hidden">
        {loading ? (
          <DLoading />
        ) : backups.length === 0 ? (
          <DEmpty text="暂无备份" icon="💾" />
        ) : (
          backups.map((b: any, i: number) => (
            <div
              key={b.filename || b}
              className="flex items-center justify-between px-5 py-4 transition-colors hover:bg-white/[0.02]"
              style={{ borderBottom: i < backups.length - 1 ? `1px solid ${T.border}` : 'none' }}
            >
              <div>
                <div className="text-sm" style={{ color: T.text }}>{b.filename || b}</div>
                {(b.created || b.size) && (
                  <div className="text-xs mt-1" style={{ color: T.textMuted }}>
                    {b.created || ''} {b.size ? `· ${fmtSize(b.size)}` : ''}
                  </div>
                )}
              </div>
              <div className="flex gap-2">
                <DButton size="sm" onClick={() => window.open(`/admin/backup/download/?name=${encodeURIComponent(b.filename || b)}`, '_blank')}>下载</DButton>
                <DButton variant="danger" size="sm" onClick={() => del(b.filename || b)}>删除</DButton>
              </div>
            </div>
          ))
        )}
      </DCard>
    </div>
  );
}

// ===== Settings Page =====
function AccessToggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!on)}
      className="relative w-11 h-6 rounded-full transition-colors shrink-0"
      style={{ background: on ? T.red : T.border, border: 'none', cursor: 'pointer' }}
      aria-pressed={on}
    >
      <div
        className="absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform"
        style={{ transform: on ? 'translateX(20px)' : 'none' }}
      />
    </button>
  );
}

function SiteAccessPanel() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const d = await api('/admin/site-policy/get/');
      if (d.success) setData(d);
      else toast.error(d.error || '加载失败');
    } catch {
      toast.error('加载登录与注册设置失败');
    }
    setLoading(false);
  };
  useEffect(() => { load(); }, []);

  const patch = (p: Record<string, any>) => {
    if (!data) return;
    setData({ ...data, policy: { ...data.policy, ...p } });
  };

  const save = async () => {
    if (!data) return;
    setSaving(true);
    try {
      const d = await api('/admin/site-policy/save/', {
        method: 'POST',
        body: JSON.stringify({
          login_mode: data.policy.login_mode,
          register_enabled: data.policy.register_enabled,
          comments_enabled: data.policy.comments_enabled,
        }),
      });
      if (d.success) {
        setData(d);
        toast.success('已保存，立即生效');
      } else {
        toast.error(d.error || '保存失败');
      }
    } catch {
      toast.error('保存失败');
    }
    setSaving(false);
  };

  if (loading) return <DLoading />;
  if (!data) return <DEmpty text="加载失败" icon="🔐" />;

  const tplLabel = ({ blog: '博客模板', forum: '论坛模板', nav: '导航模板' } as Record<string, string>)[data.template] || data.template;
  const rowStyle = { borderBottom: `1px solid ${T.border}` };

  return (
    <div className="space-y-1">
      <div className="rounded-xl p-4 mb-4" style={{ background: T.redBg }}>
        <div className="text-sm font-medium" style={{ color: T.red }}>当前站点：{data.site_title}</div>
        <div className="text-xs mt-1" style={{ color: T.textSecondary }}>
          {tplLabel} · 以下策略只作用于当前站点，保存后立即生效，不影响其它站点。
        </div>
      </div>

      <div className="flex items-center gap-4 py-4" style={rowStyle}>
        <label className="w-44 text-sm shrink-0 font-medium" style={{ color: T.textSecondary }}>登录方式</label>
        <div className="flex-1">
          <select
            value={data.policy.login_mode}
            onChange={(e) => patch({ login_mode: e.target.value })}
            style={{ background: T.input, color: T.text, border: `1px solid ${T.border}`, borderRadius: 8, padding: '8px 10px', fontSize: 14, width: '100%', maxWidth: 380 }}
          >
            <option value="open">开放登录：所有注册用户都能登录本站</option>
            <option value="admin_only">仅管理员可登录：只有站主能登录，访客只能浏览/留言</option>
          </select>
          <div className="text-xs mt-2" style={{ color: T.textMuted }}>
            账号是全站统一的：在论坛注册的账号，仍可在其它开放登录的站点使用；设为“仅管理员可登录”只限制当前站点。
          </div>
        </div>
      </div>

      <div className="flex items-center gap-4 py-4" style={rowStyle}>
        <label className="w-44 text-sm shrink-0 font-medium" style={{ color: T.textSecondary }}>开放注册</label>
        <div className="flex items-start gap-3 flex-1">
          <AccessToggle on={!!data.policy.register_enabled} onChange={(v) => patch({ register_enabled: v })} />
          <div className="text-xs" style={{ color: T.textMuted }}>
            <div>开启后允许新用户在本站注册账号；关闭后本站不显示注册入口，接口也会拒绝注册。</div>
            {!data.global_register_enabled && (
              <div className="mt-1" style={{ color: T.yellow }}>注意：全局「注册设置」当前是关闭状态，此处开启也不会生效。</div>
            )}
            {!data.policy.register_enabled && (
              <div className="mt-1">当前本站注册已关闭{data.template === 'blog' ? '（个人博客默认关闭，只允许站主登录）' : ''}。</div>
            )}
            {data.policy.register_enabled && data.effective_register_enabled && (
              <div className="mt-1" style={{ color: T.green }}>
                当前注册已开放{data.email_verification_required ? '，且已启用邮箱验证码校验' : '（邮件服务未配置，注册不强制邮箱验证码）'}。
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-4 py-4" style={rowStyle}>
        <label className="w-44 text-sm shrink-0 font-medium" style={{ color: T.textSecondary }}>访客留言</label>
        <div className="flex items-start gap-3 flex-1">
          <AccessToggle on={!!data.policy.comments_enabled} onChange={(v) => patch({ comments_enabled: v })} />
          <div className="text-xs" style={{ color: T.textMuted }}>
            <div>开启后博客文章底部显示留言区，访客无需登录即可留言；评论列表只公开已审核内容，不会泄露邮箱/IP。</div>
            {!data.global_comments_enabled && (
              <div className="mt-1" style={{ color: T.yellow }}>注意：全局「评论设置」当前是关闭状态，此处开启也不会生效。</div>
            )}
          </div>
        </div>
      </div>

      <div className="pt-4 flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="px-4 py-2 rounded-lg text-sm font-medium"
          style={{ background: T.red, color: '#fff', border: 'none', cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.6 : 1 }}
        >
          {saving ? '保存中…' : '保存本站策略'}
        </button>
        <button
          type="button"
          onClick={load}
          className="px-4 py-2 rounded-lg text-sm"
          style={{ background: T.input, color: T.textSecondary, border: `1px solid ${T.border}`, cursor: 'pointer' }}
        >
          重新加载
        </button>
      </div>
    </div>
  );
}

function SettingsPage() {
  const [settings, setSettings] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activeSection, setActiveSection] = useState('site');

  const sections = [
    { id: 'site', label: '站点设置', icon: '🏠' },
    { id: 'access', label: '登录与注册', icon: '🔐' },
    { id: 'comments', label: '评论设置', icon: '💬' },
    { id: 'register', label: '注册设置', icon: '📝' },
    { id: 'smtp', label: '邮件设置', icon: '📧' },
    { id: 'server', label: '服务设置', icon: '⚙️' },
    { id: 'cache', label: '缓存设置', icon: '💾' },
    { id: 'cdn', label: 'CDN 设置', icon: '🌐' },
    { id: 'gallery', label: '相册设置', icon: '🖼️' },
    { id: 'scheduler', label: '定时任务', icon: '⏰' },
  ];

  const labelMap: Record<string, string> = {
    'site.title': '站点标题',
    'site.description': '站点描述',
    'site.url': '站点地址',
    'site.author': '作者',
    'site.language': '语言',
    'site.favicon': '网站图标',
    'site.domain': '绑定域名',
    'site.template': '站点模板（预设）',
    'site.theme': '主题',
    'site.content_dir': '内容目录',
    'site.spa_dir': '专属前端目录',
    'site.admin_enabled': '开放管理后台',
    'comments.enabled': '启用评论',
    'comments.require_approval': '评论需审核',
    'comments.max_length': '评论最大长度',
    'comments.per_page': '每页评论数',
    'register.enabled': '开放注册',
    'smtp.enabled': '启用邮件',
    'smtp.host': 'SMTP 服务器',
    'smtp.port': 'SMTP 端口',
    'smtp.username': 'SMTP 用户名',
    'smtp.password': 'SMTP 密码',
    'smtp.from_name': '发件人名称',
    'smtp.from_email': '发件人邮箱',
    'server.host': '监听地址',
    'server.port': '监听端口',
    'server.force_https': '强制 HTTPS',
    'server.request_timeout': '请求超时(秒)',
    'server.max_body_size': '最大请求体',
    'cache.driver': '缓存驱动',
    'cache.ttl': '缓存时间(秒)',
    'cache.memory.capacity': '内存缓存容量',
    'cdn.enabled': '启用 CDN',
    'cdn.base_url': 'CDN 地址',
    'cdn.provider': 'CDN 服务商',
    'scheduler.enabled': '启用定时任务',
    'scheduler.backup_interval_hours': '备份间隔(小时)',
    'scheduler.backup_retention_count': '快照保留份数(0 不限)',
    'scheduler.backup_retention_days': '快照保留天数(0 不限)',
    'scheduler.cache_cleanup_interval_hours': '缓存清理间隔(小时)',
    'scheduler.stats_archive_days': '统计归档天数',
    'theme.active': '当前主题',
    'build.incremental': '增量构建',
    'content.obsidian_support': 'Obsidian 支持',
    'gallery.enabled': '相册启用',
    'gallery.cache_ttl': '相册缓存时间',
  };

  const load = async () => {
    try {
      const d = await api('/admin/settings/list/');
      if (d.ok && d.settings) {
        setSettings(d.settings);
      }
    } catch {}
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const save = async () => {
    setSaving(true);
    try {
      const d = await api('/admin/settings/save/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings }),
      });
      if (d.ok) {
        toast.success('设置已保存');
      } else {
        toast.error(d.error || '保存失败');
      }
    } catch {
      toast.error('保存失败');
    }
    setSaving(false);
  };

  const filteredSettings = Object.entries(settings).filter(([k, v]) => {
    if (!k.startsWith(activeSection + '.')) return false;
    if (v === null) return false;
    if (typeof v === 'object' && !Array.isArray(v)) return false;
    if (Array.isArray(v) && v.length > 0 && typeof v[0] === 'object') return false;
    return true;
  });

  const updateSetting = (key: string, value: any) => {
    setSettings(prev => ({ ...prev, [key]: value }));
  };

  const renderValue = (key: string, value: any) => {
    if (typeof value === 'boolean') {
      return (
        <button
          onClick={() => updateSetting(key, !value)}
          className="relative w-11 h-6 rounded-full transition-colors shrink-0"
          style={{ background: value ? T.red : T.border }}
        >
          <div
            className="absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform"
            style={{ transform: value ? 'translateX(20px)' : 'none' }}
          />
        </button>
      );
    }
    if (Array.isArray(value)) {
      return (
        <DInput
          value={value.join(', ')}
          onChange={(e) => updateSetting(key, e.target.value.split(',').map(s => s.trim()).filter(Boolean))}
          className="flex-1"
        />
      );
    }
    if (typeof value === 'number') {
      return (
        <DInput
          type="number"
          value={String(value)}
          onChange={(e) => updateSetting(key, Number(e.target.value))}
          className="flex-1"
        />
      );
    }
    return (
      <DInput
        value={String(value)}
        onChange={(e) => updateSetting(key, e.target.value)}
        className="flex-1"
        type={key.includes('password') ? 'password' : 'text'}
      />
    );
  };

  return (
    <div className="space-y-4">
      <DPageHeader
        title="站点设置"
        action={activeSection === 'access' ? undefined : <DButton onClick={save} disabled={saving}>{saving ? '保存中...' : '保存设置'}</DButton>}
      />
      <div className="flex gap-6" style={{ alignItems: 'flex-start' }}>
        <DCard className="w-48 shrink-0 p-3 space-y-1">
          {sections.map(s => (
            <button
              key={s.id}
              onClick={() => setActiveSection(s.id)}
              className="w-full text-left px-3 py-2 rounded-lg text-sm transition-colors flex items-center gap-2"
              style={{
                background: activeSection === s.id ? T.redBg : 'transparent',
                color: activeSection === s.id ? T.red : T.textSecondary,
              }}
            >
              <span>{s.icon}</span>
              <span>{s.label}</span>
            </button>
          ))}
        </DCard>
        <DCard className="flex-1 p-5 min-h-[400px]">
          {activeSection === 'access' ? (
            <SiteAccessPanel />
          ) : loading ? (
            <DLoading />
          ) : filteredSettings.length === 0 ? (
            <DEmpty text="该分类暂无设置项" icon="⚙️" />
          ) : (
            <div className="space-y-1">
              {filteredSettings.map(([k, v]) => (
                <div
                  key={k}
                  className="flex items-center gap-4 py-3"
                  style={{ borderBottom: `1px solid ${T.border}` }}
                >
                  <label className="w-44 text-sm shrink-0 font-medium" style={{ color: T.textSecondary }}>
                    {labelMap[k] || k.split('.').pop()}
                  </label>
                  {renderValue(k, v)}
                </div>
              ))}
            </div>
          )}
        </DCard>
      </div>
    </div>
  );
}

function ChangelogPage() {
  const [logs, setLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [formData, setFormData] = useState({ version: '', title: '', content: '', date: '' });
  const [submitting, setSubmitting] = useState(false);

  const loadLogs = useCallback(() => {
    setLoading(true);
    api('/admin/changelog/list/')
      .then(d => { setLogs(d.logs || []); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  useEffect(() => { loadLogs(); }, [loadLogs]);

  const handleAdd = async () => {
    if (!formData.version.trim() || !formData.title.trim()) {
      toast.error('请填写版本号和标题');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api('/admin/changelog/add/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      });
      if (res.success) {
        toast.success('添加成功');
        setFormData({ version: '', title: '', content: '', date: '' });
        setShowForm(false);
        loadLogs();
      } else {
        toast.error(res.message || '添加失败');
      }
    } catch {
      toast.error('添加失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('确定删除这条更新日志吗？')) return;
    try {
      const res = await api('/admin/changelog/delete/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      if (res.success) {
        toast.success('删除成功');
        loadLogs();
      } else {
        toast.error('删除失败');
      }
    } catch {
      toast.error('删除失败');
    }
  };

  return (
    <div className="space-y-4">
      <DPageHeader
        title="更新日志"
        action={<DButton onClick={() => setShowForm(!showForm)}>{showForm ? '取消' : '添加日志'}</DButton>}
      />

      {showForm && (
        <DCard className="p-5 space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="text-sm mb-1 block" style={{ color: T.textSecondary }}>版本号</label>
              <input
                value={formData.version}
                onChange={(e) => setFormData({ ...formData, version: e.target.value })}
                placeholder="例如：0.5.0"
                className="w-full px-3 py-2 rounded-lg outline-none text-sm"
                style={{ background: T.input, color: T.text, border: `1px solid ${T.border}` }}
              />
            </div>
            <div>
              <label className="text-sm mb-1 block" style={{ color: T.textSecondary }}>日期</label>
              <input
                type="date"
                value={formData.date}
                onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                className="w-full px-3 py-2 rounded-lg outline-none text-sm"
                style={{ background: T.input, color: T.text, border: `1px solid ${T.border}` }}
              />
            </div>
          </div>
          <div>
            <label className="text-sm mb-1 block" style={{ color: T.textSecondary }}>标题</label>
            <input
              value={formData.title}
              onChange={(e) => setFormData({ ...formData, title: e.target.value })}
              placeholder="更新标题"
              className="w-full px-3 py-2 rounded-lg outline-none text-sm"
              style={{ background: T.input, color: T.text, border: `1px solid ${T.border}` }}
            />
          </div>
          <div>
            <label className="text-sm mb-1 block" style={{ color: T.textSecondary }}>内容</label>
            <textarea
              value={formData.content}
              onChange={(e) => setFormData({ ...formData, content: e.target.value })}
              placeholder="更新内容，支持多行"
              rows={6}
              className="w-full px-3 py-2 rounded-lg outline-none text-sm resize-none"
              style={{ background: T.input, color: T.text, border: `1px solid ${T.border}` }}
            />
          </div>
          <div className="flex justify-end">
            <DButton onClick={handleAdd} disabled={submitting}>
              {submitting ? '提交中...' : '提交'}
            </DButton>
          </div>
        </DCard>
      )}

      {loading ? (
        <DLoading />
      ) : logs.length === 0 ? (
        <DCard className="p-8 text-center" style={{ color: T.textSecondary }}>
          暂无更新日志
        </DCard>
      ) : (
        <div className="space-y-3">
          {logs.map((log: any) => (
            <DCard key={log.id} className="p-5">
              <div className="flex items-start justify-between mb-2">
                <div className="flex items-center gap-3">
                  <span className="px-2.5 py-1 rounded-md text-sm font-medium" style={{ background: T.blueBg, color: T.blue }}>
                    v{log.version}
                  </span>
                  <h3 className="text-base font-medium" style={{ color: T.text }}>{log.title}</h3>
                </div>
                <button
                  onClick={() => handleDelete(log.id)}
                  className="p-1.5 rounded-md hover:bg-opacity-100 transition-colors"
                  style={{ color: T.textSecondary }}
                  onMouseEnter={(e) => (e.currentTarget.style.color = T.red)}
                  onMouseLeave={(e) => (e.currentTarget.style.color = T.textSecondary)}
                >
                  <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="3 6 5 6 21 6"></polyline>
                    <path d="M19 6l-2 14a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L5 6"></path>
                    <path d="M10 11v6M14 11v6"></path>
                    <path d="M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"></path>
                  </svg>
                </button>
              </div>
              <p className="text-xs mb-3" style={{ color: T.textMuted }}>{log.date}</p>
              <pre className="text-sm whitespace-pre-wrap font-sans" style={{ color: T.textSecondary }}>
                {log.content}
              </pre>
            </DCard>
          ))}
        </div>
      )}
    </div>
  );
}

function ForumOpsPage() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'overview' | 'orders' | 'quests' | 'products' | 'decorations' | 'reviews' | 'settings' | 'site'>(() => {
    try {
      const saved = sessionStorage.getItem('admin_forum_tab') || '';
      if (['overview', 'orders', 'quests', 'products', 'decorations', 'reviews', 'settings', 'site'].includes(saved)) {
        return saved as any;
      }
    } catch { /* noop */ }
    return 'overview';
  });
  const [reviewTab, setReviewTab] = useState<'shop' | 'subject'>('shop');
  const [busy, setBusy] = useState('');
  const [shipDraft, setShipDraft] = useState<{ order_no: string; note: string } | null>(null);

  useEffect(() => {
    try { sessionStorage.setItem('admin_forum_tab', tab); } catch { /* noop */ }
  }, [tab]);

  const [questForm, setQuestForm] = useState<any>(null);
  const [decorForm, setDecorForm] = useState<any>(null);
  const [productForm, setProductForm] = useState<any>(null);
  const [settingsForm, setSettingsForm] = useState<{ notice: string; pay_name: string } | null>(null);
  const [siteForm, setSiteForm] = useState<Record<string, string> | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    api('/admin/forum/overview/')
      .then((res) => {
        if (res?.success) {
          setData(res.data);
          const s = res.data?.settings || {};
          setSettingsForm({ notice: s.notice || '', pay_name: s.pay_name || '' });
          setSiteForm({ ...(res.data?.site_settings || {}) });
        } else {
          toast.error(res?.error || '加载论坛数据失败');
        }
        setLoading(false);
      })
      .catch(() => {
        setLoading(false);
        toast.error('加载论坛数据失败');
      });
  }, []);

  useEffect(() => { load(); }, [load]);

  const post = async (path: string, body: any, okMsg?: string) => {
    setBusy(path);
    try {
      const res = await api(path, { method: 'POST', body: JSON.stringify(body) });
      if (res?.success) {
        if (okMsg) toast.success(okMsg);
        load();
        return res.data;
      }
      toast.error(res?.error || res?.message || '操作失败');
      return null;
    } catch {
      toast.error('操作失败，请重试');
      return null;
    } finally {
      setBusy('');
    }
  };

  if (loading && !data) {
    return (
      <div className="p-8 flex items-center justify-center" style={{ color: T.textSecondary }}>
        <div className="h-6 w-6 animate-spin rounded-full mr-3" style={{ border: `2px solid ${T.border}`, borderTopColor: T.red }} />
        正在加载论坛运营数据…
      </div>
    );
  }

  if (!data?.is_forum) {
    return (
      <div className="p-6 space-y-4">
        <div>
          <h1 className="text-xl font-semibold" style={{ color: T.text }}>论坛运营</h1>
          <p className="text-sm mt-1" style={{ color: T.textSecondary }}>当前管理站点：{data?.site_title || '未知'}（{data?.template || '未知模板'}）</p>
        </div>
        <DCard className="p-8 text-center">
          <div className="text-3xl mb-3">🗂</div>
          <div className="text-base font-medium mb-1" style={{ color: T.text }}>当前站点不是论坛站点</div>
          <p className="text-sm" style={{ color: T.textSecondary }}>在左侧「管理站点」切换到论坛站点（模板为 forum）后，这里会显示订单发货、任务、商品、装扮和评价管理。</p>
        </DCard>
      </div>
    );
  }

  const orders: any[] = data.orders || [];
  const quests: any[] = data.quests || [];
  const products: any[] = data.products || [];
  const decorations: any[] = data.decorations || [];
  const shopReviews: any[] = data.shop_reviews || [];
  const ratings: any[] = data.ratings || [];

  const tabs = [
    { id: 'overview', label: '概览', count: null },
    { id: 'orders', label: '订单发货', count: orders.filter(o => o.status === 'paid').length },
    { id: 'products', label: '商城商品', count: products.length },
    { id: 'quests', label: '任务配置', count: quests.length },
    { id: 'decorations', label: '装扮管理', count: decorations.length },
    { id: 'reviews', label: '评价管理', count: shopReviews.length + ratings.length },
    { id: 'site', label: '论坛设置', count: null },
    { id: 'settings', label: '商城设置', count: null },
  ] as const;

  const statusMeta: Record<string, { label: string; color: string; bg: string }> = {
    pending: { label: '待付款', color: T.yellow, bg: T.yellowBg },
    paid: { label: '待发货', color: T.blue, bg: T.blueBg },
    shipped: { label: '已发货', color: T.green, bg: T.greenBg },
    cancelled: { label: '已取消', color: T.textMuted, bg: T.input },
  };

  const questTypeLabel: Record<string, string> = { post: '发帖任务', register: '注册任务' };
  const decorTypeLabel: Record<string, string> = { avatar_frame: '头像框', head_accessory: '头饰', name_card: '名片' };
  const inputStyle: React.CSSProperties = { background: T.input, border: `1px solid ${T.border}`, color: T.text };
  const labelCls = 'block text-xs mb-1';
  const fieldLabelStyle: React.CSSProperties = { color: T.textSecondary };

  const Field = ({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) => (
    <label className="block">
      <span className={labelCls} style={fieldLabelStyle}>{label}</span>
      {children}
      {hint && <span className="block text-[11px] mt-1" style={{ color: T.textMuted }}>{hint}</span>}
    </label>
  );

  const CheckRow = ({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) => (
    <label className="flex items-start gap-2.5 cursor-pointer select-none py-1">
      <input type="checkbox" className="mt-0.5" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span className="min-w-0">
        <span className="block text-sm" style={{ color: T.text }}>{label}</span>
        {hint && <span className="block text-[11px] mt-0.5" style={{ color: T.textMuted }}>{hint}</span>}
      </span>
    </label>
  );

  const openQuestForm = (q?: any) => setQuestForm(q ? {
    id: q.id, quest_type: q.quest_type, title: q.title, description: q.description,
    requirement: String(q.requirement), exp_reward: String(q.exp_reward),
    points_reward: String(q.points_reward), active: !!q.active,
  } : {
    id: 0, quest_type: 'post', title: '', description: '', requirement: '1',
    exp_reward: '10', points_reward: '0', active: true,
  });

  const submitQuest = async () => {
    if (!questForm) return;
    const payload = {
      ...questForm,
      requirement: Number(questForm.requirement) || 0,
      exp_reward: Number(questForm.exp_reward) || 0,
      points_reward: Number(questForm.points_reward) || 0,
    };
    const ok = await post('/admin/forum/quest/save/', payload, questForm.id ? '任务已更新' : '任务已创建');
    if (ok) setQuestForm(null);
  };

  const openDecorForm = (d?: any) => setDecorForm(d ? {
    id: d.id, name: d.name, description: d.description, type: d.type,
    cost: String(d.cost), asset: d.asset || '', rarity: d.rarity || 'common',
  } : {
    id: 0, name: '', description: '', type: 'avatar_frame', cost: '100', asset: '', rarity: 'common',
  });

  const submitDecor = async () => {
    if (!decorForm) return;
    const payload = { ...decorForm, cost: Number(decorForm.cost) || 0 };
    const ok = await post('/admin/forum/decoration/save/', payload, decorForm.id ? '装扮已更新' : '装扮已创建');
    if (ok) setDecorForm(null);
  };

  const openProductForm = (p?: any) => setProductForm(p ? {
    id: p.id, name: p.name, cat: p.cat || '', description: p.description || '', price: String(p.price ?? 0),
    fmt: p.fmt || '', size: p.size || '', lic: p.lic || '', author: p.author || '', icon: p.icon || '',
    featuresText: Array.isArray(p.features) ? p.features.join('\n') : '',
    file_link: p.file_link || '', cover: p.cover || '', sort: String(p.sort ?? 0), active: p.active !== false,
    specText: JSON.stringify(p.spec || {}, null, 2), aspect: p.aspect || '4:5',
    stock: String(p.stock ?? -1), per_limit: String(p.per_limit ?? 0),
  } : {
    id: 0, name: '', cat: '', description: '', price: '0', fmt: '', size: '', lic: '', author: '', icon: '',
    featuresText: '', file_link: '', cover: '', sort: '0', active: true, specText: '{}', aspect: '4:5',
    stock: '-1', per_limit: '0',
  });

  const submitProduct = async () => {
    if (!productForm) return;
    let spec: any = {};
    try {
      spec = productForm.specText.trim() ? JSON.parse(productForm.specText) : {};
      if (spec === null || Array.isArray(spec) || typeof spec !== 'object') throw new Error('spec');
    } catch {
      toast.error('规格 JSON 格式不正确，需要是对象，例如 {"分辨率":"1920x1080"}');
      return;
    }
    const payload = {
      id: productForm.id,
      name: productForm.name,
      cat: productForm.cat,
      description: productForm.description,
      price: Number(productForm.price) || 0,
      fmt: productForm.fmt,
      size: productForm.size,
      lic: productForm.lic,
      author: productForm.author,
      icon: productForm.icon,
      features: productForm.featuresText.split('\n').map((s: string) => s.trim()).filter(Boolean),
      file_link: productForm.file_link,
      cover: productForm.cover,
      sort: Number(productForm.sort) || 0,
      active: !!productForm.active,
      spec,
      aspect: productForm.aspect,
      stock: Number(productForm.stock),
      per_limit: Number(productForm.per_limit) || 0,
    };
    if (!Number.isFinite(payload.stock)) payload.stock = -1;
    const ok = await post('/admin/forum/product/save/', payload, productForm.id ? '商品已更新' : '商品已创建');
    if (ok) setProductForm(null);
  };

  const toggleProductActive = async (p: any) => {
    const payload = {
      ...p,
      active: !p.active,
      features: p.features || [],
      spec: p.spec || {},
    };
    await post('/admin/forum/product/save/', payload, p.active ? '商品已下架' : '商品已上架');
  };

  const submitShip = async () => {
    if (!shipDraft || !shipDraft.note.trim()) {
      toast.error('请填写发货内容（网盘链接 / 提取码等）');
      return;
    }
    const ok = await post('/admin/forum/order/ship/', { order_no: shipDraft.order_no, ship_note: shipDraft.note }, '订单已发货');
    if (ok) setShipDraft(null);
  };

  const saveSettings = async () => {
    if (!settingsForm) return;
    await post('/admin/forum/settings/save/', settingsForm, '商城设置已保存');
  };

  const saveSiteSettings = async () => {
    if (!siteForm) return;
    await post('/admin/forum/site-settings/save/', siteForm, '论坛设置已保存');
  };

  const setSiteFlag = (key: string, checked: boolean) => {
    setSiteForm(prev => ({ ...(prev || {}), [key]: checked ? '1' : '0' }));
  };

  const goTab = (id: string) => setTab(id as any);
  const paidOrders = orders.filter(o => o.status === 'paid');
  const pendingOrders = orders.filter(o => o.status === 'pending');

  return (
    <div className="admin-page">
      <DPageHeader
        title="论坛管理"
        subtitle={`${data.site_title || data.site_id || '当前论坛'} · 订单、商城、装扮、评价与论坛设置`}
        action={
          <div className="flex items-center gap-2">
            <a href="/" target="_blank" rel="noreferrer" className="admin-outline-btn">打开论坛 ↗</a>
            <button onClick={load} disabled={loading} className="admin-outline-btn">{loading ? '刷新中…' : '刷新'}</button>
          </div>
        }
      />

      <div className="admin-tabs" role="tablist">
        {tabs.map(t => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id as any)}
            className={`admin-tab ${tab === t.id ? 'is-active' : ''}`}
          >
            {t.label}
            {t.count !== null && <span className="admin-tab-count">{t.count}</span>}
          </button>
        ))}
      </div>

      {/* ===== 概览 ===== */}
      {tab === 'overview' && (
        <div className="space-y-5">
          <div className="admin-stat-grid">
            <button type="button" className="admin-stat-card" onClick={() => goTab('orders')}>
              <div className="admin-stat-label">待发货订单</div>
              <div className="admin-stat-value" style={{ color: paidOrders.length ? '#e8632c' : T.text }}>{paidOrders.length}</div>
              <div className="admin-stat-hint">待处理 {pendingOrders.length} · 全部 {orders.length}</div>
            </button>
            <button type="button" className="admin-stat-card" onClick={() => goTab('products')}>
              <div className="admin-stat-label">商城商品</div>
              <div className="admin-stat-value">{products.length}</div>
              <div className="admin-stat-hint">{products.filter((p: any) => p.active !== false).length} 件上架中</div>
            </button>
            <button type="button" className="admin-stat-card" onClick={() => goTab('decorations')}>
              <div className="admin-stat-label">装扮</div>
              <div className="admin-stat-value">{decorations.length}</div>
              <div className="admin-stat-hint">头像框、称号、名片等</div>
            </button>
            <button type="button" className="admin-stat-card" onClick={() => goTab('reviews')}>
              <div className="admin-stat-label">待审评价</div>
              <div className="admin-stat-value">{shopReviews.length + ratings.length}</div>
              <div className="admin-stat-hint">商城评价与主题评分</div>
            </button>
          </div>

          <div className="grid gap-4 lg:grid-cols-5">
            <DCard className="p-5 lg:col-span-3 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="admin-kicker">待处理</div>
                  <h2 className="text-base font-semibold mt-1" style={{ color: T.text }}>待发货订单</h2>
                </div>
                <button type="button" className="admin-text-btn" onClick={() => goTab('orders')}>查看全部 →</button>
              </div>
              {paidOrders.length === 0 ? (
                <div className="admin-empty-line">当前没有待发货订单</div>
              ) : (
                <div className="divide-y" style={{ borderColor: T.border }}>
                  {paidOrders.slice(0, 5).map(o => (
                    <div key={o.order_no} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-mono truncate" style={{ color: T.text }}>{o.order_no}</div>
                        <div className="text-xs mt-0.5 truncate" style={{ color: T.textSecondary }}>{o.buyer} · {(o.items || []).map((it: any) => `${it.name_snapshot}×${it.qty}`).join('、') || '无商品明细'}</div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="text-sm font-medium" style={{ color: T.text }}>¥{Number(o.total || 0).toFixed(2)}</span>
                        <button type="button" className="admin-solid-btn admin-btn-sm" onClick={() => goTab('orders')}>去发货</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </DCard>

            <DCard className="p-5 lg:col-span-2 space-y-3">
              <div>
                <div className="admin-kicker">快捷入口</div>
                <h2 className="text-base font-semibold mt-1" style={{ color: T.text }}>常用配置</h2>
              </div>
              <div className="grid gap-2">
                <button type="button" className="admin-quick-link" onClick={() => goTab('site')}>
                  <span><strong>论坛设置</strong><small>首页模块、公告、分页排序、注册邮箱拦截、节日与节气装饰</small></span>
                  <span className="admin-quick-arrow">→</span>
                </button>
                <button type="button" className="admin-quick-link" onClick={() => goTab('orders')}>
                  <span><strong>订单发货</strong><small>处理已付款订单并填写发货内容</small></span>
                  <span className="admin-quick-arrow">→</span>
                </button>
                <button type="button" className="admin-quick-link" onClick={() => goTab('products')}>
                  <span><strong>商城商品</strong><small>编辑商品、库存、封面与发货链接</small></span>
                  <span className="admin-quick-arrow">→</span>
                </button>
                <button type="button" className="admin-quick-link" onClick={() => goTab('decorations')}>
                  <span><strong>装扮管理</strong><small>管理头像框、称号、名片等装扮</small></span>
                  <span className="admin-quick-arrow">→</span>
                </button>
                <button type="button" className="admin-quick-link" onClick={() => goTab('settings')}>
                  <span><strong>商城设置</strong><small>商城公告、支付说明等商城配置</small></span>
                  <span className="admin-quick-arrow">→</span>
                </button>
              </div>
            </DCard>
          </div>
        </div>
      )}

      {/* ===== 订单发货 ===== */}
      {tab === 'orders' && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {(['pending', 'paid', 'shipped', 'cancelled'] as const).map(st => (
              <DCard key={st} className="p-4">
                <div className="text-xs" style={{ color: T.textSecondary }}>{statusMeta[st].label}</div>
                <div className="text-2xl font-semibold mt-1" style={{ color: statusMeta[st].color }}>{orders.filter(o => o.status === st).length}</div>
              </DCard>
            ))}
          </div>
          {orders.length === 0 ? (
            <DCard className="p-8 text-center" style={{ color: T.textSecondary }}>暂无订单</DCard>
          ) : orders.map((o: any) => {
            const meta = statusMeta[o.status] || { label: o.status, color: T.textSecondary, bg: T.input };
            return (
              <DCard key={o.order_no} className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-mono font-medium" style={{ color: T.text }}>{o.order_no}</span>
                    <span className="text-[11px] px-2 py-0.5 rounded-full" style={{ background: meta.bg, color: meta.color }}>{meta.label}</span>
                    <span className="text-xs" style={{ color: T.textSecondary }}>买家：{o.buyer}{o.contact ? ` · 联系方式：${o.contact}` : ''}</span>
                  </div>
                  <div className="text-sm font-medium" style={{ color: T.text }}>¥{Number(o.total || 0).toFixed(2)}</div>
                </div>
                <div className="text-xs space-y-1" style={{ color: T.textSecondary }}>
                  {(o.items || []).map((it: any, idx: number) => (
                    <div key={idx}>· {it.name_snapshot} × {it.qty}（¥{Number(it.price_snapshot || 0).toFixed(2)}）{it.file_link ? ` · 自动发货链接：${it.file_link}` : ''}</div>
                  ))}
                  <div>下单时间：{o.created_at || '-'}{o.paid_at ? ` · 付款：${o.paid_at}` : ''}{o.shipped_at ? ` · 发货：${o.shipped_at}` : ''}</div>
                  {o.buyer_note && <div>买家留言：{o.buyer_note}</div>}
                  {o.ship_note && <div style={{ color: T.green }}>已发货内容：{o.ship_note}</div>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {o.status === 'pending' && (
                    <button onClick={() => post('/admin/forum/order/mark-paid/', { order_no: o.order_no }, '已标记为已付款')} disabled={!!busy} className="px-3 py-1.5 rounded-lg text-xs" style={{ background: T.blueBg, color: T.blue }}>标记已付款</button>
                  )}
                  {(o.status === 'paid' || o.status === 'pending') && (
                    <button onClick={() => setShipDraft({ order_no: o.order_no, note: o.ship_note || '' })} className="px-3 py-1.5 rounded-lg text-xs" style={{ background: T.greenBg, color: T.green }}>填写发货内容</button>
                  )}
                  {(o.status === 'shipped' || o.status === 'paid') && (
                    <button onClick={() => setShipDraft({ order_no: o.order_no, note: o.ship_note || '' })} className="px-3 py-1.5 rounded-lg text-xs" style={{ background: T.input, color: T.textSecondary }}>修改发货内容</button>
                  )}
                </div>
                {shipDraft?.order_no === o.order_no && (
                  <div className="rounded-xl p-3 space-y-2" style={{ background: T.input }}>
                    <DTextarea rows={3} value={shipDraft?.note || ''} onChange={e => setShipDraft(prev => (prev ? { ...prev, note: e.target.value } : prev))} placeholder="网盘链接 / 提取码 / 发货说明（会通知买家，最多 2000 字）" />
                    <div className="flex gap-2">
                      <button onClick={submitShip} disabled={busy === '/admin/forum/order/ship/'} className="px-3 py-1.5 rounded-lg text-xs font-medium" style={{ background: T.green, color: '#fff' }}>确认发货并通知买家</button>
                      <button onClick={() => setShipDraft(null)} className="px-3 py-1.5 rounded-lg text-xs" style={{ background: T.card, color: T.textSecondary }}>取消</button>
                    </div>
                  </div>
                )}
              </DCard>
            );
          })}
        </div>
      )}

      {/* ===== 任务配置 ===== */}
      {tab === 'quests' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs" style={{ color: T.textSecondary }}>任务来自旧站导入或在此手动维护；修改后立即影响任务中心进度与奖励。</p>
            <button onClick={() => openQuestForm()} className="px-3 py-2 rounded-lg text-sm font-medium" style={{ background: T.red, color: '#fff' }}>+ 新建任务</button>
          </div>
          {questForm && (
            <DCard className="p-4 space-y-3">
              <div className="text-sm font-medium" style={{ color: T.text }}>{questForm.id ? `编辑任务 #${questForm.id}` : '新建任务'}</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <Field label="任务类型">
                  <select value={questForm.quest_type} onChange={e => setQuestForm({ ...questForm, quest_type: e.target.value })} className="w-full px-3 py-2 rounded-lg text-sm outline-none" style={inputStyle}>
                    <option value="post">发帖任务（post）</option>
                    <option value="register">注册任务（register）</option>
                  </select>
                </Field>
                <Field label="标题">
                  <DInput value={questForm.title} onChange={e => setQuestForm({ ...questForm, title: e.target.value })} placeholder="例如：完成首次发帖" />
                </Field>
                <Field label="目标数量" hint="发帖任务达到该发帖数即完成">
                  <DInput type="number" min={1} value={questForm.requirement} onChange={e => setQuestForm({ ...questForm, requirement: e.target.value })} />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="经验奖励">
                    <DInput type="number" min={0} value={questForm.exp_reward} onChange={e => setQuestForm({ ...questForm, exp_reward: e.target.value })} />
                  </Field>
                  <Field label="猫猫币奖励">
                    <DInput type="number" min={0} value={questForm.points_reward} onChange={e => setQuestForm({ ...questForm, points_reward: e.target.value })} />
                  </Field>
                </div>
              </div>
              <Field label="说明">
                <DTextarea rows={2} value={questForm.description} onChange={e => setQuestForm({ ...questForm, description: e.target.value })} placeholder="展示在任务中心的说明文字" />
              </Field>
              <label className="flex items-center gap-2 text-sm" style={{ color: T.text }}>
                <input type="checkbox" checked={!!questForm.active} onChange={e => setQuestForm({ ...questForm, active: e.target.checked })} />
                启用任务
              </label>
              <div className="flex gap-2">
                <button onClick={submitQuest} disabled={busy === '/admin/forum/quest/save/'} className="px-4 py-2 rounded-lg text-sm font-medium" style={{ background: T.red, color: '#fff' }}>保存任务</button>
                <button onClick={() => setQuestForm(null)} className="px-4 py-2 rounded-lg text-sm" style={{ background: T.input, color: T.textSecondary }}>取消</button>
              </div>
            </DCard>
          )}
          {quests.length === 0 ? (
            <DCard className="p-8 text-center" style={{ color: T.textSecondary }}>暂无任务，点击「新建任务」添加，或导入旧站数据。</DCard>
          ) : (
            <DCard className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr style={{ color: T.textSecondary, borderBottom: `1px solid ${T.border}` }}>
                    <th className="text-left font-normal px-4 py-3">类型</th>
                    <th className="text-left font-normal px-4 py-3">标题 / 说明</th>
                    <th className="text-right font-normal px-4 py-3">目标</th>
                    <th className="text-right font-normal px-4 py-3">经验</th>
                    <th className="text-right font-normal px-4 py-3">猫猫币</th>
                    <th className="text-center font-normal px-4 py-3">状态</th>
                    <th className="text-right font-normal px-4 py-3">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {quests.map((q: any) => (
                    <tr key={q.id} style={{ borderBottom: `1px solid ${T.border}` }}>
                      <td className="px-4 py-3" style={{ color: T.textSecondary }}>{questTypeLabel[q.quest_type] || q.quest_type}</td>
                      <td className="px-4 py-3">
                        <div style={{ color: T.text }}>{q.title}</div>
                        {q.description && <div className="text-xs mt-0.5" style={{ color: T.textMuted }}>{q.description}</div>}
                      </td>
                      <td className="px-4 py-3 text-right" style={{ color: T.textSecondary }}>{q.requirement}</td>
                      <td className="px-4 py-3 text-right" style={{ color: T.textSecondary }}>+{q.exp_reward}</td>
                      <td className="px-4 py-3 text-right" style={{ color: T.textSecondary }}>+{q.points_reward}</td>
                      <td className="px-4 py-3 text-center">
                        <span className="text-[11px] px-2 py-0.5 rounded-full" style={{ background: q.active ? T.greenBg : T.input, color: q.active ? T.green : T.textMuted }}>{q.active ? '启用' : '停用'}</span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button onClick={() => openQuestForm(q)} className="text-xs px-2 py-1 rounded mr-1" style={{ background: T.input, color: T.text }}>编辑</button>
                        <button onClick={() => { if (confirm(`确定删除任务「${q.title}」吗？用户的该任务进度也会一并删除。`)) post('/admin/forum/quest/delete/', { id: q.id }, '任务已删除'); }} className="text-xs px-2 py-1 rounded" style={{ background: T.redBg, color: T.red }}>删除</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </DCard>
          )}
        </div>
      )}

      {/* ===== 商城商品 ===== */}
      {tab === 'products' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs" style={{ color: T.textSecondary }}>支持上架/下架、库存、限购、规格与交付链接管理；删除商品会同时移除该商品下的评价。</p>
            <button onClick={() => openProductForm()} className="px-3 py-2 rounded-lg text-sm font-medium" style={{ background: T.red, color: '#fff' }}>+ 新建商品</button>
          </div>
          {productForm && (
            <DCard className="p-4 space-y-3">
              <div className="text-sm font-medium" style={{ color: T.text }}>{productForm.id ? `编辑商品 #${productForm.id}` : '新建商品'}</div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <Field label="商品名称"><DInput value={productForm.name} onChange={e => setProductForm({ ...productForm, name: e.target.value })} placeholder="必填" /></Field>
                <Field label="分类"><DInput value={productForm.cat} onChange={e => setProductForm({ ...productForm, cat: e.target.value })} placeholder="例如：壁纸 / 模型 / 字体" /></Field>
                <Field label="价格（元）"><DInput type="number" min={0} step="0.01" value={productForm.price} onChange={e => setProductForm({ ...productForm, price: e.target.value })} /></Field>
                <Field label="库存" hint="-1 表示不限库存"><DInput type="number" min={-1} value={productForm.stock} onChange={e => setProductForm({ ...productForm, stock: e.target.value })} /></Field>
                <Field label="每人限购" hint="0 表示不限购"><DInput type="number" min={0} value={productForm.per_limit} onChange={e => setProductForm({ ...productForm, per_limit: e.target.value })} /></Field>
                <Field label="排序" hint="数值越小越靠前"><DInput type="number" value={productForm.sort} onChange={e => setProductForm({ ...productForm, sort: e.target.value })} /></Field>
                <Field label="作者"><DInput value={productForm.author} onChange={e => setProductForm({ ...productForm, author: e.target.value })} /></Field>
                <Field label="格式"><DInput value={productForm.fmt} onChange={e => setProductForm({ ...productForm, fmt: e.target.value })} placeholder="ZIP / PSD …" /></Field>
                <Field label="体积"><DInput value={productForm.size} onChange={e => setProductForm({ ...productForm, size: e.target.value })} placeholder="120MB" /></Field>
                <Field label="授权"><DInput value={productForm.lic} onChange={e => setProductForm({ ...productForm, lic: e.target.value })} /></Field>
                <Field label="图标 / Emoji"><DInput value={productForm.icon} onChange={e => setProductForm({ ...productForm, icon: e.target.value })} placeholder="🎨" /></Field>
                <Field label="封面图 URL"><DInput value={productForm.cover} onChange={e => setProductForm({ ...productForm, cover: e.target.value })} placeholder="/forum-assets/... 或 https://..." /></Field>
                <Field label="展示比例"><DInput value={productForm.aspect} onChange={e => setProductForm({ ...productForm, aspect: e.target.value })} placeholder="4:5" /></Field>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <Field label="商品描述"><DTextarea rows={2} value={productForm.description} onChange={e => setProductForm({ ...productForm, description: e.target.value })} /></Field>
                <Field label="卖点特点（每行一条）"><DTextarea rows={2} value={productForm.featuresText} onChange={e => setProductForm({ ...productForm, featuresText: e.target.value })} placeholder={'高清原图\n可商用'} /></Field>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <Field label="自动发货链接" hint="下单付款后自动展示给买家；人工发货可在订单里填写">
                  <DTextarea rows={2} value={productForm.file_link} onChange={e => setProductForm({ ...productForm, file_link: e.target.value })} placeholder="网盘链接 / 提取码" />
                </Field>
                <Field label="规格 JSON（对象）">
                  <DTextarea rows={2} value={productForm.specText} onChange={e => setProductForm({ ...productForm, specText: e.target.value })} placeholder='{"分辨率":"1920x1080"}' className="font-mono text-xs" />
                </Field>
              </div>
              <label className="flex items-center gap-2 text-sm" style={{ color: T.text }}>
                <input type="checkbox" checked={!!productForm.active} onChange={e => setProductForm({ ...productForm, active: e.target.checked })} />
                上架销售
              </label>
              <div className="flex gap-2">
                <button onClick={submitProduct} disabled={busy === '/admin/forum/product/save/'} className="px-4 py-2 rounded-lg text-sm font-medium" style={{ background: T.red, color: '#fff' }}>保存商品</button>
                <button onClick={() => setProductForm(null)} className="px-4 py-2 rounded-lg text-sm" style={{ background: T.input, color: T.textSecondary }}>取消</button>
              </div>
            </DCard>
          )}
          {products.length === 0 ? (
            <DCard className="p-8 text-center" style={{ color: T.textSecondary }}>暂无商品，点击「新建商品」添加。</DCard>
          ) : products.map((p: any) => (
            <DCard key={p.id} className="p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                  {p.cover ? (
                    <div className="w-14 h-16 rounded-lg overflow-hidden shrink-0" style={{ background: T.input }}>
                      <img src={p.cover} alt="" className="w-full h-full object-cover" />
                    </div>
                  ) : (
                    <div className="w-14 h-16 rounded-lg flex items-center justify-center text-2xl shrink-0" style={{ background: T.input }}>{p.icon || '📦'}</div>
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium" style={{ color: T.text }}>{p.name}</span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full" style={{ background: p.active ? T.greenBg : T.input, color: p.active ? T.green : T.textMuted }}>{p.active ? '已上架' : '已下架'}</span>
                      {p.cat && <span className="text-[11px] px-2 py-0.5 rounded-full" style={{ background: T.blueBg, color: T.blue }}>{p.cat}</span>}
                    </div>
                    <div className="text-xs mt-1" style={{ color: T.textSecondary }}>
                      ¥{Number(p.price || 0).toFixed(2)} · 库存 {p.stock < 0 ? '不限' : p.stock} · 已售 {p.sales || 0} · 限购 {p.per_limit > 0 ? p.per_limit : '不限'} · 排序 {p.sort} · 评价 {p.rating_count || 0} 条 / 平均 {Number(p.rating_avg || 0).toFixed(1)} 星
                    </div>
                    {p.description && <div className="text-xs mt-1 line-clamp-2" style={{ color: T.textMuted }}>{p.description}</div>}
                    <div className="text-[11px] mt-1 break-all" style={{ color: T.textMuted }}>{p.author ? `作者：${p.author} · ` : ''}{p.fmt ? `格式：${p.fmt} · ` : ''}{p.lic ? `授权：${p.lic} · ` : ''}{p.file_link ? `发货链接：已配置` : '发货链接：未配置'}</div>
                  </div>
                </div>
                <div className="flex flex-col gap-1.5 shrink-0">
                  <button onClick={() => openProductForm(p)} className="text-xs px-2.5 py-1.5 rounded" style={{ background: T.input, color: T.text }}>编辑</button>
                  <button onClick={() => toggleProductActive(p)} className="text-xs px-2.5 py-1.5 rounded" style={{ background: p.active ? T.yellowBg : T.greenBg, color: p.active ? T.yellow : T.green }}>{p.active ? '下架' : '上架'}</button>
                  <button onClick={() => { if (confirm(`确定删除商品「${p.name}」吗？会同时删除该商品的评价，且不可恢复。`)) post('/admin/forum/product/delete/', { id: p.id }, '商品已删除'); }} className="text-xs px-2.5 py-1.5 rounded" style={{ background: T.redBg, color: T.red }}>删除</button>
                </div>
              </div>
            </DCard>
          ))}
        </div>
      )}

      {/* ===== 装扮管理 ===== */}
      {tab === 'decorations' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs" style={{ color: T.textSecondary }}>装扮分头像框、头饰、名片三类；删除会同步移除用户已拥有与已装备的记录。</p>
            <button onClick={() => openDecorForm()} className="px-3 py-2 rounded-lg text-sm font-medium" style={{ background: T.red, color: '#fff' }}>+ 新建装扮</button>
          </div>
          {decorForm && (
            <DCard className="p-4 space-y-3">
              <div className="text-sm font-medium" style={{ color: T.text }}>{decorForm.id ? `编辑装扮 #${decorForm.id}` : '新建装扮'}</div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <Field label="名称"><DInput value={decorForm.name} onChange={e => setDecorForm({ ...decorForm, name: e.target.value })} /></Field>
                <Field label="类型">
                  <select value={decorForm.type} onChange={e => setDecorForm({ ...decorForm, type: e.target.value })} className="w-full px-3 py-2 rounded-lg text-sm outline-none" style={inputStyle}>
                    <option value="avatar_frame">头像框（avatar_frame）</option>
                    <option value="head_accessory">头饰（head_accessory）</option>
                    <option value="name_card">名片（name_card）</option>
                  </select>
                </Field>
                <Field label="稀有度">
                  <select value={decorForm.rarity} onChange={e => setDecorForm({ ...decorForm, rarity: e.target.value })} className="w-full px-3 py-2 rounded-lg text-sm outline-none" style={inputStyle}>
                    <option value="common">common · 普通</option>
                    <option value="rare">rare · 稀有</option>
                    <option value="epic">epic · 史诗</option>
                    <option value="legendary">legendary · 传说</option>
                  </select>
                </Field>
                <Field label="价格（猫猫币）"><DInput type="number" min={0} value={decorForm.cost} onChange={e => setDecorForm({ ...decorForm, cost: e.target.value })} /></Field>
                <Field label="资源地址（图片 / CSS）"><DInput value={decorForm.asset} onChange={e => setDecorForm({ ...decorForm, asset: e.target.value })} placeholder="https://... 或 /forum-assets/..." /></Field>
                <Field label="说明"><DInput value={decorForm.description} onChange={e => setDecorForm({ ...decorForm, description: e.target.value })} /></Field>
              </div>
              <div className="flex gap-2">
                <button onClick={submitDecor} disabled={busy === '/admin/forum/decoration/save/'} className="px-4 py-2 rounded-lg text-sm font-medium" style={{ background: T.red, color: '#fff' }}>保存装扮</button>
                <button onClick={() => setDecorForm(null)} className="px-4 py-2 rounded-lg text-sm" style={{ background: T.input, color: T.textSecondary }}>取消</button>
              </div>
            </DCard>
          )}
          {decorations.length === 0 ? (
            <DCard className="p-8 text-center" style={{ color: T.textSecondary }}>暂无装扮，点击「新建装扮」添加。</DCard>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {decorations.map((d: any) => (
                <DCard key={d.id} className="p-4 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium" style={{ color: T.text }}>{d.name}</span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full" style={{ background: T.purpleBg, color: T.purple }}>{decorTypeLabel[d.type] || d.type}</span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full" style={{ background: T.input, color: T.textSecondary }}>{d.rarity || 'common'}</span>
                    </div>
                    <div className="text-xs mt-1" style={{ color: T.textSecondary }}>价格：{d.cost} 猫猫币 · ID {d.id}</div>
                    {d.description && <div className="text-xs mt-1" style={{ color: T.textMuted }}>{d.description}</div>}
                    {d.asset && <div className="text-[11px] mt-1 break-all" style={{ color: T.textMuted }}>{d.asset}</div>}
                  </div>
                  <div className="flex flex-col gap-1.5 shrink-0">
                    <button onClick={() => openDecorForm(d)} className="text-xs px-2.5 py-1.5 rounded" style={{ background: T.input, color: T.text }}>编辑</button>
                    <button onClick={() => { if (confirm(`确定删除装扮「${d.name}」吗？用户已拥有和已装备的该装扮也会被移除。`)) post('/admin/forum/decoration/delete/', { id: d.id }, '装扮已删除'); }} className="text-xs px-2.5 py-1.5 rounded" style={{ background: T.redBg, color: T.red }}>删除</button>
                  </div>
                </DCard>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ===== 评价管理 ===== */}
      {tab === 'reviews' && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <button onClick={() => setReviewTab('shop')} className="px-3 py-1.5 rounded-lg text-xs" style={{ background: reviewTab === 'shop' ? T.redBg : T.input, color: reviewTab === 'shop' ? T.red : T.textSecondary }}>商城商品评价（{shopReviews.length}）</button>
            <button onClick={() => setReviewTab('subject')} className="px-3 py-1.5 rounded-lg text-xs" style={{ background: reviewTab === 'subject' ? T.redBg : T.input, color: reviewTab === 'subject' ? T.red : T.textSecondary }}>站点评分（{ratings.length}）</button>
          </div>
          {reviewTab === 'shop' ? (
            shopReviews.length === 0 ? (
              <DCard className="p-8 text-center" style={{ color: T.textSecondary }}>暂无商品评价</DCard>
            ) : shopReviews.map((r: any) => (
              <DCard key={r.id} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap text-sm">
                      <span className="font-medium" style={{ color: T.text }}>{r.user?.display_name || r.user?.username || '用户'}</span>
                      <span style={{ color: T.yellow }}>{'★'.repeat(r.rating || 0)}<span style={{ color: T.textDim }}>{'★'.repeat(Math.max(0, 5 - (r.rating || 0)))}</span></span>
                      <span className="text-xs" style={{ color: T.textSecondary }}>评价商品：{r.product_name || `#${r.product_id}`}</span>
                      <span className="text-xs" style={{ color: T.textMuted }}>订单 {r.order_no || r.order_id} · {r.created_at || ''}</span>
                    </div>
                    <div className="text-sm mt-2 whitespace-pre-wrap break-words" style={{ color: T.textSecondary }}>{r.content || '（未填写文字）'}</div>
                  </div>
                  <button onClick={() => { if (confirm('确定删除这条商品评价吗？该商品的平均分和评价数会同步更新。')) post('/admin/forum/shop-review/delete/', { id: r.id }, '评价已删除'); }} className="text-xs px-2.5 py-1.5 rounded shrink-0" style={{ background: T.redBg, color: T.red }}>删除</button>
                </div>
              </DCard>
            ))
          ) : (
            ratings.length === 0 ? (
              <DCard className="p-8 text-center" style={{ color: T.textSecondary }}>暂无站点评分</DCard>
            ) : ratings.map((r: any) => (
              <DCard key={r.id} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap text-sm">
                      <span className="font-medium" style={{ color: T.text }}>{r.display_name || r.username || '用户'}</span>
                      <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: T.blueBg, color: T.blue }}>{r.overall} / 10</span>
                      <span className="text-xs" style={{ color: T.textSecondary }}>评分对象：{r.subject_title || `#${r.subject_id}`}{r.subject_type ? `（${r.subject_type}）` : ''}</span>
                      <span className="text-xs" style={{ color: T.textMuted }}>{r.created_at || ''}</span>
                    </div>
                    {r.content && <div className="text-sm mt-2 whitespace-pre-wrap break-words" style={{ color: T.textSecondary }}>{r.content}</div>}
                    {r.scores && Object.keys(r.scores).length > 0 && (
                      <div className="text-[11px] mt-1 flex flex-wrap gap-x-3 gap-y-1" style={{ color: T.textMuted }}>
                        {Object.entries(r.scores).map(([k, v]: any) => <span key={k}>{k}：{v}</span>)}
                      </div>
                    )}
                  </div>
                  <button onClick={() => { if (confirm('确定删除这条站点评分吗？该条目的平均分会重新计算。')) post('/admin/forum/rating/delete/', { id: r.id }, '评分已删除'); }} className="text-xs px-2.5 py-1.5 rounded shrink-0" style={{ background: T.redBg, color: T.red }}>删除</button>
                </div>
              </DCard>
            ))
          )}
        </div>
      )}

      {/* ===== 论坛设置 ===== */}
      {tab === 'site' && siteForm && (
        <div className="space-y-4 max-w-4xl">
          <DCard className="p-5 space-y-5">
            <div>
              <h2 className="text-base font-medium" style={{ color: T.text }}>论坛设置</h2>
              <p className="text-xs mt-1" style={{ color: T.textSecondary }}>只影响论坛前台展示与注册策略；站点标题、域名、模板在左侧「站点基础设置」里改。</p>
              <p className="text-xs mt-1" style={{ color: T.textSecondary }}>只保留新站日常运营需要改的项：刊头与首屏文案、首页模块开关、节日/节气装饰、注册邮箱防护。保存后前台刷新即生效。</p>
            </div>

            <div className="space-y-3">
              <div className="text-sm font-medium" style={{ color: T.text }}>顶部刊头与页脚</div>
              <div className="grid md:grid-cols-2 gap-3">
                <Field label="刊头左侧（品牌/期数）" hint="留空恢复默认文案，最多 60 字">
                  <DInput value={siteForm.topbar_brand || ''} onChange={e => setSiteForm({ ...siteForm, topbar_brand: e.target.value })} />
                </Field>
                <Field label="刊头中间（本期主题）" hint="最多 100 字">
                  <DInput value={siteForm.topbar_mid || ''} onChange={e => setSiteForm({ ...siteForm, topbar_mid: e.target.value })} />
                </Field>
                <Field label="刊头右侧（补充说明）" hint="最多 80 字">
                  <DInput value={siteForm.topbar_right || ''} onChange={e => setSiteForm({ ...siteForm, topbar_right: e.target.value })} />
                </Field>
                <Field label="页脚右侧状态文案" hint="显示在页脚「Powered by」右边，最多 80 字">
                  <DInput value={siteForm.footer_note || ''} onChange={e => setSiteForm({ ...siteForm, footer_note: e.target.value })} />
                </Field>
              </div>
              <div className="flex flex-wrap gap-x-8 gap-y-1">
                <CheckRow checked={siteForm.show_topbar === '1'} onChange={v => setSiteFlag('show_topbar', v)} label="显示顶部刊头条" />
                <CheckRow checked={siteForm.show_ticker === '1'} onChange={v => setSiteFlag('show_ticker', v)} label="显示「社区动态」滚动条" />
              </div>
            </div>

            <div className="border-t pt-4 space-y-3" style={{ borderColor: T.border }}>
              <div className="text-sm font-medium" style={{ color: T.text }}>首页首屏与模块</div>
              <div className="grid md:grid-cols-2 gap-3">
                <Field label="首屏小标题（英文 eyebrow）" hint="最多 80 字">
                  <DInput value={siteForm.hero_eyebrow || ''} onChange={e => setSiteForm({ ...siteForm, hero_eyebrow: e.target.value })} />
                </Field>
                <Field label="首屏简介" hint="留空则使用站点配置里的描述；最多 200 字">
                  <DInput value={siteForm.hero_desc || ''} onChange={e => setSiteForm({ ...siteForm, hero_desc: e.target.value })} placeholder="留空使用站点描述" />
                </Field>
              </div>
              <div className="grid md:grid-cols-2 gap-x-8 gap-y-1">
                <CheckRow checked={siteForm.show_hero === '1'} onChange={v => setSiteFlag('show_hero', v)} label="显示首屏 Hero 区" />
                <CheckRow checked={siteForm.show_hero_stats === '1'} onChange={v => setSiteFlag('show_hero_stats', v)} label="显示首屏统计数字" />
                <CheckRow checked={siteForm.show_popular_bar === '1'} onChange={v => setSiteFlag('show_popular_bar', v)} label="显示「常逛话题」条" />
                <CheckRow checked={siteForm.show_hot_card === '1'} onChange={v => setSiteFlag('show_hot_card', v)} label="显示热门帖子卡片" hint="含首页右侧与帖子详情页右侧" />
                <CheckRow checked={siteForm.show_hot_news_card === '1'} onChange={v => setSiteFlag('show_hot_news_card', v)} label="显示「今日热榜」卡片" />
                <CheckRow checked={siteForm.show_recent_users_card === '1'} onChange={v => setSiteFlag('show_recent_users_card', v)} label="显示「新成员」卡片" />
              </div>
            </div>

            <div className="border-t pt-4 space-y-3" style={{ borderColor: T.border }}>
              <div className="text-sm font-medium" style={{ color: T.text }}>帖子列表与站点公告</div>
              <div className="grid md:grid-cols-2 gap-3">
                <Field label="默认排序" hint="访客未手动切换排序时生效">
                  <select
                    value={siteForm.feed_default_sort || 'latest'}
                    onChange={e => setSiteForm({ ...siteForm, feed_default_sort: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg text-sm outline-none"
                    style={inputStyle}
                  >
                    <option value="latest">最新回复</option>
                    <option value="newest">最新发布</option>
                    <option value="hot">最热</option>
                  </select>
                </Field>
                <Field label="每页帖子条数" hint="5–50 条，默认 10 条">
                  <DInput
                    type="number"
                    min={5}
                    max={50}
                    value={siteForm.feed_page_size || '10'}
                    onChange={e => setSiteForm({ ...siteForm, feed_page_size: e.target.value })}
                  />
                </Field>
              </div>
              <CheckRow
                checked={siteForm.announcement_enabled === '1'}
                onChange={v => setSiteFlag('announcement_enabled', v)}
                label="显示站点公告条"
                hint="展示在页头/滚动条下方、全站页面可见；留空公告内容则自动隐藏"
              />
              <Field label="公告内容" hint="最多 300 字">
                <DTextarea
                  rows={2}
                  value={siteForm.announcement_text || ''}
                  onChange={e => setSiteForm({ ...siteForm, announcement_text: e.target.value })}
                  placeholder="例如：论坛已迁移至新地址，欢迎回来。"
                />
              </Field>
              <div className="grid md:grid-cols-2 gap-3">
                <Field label="公告链接（可选）" hint="支持 /d/59 站内路径，或 http(s):// 外链">
                  <DInput
                    value={siteForm.announcement_link || ''}
                    onChange={e => setSiteForm({ ...siteForm, announcement_link: e.target.value })}
                    placeholder="/d/59"
                  />
                </Field>
                <div className="flex items-end pb-2">
                  <CheckRow
                    checked={siteForm.announcement_closable === '1'}
                    onChange={v => setSiteFlag('announcement_closable', v)}
                    label="允许访客关闭公告"
                    hint="关闭后按当前公告内容记忆，修改内容后会重新展示"
                  />
                </div>
              </div>
            </div>

            <div className="border-t pt-4 space-y-3" style={{ borderColor: T.border }}>
              <div className="text-sm font-medium" style={{ color: T.text }}>节日与二十四节气装饰</div>
              <Field label="装饰模式" hint="氛围色晕 + 飘落粒子 + 左下角角标；同一天既有节日又有节气时，节日优先">
                <select
                  value={siteForm.festival_mode || 'auto'}
                  onChange={e => setSiteForm({ ...siteForm, festival_mode: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg text-sm outline-none"
                  style={inputStyle}
                >
                  <option value="auto">自动（节日优先，节气兜底）</option>
                  <option value="festival">只显示传统/公历节日</option>
                  <option value="terms">只显示二十四节气</option>
                  <option value="off">全部关闭</option>
                </select>
              </Field>
              <p className="text-[11px]" style={{ color: T.textMuted }}>临时预览可在论坛地址后加参数：节日用 ?festival=spring，节气用 ?festival=lichun、?festival=qingming 等，?festival=off 临时关闭。</p>
            </div>

            <div className="border-t pt-4 space-y-3" style={{ borderColor: T.border }}>
              <div className="text-sm font-medium" style={{ color: T.text }}>注册邮箱守门</div>
              <CheckRow
                checked={siteForm.register_email_guard_enabled === '1'}
                onChange={v => setSiteFlag('register_email_guard_enabled', v)}
                label="拦截一次性 / 临时邮箱注册"
                hint="内置约 300 个常见一次性邮箱域名（含子域名）；关闭后仅保留下面的自定义域名校验"
              />
              <Field label="额外拦截域名（每行一个，或用逗号/空格分隔）" hint="只需填写域名，如 example.com；自动匹配其子域名；最多 200 个">
                <DTextarea
                  rows={4}
                  value={siteForm.register_blocked_domains || ''}
                  onChange={e => setSiteForm({ ...siteForm, register_blocked_domains: e.target.value })}
                  placeholder={'spam.example.com\n*.temp-mail.example.org'}
                />
              </Field>
            </div>

            <div className="border-t pt-4 flex gap-2" style={{ borderColor: T.border }}>
              <button onClick={saveSiteSettings} disabled={busy === '/admin/forum/site-settings/save/'} className="px-4 py-2 rounded-lg text-sm font-medium" style={{ background: T.red, color: '#fff' }}>{busy === '/admin/forum/site-settings/save/' ? '保存中…' : '保存论坛设置'}</button>
              <button onClick={() => setSiteForm({ ...(data.site_settings || {}) })} className="px-4 py-2 rounded-lg text-sm" style={{ background: T.input, color: T.textSecondary }}>撤销修改</button>
            </div>
          </DCard>
        </div>
      )}

      {/* ===== 商城设置 ===== */}
      {tab === 'settings' && (
        <DCard className="p-5 space-y-4 max-w-3xl">
          <div>
            <h2 className="text-base font-medium" style={{ color: T.text }}>商城设置</h2>
            <p className="text-xs mt-1" style={{ color: T.textSecondary }}>这里对应前台商城页展示的购买说明与收款人名称。</p>
          </div>
          {settingsForm && (
            <>
              <Field label="购买须知（展示在商城页顶部）">
                <DTextarea rows={4} value={settingsForm.notice} onChange={e => setSettingsForm({ ...settingsForm, notice: e.target.value })} placeholder="付款时请在备注里填写订单号……" />
              </Field>
              <Field label="收款人名称（pay_name）" hint="展示给买家的收款方称呼，可留空">
                <DInput value={settingsForm.pay_name} onChange={e => setSettingsForm({ ...settingsForm, pay_name: e.target.value })} />
              </Field>
              <div className="flex gap-2">
                <button onClick={saveSettings} disabled={busy === '/admin/forum/settings/save/'} className="px-4 py-2 rounded-lg text-sm font-medium" style={{ background: T.red, color: '#fff' }}>保存设置</button>
                <button onClick={() => { const s = data.settings || {}; setSettingsForm({ notice: s.notice || '', pay_name: s.pay_name || '' }); }} className="px-4 py-2 rounded-lg text-sm" style={{ background: T.input, color: T.textSecondary }}>重置</button>
              </div>
            </>
          )}
          <p className="text-[11px]" style={{ color: T.textMuted }}>支付通道暂时不在这里配置（按计划暂缓接入在线支付）；当前仍走人工核对后由「订单发货」填写内容。</p>
        </DCard>
      )}
    </div>
  );
}

// ===== Main App =====
export default function AdminApp() {
  const { auth, loading, login, logout } = useAuth();
  useAdminThemeHook(); // Subscribe to theme changes - triggers re-render
  const boot = getSiteBoot();
  const [page, setPage] = useState<string>(() => initialAdminPage());
  const [bgTimestamp, setBgTimestamp] = useState(Date.now());
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // 站点级管理：后台可切换管理目标站点（数据/内容/设置按站点隔离）
  const [sites, setSites] = useState<Array<{ id: string; domain: string; title: string; description?: string; template: string; default: boolean }>>([]);
  const [siteId, setSiteId] = useState<string>(() => localStorage.getItem('admin_site_id') || '');
  const [currentSiteId, setCurrentSiteId] = useState<string>('');

  const currentSite = sites.find(s => s.id === currentSiteId) || sites.find(s => s.id === siteId) || sites.find(s => s.default) || sites[0];
  const activeTemplate = (currentSite?.template || boot.template || 'blog').toLowerCase();
  const navGroups = ADMIN_NAV[activeTemplate] || ADMIN_NAV.blog;
  const allNavIds = navGroups.flatMap(g => g.items);
  const allowedKey = allNavIds.join(',');
  const safePage = allNavIds.includes(page) ? page : defaultPageForTemplate(activeTemplate);
  const meta = templateMeta(activeTemplate);
  const accent = (TEMPLATE_ACCENTS[activeTemplate] || TEMPLATE_ACCENTS.blog).red;
  const siteTitle = currentSite?.title || boot.title || '分子引擎';
  const siteDomain = currentSite?.domain || boot.domain || window.location.host;

  const handleNav = useCallback((p: string) => {
    setPage(p);
    setSidebarOpen(false);
    try {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${p}`);
    } catch { /* noop */ }
  }, []);

  useEffect(() => {
    (window as any).__adminNav = handleNav;
    return () => { delete (window as any).__adminNav; };
  }, [handleNav]);

  // 应用当前模板强调色
  useEffect(() => {
    setAdminTemplate(activeTemplate);
  }, [activeTemplate]);

  // 登录后拉取站点清单（站点切换器数据源）
  useEffect(() => {
    if (!auth?.ok) return;
    api('/admin/sites/list/')
      .then((d) => {
        if (!d?.success) return;
        const list = Array.isArray(d.sites) ? d.sites : [];
        setSites(list);
        setCurrentSiteId(d.current || list.find((s: any) => s.default)?.id || '');
        const stored = localStorage.getItem('admin_site_id') || '';
        // 已选站点不再存在时清掉，回落到当前域名站点
        if (stored && !list.some((s: any) => s.id === stored)) {
          localStorage.removeItem('admin_site_id');
          setSiteId('');
        }
      })
      .catch(() => {});
  }, [auth?.ok]);

  // 页面不在当前模板的管理范围时，自动回到该模板默认页
  useEffect(() => {
    if (!allNavIds.includes(page)) {
      const target = defaultPageForTemplate(activeTemplate);
      setPage(target);
      try {
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${target}`);
      } catch { /* noop */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTemplate, page, allowedKey]);

  // 支持浏览器前进/后退/手动改 hash
  useEffect(() => {
    const onHash = () => {
      const h = window.location.hash.replace(/^#\/?/, '').split('?')[0];
      if (h && allNavIds.includes(h)) setPage(h);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowedKey]);

  // 点击空白处关闭用户菜单
  useEffect(() => {
    if (!showUserMenu) return;
    const close = () => setShowUserMenu(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [showUserMenu]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: T.bg }}>
        <div className="text-center">
          <div
            className="h-8 w-8 mx-auto animate-spin rounded-full"
            style={{ border: `3px solid ${T.border}`, borderTopColor: T.red }}
          />
          <p className="mt-3 text-sm" style={{ color: T.textSecondary }}>加载中…</p>
        </div>
      </div>
    );
  }

  // 未登录直接在当前后台入口显示登录页，不再跳转 /login/：
  // 模板站点（如论坛）会接管 /login/，跳过去只会看到模板首页。
  if (!auth?.ok) return <LoginPage onLogin={login} />;

  // 已登录但不是管理员：不渲染任何后台页面，也不发任何 /admin/* 请求
  if (auth.is_admin !== true) {
    return <AdminForbiddenPage username={auth.username} roleLabel={auth.role_label} onLogout={logout} />;
  }

  const pages: Record<string, React.ReactNode> = {
    dashboard: <DashboardPage bgTimestamp={bgTimestamp} onBgUpdate={() => setBgTimestamp(Date.now())} />,
    posts: <PostsPage />,
    comments: <CommentsPage />,
    movies: <CollectionPage type="movies" label="电影" />,
    games: <CollectionPage type="games" label="游戏" />,
    projects: <CollectionPage type="projects" label="项目" />,
    links: <CollectionPage type="links" label="友情链接" />,
    products: <CollectionPage type="products" label="周边" />,
    diary: <DiaryPage />,
    media: <MediaPage />,
    tags: <TagsPage />,
    users: <UsersPage />,
    stats: <StatsPage />,
    forum: <ForumOpsPage />,
    backup: <BackupPage />,
    settings: <SettingsPage />,
    changelog: <ChangelogPage />,
    'nav-overview': <NavTemplateOverviewPage site={currentSite} />,
    'nav-manage': <NavManagePage />,
  };

  const pageTitle = NAV_DEFS[safePage]?.label || '仪表盘';
  const groupTitle = navGroups.find(g => g.items.includes(safePage))?.title || meta.name;

  const switchSite = (v: string) => {
    if (v) localStorage.setItem('admin_site_id', v); else localStorage.removeItem('admin_site_id');
    setSiteId(v);
    window.location.reload();
  };

  return (
    <div
      className="admin-shell"
      style={{
        ['--admin-accent' as any]: accent,
        ['--admin-accent-soft' as any]: `${accent}1f`,
        ['--admin-bg' as any]: T.bg,
        ['--admin-card' as any]: T.card,
        ['--admin-input' as any]: T.input,
        ['--admin-border' as any]: T.border,
        ['--admin-text' as any]: T.text,
        ['--admin-text-secondary' as any]: T.textSecondary,
        ['--admin-text-muted' as any]: T.textMuted,
      }}
    >
      {sidebarOpen && <div className="admin-sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}
      {/* Sidebar */}
      <aside className={`admin-sidebar ${sidebarOpen ? 'is-open' : ''}`} style={{ background: T.sidebar, borderRightColor: T.border }}>
        <div className="admin-brand">
          <div className="admin-brand-mark" style={{ background: accent }}>分</div>
          <div className="min-w-0">
            <div className="admin-brand-name" style={{ color: T.text }}>分子引擎</div>
            <div className="admin-brand-sub" style={{ color: T.textMuted }}>管理后台</div>
          </div>
        </div>

        {/* 当前站点卡片 + 站点切换器 */}
        <div className="admin-site-card" style={{ background: T.input, borderColor: T.border }}>
          <div className="admin-site-card-top">
            <span className="admin-template-dot" style={{ background: accent }} />
            <span className="admin-template-name" style={{ color: accent }}>{meta.name}</span>
            <span className="admin-template-code" style={{ color: T.textMuted }}>{activeTemplate}</span>
          </div>
          {sites.length > 1 ? (
            <select
              value={siteId}
              onChange={(e) => switchSite(e.target.value)}
              className="admin-site-select"
              style={{ background: T.card, color: T.text, borderColor: T.border }}
              title="切换要管理的站点（内容、媒体、设置按站点隔离）"
            >
              <option value="">当前域名站点：{siteTitle}</option>
              {sites.map(s => (
                <option key={s.id} value={s.id}>{s.title}（{s.template}）</option>
              ))}
            </select>
          ) : (
            <div className="admin-site-title" style={{ color: T.text }} title={siteTitle}>{siteTitle}</div>
          )}
          <div className="admin-site-domain" style={{ color: T.textMuted }} title={siteDomain}>{siteDomain}</div>
        </div>

        {/* Navigation：按模板裁剪 */}
        <nav className="admin-nav" aria-label="后台导航">
          {navGroups.map(group => (
            <div className="admin-nav-group" key={group.title}>
              <div className="admin-nav-group-title" style={{ color: T.textMuted }}>{group.title}</div>
              {group.items.map(id => {
                const item = NAV_DEFS[id];
                if (!item) return null;
                const active = safePage === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleNav(id)}
                    aria-current={active ? 'page' : undefined}
                    className={`admin-nav-item ${active ? 'is-active' : ''}`}
                    style={{
                      background: active ? `${accent}1f` : 'transparent',
                      color: active ? accent : T.textSecondary,
                    }}
                  >
                    <Icon path={item.path} size={17} color={active ? accent : T.textSecondary} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* 底部：打开站点 + 主题切换 */}
        <div className="admin-sidebar-foot" style={{ borderTopColor: T.border }}>
          <a href="/" target="_blank" rel="noreferrer" className="admin-side-link" style={{ color: T.textSecondary }}>
            <span>打开站点</span><span>↗</span>
          </a>
          <button
            type="button"
            onClick={cycleAdminTheme}
            className="admin-side-link"
            style={{ color: T.textSecondary }}
            title={_adminTheme === 'light' ? '日间模式' : _adminTheme === 'dark' ? '夜间模式' : '跟随系统'}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              {_adminTheme === 'dark' ? (
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              ) : _adminTheme === 'light' ? (
                <>
                  <circle cx="12" cy="12" r="5" />
                  <line x1="12" y1="1" x2="12" y2="3" /><line x1="12" y1="21" x2="12" y2="23" />
                  <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" /><line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                  <line x1="1" y1="12" x2="3" y2="12" /><line x1="21" y1="12" x2="23" y2="12" />
                  <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" /><line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
                </>
              ) : (
                <>
                  <circle cx="12" cy="12" r="4" />
                  <line x1="12" y1="2" x2="12" y2="4" /><line x1="12" y1="20" x2="12" y2="22" />
                  <line x1="2" y1="12" x2="4" y2="12" /><line x1="20" y1="12" x2="22" y2="12" />
                </>
              )}
            </svg>
            <span>{_adminTheme === 'light' ? '日间模式' : _adminTheme === 'dark' ? '夜间模式' : '跟随系统'}</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="admin-content-wrap">
        <header className="admin-topbar" style={{ background: T.topbar, borderBottomColor: T.border }}>
          <div className="admin-topbar-left">
            <button type="button" className="admin-menu-btn" onClick={() => setSidebarOpen(true)} aria-label="打开导航">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><line x1="3" y1="6" x2="21" y2="6" /><line x1="3" y1="12" x2="21" y2="12" /><line x1="3" y1="18" x2="21" y2="18" /></svg>
            </button>
            <div className="min-w-0">
              <div className="admin-crumb" style={{ color: T.textMuted }}>{meta.name} <span>/</span> {groupTitle}</div>
              <h1 className="admin-topbar-title" style={{ color: T.text }}>{pageTitle}</h1>
            </div>
          </div>
          <div className="admin-topbar-right">
            <a href="/" target="_blank" rel="noreferrer" className="admin-topbar-site" style={{ color: T.textSecondary, borderColor: T.border }} title={`打开站点 ${siteDomain}`}>
              <span className="admin-online-dot" style={{ background: accent }} />
              <span className="admin-topbar-site-name">{siteTitle}</span>
              <span>↗</span>
            </a>
            <div className="flex items-center gap-3 relative">
              <span className="admin-topbar-user" style={{ color: T.textSecondary }}>{auth.username}</span>
              <button
                type="button"
                className="admin-avatar"
                style={{ background: accent, color: '#fff' }}
                onClick={(e) => { e.stopPropagation(); setShowUserMenu(!showUserMenu); }}
                aria-label="账户菜单"
              >
                {auth.username[0]?.toUpperCase()}
              </button>
              {showUserMenu && (
                <div className="admin-user-menu" style={{ background: T.card, borderColor: T.border }}>
                  <div className="admin-user-menu-head" style={{ borderBottomColor: T.border }}>
                    <p className="text-sm font-medium" style={{ color: T.text }}>{auth.username}</p>
                    <p className="text-xs mt-0.5" style={{ color: T.textMuted }}>{meta.name} · 管理员</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => { logout(); setShowUserMenu(false); }}
                    className="admin-user-menu-item"
                    style={{ color: T.textSecondary }}
                  >
                    退出登录
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page Content */}
        <main className="admin-main">
          {pages[safePage] || <DashboardPage bgTimestamp={bgTimestamp} onBgUpdate={() => setBgTimestamp(Date.now())} />}
        </main>
      </div>
    </div>
  );
}

function initialAdminPage(): string {
  const tpl = (getSiteBoot().template || 'blog').toLowerCase();
  const groups = ADMIN_NAV[tpl] || ADMIN_NAV.blog;
  const allowed = groups.flatMap(g => g.items);
  const hash = (typeof window !== 'undefined' ? window.location.hash : '').replace(/^#\/?/, '').split('?')[0];
  if (hash && allowed.includes(hash)) return hash;
  return defaultPageForTemplate(tpl);
}
