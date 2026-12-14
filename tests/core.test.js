import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  compileTemplateCommand,
  escapePowerShellSingleQuoted,
  getDefaultParamsForTemplate,
  shouldRequireConfirm
} from "../src/core/template-engine.js";
import { createStore } from "../src/core/state.js";
import {
  buildRequestTarget,
  detectEnvironmentId,
  executeCommandSyncStart,
  normalizeBaseUrl,
  parseResponsePayload
} from "../src/core/transport.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readJson(relativePath) {
  return fs.readFile(path.join(root, relativePath), "utf8").then(JSON.parse);
}

test("normalizes HTTP base URLs and rejects unsupported protocols", () => {
  assert.equal(normalizeBaseUrl("127.0.0.1:9000/"), "http://127.0.0.1:9000");
  assert.equal(normalizeBaseUrl("https://example.test/api///"), "https://example.test/api");
  assert.throws(() => normalizeBaseUrl("file:///tmp"), /仅支持 HTTP 或 HTTPS/);
  assert.throws(() => normalizeBaseUrl(""), /请填写/);
});

test("detects MuMu before desktop user-agent patterns", async () => {
  const config = await readJson("config/endpoints.json");
  assert.equal(detectEnvironmentId(config, "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36"), "mumu-emulator");
  assert.equal(detectEnvironmentId(config, "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"), "local-pc");
  assert.equal(detectEnvironmentId({ environments: [] }, "Android"), "custom");
});


test("auto environment mode is persisted and can be pinned manually", () => {
  const originalWindow = globalThis.window;
  const values = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => values.has(key) ? values.get(key) : null,
      setItem: (key, value) => values.set(key, value)
    }
  };
  try {
    const first = createStore();
    assert.equal(first.getState().environmentMode, "auto");
    first.setState({ environmentMode: "manual", selectedEnvId: "mumu-emulator" });
    const second = createStore();
    assert.equal(second.getState().environmentMode, "manual");
    assert.equal(second.getState().selectedEnvId, "mumu-emulator");
  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test("builds the verified simple POST request without targetAddressSpace", () => {
  const api = {
    method: "POST",
    path: "/v1/taskmanager/exec",
    query: { shell: "ps", output: "json" },
    headers: { "Content-Type": "text/plain" },
    bodyMode: "raw-text"
  };
  const built = buildRequestTarget("http://127.0.0.1:9000/", api, "whoami");
  assert.equal(built.url, "http://127.0.0.1:9000/v1/taskmanager/exec?shell=ps&output=json");
  assert.equal(built.init.method, "POST");
  assert.equal(built.init.mode, "cors");
  assert.equal(built.init.headers["Content-Type"], "text/plain");
  assert.equal(built.init.body, "whoami");
  assert.equal("targetAddressSpace" in built.init, false);
});

test("parses taskmanager JSON body and ret metadata", () => {
  const parsed = parseResponsePayload(JSON.stringify({ ret: { code: 0, msg: "" }, body: "group\\user\r\n" }), {
    response: { type: "json", outputFields: ["body"], metaFields: ["ret"] }
  });
  assert.equal(parsed.isJson, true);
  assert.equal(parsed.outputText, "group\\user\r\n");
  assert.deepEqual(parsed.meta, { code: 0, msg: "" });
});

test("PowerShell quoting doubles embedded single quotes", () => {
  assert.equal(escapePowerShellSingleQuoted("a'b"), "'a''b'");
});

test("text parameters are quoted by default to prevent command injection", () => {
  const template = {
    params: [{ key: "path", type: "text", default: "" }],
    command: "Get-Item -LiteralPath {{path}}"
  };
  assert.equal(
    compileTemplateCommand(template, { path: "x'; Get-Process; 'y" }),
    "Get-Item -LiteralPath 'x''; Get-Process; ''y'"
  );
});

test("raw parameters require a validated select allowlist", () => {
  const selectTemplate = {
    params: [{ key: "action", type: "select", default: "status", options: ["status", "start"] }],
    command: "{{action}}"
  };
  assert.equal(compileTemplateCommand(selectTemplate), "status");
  assert.throws(() => compileTemplateCommand(selectTemplate, { action: "status; whoami" }), /不在允许范围/);

  const unsafeTemplate = {
    params: [{ key: "value", type: "text", default: "x" }],
    command: "{{raw:value}}"
  };
  assert.throws(() => compileTemplateCommand(unsafeTemplate), /必须是带允许选项的 select/);
});

test("requires declared parameters and validates numeric bounds", () => {
  assert.throws(() => compileTemplateCommand({ command: "echo {{missing}}" }), /未声明的参数/);
  const template = {
    params: [{ key: "port", type: "number", default: 10, min: 1, max: 65535 }],
    command: "port={{num:port}}"
  };
  assert.equal(compileTemplateCommand(template), "port=10");
  assert.throws(() => compileTemplateCommand(template, { port: 70000 }), /不能大于/);
});

test("supports switch parameters", () => {
  const template = {
    params: [{ key: "enabled", type: "switch", default: true }],
    command: "Set-Thing -Enabled {{enabled}}"
  };
  assert.equal(compileTemplateCommand(template), "Set-Thing -Enabled $true");
  assert.equal(compileTemplateCommand(template, { enabled: false }), "Set-Thing -Enabled $false");
});

test("evaluates static and conditional confirmation rules", () => {
  assert.equal(shouldRequireConfirm({ confirm: true }), true);
  assert.equal(shouldRequireConfirm({ confirm: false }), false);
  const conditional = {
    params: [{ key: "action", type: "select", default: "status", options: ["status", "stop"] }],
    confirmWhen: { action: ["stop"] }
  };
  assert.equal(shouldRequireConfirm(conditional), false);
  assert.equal(shouldRequireConfirm(conditional, { action: "stop" }), true);
});

test("all shipped templates compile with their default parameter values", async () => {
  const manifest = await readJson("templates/manifest.json");
  for (const group of manifest.groups) {
    const pack = await readJson(path.join("templates", path.basename(group.file)));
    for (const template of pack.templates || []) {
      assert.doesNotThrow(
        () => compileTemplateCommand(template, getDefaultParamsForTemplate(template)),
        `${group.id}/${template.id}`
      );
    }
  }
});

test("executeCommandSyncStart calls fetch synchronously and returns parsed output", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  let captured;
  globalThis.fetch = (url, options) => {
    called = true;
    captured = { url, options };
    return Promise.resolve(new Response(JSON.stringify({ ret: { code: 0 }, body: "test-user\n" }), { status: 200 }));
  };
  try {
    const promise = executeCommandSyncStart({
      baseUrl: "http://127.0.0.1:9000",
      apiId: "ps-exec",
      apiDef: {
        shortLabel: "PowerShell",
        method: "POST",
        path: "/v1/taskmanager/exec",
        query: { shell: "ps", output: "json" },
        headers: { "Content-Type": "text/plain" },
        bodyMode: "raw-text",
        response: { type: "json", outputFields: ["body"], metaFields: ["ret"] }
      },
      command: "whoami"
    });
    assert.equal(called, true, "fetch must be started before executeCommandSyncStart returns");
    assert.equal(captured.options.body, "whoami");
    assert.equal("targetAddressSpace" in captured.options, false);
    const record = await promise;
    assert.equal(record.ok, true);
    assert.equal(record.outputText, "test-user\n");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
