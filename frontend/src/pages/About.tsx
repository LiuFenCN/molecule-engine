import { useEffect, useState } from 'react';
import { BlogPageHead } from '@/components/blog/BlogPageHead';
import { CathiIcon } from '@/components/blog/CathiIcon';
import { highlightCodeBlocks } from '@/lib/highlight';

function QrCard({
  src,
  alt,
  label,
  hint,
}: {
  src: string;
  alt: string;
  label: string;
  hint: string;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="app-blog-contact-card">
      <div className="app-blog-qr">
        {failed ? (
          <span className="app-blog-qr-fallback cathi-caption">二维码暂不可用</span>
        ) : (
          <img src={src} alt={alt} onError={() => setFailed(true)} />
        )}
      </div>
      <div className="app-blog-contact-text">
        <span className="cathi-label">{label}</span>
        <span className="cathi-caption">{hint}</span>
      </div>
    </div>
  );
}

export default function About() {
  const [content, setContent] = useState('');
  const [title, setTitle] = useState('关于');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    fetch('/api/about')
      .then((res) => res.json())
      .then((data) => {
        if (!alive) return;
        if (data.success) {
          setTitle(data.title || '关于');
          setContent(data.content || '');
        }
        setLoading(false);
      })
      .catch(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!loading && content) {
      void highlightCodeBlocks();
    }
  }, [loading, content]);

  return (
    <div className="app-blog-container">
      <BlogPageHead
        kicker="ABOUT / 关于我和这个博客"
        title={title}
        description="记录、整理与分享的长期档案。"
      />

      <div className="app-blog-about-layout">
        <section className="app-blog-paper app-blog-prose app-blog-about-paper" aria-label="关于正文">
          {loading ? (
            <div className="app-blog-loading" role="status" aria-live="polite">
              <wa-spinner aria-label="加载中"></wa-spinner>
              <span className="cathi-body">正在读取档案…</span>
            </div>
          ) : content ? (
            <div dangerouslySetInnerHTML={{ __html: content }} />
          ) : (
            <div className="cathi-empty">
              <div className="cathi-empty__icon">
                <CathiIcon name="user" size="lg" />
              </div>
              <p className="cathi-empty__title cathi-title">暂无内容</p>
              <p className="cathi-empty__desc cathi-body">还没有填写关于页面的内容。</p>
            </div>
          )}
        </section>

        <aside className="app-blog-contact-panel" aria-label="反馈与联系">
          <div className="app-blog-contact-panel-head">
            <p className="cathi-caption app-blog-kicker">
              <span className="app-blog-signal" aria-hidden="true" />
              CONTACT / 反馈与联系
            </p>
            <h2 className="cathi-title">找到我</h2>
            <p className="cathi-body app-blog-contact-desc">有任何建议或问题，欢迎通过以下渠道联系。</p>
          </div>

          <a className="app-blog-contact-mail" href="mailto:792818521@qq.com">
            <span className="app-blog-contact-mail-icon" aria-hidden="true">
              <CathiIcon name="mail" size="sm" />
            </span>
            <span className="app-blog-contact-mail-text">
              <span className="cathi-caption">邮箱</span>
              <span className="cathi-label">792818521@qq.com</span>
            </span>
            <CathiIcon name="arrow-up-right" size="sm" />
          </a>

          <QrCard
            src="/navcathi/about/qq_group.png"
            alt="QQ 交流群二维码"
            label="QQ 交流群"
            hint="扫码加入交流群"
          />
          <QrCard
            src="/navcathi/about/wechat_official.jpeg"
            alt="微信公众号二维码"
            label="微信公众号"
            hint="扫码关注公众号"
          />

          <div className="app-blog-about-license" style={{ marginTop: 16, fontSize: 12, lineHeight: 1.7 }}>
            <p className="cathi-caption">开源与授权 / LICENSE</p>
            <p className="cathi-caption">
              作者：<a href="https://github.com/LiuFenCN" target="_blank" rel="noopener noreferrer">LiuFenCN（六六）</a>
              <br />仓库：<a href="https://github.com/LiuFenCN/molecule-engine" target="_blank" rel="noopener noreferrer">github.com/LiuFenCN/molecule-engine</a>
              <br />联系：<a href="mailto:792818521@qq.com">792818521@qq.com</a>
            </p>
            <p className="cathi-caption">
              LiuFenCN NonCommercial Attribution License 1.0（非商业免费；商业使用需取得书面授权）
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}