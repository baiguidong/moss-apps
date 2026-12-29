# 电脑操控 · Computer Use

开发与验收参考 [0.3.0 升级方案、Moss Core 安装与真实 CDP 对比规程](docs/upgrade-0.3.0.md)。

### macOS 工具链复测

[0.3.0 实测数据与 Codex 对照](docs/benchmark-0.3.0.md)

在 moss-apps 仓库根执行，使用相邻 moss 主仓库的 Electron 和 Host。脚本用临时密钥签名隔离副本，通过 CDP 调用测试页面、Core 工具入口和实际驱动，操作独立 AppKit 窗口。需要授予测试宿主辅助功能与屏幕录制权限。每轮输出 full、ax、type_text 毫秒数，预热两轮。不含模型推理和正式发布者验证。

```sh
node ../moss/ui/node_modules/electron/cli.js apps/computer-use/scripts/benchmark.electron.mjs --core="$PWD/../moss" --package="$PWD/artifacts/moss.computer-use/0.3.0/package-darwin-arm64" --runs=20
```

## 连续操作

模型可在 `get_window_state` 中使用 `compact: true`。返回的 `tree` 每行以数字索引开头，把该数字作为字符串传给 `element_token`，同时传入本次的 `snapshot_id`。保留旧的详细模式用于精确位置、范围和层级检查。紧凑模式仅在尺寸相同且数据更小时把 PNG 转为 JPEG。可用 `max_image_dimension` 指定长边 512 至 1440 像素，预览建议 768。操作后回读沿用这两个设置。点击坐标以返回图片为准。

用 `since` 指定上一次观察的快照，或在动作中使用 `observe_after: "diff"`，可只取控件变化。出现 `delta` 时按索引替换变化行并移除 `removed` 中的索引，详细模式还需使用 `tokens` 刷新未变化控件的令牌。无基准、已过期、结果降级或未能节省文字时返回全部可用控件。控件树可能缺少静态文字，验证图形和缺失的文字时应回读截图。

`batch` 接受同窗口 2 至 5 个独立的后台操作。每个步骤仅传初始快照中具名控件的 `element_token` 和 `click`、`type_text` 或 `set_value` 对应的必要参数。每步后重新读取并核对目标。相同的连续结果以 `steps` 标明步骤号。中断时检查 `stopped_at` 和已有结果，切勿重放整个批次。涉及提交、页面跳转或依赖上一步结果的任务使用单步操作。

macOS 动作可通过有效快照复用已核验的应用标识和唯一名称，每步仍核对进程、窗口和控件。检测到应用可见窗口集合变化，或驱动报告新窗口、前台切换时，停止后续批量动作。弹窗可能在最后一次核对与点击投递之间出现，批量操作仅适用于可独立执行的低风险步骤。

在同一控制会话中，优先复用 `list_apps` 返回的准确 `bundleId` 和选定的 `window_id`。macOS 只缓存应用发现结果，每个操作仍会核验进程、启动时间、可执行文件路径和窗口归属。遇到多实例或进程更换时停止操作，重新列出应用和窗口。构建 Mac 包需要 macOS 和带 Swift 编译器的 Xcode 命令行工具。查询程序随包交付，用户无需安装编译器。

需要验证动作时，可在动作请求中加上 `"observe_after":"ax"` 获取控件树，或用 `"observe_after":"full"` 同时获取截图。动作结果之后附带同窗口的新快照，下一次动作直接用新快照的标识和元素。每个快照最多使用一次，有效期 60 秒。省略此字段则单独调用 `get_window_state`。回读失败时先检查当前窗口，避免重复提交、输入或点击。

## 安装与开发

在 Moss 中安装、启用本 App，在会话中选择“电脑操控”，并打开「插件 → 电脑操控 → 系统权限与控制」完成系统能力检查。第一次操作目标应用时，Moss 会询问本次会话或持久授权。前台键鼠单独按本次运行授权，可随时使用 Moss 的停止控制按钮。

