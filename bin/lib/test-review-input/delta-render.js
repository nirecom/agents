"use strict";
// bin/lib/test-review-input/delta-render.js — the delta targets of the RT-2 input (#2929 Step 10): each
// target is the diff from its reviewed blob to its index blob. The base is the review-baseline entry,
// else the recorded manifest oid; a base that exists but cannot be read throws BaselineError("read").
const { spawnSync } = require("child_process");
const { BaselineError, READ_HINT, readBaseline, readDroppedOrFail, writeDropped } = require("../review-baseline/store");
const { openRepo } = require("../review-baseline/git");
const { blobDiff } = require("../review-baseline/diff");
const { readState, recordReviewTestsUnreviewed } = require("../../../hooks/workflow-state/state-io");
const { latestRecordedManifest } = require("../../../hooks/workflow-gate/review-scope-delta");
const { computeReviewScopeManifest, fingerprintOfScope, ABSENT } = require("../../../hooks/workflow-gate/review-tests-evidence");

const FORMAT = "test-review";
const OID_RE = /^[0-9a-f]{40,64}$/;

function git(wt, args) {
  const r = spawnSync("git", args, { cwd: wt, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  return { status: r.error ? -1 : r.status, out: r.stdout || "", err: String(r.stderr || (r.error && r.error.message) || "").trim() };
}

function readFail(what) {
  return new BaselineError("read", `review-baseline: ${what}; ${READ_HINT}`);
}

function manifestFiles(sid) {
  const state = readState(sid);
  const m = state ? latestRecordedManifest(state.events) : null;
  return m && m.files && typeof m.files === "object" ? m.files : {};
}

function baseOids(wt, sid, rels) {
  const record = readBaseline({ sid, format: FORMAT, cwd: wt });
  const entries = record ? record.entries : {};
  const files = manifestFiles(sid);
  // An accepted manifest can hold a version no reviewer saw: a Dropped path never takes its base from it.
  const d = readDroppedOrFail(sid, FORMAT);
  const unsent = new Set(d.state === "pending" ? d.record.paths : []);
  const out = {};
  for (const rel of rels) {
    const oid = rel in entries ? entries[rel] : (unsent.has(rel) ? null : files[rel]);
    out[rel] = typeof oid === "string" && oid !== ABSENT ? oid : null;
  }
  return out;
}

function diffBody(wt, rel, base) {
  if (!OID_RE.test(base) || git(wt, ["cat-file", "-e", `${base}^{blob}`]).status !== 0) {
    throw readFail(`the reviewed blob ${base} of ${rel} is missing`);
  }
  const idx = git(wt, ["rev-parse", `:${rel}`]);
  if (idx.status !== 0) throw new Error(`git rev-parse :${rel} failed: ${idx.err}`);
  const d = blobDiff(openRepo(wt), base, idx.out.trim(), rel);
  return d ? d : "(no change since the reviewed version)\n";
}

function deltaTargets(wt, sid, rels) {
  const bases = baseOids(wt, sid, rels);
  return rels.map((rel) => {
    if (bases[rel]) return { rel, body: diffBody(wt, rel, bases[rel]), info: "diff" };
    const show = git(wt, ["show", `:${rel}`]);
    if (show.status !== 0) throw new Error(`git show :${rel} failed: ${show.err}`);
    return { rel, body: show.out, info: "" };
  });
}

function recordOverLimit(sid, wt, scope, rels) {
  const errors = [];
  try {
    const m = computeReviewScopeManifest(wt, { sessionId: sid });
    recordReviewTestsUnreviewed(sid, { origin: `over-limit:${scope}`, fingerprint: (m.ok && fingerprintOfScope(m)) || "" });
  } catch (e) {
    errors.push(`unreviewed marker not written: ${(e && e.message) || e}`);
  }
  try {
    writeDropped(sid, FORMAT, { paths: rels, scope, over_limit: true });
  } catch (e) {
    errors.push(`Dropped record not written: ${(e && e.message) || e}`);
  }
  return errors;
}

module.exports = { deltaTargets, recordOverLimit, BaselineError };
