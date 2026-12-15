# Browser Mini L0 architecture

The fixed entry remains unchanged: index.html → src/boot.js → src/mini.js. The Mini runtime is a classic script with no external dependencies. It does not load the full backend workbench.

## L0: browser-only boundary

L0 is deliberately limited to capabilities available inside the current browser page:

- Browser-private virtual workspace, stored with OPFS when available, otherwise IndexedDB, otherwise volatile memory.
- Text editor for files created inside the virtual workspace.
- Text-based JSON backup and restore inside the current page.
- Mini Shell with a fixed allowlist of virtual-workspace commands: help, pwd, ls, cat, touch, write, rm, whoami, info, and clear.
- Local text tools: Base64, JSON formatting, and SHA-256 when WebCrypto is available.
- Current-page diagnostics and a local self-check for localStorage, IndexedDB, OPFS, WebCrypto, and WebAssembly.

The virtual workspace is not the host filesystem. Mini Shell is not CMD, PowerShell, Python, or an operating-system terminal. It never evaluates arbitrary JavaScript or launches a process.

## Explicit exclusions

L0 does not use:

- File or directory pickers, drag-and-drop import, or host filesystem paths.
- Clipboard APIs, generated downloads, popups, or new tabs.
- Fetch, XMLHttpRequest, WebSocket connections, WebRTC address gathering, local-agent probes, or LAN scanning.
- Explorer, CMD, PowerShell, system APIs, installed applications, or administrator privileges.
- Automatic deployment, pairing, SSH/Tailscale setup, or remote execution.

The diagnostic screen may report whether selected browser APIs exist. API presence is not proof of permission or successful operation. The self-check performs only local browser-private storage and computation tests. It does not test the completeness of the host sandbox policy.

## Storage and failure behavior

- OPFS is preferred when its root directory can be opened.
- IndexedDB is the fallback when OPFS is unavailable during adapter initialization.
- Memory is the final fallback.
- If an existing store cannot be read or validated, the Mini does not overwrite it. It switches to a temporary memory workspace and reports that the original data was left untouched.
- Storage failures during save are visible. The UI does not claim that unsaved content was persisted.
- Text-only workspace limits: 2 MiB per file, 8 MiB total, 256 files, and relative paths only.

## L1 and L2 are separate milestones

L1 may later add an explicitly paired, authenticated local adapter. L2 may later add an authorized workstation agent with scoped filesystem access and an application allowlist. Neither level is loaded or inferred by L0. A browser page cannot gain host filesystem or process privileges by loading more JavaScript.

## Validation

Run npm test for the Node.js contract tests, then open the fixed entry in a real browser and use 环境诊断 → 运行当前页自检. The report stays in the page text area. No export, clipboard, popup, file picker, or network request is involved.

The test suite checks that the Mini source does not introduce file pickers, clipboard access, downloads, dialogs, network requests, arbitrary evaluation, or LAN discovery. Real browser checks are still required to establish which APIs are available in a specific sandbox. An unavailable API is reported as unavailable or restricted; it is not treated as evidence that the host policy is secure.
