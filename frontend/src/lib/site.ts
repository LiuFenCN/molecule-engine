export interface SiteBoot {
  id: string;
  title: string;
  description: string;
  domain: string;
  url: string;
  author: string;
  language: string;
  template: string;
  default?: boolean;
}

declare global {
  interface Window {
    __SITE__?: SiteBoot;
  }
}

/**
 * 当前站点信息，由服务端在返回 index.html 时注入（window.__SITE__）。
 * 前端不再通过域名判断站点类型，一切以 site.template 为准。
 * 仅 Vite 本地开发（直接打开 5173/3017 未经过后端）时走回退值。
 */
export function getSiteBoot(): SiteBoot {
  if (typeof window !== 'undefined' && window.__SITE__) return window.__SITE__;
  const isLocal =
    typeof window !== 'undefined' &&
    ['localhost', '127.0.0.1'].includes(window.location.hostname.toLowerCase());
  return {
    id: 'default',
    title: '分子引擎',
    description: '',
    domain: '',
    url: '',
    author: '',
    language: 'zh-CN',
    // 本地 Vite 开发默认按博客模板预览（与旧行为一致）
    template: isLocal ? 'blog' : 'nav',
  };
}

/** 站点模板名（小写），如 blog / nav。 */
export function siteTemplate(): string {
  return (getSiteBoot().template || 'blog').toLowerCase();
}

/** 当前是否博客模板站点。 */
export function isBlogTemplate(): boolean {
  return siteTemplate() === 'blog';
}