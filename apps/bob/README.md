# Bob 3D 建模

这个 App 随包提供官方 Bob v1.3 标准版和同版本的官方 Skill，包含 `SKILL.md` 与 `scenes.md`。选中 App 并启动新会话后，Moss Core 会将 `dist/bin` 加入 `PATH`，Agent 可以直接调用 `bob`。

用 `bob spec` 查看脚本语法，用 `bob eval --json` 检查几何。Bob 可以渲染 PNG、GIF 和 Y4M，导出 GLB、STL、OBJ、3MF、STEP 和 USDZ 等格式。`bob convert` 用于模型格式转换。`bob eval --draw part.svg part.pipe` 生成 SVG 三视图。

## 运行要求

- macOS Apple Silicon 或 Intel、Windows x64、Linux x64
- Moss Host API 3.31 或更新版本
- Bob 二进制随 App 提供，不需要额外安装 Bob

构建按官方 `SHA256SUMS` 校验目标平台的二进制。Bob 与 Skill 采用 MIT 许可。 [Bob v1.3](https://github.com/Bndrwe/bob/releases/tag/v1.3)

官方 Skill 引用的示例、材质生成脚本和 Blender 导入器可以从 v1.3 源码获取。 [上游示例](https://github.com/Bndrwe/bob/tree/v1.3/examples) · [Blender 导入器](https://github.com/Bndrwe/bob/tree/v1.3/tools/blender)
