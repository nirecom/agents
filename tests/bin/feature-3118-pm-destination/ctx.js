"use strict";
// Shared helpers of ../feature-3118-pm-destination.js. The entry has called isolate() before the first use.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const PS = require("../../lib/pm-state-fixture");
const P = require("../../hooks/feature-3144-pm-review-writer/fixture");

const PD = () => PS.load("bin/lib/pm-destination.js");
const CLI = P.rel("bin/pm-destination");

// lookup results in the shape of pmCandidatesOf.
const full = (...cands) => ({ decided: true, cands, undecided: [], reason: cands.length ? "" : "no-owner" });
const partial = (...cands) => ({ decided: false, cands, undecided: [{ ref: "#9", reason: "timeout" }], reason: "owner-undecidable: #9=timeout" });
const whole = (code) => ({ decided: false, cands: [], undecided: [{ ref: "#9", reason: code }], reason: code });

const idsOf = (...cands) => cands.map((c) => c.id).sort();
const recordOf = (pm, ...cands) => ({
  schema_version: 1, pm_id: pm.id, candidate_ids: idsOf(...cands), at: "2026-12-01T00:00:00.000Z", writer_sid: "fixture-writer",
});
const okRecord = (pm, ...cands) => ({ state: "ok", value: recordOf(pm, ...cands) });

// recPath(sid) -> where the record of the chain whose first session is sid must live, computed without the lib.
const recPath = (sid) => path.join(P.ctlDir(sid), "pm-destination.json");
const bytes = (sid) => (fs.existsSync(recPath(sid)) ? fs.readFileSync(recPath(sid), "utf8") : null);
function putRecord(sid, value) {
  fs.mkdirSync(P.ctlDir(sid), { recursive: true });
  fs.writeFileSync(recPath(sid), typeof value === "string" ? value : JSON.stringify(value));
}
// blockRecord(sid) -> a non-empty directory sits at the record path, so no write can replace it on any OS.
function blockRecord(sid) {
  fs.mkdirSync(recPath(sid), { recursive: true });
  fs.writeFileSync(path.join(recPath(sid), "keep"), "x");
}

function session() {
  const sid = P.uuid();
  PS.seedState(sid);
  return sid;
}
// downstream(first, prev) -> a session that took over prev, in the chain whose first session is `first`.
function downstream(first, ...later) {
  const sid = session();
  const ancestors = [first, ...later];
  PS.writeRaw(sid, Object.assign(PS.raw(sid), {
    first_session_id: first, previous_session_ids: ancestors, upstream_session_id: ancestors[ancestors.length - 1],
  }));
  return sid;
}

// runCli(args, {preloads, base}) -> {code, out, err, keys, cands}: bin/pm-destination as a child under the owner stub.
function runCli(args, opts) {
  const o = opts || {};
  const preloads = [P.PRELOAD].concat(o.preloads || []);
  const childEnv = Object.assign({}, o.base || process.env, {
    NODE_OPTIONS: preloads.map((p) => `--require "${PS.fwd(p)}"`).join(" "),
  });
  delete childEnv.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: process.env.WORKFLOW_PLANS_DIR, env: childEnv, encoding: "utf8", timeout: 60000, windowsHide: true });
  const keys = {};
  const cands = [];
  for (const line of String(r.stdout || "").split(/\r?\n/)) {
    const m = /^([A-Z_]+)(?:_(\d+))?=(.*)$/.exec(line);
    if (!m) continue;
    if (m[1] === "CANDIDATE") cands.push([Number(m[2]), ...m[3].split("\t")]);
    else keys[m[1]] = m[3];
  }
  return { code: r.status, out: String(r.stdout || ""), err: String(r.stderr || ""), keys, cands };
}
const brief = (x) => JSON.stringify(x).slice(0, 900);
const sids = (pms) => (pms || []).map((p) => p.session_id).sort();

module.exports = { PS, P, PD, CLI, full, partial, whole, idsOf, recordOf, okRecord, recPath, bytes, putRecord, blockRecord, session, downstream, runCli, brief, sids };
