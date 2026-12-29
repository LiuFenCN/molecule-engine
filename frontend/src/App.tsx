import { Routes, Route, Navigate } from 'react-router-dom';
import { lazy, Suspense } from 'react';
import { Toaster } from '@/components/ui/sonner';
import { getSiteBoot } from '@/lib/site';
import { readBlogStyle } from '@/theme/cathiV4';

// ★ 2026-10-05 第七轮：全部页面改为懒加载。
//
// 根因（用户反馈「首次访问页面太慢」）：此前除 AdminApp 外全部页面都是
// **静态 import**，于是 17 个博客页面 + 它们拖进来的依赖
// （highlight.js 969KB、motion 111KB、charts 295KB、icons…）全部进入
// 首屏依赖图，index.html 里直接生成 7 条 <link rel="modulepreload">。
// 导航站（template = nav）根本用不到这些，却要为它们付出
// 「解析 + 下载 + 执行」的全部成本，白屏/ spinner 全延长。
//
// 现在全站懒加载：首屏只下载 react-core + router + index 主chunk，
// 访问到哪个页面才拉哪个 chunk。导航站首屏 JS 从 ~700KB 降到 ~350KB。
const PublicLayout = lazy(() => import('@/components/layout/PublicLayout'));

// 后台管理整块（含 recharts 图表库，约 295KB）只在 /login 与 /admin/* 需要。
const AdminApp = lazy(() => import('@/AdminApp'));

// ⚠️ Nav 保持**静态**导入：它是导航模板（template = nav）的落地页，
// 懒加载会多一次 chunk 往返，且Suspense fallback（「加载中…」，minHeight 60vh）
// 会在首屏闪一下白块 —— 正好和「首次访问太慢」的用户反馈相反。
// Nav 自身的重依赖（设置面板/壁纸中心）早已 lazy，不影响首屏。
import Nav from '@/pages/Nav';

const Home = lazy(() => import('@/pages/Home'));
// 原星系首页：2026-12-09 起不再担任博客根首页，保留在 /galaxy 供回看。
// 单独懒加载成块，three 只在这里被引入，导航站不会下载。
const GalaxyHome = lazy(() => import('@/components/galaxy/GalaxyHome'));
// 星球露营（博客模板的根首页，2026-12-09 上线）：二次元 NPR 风格，物件即入口。
// /camp 作为别名保留。three 已在独立 chunk 里，导航站首屏不受影响。
const CampHome = lazy(() => import('@/components/camp/CampHome'));
const Articles = lazy(() => import('@/pages/Articles'));
const ArticleDetail = lazy(() => import('@/pages/ArticleDetail'));
const Search = lazy(() => import('@/pages/Search'));
const Gallery = lazy(() => import('@/pages/Gallery'));
const Diary = lazy(() => import('@/pages/Diary'));
const Tags = lazy(() => import('@/pages/Tags'));
const About = lazy(() => import('@/pages/About'));
const Movies = lazy(() => import('@/pages/Movies'));
const Games = lazy(() => import('@/pages/Games'));
const Projects = lazy(() => import('@/pages/Projects'));
const Links = lazy(() => import('@/pages/Links'));
const Products = lazy(() => import('@/pages/Products'));
const Register = lazy(() => import('@/pages/Register'));
const NotFound = lazy(() => import('@/pages/NotFound'));

// 多站点部署：同一个前端产物由服务端按 Host 注入 window.__SITE__（见 src/lib/site.ts），
// 根路径落地页只看 site.template（模板预设：blog → 博客首页；其他如 nav → 导航页），
// 前端不再认识任何域名。

