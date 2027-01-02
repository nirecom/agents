"use strict";
// classifyCommand(cmd, sid) -> null (pass) | { reason } (block) for one Bash command line (#2831).
// Every segment is judged after peeling env assignments, `env` / `command` / `exec` / `nohup` /
// `time`, and `bash|sh -c '<script>'`; substitution bodies and unquoted newlines count as commands.
const { splitSegments, tokenizeSegmentWithQuotes, stripSubstitutions, extractSubstitutionContents } = require("../lib/command-parser");
const { judgeForgeCall } = require("./forge-calls");
const { judgeScript } = require("./scripts");

const ASSIGN_RE = /^([A-Za-z_][A-Za-z0-9_]*)=([\s\S]*)$/;
const WRAPPERS = new Set(["command", "exec", "nohup", "time"]);
const ENV_VALUE_FLAGS = new Set(["-u", "--unset", "-C", "--chdir"]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);
const SHELL_C_RE = /^-[a-zA-Z]*c[a-zA-Z]*$/;
const SHELL_VALUE_FLAGS = new Set(["-o", "+o", "-O", "+O", "--rcfile", "--init-file"]);
const MAX_DEPTH = 4;

const baseOf = (w) => String(w).replace(/\\/g, "/").split("/").pop().replace(/\.exe$/i, "");

function newlinesToSeparators(cmd) {
  let out = "";
  let quote = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote === null && ch === "\\" && cmd[i + 1] === "\n") { out += " "; i++; continue; }
    if (quote === null && (ch === "'" || ch === '"')) quote = ch;
    else if (quote !== null && ch === quote && !(quote === '"' && cmd[i - 1] === "\\")) quote = null;
    out += quote === null && (ch === "\n" || ch === "\r") ? ";" : ch;
  }
  return out;
}

function peel(tokens) {
  const env = {};
  let i = 0;
  for (;;) {
    let m;
    while (i < tokens.length && (m = ASSIGN_RE.exec(tokens[i].value))) { env[m[1]] = m[2]; i++; }
    const head = i < tokens.length ? baseOf(tokens[i].value) : "";
    if (head === "env") {
      i++;
      while (i < tokens.length && tokens[i].value.startsWith("-")) {
        if (tokens[i].value === "-S" || tokens[i].value === "--split-string") return { env, split: tokens[i + 1] ? tokens[i + 1].value : "" };
        i += ENV_VALUE_FLAGS.has(tokens[i].value) ? 2 : 1;
      }
      continue;
    }
    if (!WRAPPERS.has(head)) break;
    i++;
    while (i < tokens.length && tokens[i].value.startsWith("-")) i++;
  }
  return { env, rest: tokens.slice(i) };
}

function judgeShell(rest, env, sid, depth) {
  for (let k = 1; k < rest.length; k++) {
    const v = rest[k].value;
    if (SHELL_C_RE.test(v)) return rest[k + 1] ? classifyCommand(rest[k + 1].value, sid, depth + 1) : null;
    if (SHELL_VALUE_FLAGS.has(v)) { k++; continue; }
    if (v.startsWith("-") || v.startsWith("+")) continue;
    return judgeScript(v, rest.slice(k + 1), env, sid);
  }
  return null;
}

function judgeSegment(seg, sid, depth) {
  const peeled = peel(tokenizeSegmentWithQuotes(seg));
  if (peeled.split !== undefined) return classifyCommand(peeled.split, sid, depth + 1);
  const rest = peeled.rest;
  if (rest.length === 0) return null;
  const head = baseOf(rest[0].value);
  if (SHELLS.has(head)) return judgeShell(rest, peeled.env, sid, depth);
  if (head === "gh" || head === "glab") return judgeForgeCall(head, rest.slice(1));
  return judgeScript(rest[0].value, rest.slice(1), peeled.env, sid);
}

function classifyCommand(cmd, sid, depth) {
  const d = depth || 0;
  if (typeof cmd !== "string" || cmd.trim() === "") return null;
  if (d > MAX_DEPTH) return { reason: "command nesting too deep to judge" };
  const text = newlinesToSeparators(cmd);
  for (const body of extractSubstitutionContents(text)) {
    const r = classifyCommand(body, sid, d + 1);
    if (r) return r;
  }
  for (const seg of splitSegments(stripSubstitutions(text))) {
    const r = judgeSegment(seg, sid, d);
    if (r) return r;
  }
  return null;
}

module.exports = { classifyCommand };
