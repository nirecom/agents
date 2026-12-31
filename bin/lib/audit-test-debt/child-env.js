"use strict";
// bin/lib/audit-test-debt/child-env.js — how the test debt audit starts the children that make its test results
// (#2488). hooks/lib/load-env.js writes .env / .env.local values into the audit's own process.env, so every such
// child gets the env the audit was launched with instead. Start a new one through childStarter, never with
// process.env. git and the forge CLI are not test children: they keep the audit's process.env.
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { bashPath } = require("../bash-path");

const MAX_BUFFER = 512 * 1024 * 1024;
const ROOT_KEY = "AGENTS_MAIN_ROOT";

// snapshotLaunchEnv() -> a copy of process.env; call it before anything reads .env. A missing (or blank, which
// load-env.js reads as missing) AGENTS_MAIN_ROOT becomes the root load-env.js reads .env from.
function snapshotLaunchEnv() {
  const env = Object.assign({}, process.env);
  if (String(env[ROOT_KEY] || "").trim() === "") {
    const file = require("../../../hooks/lib/load-env").defaultEnvFilePath();
    if (file) env[ROOT_KEY] = path.dirname(file);
  }
  return env;
}

// childStarter(launchEnv) -> {env, launch}. launch({script, args, cwd, env, timeoutMs}) runs a script with launchEnv's
// bash and launchEnv + the request's env, and captures its output, never echoing it.
function childStarter(launchEnv) {
  if (launchEnv === null || typeof launchEnv !== "object") {
    throw new Error("audit-test-debt: launchEnv (the env the audit was launched with) is required");
  }
  const launch = (req) => spawnSync(bashPath(launchEnv), [req.script].concat(req.args || []), { cwd: req.cwd,
    env: Object.assign({}, launchEnv, req.env), encoding: "utf8", maxBuffer: MAX_BUFFER, timeout: req.timeoutMs,
    windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  return { env: launchEnv, launch };
}

module.exports = { snapshotLaunchEnv, childStarter, MAX_BUFFER };