支持 Windows 10/11 x64 和 macOS 14+（Apple Silicon、Intel），固定 Cua 0.88.0。工具 ID 为 `computer_use`，模型名称为 `computer_use`。输入形如 `{"request":{"action":"list_apps"}}`。完整动作定义见 `schemas/computer-use.json`，操作指引见 `assets/instructions.md`。

App 拥有 Cua 二进制、SDK、策略、窗口/快照适配、工具契约和设置页。Host API 3.3 提供可信原生入口、会话上下文、授权、全局控制占用、停止和生命周期。原生入口在 Electron 主进程加载，是可信执行域；它不具备普通 Backend 的进程隔离。主线程同步挂死或 native crash 无法由同线程定时器恢复。

本 App 要求受信任的发布者签名，并由 Host 允许该发布者运行原生适配器。普通未签名开发包可供检查源码，但不会暴露或执行原生工具。已加载的原生驱动更新后需重启 Moss；后续驱动更新无需重新发布 Moss（首次安装 0.2.0 需升级至 Host API 3.3）。卸载先停止控制，已加载版本文件在下次启动清理。

设置页通过 `app.getInfo().appearance` 和 `events.on('appearance')` 跟随 Moss 的深浅色及默认、网格、圆点、渐变背景。只有 Moss 选择“跟随系统”时才响应系统主题变化。

开发：仓库根执行 `bun install --frozen-lockfile`，本目录执行 `bun run check`、`bun run test`、`bun run build`。修改 schema 或 prompt 后先执行 `bun run generate`。构建按包内 manifest.platforms 选择目标平台（开发构建默认本机），下载固定版本并校验 SHA-256；安装包包含完整原生依赖，运行时不访问 npm 或 GitHub。第三方许可证随二进制和依赖保留在 `dist/native/`。

生成含完整可重建源码的本地包：仓库根执行 `bun run package -- --app computer-use`。正式签名使用仓库已有的发布流程；本地测试使用隔离的临时密钥，不写入用户信任配置。

可安装并运行原生驱动的包必须使用现有发布密钥：在已提交的干净 App 仓库和已固定的干净 Core 子模块中，设置 `MOSS_APP_SIGNING_PRIVATE_KEY_FILE` 后执行 `bun run package -- --app computer-use --require-signature`。签名不会自动发布。遇到 `Native adapters require a trusted signature from a Host-approved native publisher` 时，应更换为受信任的签名包；反复申请 macOS 权限不会解决包签名问题。

页面验证：先运行 `bun x vite build`，再用 Electron 执行 `scripts/verify-ui.electron.mjs`。该验证使用模拟 Host，覆盖主题事件、系统模式、四种背景、窄屏、开关操作、签名错误与恢复，不操作桌面目标应用。

Windows 使用 UI Automation 与 D3D 屏幕捕获，不显示 macOS 权限按钮。普通用户模式支持同等权限的应用；管理员应用可能拒绝控制，UAC 安全桌面不支持，App 不会自动提权。运行应用按实际可执行路径授权，并核对进程创建时间，防止同名程序或 PID 复用导致误控制。`bundleId` 保留兼容字段名，在 Windows 上是 App 生成的不透明标识；模型不能传任意路径或 PID。安装的 UWP 启动入口与实际运行程序分别授权；启动后重新列出应用。含参数的桌面快捷方式暂不直接启动，但已运行的应用仍可控制。

每个平台独立打包和签名：`bun run package -- --app computer-use --platform win32-x64 --require-signature`，Mac 将目标替换成 `darwin-arm64` 或 `darwin-x64`。文件名带平台后缀，互不覆盖；包内源码记录目标平台，可用 `node scripts/verify-source-package.mjs --app computer-use --platform win32-x64 --rebuild --require-signature` 重建核验。CI 在三个平台构建，并在 Windows Electron 中校验原生加载、截图和中文输入；所有任务通过后统一发布。市场按 Host 的 OS/CPU 选择包，手动装错平台也会被拒绝。Windows ARM64 原生包暂未发布。

本版本要求 Moss Host API >=3.25.0，展示入口为插件 → 电脑操控 → 系统权限与控制。位置由 Manifest 声明；旧安装需要更新后生效。
