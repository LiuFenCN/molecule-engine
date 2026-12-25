import { useState, useEffect, useRef } from 'react';
import { useNavStore } from '@/stores/navStore';
import { useThemeColors } from '@/hooks/useTheme';

// Global placeholder color adaptation
function PlaceholderStyle() {
  const tc = useThemeColors();
  return (
    <style>{`
      .glass-card input::placeholder, .glass-card textarea::placeholder { color: ${tc.isDark ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.35)'}; }
    `}</style>
  );
}

function GlassCard({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  const tc = useThemeColors();
  // 修复"鼠标快速经过时玻璃卡片渲染抖动"。
  // Chrome/GPU 合成器在 backdrop-filter + 子元素 hover 频繁切换颜色时,
  // 会丢帧、重影、出现底层串扰（看到旁边 widgets 的内容透进来）。
  // 用 transform: translateZ(0) 强制建立独立 GPU 合成层,
  // isolation: isolate 让 backdrop-filter 只采样自己后面的内容, 不被邻接卡片影响。
  //
  // ★ 2026-10-07 用户要求去掉阴影。
  //   之前 boxShadow: tc.shadow（0 8px 32px rgba(0,0,0,0.35)）在壁纸下
  //   会形成一圈比卡片更暗的矩形底衬（上一轮我误判成「被overflow 裁切」，
  //   反而把 rail padding 从 6 撑到 18 来「容纳」它——方向完全错了）。
  //   玻璃质感的层次由 border + backdropFilter 提供，不需要投影。
  //   阴影彻底移除后，rail 的 padding 也就不必为它留空间了（见 Nav.tsx）。
  return (
    <div className={`glass-card lg-surface flex h-full flex-col overflow-hidden ${className}`} style={{ background: tc.glassBg, backdropFilter: 'blur(30px) saturate(180%)', WebkitBackdropFilter: 'blur(30px) saturate(180%)', borderRadius: 16, border: 'none', boxShadow: `inset 0 0 0 0.5px ${tc.glassBorder}`, transform: 'translateZ(0)', isolation: 'isolate' }}>
      <PlaceholderStyle />
      {children}
    </div>
  );
}

function GlassHeader({ children }: { children: React.ReactNode }) {
  const tc = useThemeColors();
  return (
    <div className="px-3 py-2" style={{ color: tc.textPrimary, background: tc.glassHeader, boxShadow: `inset 0 -0.5px 0 ${tc.glassBorder}`, fontSize: 11, fontWeight: 600, letterSpacing: '0.04em' }}>
      {children}
    </div>
  );
}

export function Calendar() {
  const [time, setTime] = useState(new Date());
  const tc = useThemeColors();

  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  const month = time.getMonth() + 1;
  const day = time.getDate();
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  const weekday = weekdays[time.getDay()];
  const dayOfYear = Math.floor((time.getTime() - new Date(time.getFullYear(), 0, 0).getTime()) / 86400000);

  return (
    <GlassCard>
      <GlassHeader>{time.getFullYear()}年{month}月</GlassHeader>
      <div className="flex flex-1 flex-col justify-center px-3 pb-3">
        <div className="text-4xl font-bold drop-shadow-sm" style={{ color: tc.textPrimary }}>{day}</div>
        <div className="mt-1 text-[10px]" style={{ color: tc.textSecondary }}>第{dayOfYear}天 第{Math.ceil(dayOfYear / 7)}周</div>
        <div className="text-[10px]" style={{ color: tc.textSecondary }}>{month}月{day}日 周{weekday}</div>
      </div>
    </GlassCard>
  );
}

type TranslateHistoryItem = { id: string; ts: number; source: string; translated: string };
const TRANSLATE_HISTORY_KEY = 'nav_translate_history_v1';
const clamp2 = { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' } as React.CSSProperties;

function loadTranslateHistory(): TranslateHistoryItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem(TRANSLATE_HISTORY_KEY) || '[]');
    return Array.isArray(raw)
      ? raw.filter((h: any) => h && typeof h.source === 'string' && typeof h.translated === 'string').slice(0, 20)
      : [];
  } catch { return []; }
}

