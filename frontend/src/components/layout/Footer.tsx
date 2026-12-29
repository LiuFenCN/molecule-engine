import { Link } from 'react-router-dom';
import { Rss } from 'lucide-react';
import { getSiteBoot } from '@/lib/site';

export function Footer() {
  const currentYear = new Date().getFullYear();
  const site = getSiteBoot();

  return (
    <footer className="border-t bg-muted/30">
      <div className="mx-auto max-w-7xl px-4 py-12">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-3">
          <div>
            <Link to="/" className="text-xl font-bold text-gradient">
              {site.title}
            </Link>
            <p className="mt-2 text-sm text-muted-foreground">
              {site.description || '由分子引擎驱动。'}
            </p>
          </div>

          <div>
            <h3 className="mb-3 text-sm font-semibold">快捷链接</h3>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <Link
                to="/blog/articles"
                className="text-muted-foreground hover:text-foreground transition-colors"
              >
                文章
              </Link>
              <Link
                to="/blog/gallery"
                className="text-muted-foreground hover:text-foreground transition-colors"
              >
                相册
              </Link>
              <Link
                to="/movies"
                className="text-muted-foreground hover:text-foreground transition-colors"
              >
                电影
              </Link>
              <Link
                to="/games"
                className="text-muted-foreground hover:text-foreground transition-colors"
              >
                游戏
              </Link>
              <Link
                to="/blog/diary"
                className="text-muted-foreground hover:text-foreground transition-colors"
              >
                日记
              </Link>
              <Link
                to="/blog/about"
                className="text-muted-foreground hover:text-foreground transition-colors"
              >
                关于
              </Link>
              <Link
                to="/blog/links"
                className="text-muted-foreground hover:text-foreground transition-colors"
              >
                链接
              </Link>
            </div>
          </div>

          <div>
            <h3 className="mb-3 text-sm font-semibold">关于</h3>
            <p className="text-sm text-muted-foreground">
              Powered by Molecule Engine
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              &copy; {currentYear} {site.title}. All rights reserved.
            </p>
            {site.author && (
              <p className="mt-1 text-xs text-muted-foreground">作者：{site.author}</p>
            )}
            <p className="mt-1 text-xs text-muted-foreground">
              引擎作者：LiuFenCN（六六） ·{' '}
              <a
                href="https://github.com/LiuFenCN/molecule-engine"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-foreground underline underline-offset-2"
              >
                github.com/LiuFenCN/molecule-engine
              </a>{' '}
              · <a href="mailto:792818521@qq.com" className="hover:text-foreground underline underline-offset-2">792818521@qq.com</a>
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              LiuFenCN NonCommercial Attribution License 1.0
            </p>
            <a
              href="/rss.xml"
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-orange-500 transition-colors"
            >
              <Rss className="w-4 h-4" />
              RSS 订阅
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
}
