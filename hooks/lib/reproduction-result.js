"use strict";
// hooks/lib/reproduction-result.js — the one line that tells the user, before a release, how the
// reproduction of a bug fix ended (#3229). Read-only and never throws. The line carries recorded
// command output, so every character that could restructure a reply or a dialog becomes a space.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const TAIL_LINES = 5;
const TAIL_CHARS = 300;
const STATE_UNREADABLE = "the workflow state cannot be read";
const FENCE_RE = /^(`{3,})$/;
const UNSAFE_RE = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}<>[\]`]/gu;

const sanitize = (text) => String(text).replace(UNSAFE_RE, " ").trim();
const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");

// lastRun(text) -> {exitCode, stdout} of the last `## Reproduction run` entry, or null. A fence closes
// only on a line of exactly its own backtick run, so recorded output cannot forge a header or an exit line.
function lastRun(text) {
  let run = null;
  let section = "";
  let fence = "";
  let block = null;
  for (const raw of String(text).split("\n")) {
    if (fence) {
      if (raw.replace(/\r$/, "") === fence) {
        if (block && section === "stdout" && run.stdout === null) run.stdout = block;
        fence = ""; block = null;
      } else if (block) {
        block.push(raw);
      }
      continue;
    }
    const line = raw.replace(/\r$/, "");
    const open = FENCE_RE.exec(line);
    if (open) { fence = open[1]; block = run ? [] : null; continue; }
    if (line.startsWith("## Reproduction run ")) { run = { exitCode: null, stdout: null }; section = ""; continue; }
    if (!run) continue;
    const exit = /^- exit_code: (\d+)$/.exec(line);
    if (exit && section === "" && run.exitCode === null) { run.exitCode = exit[1]; continue; }
    const sub = /^### (\S+)$/.exec(line);
    if (sub) section = sub[1];
  }
  return run;
}

function stdoutTail(stdout) {
  const lines = (stdout || []).slice();
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const joined = sanitize(lines.slice(-TAIL_LINES).join(" | "));
  return Array.from(joined).slice(-TAIL_CHARS).join("").trim() || "(no stdout)";
}

// usableRun(sid, state) -> {exitCode, sha7, tail, at} | {why}: the record must still be the bytes the
// annotation bound, for the current write_code.
function usableRun(sid, state) {
  const step = state.steps.write_code || {};
  const bound = step.reproduction_evidence;
  if (!bound || typeof bound !== "object") return { why: "no reproduction run is recorded" };
  if (!Number.isInteger(bound.exit_code)) return { why: "the exit code of the recorded run cannot be read" };
  if (bound.write_code_seq !== step.updated_seq) return { why: "the recorded run predates the current write_code" };
  let bytes;
  try {
    bytes = fs.readFileSync(path.join(require("./workflow-plans-dir").getWorkflowPlansDir(), `${sid}-reproduction-evidence.md`));
  } catch (_) {
    return { why: "the reproduction record file cannot be read" };
  }
  if (sha256(bytes) !== bound.file_sha256) return { why: "the reproduction record file changed after the run" };
  const run = lastRun(bytes.toString("utf8"));
  if (!run || run.exitCode !== String(bound.exit_code)) return { why: "the reproduction record file does not match the recorded run" };
  const sha7 = typeof bound.head === "string" ? sanitize(bound.head.slice(0, 7)) : "";
  return { exitCode: bound.exit_code, sha7: sha7 || "unknown", tail: stdoutTail(run.stdout), at: String(bound.at || "") };
}

const without = (kind, why) => ({ kind, line: "", key: "", why });

function compute(sid) {
  if (typeof sid !== "string" || !/^[A-Za-z0-9_-]+$/.test(sid)) return without("unreadable", STATE_UNREADABLE);
  let state;
  try {
    const raw = require("../workflow-state/state-io").readState(sid);
    state = (raw && raw.current) || raw;
  } catch (_) {
    state = null;
  }
  if (!state || !state.steps || typeof state.steps !== "object") return without("unreadable", STATE_UNREADABLE);
  if (state.is_bugfix === false) return without("not-required", "");
  const run = usableRun(sid, state);
  const waiver = require("./run-tests-completion-note").reproductionWaiverReason(state);
  const waived = waiver === null || waiver === undefined ? "" : ` — waived: ${sanitize(waiver) || "(no reason)"}`;
  if (run.why && !waived) return without("unreadable", run.why);
  const line = run.why
    ? `reproduction: no usable run (${run.why})${waived}`
    : `reproduction: exit ${run.exitCode} (HEAD ${run.sha7}) — ${run.tail}${waived}`;
  return { kind: "shown", line, key: sha256(`${line}\n${run.at || ""}`), why: "" };
}

// resultOf(sid) -> {kind: "shown"|"not-required"|"unreadable", line, key, why}. `key` identifies one
// result of one run; `why` is set only for "unreadable", and `line` only for "shown".
function resultOf(sid) {
  try {
    return compute(sid);
  } catch (_) {
    return without("unreadable", "the reproduction result cannot be read");
  }
}

module.exports = { resultOf, lastRun, STATE_UNREADABLE };
