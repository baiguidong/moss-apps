# 免费模型

在 Moss Desktop 导入安装包后，从「更多 → 免费模型」打开。App 会启动内置的 Our Free Model 服务并进入「账号渠道」。点击「连接」使用对应供应商的登录流程，部分渠道会在系统浏览器中完成授权。

App 使用自己的数据目录保存账号与设置。此前通过 `npx` 启动的服务使用单独的数据目录。退出 Moss 或停用 App 时，内置服务会关闭。

## 开发

```sh
bun install
bun run --cwd apps/free-models check
bun run --cwd apps/free-models build
node scripts/package-app.mjs --app moss.free-models
```

安装包包含固定版本 `our-free-model-standalone@1.2.7` 及其网页资源。管理页面通过本机回环地址嵌入 Moss，打开 App 即可使用。
