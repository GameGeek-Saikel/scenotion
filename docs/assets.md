# 素材与字体

**简体中文** · [English](./assets.en.md)

请将个人项目媒体、录音、本地字体和生成文件保存在版本控制之外。编辑器随附[插件插图](../plugins)等界面资源。新增第三方资源时，请在[第三方声明](../THIRD_PARTY_NOTICES.md)中登记。

## 字体

- 项目可通过 CSS 或 URL 加载云字体，也可使用 npm 字体包或本地字体文件。请将本地字体放入 Git 忽略的目录。
- Scenotion 默认不提供、打包、缓存或授权字体。预览和渲染前只等待项目声明的字体。必需字体加载失败时，渲染应明确报错，避免意外替换字体。
- 项目作者负责确认字体许可。随项目分发字体时，请在本文或 `LICENSES/` 目录中记录名称、版本、来源和许可证。

当前范围不包括字体管理器、字体缓存服务和字体许可的持续集成检查。

## Git 忽略的目录和文件

仓库的[忽略规则](../.gitignore)覆盖以下路径。

    voiceover/
    assets/private/
    assets/local/
    output/
    reviews/*.mp4
    reviews/*.m4v
    public/generated/
    public/fonts/
    .cache/

## 旁白

个人录音默认保密。

- 项目库把录音存放在各项目的 `Media/` 目录中。内置开发项目使用 `voiceover/`。
- 请勿把个人录音提交到 Git。分享[项目备份](./projects.md#历史和备份)前，检查其中的录音和原始媒体。
- 授权 MCP 客户端访问项目文本前，请先了解它如何处理数据。

## 其他媒体

- 将本地视频、音频和图片放入 Git 忽略的目录。
- 共享项目仅接受 MIT、Apache、BSD、ISC、OFL、CC0 或已按要求署名的 CC BY 素材。请勿使用专有素材、带有 NC 或 ND 限制的素材、许可不明的素材或个人素材。
- 在测试运行时生成测试数据，例如正弦波 WAV 文件，避免将它们提交到仓库。
- [内置样片](../src/projects/seed-geometry.ts)包含可再分发的微距视频、分镜图和音频，支持离线使用。详见[素材记录](../content/seed-geometry/ASSETS.md)。浏览器测试在临时目录中安装可编辑副本。

## 许可声明

Scenotion UI 分支保留 [Motion Canvas 的 MIT 声明](../packages/scenotion-ui/LICENSE)。Scenotion 的修改采用 [MIT](../LICENSE)。请在[分支说明](../packages/scenotion-ui/NOTICE.md)中记录改动。
