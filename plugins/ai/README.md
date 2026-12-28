# AI 视频制作

![图标](icon.svg)

在**配置**中查看 MCP 连接示例，选择授权方式。连接后可让客户端编写分镜、调整时间轴或检查导出结果。点击项目库或编辑器顶栏的 **MCP** 可查看并处理请求。模型和凭据由客户端管理。

## 入口

- [editor](src/editor.tsx)
- [server](src/server/index.ts)

[插件清单](plugin.json) 声明版本、入口和依赖。此内置插件可使用 Scenotion 宿主接口。

## 本地化

在 [locales](locales/) 下维护各语言的 ai.cliff（MF2）。在仓库根目录运行 npm run catalogs:sync 同步词条。

## 预览

![ai](previews/ai.png)
