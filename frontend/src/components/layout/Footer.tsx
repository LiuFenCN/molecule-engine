import { Link } from 'react-router-dom';
import { Rss } from 'lucide-react';

export function Footer() {
  const currentYear = new Date().getFullYear();

  return (
    <footer className="border-t bg-muted/30">
      <div className="mx-auto max-w-7xl px-4 py-12">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-3">
          <div>
            <Link to="/" className="text-xl font-bold text-gradient">
              YinQin Blog
            </Link>
            <p className="mt-2 text-sm text-muted-foreground">
              记录生活，探索技术，分享灵感。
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
              Powered by React + Rust
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              &copy; {currentYear} YinQin Blog. All rights reserved.
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              闽ICP备023019911号-1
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
