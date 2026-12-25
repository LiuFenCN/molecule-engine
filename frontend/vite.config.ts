import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    // 每次构建前清空 dist，避免旧 hash 产物无限堆积（曾累积到 49MB）
    emptyOutDir: true,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        // 按依赖拆包：首屏只下载必需 chunk，图表/高亮/动画按需加载
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return
          // ⚠️ three 必须单独成块：它只被博客星系首页用（懒加载）。
          // 若落进兜底的 vendor 块，导航站首屏也会被拖着下载 ~600KB 的 three。
          if (id.includes('node_modules/three')) return 'three'
          if (id.includes('recharts') || id.includes('d3-') || id.includes('victory-vendor')) return 'charts'
          if (id.includes('highlight.js')) return 'highlight'
          if (id.includes('framer-motion') || id.includes('motion-dom') || id.includes('motion-utils')) return 'motion'
          if (id.includes('react-router')) return 'router'
          if (id.includes('@base-ui')) return 'ui-base'
          if (id.includes('lucide')) return 'icons'
          if (id.includes('sonner')) return 'toast'
          if (id.includes('react-dom') || id.includes('/react/') || id.includes('scheduler')) return 'react-core'
          return 'vendor'
        }
      }
    }
  },
  server: {
    port: 5174,
    host: '127.0.0.1',
    proxy: {
      '/api': {
        // Rust 后端（backend-rs，Axum）。如需回退 Node，改回 3000
        target: 'http://127.0.0.1:3002',
        changeOrigin: true,
        secure: false,
      },
      '/uploads': {
        target: 'http://127.0.0.1:3002',
        changeOrigin: true,
        secure: false,
      },
      '/index': {
        target: 'http://127.0.0.1:3002',
        changeOrigin: true,
        secure: false
      },
      '/navcathi': {
        target: 'http://127.0.0.1:3002',
        changeOrigin: true,
        secure: false
      },
      '/gallery-uploads': {
        target: 'http://127.0.0.1:3002',
        changeOrigin: true,
        secure: false
      },
      '/gallery-img': {
        target: 'http://127.0.0.1:3002',
        changeOrigin: true,
        secure: false
      },
      '/collection-images': {
        target: 'http://127.0.0.1:3002',
        changeOrigin: true,
        secure: false
      }
    }
  }
})
