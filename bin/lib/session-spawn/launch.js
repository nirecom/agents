"use strict";
// Runs `claude --bg` once (#3380), as an argument array with no shell: the prompt holds the user's theme.
// Only the 8 digits of the `backgrounded` line prove a start. A run that ends in time without them and with a failure
// exit did not start; anything else is unconfirmed, since the session may still come up.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");
const { childEnv } = require("./env");

const PERMISSION_MODE = "manual";
const STARTED_RE = /^\s*backgrounded\s+\S+\s+([0-9a-f]{8})(?![0-9a-z])/im;
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\u001b\[[0-9;]*[A-Za-z]/g;
const OUTPUT_MAX = 64 * 1024;
// The background service may keep the pipes of `claude` open after it exits, so its end is not waited for longer.
const DRAIN_MS = 300;

function isRunnable(file) {
  try {
    if (!fs.statSync(file).isFile()) return false;
    if (process.platform === "win32") return path.extname(file).toLowerCase() === ".exe";
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// resolveClaude(env) -> the executable: CLAUDE_BIN when set, else PATH, else ~/.local/bin; null when none can be run.
function resolveClaude(env) {
  if (env.CLAUDE_BIN) {
    const named = toWindowsPath(env.CLAUDE_BIN);
    return path.isAbsolute(named) && isRunnable(named) ? named : null;
  }
  const key = Object.keys(env).find((k) => (process.platform === "win32" ? k.toUpperCase() : k) === "PATH");
  const dirs = [...String((key && env[key]) || "").split(path.delimiter).filter((d) => path.isAbsolute(d)), path.join(os.homedir(), ".local", "bin")];
  const name = process.platform === "win32" ? "claude.exe" : "claude";
  return dirs.map((d) => path.join(d, name)).find(isRunnable) || null;
}

function outcomeOf(output, { code, timedOut }) {
  const m = STARTED_RE.exec(output);
  if (m) return { status: "started", attachId: m[1].toLowerCase(), output };
  return { status: !timedOut && code !== 0 ? "failed" : "unconfirmed", attachId: null, output };
}

// runClaude(claude, args, {cwd, env, timeoutMs}) ->
// Promise<{status: "started" | "failed" | "unconfirmed", attachId, output}>.
function runClaude(claude, args, { cwd, env, timeoutMs }) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    let drain = null;
    let child;
    // Some failures, such as a command line that is too long, are thrown instead of sent as an "error" event.
    try {
      child = spawn(claude, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    } catch (e) {
      resolve({ status: "failed", attachId: null, output: String(e.code || e.name) });
      return;
    }
    const finish = (how) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(drain);
      child.stdout.destroy();
      child.stderr.destroy();
      child.unref();
      resolve(outcomeOf(Buffer.concat(chunks).toString("utf8").replace(ANSI_RE, "").trim(), how));
    };
    const timer = setTimeout(() => { child.kill(); finish({ timedOut: true }); }, timeoutMs);
    const keep = (chunk) => { if (size < OUTPUT_MAX) { chunks.push(chunk); size += chunk.length; } };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("error", (e) => { keep(Buffer.from(`${e.code || "error"}\n`)); finish({ code: 1 }); });
    child.on("exit", (code) => { drain = setTimeout(() => finish({ code }), DRAIN_MS); });
    child.on("close", (code) => finish({ code }));
  });
}

// launch({claude, prompt, name, config, settingsPath, cwd, env, timeoutMs}) -> the result of runClaude.
function launch({ claude, prompt, name, config, settingsPath, ...where }) {
  return runClaude(claude, ["--bg", "-n", name, "--permission-mode", PERMISSION_MODE, "--model", config.model, "--effort", config.effort, "--settings", settingsPath, prompt], where);
}

// resume({claude, sessionId, prompt, cwd, env, timeoutMs}) -> the result of runClaude (#3334). No other flag: the
// session keeps its ID and reads its own launch settings only without them.
function resume({ claude, sessionId, prompt, cwd, env, timeoutMs }) {
  return runClaude(claude, ["--resume", sessionId, "--bg", prompt], { cwd, env: childEnv(env), timeoutMs });
}

module.exports = { launch, resume, resolveClaude };
