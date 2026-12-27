"use strict";
// bin/lib/codex-reviewer/mcp-outcome.js — could the reviewer read what it asked for? (#2929 Step 23)
// codex exits 0 even when every MCP read failed, so its stderr and the server's read record decide.
// A refusal (-32000) is the access rule at work; a target the server could not return (-32001) keeps the review valid
// and is listed; any other failure voids the review, even when a later read succeeded: the stderr names no path.

const CONTROL = /\p{Cc}/gu;
const SHOWN_PATHS = 20;
const REASON_LENGTH = 200;
const REFUSED = /^Mcp error: -32000:/;
const NOT_RETURNED = /^Mcp error: -32001:/;
const FAILED_CALL = /^mcp: fs\/\S+ \(failed\)/;
// Targets that existed, or still exist, and were not read: no conclusion about them is safe.
const UNSAFE = new Set(["vanished", "too-large", "binary"]);

const clean = (text) => text.replace(CONTROL, "");
const linesOf = (text) => text.split(/\r?\n/);
const invalid = (kind, reason) => ({ status: "invalid", kind, reason });
const unknown = (why) => invalid("mcp-outcome-unknown", `MCP-OUTCOME-UNKNOWN: ${why}`);

// locateEcho — the line range of the prompt codex repeats at the top of its stderr, or { problem }.
function locateEcho(lines, prompt) {
  const header = lines.findIndex((l) => /^OpenAI Codex v/.test(l));
  if (header === -1) return { problem: "the codex stderr has no header" };
  const open = lines.indexOf("--------", header + 1);
  const close = open === -1 ? -1 : lines.indexOf("--------", open + 1);
  const user = close === -1 ? -1 : lines.indexOf("user", close + 1);
  if (user === -1) return { problem: "the codex stderr has no user section" };
  const promptLines = linesOf(prompt);
  if (promptLines[promptLines.length - 1] === "") promptLines.pop();
  return { start: user + 1, end: user + 1 + promptLines.length };
}

// withoutPrompt — the stderr to keep on disk; when the echo cannot be located, every line the prompt holds is dropped.
function withoutPrompt(stderr, prompt) {
  const lines = linesOf(stderr);
  const echo = locateEcho(lines, prompt);
  if (!echo.problem) return lines.slice(0, echo.start).concat(lines.slice(echo.end)).join("\n");
  const held = new Set(linesOf(prompt).filter((l) => l.trim() !== ""));
  return lines.filter((l) => !held.has(l)).join("\n");
}

function failureReason(lines, from) {
  let caused = false;
  for (let i = from; i < lines.length && !lines[i].startsWith("mcp: "); i++) {
    if (caused && /^\s+\S/.test(lines[i])) return lines[i].trim();
    if (lines[i].startsWith("Caused by:")) caused = true;
  }
  return "";
}

const KINDS = ["served", "unserved"];
const isRecord = (r) => typeof r.path === "string"
  && (r.kind === "served" || (typeof r.scope === "string" && typeof r.reason === "string"));

function parseReadLog(text) {
  if (typeof text !== "string") return null;
  const records = [];
  for (const line of linesOf(text)) {
    if (line === "") continue;
    let record;
    try { record = JSON.parse(line); } catch { return null; }
    if (!record || typeof record.kind !== "string") return null;
    if (!KINDS.includes(record.kind)) continue;
    if (!isRecord(record)) return null;
    records.push(record);
  }
  return records;
}

function reasonFor({ path, reason }, filesBefore) {
  if (reason !== "missing") return reason;
  if (filesBefore === null) return "vanished";
  const wasThere = filesBefore.some((f) => path === "." || f === path || f.startsWith(`${path}/`));
  return wasThere ? "vanished" : "absent";
}

function unreadOf(records, filesBefore) {
  const unread = new Map();
  for (const r of records) {
    if (r.kind === "served") { unread.delete(r.path); continue; }
    const known = unread.get(r.path);
    if (known && known.scope === "target" && r.scope !== "target") continue;
    unread.set(r.path, { path: r.path, reason: reasonFor(r, filesBefore), scope: r.scope });
  }
  return [...unread.values()];
}

// classifyOutcome — readLog and filesBefore are null when they could not be taken. mustRead lists the files that are the
// whole input of a full test review; without one of them read there was nothing to judge.
function classifyOutcome({ stderr, reply, prompt, readLog, filesBefore, mustRead = [] }) {
  const lines = linesOf(stderr);
  if (stderr.trim() === "") return unknown("the codex stderr is empty");
  const echo = locateEcho(lines, prompt);
  if (echo.problem) return unknown(echo.problem);
  const events = lines.slice(echo.end);
  if (!events.includes("codex")) return unknown("the codex stderr ends with the prompt");

  const reasons = events.flatMap((l, i) => (FAILED_CALL.test(l) ? [failureReason(events, i + 1)] : []));
  const failures = reasons.filter((r) => !REFUSED.test(r) && !NOT_RETURNED.test(r));
  if (failures.length > 0) {
    const first = clean(failures[0]).slice(0, REASON_LENGTH) || "no reason in the codex stderr";
    return invalid("mcp-read", `MCP-READ-FAILED: ${failures.length}, ${first}`);
  }

  const records = parseReadLog(readLog);
  if (!records) return unknown("the read record is missing or broken");
  const recorded = records.filter((r) => r.kind === "unserved" && r.scope === "target").length;
  if (reasons.filter((r) => NOT_RETURNED.test(r)).length > recorded) return unknown("the read record lacks a file codex could not get");
  if (mustRead.length > 0 && !records.some((r) => r.kind === "served" && mustRead.includes(r.path))) {
    return invalid("mcp-read-none", "MCP-READ-NONE: codex read none of the files to review");
  }
  if (reply.trim() === "") return invalid("empty-output", "empty reviewer output");
  return { status: "valid", unread: unreadOf(records, filesBefore) };
}

const listed = (unread) => unread.slice(0, SHOWN_PATHS).map((u) => `${clean(u.path)} (${u.reason})`).join(", ")
  + (unread.length > SHOWN_PATHS ? ", …" : "");

function unreadLine(unread) {
  return unread.length === 0 ? "" : `## Codex Review Scope: UNREAD — ${unread.length}: ${listed(unread)}`;
}

const unsafeTargets = (unread) => unread.filter((u) => u.scope === "target" && UNSAFE.has(u.reason));

module.exports = { classifyOutcome, unreadLine, unsafeTargets, listed, withoutPrompt };
