"use strict";
// Deadline-bounded child process (#2658): on timeout the whole process tree is killed.

const { spawn, spawnSync } = require("node:child_process");

// killTree — on Windows the deadline waits for taskkill /T to walk the tree, capped at 5 s;
// elsewhere the process group dies synchronously.
function killTree(child) {
  if (process.platform === "win32") {
    try {
      spawnSync("taskkill", ["/T", "/F", "/PID", String(child.pid)], { stdio: "ignore", windowsHide: true, timeout: 5000 });
    } catch (_) { /* taskkill missing or failed: nothing more to do */ }
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch (_) {
    try { child.kill("SIGKILL"); } catch (_e) { /* already gone */ }
  }
}

// run(cmd, args, opts) -> Promise of {code, timedOut, stdout, stderr}; code is null after the deadline.
// input: text for stdin (absent: stdin ignored). kill(child): replaces killTree at the deadline; may return a
// Promise, and run settles after it. encoding: decodes the output as a stream, so that a character split
// between two chunks survives.
function run(cmd, args, { deadlineMs, env, cwd, input, kill, encoding } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      env: env || process.env, cwd, windowsHide: true,
      // detached everywhere: a process group on POSIX; on Windows it keeps the tree out of
      // node's kill-on-exit job, so taskkill /T can still walk it.
      detached: true, stdio: [typeof input === "string" ? "pipe" : "ignore", "pipe", "pipe"],
    });
    if (encoding) {
      child.stdout.setEncoding(encoding);
      child.stderr.setEncoding(encoding);
    }
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    let killing = false;
    const finish = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, timedOut, stdout, stderr });
    };
    const timer = deadlineMs > 0 ? setTimeout(async () => {
      timedOut = true;
      if (typeof kill === "function") {
        killing = true;
        try { await kill(child); } catch (_) { /* the caller's stop failed: the run still ends */ }
      } else {
        killTree(child);
      }
      // A dying tree must not hold this process open through its pipes.
      if (child.stdin) child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
      child.unref();
      finish(null);
    }, deadlineMs) : null;
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("error", (e) => { stderr += String(e.message); if (!killing) finish(null); });
    child.on("close", (code) => { if (!killing) finish(timedOut ? null : code); });
    if (child.stdin) {
      child.stdin.on("error", () => { /* the child ended without reading it all */ });
      child.stdin.end(input);
    }
  });
}

module.exports = { run, killTree };
