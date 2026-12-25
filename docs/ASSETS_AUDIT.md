# 开源前第三方资源与美术资产核查

核查日期：2026-12-25。结论按「已处理 / 需作者确认」分类。

## 已处理（已取消版本库跟踪，本地文件保留并加入 `.gitignore`）

| 资产 | 位置 | 原因 |
| --- | --- | --- |
| 个人收款码 4 张 | `public/navcathi/app/alipay-qr.png`、`alipay-redpacket.jpg`、`appreciate-qr.png`、`wechat-pay.png` | 个人收款二维码，不应随开源仓库分发 |
| 个人导航书签数据 | `public/navcathi/index/all.json`、`all.with-icons.json`、`all.backup-20260804.json` | 个人书签数据；部署时由站点自行维护 |
| 角色模型与贴图 | `frontend/public/assets/character.glb`、`char_tex0~2.webp` | 角色来源/授权尚未确认；`GalaxyScene` 在加载失败时会保留程序化占位小人，不携带该模型也能正常运行。`char_tex*.webp` 源码中已无引用 |

注意：以上文件仍在本地文件系统与本次提交之前的 git 历史中。仓库目前没有远端，公开前应重建干净的初始提交（或 `git filter-repo`），不要直接推送现有历史。

## 需作者确认

| 资产 | 位置 | 说明 | 建议 |
| --- | --- | --- | --- |
| 站点图标 | `public/navcathi/app/*.webp`（约 200 个）、`public/navcathi/app/auto/*`（214 个） | 各被收录网站的 favicon / 商标图形，用于导航图标展示 | 若确认是自建导航站抓取整理、仅作链接示意且可接受，可保留并在 README 注明「图标版权归各站点所有」；否则开源版替换为中性占位图或首次运行自动抓取 |
| 搜索引擎图标 | `public/navcathi/searchEngine/*.svg` | Bing / 百度 / Google 等品牌图标 | 同上，属品牌标识，建议 README 注明来源与商标归属 |
| 微应用模板 | `public/navcathi/plugins/**`（22 个 HTML + 图标） | 经检查为简单本地占位页（如「本地组件窗口」），未发现第三方脚本 | 若均为作者原创可保留；否则移除后再开源 |
| 站点品牌素材 | `public/navcathi/favicon.png`、`favicon.ico`、`manifest.json`、`background.*` 等 | `manifest.json` 含「六分的导航页」等个人品牌信息 | 开源前替换为中性示例名或移入站点私有目录 |
| 字体 | `frontend/package.json` 的 npm 依赖（如 `@fontsource/*` 字体包随构建产物打包） | 通过 npm 安装，随各自包分发许可证（多数为 SIL OFL / Apache-2.0） | 开源时保留 `package-lock.json` 即可；发布页可附 `THIRD_PARTY_NOTICES` |
| 前端依赖 | `frontend/package.json`（React、Three.js、TipTap、shiki 等） | 均为公开 npm 包，许可证以 MIT / Apache-2.0 / BSD 为主 | 建议发布前用 `license-checker` 生成第三方许可证清单 |

## 已补充

- 导航模板示例数据：新增 `public/navcathi/all.example.json`；`handle_index_all` 在 `public/navcathi/index/all.json` 缺失时自动回退读取该示例，保证全新克隆（不含个人书签数据）也能打开导航首页。

## 已完成

- 英文命名统一为 **Molecule Engine**：Rust 包与二进制 `molecule-engine`、库 `molecule_engine`，前端包 `molecule-engine-frontend`，命令行示例与文档已同步。
- 已重建 git 历史为单个干净初始提交：旧提交历史、`config.toml`、`deploy/`、个人收款码、个人书签数据与角色模型均不再存在于仓库对象中（本地文件仍保留，不参与版本控制）。

## 仍需作者确认（发布前）

- 上表「需作者确认」中的站点图标、搜索引擎品牌图标与个人品牌素材是否保留在开源仓库，或替换为中性示例。
- 发布前生成第三方依赖许可证清单（`license-checker`）。