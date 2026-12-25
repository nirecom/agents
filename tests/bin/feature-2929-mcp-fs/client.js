"use strict";
// Shared by tests/bin/feature-2929-mcp-fs-*.js: a line-delimited JSON-RPC client for a real
// bin/mcp-fs-server.js child process. stdin stays open until close(), as a real MCP client keeps it.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");

const SERVER = path.join(__dirname, "..", "..", "..", "bin", "mcp-fs-server.js");
const PRELOAD = path.join(__dirname, "fault-preload.js");
const REPLY_TIMEOUT_MS = 40000;

// Ambient variables that would change what the server offers or where it looks.
function cleanEnv(extra) {
  const env = { ...process.env };
  for (const name of ["CODEGRAPH", "MCP_FS_DEBUG", "MCP_FS_FAULTS", "MCP_FS_READ_LOG", "REPO_ROOT", "NODE_OPTIONS"]) delete env[name];
  if (extra && "PATH" in extra) for (const name of Object.keys(env)) if (name.toLowerCase() === "path") delete env[name];
  return { ...env, ...extra };
}

// startServer(root, { env, faults }) — { rpc, call, close }; close() resolves to the child's stderr.
function startServer(root, { env = {}, faults = null } = {}) {
  const extra = faults ? { MCP_FS_FAULTS: JSON.stringify(faults) } : {};
  const args = faults ? ["--require", PRELOAD, SERVER] : [SERVER];
  const child = spawn(process.execPath, args, { env: cleanEnv({ ...env, ...extra, REPO_ROOT: root }), stdio: ["pipe", "pipe", "pipe"] });
  const waiting = new Map();
  let stderr = "";
  let gone = false;
  let nextId = 0;
  child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
  child.stdin.on("error", () => {});
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    const msg = JSON.parse(line);
    const settle = waiting.get(msg.id);
    waiting.delete(msg.id);
    if (settle) settle.resolve(msg);
  });
  const closed = new Promise((resolve) => child.on("close", (code) => {
    gone = true;
    for (const { reject } of waiting.values()) reject(new Error(`server exited (${code}) before replying: ${stderr}`));
    resolve(stderr);
  }));
  function rpc(method, params) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      if (gone) { reject(new Error(`server is gone: ${stderr}`)); return; }
      const timer = setTimeout(() => { child.kill(); reject(new Error(`no reply to ${method} in ${REPLY_TIMEOUT_MS} ms`)); }, REPLY_TIMEOUT_MS);
      waiting.set(id, {
        resolve: (msg) => { clearTimeout(timer); resolve(msg); },
        reject: (err) => { clearTimeout(timer); reject(err); },
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }
  return {
    rpc,
    call: (name, args2) => rpc("tools/call", { name, arguments: args2 }),
    close: () => { child.stdin.end(); return closed; },
  };
}

// withServer(root, opts, fn) — runs fn(server) and always closes the child.
async function withServer(root, opts, fn) {
  const server = startServer(root, opts);
  try {
    return await fn(server);
  } finally {
    await server.close();
  }
}

// textOf(reply) — the text of a normal result; a reply that is an error in either form fails here.
function textOf(reply) {
  if (reply.error) throw new Error(`error reply ${reply.error.code}: ${reply.error.message}`);
  if (reply.result.isError) throw new Error(`isError result: ${JSON.stringify(reply.result)}`);
  return reply.result.content.map((c) => c.text).join("\n");
}

const codeOf = (reply) => (reply.error ? reply.error.code : `result: ${JSON.stringify(reply.result).slice(0, 200)}`);

function put(root, rel, content) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

module.exports = { startServer, withServer, textOf, codeOf, put, cleanEnv };
