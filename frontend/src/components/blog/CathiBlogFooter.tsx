import { Link } from 'react-router-dom';
import { CathiIcon } from '@/components/blog/CathiIcon';
import { getSiteBoot } from '@/lib/site';
import { useCathiBlogTheme } from '@/components/blog/CathiBlogThemeContext';
import { getBlogPersona } from '@/theme/blogPersona';

const QUICK_LINKS = [
  { label: '全部文章', to: '/blog/articles' },
  { label: '标签索引', to: '/blog/tags' },
  { label: '相册', to: '/blog/gallery' },
  { label: '日记', to: '/blog/diary' },
  { label: '项目', to: '/blog/projects' },
  { label: '关于', to: '/blog/about' },
];

export function CathiBlogFooter() {
  const site = getSiteBoot();
  const year = new Date().getFullYear();
  const { ui } = useCathiBlogTheme();
  const copy = getBlogPersona(ui.theme).copy;

  return (
    <footer className="app-blog-footer">
      <div className="app-blog-container">
        <div className="app-blog-footer-grid">
          <div className="app-blog-footer-brand">
            <span className="app-blog-footer-wordmark cathi-display">{site.title}</span>
            <p className="cathi-body app-blog-footer-desc">
              {site.description || '记录生活，探索技术。由分子引擎驱动。'}
            </p>
            {site.author && (
              <p className="cathi-caption app-blog-footer-meta">
                {copy.footerAuthorPrefix} · {site.author}
              </p>
            )}
          </div>

          <nav className="app-blog-footer-col" aria-label="快捷链接">
            <h2 className="cathi-caption app-blog-footer-heading">{copy.footerCol1}</h2>
            <ul className="app-blog-footer-list">
              {QUICK_LINKS.map((item) => (
                <li key={item.to}>
                  <Link to={item.to} className="cathi-body app-blog-footer-link">
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <div className="app-blog-footer-col">
            <h2 className="cathi-caption app-blog-footer-heading">{copy.footerCol2}</h2>
            <ul className="app-blog-footer-list">
              <li className="cathi-body">Powered by Molecule Engine</li>
              <li className="cathi-body">UI · Cat Island UI v4</li>
              <li>
                <a
                  href="/rss.xml"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="cathi-body app-blog-footer-link app-blog-footer-rss"
                >
                  <CathiIcon name="globe" size="sm" />
                  RSS 订阅
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="app-blog-footer-ribbon" aria-hidden="true">
          {[0, 1, 2, 3].map((index) => (
            <span key={index}>
              {site.title}
              <i>/</i>
              {copy.ribbonText}
              <i>/</i>
            </span>
          ))}
        </div>

        <div className="app-blog-footer-bottom">
          <span className="cathi-caption">
            © {year} {site.title} · {ui.theme === 'rhine' || !copy.footerRights ? 'ALL RIGHTS RESERVED' : copy.footerRights}
          </span>
          <span className="cathi-caption">
            {copy.footerIdLabel} · {site.id?.toUpperCase() || 'BLOG'}
          </span>
        </div>
      </div>
    </footer>
  );
}