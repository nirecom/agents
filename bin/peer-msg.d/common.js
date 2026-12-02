"use strict";
// Shared parts of the bin/peer-msg verbs: flag parsing, the usage / refusal output, the own session id,
// the ack file read, and the review timing -> duty heading map (hooks/lib/pm-instructions/sections.js).

const fs = require("fs");
const path = require("path");
const HOOKS = path.join(__dirname, "..", "..", "hooks");
const PM = require(path.join(HOOKS, "lib", "peer-msg"));
const { toWindowsPath } = require(path.join(HOOKS, "lib", "branch-diff"));

const MSG_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SID_RE = /^[A-Za-z0-9_-]+$/;
// The review kinds of a request key and the --timing value of their ack (the duty heading the PM applied).
const REVIEW_TIMING = Object.freeze({ "plan-review": "before-plan-confirm", "pr-review": "before-user-verification" });

function usage(message) {
  process.stdout.write("REASON=usage\n");
  process.stderr.write(`peer-msg: ${message}\n`);
  return 2;
}

// flags(argv, allowed) -> {flag: value} | string (the usage message).
function flags(argv, allowed) {
  const o = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!allowed.includes(argv[i])) return `unknown argument: ${argv[i]}`;
    if (i + 1 >= argv.length) return `${argv[i]} needs a value`;
    o[argv[i]] = argv[i + 1];
  }
  return o;
}

function refuse(lines, message, code) {
  process.stdout.write(`${lines.join("\n")}\n`);
  process.stderr.write(`peer-msg: ${message}\n`);
  return code === undefined ? 1 : code;
}

// selfSid() -> the calling session id, or null when it cannot be resolved.
function selfSid() {
  const sid = require(path.join(HOOKS, "workflow-state")).resolveSessionId();
  return typeof sid === "string" && SID_RE.test(sid) ? sid : null;
}

// readText(file) -> the file's text, or null when it cannot be read.
function readText(file) {
  try { return fs.readFileSync(toWindowsPath(file), "utf8"); } catch { return null; }
}

// kvOf(stdout) -> {KEY: first value} of the KEY=value lines.
function kvOf(stdout) {
  const kv = {};
  for (const l of String(stdout).split("\n")) {
    const i = l.indexOf("=");
    if (i > 0 && !(l.slice(0, i) in kv)) kv[l.slice(0, i)] = l.slice(i + 1).replace(/\r$/, "");
  }
  return kv;
}

// headingOf(timing) -> the h3 of the workflow duty heading of a review timing, or null.
function headingOf(timing) {
  const { CONTRACT } = require(path.join(HOOKS, "lib", "pm-instructions", "sections"));
  const c = CONTRACT.find((x) => x.recipient === "workflow" && x.timing === timing);
  return c && Object.values(REVIEW_TIMING).includes(timing) ? c.h3 : null;
}

module.exports = { HOOKS, PM, MSG_ID_RE, SID_RE, REVIEW_TIMING, usage, flags, refuse, selfSid, readText, kvOf, headingOf };
