# Claude Code

此 App 随包提供原版 Claude Code 2.1.109，由 Moss 桌面版的 Node 运行。需要 Moss Host API 3.28.0。

安装并启用后，可在 App 内直接发送消息、继续追问或停止回复。点击「打开终端」，或从本地会话的「更多 → 终端 → Claude Code」进入项目。也可以在新打开的 Moss 内置终端运行 `claude` 和 `claude --resume`。

默认使用 Moss 当前的模型连接。在 App 页面选择「自定义连接」可以保存模型、支持 Anthropic Messages 的 API URL 和自己的 API Key。自定义 key 由 Moss 的 App 凭据存储管理。Moss 为每个终端提供本机模型连接，关闭终端后失效。

Claude 使用 App 实例数据目录下的 config 和 home 保存历史、配置与缓存，独立页面使用 workspace 作为工作目录。CLI 的工具进程继承这个私有 HOME。项目本身的配置和文件仍可使用。首次启动时按 Claude 提示完成初始设置和目录信任选项。

上游软件许可见随包 dist/claude/LICENSE.md 和 https://code.claude.com/docs/en/legal-and-compliance 。
