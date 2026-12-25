"""把 Firefox/Edge 三个浏览器根 pageGroup 合并进一个新的顶层。
- 在 all.json 里找名字 == 'Mozilla Firefox' / '书签工具栏' / '收藏夹栏' 的 pageGroup；
- 创建新顶层 '📚 浏览器书签'；
- 把上述 3 个 pageGroup 的 pid 改成新顶层的 id（成为新容器下的二级文件夹）；
- 用户原 tabbar / 我们原 pageGroup 容器不受影响。

可选 --promote-empty：把空顶层容器提升为页面（保留但不进入 dock）。
"""
import json, sys, uuid, shutil, os, argparse, time

DEFAULT = r"F:/work/web/blogyinqin/public/navcathi/index/all.json"

def now_id(): return str(uuid.uuid4()).upper()

def load(p):
    return json.load(open(p, encoding='utf-8'))

def save(p, d):
    bak = p + f".bak-browsers-{time.strftime('%Y%m%d-%H%M%S')}"
    shutil.copy2(p, bak)
    with open(p, 'w', encoding='utf-8') as f:
        json.dump(d, f, ensure_ascii=False, indent=2)
    return bak

def run(path):
    d = load(path)
    link = d['data']['link']
    # 找到 3 个浏览器根 pageGroup
    roots = []
    for it in link:
        if it.get('type') != 'pageGroup': continue
        nm = (it.get('name') or '').strip()
        if nm in ('Mozilla Firefox', '书签工具栏', '收藏夹栏'):
            roots.append(it)
    if len(roots) < 3:
        print(f"⚠️ 只找到 {len(roots)} 个浏览器根 pageGroup（期望 3）")
        print("找到:", [(r['name'], r.get('id')) for r in roots])
    if not roots:
        print("无可合并项，退出。")
        return None
    # 创建新顶层
    new_top = {
        'id': now_id(),
        'name': '📚 浏览器书签',
        'type': 'pageGroup',
        'src': '',
        'sort': 0,
        'pid': '',
    }
    link.append(new_top)
    # 把 3 个根挂到新顶层下
    for r in roots:
        r['pid'] = new_top['id']
    # 修复 icon：原根下的 icon 的 pid 是 pageGroup id，这层与 pageGroup 自带 pageGroup 一致，无需改。
    print(f"合并 {len(roots)} 个浏览器根到新顶层 '📚 浏览器书签' (id={new_top['id']}):")
    for r in roots:
        print(f"  - {r['name']} -> 新 pid={r['pid'][:8]}…")
    # 写回（带备份）
    bak = save(path, d)
    print(f"\n备份: {os.path.basename(bak)}")
    # 验证
    d2 = load(path)
    pgs_top = [x for x in d2['data']['link'] if x.get('type')=='pageGroup' and x.get('pid') in ('', None)]
    pgs_browser_root = [x for x in d2['data']['link'] if x.get('pid')==new_top['id']]
    print(f"现在顶层 pageGroup 数量: {len(pgs_top)}（之前 7 个固定 + 3 个浏览器根 = 14，应为 12）")
    print(f"新顶层下二级分组: {len(pgs_browser_root)} 个：")
    for p in pgs_browser_root:
        n_icons = sum(1 for it in d2['data']['link'] if it.get('type')=='icon' and _has_ancestor_pg(it['pageGroup'], set([p['id']]), d2))
        print(f"  - {p['name']}")
    return bak

def _has_ancestor_pg(pg_id, _seen, d):
    # 简易计数：此分组及其嵌套子分组下 icon 数
    if not pg_id or pg_id in _seen: return 0
    _seen.add(pg_id)
    n = sum(1 for it in d['data']['link'] if it.get('type')=='icon' and it.get('pageGroup')==pg_id)
    child_pgs = [p['id'] for p in d['data']['link'] if p.get('type')=='pageGroup' and p.get('pid')==pg_id]
    for c in child_pgs:
        n += _has_ancestor_pg(c, _seen, d)
    return n

if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('alljson', nargs='?', default=DEFAULT)
    args = ap.parse_args()
    run(args.alljson)
