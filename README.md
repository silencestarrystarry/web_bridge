# Web Bridge · Workstation Rebuild

A lightweight browser workstation for restricted Windows / cloud-desktop environments. The browser provides the desktop UI; a small local agent provides filesystem, process, app-launch and terminal capabilities. The native agent is the normal backend. TaskManager (59997) is retained only as an optional bootstrap and legacy console.

This branch is a clean rebuild track. It does not replace main or the Gemini implementation in silencestarry1-svg/web-bridge.

## Design goals

- **Independent runtime:** daily actions use the Web Bridge agent API, not the old taskmanager exec endpoint.
- **Short bootstrap:** one bundled Python file is downloaded, not a 25-file asset tree. The launcher starts the daemon and returns; it does not wait on serve_forever or run a long synchronous health loop.
- **Persistent terminal:** selectable command templates sit beside a terminal dock on desktop; narrow screens can switch between workspace and terminal.
- **Explorer-free desktop:** browse, create, rename, edit, upload and download files in the browser; launch programs and inspect processes through the agent.
- **Same-origin MuMu path:** open the server URL inside MuMu (http://10.0.2.2:18999/) so UI and API share one origin. Do not load the app over HTTPS and call a private HTTP endpoint from a cross-origin iframe.
- **Python standard library only:** Python 3.7+; no pip install.

## Run locally

~~~powershell
python server\wb_server.py --host 127.0.0.1 --port 18999
~~~

Open http://127.0.0.1:18999/.

For MuMu or another device that must reach the host, bind to all interfaces **with a token**:

~~~powershell
python server\wb_server.py --host 0.0.0.0 --port 18999 --token YOUR_RANDOM_TOKEN
~~~

Then open http://10.0.2.2:18999/ inside MuMu and enter the token in Settings. A non-loopback bind without --token is rejected.

## TaskManager one-click bootstrap

The bootstrap downloads one generated server bundle, starts it as a detached process and immediately returns PID, URLs, token and log path. The `bootstrap-20261214.ps1` entrypoint is a new path to avoid stale CDN cache entries. CDN branch paths are used on the China-friendly mirror; immutable commit URLs and GitHub Raw are fallback sources. It does not synchronously wait for a long-running server process.

From the TaskManager PowerShell console, run this compact command:

~~~powershell
$u='https://testingcf.jsdelivr.net/gh/silencestarrystarry/web_bridge@workstation-rebuild/scripts/bootstrap-20261214.ps1';$f=Join-Path $env:TEMP 'wb-bootstrap.ps1';iwr $u -OutFile $f -UseBasicParsing -TimeoutSec 20;& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $f
~~~

The output includes:

- WB_URL_PC — http://127.0.0.1:18999/
- WB_URL_MUMU — http://10.0.2.2:18999/
- WB_TOKEN — required pairing token for the remote bind
- WB_LOG — server log file

Open the matching URL and paste WB_TOKEN into Settings. If the bootstrap command itself is blocked by the browser, paste it into the existing 59997 interaction console. The TaskManager endpoint may still be restricted by CORS / mixed-content rules when called from an HTTPS iframe; the direct local URL avoids that for normal use.

## Frontend / bundle

- index.html — static entry point for GitHub Pages or local preview.
- web/app.css, web/app.js — UI source.
- server/wb_server.py — stdlib backend source.
- scripts/build.py — embeds the UI into one distributable Python file.
- dist/wb_server.py — generated single-file deployment artifact.
- scripts/bootstrap.ps1 — short-running TaskManager-assisted deployment.
- tests/test_server.py — API, auth, file and async command tests.

Build the deployment bundle:

~~~sh
python scripts/build.py
~~~

Run tests:

~~~sh
python -m unittest discover -s tests -v
python -m py_compile server/wb_server.py dist/wb_server.py
node --check web/app.js
~~~

## Browser preview limitations

The browser panel uses a sandboxed iframe, not a full Chromium browser. Many public websites (including Bing, Google, YouTube and some sign-in pages) send frame restrictions and cannot be rendered inside another page. For those sites, use the explicit **Open in new tab** action; this is a browser security boundary, not a backend connectivity failure. The panel provides an iframe preview for sites that permit embedding.

## API outline

| Method | Endpoint | Purpose |
|---|---|---|
| GET | /api/v1/health | Public health / version / capabilities |
| GET | /api/v1/system | Host information |
| GET | /api/v1/fs/roots | Drives and bookmarks |
| GET | /api/v1/fs/list?path=... | Directory listing |
| GET | /api/v1/fs/read?path=... | Text file read |
| GET | /api/v1/fs/download?path=... | Binary download |
| POST | /api/v1/fs/write | Atomic text write |
| POST | /api/v1/fs/mkdir | Create directory |
| POST | /api/v1/fs/rename | Rename / move |
| POST | /api/v1/fs/delete | Delete file or empty directory |
| POST | /api/v1/fs/upload | Upload (20 MB limit) |
| POST | /api/v1/commands | Start command asynchronously; returns task ID immediately |
| GET | /api/v1/tasks/{id}?after=0 | Read output chunks and task status |
| POST | /api/v1/tasks/{id}/cancel | Stop task |
| GET | /api/v1/apps | Known and Scoop app discovery |
| POST | /api/v1/apps/launch | Launch executable or URL |
| GET | /api/v1/processes | Process list |
| POST | /api/v1/processes/kill | Terminate process |

## Security

The agent can execute commands and manipulate files with the permissions of the account that starts it. Keep it on loopback unless remote access is required. Remote binding requires a token; do not expose the port to the public internet. The TaskManager compatibility console is a separate, legacy high-privilege path and should only be used on a trusted local host. Browser CORS policy is not authentication.

## GitHub Pages static shell

The static front-end is mirrored on the gh-pages branch. To activate the Pages URL, perform the one-time repository setting:

1. Open Settings → Pages.
2. Under Build and deployment, choose Deploy from a branch.
3. Select branch gh-pages and folder /(root), then Save.
4. The expected URL is https://silencestarrystarry.github.io/web_bridge/.

The connected GitHub App can push the branch but cannot create or enable a Pages site through repository settings. The static Pages page is a launcher / preview; for filesystem and terminal access, start the native agent and open its same-origin URL (127.0.0.1 or 10.0.2.2). This avoids cross-origin HTTPS-to-private-HTTP browser restrictions.

## Current scope

This rebuild establishes the new layout, API contract, detached bootstrap path, file editor, app launcher and asynchronous terminal. It is a development branch and must pass the included tests and real Windows / MuMu smoke tests before being treated as a production replacement.
