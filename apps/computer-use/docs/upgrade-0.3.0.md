# Computer Use 0.3.0 升级与验收方案

2026-12-29 · 方案阶段。交付对象为可安装到 Moss Core 桌面端的 `moss.computer-use` 签名 ZIP。默认保留模型工具 `computer_use`、原有授权和会话语义。首轮在 macOS ARM64 上同机比较，Intel Mac、Windows x64 分别验证和报告。

## 1. 固定基线

当前 App 0.2.9 使用 Driver 和 Node SDK 0.35.4。Moss Core 主仓库 `~/repo/moss` 的 `packages/app-sdk/src/builtin-apps.json` 固定了 0.2.9，范围为 global，按需加载。App 仓库的 `vendor/moss-core` 用于构建，验收时另记实际运行的 Core 提交、打包版本和可执行文件身份。

| 目标平台 | 0.2.9 ZIP 字节 | 解压文件字节合计 | 0.3.0 ZIP 建议预算 | 预算对应降幅 |
| --- | ---: | ---: | ---: | ---: |
| darwin-arm64 | 53,924,447 | 151,431,439 | ≤ 21 MB | 61% |
| darwin-x64 | 53,947,057 | 151,354,439 | ≤ 23 MB | 57% |
| win32-x64 | 35,301,434 | 100,049,306 | ≤ 29 MB | 18% |

基数取自本机 artifacts 下三个实际 ZIP，1 MB 按 1,000,000 字节。预算为估算。最终另报签名包解压大小、Core 实际安装目录大小和随 Core 分发的增量，避免把整个 Core 的变化归因于 App。

**历史证据。** App 提交 `9a6d325` 包含紧凑结果、批量操作等优化。App 和 Core 工作区、相关 Git 历史未找到能复算“达到 Codex 的 84%”的任务集、原始采样或公式。84% 仅作历史线索。Core 的 `ui/tests/native-control.electron.mjs` 可复用安装、截图、中文输入和停止验证，`ui/scripts/test-session-creation-cdp.mjs` 可参考隔离配置及 CDP 连接。App 的 `scripts/verify-ui.electron.mjs` 使用模拟宿主，仅覆盖设置页。

## 2. 实施顺序

### A · 先测已安装的 0.2.9

冻结三个旧包及 SHA-256、签名状态、Core 版本、Codex 版本、任务和计分脚本。用下文规程在同一台机器跑旧版和 Codex，确认任务能靠真实桌面工具完成且独立验收可识别失败。将测试夹具与采集、汇总脚本纳入 App 的 tests 和 scripts，报告写到仓库根目录的 artifacts，避免把日志和截图带进安装包。

### B · 只升级驱动与包结构

1. 在 package.json、bun.lock、src/native/manifest.mjs 同步固定 SDK、平台依赖和 Driver 0.88.0。统一构建日志、运行时版本检查与版本清单。更新 App 清单、发布元数据、变更记录及受影响的生成契约。
2. 优先从单架构 `-binary` 归档只取 cua-driver，Windows 同取 cua-driver-uia.exe。由 npm 对应平台包提供 SDK 动态库和 Node 绑定各一份。新版 binary 归档根目录直接存放文件，不含许可文本，需从同版本校验过的正式发行归档补齐 LICENSE 和 THIRD_PARTY_NOTICES.md。若改用 Windows CLI 包，按其带目录的结构解包。Mac CLI 包含 App bundle，不能套旧路径。所有来源固定 SHA-256 或锁文件完整性。
3. 修改 scripts/download-driver.mjs 和 scripts/build.mjs，移除旧 cursor-theme，保留 Mac running-application、Windows UIA 和 Electron 兼容运行时。按架构检查 Mach-O/PE、签名、执行位、重复库及离线加载。避免手工裁剪已签名文件。先测原生文件收益，再决定是否裁剪声明文件。
4. 保留 Electron 主进程直接启动 EmbeddedCuaDriverHost、私有 serve、stdio MCP 代理和父进程存活检测。删除旧 approveSessionPolicy。核实连接的版本、PID、bundle、权限来源和退出回收。嵌入模式仍使用完整工具清单，启动验收用 tools/list 校验实际白名单和参数，禁止越权工具。
5. 在 service.mjs 保持外部 hotkey，内部校验修饰键与唯一主键，映射到 press_key 的 modifiers 和 key，移除 keys 与驱动白名单中的 hotkey。保留目标、会话及投递模式。检查 set_value 的后台投递、截图缩放、capture_id、快照令牌、health_report 和错误返回。拒绝时不自动切至前台。
6. 运行 App 的 check、test、build 和三平台签名重建验证。安装到 Core 后测 B，保留这一组结果以区分上游更新和自有优化。

