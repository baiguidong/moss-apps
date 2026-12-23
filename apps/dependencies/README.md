# Moss 运行依赖

`moss.dependencies` 随 App 版本分发 FFmpeg 9.1。它没有 UI 或 Backend。Core 读取清单中的 `pathDirectories`，将当前启用版本的 `dist/bin` 加到同一用户新启动的 Moss 会话、终端和 App 后端的 PATH。需要 Host API 3.31。

支持 macOS arm64、Windows x64、Linux x64。FFmpeg 使用固定的上游源码构建，包含常见音视频编解码器和滤镜，以及 x264 软件 H.264 编码。构建来源和校验值在 `src/build.mjs`，许可证和对应的上游源码压缩包位于安装包的 `dist/licenses`。

在相应平台从仓库根目录打包，将末尾的目标改为 `darwin-arm64`、`win32-x64` 或 `linux-x64`。

```sh
bun install --frozen-lockfile
node scripts/package-app.mjs --app moss.dependencies --platform darwin-arm64
```

macOS 使用 Xcode Command Line Tools。Linux 使用 GCC、GNU Make、pkg-config、curl 和支持 xz 的 tar。Windows 使用 MSYS2 MINGW64 的 Bash、Make、GCC、pkg-config、curl 和 tar。交叉构建 Windows 可以使用 Mingw-w64，交叉构建 Linux 可以使用 Zig。

在 Moss 的应用管理中安装生成的 ZIP 并开启新的内置终端，运行 `ffmpeg -version`。