export default function App() {
  // 注意：不能用 hook（App 之外没有组件层），直接在渲染期读取即可。
  // 模板为 blog 时根路径直接渲染博客首页（而不是 Navigate 跳到 /blog），
  // 否则地址栏会多出一层 /blog，URL 变成 <域名>/blog，不够干净。
  const isBlog = (getSiteBoot().template || 'blog').toLowerCase() === 'blog';

  return (
    <>
      <Suspense fallback={<RouteFallback />}>
      <Routes>
        {/* 相册旧链接兼容重定向（之前 Footer/constants 误写为 /gallery） */}
        <Route path="/gallery" element={<Navigate to="/blog/gallery" replace />} />
        <Route path="/gallery/" element={<Navigate to="/blog/gallery" replace />} />

        {/* 导航页 */}
        <Route path="/nav" element={<Nav />} />

        {/* 星球露营页：/camp 与 /camp/ 都接受（根路径 "/" 见下方域名分流） */}
        <Route path="/camp" element={<CampHome />} />
        <Route path="/camp/" element={<CampHome />} />

        {/* 原星系首页保留为 /galaxy，方便回看旧版 */}
        <Route path="/galaxy" element={<GalaxyHome />} />
        <Route path="/galaxy/" element={<GalaxyHome />} />

        {/* 博客页面 */}
        <Route path="/blog">
          <Route element={<PublicLayout />}>
            <Route index element={<Home />} />
            <Route path="articles" element={<Articles />} />
            <Route path="article/:slug" element={<ArticleDetail />} />
            <Route path="search" element={<Search />} />
            <Route path="gallery" element={<Gallery />} />
            <Route path="diary" element={<Diary />} />
            <Route path="tags" element={<Tags />} />
            <Route path="tags/:tag" element={<Tags />} />
            <Route path="about" element={<About />} />
            <Route path="movies" element={<Movies />} />
            <Route path="games" element={<Games />} />
            <Route path="projects" element={<Projects />} />
            <Route path="links" element={<Links />} />
            <Route path="products" element={<Products />} />
          </Route>
        </Route>

        {/* 登录和注册 */}
        <Route path="/login" element={<AdminApp />} />
        <Route path="/login/" element={<AdminApp />} />
        <Route path="/register" element={<Register />} />

        {/* 后台管理 */}
        <Route path="/admin/*" element={<AdminApp />} />

        {/* blog 模板的根路径按「首页风格」分流：
            classic = 档案版（Cat Island UI v4 经典首页，套 CathiBlogLayout）；
            camp    = 星球 3D（100vh 沉浸式露营场景，自带 HUD，不套 Header/Footer）。
            两种风格可在经典页头的「风格」下拉切换，也可用 ?style=classic|camp 直达。 */}
        {isBlog ? (
          <Route path="/" element={<BlogRootRoute />}>
            <Route index element={<Home />} />
          </Route>
        ) : (
          <Route path="/" element={<Nav />} />
        )}

        {/* 未知路径 404 兜底（后端已把未知路径回落到 SPA，这里负责友好提示） */}
        <Route path="*" element={<NotFound />} />
      </Routes>
      </Suspense>
      <Toaster />
    </>
  );
}

function BlogRootRoute() {
  return readBlogStyle() === 'camp' ? <CampHome /> : <PublicLayout />;
}

function RouteFallback() {
  // ★ 第七轮：懒加载后这个 fallback 会真的在页面上出现。
  // 原样式 minHeight:60vh + 纯文字「加载中…」在深色壁papers上是
  // 一块突兀的空白，且没有加载动效，看起来像「卡住了」。
  // 换成居中的 spinner + 淡入，视觉上更像「正在加载」而不是「白屏」。
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '60vh',
      }}
    >
      <div
        style={{
          width: 26,
          height: 26,
          borderRadius: '50%',
          border: '2.5px solid rgba(127,127,127,0.22)',
          borderTopColor: 'rgba(127,127,127,0.75)',
          animation: 'route-fallback-spin 0.8s linear infinite',
        }}
      />
      <style>{'@keyframes route-fallback-spin { to { transform: rotate(360deg); } }'}</style>
    </div>
  );
}
