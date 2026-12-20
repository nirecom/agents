"use strict";
// The peer probe (#3056 p3 S6): when two ListAgents rows share a name, find-peer sends each candidate a probe with a
// fresh nonce, and the receiving session's UPS hook records which sid got which nonce, without starting a model turn.
//   MARK, textFor(nonce) -> the probe body; isProbe(prompt) / nonceOf(prompt) -> only inside a cross-session wrapper.
//   recordAnswer(nonce, sid) -> <state root>/peer-probe/<nonce>.json {sid, at}; readAnswers(nonces) -> {nonce: {sid, at}}.
//   readPending(sid) / writePending(sid, list) -> <sid>.control/peer-probe-pending.json [{dest, nonce, expires}].

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { readSidecar, writeSidecar } = require("../control-sidecar");

const MARK = "[peer-probe v1]";
const PROBE_TTL_MS = 60 * 1000;
const PENDING = "peer-probe-pending.json";
const NONCE_RE = /^[0-9a-f]{8,64}$/;
const WRAP_RE = /<cross-session-message\b[^>]*>([\s\S]*?)<\/cross-session-message>/g;

const textFor = (nonce) => `${MARK} ${nonce}`;
const newNonce = () => crypto.randomBytes(16).toString("hex");

// nonceOf(prompt) -> the nonce when a cross-session wrapper's whole body (trimmed) is the one probe line, else null
// (a typed probe line, or a probe line inside a longer message, is no probe).
function nonceOf(prompt) {
  if (typeof prompt !== "string" || !prompt.includes(MARK)) return null;
  for (const m of prompt.matchAll(WRAP_RE)) {
    const t = m[1].trim();
    if (!t.startsWith(`${MARK} `)) continue;
    const nonce = t.slice(MARK.length + 1).trim();
    if (NONCE_RE.test(nonce)) return nonce;
  }
  return null;
}

const isProbe = (prompt) => nonceOf(prompt) !== null;

function answerDir() {
  return path.join(require("../../workflow-state/state-io/state-root").getStateRoot(), "peer-probe");
}

function recordAnswer(nonce, sid) {
  if (!NONCE_RE.test(String(nonce))) return false;
  try {
    const dir = answerDir();
    fs.mkdirSync(dir, { recursive: true });
    const p = path.join(dir, `${nonce}.json`);
    const tmp = `${p}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ sid, at: new Date().toISOString() }), "utf8");
    fs.renameSync(tmp, p);
    return true;
  } catch (_) {
    return false;
  }
}

function readAnswers(nonces) {
  const out = {};
  for (const n of nonces || []) {
    if (!NONCE_RE.test(String(n))) continue;
    try {
      const v = JSON.parse(fs.readFileSync(path.join(answerDir(), `${n}.json`), "utf8"));
      if (v && typeof v.sid === "string") out[n] = { sid: v.sid, at: v.at };
    } catch (_) { /* no answer yet */ }
  }
  return out;
}

function readPending(sid) {
  const v = readSidecar(sid, PENDING);
  return v && Array.isArray(v.pending) ? v.pending.filter((p) => p && typeof p.nonce === "string") : [];
}

function writePending(sid, list) {
  return writeSidecar(sid, PENDING, { pending: Array.isArray(list) ? list : [] });
}

module.exports = { MARK, PROBE_TTL_MS, PENDING, textFor, newNonce, nonceOf, isProbe, recordAnswer, readAnswers, readPending, writePending };
