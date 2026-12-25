export interface Post {
  title: string;
  excerpt: string;
  date: string;
  author: string;
  url: string;
  slug: string;
  tags?: string[];
  content?: string;
  views?: number;
  cover?: string;
  toc?: TocItem[];
}

export interface TocItem {
  level: number;
  text: string;
  slug: string;
}

export interface Module {
  id: string;
  name: string;
  description: string;
  icon: string;
  enabled: boolean;
  slug: string;
  template: string;
  show_in_nav: boolean;
  nav_label: string;
  nav_order: number;
}

export interface CollectionItem {
  id: string;
  title: string;
  description: string;
  url: string;
  cover: string;
  category: string;
  tags: string[];
  rating?: number;
  extra: Record<string, string>;
  is_public: boolean;
  order: number;
  created_at: number;
  updated_at: number;
}

export interface GalleryAlbum {
  slug: string;
  name: string;
  description: string;
  image_count: number;
  count: number;
  created_at: number;
}

export interface GalleryImage {
  url: string;
  game: string;
  width: number;
  height: number;
  modified: number;
  index: number;
}

export interface Comment {
  id: string;
  post_id: string;
  post_title: string;
  author: string;
  email: string;
  website: string;
  content: string;
  created_at: number;
  is_approved: boolean;
}

export interface DiaryEntry {
  id: string;
  date: string;
  title: string;
  content: string;
  mood: string;
  is_public: boolean;
}

export interface User {
  id: string;
  username: string;
  display_name: string;
  email: string;
  role: string;
  bio?: string;
  avatar?: string;
  created_at: number;
}

export interface Tag {
  name: string;
  count: number;
}

export interface SiteStats {
  total_posts: number;
  total_views: number;
  total_comments: number;
  total_users: number;
}

export interface SearchResult {
  title: string;
  url: string;
  excerpt: string;
  date: string;
}

export type CollectionType = 'movies' | 'games' | 'projects' | 'links' | 'products';

export interface NavItem {
  label: string;
  url: string;
  icon?: string;
  children?: NavItem[];
}
