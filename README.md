# media-workbench（剪辑台 · 本地多媒体工作台）

纯浏览器端多媒体剪辑与格式转换工作台，零构建依赖、纯静态文件托管于 GitHub Pages，所有音视频与图片处理均在本地浏览器完成，不上传至任何服务器。

## 用途

- **工作台（`#home`）**：全局拖放智能识别文件类型并分流到对应工坊，展示本机引擎状态与本次会话导出统计。
- **视频工坊（`#video`）**：
  - 原生时间轴胶片条与起止区间拖拽剪辑、无损直剪（`-c copy`）与重编码切换
  - 输出格式：`MP4 (H.264/AAC)`、`WebM (VP9/Opus)`、`MOV`、`MKV`、`AVI`、`FLV`、`MPEG-TS`、两步调色板 `GIF`、`WebP 动图`、提取 `MP3 / M4A / WAV / FLAC / OGG`
  - 分辨率、帧率、CRF/码率、倍速（`0.25x–4x`）、倒放、旋转/镜像、比例裁切、亮度/对比/饱和/灰度/锐化、淡入淡出、替换背景音频、字幕混流（软字幕封装或自选字体硬烧录）
  - 即时原生单帧截图、按间隔批量抽帧并打包 ZIP、多视频排序拼接合并
- **音频工坊（`#audio`）**：
  - 高清交互波形拖拽选区与 A-B 循环试听，显示峰值 / RMS dBFS
  - 原生即时导出 `WAV (16/24-bit PCM)`（裁剪、淡入淡出、增益、倒放、转单声道免加载引擎）
  - FFmpeg 转码：`MP3 / WAV / FLAC / M4A / OGG / Opus / AIFF`、比特率/采样率/声道、EBU R128 响度归一、倍速、高低通滤波、人声削减、ID3 元数据编辑
  - 双轨混音（主音轨 + BGM 独立音量）与多轨顺序拼接
- **图片工坊（`#image`）**：
  - 实时原图 vs 处理后分屏对比滑杆、批量缩略图列表、一键打包 ZIP
  - 格式互转：`WebP / JPEG / PNG / AVIF* / BMP / ICO 多尺寸图标包`（`*AVIF` 自动探测浏览器原生编码支持）
  - 缩放、比例裁剪、旋转/翻转、圆角、底色、调色滤镜、文字/平铺/图片水印
  - 横向/纵向/网格拼图合成、零依赖 GIF89a 动图生成、MP4 幻灯片（可选配乐）
- **字幕工坊（`#subtitle`）**：
  - `SRT / VTT / ASS / LRC / TXT` 互转、时间轴整体平移与倍速伸缩、批量查找替换（支持正则）、逐条可视化编辑、挂载本地视频实时叠加预览
- **批量队列（`#batch`）**：混合拖入视频/音频/图片文件，按预设一键队列转码并打包下载 ZIP
- **探针与命令台（`#probe`）**：读取基础技术参数与 SHA-256、一键调用 `ffprobe` 深度检测并导出 JSON 报告、内置自定义 FFmpeg 参数直通执行与日志查看

## 引擎与部署边界

- GitHub Pages 默认不返回 COOP/COEP 响应头，因此本项目采用**单线程 `@ffmpeg/core@0.12.10` UMD 核心 + 同源 Classic Worker**，无需 `SharedArrayBuffer` 即可直接开箱运行。
- 首次执行音视频重编码任务时按需拉取约 `31 MB` WASM 核心并自动写入浏览器 `Cache Storage`（支持 `jsDelivr` / `unpkg` 自动回退、停止取消、以及手动选择本地 `ffmpeg-core.js` + `ffmpeg-core.wasm` 离线加载）。
- 诚实边界：浏览器端 WASM 受内存上限影响，超大视频（>300 MB）建议优先使用无损直剪；硬烧录中文字幕需由用户手动上传 `.ttf/.otf` 字体文件，无字体时推荐使用软字幕封装。

## 目录结构

```text
Project_07_media-workbench/
├─ AGENTS.md
├─ README.md
├─ CHANGELOG.md
├─ package.json
├─ .gitignore
├─ .github/workflows/deploy.yml
├─ scripts/
│  └─ dev-server.mjs          # 本地静态预览服务 (127.0.0.1:4177)
├─ tests/
│  ├─ static-assets.test.mjs  # CSS 红线、?v= 对齐、零 Key/emoji、路径检查
│  ├─ pure-utils.test.mjs     # 格式/ZIP/字幕/ICO/WAV/GIF/FFmpeg 命令单测
│  └─ smoke-dom.test.mjs      # JS 语法与路由/Worker 契约检查
└─ public/
   ├─ index.html
   ├─ favicon.svg
   ├─ css/                    # tokens.css / shell.css / views.css
   └─ js/
      ├─ app.js               # 壳层、路由、引擎抽屉、全屏、明暗主题
      ├─ ffmpeg-worker.js     # 同源 Classic Worker
      ├─ core/                # format / zip / subtitle-io / ffmpeg-args / ico / wav-encode / gif-encode / ffmpeg-client / probe / icons / ui
      └─ views/               # home / video / audio / image / subtitle / batch / probe
```

## 常用入口与命令

- **在线站点**：https://rogent-z.github.io/media-workbench/
- **GitHub 仓库**：https://github.com/RoGent-Z/media-workbench
- **Release**：https://github.com/RoGent-Z/media-workbench/releases/tag/v0.1.0
- 运行全部测试：`npm test`（Windows PowerShell 5.1 使用 `npm.cmd test`）
- 启动本地预览：`npm run serve`（访问 `http://127.0.0.1:4177/`）
- 部署方式：推送至 GitHub 仓库 `main` 分支后，由 `.github/workflows/deploy.yml` 自动运行测试并部署 `public/` 至 GitHub Pages。

## 当前状态

- `v0.1.0` 已发布上线（Actions Run `52509278234`：`build` / `deploy` 均成功，线上 16 项关键 HTML/CSS/JS/SVG 资源 HTTP `200` 校验通过）。

## 后续维护

- 每次改动发布时同步递增 `package.json` 版本号、`public/index.html` 中全部 `?v=` 查询参数与 `CHANGELOG.md`。
- 如需升级 `@ffmpeg/core` 版本，同步更新 `public/js/core/ffmpeg-client.js` 中的 `ENGINE_SOURCES` 与缓存键名 `CACHE_NAME`。
