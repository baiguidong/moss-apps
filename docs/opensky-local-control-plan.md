# Opensky 本地语音控制接入 Moss 方案

## 可行性结论

这套方案可以实现，但需要把“两个本地模型服务”和“Opensky 电脑控制”当成两层能力。当前 `local-models` 已经具备模型文件的断点下载、SHA-256 校验、单个视觉模型和单个语音模型的独立启停，以及本机 API。它适合作为基础服务 App。

Opensky 的完整电脑控制不能只靠普通 App Backend 完成。`app/native.js` 会直接产生系统输入，必须迁移到 Moss 的可信 `nativeAdapter`，由 Host 管理 Accessibility、Screen Recording、桌面占用、取消和紧急停止。视觉截图可以由 Backend 通过 `moss.platform/v1` 获取，截图和模型请求仍然留在本机。

因此本计划的可行版本分为两步。第一步先完成本地模型服务和三开关编排。第二步再把 Opensky 的原生控制和视觉动作循环接入 native adapter。没有第二步时，只能提供转写和视觉 API，不能宣称已具备安全的 PC 控制。

## 三个开关

App 内固定提供三个互相可解释的运行开关。

| 开关 | 作用 | 依赖 |
| --- | --- | --- |
| 语音服务 | 启动一个已下载的 Whisper，并提供本机转写 API | Whisper 模型已下载 |
| 视觉模型服务 | 启动一个已下载的 Qwen3-VL，并提供本机视觉 API | Qwen3-VL 权重和 mmproj 已下载 |
| Opensky 电脑语音控制 | 开启语音采集、快捷命令、视觉动作和安全确认 | 上述两个服务均已就绪，另需 native adapter 权限 |

语音服务和视觉模型服务可以单独开启，供其他本机应用使用。关闭 Opensky 不会停止这两个基础服务。开启 Opensky 时不自动下载模型，只会自动启动已下载的两个服务。缺少任意模型时，开关保持关闭并明确提示先下载。Opensky 开启期间不允许单独切换其依赖模型，避免控制会话在中途失去模型。

## 当前 App 重设计

当前页面按“视觉与对话 / 语音转写”分类，模型行中混合下载、启停和连接信息。重设计后页面分成三个区域。

1. **运行服务** 显示语音服务和视觉模型服务的独立状态与开关。
2. **Opensky 电脑语音控制** 显示依赖状态、系统权限、当前控制会话和停止入口。
3. **模型库** 继续提供模型选择、断点下载、校验、删除和连接方式。

Backend 状态同时返回模型的 `ready / downloading / phase`，以及 Opensky 的 `enabled / ready / phase / error`。当前三开关版本里的 `ready` 表示两个本地模型服务已就绪。桌面控制权限通过 `moss.host/v1/native.settings` 单独返回。`enabled` 表示用户意图，不能用单一布尔值代替依赖和控制状态。

## 状态和生命周期

```text
模型文件未就绪 -> 下载中 -> 已下载
已下载 -> 启动中 -> 运行中 -> 停止中 -> 已下载

Opensky 关闭
  -> 检查两个已下载模型
  -> 启动视觉服务和语音服务
  -> 检查 native adapter 权限
  -> 开启麦克风和控制循环
```

任一模型服务异常时，Opensky 进入 `degraded`，停止新的语音控制回合，但不替用户删除模型，也不静默猜测 Moss 会话。关闭 Opensky 只结束控制循环和麦克风，保留用户单独开启的基础服务。

## 目标

把 Opensky 的本地语音控制电脑流程完整移植到 `moss.local-models` App。核心行为以 Opensky 源代码为准，Moss 只提供 App 宿主能力和必要的会话提交接口。

目标流程如下。

```text
麦克风
  -> Opensky Speech 语音状态机
  -> 本地 Whisper 服务 127.0.0.1:38658
  -> 纯文本指令
  -> Opensky LocalCommands 快捷命令判断
       -> 命中快捷命令
            -> Opensky 原生键鼠驱动
       -> 未命中快捷命令
            -> Moss screen.capture
            -> 压缩截图，最长边 1440px
            -> 本地 llama-server Qwen3-VL
            -> Opensky 动作 JSON
            -> Opensky validate 和 cost
            -> 预览与确认
            -> Opensky 原生键鼠驱动
            -> 执行后重新截图检查
```

原始音频只发送给本机 Whisper 服务。截图和文字只发送给本机视觉模型。语音文字和电脑控制都在本地 App 内处理，不经过 Moss Core 的语音输入接口。

## Opensky 源码清单

完整移植必须以这些文件为源，不重新编写同名逻辑。

| Opensky 文件 | 作用 |
| --- | --- |
| `app/speech.js` | 连续采集、响度判断、停顿结束、预转写、部分转写和最终提交 |
| `app/commands.js` | 本地快捷命令、应用白名单、快捷键归一化、动作白名单和参数校验 |
| `app/shortcuts.js` | 滚动、标签页、缩放、导航、截图等固定短语 |
| `app/languages.js` | Whisper 语言代码、语言说明和短语匹配 |
| `app/phrases.json` | 多语言快捷短语 |
| `app/controls/cost.js` | 敏感动作判断和确认策略 |
| `app/local-vision.js` | 本地视觉任务循环、截图、模型请求、JSON 解析、重复动作保护 |
| `app/chat-completions.js` | OpenAI 兼容视觉服务的消息、工具和响应处理 |
| `app/native.js` | macOS Quartz、Windows 原生键鼠驱动 |
| `app/input-guard.js` | 输入期间的安全保护和按键释放检查 |
| `app/local-services.js` | Whisper、Ollama 和本地视觉服务检查 |
| `app/conversation.js` | 屏幕问答与已有对话判断 |
| `app/realtime.js` | 视觉控制提示词和相关运行时说明 |

