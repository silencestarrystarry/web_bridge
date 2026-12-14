# Web Bridge · Workstation Rebuild

A lightweight browser workstation for restricted Windows / cloud-desktop environments. The browser provides the desktop UI; a small local Python agent provides filesystem, process, app-launch and terminal capabilities. The native agent is the normal backend. TaskManager (59997) is retained only as an optional deployment console and legacy compatibility path.

This branch replaces the previous post-start token / pairing design with deployment-time public-key authorization.

## Design goals

- **Independent runtime:** normal file, process and command operations use the Web Bridge agent API, not the old TaskManager exec endpoint.
- **Short bootstrap:** one bundled Python file is downloaded and launched as a detached process.
- **Persistent terminal:** selectable command templates sit beside a terminal dock on desktop; narrow screens can switch between workspace and terminal.
- **Explorer-free desktop:** browse, create, rename, edit, upload and download files in the browser; launch programs and inspect processes through the agent.
- **Same-origin MuMu path:** open the agent URL inside MuMu at http://10.0.2.2:18999/ so UI and API share one origin.
- **Python standard library only:** Python 3.7+; no pip install.

## Public-key authentication

The browser generates a P-256 ECDSA key pair. The public key is encoded in OpenSSH authorized_keys format:

~~~text
ecdsa-sha2-nistp256 BASE64_PUBLIC_KEY
~~~

The private key stays in that browser's local storage. The public key is included in the generated deployment command and passed to the server as one or more --authorized-key arguments. The server does not need a password, shared token, challenge round-trip, or manual token entry.

Every protected API request is signed by the browser private key. The signed canonical message includes:

- protocol version and public-key fingerprint
- HTTP method and exact request path, including query string
- millisecond timestamp
- random 128-bit nonce
- SHA-256 hash of the exact request body

The server verifies the ECDSA P-256 signature, enforces a 30-second timestamp window, and rejects reused nonces. Each server start also creates a fresh instance ID that is included in every signed request, so a packet captured before a restart is invalid after the restart even though the in-memory nonce cache has been reset. Nonces are tracked per public key. Public keys can be listed, added, renamed and revoked through signed API calls; changes are persisted in the authorized_keys file.

### Browser key handoff

When the deployment page is hosted on a different origin from the local agent, browser local storage is origin-scoped. The page therefore offers a connection link with the private key in the URL fragment. The fragment is not included in the HTTP request. The local page imports the key, stores it under its own origin, and immediately removes the fragment from the address bar.

Treat this connection link as a credential. Do not share it with anyone unless you intend to grant them that browser identity. For another device, generate a separate key on that device, copy only its public key into the authorization list, and use that device's own connection link.

### Important distinction

The deployment command contains public keys only; it is not itself an authentication secret. The commands sent to the running backend are what receive per-request ECDSA signatures. If the bootstrap script itself needs publisher authenticity, that is a separate code-signing layer and should use a pinned publisher verification key.

## Run locally

Generate a key pair in the Web Bridge deployment page, then start the server with the displayed public key:

~~~powershell
python server\wb_server.py --host 127.0.0.1 --port 18999 --authorized-key "ecdsa-sha2-nistp256 BASE64_PUBLIC_KEY"
~~~

For MuMu or another device that must reach the host:

~~~powershell
python server\wb_server.py --host 0.0.0.0 --port 18999 --authorized-key "ecdsa-sha2-nistp256 BASE64_PUBLIC_KEY"
~~~

Multiple authorized devices use repeated --authorized-key arguments. The server also accepts --authorized-keys-file for a persisted OpenSSH-style key list.

## TaskManager one-click bootstrap

Open the deployment page, generate the current browser key, add any other device public keys, choose the port and listening range, then copy the generated PowerShell command. The command is editable and includes the selected public keys. Paste it once into the TaskManager PowerShell console.

The generated command downloads scripts/bootstrap-pubkey.ps1, which downloads the standalone server bundle, writes the authorized public keys, and starts the agent outside the TaskManager request process where WMI is available. The bootstrap returns promptly and does not wait on the long-running server loop.

The output includes:

- WB_URL_PC — local browser URL.
- WB_URL_MUMU — emulator URL when LAN binding is enabled.
- WB_AUTH_MODE — ssh-p256-ecdsa-sha256.
- WB_AUTHORIZED_KEYS — number of public keys loaded.
- WB_KEYS_FILE — persisted public-key list.
- WB_LOG — server log file.

After startup, copy the browser's connection link from the deployment page and open it. The browser imports its private key automatically; no manual input is required.

The agent refuses to reuse an older token-based server as the new public-key server. Stop the old Web Bridge process manually once before deploying this version.

## Other devices

1. On each device, open the deployment page and generate a separate device key.
2. Copy that device's SSH public key.
3. On an already authorized browser, open Deployment & Authorization and paste the new public key. The running server adds it immediately and persists it.
4. On the new device, either use its connection link to import the private key into the agent origin, or open the agent directly and keep the key generated there. For MuMu, open http://10.0.2.2:18999/ inside the emulator, copy its newly generated public key, authorize it from the PC, then refresh the MuMu page.
5. To revoke a device, use the revoke action in the authorized-device list. The server rejects that key from then on.

