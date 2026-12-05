# Local Web Bridge Mini

一个极简网页命令入口：自定义 PowerShell 命令、调用本地同步执行接口、显示 JSON 回显。

## 当前接口

使用已经验证成功的同步执行接口，不使用 async_exec：

- Method: POST
- Path: `/v1/taskmanager/exec`
- Query: `shell=ps&output=json`
- Content-Type: `text/plain`
- Body: PowerShell 命令原文
- Response: JSON，显示 `body` 和 `ret`

本地接口基地址由运行环境决定，可在页面中自行配置。README 不记录本地 IP、主机名或端口。

## 固定 Web Maker 参数

HTML 参数永久固定为以下内容，不放版本号、IP、端口、配置或其他动态值：

```html
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<div id="app">Loading...</div>
```

JS 参数也使用固定加载器，只从 GitHub 主分支加载应用文件：

```javascript
var s = document.createElement("script");
s.src = "https://cdn.jsdelivr.net/gh/silencestarrystarry/web_bridge@main/bridge-mini.js";
s.onerror = function () {
  document.getElementById("app").textContent = "加载失败：请检查 jsDelivr 网络连接";
};
document.head.appendChild(s);
```

HTML 骨架参数和 JS 加载器参数都不随应用版本更新而改变。以后只需更新仓库中的 `bridge-mini.js`，Web Maker 原始链接和它生成的短链接都不需要更换。

加载器使用可变的 `@main` 分支，因此不固定 SRI；这是为了让远程应用更新时不必修改启动 URL。只应从自己控制的仓库加载代码，并审查每次提交。

## GitHub + jsDelivr

仓库：<https://github.com/silencestarrystarry/web_bridge>

稳定 CDN 地址：

<https://cdn.jsdelivr.net/gh/silencestarrystarry/web_bridge@main/bridge-mini.js>

仓库中的 `index.html` 也使用同一稳定地址。

## 更新方式

1. 只修改 `bridge-mini.js`。
2. 提交到 GitHub 的 `main` 分支。
3. `@main` 属于分支引用，jsDelivr 官方文档标注分支缓存时间为 12 小时；更新可能不会立即出现在所有 CDN 节点或浏览器中。
4. 不要假设官方 purge 工具能刷新 `@main`：官方文档注明 purge 需要有效的 semver 版本，不能用于静态版本链接。
5. 不修改 Web Maker 的 HTML 参数、JS 加载器参数或短链接。

## 安全

该页面会把用户输入的命令发送给本地 PowerShell 执行接口。执行前必须勾选确认框。不要在不可信网页中加载该脚本，不要把访问令牌、密码或其他秘密放入公开仓库。

在支持 Chrome Local Network Access 的浏览器中，HTTPS 页面访问 HTTP 本地接口还需要浏览器授予本地网络权限。请求应声明正确的目标地址空间，并由用户点击触发。若页面运行在跨源 iframe 中，外层页面还必须委派 `local-network` 或 `loopback-network` 权限。

CORS 不是鉴权机制。如果本地接口没有认证，其他网页也可能尝试向它发起请求。建议本地服务增加配对认证、限制允许来源，并限制监听范围；不要将高权限执行接口暴露到公网。
