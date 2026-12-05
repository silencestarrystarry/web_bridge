# Web Bridge v2

模块化本地命令工作台，包含环境配置、命令模板、自由终端、执行历史、网络诊断与多 CDN 启动器。

## 项目结构

- `index.html`：GitHub Pages 独立入口。
- `bridge-mini.js`：旧 Web Maker 固定入口的兼容加载器。
- `src/boot.js`：解析最新提交并加载模块，支持 CDN 备用节点。
- `src/main.js`：工作台生命周期与界面组装。
- `src/core/`：状态管理、模板引擎、HTTP 传输。
- `src/ui/`：环境栏、命令模板、自由终端与历史记录。
- `config/endpoints.json`：本地环境地址及接口协议配置。
- `templates/`：可扩展的 JSON 命令模板。
- `styles/`：工作台样式。
- `scripts/test.js`：静态检查与接口契约测试。

本地接口的具体 IP、主机名和端口只放在运行配置中，不在 README 中公开。

## 固定入口原则

既有 Web Maker HTML 骨架和固定 JS 加载器参数保持不变。旧入口加载 `bridge-mini.js`，由兼容加载器解析 GitHub 最新提交并启动 v2。后续功能更新应修改仓库文件，不要求重新生成 Web Maker URL 或短链接。

GitHub Pages 独立入口可用于不适合跨源 iframe 的浏览器环境。实际本地网络访问仍取决于浏览器权限、CORS、页面安全上下文和宿主服务配置。

## 接口协议

默认同步执行接口：

- Method: `POST`
- Path: `/v1/taskmanager/exec`
- Query: `shell=ps&output=json`
- Content-Type: `text/plain`
- Body: 命令原文
- Response: JSON

使用同步 `exec`，不使用会重复触发的 `async_exec`。

## 更新与缓存

启动器通过 GitHub API 解析提交 SHA，并使用不可变提交地址加载资源。多个 CDN 节点会进行探测；样式或主模块加载失败时会尝试备用节点。GitHub Pages 同源入口可作为备用资源源。

更新传播时间受 GitHub API、CDN 节点和网络状态影响，不承诺固定秒级生效。

## 开发与测试

需要 Node.js 20 或兼容版本：

```sh
npm test
```

本地静态预览可使用任意静态文件服务器。具体本地访问地址由开发环境决定。

## 安全说明

自由终端会执行用户输入的本地命令，每次执行前必须勾选确认框；标记为高风险的模板可要求再次确认。不要在不可信网页中加载本工作台，也不要在公开仓库中放置密码、访问令牌或其他秘密。

CORS 不是鉴权机制。高权限本地执行服务应限制监听范围、校验来源并增加配对认证，不要暴露到公网。
