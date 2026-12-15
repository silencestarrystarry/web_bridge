import test from "node:test";
import assert from "node:assert/strict";

import {
  isLikelyMuMu,
  normalizeBaseUrl,
  isTailscaleHost,
  deriveKeeperUrl
} from "../src/core/transport.js";
import {
  compileTemplateCommand,
  escapePowerShellSingleQuoted
} from "../src/core/template-engine.js";
import { buildMiniIgnitionCommand } from "../src/core/ignition-profile.js";

test("MuMu detection recognizes Android and leaves desktop Windows alone", () => {
  assert.equal(isLikelyMuMu("Mozilla/5.0 (Linux; Android 14)"), true);
  assert.equal(isLikelyMuMu("Mozilla/5.0 (Windows NT 10.0; Win64; x64)"), false);
});

test("base URL normalization preserves a path and removes trailing slashes", () => {
  assert.equal(normalizeBaseUrl("127.0.0.1:18999/"), "http://127.0.0.1:18999");
  assert.equal(normalizeBaseUrl("https://example.test/agent///"), "https://example.test/agent");
  assert.throws(() => normalizeBaseUrl("javascript:alert(1)"), /HTTP 或 HTTPS/);
});

test("Tailscale address detection is bounded to the CGNAT range", () => {
  assert.equal(isTailscaleHost("100.64.0.1"), true);
  assert.equal(isTailscaleHost("100.127.255.254"), true);
  assert.equal(isTailscaleHost("100.63.255.1"), false);
  assert.equal(isTailscaleHost("device.example.ts.net"), true);
});

test("Keeper URL preserves target hostname while changing port", () => {
  assert.equal(deriveKeeperUrl("http://10.0.2.2:18999/", 18998), "http://10.0.2.2:18998");
});

test("PowerShell single-quoted strings double embedded quotes", () => {
  assert.equal(escapePowerShellSingleQuoted("a'b"), "'a''b'");
});

test("template text parameters are escaped before interpolation", () => {
  const template = {
    id: "safe-text",
    title: "Safe text",
    usePrelude: false,
    params: [{ key: "value", label: "Value", type: "text", required: true }],
    command: "Write-Output {{ps:value}}"
  };
  const compiled = compileTemplateCommand(
    template,
    { value: "x'; Start-Process calc; '" },
    { includePrelude: false, strictTaskManager: false }
  );
  assert.equal(compiled, "Write-Output 'x''; Start-Process calc; '''");
});

test("numeric template parameters enforce declared bounds", () => {
  const template = {
    id: "bounded-number",
    title: "Bounded number",
    usePrelude: false,
    params: [{ key: "port", type: "number", min: 1, max: 65535, default: 8080 }],
    command: "$port = {{num:port}}"
  };
  assert.equal(
    compileTemplateCommand(template, { port: 443 }, { includePrelude: false, strictTaskManager: false }),
    "$port = 443"
  );
  assert.throws(
    () => compileTemplateCommand(template, { port: 65536 }, { includePrelude: false, strictTaskManager: false }),
    /不能大于 65535/
  );
});

test("select parameters accept only values from their allowlist", () => {
  const template = {
    id: "shell-select",
    title: "Shell select",
    usePrelude: false,
    params: [{ key: "shell", type: "select", options: ["ps", "cmd"], required: true }],
    command: "{{raw:shell}}"
  };
  assert.equal(
    compileTemplateCommand(template, { shell: "cmd" }, { includePrelude: false, strictTaskManager: false }),
    "cmd"
  );
  assert.throws(
    () => compileTemplateCommand(template, { shell: "bash -c evil" }, { includePrelude: false, strictTaskManager: false }),
    /选项不在允许范围内/
  );
});

test("bootstrap command carries the repository launcher, not a hardcoded bearer token", () => {
  const command = buildMiniIgnitionCommand({ baseRoot: "https://cdn.jsdelivr.net/gh/silencestarrystarry/web_bridge@main/", port: 18999, authorizedKey: "A".repeat(43) });
  assert.match(command, /server\/start-server\.ps1/);
  assert.match(command, /silencestarrystarry\/web_bridge/);
  assert.match(command, /-AuthorizedKey/);
});
