"use strict";
// Fixture of tests/hooks/feature-3056-pm-level-queue-role.js (#3056 p3 R2). No case markers.
// Builds on the role-name world (loading it isolates the process and moves the cwd to a temp dir) and its 5 routes.
// Assumed contract (detail plan R2): queue-role.take(sid) -> the next chunk to deliver or null, matching the queued
// chunks' tags ({kind:"duties"|"level-notice", level}) against roleOf(sid) at drain time; continuation.enqueue takes
// opts.tag; queue-role is loaded lazily, so only the cases that use it fail while it does not exist.
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const V = require("../feature-3056-pm-role-name/world");

const { F, P } = V;
const QR = "hooks/lib/pm-instructions/queue-role.js";
const C = () => P.load("hooks/lib/pm-instructions/continuation.js");
const D = () => P.load("hooks/lib/pm-instructions/delivery.js");
const PML1_NOW = P.load("hooks/pm-session/pml2.js").PML1_NOW;
const HEAD = (level) => `[pm-instructions role=pm level=${level} `;

const take = (sid) => P.load(QR).take(sid);
// drain(sid) -> every chunk queue-role.take hands out, in order, until it gives null.
function drain(sid) {
  const out = [];
  for (let i = 0; i < 64; i++) {
    const c = take(sid);
    if (c === null || c === undefined) return out;
    out.push(c);
  }
  throw new Error(`drain: the queue of ${sid} never ran dry`);
}
const dutiesOf = (chunks, level) => chunks.filter((c) => c.includes(HEAD(level)));

// queueDuties(sid) — the PM duties of sid's current level into its queue, as a compaction's once payload does.
const queueDuties = (sid) => assert.strictEqual(D().onceText(sid), "", `fixture: the PM duties of ${sid} were not queued`);
// freshLines(sid) -> the body lines a fresh onceText queues for sid's current level (header lines left out, since the
// timing in them may differ), drained raw; the queue is left empty.
function freshLines(sid) {
  queueDuties(sid);
  const out = [];
  for (let c = C().consume(sid); c !== null; c = C().consume(sid)) out.push(c);
  return out.join("\n").split("\n").filter((l) => l.trim() !== "" && !l.startsWith("[pm-instructions"));
}

// counted(body) -> {value, scans}: body's result and how many times it listed a state root (one fs.readdirSync of a
// root is one PM-state scan, as tests/hooks/feature-3056-pm-level-cost.js counts it).
function counted(body) {
  const roots = require(path.join(P.ROOT, "hooks", "workflow-state", "state-io", "state-root")).listStateRoots().map((r) => path.resolve(r));
  const watched = new Set(roots);
  const saved = fs.readdirSync;
  let scans = 0;
  fs.readdirSync = function (p, ...rest) {
    try { if (watched.has(path.resolve(String(p)))) scans++; } catch (_) { /* not a path */ }
    return saved.call(fs, p, ...rest);
  };
  try { return { value: body(), scans }; } finally { fs.readdirSync = saved; }
}

// legacy(sid, chunks) — a v1 queue record written as before R2: no tags key.
function legacy(sid, chunks) {
  const rec = { v: 1, id: "legacy-record", made_at: new Date().toISOString(), delivered: {}, chunks };
  const CS = require(path.join(P.ROOT, "hooks", "lib", "control-sidecar"));
  CS.sidecarPath(sid, C().FILE, { forWrite: true });
  assert.ok(CS.writeSidecar(sid, C().FILE, rec), "fixture: legacy record");
  assert.deepStrictEqual(C().queueOf(sid).chunks, chunks, "fixture: legacy record read back");
}

// reinject(sid) -> the stdout of one PostToolUse run of hooks/conv-lang-reinject.js for sid (CONV_LANG a no-op).
let toolUse = 0;
function reinject(sid) {
  const input = { session_id: sid, hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: `toolu_qr_${++toolUse}`, transcript_path: V.transcriptOf(sid), cwd: V.TMP };
  const env = Object.assign({}, process.env, { CONV_LANG: "english", AGENTS_STATE_DIR: path.join(V.TMP, "agents-state") });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = cp.spawnSync(process.execPath, [path.join(P.ROOT, "hooks", "conv-lang-reinject.js")], { input: JSON.stringify(input), env, encoding: "utf8", cwd: V.TMP, timeout: 60000 });
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout || "";
}

// oldGeneration(sid) -> a second sid holding the same PM with a later current_since, so sid is an old generation with no
// successor written.
function oldGeneration(sid) {
  const nu = F.W.nextSid();
  P.seedState(nu);
  const st = P.raw(nu);
  st.pm = Object.assign({}, P.raw(sid).pm, { current_since: new Date(Date.now() + 60000).toISOString() });
  P.writeRaw(nu, st);
  return nu;
}
// handOver(sid) -> the successor sid: the new generation of sid's PM, also written as sid's successor_session_id (what
// --from and /clear leave behind).
function handOver(sid) {
  const nu = oldGeneration(sid);
  F.patchPm(sid, { successor_session_id: nu });
  return nu;
}

module.exports = { V, F, P, C, D, QR, PML1_NOW, HEAD, take, drain, dutiesOf, queueDuties, freshLines, counted, legacy, reinject, handOver, oldGeneration };
