---
name: bob-3d-modeling
description: 使用 Bob 生成 3D 部件、场景、渲染图和 GLB、STL、OBJ、3MF 文件，并根据几何检查结果修复模型。
---

# Bob 3D 建模

Bob 已经加入当前 Moss 会话的 `PATH`。先运行 `bob spec` 获取语法、几何体、操作、材质、灯光和示例。

## 工作循环

1. 在当前会话工作目录写入一个 `.pipe` 脚本。
2. 执行 `bob eval --json scene.pipe`。
3. 读取每个部件的 `watertight`、`components`、`genus`、`volume`、`bbox_min`、`bbox_max` 和 `warnings`。
4. 如果存在漏面、非流形边、错误的独立部件或接触警告，修改脚本后再次执行 `bob eval --json`。
5. 用 `bob eval --json --preview --render preview.png scene.pipe` 做快速构图检查。
6. 最终用 `bob eval --json --scene --render scene.png --out scene.glb scene.pipe` 导出完整场景。

## 输出格式

- GLB 适合 Blender、three.js、Unity、Unreal 和 Godot
- STL 或 3MF 适合 3D 打印
- OBJ 适合通用网格交换
- PNG 适合静态渲染图
- GIF 或 Y4M 适合动画输出

`--out` 默认只写最后一个部件。多部件模型、相机和灯光需要使用 `--scene`。

## 重要命令

```sh
bob spec
bob spec materials
bob spec scene
bob spec anim
bob spec rig
bob eval --json scene.pipe
bob eval --json --preview --render preview.png scene.pipe
bob eval --json --scene --render scene.png --out scene.glb scene.pipe
```

先用检查结果修复几何，再进行高采样率渲染。最终回复需要列出生成文件的绝对路径和每个部件的检查结果。
