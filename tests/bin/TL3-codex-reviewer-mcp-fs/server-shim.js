"use strict";
// Installed as bin/mcp-fs-server.js inside a temp copy of the checkout; the real server sits beside
// it as mcp-fs-server-real.js. shim.json beside it picks the mode, because codex filters the env:
//   dead   exit before answering anything
//   crash  answer initialize and tools/list through the real server, exit on the first tools/call
//   tee    pass everything through and append the server's answers to `log`
//   asked  pass everything through and append each tools/call request to `log`

const fs = require("fs");
const path = require("path");
const readline = require("readline");
const { spawn } = require("child_process");

const { mode, log } = JSON.parse(fs.readFileSync(path.join(__dirname, "shim.json"), "utf8"));
if (mode === "dead") process.exit(1);

const real = spawn(process.execPath, [path.join(__dirname, "mcp-fs-server-real.js")], {
  stdio: ["pipe", "pipe", "inherit"],
  env: process.env,
});
real.on("exit", (code) => process.exit(code === null ? 1 : code));
real.stdout.on("data", (chunk) => {
  if (mode === "tee") fs.appendFileSync(log, chunk);
  process.stdout.write(chunk);
});

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on("line", (line) => {
  if (mode === "crash" && line.includes('"tools/call"')) {
    real.kill();
    process.exit(1);
  }
  if (mode === "asked" && line.includes('"tools/call"')) fs.appendFileSync(log, line + "\n");
  real.stdin.write(line + "\n");
});
input.on("close", () => real.stdin.end());
