# Web Bridge 5.1 · 命令工作台

打开后直接选择左侧命令，在中间编辑参数，右侧预览运行结果。窗口较窄时用「工作区」和「终端」切换。拖动终端左边缘可调整宽度，双击复位。

- 按 Ctrl / Cmd + K 搜索模板，Enter 选择，Ctrl / Cmd + Enter 执行。可以先填入终端再编辑。多行输入用 Shift + Enter 换行。终端支持 Tab 补全、方向键历史和 Ctrl + L 清屏。
- 点星号收藏。使用「新建」或「另存为」保存自己的命令。JSON 导入接受由 title、command 组成的对象数组，校验整批通过后追加。模板在浏览器中明文保存，请移除密码、令牌和个人信息。
- 工具箱提供详细的 HTTP 编辑器、协议实验室、离线报告、文本处理和环境自检。文件和服务有独立入口。日志显示本页最近 40 条结果，受内存上限约束，刷新后清除。
- 顶部可以直接选择本机或 MuMu。更改地址后按 Enter 或「连接」。自动连接成功只更新状态，切换工具会保留当前参数和文件草稿。用 ?mode=full 可直接进入服务页。

## 如何打开

| 用法 | 入口 |
| --- | --- |
| GitHub Pages | [在线工作台](https://silencestarrystarry.github.io/web_bridge/) · [纯前端模式](https://silencestarrystarry.github.io/web_bridge/?mode=mini) · [单文件版](https://silencestarrystarry.github.io/web_bridge/dist/Web-Bridge.html) |
| 直接使用 | 打开 `index.html`，或单独复制并打开 `dist/Web-Bridge.html` |
| Windows 本地服务 | 已安装 Python 3 后，双击 `start.cmd`。默认浏览器会打开工作台，关闭服务窗口即可停止 |
| 手动启动 | 在项目根目录执行 `python start.py`，打开 [本地工作台](http://127.0.0.1:18999/) |
| 本次只用前端 | 在地址后加 `?mode=mini`，或打开 [纯前端入口](http://127.0.0.1:18999/?mode=mini) |
| 只托管静态文件 | 执行 `python start.py --static --port 8090`，打开终端给出的地址 |
| 端口被占用 | 执行 `python start.py --port 19000 --open`。同源页面自动使用实际端口 |

日常使用无需构建、安装 npm 包或访问外部 CDN。Python 启动器只用标准库。便携 HTML 可用 `node scripts/bundle.mjs` 重新生成。

## 从 GitHub Pages 连接本机

浏览器工具箱打开即可用。要使用回显和响应模拟，先[下载 V5](https://github.com/silencestarrystarry/web_bridge/archive/refs/heads/codex/web-bridge-v5-workbench.zip)，解压后在项目根目录运行 `python start.py`。如果旧版服务已在运行，请先关闭旧窗口。打开在线工作台，按浏览器提示允许本地网络访问。如果已错过首次连接，进入「服务」点击「连接」。浏览器或设备策略阻止跨域访问时，可以直接打开 [本机工作台](http://127.0.0.1:18999/)。

启动器默认仅监听本机。健康检查、回显和响应模拟额外信任 `https://silencestarrystarry.github.io`。浏览器的 Origin 不含路径，因此该账号同域名下的其他页面也在这一范围内。使用 `python start.py --no-pages` 可关闭这项默认授权。该设置不改变旧版服务的权限。

## 多级加载

1. **Stage 0** 先显示所有浏览器工具。存储初始化与服务连接分别执行。自动连接可在右上角「连接设置」里关闭。
2. **Stage 1** 只向选定服务的 `/api/health` 发一次 GET，最多等待 3.2 秒，最多读取 64 KiB。本地启动器在收到首次 API 请求时才载入 `server/companion.py`。加载出错仍能打开静态页。
3. **Stage 2** 验证版本和能力清单后启用服务视图。连接后保留正在操作的页面。没有后台心跳，概览显示上次检查结果，点击「刷新状态」可重新检查。
4. 超时、拒绝访问、非预期响应都会结束本次尝试并回到浏览器模式。自动失败不弹窗、不跳页、不轮询。失败信息在「服务」中查看。切换目标会取消旧连接，断开只影响本页。

网页不会替宿主安装软件、调用命令通道或启动常驻进程。需要先运行本地启动器，或已有兼容的服务。仅打开静态文件时，自动尝试限于连接。

## MuMu 和地址

- 自动模式优先采用启动器提供的同源地址。在普通静态页面，桌面默认使用 `127.0.0.1:18999`，MuMu 或 Android 默认使用 `10.0.2.2:18999`。后者是可改的预设，实际取决于模拟器网络。
- 桌面 UA 隐藏模拟器特征时，点右上角连接状态，选择「MuMu」，填入宿主机服务地址并保存。也可以选择「自定义」填写单个主机名、IP、主机加端口或完整 HTTP(S) 源。仅填主机时默认端口为 18999。输入完整 URL 时沿用其协议和端口。
- 地址未知时，可以在宿主机网络设置中查看对应网卡的 IPv4 地址。启动器默认只监听回环地址。若要让自己的模拟器经其他接口访问，可用 `python start.py --host <宿主机接口的 IPv4 地址>` 显式选择网卡，然后在模拟器打开终端打印的地址。不要将此调试服务暴露到公网。
- 浏览器存储可用时配置在当前来源下保存。不同域名、端口或文件地址可能使用不同存储。无法持久化时，设置仅在本页有效。

## 工具箱

| 工具 | 使用说明 |
| --- | --- |
| HTTP 请求 | 支持 GET、HEAD、POST，地址与查询参数双向同步，提供请求头、JSON 或文本请求体。Ctrl / Cmd + Enter 发送，支持取消，分隔线可拖动。默认 12 秒超时，响应预览上限 512 KiB |
| 历史记录 | 当前页保留最近 30 次请求的方法、完整 URL 和状态。不要把密码或令牌放进查询串。可手动清空 |
| HTTP Ping | 对填写的地址发送单次 GET，记录收到响应头和读取响应的时间。最多读取 64 KiB。HTTP 耗时与 ICMP 耗时含义不同 |
| 端口报告 | 导入已有 Nmap XML，按主机、端口或开放服务查看。支持两期对比、端口范围筛选、排序和导出。仅本地解析，不扫描网络 |
| 协议实验室 | 7 类共 112 个 URI 模板，支持组装查询参数、导入文本、自动校验和整库检查。每批最多 5000 条，检查格式与字段，不能据此判断服务可达或应用已安装 |
| 文本处理 | JSON、URL 编解码、UTF-8 Base64、SHA-256、按行去重和排序 |
| 环境自检 | 分开显示 API 可见性和实际本地读写、计算结果。报告留在本页 |
| 文本文件 | 相对路径、文件搜索、Ctrl / Cmd + S、JSON 备份和恢复。先尝试 OPFS，再尝试 IndexedDB，最后使用内存。内存模式刷新后内容丢失。编辑后请先保存再备份 |
| 分析终端 | 支持浏览器命令和离线分析命令，提供多段管道、文件重定向、Tab 补全、历史和命令示例。管道只处理本地数据。GET、HEAD、POST 和 HTTP Ping 单独执行，使用浏览器请求，不执行宿主系统命令 |

### 对比两期记录

在「端口报告」中先导入本次 XML，再点击「对比基线」选择上期 XML。没有文件时可先载入对比示例。单份报告限制为 16 MiB、50000 条端口明细。按地址、传输协议和端口匹配。仅旧报告列出的记录显示「仅基线」，本次状态记为「未记录」。仅 `open` 计入开放服务。主机汇总包括没有端口明细的主机。

点击表头排序。CSV 和 JSON 导出筛选后的全部页。URI 导出省略原始地址、用户信息和查询参数。工作台只在当前页面保留导入的报告，刷新前请导出需要的结果。

### 在分析终端中处理结果

`ports` 和 `uris` 读取对应明细表的筛选结果。`hosts` 读取当前报告的全部主机。命令可用 `|` 连接，字段用制表符分隔。输入 `help` 查看列顺序。`>` 新建文件，`>>` 追加到文件。文件可在「文本文件」中查看。

```text
ports | cut 5 | freq
ports | grep 变化 > changes.tsv
uris | grep 错误 > uri-errors.tsv
schemes | cut 2 | freq
cat changes.tsv | sha256
```

运行 `node scripts/analysis-smoke.cjs` 验证本地入口和便携 HTML。加 `--live` 则验证已发布的 Pages。测试使用示例数据与隔离的浏览器工作区。

## 本地调试接口

- `GET /api/health` 返回版本、运行时长和能力。兼容读取参考版 v4 的健康响应，按其声明显示能力，不会下载或执行外部模块。
- `GET /api/echo` 和 `POST /api/echo` 回显方法、查询参数、内容类型及正文。通过「服务概览 → 创建回显请求」可将示例送至 HTTP 工具。
- `POST /api/mock` 接受 JSON。服务页「响应模拟」可选择常用状态码和 0 至 2000 毫秒延迟，最多同时运行 4 个模拟请求。接口请求体上限 64 KiB。
- 推荐打开服务托管的同源页面。来自不透明来源（包括部分本地文件和 iframe）的请求默认只开放健康信息。`--allow-file` 会为所有不透明来源同时开放回显和模拟。`--ui-origin` 可指定一个额外受信的 HTTP(S) 前端来源，填写协议和主机，可带端口，不带路径。
- 浏览器请求遵守页面的跨域、混合内容和本地网络访问限制。不自动携带浏览器凭据，不跟随重定向。请求失败不能据此判断端口状态。

## 代码与验证

本地目录初始为空。此版本复用 [v5 开发分支的浏览器核心](https://github.com/silencestarrystarry/web_bridge/tree/b7417be2104ff1ed23945cda4e6ad0a6f14e6bea) 和 v1 文件格式，参考 [Gemini 版健康接口](https://github.com/silencestarry1-svg/web-bridge/blob/f61e9d6e8db9f5ac0132f8f42d375f37d7f9c732/server/wb_server.py#L3256)。固定入口依次加载 `src/boot.js`、本地脚本和样式。`bridge-mini.js` 可从当前静态部署位置加载同一入口。已有线上短链未重定向。图标许可见 `LICENSE-lucide.txt`。

```powershell
node --test
python -m unittest discover -s tests
node scripts/bundle.mjs
node scripts/browser-smoke.cjs
node scripts/analysis-smoke.cjs
```

浏览器测试需要当前 Node 环境可加载 Playwright、已安装 Edge，或将 `BROWSER_CHANNEL` 设为 `chrome` 使用 Chrome。测试脚本会启动临时回环服务并在完成后关闭。MuMu 分支使用模拟 UA 和拦截请求验证，未实测真实模拟器网络。

## Pages 发布与实测

V5 分支 `codex/web-bridge-v5-workbench` 的前端或启动器更新会触发 [发布流程](https://github.com/silencestarrystarry/web_bridge/actions/workflows/pages-v5.yml)。测试通过后，流程将浏览器所需的静态文件和单文件版写入 `gh-pages`，保留已有的旧版下载路径，并核对公网文件内容。也可以在 Actions 中手动运行。

在 18999 端口空闲时运行 `node scripts/pages-smoke.cjs`，可用独立的浏览器会话实测已发布的版本。脚本会在该会话中授予 Pages 本地网络访问权限，验证纯前端操作、真实连接和服务关闭后的回退。截图保存在 `.checks/`。最后一次健康检查的连接被拒绝是预期结果。
