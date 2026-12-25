import axios from 'axios';
import type {
  Post,
  Module,
  CollectionItem,
  GalleryAlbum,
  GalleryImage,
  Comment,
  DiaryEntry,
  Tag,
  SiteStats,
  SearchResult,
  CollectionType,
  User,
} from '@/types';

const api = axios.create({
  baseURL: (import.meta as any).env?.VITE_API_URL || '',
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

// 双提交 CSRF：不安全方法附带 X-CSRF-Token 头，值与登录下发的 csrf_token Cookie 一致
function getCookie(name: string): string | null {
  const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : null;
}

api.interceptors.request.use((config) => {
  // 站点级管理：后台请求携带当前选中的站点 id（后台切换器写入 localStorage）。
  if ((config.url || '').startsWith('/admin/')) {
    const siteId = typeof localStorage !== 'undefined' ? localStorage.getItem('admin_site_id') : '';
    if (siteId) config.headers.set('X-Site-Id', siteId);
  }
  const method = (config.method || 'get').toUpperCase();
  if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(method)) {
    const csrf = getCookie('csrf_token');
    if (csrf) {
      config.headers.set('X-CSRF-Token', csrf);
    }
  }
  return config;
});

// Auth
export async function login(username: string, password: string) {
  const res = await api.post('/api/auth/login', { username, password });
  return res.data;
}

export async function logout() {
  const res = await api.post('/api/auth/logout');
  return res.data;
}

export async function register(data: {
  username: string;
  password: string;
  invite_code: string;
}) {
  const res = await api.post('/register/', data);
  return res.data;
}

// Posts
export async function getPosts(): Promise<Post[]> {
  const res = await api.get('/articles/');
  return res.data;
}

export async function getPost(slug: string): Promise<Post> {
  const res = await api.get(`/article/${slug}/`);
  return res.data;
}

// Gallery
export async function getGalleryAlbums(): Promise<GalleryAlbum[]> {
  const res = await api.get('/api/gallery/albums');
  return res.data.albums || [];
}

export async function getGalleryImages(
  album?: string,
  offset = 0,
  limit = 30
): Promise<{ images: GalleryImage[]; total: number }> {
  const params = new URLSearchParams({
    offset: String(offset),
    limit: String(limit),
  });
  if (album) params.append('album', album);
  const res = await api.get(`/api/gallery/images?${params}`);
  return res.data;
}

// Collections
export async function getCollection(
  type: CollectionType
): Promise<CollectionItem[]> {
  const res = await api.get(`/${type}/`);
  return res.data;
}

// Comments
export async function getComments(postId: string): Promise<Comment[]> {
  const res = await api.get(`/api/comments/list?post_id=${postId}`);
  return res.data.comments || [];
}

export async function addComment(data: {
  post_id: string;
  author: string;
  email: string;
  content: string;
  website?: string;
}): Promise<Comment> {
  const res = await api.post('/api/comments/add', data);
  return res.data;
}

// Search
export async function search(query: string): Promise<SearchResult[]> {
  const res = await api.get(
    `/api/search?q=${encodeURIComponent(query)}`
  );
  return res.data.results || [];
}

// Tags
export async function getTags(): Promise<Tag[]> {
  const res = await api.get('/api/tags');
  return res.data.tags || [];
}

// Stats
export async function getStats(): Promise<SiteStats> {
  const res = await api.get('/api/stats');
  return res.data;
}

// Navigation modules
export async function getModules(): Promise<Module[]> {
  const res = await api.get('/api/modules');
  return res.data.modules || [];
}

// Diary
export async function getDiaryEntries(): Promise<DiaryEntry[]> {
  const res = await api.get('/api/diary');
  return res.data.entries || [];
}

// Admin APIs
export const adminApi = {
  // Posts
  async getPosts(): Promise<Post[]> {
    const res = await api.get('/admin/posts/list/');
    return res.data.items || res.data || [];
  },

  async savePost(data: {
    title: string;
    content: string;
    slug?: string;
    tags?: string[];
    excerpt?: string;
  }) {
    const res = await api.post('/admin/posts/save/', data);
    return res.data;
  },

  async deletePost(slug: string) {
    const res = await api.post('/admin/posts/delete/', { slug });
    return res.data;
  },

  // Comments
  async getComments(): Promise<Comment[]> {
    const res = await api.get('/admin/comments/list/');
    return res.data;
  },

  async approveComment(id: string) {
    const res = await api.post('/admin/comments/approve/', { id });
    return res.data;
  },

  async deleteComment(id: string) {
    const res = await api.post('/admin/comments/delete/', { id });
    return res.data;
  },

  // Collections
  async getCollection(type: CollectionType): Promise<CollectionItem[]> {
    const res = await api.get(`/admin/${type}/list/`);
    return res.data;
  },

  async saveCollectionItem(type: CollectionType, data: Partial<CollectionItem>) {
    const res = await api.post(`/admin/${type}/save/`, data);
    return res.data;
  },

  async deleteCollectionItem(type: CollectionType, id: string) {
    const res = await api.post(`/admin/${type}/delete/`, { id });
    return res.data;
  },

  // Gallery
  async getAlbums(): Promise<GalleryAlbum[]> {
    const res = await api.get('/admin/gallery/albums');
    return res.data.albums || [];
  },

  async getAlbumImages(album: string): Promise<GalleryImage[]> {
    const res = await api.get(`/admin/gallery/album/${album}`);
    return res.data.images || [];
  },

  async deleteImage(album: string, filename: string) {
    const res = await api.post('/admin/gallery/delete', { album, filename });
    return res.data;
  },

  // Tags
  async getTags(): Promise<Tag[]> {
    const res = await api.get('/admin/tags/list/');
    return res.data;
  },

  async deleteTag(name: string) {
    const res = await api.post('/admin/tags/delete/', { name });
    return res.data;
  },

  // Modules
  async getModules(): Promise<Module[]> {
    const res = await api.get('/admin/modules/list/');
    return res.data;
  },

  async saveModule(data: Partial<Module>) {
    const res = await api.post('/admin/modules/save/', data);
    return res.data;
  },

  async deleteModule(id: string) {
    const res = await api.post('/admin/modules/delete/', { id });
    return res.data;
  },

  // Users
  async getUsers(): Promise<User[]> {
    const res = await api.get('/admin/users/list/');
    return res.data;
  },

  async deleteUser(id: string) {
    const res = await api.post('/admin/users/delete/', { id });
    return res.data;
  },

  async resetPassword(id: string, password: string) {
    const res = await api.post('/admin/users/reset-password/', {
      id,
      password,
    });
    return res.data;
  },

  // Stats
  async getStats(): Promise<SiteStats> {
    const res = await api.get('/admin/stats/list/');
    return res.data;
  },

  // Settings
  async getSettings(): Promise<Record<string, string>> {
    const res = await api.get('/admin/settings/list/');
    return res.data;
  },

  async saveSettings(data: Record<string, string>) {
    const res = await api.post('/admin/settings/save/', data);
    return res.data;
  },

  // Backup
  async getBackups(): Promise<string[]> {
    const res = await api.get('/admin/backup/list/');
    return res.data.backups || [];
  },

  async createBackup() {
    const res = await api.post('/admin/backup/create/');
    return res.data;
  },

  async deleteBackup(name: string) {
    const res = await api.post('/admin/backup/delete/', { name });
    return res.data;
  },

  // Diary
  async getDiaryEntries(): Promise<DiaryEntry[]> {
    const res = await api.get('/admin/diary/list/');
    return res.data;
  },

  async saveDiaryEntry(data: Partial<DiaryEntry>) {
    const res = await api.post('/admin/diary/save/', data);
    return res.data;
  },

  async deleteDiaryEntry(id: string) {
    const res = await api.post('/admin/diary/delete/', { id });
    return res.data;
  },
};

export default api;
