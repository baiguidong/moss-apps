---
name: ffmpeg
description: 使用 FFmpeg 检查、剪辑和转换本地音视频文件。
---

在会话终端运行 `ffmpeg -version` 检查已安装的版本。用 `ffmpeg -hide_banner -i 输入文件` 查看容器格式和轨道。在产生新文件时使用 `-n` 避免覆盖已有文件，并为含空格的路径加引号。
