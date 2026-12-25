# Godot MCP

连接器配置在 [connectors.json](../../connectors/connectors.json)。使用 [Coding-Solo/godot-mcp 的固定提交](https://github.com/Coding-Solo/godot-mcp/tree/1209744fad78f3998f98c7394fd0f6ef50da5281)，包含场景和节点类型校验。上游没有 Skill，`godot_operations.gd` 是场景工具调用的运行脚本。三个 MIT 许可文件随程序分发。

## 更新运行文件

仅维护者需要构建。使用 npm 11.10.1 和 Bun 1.3.10，在本目录执行以下命令。发布流程直接签署构建好的文件，用户端无需通过 npm 安装 Git 依赖。

```sh
work=$(mktemp -d)
npm install --prefix "$work" --no-audit --no-fund "git+https://github.com/Coding-Solo/godot-mcp.git#1209744fad78f3998f98c7394fd0f6ef50da5281" @modelcontextprotocol/sdk@0.6.0 zod@3.25.76
modules="$work/node_modules"
bun build --target=node --format=esm --minify-whitespace "$modules/godot-mcp/build/index.js" --outfile=runtime/godot.mjs
chmod 644 runtime/godot.mjs
sed 's/[[:blank:]]*$//' "$modules/godot-mcp/build/scripts/godot_operations.gd" > runtime/scripts/godot_operations.gd
cp "$modules/godot-mcp/LICENSE" runtime/LICENSE-godot-mcp.txt
cp "$modules/@modelcontextprotocol/sdk/LICENSE" runtime/LICENSE-sdk.txt
cp "$modules/zod/LICENSE" runtime/LICENSE-zod.txt
```

更新后递增目录中的 Godot 版本。运行目录测试，并在 Moss 中检查服务是否列出 14 个工具。使用真实 Godot 4 验证创建场景、添加节点和读回文件。
