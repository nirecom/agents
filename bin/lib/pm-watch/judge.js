"use strict";
// What the PM watch reports (#2944): a workflow session of the PM's issues without activity for stallMs (stalled), and a
// session wait whose issues are all closed (closed). What could not be read is neither reported nor remembered.

const fs = require("node:fs");
const path = require("node:path");
const HOOKS = path.join(__dirname, "..", "..", "..", "hooks");
const { sameIssue } = require(path.join(HOOKS, "lib", "issue-identity"));
const { assignedIssuesOf } = require(path.join(HOOKS, "lib", "session-wait", "list"));
const { locateTranscript } = require(path.join(HOOKS, "lib", "transcript-reader", "locate"));
const { readWindow } = require(path.join(HOOKS, "lib", "transcript-reader", "tail-window"));
const { getTranscriptBase } = require(path.join(HOOKS, "lib", "transcript-paths"));

// judge({now, stallMs, issues, homeRepo, sessions, activityOf, nameOf, waits, record}) -> {stalled, closed, stalls, waits}.
// Pure. sessions: the census's workflowSessions; activityOf(sid) -> {ms, path} | null; waits: [{sid, set_seq, name, own,
// refs: [{ref, state}]}]. The returned stalls and waits are the marks of record plus those of this judgment.
function judge({ now, stallMs, issues, homeRepo, sessions, activityOf, nameOf, waits, record }) {
  const at = new Date(now).toISOString();
  const out = { stalled: [], closed: [], stalls: Object.assign({}, record.stalls), waits: Object.assign({}, record.waits) };
  for (const s of sessions) {
    if (s.kind !== "workflow") continue;
    const issue = assignedIssuesOf(s, homeRepo).find((ref) => issues.some((i) => sameIssue(i, ref, homeRepo)));
    if (!issue) continue;
    const last = activityOf(s.sid);
    if (!last || now - last.ms < stallMs) continue;
    const told = record.stalls[s.sid];
    if (told && told.activity_ms === last.ms) continue;
    out.stalled.push({ sid: s.sid, name: nameOf(s.sid), issue, idleMs: now - last.ms, path: last.path });
    out.stalls[s.sid] = { activity_ms: last.ms, at };
  }
  for (const w of waits) {
    if (w.refs.length === 0 || !w.refs.every((r) => r.state === "CLOSED")) continue;
    const told = record.waits[w.sid];
    if (told && told.set_seq === w.set_seq) continue;
    out.closed.push({ sid: w.sid, name: w.name, own: w.own, on: w.refs.map((r) => r.ref) });
    out.waits[w.sid] = { set_seq: w.set_seq, at };
  }
  return out;
}

const spokenMs = (e) => (e.type === "user" || e.type === "assistant" ? Date.parse(e.timestamp) : NaN);

// lastSpokenMs(file) -> the timestamp of the last user or assistant line, or null.
function lastSpokenMs(file) {
  const win = readWindow(file, { boundary: () => (batch) => batch.some((e) => Number.isFinite(spokenMs(e))) });
  const times = win ? win.entries.map(spokenMs).filter(Number.isFinite) : [];
  return times.length > 0 ? times[times.length - 1] : null;
}

function orIfMissing(read, missing) {
  try { return read(); } catch (e) {
    if (e.code === "ENOENT") return missing;
    throw e;
  }
}

// subagentWrites(dir) -> [{ms, path}] of the subagent transcripts in dir, by their mtime.
function subagentWrites(dir) {
  const files = orIfMissing(() => fs.readdirSync(dir), []).filter((f) => f.endsWith(".jsonl")).map((f) => path.join(dir, f));
  return files.map((f) => ({ ms: orIfMissing(() => fs.statSync(f).mtimeMs, -Infinity), path: f }));
}

// lastActivityOf(sid) -> {ms, path} of the newest activity of the session or its subagents, or null when it is unknown.
// The transcript's mtime does not count: Claude Code also writes lines into it that are no activity.
function lastActivityOf(sid) {
  try {
    const base = getTranscriptBase();
    const dirs = fs.readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(base, d.name));
    const found = [].concat(...dirs.map((d) => subagentWrites(path.join(d, sid, "subagents"))));
    // locateTranscript stops at a time limit made for hooks; a transcript it did not reach must not count as absent.
    const hit = locateTranscript({ session_id: sid });
    const main = hit ? hit.path : dirs.map((d) => path.join(d, `${sid}.jsonl`)).find((f) => fs.existsSync(f));
    if (main) {
      const ms = lastSpokenMs(main);
      if (ms === null) return null;
      found.unshift({ ms, path: main });
    }
    return found.reduce((a, b) => (a && a.ms >= b.ms ? a : b), null);
  } catch {
    return null;
  }
}

module.exports = { judge, lastActivityOf };
