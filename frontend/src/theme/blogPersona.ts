export type BlogPersonaId = 'cozy' | 'aqua' | 'lumen' | 'crisp' | 'rhine';

export interface BlogPersonaCopy {
  name: string;
  utilityLeft: string;
  brandSub: string;
  searchLabel: string;
  heroGhost: string;
  heroKicker: string;
  asideLabel: string;
  asideStatus: string;
  featureLabel: string;
  fallbackExcerpt: string;
  readLabel: string;
  latestKicker: string;
  latestTitle: string;
  footerCol1: string;
  footerCol2: string;
  footerAuthorPrefix: string;
  ribbonText: string;
  footerRights: string;
  footerIdLabel: string;
  channelHint: string;
}

export interface BlogPersona {
  id: BlogPersonaId;
  designName: string;
  copy: BlogPersonaCopy;
}

const PERSONAS: Record<BlogPersonaId, BlogPersona> = {
  cozy: {
    id: 'cozy',
    designName: '奶油手账',
    copy: {
      name: '奶油手账',
      utilityLeft: '今天也要好好记录',
      brandSub: '一本慢慢写的小手账',
      searchLabel: '翻翻手账…',
      heroGhost: 'NOTEBOOK',
      heroKicker: '今日手账 · {year}',
      asideLabel: '手账小结',
      asideStatus: '慢慢记录',
      featureLabel: '今日推荐',
      fallbackExcerpt: '这一页还没写摘要，翻开慢慢读吧。',
      readLabel: '翻到正文',
      latestKicker: '最近写下的',
      latestTitle: '最新手记',
      footerCol1: '手账目录',
      footerCol2: '关于小站',
      footerAuthorPrefix: '记录人',
      ribbonText: '手账 · 日常 · 小确幸',
      footerRights: '慢慢写，慢慢生活',
      footerIdLabel: '手账编号',
      channelHint: '翻开看看',
    },
  },
  aqua: {
    id: 'aqua',
    designName: '清透',
    copy: {
      name: '清透',
      utilityLeft: 'THOUGHTS & NOTES',
      brandSub: '一些想法与记录',
      searchLabel: '搜索',
      heroGhost: 'JOURNAL',
      heroKicker: 'Editorial · {year}',
      asideLabel: '站点概览',
      asideStatus: 'LIVE',
      featureLabel: '本期主推',
      fallbackExcerpt: '轻点打开，继续阅读这篇文章。',
      readLabel: '继续阅读',
      latestKicker: 'Recently published',
      latestTitle: '最新文章',
      footerCol1: '浏览',
      footerCol2: '关于',
      footerAuthorPrefix: 'Written by',
      ribbonText: 'JOURNAL',
      footerRights: 'ALL RIGHTS RESERVED',
      footerIdLabel: 'JOURNAL',
      channelHint: '打开',
    },
  },
  lumen: {
    id: 'lumen',
    designName: '明快',
    copy: {
      name: '明快',
      utilityLeft: '灵感 · 记录 · 分享',
      brandSub: '记录灵感与日常',
      searchLabel: '搜索一下',
      heroGhost: 'IDEAS',
      heroKicker: '灵感与记录 · {year}',
      asideLabel: '站点速览',
      asideStatus: '实时',
      featureLabel: '本周精选',
      fallbackExcerpt: '打开文章，看看这次的新想法。',
      readLabel: '查看详情',
      latestKicker: 'LATEST',
      latestTitle: '最近更新',
      footerCol1: '快速找到',
      footerCol2: '本站信息',
      footerAuthorPrefix: '作者',
      ribbonText: 'IDEAS',
      footerRights: '用灵感记录每一天',
      footerIdLabel: '站点编号',
      channelHint: '探索',
    },
  },
  crisp: {
    id: 'crisp',
    designName: '利落',
    copy: {
      name: '利落',
      utilityLeft: 'PERSONAL SITE',
      brandSub: '文章 · 笔记 · 项目',
      searchLabel: '搜索',
      heroGhost: 'INDEX',
      heroKicker: 'PERSONAL BLOG · {year}',
      asideLabel: '站点信息',
      asideStatus: '已同步',
      featureLabel: '重点文章',
      fallbackExcerpt: '打开文章查看完整内容。',
      readLabel: '打开文章',
      latestKicker: 'LATEST',
      latestTitle: '最新内容',
      footerCol1: '快速链接',
      footerCol2: '站点信息',
      footerAuthorPrefix: '作者',
      ribbonText: 'NOTES',
      footerRights: 'ALL RIGHTS RESERVED',
      footerIdLabel: 'SITE ID',
      channelHint: '前往',
    },
  },
  rhine: {
    id: 'rhine',
    designName: '莱茵档案',
    copy: {
      name: '莱茵',
      utilityLeft: 'MOLECULE ENGINE // PERSONAL ARCHIVE',
      brandSub: 'FIELD NOTES & ARCHIVE · 个人博客',
      searchLabel: '搜索档案…',
      heroGhost: 'ARCHIVE',
      heroKicker: 'PERSONAL ARCHIVE / 个人博客 · {year}',
      asideLabel: 'ARCHIVE INDEX',
      asideStatus: 'SYS.ONLINE',
      featureLabel: 'FEATURED / 01',
      fallbackExcerpt: '档案编号 {slug} · 打开全文继续阅读。',
      readLabel: '阅读档案',
      latestKicker: 'LATEST ENTRIES / 01',
      latestTitle: '最新文章',
      footerCol1: 'QUICK LINKS / 快捷链接',
      footerCol2: 'SYSTEM / 系统',
      footerAuthorPrefix: 'AUTHOR',
      ribbonText: 'MOLECULE ARCHIVE',
      footerRights: 'ALL RIGHTS RESERVED',
      footerIdLabel: 'ARCHIVE ID',
      channelHint: '',
    },
  },
};

export function getBlogPersona(theme?: string | null): BlogPersona {
  if (theme && theme in PERSONAS) return PERSONAS[theme as BlogPersonaId];
  return PERSONAS.rhine;
}

export function personaCopy(persona: BlogPersona, year: number | string, slug = '') {
  return {
    ...persona.copy,
    heroKicker: persona.copy.heroKicker.replace('{year}', String(year)),
    fallbackExcerpt: persona.copy.fallbackExcerpt.replace('{slug}', slug.toUpperCase()),
  };
}
