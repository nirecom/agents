"use strict";
// Starts the MCP server exactly as the recorded `-c` values describe it (command, args, env).
// As a command: serve.js <relative-path> < server.json (stdin, so MSYS rewrites no path in it) reads one
// file through that server and prints the text of the answer.
const { spawnSync } = require("node:child_process");

// callServer(server, calls) — calls is [{ name, arguments }]; returns one JSON-RPC answer per call, in order.
function callServer({ command, args, env }, calls) {
  const say = (id, method, params) => `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`;
  const input = say(0, "initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "0" } })
    + calls.map((c, n) => say(n + 1, "tools/call", c)).join("");
  // codex starts a server without the environment of its parent; PATH is among the few names it keeps.
  const base = {};
  for (const k of ["PATH", "Path", "SystemRoot", "HOME", "USERPROFILE", "TEMP", "TMP"]) if (process.env[k]) base[k] = process.env[k];
  const r = spawnSync(command, args, { input, encoding: "utf8", env: { ...base, ...env }, timeout: 20000, cwd: require("node:os").tmpdir() });
  const lines = (r.stdout || "").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  return calls.map((_, n) => lines.find((m) => m.id === n + 1) || { error: { code: 0, message: r.stderr || String(r.error) } });
}

function main() {
  const server = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  const [answer] = callServer(server, [{ name: "read_file", arguments: { path: process.argv[2] } }]);
  process.stdout.write(answer.result ? answer.result.content[0].text : `no answer: ${JSON.stringify(answer)}`);
}

module.exports = { callServer };
if (require.main === module) main();
