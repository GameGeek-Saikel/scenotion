# Scenotion

基于 Motion Canvas 的本地多语言视频编辑器。共用一条剪辑时间轴，分别制作各语言的旁白、字幕、动效和封面。

## 启动编辑器

使用 Node.js 22（至少 22.12）、24 或 26 及以上版本、npm 10 或更高版本，以及 Chrome 或 Edge。

选择已发布的渠道安装。日常使用推荐 `latest`，其中通常包含候选版（如 `1.0.0-rc.2`）或正式版。渠道与版本号后缀独立。

~~~bash
npm install -g @gamegeek-saikel/scenotion@latest
scenotion start
~~~

如需切换渠道，使用 `npm install -g @gamegeek-saikel/scenotion@beta` 安装测试版，或使用 `npm install -g @gamegeek-saikel/scenotion@alpha` 安装实验版。可用渠道取决于已发布的版本。

首次启动需要联网。启动器在用户主目录的 `.scenotion/runtime/` 下解压随包提供的源码，按锁文件安装依赖并构建界面。以后启动会复用同一版本的运行环境。打开终端显示的本地地址，选择 **Seed Geometry** 体验内置样片。按 **Ctrl+C** 停止服务。

[使用指南和源码](https://github.com/GameGeek-Saikel/scenotion) · [更新日志](https://github.com/GameGeek-Saikel/scenotion/blob/main/CHANGELOG.md)

## English

Scenotion is a local multilingual video editor built on Motion Canvas. Install the default channel with the commands above, or choose `@beta` or `@alpha` when available. The first start downloads locked dependencies and builds the UI in `~/.scenotion/runtime/`. Open the URL printed in the terminal in Chrome or Edge. Press **Ctrl+C** to stop the service.
