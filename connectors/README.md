# 添加连接器

在 [connectors.json](connectors.json) 的 connectors 数组中追加一项即可。普通 HTTP 服务不需要创建目录。

```json
{
  "id": "demo",
  "name": "示例服务",
  "category": "development",
  "mcp": {
    "mcpServers": {
      "demo": { "type": "http", "url": "https://example.org/mcp" }
    }
  }
}
```

只维护 id，内部自动生成 moss.connector.demo，初始版本为 1.0.0。运行配置或资源更新时递增该条 version。CLI 使用 cli.init、cli.auth、cli.status 等平台配置，参考 yunke-cli。可组合 mcp 与 cli。凭据只声明输入模板，严禁提交用户密钥。新目录首次使用需要重新登录，不迁移旧账号。

图标可引用 tool-apps/demo/resources 下的相对路径。技能声明使用 connector.skillNames，对应 tool-apps/demo/connector/.moss/skills 下的目录。mcpServers 顶层形式用于具有原生工作区授权的文件系统等本地服务，不与 mcp 混用。

本地 MCP 需要随包分发程序时，将构建好的文件放到 `tool-apps/<id>/runtime/`，通过 `@app/runtime/` 引用。市场对这些文件签名，启用时下载。构建示例见 [Godot](../tool-apps/godot/README.md)。

在仓库根目录执行 `bun test --timeout 60000 ./scripts/connector-apps.test.ts`。Pages 工作流在生成应用索引后自动签署 v1/connectors.json。连接器无需创建 GitHub Release。
