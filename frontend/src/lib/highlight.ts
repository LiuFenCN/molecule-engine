/**
 * 按需加载 highlight.js 并高亮页面内的代码块。
 *
 * highlight.js 全量包约 940KB（gzip 后约 310KB），如果静态 import 会被打进
 * 首屏依赖图，Vite 还会自动加 modulepreload，导致所有访客一进来就下载它。
 * 这里改成运行时动态 import：只有页面里真的存在 <pre><code> 时才加载，
 * 没有代码块的页面完全不产生这笔流量。
 */
export async function highlightCodeBlocks(): Promise<void> {
  const blocks = document.querySelectorAll('pre code');
  if (blocks.length === 0) return;

  // 注意：这里必须全用动态 import（含 CSS）。只要有一处静态 import，
  // Vite 就会把 highlight chunk 写进 index.html 的 modulepreload，首屏照样全量下载。
  const [{ default: hljs }] = await Promise.all([
    import('highlight.js'),
    // @ts-ignore CSS 模块没有 TS 类型声明
    import('highlight.js/styles/github-dark.css'),
  ]);

  blocks.forEach((block) => hljs.highlightElement(block as HTMLElement));
}
