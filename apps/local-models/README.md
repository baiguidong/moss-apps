# 本地模型

在 Moss 的「更多」中打开「本地模型」，按需下载并启用一个 Qwen3-VL 和一个 Whisper。语音服务和视觉模型服务可以分别开启，作为本机基础服务供其他应用使用。开启 Opensky 后，App 会检查并自动启动这两个已下载的服务，再进入电脑语音控制模式。关闭 Opensky 不会停止单独开启的基础服务。页面显示文件大小、下载进度和本机可用空间。暂停后的下载可以继续。模型文件存放在 App 数据目录。

| 模型 | 下载大小 |
| --- | ---: |
| Qwen3-VL 2B Instruct | 1.93 GB |
| Qwen3-VL 4B Instruct | 3.34 GB |
| Qwen3-VL 8B Instruct | 6.19 GB |
| Whisper Tiny | 78 MB |
| Whisper Base Q5 | 60 MB |
| Whisper Base | 148 MB |
| Whisper Small Q5 | 190 MB |
| Whisper Small | 488 MB |
| Whisper Medium | 1.53 GB |
| Whisper Large v3 Turbo Q5 | 574 MB |
| Whisper Large v3 Turbo | 1.62 GB |
| Whisper Large v3 | 3.10 GB |

Qwen 的 GGUF 权重与视觉组件来自固定摘要的 [Ollama 模型文件](https://ollama.com/library/qwen3-vl/tags)。Whisper 沿用 [Opensky 使用的 Hugging Face 仓库与修订](https://huggingface.co/ggerganov/whisper.cpp/tree/5359861c739e955e79d9a303bcbc70fb988958b1)，官方地址连接失败时自动尝试镜像地址。下载完成和启用前都会校验 SHA-256。

## 连接 Moss Core

启用 Qwen 后点击「连接方式」。在 Moss 的模型设置中开启「使用本地模型配置」，填入显示的本机地址、API Key 与模型名称。Moss Core 走 Anthropic Messages 的 `/v1/messages`，同一服务也提供 OpenAI 兼容的 `/v1/chat/completions`。默认上下文为 8192 token。

App 顶部的「上下文长度」可以选择 8K、16K、32K、64K 或 128K。视觉模型运行时不能修改此项，修改后停用并重新启用视觉模型才会使用新值。上下文越长，模型启动和推理占用的内存越多。

## 接入 Whisper

启用 Whisper 后点击「连接方式」。App 显示带本机访问前缀的 HTTP 地址。切换 Whisper 模型时沿用该地址。

- `GET <baseUrl>/health` 返回 `{"status":"ok"}` 时可以开始转写。
- `POST <baseUrl>/inference` 使用 `multipart/form-data` 上传 16 kHz 单声道 WAV。提供 `file`、`response_format=json`、`language=auto`，并从 JSON 的 `text` 字段取结果。
- App 内语音采集、分帧和断句沿用 Opensky 的本地处理方式，再把每句封装成 WAV 调用此接口。

下载并启用 Whisper 后，页面会启用「开启麦克风」。点击后 App 请求麦克风权限，使用 Opensky 相同的 16 kHz 单声道 PCM 和 `AudioWorklet`，每 20 ms 处理一块音频。连续 4 块超过音量门限才开始一句话，连续 13 块静音结束一句话。停顿达到 6 块时先在本地预转写，用户继续说话会取消这次请求，停顿完成后复用结果或重新转写。空结果会丢弃，最终文字留在本地 App 内处理。麦克风断流 5 秒会自动释放录音。原始音频不会离开本机。

Opensky 电脑语音控制是独立开关。它要求视觉和语音服务都已就绪，打开时会自动拉起两个服务，并启用 Moss trusted native adapter。语音指令会经过 Opensky 的快捷命令、动作白名单和本地 Qwen 视觉请求，输出经过校验的动作计划。无风险动作会直接执行，敏感动作会在 App 内显示确认；桌面控制仍受 `desktop:control`、Accessibility 和屏幕录制权限约束。详细边界见 [Opensky 本地语音控制接入方案](../../docs/opensky-local-control-plan.md)。

语音设置沿用 Opensky 的语义。识别语言默认为「自动」，也可以选择中文、英语、日语、韩语、西班牙语、法语或德语；「打开后自动监听」默认关闭，避免启动 App 时直接弹出系统麦克风授权。

```sh
curl -fsS "${WHISPER_BASE_URL}/inference" \
  -F 'file=@command.wav;type=audio/wav' \
  -F response_format=json \
  -F language=auto
```

## 构建和安装

当前 App 平台为 Apple Silicon Mac（macOS 13.3 或更高版本，并满足 Moss 自身要求）。构建机需要 Bun 1.3.10、Node.js、CMake 和 Xcode 命令行工具。ZIP 包含 llama-server、whisper-server 和运行所需的库。

```sh
bun run package -- --app local-models
```

在 Moss 的 App 管理中导入生成的 ZIP。两个服务只监听 `127.0.0.1`。关闭 App 页面后服务继续运行，可在页面里手动停用。退出 Moss 或停用 App 时服务关闭。

## 桌面控制授权

Opensky 的桌面控制属于 Moss native adapter。使用受信任签名的发布包会直接运行。未签名 App 第一次启用桌面控制时，Moss Host 会弹出确认，允许后会按当前 App 版本记住授权，后续不会重复询问。拒绝确认时不会加载桌面控制，App 升级后需要重新确认。无论签名状态如何，仍需授予 macOS Accessibility 和 Screen Recording 权限。
