## 0.3.7

- Windows 和 macOS 支持按按钮名称连续点击。每一步重新核对进程、窗口和控件，遇到变化时停止。完成后返回实际按钮顺序、界面读数和可用截图。
- 同一会话追问时，可在 10 分钟内继续操作上次成功使用的窗口。每次重新检查授权，执行后释放控制。
- Windows 复用进程查询程序，减少逐次点击时的全量扫描。macOS 支持本地化应用名称，台前调度下截图尺寸异常时尝试重新读取，无法校准的预览图禁用坐标点击。
- 使用更新后的 Moss Core 构建。若当前 Moss 已加载旧版电脑操控驱动，请在升级后完全退出并重新打开 Moss。

## 0.3.6

- macOS 窗口截图流启动失败时只重试读取，仍失败时尝试已授权窗口的独立预览。禁止按预览图坐标点击。

## 0.3.5

- 在已初始化 AppKit 的主线程创建单窗口预览。预览进程异常退出时，保留辅助功能读数并暂停补图，直到重新检查驱动。

## 0.3.4

- macOS 台前调度下，缩略图与窗口尺寸不一致时尝试获取该窗口的独立预览，不按缩略图坐标点击。
- 减少应用启动后的重复扫描，取消后台窗口每次读图的重复等待。

## 0.3.3

- macOS 窗口缩放期间在本地重读。像素坐标不可靠时禁止坐标输入，并在首次具名点击前重新获取辅助功能快照。
- 紧凑输出省略驱动重复的快照提示，保留显示文字与控制警告。

## 0.3.2

- macOS 识别应用本地化名称，等待启动动画结束后再读取窗口。
- 同一会话可用一次调用继续操作上次的窗口。每轮重新确认权限、窗口和控件，执行后读取界面并释放控制。
- 继续按需加载工具，未使用电脑操控的会话无需携带完整工具定义。

## 0.3.1

- 打开应用时自动读取唯一可见窗口。连续点击支持在同一窗口按按钮名称依次执行，检测到目标或窗口变化时停止。
- 保留紧凑模式中的显示文字。末次点击后返回截图和实际按钮顺序，便于核实操作效果。
- Windows 复用进程查询程序，逐步核对目标进程与窗口，减少重复枚举。

## 0.3.0

- Upgrade the embedded Cua Driver and Node SDK to 0.88.0. Keep hotkey support via press_key.
- Ship single-architecture Mac binaries and the Windows CLI with UI Automation.
- Reuse the macOS helper while querying live process identity at every authorization boundary.

## 0.2.9

- Speed up repeated macOS actions by reusing app discovery while checking the live process, window and target before each action.
- Add compact control trees, smaller screenshot previews and optional post-action observations with incremental updates.
- Support batches of two to five independent background actions. Stop on target changes, window changes or focus warnings.

## 0.2.8

- Fix the Windows driver console, discover Start menu apps, and bind packaged app grants to their own windows. Enable the native tool in local interactive sessions.

## 0.2.7

- Rebuild against Moss Core 0.1.25 and refresh the shared appearance/runtime snapshot.

## 0.2.6

- Rebuild against Moss Core 0.1.24 and refresh the shared appearance/runtime snapshot.

## 0.2.5

- Rebuild against Moss Core 0.1.23 and refresh the shared appearance/runtime snapshot.

# Changelog

## 0.2.4

- 同步 Moss Core 外观设置、字体和主题变量。

## 0.2.3

- 从插件详情的右侧面板打开专用功能页，由 Core 统一展示介绍、权限与工具。
- 移除重复通用设置，保留业务配置、数据与权限；需要 Host API 3.22.0。


## 0.2.2

- 首屏直接执行真实权限检查，避免已授权环境短暂显示为未授权。

## 0.2.0

支持 Windows 10/11 x64 和 Mac Intel；按 Windows x64、Mac Apple Silicon、Mac Intel 独立构建及签名。市场自动下载对应平台安装包，安装器校验签名绑定的平台。需要 Host API 3.3。

Windows 接入 UI Automation、窗口截图、点击、中文输入和快捷键；按真实进程路径识别授权目标，校验进程创建时间；增加 invoke/expand 与 win 修饰键。设置页显示 Windows 系统能力，保留 Moss 外观联动。源码包记录构建平台，CI 汇集已验证的各平台产物后统一发布。

## 0.1.1

设置页接入 Moss 外观设置及实时事件，统一颜色、字体、按钮、边框和四种背景；补齐窄屏布局。签名校验失败时显示可操作的中文提示，避免停留在连接状态。提供受 Host 信任的签名安装包。

## 0.1.0

从 Moss Core 迁移电脑操控。保留 Cua 0.34.0 的窗口观察与控制能力，独立提供设置和驱动依赖。
