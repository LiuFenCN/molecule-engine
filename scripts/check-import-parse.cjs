/**
 * 用真实书签文件验证导入解析：统计会被创建的文件夹、是否混入空文件夹。
 * 逻辑与 NavSettings.tsx 的 parseBookmarksHtml 保持一致。
 */
const fs = require('fs');

function parse(html) {
  const result = { folders: [] };
  const SKIP_FOLDERS = new Set(['Mozilla Firefox', 'Firefox Nightly 资源', '书签工具栏', '收藏夹栏']);
  const seenFolders = new Set();
  const MAX_DEPTH = 2;
  const allLines = html.replace(/\r\n/g, '\n').split('\n');
  const folderStack = [];
  let dlDepth = 0;
  let uncategorized = null;

  for (const line of allLines) {
    const trimmed = line.trim();
    if (/^<DL[ >]/i.test(trimmed)) { dlDepth++; continue; }
    if (/^<\/DL>/i.test(trimmed)) {
      dlDepth--;
      if (folderStack.length > 0 && folderStack[folderStack.length - 1].depth === dlDepth) folderStack.pop();
      continue;
    }
    const h3Match = trimmed.match(/<H3[^>]*>(.*?)<\/H3>/i);
    if (h3Match) {
      const name = h3Match[1].trim();
      if (!SKIP_FOLDERS.has(name) && !seenFolders.has(name) && dlDepth <= MAX_DEPTH) {
        seenFolders.add(name);
        const folder = { name, bookmarks: [] };
        result.folders.push(folder);
        folderStack.push({ folder, depth: dlDepth });
      }
      continue;
    }
    if (/\bHREF="/i.test(trimmed)) {
      const hrefMatch = trimmed.match(/HREF="([^"]*)"/i);
      const textMatch = trimmed.match(/>([^<]*)<\/A>/i);
      if (hrefMatch) {
        const url = hrefMatch[1];
        const name = textMatch ? textMatch[1].trim() : url;
        if (url && !url.startsWith('place:') && !url.startsWith('about:')) {
          if (!folderStack.some((f) => !SKIP_FOLDERS.has(f.folder.name))) {
            if (!uncategorized) { uncategorized = { name: '未分类', bookmarks: [] }; result.folders.push(uncategorized); }
            if (!uncategorized.bookmarks.some((b) => b.url === url)) uncategorized.bookmarks.push({ name, url });
            continue;
          }
          const folder = folderStack[folderStack.length - 1].folder;
          if (!folder.bookmarks.some((b) => b.url === url)) folder.bookmarks.push({ name, url });
        }
      }
    }
  }
  const before = result.folders.length;
  const empties = result.folders.filter((f) => f.bookmarks.length === 0).map((f) => f.name);
  result.folders = result.folders.filter((f) => f.bookmarks.length > 0);
  return { folders: result.folders, before, empties };
}

for (const f of process.argv.slice(2)) {
  const html = fs.readFileSync(f, 'utf8');
  const r = parse(html);
  console.log('===', f);
  console.log('  解析出的文件夹(过滤前):', r.before, '| 空文件夹:', r.empties.length, '| 最终导入:', r.folders.length);
  console.log('  空文件夹名:', r.empties.join(' | ') || '(无)');
  console.log('  书签总数:', r.folders.reduce((s, f) => s + f.bookmarks.length, 0));
}
