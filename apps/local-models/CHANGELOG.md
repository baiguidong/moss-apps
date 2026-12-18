# 更新记录

## 0.3.0

- 接入固定版本的 Opensky Speech、LocalCommands、视觉工具协议和动作校验源文件。
- 增加本地屏幕捕获、缩略图处理和 Qwen 视觉动作计划。
- 敏感动作经过 Opensky cost 标记，增加 App 内确认后执行。
- 增加 Moss trusted native adapter、`desktop:control` 权限和 UI 语音回合绑定。

## 0.2.0

- 增加语音服务、视觉模型服务和 Opensky 电脑语音控制三个独立开关。
- 开启 Opensky 时自动启动已下载的两个模型服务，关闭后保留基础服务。
- 明确语音文字默认只在本地 App 内处理，不绑定隐藏的 Moss 会话。

## 0.1.1

- 语音采集改为 Opensky 的 20 ms AudioWorklet、音量门限、停顿预转写和取消流程。
- 增加断流保护、语言选择和打开后自动监听设置。
- 同步更新 Whisper 服务和 App 状态契约。

## 0.1.0

- 在 App 内下载、暂停、删除、启用和停用 Qwen3-VL 2B、4B、8B 与 Whisper 模型。
- 通过本机 API 连接 Moss 的模型配置，并提供 Whisper WAV 转写调用示例。
