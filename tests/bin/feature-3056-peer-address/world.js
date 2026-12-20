"use strict";
// Fixture surface of tests/bin/feature-3056-peer-address.js (#3056 p3 S5-S7). No case markers.
// The dispatcher calls isolate() first; makeWorld() then reads the pinned WORKFLOW_STATE_DIR. Every child runs from
// a neutral temp cwd with CLAUDE_CODE_SESSION_ID removed (unless a case passes a fixture id), an empty transcript
// base and an empty Claude config dir (fixtures.makeFixtures). Nothing sends a SendMessage or starts claude -p.
//
// Inferred contracts (the detail plan names the parts, not every field; change them here, in one place):
// - resolve({sid, listing, failed, now, records, sessions, policy}) where listing is the output of
//   listing-parser.parseAgentsList(text), sessions the sessions entries (or "unavailable"), policy overrides
//   {STAGE0_ENABLED, PROBE_ENABLED}, and records = {address, epoch, ledger, probe} as built by recordsOf below.
// - The probe text is probe.textFor(nonce) when the module has it, else `${probe.MARK} ${nonce}`.
const fs = require("node:fs");
const path = require("node:path");
const cp = require("node:child_process");
const FP = require("../feature-2668-find-peer/fixtures");

const ROOT = FP.ROOT;
const TARGET = FP.uuid("1a2b3c4d");
const CALLER = FP.uuid("c0ffee00");
const NOW = Date.parse("2026-12-13T10:00:00Z");
const iso = (ms) => new Date(ms).toISOString();

function makeWorld() {
  const tmp = FP.tmpRoot();
  const F = FP.makeFixtures(tmp);
  const stateDir = () => process.env.WORKFLOW_STATE_DIR;
  const controlFile = (sid, name) => path.join(stateDir(), `${sid}.control`, name);
  const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (_) { return null; } };
  const writeJson = (p, v) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v)); return p; };

  // A transcript file the reinject hook can stat.
  const transcript = path.join(tmp, "transcript.jsonl");
  fs.writeFileSync(transcript, `${"x".repeat(2048)}\n`);

  // hook(rel, input, env) -> {code, out, err, json}. The hook runs under node with stdin = JSON(input).
  function hook(rel, input, env) {
    const r = cp.spawnSync(process.execPath, [path.join(ROOT, rel)], {
      cwd: F.neutral, env: F.childEnv(env || {}), input: JSON.stringify(input), encoding: "utf8", timeout: 60000,
    });
    let json = null;
    try { json = JSON.parse(String(r.stdout || "").trim() || "null"); } catch (_) { json = null; }
    return { code: r.status, out: r.stdout || "", err: `${r.stderr || ""}${r.error ? String(r.error) : ""}`, json };
  }

  const cleanup = () => fs.rmSync(tmp, { recursive: true, force: true });
  return { tmp, F, stateDir, controlFile, readJson, writeJson, transcript, hook, cleanup };
}

// A ListAgents row set: rows [{name, ref, state}] -> the dump text in the observed real shape.
const listingText = (rows, own) => FP.realAgentsListText(rows, own || { name: `#1 Caller sid-${CALLER.slice(0, 8)}`, ref: "0c0c0c" });

// #3056 p3 R3a: the line a long ListAgents dump ends with (observed 2026-12-19), after one blank line.
const truncationLine = (n) => `(… ${n} more not shown — call again with cursor="68ff4470" for the next page; SendMessage still finds all of them by name, or by a unique prefix of 3+ characters)`;
// truncatedText(rows, own, n) -> a dump in the real shape cut off with the truncation line for n more rows.
const truncatedText = (rows, own, n = 60) => `${listingText(rows, own)}\n${truncationLine(n)}\n`;

// recordsOf({address, epochAt, ledger, pending, answers, addressIndex}) ->the records argument of resolve (inferred shape).
function recordsOf(o = {}) {
  return {
    address: o.address === undefined ? null : { sid: TARGET, address: o.address, at: iso(NOW - 60000) },
    epoch: o.epochAt === undefined ? null : { at: iso(o.epochAt), source: o.epochSource || "startup" },
    ledger: o.ledger === undefined ? null : { ref: o.ledger.ref, at: iso(o.ledger.at) },
    probe: { pending: o.pending || [], answers: o.answers || {} },
    // #3056 p3 R1: the address index entry {sid, address, at} of the record's address (o.addressIndex = {sid, at}).
    addressIndex: o.addressIndex === undefined ? null : { sid: o.addressIndex.sid, address: o.address, at: iso(o.addressIndex.at) },
  };
}

// stageNo(r) -> the number of the stage a resolve result names (0..4), or null.
function stageNo(r) {
  if (!r || r.stage === undefined || r.stage === null) return null;
  const m = String(r.stage).match(/\d/);
  return m ? Number(m[0]) : null;
}

// toMs(at) -> epoch ms of an ISO string or a number.
const toMs = (at) => (typeof at === "number" ? at : Date.parse(at));

// wrap(text) -> the prompt a cross-session message arrives as (the wrapper Claude Code puts around it).
const wrap = (text, fromName) => `<cross-session-message from="uds:/tmp/claude-peer-1.sock" from-name="${fromName || "#1 Caller"}" from-mode="prompting">\n${text}\n</cross-session-message>`;

// probeText(P, nonce) -> the probe body for nonce (inferred: probe.textFor when present).
function probeText(P, nonce) {
  if (typeof P.textFor === "function") return P.textFor(nonce);
  return `${P.MARK} ${nonce}`;
}

// nonces(v) -> every string held under a "nonce" key anywhere in v.
function nonces(v, out = []) {
  if (Array.isArray(v)) for (const x of v) nonces(x, out);
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      if (k === "nonce" && typeof x === "string") out.push(x);
      else nonces(x, out);
    }
  }
  return out;
}

// newNonces(r, old) -> the probe nonces of a resolve result that are not in old.
const newNonces = (r, old) => ((r && r.probe && Array.isArray(r.probe.candidates)) ? r.probe.candidates.map((c) => c.nonce).filter((n) => !old.includes(n)) : []);

module.exports = { ROOT, TARGET, CALLER, NOW, iso, makeWorld, listingText, truncationLine, truncatedText, recordsOf, stageNo, toMs, wrap, probeText, nonces, newNonces, load: FP.load, uuid: FP.uuid, realAgentsListText: FP.realAgentsListText, agentsListText: FP.agentsListText };