这些文件可以调整 CommonJS/ESM 边界、服务地址和回调签名。动作判断、正则、白名单、校验规则和循环次数应保持源代码行为。

## Moss App 适配层

App 只负责把 Opensky 的依赖接到 Moss 的运行环境。

### 语音输入

- 使用 App 已有的 `AudioWorklet` 麦克风采集。
- 将 PCM 组织成 Opensky `Speech` 所需的 16 kHz 单声道音频块。
- `Speech` 调用 App 启动的 Whisper 服务。
- 语音命中本地命令时不进入 Moss Core。
- 复杂视觉指令也在 App 内完成，不经过 Moss Core 的大模型。

### 本地模型连接

- Whisper 仍由 App 管理，地址保持本机随机路径保护。
- Qwen3-VL 仍由 App 管理，使用本机 llama-server。
- 视觉请求使用 Opensky 的本地视觉请求格式。
- 视觉模型必须返回 Opensky 规定的结构化动作格式。
- 视觉模型返回普通回答时，只在 App 内显示回答。

### 屏幕截图

App 通过 `moss.platform/v1` 的 `screen.capture` 获取屏幕文件。

App 负责读取 `mediaUrl`、压缩到最长边 1440px，并按照 Opensky 的视觉请求格式生成图片内容。截图不得上传到外部服务。

### 电脑控制

当前 App 已把 Opensky `native.js` 包装为 Moss `nativeAdapter`。适配器只接受经过 `validate` 的动作计划，由 Host 的 `DesktopControlSession` 管理本机会话、停止和权限边界。macOS Accessibility 与屏幕录制状态通过适配器报告，系统设置入口仍由 Moss Host 管理。

无论采用哪种宿主方式，动作执行前都必须继续使用 Opensky 的 `validate` 和 `cost`。App 自己不能放宽动作白名单、坐标范围、快捷键格式或敏感操作确认。

## Moss Core 改动范围

Core 保留以下能力。

1. `moss.platform/v1/screen.capture`
2. App 生命周期和权限

Core 不负责以下逻辑。

- Whisper 转写
- Opensky 快捷命令判断
- Qwen3-VL 请求
- 视觉动作解析
- 动作校验和敏感动作判断
- 原生键鼠动作循环
- 语音文字提交

## 会话绑定

当前版本不把语音文字提交到 Moss 会话。后续如果需要把结果显示或同步到 Moss，会单独设计明确的会话绑定能力，不复用隐藏的全局当前会话，也不静默猜测目标会话。

## 分阶段实施

### 阶段一，源码移植

- 原样带入 Opensky 语音、命令、视觉、校验和原生控制源文件。
- 建立最小适配模块，只处理模块加载、服务地址和回调。
- 为每个移植文件保留源路径说明。
- 添加源文件一致性检查，防止后续把核心逻辑改写成近似实现。

### 阶段二，App 内语音闭环

- 麦克风采集接入 Opensky `Speech`。
- Whisper 转写完成后调用 Opensky `LocalCommands`。
- `scroll`、`press`、`type`、`open`、`next tab`、`zoom` 等快捷命令直接执行。
- 按 Opensky 规则处理敏感动作。

### 阶段三，App 内视觉闭环

- 捕获当前屏幕。
- 压缩图片并提交本地 Qwen3-VL。
- 解析 Opensky 结构化动作。
- 执行 `validate`、`cost`、确认和动作循环。
- 每批动作后重新截图，最多按照 Opensky 的循环上限继续。

### 阶段四，Moss Native Adapter

- 将原生控制实现迁移到 Moss Native Adapter 接口。
- 使用 `desktop:control` 权限。
- 由 Moss 管理 Accessibility 和 Screen Recording 权限。
- 增加可信签名和发布者授权。
- 保留 App 内的模型和视觉逻辑。

### 阶段五，界面整理

功能对齐完成后再调整 UI。设置分成视觉模型、语音模型、电脑控制和确认策略，显示当前模型状态、权限状态、截图处理位置和会话绑定状态。

## 验收标准

- 说“向下滚动”时，不截图、不请求 Qwen，直接完成滚动。
- 说“打开 Chrome”时，只打开白名单应用。
- 说“点击屏幕上的设置”时，截图发送到本地 Qwen，返回结构化动作并显示确认。
- Qwen 返回无效动作时，不产生任何系统输入。
- 敏感动作始终经过确认。
- 动作完成后能重新截图并继续或结束任务。
- Whisper 和 Qwen 服务均监听 `127.0.0.1`。
- 独立打开 App 时，未绑定会话的文本不会误发到任意 Moss 会话。
- 所有核心行为都能回溯到 Opensky 对应源文件。

## 当前实现边界

`moss.local-models` 已保留模型下载、校验、启停和本机 API，并新增三开关编排的状态契约。当前版本可以把 Whisper 和 Qwen3-VL 当作两个独立基础服务，也可以由 Opensky 开关自动启动它们。Opensky 的 native adapter、Host 控制会话和 UI 语音调用链已经接入，macOS 上的 `open`、点击、双击、右键、滚动、按键和输入动作会走受信任桌面控制。

Opensky 的纯逻辑源文件已按固定提交带入 App，并接入 `Speech` 的转写结果、`LocalCommands` 快捷命令、Qwen 本地视觉请求、`validate` 和 `cost` 的动作校验。`opensky.command` 返回经过校验的动作计划，UI 通过 `native.invoke` 在确认后执行。当前仍有两个发布前限制，视觉动作循环还没有做执行后的自动重新截图，native adapter 仍需真实系统权限验证。受信任签名包会直接使用，未签名包首次启用时由 Moss Host 确认并按 App 版本保存授权。
