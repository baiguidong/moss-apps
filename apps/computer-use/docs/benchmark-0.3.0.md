# macOS ARM64 工具性能记录 · 2026-12-29

Moss Core 主仓库 789f8ad4 的 AppRuntimeHost 和 desktop-control，隔离 Electron 进程与临时签名。通过 webContents.debugger 的 CDP Runtime.evaluate 触发渲染进程 IPC，调用已安装包 computer_use。AppKit 测试窗独立记录文本变化。计时从 CDP 发送到返回，含序列化，不含模型、启动和测试断言。

每次先预热两轮，再采样 20 轮。每列为毫秒平均值，最后一列为逐轮总和的第 95 百分位。以独立复测 A2/C2 为主，首次 A、B、C 有后台任务干扰，不能用来单独归因。B 为只升级驱动和打包的中间版。A2 和 C2 的基准采集后另补了带标准 Edit 菜单的全选替换测试。

| 组 | 截图和控件树 | 单独控件树 | 中文输入 | 合计 | p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| A2 · 0.2.9 | 260.39 | 142.75 | 937.73 | 1340.87 | 1500.82 |
| C2 · 0.3.0 | 69.61 | 38.29 | 38.71 | 146.60 | 162.11 |
| readA · 0.2.9 | 209.25 | 121.23 | | 330.48 | 382.66 |
| readC · 0.3.0 | 67.52 | 34.59 | | 102.11 | 106.78 |
| D · Codex 会话的原生工具 | 68.65 | 60.80 | | 129.45 | 191.00 |

只读复测在 README 命令末尾追加 `--observe-only`。D 使用当前会话的 cua_repl 直连同源 AppKit 夹具，原始窗口没有 Edit 菜单。中文打字未正确写入，粘贴也未生效，因此只对比观察。D 分五批，每批四次，依次调用 getAXStateAndScreenshot 和 getAXState，均用 disableDiffing=true、emit=false，以 Date.now() 记录调用差值。Moss 连续采样，提供完整返回值。工具传输、截图输出及批次不同，不能外推整机 Agent 能力，也无法与历史 84% 直接换算。

原始数据位于本地 artifacts/moss.computer-use/bench/20261229/samples.jsonl。在仓库根目录运行 `node apps/computer-use/scripts/summarize-benchmark.mjs artifacts/moss.computer-use/bench/20261229/samples.jsonl`。只汇总已完成的微基准，不替代升级方案的完整任务成功率评测。
