# Web Bridge · Browser Mini + Local Agent

当前开发分支优先建设 v5 Browser Mini。**L0 是严格的纯浏览器工作区**：不要求本地 Agent、TaskManager 或任何后端；不会在启动阶段连接本机服务、发送网络请求或扫描局域网。

旧版 v2 命令工作台、模板和后端代码仍保留用于兼容，但不属于 L0。L1 本地配对适配器与 L2 授权工作站代理是独立后续阶段，不会由 L0 自动启用。

## Browser Mini v5 · L0

- **固定启动链**：index.html → src/boot.js → src/mini.js。固定 HTML 入口与现有兼容短链不变。
- **浏览器虚拟工作区**：OPFS → IndexedDB → 内存降级；仅保存用户在页面内创建的文本文件。
- **编辑器与文本备份**：当前页面编辑、保存、删除；JSON 备份和恢复通过页面文本框完成。
- **Mini Shell**：固定命令白名单，只操作浏览器虚拟工作区；不执行系统命令或任意 JavaScript。
- **文本工具**：Base64、JSON 格式化、SHA-256。
- **当前页自检**：检查 localStorage、IndexedDB、OPFS、WebCrypto、WebAssembly 的实际本地读写/计算能力；报告保留在当前页面。

### L0 明确不做

- 不使用文件/目录选择器、拖放导入、宿主文件路径。
- 不使用剪贴板 API、下载、弹窗或新标签页。
- 不调用 Fetch、XHR、WebSocket 连接，不探测 localhost，不扫描局域网。
- 不连接 59997、18998、18999，不执行命令，不启动程序。
- 不使用 Explorer、CMD、PowerShell、系统组件或管理员权限。
- 不自动部署、配对、配置 SSH/Tailscale 或远程执行。

浏览器虚拟文件系统不是 Windows 硬盘。Mini Shell 不是系统终端。浏览器 API 存在不代表权限已授予；自检也不等于证明宿主沙箱策略完备。

## L1 / L2 后续边界

- **L1 Bridge**：用户明确配对并完成认证后，才接入指定本地服务与受限能力。
- **L2 Remote**：授权工作站代理，采用目录范围、程序白名单和显式授权。
- L0 不自动发现或升级到 L1/L2。加载更多网页代码不能突破浏览器安全边界。

## 验证

在项目根目录运行 npm test。

真实浏览器验证：打开固定入口 → **环境诊断** → **运行当前页自检**。结果直接显示在当前页面，不需要导出、下载、复制或切换窗口。

---

## Legacy v2 workbench

以下旧版配置、命令模板与后端接口文档仅用于维护既有 v2 工作台，不代表 Browser Mini L0 的能力，也不会被 L0 启动器加载。

## 1. 固定入口与兼容策略

现有 Web Maker HTML 骨架、JS 加载器参数和已经生成的短链接保持不变。仓库根目录的 `bridge-mini.js` 是兼容入口：

1. 查询 GitHub `main` 分支最新 Commit SHA。
2. 将 SHA 传递给 `src/boot.js`，避免启动器重复查询。
3. 从多个 jsDelivr 镜像尝试加载同一提交版本的 v2 文件。
4. 若 GitHub API 不可用，才退回分支引用；分支引用可能受 CDN 缓存影响。

固定 HTML 骨架继续使用：

```html
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<div id="app">Loading...</div>
```

Web Maker 的固定加载器只负责加载 `bridge-mini.js`。日常功能更新不需要重新生成 Web Maker URL 或短链接。

## 2. 项目结构

```text
web_bridge/
├── index.html                  # GitHub Pages / 本地静态服务入口
├── bridge-mini.js              # 旧 Web Maker URL / 短链接兼容入口
├── package.json                # 无第三方依赖的测试命令
├── config/
│   └── endpoints.json          # 环境地址与接口协议配置
├── templates/
│   ├── manifest.json           # 模板分类清单
│   ├── quick-ops.json          # 常用系统与文件巡检
│   ├── mumu-bridge.json        # 剪贴板与 ADB 联动
│   └── process-service.json    # 进程、网络与服务排障
├── src/
│   ├── boot.js                 # SHA 解析、CDN 加载与失败切换
│   ├── main.js                 # 工作台生命周期、状态协调与热更新
│   ├── core/
│   │   ├── state.js            # 本地状态、偏好、历史和自定义模板
│   │   ├── transport.js        # 请求构造、同步执行与浏览器诊断
│   │   └── template-engine.js  # 参数校验与命令模板编译
│   └── ui/
│       ├── dom.js              # DOM、复制与提示工具
│       ├── endpoint-bar.js     # 环境选择、连通检测和独立页面提示
│       ├── template-panel.js   # 模板分类、参数编辑和模板管理
│       └── console-panel.js    # 自由终端、输出和历史记录
├── styles/
│   └── workbench.css           # 桌面与移动端样式
└── tests/
    └── core.test.js            # 核心逻辑与模板回归测试
```

## 3. 部署

### GitHub Pages（推荐用于独立页面）

1. 打开仓库 Settings → Pages。
2. 在 Build and deployment 中选择 Deploy from a branch。
3. 选择 `main` 分支和仓库根目录 `/`，保存。
4. 等待 GitHub Pages 完成首次部署。
5. 使用仓库对应的 GitHub Pages 地址打开工作台；可以为该地址生成书签或短链接。

