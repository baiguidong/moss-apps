# 小游戏合集
Moss 的独立前端 App，入口在「更多 → 小游戏合集」。手机上点击「打开游戏」直接进入游戏，点击「返回游戏库」回到原分类和位置。桌面端使用独立窗口。每款游戏的代码、图片、字体和音效都随 HTML 提供。

## 本地使用

- 双击 `src/games/` 中任意 HTML 即可直接玩，也可以单独复制该文件。
- 在本目录运行 `bun run build` 后，可用浏览器打开 `dist/ui/index.html` 浏览游戏库。桌面浏览器需允许该页面打开新窗口。
- 在仓库根目录运行 `node scripts/package-app.mjs --app moss.arcade` 可生成 Moss 安装包。
- 本机安装 Chrome 后，可在本目录运行 `bun run test:offline`。该测试通过游戏库逐款开窗，并检查资源是否全部内嵌。

- 在本目录运行 `bun run test:mobile`，用 Chrome 的触屏模式检查 28 款游戏在 Moss 同类沙盒中的启动、返回、分类和代表性操作。另可运行 `bunx playwright install webkit` 后用 `MOBILE_ENGINE=webkit bun run test:mobile` 复测 WebKit。

## 实现

游戏目录根据 `src/catalog.json` 生成。手机按需加载所选游戏，在合集内的独立沙盒 iframe 中运行。触屏方向键、发射键和数独数字键按游戏显示。普通桌面浏览器打开相对路径。Moss 桌面版首次打开游戏时通过 `file.materialize` 将随包 HTML 写入 App 私有目录，再通过 `local-files.preview` 打开独立的沙盒窗口。后续按文件内容摘要复用本地副本。所有游戏逻辑均在前端运行。

## 游戏来源

单文件 HTML 是本 App 的构建输入。构建会内嵌手机播放器所需的输入和存储适配代码。各文件内的 `game-notices` 保留来源、改编说明和许可文本。

| 游戏 | 引入版本 | 许可 |
| --- | --- | --- |
| 2048 | [gabrielecirulli/2048 @ 478b6ec34](https://github.com/gabrielecirulli/2048/tree/478b6ec346e3787f589e4af751378d06ded4cbbc) | MIT |
| 吃豆人 | [mumuy/pacman @ 7c134a733](https://github.com/mumuy/pacman/tree/7c134a733572499a9fb1cb74f125a1e45531717c) | MIT |
| 俄罗斯方块 | [jakesgordon/javascript-tetris @ e5c0c42f7](https://github.com/jakesgordon/javascript-tetris/tree/e5c0c42f7dac0f3514a55eff656c6e22e95d68ed) | MIT |
| 贪吃蛇 | [patorjk/JavaScript-Snake @ 3243086c0](https://github.com/patorjk/JavaScript-Snake/tree/3243086c0badb4b4c6bedfe6d95d5a52a7caaa88) | MIT |
| 打鸭子 | [MattSurabian/DuckHunt-JS @ 5a28db744](https://github.com/MattSurabian/DuckHunt-JS/tree/5a28db7442ebc7dc8060342413df24c0319f4190) | MIT |
| 滑雪 | [basicallydan/skifree.js @ a812f944f](https://github.com/basicallydan/skifree.js/tree/a812f944f7420ab53374b6b983ef3eb54f8a26ce) | MIT |
| 像素小鸟 | [ellisonleao/clumsy-bird @ fae3d487d](https://github.com/ellisonleao/clumsy-bird/tree/fae3d487d5102af29fb3f78431cbd45e9b83aed3) | GPL-3.0 |
| 黑洞扫雷 | [GoogleChromeLabs/proxx @ c6c155898](https://github.com/GoogleChromeLabs/proxx/tree/c6c155898886a7eb01f960816a16a93a4a5c2c63) | Apache-2.0 |
| 未来赛车 | [BKcore/HexGL @ 6addc95a2](https://github.com/BKcore/HexGL/tree/6addc95a2fce3bf05f4d751823cc054c61a16d68) | MIT / CC BY-NC 等 |
| 3D 迷宫 | [wwwtyro/Astray @ d3c4f61f2](https://github.com/wwwtyro/Astray/tree/d3c4f61f2cbbe35752fbfa205f85a41d7f9fe0f0) | Unlicense |
| 打砖块 | 随附的《经典小游戏合集.html》 | 离线包原版 |
| 扫雷 | 随附的《经典小游戏合集.html》 | 离线包原版 |
| 五子棋 | 随附的《经典小游戏合集.html》 | 离线包原版 |
| 乒乓球 | [jakesgordon/javascript-pong @ ca3240536](https://github.com/jakesgordon/javascript-pong/tree/ca3240536e4f79ab7144388e56ed19de715b6662) | MIT |
| 太空侵略者 | [dwmkerr/spaceinvaders @ 5f79c6ae4](https://github.com/dwmkerr/spaceinvaders/tree/5f79c6ae4f3cb1fbda0be5cc5212a3a407fa27ee) | MIT |
| 泡泡龙 | [rembound/Bubble-Shooter-HTML5 @ 2e62806ef](https://github.com/rembound/Bubble-Shooter-HTML5/tree/2e62806ef5d7471f77566bc1cf6f2ac17a584c4d) | MIT |
| 青蛙过河 | [Tombarr/kaios-frogger @ b8bce62cb](https://github.com/Tombarr/kaios-frogger/tree/b8bce62cbeea05727a754d8daa22e21342079fbc) | MIT |
| 国际象棋 | [douglasbagnall/p4wn @ fcdda9f5d](https://github.com/douglasbagnall/p4wn/tree/fcdda9f5d7ae34bbbacc4caacdc78507b6a20394) | CC0 |
| 经典纸牌 | [jonv11/jonv11-solitaire-onepager @ 703317a91](https://github.com/jonv11/jonv11-solitaire-onepager/tree/703317a919c51eace8e1a968f219669ee85981c7) | MIT |
| 数独、十五数码、旋转接线、数桥、点亮方格、消方块、孔明棋、数织、解绳结 | Simon Tatham’s Portable Puzzle Collection · [游戏源码](https://github.com/ishanpm/ap-sgtpuzzles/tree/2f2542540c22ea386397dd7708bb6d2402c92e61) · [Web 构建](https://github.com/ishanpm/ap-sgtpuzzles-web/tree/15c4153280aca00dae9b37f1b400b980d6b33045/res) | MIT |

九款 Simon Tatham 益智游戏各自内嵌对应的 WebAssembly 引擎。它们支持生成新题、重玩和撤销。经典纸牌内嵌了 jQuery 3.7.1 和语言资源。

Proxx 使用 1.1.1 发布页面及其资源，游戏逻辑 Worker、渲染模块和字体均嵌入文件。原站的统计脚本、在线分享与站点导航已从入口中移除。

HexGL 的仓库许可为 MIT，部分核心文件另署 CC BY-NC 3.0，部分音效另署 CC BY 3.0 或公有领域。使用和再分发该游戏时须遵守相应文件的条款。[核心文件声明](https://github.com/BKcore/HexGL/blob/6addc95a2fce3bf05f4d751823cc054c61a16d68/bkcore/hexgl/HexGL.js) · [音效署名](https://github.com/BKcore/HexGL/blob/6addc95a2fce3bf05f4d751823cc054c61a16d68/audio/LICENSE)