The public-key list is also shown in the deployment page. You can copy individual keys, rename devices, edit the generated deployment command, and copy it for a future deployment.

## Frontend / bundle

- index.html — static entry point for GitHub Pages or local preview.
- web/app.css — workstation styles.
- web/auth.js — P-256 key generation, OpenSSH public-key encoding and browser request signing.
- web/app.js — workstation UI and deployment / device authorization page.
- server/wb_server.py — standard-library backend source and ECDSA verifier.
- scripts/build.py — embeds the UI assets into standalone Python bundles.
- dist/wb_server.py — generated standalone bundle.
- dist/wb_server-pubkey.py — generated public-key deployment bundle.
- scripts/bootstrap-pubkey.ps1 — public-key deployment script.
- tests/test_server.py — SSH key parsing, ECDSA verification, replay, key management, file and async command tests.
- tests/test_auth.js — browser P-256 key generation and signature tests.

Build bundles:

~~~sh
python scripts/build.py
~~~

Run tests:

~~~sh
python -m unittest discover -s tests -v
python -m py_compile server/wb_server.py dist/wb_server.py dist/wb_server-pubkey.py
node --check web/auth.js
node --check web/app.js
node tests/test_auth.js
~~~

## API outline

| Method | Endpoint | Purpose |
|---|---|---|
| GET | /api/v1/health | Public health / version / auth mode |
| GET | /api/v1/auth/keys | List authorized public keys |
| POST | /api/v1/auth/keys/add | Add a device public key |
| POST | /api/v1/auth/keys/rename | Rename a device |
| POST | /api/v1/auth/keys/remove | Revoke a device |
| GET | /api/v1/system | Host information |
| GET | /api/v1/fs/roots | Drives and bookmarks |
| GET | /api/v1/fs/list?path=... | Directory listing |
| GET | /api/v1/fs/read?path=... | Text file read |
| GET | /api/v1/fs/download?path=... | Binary download |
| POST | /api/v1/fs/write | Atomic text write |
| POST | /api/v1/fs/mkdir | Create directory |
| POST | /api/v1/fs/rename | Rename / move |
| POST | /api/v1/fs/delete | Delete file or directory |
| POST | /api/v1/fs/upload | Upload |
| POST | /api/v1/commands | Start command asynchronously |
| GET | /api/v1/tasks/{id}?after=0 | Read output chunks and task status |
| POST | /api/v1/tasks/{id}/cancel | Stop task |
| GET | /api/v1/apps | Known and Scoop app discovery |
| POST | /api/v1/apps/launch | Launch executable or URL |
| GET | /api/v1/processes | Process list |
| POST | /api/v1/processes/kill | Terminate process |

## Security limitations

The agent can execute commands and manipulate files with the permissions of the account that starts it. Keep it on loopback unless MuMu / another device must connect. Do not expose the port to the public internet.

ECDSA signatures authenticate requests and prevent modification. The timestamp and nonce checks reject a captured request when it is replayed after its first accepted use. However, HTTP does not encrypt request or response contents and cannot fully prevent an active on-path attacker from racing a captured request or modifying traffic. Use a trusted local network, host firewall, VPN / SSH tunnel, or HTTPS before exposing the agent to an untrusted network. CORS is not authentication.

The TaskManager compatibility console is a separate, legacy high-privilege path and should only be used on a trusted local host.

## GitHub Pages static shell

The static front-end is mirrored on the gh-pages branch. To activate the Pages URL, perform the one-time repository setting:

1. Open Settings → Pages.
2. Under Build and deployment, choose Deploy from a branch.
3. Select branch gh-pages and folder /(root), then Save.
4. The expected URL is https://silencestarrystarry.github.io/web_bridge/.

The connected GitHub App can push the branch but cannot create or enable a Pages site through repository settings. The static Pages page can generate keys and deployment commands. After the agent starts, use its same-origin connection URL (127.0.0.1 or 10.0.2.2) for API operations.

## Current scope

This is a development branch. The public-key protocol, generated bundle and browser UI must pass CI and real Windows / MuMu smoke tests before the branch is treated as a production replacement.

### Connection address defaults

The browser chooses `http://127.0.0.1:18999` on desktop and `http://10.0.2.2:18999` in Android/MuMu browsers when opened from GitHub Pages. The frontend verifies the SSH public-key auth mode and server instance ID before showing the agent as connected; legacy v4.0.0/token servers are reported as incompatible instead of being mistaken for a healthy current agent. If the page is served by the agent on port 18999, it uses that same origin. A previously saved TaskManager endpoint on port `59997` is migrated to the standalone agent endpoint. If the browser still cannot reach the service, open `http://10.0.2.2:18999/` directly inside MuMu or check the API address under Settings.
