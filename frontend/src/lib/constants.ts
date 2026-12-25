export const SITE_NAME = 'YinQin Blog';
export const SITE_DESCRIPTION = 'A modern blog built with Next.js and Rust';
export const POSTS_PER_PAGE = 12;
export const COMMENTS_PER_PAGE = 20;
export const GALLERY_IMAGES_PER_PAGE = 30;

export const COLLECTION_TYPES = [
  { value: 'movies', label: '电影', icon: '🎬' },
  { value: 'games', label: '游戏', icon: '🎮' },
  { value: 'projects', label: '项目', icon: '🚀' },
  { value: 'links', label: '链接', icon: '🔗' },
  { value: 'products', label: '周边', icon: '🛍️' },
] as const;

export const NAV_ITEMS = [
  { label: '首页', url: '/' },
  { label: '文章', url: '/articles/' },
  { label: '导航', url: '/nav/' },
  { label: '相册', url: '/blog/gallery' },
  { label: '电影', url: '/movies/' },
  { label: '游戏', url: '/games/' },
  { label: '项目', url: '/projects/' },
  { label: '链接', url: '/links/' },
  { label: '周边', url: '/products/' },
  { label: '日记', url: '/diary/' },
  { label: '归档', url: '/archive/' },
  { label: '时间线', url: '/timeline/' },
];

export const MOOD_EMOJIS: Record<string, string> = {
  happy: '😊',
  sad: '😢',
  angry: '😠',
  excited: '🤩',
  calm: '😌',
  tired: '😴',
  thinking: '🤔',
  love: '❤️',
};
