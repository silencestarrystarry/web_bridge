# Local Web Bridge Mini

一个极简网页命令入口：自定义 PowerShell 命令、调用本地同步执行接口、显示 JSON 回显。

## 当前接口

使用已经验证成功的同步接口，不使用 async_exec：

- Method: POST
- URL: `/v1/taskmanager/exec?shell=ps&output=json`
- Content-Type: `text/plain`
- Body: PowerShell 命令原文
- Response: JSON，显示 `body` 和 `ret`

## 本地接口地址

页面允许直接修改接口地址，并提供两个快捷预设：

| 使用场景 | 默认地址 |
|---|---|
| 主机上的浏览器 | `http://127.0.0.1:59997` |
| MuMu 模拟器 | `http://10.0.2.2:59997` |

也可以自行修改 IP、主机名和端口。接口路径固定追加为 `/v1/taskmanager/exec`。

注意：`127.0.0.1` 始终指当前运行浏览器的设备自身；MuMu 通过 `10.0.2.2` 访问宿主机回环地址。两种入口是否可达，取决于本地服务监听方式、模拟器网络和防火墙设置。

## GitHub + jsDelivr

仓库：<https://github.com/silencestarrystarry/web_bridge>

前端脚本固定版本（Commit SHA）：

`b10e937b5a8966a8dde088ec922b60c361eda380`

CDN 地址：

<https://cdn.jsdelivr.net/gh/silencestarrystarry/web_bridge@b10e937b5a8966a8dde088ec922b60c361eda380/bridge-mini.js>

脚本 SRI：

`sha384-cQLIO0I7U1TaHldbtR3XCMHk3vKHZ+RFjUxGaFunxgL3DkomCKHecbcGec6smMkh`

## Web Maker 最小嵌入

HTML 参数只放骨架：

```html
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<div id="app">正在加载 Local Exec Mini...</div>
```

JS 参数只放远程加载器：

```javascript
var s = document.createElement("script");
s.src = "https://cdn.jsdelivr.net/gh/silencestarrystarry/web_bridge@b10e937b5a8966a8dde088ec922b60c361eda380/bridge-mini.js";
s.integrity = "sha384-cQLIO0I7U1TaHldbtR3XCMHk3vKHZ+RFjUxGaFunxgL3DkomCKHecbcGec6smMkh";
s.crossOrigin = "anonymous";
s.onerror = function () {
  document.getElementById("app").textContent = "加载失败：请检查 jsDelivr 网络连接";
};
document.head.appendChild(s);
```

也可以直接打开仓库中的 `index.html`（该文件同样加载固定版本的 jsDelivr 脚本并校验 SRI）。

## 更新方式

1. 修改 `bridge-mini.js`。
2. 提交到 GitHub。
3. 获取新 Commit SHA。
4. 计算新脚本的 SHA-384 SRI。
5. 将 Web Maker 加载器中的 `@旧SHA` 和 `integrity` 替换为新值。

固定 SHA 可避免 CDN 的 `@main` 随分支更新而变化；SRI 用于校验下载到的脚本内容。

## 安全

该页面会把用户输入的命令发送给本地 PowerShell 执行接口。执行前会弹出确认框。不要在不可信网站中加载该脚本，不要把任何访问令牌或密码放入公开仓库。

CORS 不是鉴权机制。如果本地接口没有认证，任何能够访问该端口的网页都可能尝试发起请求。建议本地服务增加配对认证、限制允许来源，并限制监听范围；不要将高权限执行接口暴露到公网。
