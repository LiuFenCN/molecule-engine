import { useEffect, useState } from 'react';
import { Container } from '@/components/layout/Container';
import { SlideUp, FadeIn } from '@/components/animations/PageTransition';
import { User, Mail } from 'lucide-react';
import { highlightCodeBlocks } from '@/lib/highlight';

export default function About() {
  const [content, setContent] = useState('');
  const [title, setTitle] = useState('关于');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/about')
      .then((res) => res.json())
      .then((data) => {
        if (data.success) {
          setTitle(data.title || '关于');
          setContent(data.content || '');
        }
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!loading && content) {
      void highlightCodeBlocks();
    }
  }, [loading, content]);

  return (
    <Container size="sm">
      <SlideUp className="py-12">
        <div className="glass-card p-8">
          <div className="flex items-center gap-3 mb-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
              <User className="h-6 w-6 text-primary" />
            </div>
            <div>
              <h1 className="text-3xl font-bold">{title}</h1>
              <p className="text-sm text-muted-foreground">
                关于我和这个博客
              </p>
            </div>
          </div>
        </div>
      </SlideUp>

      <FadeIn delay={0.2}>
        <div className="glass-card prose prose-neutral dark:prose-invert max-w-none p-8">
          {loading ? (
            <div className="text-center py-12 text-muted-foreground">加载中...</div>
          ) : content ? (
            <div dangerouslySetInnerHTML={{ __html: content }} />
          ) : (
            <div className="text-center py-12 text-muted-foreground">暂无内容</div>
          )}
        </div>
      </FadeIn>

      <FadeIn delay={0.35}>
        <div className="glass-card p-8 mt-8">
          <div className="flex items-center gap-3 mb-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10">
              <Mail className="h-5 w-5 text-primary" />
            </div>
            <div>
              <h2 className="text-2xl font-bold">反馈与联系</h2>
              <p className="text-sm text-muted-foreground">有任何建议或问题，欢迎通过以下渠道联系我</p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 mt-6">
            {/* 邮箱 */}
            <div className="flex flex-col items-center text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 mb-3">
                <Mail className="h-6 w-6 text-primary" />
              </div>
              <div className="text-sm font-medium">邮箱</div>
              <a href="mailto:792818521@qq.com" className="text-xs mt-1 text-primary hover:underline break-all">792818521@qq.com</a>
            </div>
            {/* QQ 交流群 */}
            <div className="flex flex-col items-center text-center">
              <div className="flex h-[140px] w-[140px] items-center justify-center overflow-hidden rounded-lg bg-white mb-3">
                <img
                  src="/navcathi/about/qq_group.png"
                  alt="QQ交流群二维码"
                  className="h-full w-full object-contain p-1"
                  onError={(e) => {
                    const img = e.currentTarget;
                    img.style.display = 'none';
                    if (img.parentElement) img.parentElement.innerHTML = '<div style="color:#999;font-size:12px;text-align:center;padding:8px">二维码加载失败</div>';
                  }}
                />
              </div>
              <div className="text-sm font-medium">QQ 交流群</div>
              <div className="text-xs mt-1 text-muted-foreground">扫码加入交流群</div>
            </div>
            {/* 微信公众号 */}
            <div className="flex flex-col items-center text-center">
              <div className="flex h-[140px] w-[140px] items-center justify-center overflow-hidden rounded-lg bg-white mb-3">
                <img
                  src="/navcathi/about/wechat_official.jpeg"
                  alt="微信公众号二维码"
                  className="h-full w-full object-contain p-1"
                  onError={(e) => {
                    const img = e.currentTarget;
                    img.style.display = 'none';
                    if (img.parentElement) img.parentElement.innerHTML = '<div style="color:#999;font-size:12px;text-align:center;padding:8px">二维码加载失败</div>';
                  }}
                />
              </div>
              <div className="text-sm font-medium">微信公众号</div>
              <div className="text-xs mt-1 text-muted-foreground">扫码关注公众号</div>
            </div>
          </div>
        </div>
      </FadeIn>
    </Container>
  );
}
