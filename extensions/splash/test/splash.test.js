import { strict as assert } from "node:assert";
import { execSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { INFO_SCRIPT, STATUS_SCRIPT } from "../src/lib/scripts.js";
import {
  buildAgentCommand,
  buildServeCommand,
  isModelId,
  parseInfo,
  parsePort,
  parseStatuses,
} from "../src/lib/splash.js";

function run(script, { input = "", env }) {
  return new Promise((resolve) => {
    const child = spawn("/bin/sh", ["-c", script], { env });
    let stdout = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.on("close", (code) => resolve({ code, stdout }));
    child.stdin.end(input);
  });
}

function tempHome(t) {
  const home = mkdtempSync(join(tmpdir(), "splash-ext-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

test("builds the documented serve and agent commands", () => {
  assert.equal(
    buildServeCommand({ port: 8000, model: "unsloth/Qwen3.8-27B-GGUF:UD-Q4_K_M", args: " --max-context 128K " }),
    "splash serve --model 'unsloth/Qwen3.8-27B-GGUF:UD-Q4_K_M' --port 8000 --max-context 128K",
  );
  assert.equal(buildAgentCommand({ port: 8001, agent: "opencode" }), "splash 'opencode' --port 8001");
  assert.equal(buildAgentCommand({ port: 8001, agent: "opencode", args: "--port 4096" }), "splash 'opencode' --port 8001 -- --port 4096");
});

test("quotes a model so the shell cannot break out", () => {
  const model = "evil'; echo pwned; echo '";
  const command = buildServeCommand({ port: 8000, model }).replace(/^splash serve --model/, "printf '%s\\n'");
  assert.equal(execSync(command, { encoding: "utf8" }).split("\n")[0], model);
});

test("validates ports and model ids", () => {
  assert.equal(parsePort(" 8000 "), 8000);
  for (const bad of ["", "0", "65536", "80a", null]) assert.equal(parsePort(bad), null);
  assert.ok(isModelId("unsloth/Qwen3.8-27B-GGUF:UD-Q4_K_M"));
  for (const bad of ["", "qwen", "a/b/c", "a/b c", "--x/y"]) assert.ok(!isModelId(bad), bad);
});

test("orders models by installed, fitting, then too large", () => {
  const info = parseInfo(
    [
      "version Splash 1.9.1",
      `memory ${16 * 1024 ** 3}`,
      "agent claude 1",
      "agent codex 0",
      "suggested a/big\tBig\t36\t24\tStrong",
      "suggested a/small:Q2\tSmall\t16\t11\tQuick",
      "suggested a/other\tOther\t16\t14\tFast",
      "installed a/other",
      "installed me/custom:Q4",
    ].join("\n"),
  );
  assert.equal(info.version, "1.9.1");
  assert.equal(info.memoryGB, 16);
  assert.deepEqual(info.agents, [{ name: "claude", installed: true }, { name: "codex", installed: false }]);
  assert.deepEqual(info.models.map((model) => model.id), ["me/custom:Q4", "a/other", "a/small:Q2", "a/big"]);
  assert.equal(info.models.at(-1).fits, false);
});

test("reads a server's state from its record and answer", () => {
  const body = JSON.stringify({ data: [{ id: "a/b", owned_by: "splash", context_length: 131072 }] });
  const statuses = parseStatuses(
    [
      "port 1", "http 200", `body ${body}`,
      "port 2", 'record {"pid":5,"phase":"loading"}', "alive 1", 'lock {"pid":5,"model":"a/b"}', "http 000", "body ",
      "port 3", 'record {"pid":5,"phase":"loading"}', "http 000", "body ",
      "port 4", 'record {"pid":5,"phase":"failed","failure":{"kind":"model","message":"no such model"}}', "http 000", "body ",
      "port 5", "http 200", "body <html>",
      "port 6", 'record {"pid":5,"phase":"ready"}', "alive 1", 'lock {"pid":5,"model":"a/b"}', "http 401", "body {}",
    ].join("\n"),
  );
  assert.deepEqual(statuses.get(1), { state: "online", model: "a/b", context: 131072, detail: null });
  assert.deepEqual(statuses.get(2), { state: "starting", model: "a/b", context: 0, detail: "loading model" });
  assert.equal(statuses.get(3).state, "offline");
  assert.equal(statuses.get(4).detail, "no such model");
  assert.equal(statuses.get(5).state, "conflict");
  assert.equal(statuses.get(6).state, "online");
});

test("status script probes live ports and records", async (t) => {
  const home = tempHome(t);
  const server = createServer((_, res) => res.end(JSON.stringify({ data: [{ id: "a/b", owned_by: "splash", context_length: 4096 }] })));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const port = server.address().port;

  const runtime = join(home, "Library/Application Support/Splash/runtime");
  mkdirSync(runtime, { recursive: true });
  writeFileSync(join(runtime, "serve-1.json"), JSON.stringify({ pid: process.pid, phase: "warming" }));
  writeFileSync(join(runtime, "serve-1.lock"), JSON.stringify({ pid: process.pid, model: "c/d", port: 1 }));

  const { code, stdout } = await run(STATUS_SCRIPT, { input: `${port}\n1\n$(id)\n`, env: { HOME: home, PATH: process.env.PATH } });
  assert.equal(code, 0);
  const statuses = parseStatuses(stdout);
  assert.equal(statuses.size, 2);
  assert.equal(statuses.get(port).state, "online");
  assert.deepEqual(statuses.get(1), { state: "starting", model: "c/d", context: 0, detail: "warming up" });
});

test("info script reads the CLI, its suggestions and installed models", async (t) => {
  const home = tempHome(t);
  mkdirSync(join(home, "cellar/bin"), { recursive: true });
  mkdirSync(join(home, "cellar/libexec/install"), { recursive: true });
  writeFileSync(
    join(home, "cellar/bin/splash"),
    '#!/bin/sh\n[ "$1" = --version ] && echo "Splash 9.9.9" || echo "usage: splash [-h] [--version] {serve,sh,no-such-agent} ..."\n',
    { mode: 0o755 },
  );
  writeFileSync(join(home, "cellar/libexec/install/suggested-models.tsv"), "# comment\na/b:Q4\tB\t1\t2\tNice\n");
  const model = join(home, "Library/Application Support/Splash/models/me/custom:Q4");
  mkdirSync(model, { recursive: true });
  writeFileSync(join(model, "model.json"), "{}");

  const env = { HOME: home, PATH: `${home}/cellar/bin:/usr/bin:/bin` };
  const info = parseInfo((await run(INFO_SCRIPT, { env })).stdout);
  assert.equal(info.version, "9.9.9");
  assert.deepEqual(info.agents, [{ name: "sh", installed: true }, { name: "no-such-agent", installed: false }]);
  assert.deepEqual(info.models.map((item) => item.id), ["me/custom:Q4", "a/b:Q4"]);

  const missing = await run(INFO_SCRIPT, { env: { HOME: home, PATH: "/usr/bin:/bin" } });
  assert.equal(missing.code, 127);
});
