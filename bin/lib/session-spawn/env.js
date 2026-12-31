"use strict";
// The environment of a started session (#3380). childEnv is what the `claude --bg` process gets; sessionEnv is the `env`
// of its settings file. Both are needed: a background session takes its environment from the service already running on
// the host, so what is only removed here could still arrive from there, and an empty value in the settings stops it.

const path = require("path");

const DROPPED = new Set(["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "NODE_EXTRA_CA_CERTS", "CLAUDE_CODE_SUBAGENT_MODEL", "CLAUDE_CODE_EFFORT_LEVEL",
  // Set by the Git Bash launcher for its own `node` call only.
  "MSYS2_ARG_CONV_EXCL"]);
const DROPPED_PREFIX = "ANTHROPIC_";

const BLANKED = Object.freeze([
  ...["API_KEY", "BETAS", "BEDROCK_REGION_PREFIX", "ENVIRONMENT_KEY", "IDENTITY_TOKEN", "IDENTITY_TOKEN_FILE", "LOG", "ORGANIZATION_ID", "WORKSPACE_ID"]
    .map((k) => DROPPED_PREFIX + k),
  "NODE_EXTRA_CA_CERTS", "CLAUDE_CODE_EFFORT_LEVEL",
]);

const canon = (key, platform) => (platform === "win32" ? key.toUpperCase() : key);

function childEnv(env, platform = process.platform) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => {
    const k = canon(key, platform);
    return !DROPPED.has(k) && !k.startsWith(DROPPED_PREFIX);
  }));
}

// sessionEnv({env, root, nodeDir, settingsEnvs, localEnv, platform}) -> the env block. settingsEnvs: the env blocks of
// the settings files the session reads anyway; a variable the user set there is left to them. localEnv: the env of the
// local LLM settings file, or null. AGENTS_MAIN_ROOT and PATH come last, with one PATH spelling on Windows.
function sessionEnv({ env, root, nodeDir, settingsEnvs, localEnv, platform = process.platform }) {
  const users = new Set(settingsEnvs.flatMap((e) => Object.keys(e)).map((k) => canon(k, platform)));
  const out = Object.fromEntries(BLANKED.filter((k) => !users.has(canon(k, platform))).map((k) => [k, ""]));
  Object.assign(out, localEnv || {});
  for (const key of Object.keys(out)) if (canon(key, platform) === "PATH") delete out[key];
  const inherited = Object.keys(env).find((k) => canon(k, platform) === "PATH");
  const delimiter = platform === "win32" ? path.win32.delimiter : path.posix.delimiter;
  out.AGENTS_MAIN_ROOT = root;
  out.PATH = [nodeDir, inherited && env[inherited]].filter(Boolean).join(delimiter);
  return out;
}

module.exports = { childEnv, sessionEnv };
