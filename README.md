<div align="center">

<img src="public/img/logo-line.svg" width="140" alt="夜映 NightReel logo">

<h1>夜映 · NightReel</h1>

<p><b>本地多媒体管理与私人放映室 —— 音频 / 视频 / 图书 / 图片，文件不搬家、不转码。</b></p>

<p>一弯月牙环抱播放键：夜是收藏的时光，映是放映的仪式。</p>

<p>
<a href="https://github.com/rachavip/night-reel"><img src="https://img.shields.io/badge/GitHub-rachavip%2Fnight--reel-181717?logo=github&logoColor=white&style=flat-square" alt="GitHub 项目页"></a>
<a href="version.json"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Frachavip%2Fnight-reel%2Fmain%2Fversion.json&query=%24.version&label=version&color=E9A23B&style=flat-square" alt="version"></a>
<a href="https://github.com/rachavip/night-reel/pkgs/container/night-reel"><img src="https://img.shields.io/badge/ghcr.io-rachavip%2Fnight--reel-2496ED?logo=docker&logoColor=white&style=flat-square" alt="ghcr"></a>
<img src="https://img.shields.io/badge/docker%20compose-v2-2496ED?style=flat-square" alt="compose">
<img src="https://img.shields.io/badge/node-22-339933?logo=node.js&logoColor=white&style=flat-square" alt="node">
<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-8A7256?style=flat-square" alt="license"></a>
</p>

</div>

---

## 它是什么

夜映是一个部署在 NAS 上的本地多媒体管理系统（PC 上装了 Node.js 也能直接跑源码，但没有一键安装包）。它不搬家、不转码、不联网刮削——直接扫描你已有的文件夹，把每个文件夹变成一张作品卡片，点开就是播放页。

- **主页**：类似哔哩哔哩首页的卡片网格，封面 + 标题 + 集数 + 类型角标，支持分类筛选与搜索
- **播放页**：左侧按类型渲染（视频播放器 / 音频播放器 / 图书阅读器 / 图片查看器 / 网页视图），右侧是分集列表
- **笔记区**：每一集下方有独立笔记区，支持文字 + 截图，可带时间戳一键跳回播放位置
- **续播**：自动记忆每个分集的播放进度，下次从上次的地方继续

## 核心特性

| 特性 | 说明 |
|---|---|
| 零侵入 | 只读扫描媒体目录，笔记、进度、简介、封面全部存独立 data 目录，不污染原始文件 |
| 按需扫描 | 点开哪层扫哪层，上千集的大目录也不会卡住；主页「刷新库」增量补新卡片 |
| 数字排序 | 分集按编号数字升序严格排列，缺号跳过、空文件夹保留占位；文件夹排前面（字母序）、单文件在后，编号位数跟总数走（9 个编 1~9、99 个编 01~99） |
| 可折叠列表 | 文件夹名浅青底药丸标注、默认展开下级文件，单击文件夹名即可收起/展开；编号用小号芯片样式和文件名明显区分 |
| 深层浏览 | 分集树不限层数递归，深层目录也能逐级展开；自动跳过软链接并防止目录绕圈，空文件夹保留占位 |
| 复古图标 | 音频、视频、PDF、epub、压缩包五类文件使用经典软件图标，统一 16~18px 显示，一眼分辨类型 |
| 按类型渲染 | 视频、音频（含无损 FLAC/APE）、图片、PDF/TXT 等文档、网页，都能在左侧打开 |
| 视听播放器 | 对齐哔哩哔哩样式：图标化悬浮控制条、贴顶进度条、双击快进快退（左退 5s / 右进 5s / 中全屏）、倍速竖排菜单、音量竖条、中央播放反馈动画；空格暂停、←→ ±5s、↑↓ 音量、F 全屏、W 宽屏 |
| 播放设置 | ⚙ 弹层 + 「更多播放设置」完整面板：画面镜像、单集循环、自动连播（滑动开关样式）、视频比例（自动/4:3/16:9）、关灯模式（页面变暗聚焦播放器）、宽屏模式（播放器铺满全窗） |
| 标题完整展示 | 分集标题保留原始文件名全名，不做截断省略；音频窗口紧凑布局，标题超宽自动跑马灯滚动（先显示开头停一拍，匀速滚到结尾再停，循环往复） |
| 图片查看器 | 打开即撑满窗口（完整可见的前提下放到最大）；滚轮无级缩放（以光标为锚点，0.1x~15x）、按住拖动平移、双击或「适应窗口」一键复位；支持 `&ep=N` 直接打开第 N 条分集 |
| PDF 阅读器 | 自建阅读器：默认按宽度撑满、上下滚动，页码跳转、步进缩放、自动翻页（1x/2x/4x），滚到底继续滚自动翻页 |
| 简介可编辑 | 每部作品的简介扫描时自动生成初稿，可手动编辑保存，重扫不覆盖手动内容 |
| 封面三级 | 文件夹自带 cover.jpg → 截取首帧 → 手动上传或填图片网址 |
| 媒体库收编 | 只添加父路径即可，子文件夹自动收编统一管理；重复添加相同路径会明确提示「已有相同路径」，多条独立路径各自成库互不干扰 |
| 路径自动换算 | 试扫/添加时直接填 NAS 原生路径（如 `/vol1/1000/视频`）也行，后端读容器挂载表按路径段匹配翻译成挂载路径（中文路径、飞牛 `/vol1` 前缀都支持）；设置列表显示你填的原始路径，失效的媒体库标红提醒 |
| 设置后台 | 独立 `/settings` 页 + 密码门禁（默认 admin123，可改），集中管理媒体库与外观 |
| 外观定制 | 默认深色「夜」主题，另有「纸」「墨」两套配色可选；壁纸自由换（图片链接或本地图片自动压缩）；站名随便改 |
| 构建期混淆 | Docker 镜像内的 server 与前端脚本在构建时自动混淆，仓库里保存的始终是可读源码 |
| 版本徽章 | 顶栏显示当前版本，一键对比 GitHub 检查更新 |
| 内置演示库 | 全新部署自动挂载使用指南、示例音频、示例图片，开箱即用 |

