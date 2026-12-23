# Bob 3D 建模

这个 App 随包提供 Bob 1.1.1 的 Linux x86-64 静态二进制和 Bob 官方 Skill。选中 App 后，Moss Core 会把 `dist/bin` 加入新会话的 `PATH`，并注入 `resources/skills/bob/SKILL.md`。

Agent 可以直接使用 `bob spec`、`bob eval`、`bob render` 和 `bob inspect`，生成 GLB、STL、OBJ、3MF、PNG、GIF 或 Y4M 文件。

## 运行要求

- Linux x86-64
- Moss Host API 3.31 或更新版本
- Bob 二进制随 App 提供，不需要额外安装 Bob

Bob 上游项目和 Skill 采用 MIT 许可。上游版本固定为 1.1.1，随包二进制 SHA-256 为 `ac8e9990103e0cabaada052241586de190082c1b7d0b679f98769a3d685bc47d`。
