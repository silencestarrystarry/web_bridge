# Browser Mini architecture (v5 foundation)

The fixed Web Maker shim remains unchanged. Its pinned boot script now loads the classic-script Mini shell, not the full runtime. Direct index.html and local static hosting use the same entry. No service discovery occurs during startup.

## Capability boundaries
- Workspace: OPFS preferred, IndexedDB fallback, memory if neither initializes. Save errors are visible. No silent reset of unreadable data. Text-only 2 MiB/file, 8 MiB content total, 256 files. Backups are explicit JSON exports. Browser data is scoped to the page origin; cross-origin migration uses export/import.
- Real files: browser file input, drop, explicit directory read picker (top-level files only), and save-as picker. Import creates copies; no arbitrary paths, automatic directory traversal or OS commands.
- Discovery: explicit click, read-only health request to the two known Web Bridge loopback aliases on 18999. No arbitrary scanning, no fallback to legacy command endpoints. HTTP success is not authentication. Failure is indeterminate.
- Offline: optional same-origin service worker caches only Mini public assets. No API response caching. Cross-origin Web Maker embedding cannot register this worker. Clear site data may remove files/cache.
- Security: no automatic deployment, remote access setup or execution based on a health response. Full runtime code remains in src/main.js and its modules; authenticated capability integration is a separate milestone. Do not treat this branch as production-ready.

## Validation
Run node --test tests/mini.test.js for isolated contracts. Existing repository CI has independent legacy failures. Browser testing should cover Chromium, Firefox, Android WebView, sandboxed iframe, denied pickers, blocked storage, no network, refresh after cache activation, and import/export. The old backend distribution manifest still requires separate review before packaging the new entry.
