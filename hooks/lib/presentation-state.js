"use strict";
// hooks/lib/presentation-state.js — how far the presentation of one member has come in one session:
// one file per member holding {version, turnId, stage}. Within one version and one turn the stage
// only moves forward, except out of dialog-reached; a new version or a new turn may start anywhere.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { getSessionStateDir } = require("../workflow-state");
const { MEMBERS } = require("./presentation-members");
const { withLock } = require("./jsonl-rotating-log");

const STAGES = Object.freeze({
  PRESENT_ASKED: "present-asked",
  SENTINEL_ASKED: "sentinel-asked",
  DIALOG_REACHED: "dialog-reached",
});
const ORDER = Object.freeze(Object.values(STAGES));

const SID_RE = /^[A-Za-z0-9_-]+$/;
const RENAME_TRIES = 20;
const LOCK_WAIT_MS = 2000;

const nonEmpty = (s) => typeof s === "string" && s !== "";
const validKey = (sid, member) => typeof sid === "string" && SID_RE.test(sid) && MEMBERS.includes(member);
const wellFormed = (s) => !!s && typeof s === "object" && nonEmpty(s.version) && nonEmpty(s.turnId) && ORDER.includes(s.stage);

function statePath(sid, member) {
  return path.join(getSessionStateDir(sid), `${sid}.presentation-state-${member}.json`);
}

// readState(sid, member) -> {kind: "none"} | {kind: "ok", state} | {kind: "broken"}
function readState(sid, member) {
  if (!validKey(sid, member)) return { kind: "broken" };
  let text;
  try {
    text = fs.readFileSync(statePath(sid, member), "utf8");
  } catch (e) {
    return { kind: e && e.code === "ENOENT" ? "none" : "broken" };
  }
  try {
    const state = JSON.parse(text);
    return wellFormed(state) ? { kind: "ok", state } : { kind: "broken" };
  } catch (_) {
    return { kind: "broken" };
  }
}

function discardState(sid, member) {
  try { fs.unlinkSync(statePath(sid, member)); } catch (_) { /* the next read reports it again */ }
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// A concurrent rename onto the same file can fail transiently on Windows, so it is retried briefly.
function writeAtomic(file, body, until) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(body), { encoding: "utf8", flag: "wx" });
    for (let i = 0; ; i++) {
      try {
        fs.renameSync(tmp, file);
        return true;
      } catch (e) {
        if (i >= RENAME_TRIES || Date.now() >= until || !["EPERM", "EBUSY", "EACCES"].includes(e && e.code)) throw e;
        sleepMs(10 + i * 5);
      }
    }
  } catch (_) {
    try { fs.unlinkSync(tmp); } catch (_e) { /* tmp never written */ }
    return false;
  }
}

// advance(sid, member, {version, turnId, stage}, {deadline}?) -> "advanced" | "already" | "failed".
// Of several callers asking for the same stage at once, exactly one gets "advanced".
function advance(sid, member, next, opts) {
  if (!validKey(sid, member) || !wellFormed(next)) return "failed";
  const now = Date.now();
  const until = opts && opts.deadline ? Math.min(opts.deadline, now + LOCK_WAIT_MS) : now + LOCK_WAIT_MS;
  try {
    const file = statePath(sid, member);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    return withLock(`${file}.lock`, { maxWaitMs: Math.max(0, until - now) }, () => {
      const cur = readState(sid, member);
      if (cur.kind === "broken") return "failed";
      const s = cur.state;
      const ahead = s && ORDER.indexOf(s.stage) > ORDER.indexOf(next.stage) && s.stage !== STAGES.DIALOG_REACHED;
      if (s && s.version === next.version && s.turnId === next.turnId && (s.stage === next.stage || ahead)) return "already";
      const body = { version: next.version, turnId: next.turnId, stage: next.stage };
      return writeAtomic(file, body, until) ? "advanced" : "failed";
    });
  } catch (_) {
    return "failed";
  }
}

module.exports = { STAGES, statePath, readState, discardState, advance };
