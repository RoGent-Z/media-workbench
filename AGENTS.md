# AGENTS.md

## 开始工作

项目位于长期工作区时，先读[工作区规则](../AGENTS.md)，按[控制台的任务阅读顺序](../00_Workspace_Console.md#任务开始时的阅读顺序)查阅适用手册。
每次接手项目都要读[项目 README](README.md)，确认当前入口和验收方式，再按本项目规则操作。

## 项目定位与约束

- `media-workbench` 为零构建、纯静态前端多媒体剪辑与格式转换工作台，托管于 GitHub Pages（无服务端、无上传、无 COOP/COEP 响应头要求）。
- **核心架构约束**：
  - 使用单线程 UMD 版 `@ffmpeg/core@0.12.10` + 同源 Classic Worker (`public/js/ffmpeg-worker.js`)，不依赖 `SharedArrayBuffer`，支持 `Cache Storage` 持久缓存、jsDelivr/unpkg 双源切换与本地离线 wasm 加载。
  - 图片编辑、字幕互转/编辑、音频波形/WAV 导出、视频抽帧与 ZIP 打包必须保持零依赖原生即时可用，不得强制等待 FFmpeg WASM 加载。
- **界面规范**：严格遵循[全局网页设计指导](../06_Web_Design_Guide.md)（零阴影、零渐变、零毛玻璃、零 `999px` 胶囊、零装饰 emoji、零假数据、`[hidden]` 保护置顶、`scrollbar-gutter: stable both-edges;`）。
- **缓存版本钉死**：每次发版同步更新 `package.json` 的 `version` 与 `public/index.html` 中全部 `?v=` 查询参数，并运行 `npm test`。
- **仓库与发布**：涉及创建公开 GitHub 仓库或推送发布时，按工作区授权边界执行并验收 `gh run` 与线上资源 HTTP `200`。
