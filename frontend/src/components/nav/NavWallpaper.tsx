export function NavWallpaper() {
  return (
    <>
      {/*
        ★ 2026-11-11：这里原来写死 `src=""`。按 HTML 规范，**空 src 会被解析成
        当前文档 URL**，浏览器真的会去请求一次 `/nav`（等于每次进页面多一个
        无效请求，审计时那个 naturalWidth=0 的破图就是它）。
        没壁纸时干脆不渲染 src 属性 —— 没有 src 就不会发请求。
      */}
      <img
        id="nav-wallpaper"
        className="fixed inset-0 z-0 h-full w-full object-cover"
        style={{ display: 'none' }}
        alt=""
      />
      <div
        id="nav-wallpaper-color"
        className="fixed inset-0 z-0 h-full w-full"
        style={{ display: 'none' }}
      />
    </>
  );
}