独立顶层页面可避开 Web Maker 预览 iframe 的一部分嵌入策略限制。它仍然需要浏览器允许网页访问本地网络；GitHub Pages 不会替本地服务授予权限，也不会绕过 CORS。

### Web Maker 固定短链接

旧入口由 `bridge-mini.js` 兼容。部署新版本后，jsDelivr 对 `@main` 分支的缓存可能导致兼容入口暂时仍返回旧文件。缓存过期后，入口会解析最新 SHA，并加载该提交对应的 v2 资源。

请不要为了更新 v2 功能而修改固定 HTML 骨架、Web Maker JS 加载器参数或短链接。

### 本地开发

在项目根目录运行静态文件服务器：

```powershell
python -m http.server 8090
```

然后打开本地静态服务地址。不要直接通过 `file://` 打开，因为浏览器通常会限制本地 ES Module 和资源加载。

## 4. 环境与接口配置

所有运行环境和接口协议集中在 `config/endpoints.json`：

- `environments`：浏览器环境与目标服务地址。
- `autoDetectEnvironment`：是否根据 User-Agent 自动选择环境。
- `apis`：请求方法、路径、查询参数、请求头、Body 模式和响应字段映射。
- `defaultApi`：默认接口。

页面提供「自动识别」、环境手动选择和自定义地址。自动识别会在每次启动时重新判断；手动选择会保存为用户偏好，直到再次选择自动识别。

当前同步命令接口使用 `POST`、`text/plain` 原始命令正文，并读取 JSON 响应。请求在用户点击处理函数内同步发起，不使用周期性 `async_exec`。

## 5. 命令模板

模板由 `templates/manifest.json` 组织，每个分类文件保存一组模板。新增模板时，先声明参数，再编写命令：

```json
{
  "id": "list-folder",
  "title": "列出目录",
  "api": "ps-exec",
  "params": [
    {
      "key": "folder",
      "label": "目录路径",
      "type": "text",
      "default": "C:\\Work"
    }
  ],
  "command": "Get-ChildItem -LiteralPath {{ps:folder}} | Out-String"
}
```

占位符规则：

- `{{ps:key}}`：作为 PowerShell 单引号字符串插入，内部单引号会转义。
- `{{num:key}}`：转换为数值并进行参数边界校验。
- `{{key}}`：数字参数按数字处理；具有选项白名单的 `select` 参数按白名单原样插入；文本参数默认使用 PowerShell 单引号转义。
- `{{raw:key}}`：只允许用于具有明确选项白名单的 `select` 参数。
- 未声明的参数会报错，不会静默插入空字符串。

高风险模板可使用 `confirm: true` 或 `confirmWhen` 配置二次点击确认。自由终端要求用户勾选执行确认；从自由终端保存的自定义模板也默认要求确认。

## 6. 浏览器与本地网络

- MuMu / Android 与桌面浏览器的目标地址不同，自动识别结果可以手动覆盖。
- `POST` + `Content-Type: text/plain` 保持与已验证请求一致，不额外添加 `targetAddressSpace`。
- HTTPS 页面访问 HTTP 本地服务时，浏览器可能要求本地网络访问授权。
- 若工作台运行在跨源 iframe 中，外层页面的 Permissions-Policy 可能限制本地网络请求。子页面不能自行修改父页面策略；遇到失败时，优先通过 GitHub Pages 独立顶层页面对照测试。
- `Failed to fetch` 是浏览器通用错误，不能单凭该错误区分 CORS、权限策略、混合内容、DNS 或连接失败。工作台会展示页面 Origin、目标 Origin、安全上下文、iframe 和权限策略诊断信息。

## 7. 更新机制

1. 修改需要更新的源文件。
2. 提交到 `main` 分支。
3. `bridge-mini.js` 兼容入口解析最新 Commit SHA。
4. 启动器优先加载 SHA 固定版本的资源，并在资源实际加载失败时切换 CDN 镜像。
5. 模板和接口配置可在工作台中单独热更新；代码更新使用「拉取最新代码」。

GitHub API 可能遇到网络失败或速率限制；此时兼容入口会退回分支引用，不能保证每次都即时更新。SHA 固定资源不会因分支变化而改变。

## 8. 测试

项目不依赖第三方 npm 包，使用 Node.js 内置测试运行器：

```powershell
npm test
```

测试覆盖：

- 环境识别与地址规范化。
- 同步 `exec` 请求结构及 `text/plain` Body。
- JSON 响应解析。
- PowerShell 参数转义、数值边界和 select 白名单。
- 高风险模板确认规则。
- 仓库内全部默认模板的编译。
- 请求在函数返回前同步发起。

自动化测试不能代替真实浏览器测试。GitHub Actions 在相关源文件变更时运行同一套测试。GitHub Pages、Web Maker iframe、桌面 Chrome/Edge 和 MuMu 浏览器仍需分别验证。

## 9. 安全注意事项

本项目的本地执行接口具有执行系统命令的能力。前端确认框不是服务端鉴权，也不能阻止其他网页直接请求未受保护的本地接口。

- 不要把本地执行服务暴露到公网。
- 本地服务应自行实施来源限制、配对认证或其他访问控制；CORS 不是认证机制。
- 不要在公开仓库提交访问令牌、密码或个人文件内容。
- 自由终端只执行自己理解且信任的命令；历史记录保存在当前浏览器本地。
- `clip-exec` 等从剪贴板读取并执行内容的模板属于高风险操作，执行前必须核对剪贴板内容。