export function Translate() {
  const [input, setInput] = useState('');
  const [result, setResult] = useState('');
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [history, setHistory] = useState<TranslateHistoryItem[]>(() => loadTranslateHistory());
  const [showHistory, setShowHistory] = useState(false);
  const tc = useThemeColors();

  const persistHistory = (items: TranslateHistoryItem[]) => {
    try { localStorage.setItem(TRANSLATE_HISTORY_KEY, JSON.stringify(items.slice(0, 20))); } catch { /* 存储满则忽略 */ }
  };
  const addHistory = (source: string, translated: string) => {
    setHistory(prev => {
      const next = [
        { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, ts: Date.now(), source, translated },
        ...prev.filter(h => h.source !== source),
      ].slice(0, 20);
      persistHistory(next);
      return next;
    });
  };
  const loadHistoryItem = (h: TranslateHistoryItem) => {
    setInput(h.source);
    setResult(h.translated);
    setShowHistory(false);
  };

  /**
   * 按句子/换行边界把长文本切成 ≤ MAX 字符的片段。
   * ★ 2026-12-10：用户实测 4000+ 字符提示词翻译失败（NetworkError + iframe 超时）——
   *   根因不是 CSP/插件，而是整条文本塞进 URL 后（逐字节 %XX 编码会膨胀 3 倍）
   *   超过 nginx 请求行上限，连接被直接掐断。短文本 "Aora Bot" 能成功即印证。
   *   分片后每片 300~400 字符、URL 仅 600 字符，服务端实测 200 + 正确译文。
   */
  const splitForTranslate = (text: string, max = 380): string[] => {
    if (text.length <= max) return [text];
    const out: string[] = [];
    // 先按换行断，再按句末标点断，最后按空格硬切，尽量不译碎句子
    const paragraphs = text.split(/\n+/);
    let buf = '';
    const flush = () => { if (buf.trim()) { out.push(buf.trim()); buf = ''; } };
    for (const para of paragraphs) {
      if (para.length <= max) {
        if (buf.length + para.length + 1 <= max) { buf += (buf ? '\n' : '') + para; }
        else { flush(); buf = para; }
        continue;
      }
      // 长段落按句末标点切
      const parts = para.split(/(?<=[.!?;:。！？；：])\s+/);
      for (const part of parts) {
        if (part.length > max) {
          // 单句仍超长：按空格硬切
          const words = part.split(/\s+/);
          let line = '';
          for (const w of words) {
            if (line.length + w.length + 1 > max && line) { flushLine(line); line = ''; }
            line += (line ? ' ' : '') + w;
          }
          if (line) flushLine(line);
        } else if (buf.length + part.length + 1 > max) {
          flushLine(buf);
          buf = part;
        } else {
          buf += (buf ? ' ' : '') + part;
        }
      }
    }
    if (buf) flushLine(buf);
    function flushLine(s: string) { if (s.trim()) out.push(s.trim()); }
    return out;
  };

  const doTranslate = async () => {
    const text = input.trim();
    if (!text) return;
    setLoading(true);
    setResult('');

    const isChinese = /[\u4e00-\u9fff]/.test(text);
    const langpair = isChinese ? 'zh-CN|en' : 'en|zh-CN';
    const chunks = splitForTranslate(text);
    // 单片 URL 只有几百字节（实测 362 字符 → 638 字节），远低于 nginx 请求行上限。
    // 编码只做到 encodeURIComponent 即可（域名明文不影响：短文本 "Aora Bot" 已成功，
    // 说明 CSP/扩展并非障碍，真正根因是超长 URL）；保留 iframe 作为单片失败时的兜底。
    const makeUrl = (chunk: string) => {
      const u = new URL('https://api.mymemory.translated.net/get');
      u.searchParams.set('q', chunk);
      u.searchParams.set('langpair', langpair);
      // ★ 2026-12-10：MyMemory 匿名额度只有 5000 字符/天，用户这段提示词 6876 字符，
      //   加上此前多次调试 + 用户重试，匿名桶被打满 → 返回 429「限流」。
      //   带合法格式的 de 邮箱参数可把额度提到 10000 字符/天，足够一次译完；
      //   邮箱不发送邮件、不验证，仅用于服务端分桶。实测 22 片全部 200，无 429。
      u.searchParams.set('de', 'contact@example.com');
      return `/api/proxy-image?url=${encodeURIComponent(u.toString())}`;
    };

    const pick = (data: any): string => {
      if (!data || data.quotaFinished) throw new Error('翻译额度已用完，请稍后再试');
      const t = data.responseData?.translatedText;
      if (data.responseStatus !== 200 || !t) throw new Error(data.responseDetails || '翻译失败');
      return t;
    };

    // 单片请求：先 fetch，NetworkError 时降级 iframe 导航请求（不受 connect-src 约束）。
    // MyMemory 免费 API 有速率限制（并发会 429 并回传 HTML 错误页），所以必须串行，
    // 并对 429 做退避重试。
    const fetchOne = async (url: string): Promise<any> => {
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 30000);
          let res: Response;
          try {
            res = await fetch(url, { signal: controller.signal, credentials: 'omit' });
          } finally { clearTimeout(timer); }
          if (res.status === 429) {
            if (attempt < 3) { await new Promise(r => setTimeout(r, 2000 * (attempt + 1))); continue; }
            throw new Error('翻译接口限流，请稍后重试');
          }
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const ct = res.headers.get('content-type') || '';
          if (!ct.includes('json')) throw new Error('响应非 JSON');
          return await res.json();
        } catch (e) {
          const msg = e instanceof Error ? e.message : '';
          // 429 / 业务错误直接抛，不做 iframe 兜底（iframe 也只会拿到同样的错误页）。
          if (msg.includes('限流') || msg.startsWith('HTTP ') || msg.includes('非 JSON') || msg.includes('额度')) throw e;
          // 只有 NetworkError / 超时才降级 iframe。
          const data = await new Promise<any>((resolve, reject) => {
            const iframe = document.createElement('iframe');
            iframe.style.cssText = 'position:absolute;width:0;height:0;border:0;left:-9999px';
            let settled = false;
            const finish = (fn: () => void) => {
              if (settled) return;
              settled = true;
              clearTimeout(iframeTimer);
              iframe.remove();
              fn();
            };
            const iframeTimer = setTimeout(() => finish(() => reject(new Error('iframe 超时'))), 30000);
            iframe.onload = () => finish(() => {
              try {
                const txt = iframe.contentDocument?.body?.textContent || '';
                if (!txt) throw new Error('iframe 无内容');
                resolve(JSON.parse(txt));
              } catch (err) { reject(err); }
            });
            iframe.onerror = () => finish(() => reject(new Error('iframe 加载失败')));
            iframe.src = url;
            document.body.appendChild(iframe);
          });
          return data;
        }
      }
      throw new Error('翻译重试次数已用尽');
    };

    // MyMemory 会把换行等字符编码成 HTML 实体（&#10;），解码让译文段落正常显示。
    const decodeEntities = (s: string) => s
      .replace(/&#10;/g, '\n').replace(/&#13;/g, '')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');

    // 同一段文本重复翻译直接读本地缓存，不再消耗 MyMemory 每日额度。
    const cacheKeyOf = (s: string) => {
      let h = 5381;
      for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
      return `nav_tr_${langpair.replace('|', '_')}_${s.length}_${(h >>> 0).toString(36)}`;
    };
    const readCache = (k: string) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
    const writeCache = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* 存储满则忽略 */ } };

    try {
      const results: string[] = [];
      for (let i = 0; i < chunks.length; i++) {
        // 分片较多时给出进度，避免长时间「翻译中」像卡死。
        if (chunks.length > 1) setResult(`翻译中 ${i + 1}/${chunks.length}...`);
        const key = cacheKeyOf(chunks[i]);
        const cached = readCache(key);
        if (cached) { results.push(cached); continue; }
        const data = await fetchOne(makeUrl(chunks[i]));
        const translated = decodeEntities(pick(data));
        writeCache(key, translated);
        results.push(translated);
      }
      const finalText = results.join('\n');
      setResult(finalText);
      setShowHistory(false);
      addHistory(text, finalText);
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      setResult(
        msg.includes('额度') ? msg
          : msg.includes('Abort') || msg.includes('超时') || msg.includes('timeout') ? '翻译超时，请重试'
            : msg ? `翻译失败：${msg.slice(0, 40)}` : '翻译请求失败，请重试'
      );
    } finally {
      setLoading(false);
    }
  };

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Firefox / 非安全上下文兜底：临时 textarea + execCommand
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch { return false; }
    }
  };
  const copyResult = async () => {
    if (!result) return;
    if (await copyText(result)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };
  const clearHistory = () => { setHistory([]); persistHistory([]); };
  const removeHistory = (id: string) => {
    const next = history.filter(h => h.id !== id);
    setHistory(next);
    persistHistory(next);
  };

  return (
    <GlassCard>
      <GlassHeader>快捷翻译</GlassHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-2 px-3 py-2">
        <textarea
          value={input}
          onChange={e => setInput(e.target.value)}
          placeholder="输入要翻译的文本..."
          className="h-[76px] shrink-0 resize-none overflow-y-auto rounded-lg px-2.5 py-2 text-[11px] outline-none"
          style={{ background: tc.inputBg, border: `1px solid ${tc.inputBorder}`, color: tc.textPrimary, minHeight: 0 }}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doTranslate(); } }}
        />
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg" style={{ background: tc.inputBg, border: `1px solid ${tc.inputBorder}` }}>
          <div className="flex shrink-0 items-center justify-between gap-1 px-2 py-1" style={{ borderBottom: `1px solid ${tc.glassBorder}` }}>
            <span className="text-[10px]" style={{ color: tc.textMuted }}>{showHistory ? `历史 ${history.length}` : '译文'}</span>
            <div className="flex shrink-0 items-center gap-1">
              {!showHistory && result && (
                <button onClick={copyResult} className="rounded px-1.5 py-0.5 text-[10px] transition-all" style={{ background: tc.glassHeader, color: tc.textSecondary }}>
                  {copied ? '已复制' : '复制'}
                </button>
              )}
              {showHistory && history.length > 0 && (
                <button onClick={clearHistory} className="rounded px-1.5 py-0.5 text-[10px] transition-all" style={{ background: tc.glassHeader, color: tc.textSecondary }}>
                  清空
                </button>
              )}
              <button onClick={() => setShowHistory(v => !v)} className="rounded px-1.5 py-0.5 text-[10px] transition-all" style={{ background: tc.glassHeader, color: tc.textSecondary }}>
                {showHistory ? '返回' : '历史'}
              </button>
            </div>
          </div>
          {showHistory ? (
            <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1.5">
              {history.length === 0 ? (
                <div className="py-6 text-center text-[10px]" style={{ color: tc.textMuted }}>暂无历史记录</div>
              ) : history.map(h => (
                <div key={h.id} onClick={() => loadHistoryItem(h)} className="mb-1.5 cursor-pointer rounded-md px-2 py-1.5 transition-all" style={{ background: tc.glassHeader, border: `1px solid ${tc.glassBorder}` }}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[9px]" style={{ color: tc.textMuted }}>{new Date(h.ts).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
                    <button onClick={(e) => { e.stopPropagation(); removeHistory(h.id); }} className="shrink-0 rounded px-1 text-[9px]" style={{ color: tc.textMuted }}>删除</button>
                  </div>
                  <div className="mt-1 text-[10px]" style={{ color: tc.textSecondary, ...clamp2 }}>{h.source}</div>
                  <div className="mt-0.5 text-[11px]" style={{ color: tc.textPrimary, ...clamp2 }}>{h.translated}</div>
                </div>
              ))}
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap break-words px-2.5 py-2 text-[11px] leading-relaxed" style={{ color: tc.textPrimary }}>
              {result || <span style={{ color: tc.textMuted }}>翻译结果会显示在这里，可滚动查看。</span>}
            </div>
          )}
        </div>
        <button onClick={doTranslate} disabled={!input.trim() || loading} className="shrink-0 w-full rounded-lg py-1.5 text-[11px] font-medium text-white transition-all disabled:opacity-40" style={{ background: tc.accent }}>
          {loading ? '翻译中...' : '翻译'}
        </button>
      </div>
    </GlassCard>
  );
}

