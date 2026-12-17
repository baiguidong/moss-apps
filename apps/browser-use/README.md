# 网页操控 · Browser Use

由 Moss Core 统一展示的网页操控 App，不包含独立前端。启用后注册 Playwright MCP，只有实际调用网页自动化工具时才打开浏览器，在对话中完成导航、读取、截图和表单任务。需要提供 `moss.mcp/v1` 的 Moss Desktop（Host API ^3.21.0），无需安装 MCP 管理 App。

## 浏览器连接

0.1.13 需搭配实现浏览器连接验证的新版 Core 使用。在「插件 → 网页操控 → 切换浏览器」选择目标，点击「切换到…」。Moss 自动验证并在成功后切换，失败或取消则保留原设置。Playwright 会自动在临时网页上输入、点击、读取快照和截图，无需手动点击测试页。令牌与路径可在高级设置中调整。升级保留原有模式。

| 模式 | 使用方式 |
| --- | --- |
| Moss 内置浏览器（新版桌面首次安装默认） | 使用独立的 Electron 窗口，无需下载内核。每个会话独立保存登录数据。首次实际使用时自动验证。 |
| 独立浏览器 | 点击「下载并切换到独立浏览器」准备 Chrome for Testing。无需扩展，固定保留网站登录状态，并发或重复连接复用同一个实例。 |
| 日常 Chrome | 安装 [Playwright 官方扩展](https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm)，允许连接后使用原来的标签页、书签、扩展和登录状态。可在高级设置保存扩展令牌，以免重复确认。 |

无法访问商店时，在日常 Chrome 设置中选择「下载离线扩展」，参阅[安装教程](src/playwright-cdp/extension/安装说明.txt)。Chrome 策略可能限制本地安装。高级设置也支持已有 CDP 服务，验证要求目标能访问本机测试页。下文的专用浏览器指独立 Chrome for Testing。

自定义 Chrome 可执行文件时，必须同时填写已存在且已安装 Playwright 扩展的用户目录。App 校验并固定选中的现有配置，不创建空白系统 Chrome 目录。

市场提供在线包和完整离线包。在线包包含 Playwright MCP 及其依赖。首次操作网页或在服务列表主动检查专用浏览器时，App 下载并校验固定版本的 Chrome for Testing，后续复用已准备的内核。启动 Moss、加载工具目录和查看设置时保持空闲，实际网页操作才启动 Chrome。

完整离线包附带对应平台的浏览器内核。通过市场选择完整包安装，或在断网电脑的 Moss 应用页使用「本地安装 ZIP」选择整个离线包。首次使用专用浏览器时，App 自动校验并准备随包内核。

默认专用 CDP 为 `http://127.0.0.1:9222`。浏览器内核和登录配置保存在此 App 实例数据目录下的 `browser-binaries/` 与 `browser-profiles/playwright-cdp-9222/`。每个端口保留固定目录，重连和浏览器重新打开仍使用同一份登录数据；网站自身过期或要求重新认证时仍需登录。专用模式只启动受管 Chrome for Testing，不启动系统 Google Chrome。

手动退出专用浏览器后，原对话下一次网页操作会自动重新打开相同配置。恢复只发生在 CDP 建立连接时，不自动重试已发送的点击或提交；端口被其他服务占用时停止连接并报错。

输出目录为 `~/.moss/artifacts/playwright`。工具已就绪表示 MCP 工具目录可用；专用浏览器和日常 Chrome 的实际连接均在网页操作时建立。在插件详情查看工具，点击服务行主动检查 MCP；浏览器连接设置通过右侧面板修改。

关闭 App 页面不停止控制。停用 App 或关闭 MCP 保留浏览器及用户目录。旧的默认本机配置升级到受管专用模式，明确选择的日常 Chrome、CDP 地址和凭据保留。若旧版 Moss 的系统 Chrome 自动化实例仍占用端口，提示用户关闭旧窗口或更换专用端口，不自动终止任何浏览器。

## 开发与验证

在仓库根目录执行：

```sh
bun install
bun run --cwd apps/browser-use check
bun run --cwd apps/browser-use test
node scripts/package-app.mjs --app moss.browser-use
python3 apps/browser-use/scripts/package-offline.py artifacts/moss.browser-use/0.1.13/moss.browser-use-0.1.13-darwin-arm64.zip
node apps/browser-use/scripts/verify-host.mjs
node apps/browser-use/scripts/verify-browser-startup.mjs
node apps/browser-use/scripts/verify-managed-browser.mjs
node apps/browser-use/scripts/verify-extension.mjs
```

Host 验证使用相邻 Moss 仓库，可用 `MOSS_CORE_ROOT` 指定路径，需已有 `ui/electron-direct.mjs`。使用临时 App 数据和专用浏览器测试目录，不写入已安装 App 的配置。Core 负责表单渲染；字段、条件和读写动作在 Manifest 与 schemas/connection.json 中声明。结果写入 `artifacts/moss.browser-use/verification/<version>/`。

本版本要求 Moss Host API >=3.21.0，展示入口为插件 → 网页操控。旧安装需更新 App 包；查看和保存设置不会启动 MCP 或打开浏览器。