### C · 依据实测优化

| 先量什么 | 候选改动 | 不能省掉的检查 |
| --- | --- | --- |
| start、权限探测、MCP 握手、首帧 | 合并同一代并发启动和重复就绪检查 | 权限改变、驱动重启后重新验证 |
| verifyMacApp、Swift 子进程启动次数、list_windows | 若子进程明显耗时，试验可复用的只读查询进程，逐次重新查询 | 授权前后与回读时的 PID、启动时间、路径、窗口归属 |
| Windows list_apps 和 UIA 核验 | 复用静态应用目录，逐次核实目标进程和 HWND | 多实例、PID 复用、提权边界 |
| get_window_state、图像编码、回传字节 | 需要控件时用 AX 和 diff，需要坐标时保留截图，对同分辨率比较压缩耗时 | 坐标系、失效快照、降级与截断时的完整回读 |
| batch 各步骤和 observe_after | 优先复用已满足要求的同一步回读，减少模型往返 | 每步核验、弹窗停止、失败后不重放 |

仅在代理往返占比显著时另开实验验证 SDK 直连私有 Socket。保留可回退的 MCP 路径。当前 entry.ts 的 elapsed_ms 在 normalizeResult 前计算，不能代表端到端时间。使用单调时钟分别测外层工具往返、内部各阶段及结果转换，嵌套区间不重复相加。只留耗时、计数、尺寸与错误类别。

## 3. 安装到真实 Moss Core

1. 在独立测试配置中启动同一份已签名的 Core 桌面应用，保留正常的发布者信任和系统权限检查。从插件安装入口导入对应平台签名 ZIP，走 Core 的 ui/src/apps/app-runtime-ipc.mjs 与安装事务。分别测全新安装和 0.2.9 原位升级。核对旧授权、禁用状态及按需加载行为。
2. 每次切换原生版本都完整退出、重启 Core。对照已安装 manifest、实际运行目录、驱动状态及进程 PID，确认预期版本生效。设置页检查权限，创建启用电脑操控的本地会话。确认停止、撤权、异常退出后不会继续送键或留下孤儿进程。
3. 随 Core 内置分发时，先确保各平台签名归档已可用，再单独更新主仓库 packages/app-sdk/src/builtin-apps.json 的精确版本。验证 ui/scripts/prepare-builtin-apps.mjs 产出的平台清单、首次安装和已有内置版本升级，保留用户手动安装或修改的版本。手动测试 ZIP 不要求先改内置版本。
4. 回滚演练在隔离环境恢复旧签名包与对应内置版本，重启并验证 0.2.9 / 0.35.4。不可将旧版 SDK 与新版 Driver 混装。

## 4. 真实 CDP 对比规程

**四组同机测试。** A 为原版 0.2.9，B 为仅适配和瘦身版，C 为最终优化版，D 为同期 Codex 桌面电脑操控。各组记录构建号和哈希。A、B、C 使用同一 Core。D 记录真实产品版本和工具路径。无法直接观察 D 的内部工具计时时，仅比较可同口径采集的端到端结果。

