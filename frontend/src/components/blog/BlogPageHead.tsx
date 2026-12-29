import type { ReactNode } from 'react';
import { useCathiBlogTheme } from '@/components/blog/CathiBlogThemeContext';
import { getBlogPersona } from '@/theme/blogPersona';

interface BlogPageHeadProps {
  kicker: string;
  title: string;
  description?: ReactNode;
  aside?: ReactNode;
}

const COZY_KICKERS: Record<string, string> = {
  'ARCHIVE / 02 · ALL ENTRIES': '手账索引 · 全部文章',
  'TAG INDEX / 标签索引': '手账索引 · 标签',
  'ABOUT / 关于我和这个博客': '关于我 · 还有这个小站',
  'DIARY / 日常记录': '日常记录 · 小日子',
  'GALLERY / 影像档案': '影像档案 · 生活切片',
  'SEARCH / 全站检索': '翻翻手账 · 全站检索',
  'COLLECTION / MOVIES': '收藏 · 电影',
  'COLLECTION / GAMES': '收藏 · 游戏',
  'COLLECTION / PROJECTS': '项目 · 做过的事',
  'COLLECTION / LINKS': '链接 · 常去的地方',
  'COLLECTION / PRODUCTS': '周边 · 好物',
};

function formatKicker(raw: string, personaId: string) {
  if (personaId !== 'cozy') return raw;
  if (COZY_KICKERS[raw]) return COZY_KICKERS[raw];
  if (raw.startsWith('TAG / #')) return raw.replace('TAG / ', '标签 · ');
  const parts = raw.split(' / ');
  return parts.length === 2 ? parts[1] : raw;
}

/** 博客内页统一抬头：档案编号 / 标题 / 说明 + 右侧操作位 */
export function BlogPageHead({ kicker, title, description, aside }: BlogPageHeadProps) {
  const { ui } = useCathiBlogTheme();
  const persona = getBlogPersona(ui.theme);
  return (
    <header className="app-blog-page-head">
      <div className="app-blog-page-head-main">
        <p className="cathi-caption app-blog-kicker">
          <span className="app-blog-signal" aria-hidden="true" />
          {formatKicker(kicker, persona.id)}
        </p>
        <h1 className="cathi-display app-blog-page-title">{title}</h1>
        {description ? <p className="cathi-body-lg app-blog-page-desc">{description}</p> : null}
      </div>
      {aside ? <div className="app-blog-page-head-aside">{aside}</div> : null}
    </header>
  );
}