export function HotSearch() {
  const [items, setItems] = useState<{ title: string; hot: string }[]>([]);
  const tc = useThemeColors();

  useEffect(() => {
    // ★ 2026-10-07 性能：热搜实测 227ms（外部源实时抓取），
    //   而它**不是首屏关键内容** —— 用户第一眼要看的是图标网格和时钟。
    //   原来 useEffect 一挂载就发请求，会和首屏 948 个图标的请求抢浏览器
    //   6 连接配额（HTTP/1.1），拖慢关键资源。
    //   改为等浏览器空闲时再拉，不与首屏争带宽。
    const go = () => {
      fetch('/api/hot-search')
        .then(r => r.json())
        .then(r => { if (r.success) setItems(r.data?.slice(0, 5) || []); })
        .catch(() => {});
    };
    // requestIdleCallback 优先；不支持（Safari <16.4）退回 setTimeout
    const ric = (window as any).requestIdleCallback;
    if (typeof ric === 'function') {
      const id = ric(go, { timeout: 2500 });
      return () => (window as any).cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(go, 400);
    return () => window.clearTimeout(t);
  }, []);

  return (
    <GlassCard>
      <GlassHeader>实时热搜</GlassHeader>
      <div className="px-3 overflow-hidden flex-1 flex flex-col justify-between py-3">
        {items.length === 0 ? (
          <div className="flex items-center justify-center flex-1 text-[11px]" style={{ color: tc.textMuted }}>加载中...</div>
        ) : items.map((item, i) => (
          <a key={i} href={`https://www.baidu.com/s?wd=${encodeURIComponent(item.title)}`} target="_blank" rel="noopener noreferrer"
            className="flex items-center gap-2 text-xs rounded px-1 transition-colors hover:bg-black/5 dark:hover:bg-white/5" style={{ minHeight: 24 }}>
            <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded text-[9px] text-white font-medium ${i < 3 ? 'bg-red-500/80' : 'bg-black/15 dark:bg-white/15'}`}>{i + 1}</span>
            <span className="flex-1 truncate min-w-0" style={{ color: tc.textPrimary }}>{item.title}</span>
            <span className="shrink-0 text-[10px]" style={{ color: tc.textSecondary, textShadow: tc.textShadow }}>{item.hot}</span>
          </a>
        ))}
      </div>
    </GlassCard>
  );
}

interface TodoItem { text: string; done: boolean }

export function Todo() {
  const [items, setItems] = useState<TodoItem[]>([]);
  const [input, setInput] = useState('');
  const [expanded, setExpanded] = useState(false);
  const tc = useThemeColors();

  useEffect(() => {
    const saved = localStorage.getItem('nav_todo');
    if (saved) try { setItems(JSON.parse(saved)); } catch {}
  }, []);

  const save = (newItems: TodoItem[]) => {
    setItems(newItems);
    localStorage.setItem('nav_todo', JSON.stringify(newItems));
  };

  const add = () => {
    if (!input.trim()) return;
    save([...items, { text: input.trim(), done: false }]);
    setInput('');
  };

  const toggle = (i: number) => save(items.map((item, j) => j === i ? { ...item, done: !item.done } : item));
  const remove = (i: number) => save(items.filter((_, j) => j !== i));
  const pending = items.filter(i => !i.done).length;

  return (
    <GlassCard>
      <GlassHeader>
        <span className="flex items-center justify-between w-full">
          <span>待办 {pending > 0 && <span className="ml-1 text-[10px]" style={{ color: tc.textMuted }}>({pending})</span>}</span>
          <button onClick={() => setExpanded(!expanded)} className="text-[10px] transition-colors hover:opacity-80" style={{ color: tc.textMuted }}>{expanded ? '收起' : '展开'}</button>
        </span>
      </GlassHeader>
      <div className="flex-1 overflow-y-auto px-2 py-1">
        {items.length === 0 ? (
          <div className="flex items-center justify-center h-full text-[11px]" style={{ color: tc.textMuted }}>暂无待办</div>
        ) : items.slice(0, expanded ? items.length : 3).map((item, i) => (
          <div key={i} className="flex items-center gap-1.5 py-1 px-1 rounded group/item transition-colors hover:bg-black/5 dark:hover:bg-white/5">
            <button onClick={() => toggle(i)} className={`w-3.5 h-3.5 rounded-full border shrink-0 flex items-center justify-center text-[8px] transition-all ${item.done ? 'border-green-400 bg-green-400/30 text-green-300' : ''}`} style={item.done ? undefined : { borderColor: tc.textMuted }}>{item.done && '✓'}</button>
            <span className="flex-1 text-[11px] break-words leading-tight" style={{ color: item.done ? tc.textMuted : tc.textPrimary, textDecoration: item.done ? 'line-through' : 'none' }}>{item.text}</span>
            <button onClick={() => remove(i)} className="text-[10px] opacity-0 group-hover/item:opacity-100 transition-opacity" style={{ color: tc.textMuted }}>×</button>
          </div>
        ))}
      </div>
      <div className="px-2 pb-2">
        <div className="flex gap-1 min-w-0">
          <input value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()}
            placeholder="添加待办..." className="flex-1 min-w-0 rounded px-2 py-1 text-[11px] outline-none"
            style={{ background: tc.inputBg, border: `1px solid ${tc.inputBorder}`, color: tc.textPrimary, caretColor: tc.textPrimary }} />
          <button onClick={add} className="shrink-0 rounded px-2 py-1 text-[11px] transition-colors" style={{ color: tc.textMuted }}>+</button>
        </div>
      </div>
    </GlassCard>
  );
}

export function Notepad() {
  const [text, setText] = useState('');
  const [saved, setSaved] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const tc = useThemeColors();

  useEffect(() => {
    const saved = localStorage.getItem('nav_notepad');
    if (saved) setText(saved);
  }, []);

  const handleChange = (val: string) => {
    setText(val);
    setSaved(false);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      localStorage.setItem('nav_notepad', val);
      setSaved(true);
    }, 800);
  };

  return (
    <GlassCard>
      <GlassHeader>
        <span className="flex items-center justify-between w-full">
          <span>记事本</span>
          <span className="text-[10px]" style={{ color: saved ? tc.textMuted : tc.textSecondary }}>{saved ? '已保存' : '编辑中...'}</span>
        </span>
      </GlassHeader>
      <textarea value={text} onChange={e => handleChange(e.target.value)} placeholder="开始记录..."
        className="flex-1 resize-none bg-transparent px-3 py-2 text-[11px] outline-none"
        style={{ color: tc.textPrimary, fontFamily: "'JetBrains Mono', monospace" }} />
    </GlassCard>
  );
}