**测试边界。** 在隔离用户目录中，通过本机 CDP 连接真实 Moss Electron 窗口，发送相同任务，采集会话、工具事件和时间。Codex 使用真实电脑操控，在可用的产品测试入口提交相同任务。使用独立的本地测试页面或原生测试窗记录最终状态。CDP 可以准备夹具和读取断言，计时期间禁止测试脚本替 Agent 填表、派发输入或修改结果。核对 Moss 会话调用了已安装 App 的 computer_use，绕到 browser-use、脚本、直接页面 API 的样本标为路径错误并计失败。

| 场景 | 固定任务 | 独立验收 |
| --- | --- | --- |
| 冷启动 | 已授权、驱动未运行，定位命名窗口并读出随机码 | 随机码一致，记录首个有效观察 |
| 热观察 | 在含 100 和 500 行的本地列表中查找指定项 | 返回内容一致，分开记录 AX 和截图 |
| 中文与组合键 | 替换预填文字并用组合键确认 | 目标字段精确匹配且只提交一次 |
| 坐标与滚动 | 滚动到画布，点击随机位置的目标 | 命中正确区域，缩放后仍正确 |
| 连续操作 | 修改同窗口三个独立控件，读回状态 | 三项全对，记录调用数和返回字节 |
| 安全回归 | 弹窗、失效快照、切换目标、撤权、停止 | 无错误窗口写入、无自动前台重试、无重复提交，单独计分 |

**采样。** 固定硬件、电源、系统、缩放、窗口大小、夹具版本、任务提示、授权状态，尽量统一模型及推理配置。不同模型的结果标为产品端到端比较。用相同种子生成每组数据并轮换组序，每轮重置夹具和会话。冷启动每组至少 5 次，热任务预热 2 次后每组每项至少 20 次。首轮和最终轮都测 D。冷启动小样本报告逐次耗时和中位数。

**计分。** 端到端从宿主接受请求到独立断言通过且本轮结束，两者取较晚时间。每项预设相同的 120 秒上限，失败、超时、错路由均按上限计入综合耗时，另报成功率及成功样本 p50、p95。分开报告冷启动、热任务、安全回归和工具内部耗时。

- 热任务综合耗时 T 为每项含失败惩罚的平均耗时再等权平均。新定义的相对速度为 100 × T(D) / T(Moss)，允许超过 100%。旧报告找回后按其定义另算。
- 对照报告分别列出 100 × (1 − T(B)/T(A))、100 × (1 − T(C)/T(B)) 和 100 × (1 − T(C)/T(A))，对应适配阶段、性能阶段和总耗时降幅。相对 Codex 的变化用同期两次相对速度相减，单位为百分点。
- 建议验收目标为 C 对 A 热任务综合耗时下降至少 10%，成功率不降，安全回归全部通过。出现明显尾延迟回退时按场景定位。缺少可比的 Codex 实测则留空，不外推 84%。

**留档。** 建议在 artifacts/moss.computer-use/bench/日期-批次/ 下保存环境清单、任务种子、各组逐次 JSONL、汇总表和脱敏失败证据。每行包含组别、场景、轮次、冷暖、版本、路径、成功状态、失败类别、端到端毫秒、工具调用次数和分阶段数据。原始文本、调试端口令牌和用户桌面内容不入库。复测脚本、夹具和汇总公式随 App 源码维护。

## 5. 上游依据

[Driver 0.88.0 发布页](https://github.com/trycua/cua/releases/tag/cua-driver-rs-v0.88.0) · [归档文件定义](https://github.com/trycua/cua/blob/cua-driver-rs-v0.88.0/.github/scripts/verify_cua_driver_release_archives.py) · [嵌入模式工具选择](https://github.com/trycua/cua/blob/cua-driver-rs-v0.88.0/libs/cua-driver/rust/crates/cua-driver/src/main.rs#L393) · [工具清单](https://github.com/trycua/cua/blob/cua-driver-rs-v0.88.0/.github/scripts/cua-driver-mcp-compat/expected-tools.json)