## 快速开始（Docker Compose）

> **这就是本项目首要且唯一实测验证的部署方式**：作者只有一台飞牛 NAS 用于实测，所有版本验证都在「docker-compose.yml + 官方镜像」这条路上完成。按本节步骤部署即可获得与作者完全一致的行为；图形界面等其他部署途径未经过实测，仅供参考。

```bash
mkdir -p /vol1/1000/docker/night-reel
cd /vol1/1000/docker/night-reel
```
创建部署目录并进入。

```bash
curl -fsSL -o docker-compose.yml https://raw.githubusercontent.com/rachavip/night-reel/main/docker-compose.yml
```
下载 compose 编排文件。

编辑 `docker-compose.yml`，把媒体目录挂载改成你 NAS 上的实际目录（**冒号前面换成自己的影音目录**，冒号后面的 `/media` 是容器内固定挂载点，别动）：

```yaml
volumes:
  - ./data:/app/data
  - /vol1/1000/视频:/media   # ← 冒号前面换成你的影音目录
```

```bash
docker compose up -d
```
拉取镜像并启动容器。

```bash
curl http://localhost:8422/api/version
```
验证部署，返回版本号即成功。

浏览器打开 `http://<NAS局域网IP>:8422` 即可使用。

> **路径说明**：Docker 版只能访问挂载进容器的目录。NAS 原生路径（如 `/vol1/1000/视频`）挂载到 `/media` 后，网页里填 `/media` 或直接填 `/vol1/1000/视频` 都可以——后者由后端按容器挂载表自动换算（中文路径已支持）。设置列表显示的是你填的原始路径。只加父路径就够了，子文件夹不用重复添加，会自动收编到父路径名下。输入 `/` 点试扫可查看容器内实际可用的目录。

## 使用指南

1. **添加媒体库**：顶栏「添加媒体库」→ 输入挂载路径（如 `/media`）→ 试扫一层 → 默认勾选的就是「把此路径本身添加为媒体库（推荐）」，直接确认即可；子文件夹也可以单独勾选批量添加。只加父路径，子文件夹自动收编
2. **浏览作品**：主页每个文件夹一张卡片，按类型角标区分视频 / 音频 / 图书 / 混合；点开作品后按层级逐级进入（一级条目 → 里面的内容再展开二级，以此类推）
3. **播放与笔记**：播放页右侧选集，左侧内容下方记笔记；笔记自动带当前播放时间点，点击时间戳跳回对应位置。播放器操作：单击画面暂停/播放，双击画面左/右侧快退快进 5 秒；空格暂停、←→ 快退快进、↑↓ 音量、F 全屏、W 宽屏；控制条右下 ⚙ 可调画面镜像、单集循环、自动连播、视频比例、关灯模式，音频窗口功能与视频一致（标题超宽自动滚动）
4. **编辑简介**：播放页标题下方的简介区域可直接编辑保存
5. **后台设置**：浏览器打开 `http://<NAS局域网IP>:8422/settings`，默认密码 `admin123`（登录后可在页内修改）——里面管理媒体库和外观（站名 / 主题 / 壁纸）

## 技术栈

Node.js + Express + 原生前端（无框架、无构建步骤），轻量 JSON 存储。镜像基于 `node:22-alpine`，压缩后约 80MB。

> **关于代码保护**：本项目公开仓库中的源码保持可读；Docker 镜像构建时，`server/` 与 `public/js/` 会被 [javascript-obfuscator](https://github.com/javascript-obfuscator/javascript-obfuscator) 就地混淆后再交付，混淆器本身不会残留在镜像里。

## 本地开发

```bash
npm install
npm start
```
默认监听 `8422` 端口，浏览器打开 `http://localhost:8422`，后台在 `http://localhost:8422/settings`。

## 版本

版本号以仓库根目录的 `version.json` 为唯一版本源，每次推送 +0.1。应用内顶栏徽章可随时对比 GitHub 检查更新。

## License

MIT
