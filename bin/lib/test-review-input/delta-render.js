"use strict";
// bin/lib/test-review-input/delta-render.js — the version each RT-2 target is diffed against (#2929 Step 10) and
// the diffs from it. The base of a delta is the review-baseline entry, else the recorded manifest oid; one that
// exists but cannot be read throws BaselineError("read"). The base of a full review is the merge base.
const { spawnSync } = require("child_process");
const { BaselineError, READ_HINT, readBaseline, readDroppedOrFail, writeDropped } = require("../review-baseline/store");
const { openRepo } = require("../review-baseline/git");
const { blobDiff } = require("../review-baseline/diff");
const { resolveMergeBase } = require("../../../hooks/lib/branch-diff");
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

// deltaBases(wt, sid, rels) -> {rel: oid of the reviewed blob, "-" without one}.
function deltaBases(wt, sid, rels) {
  const oids = baseOids(wt, sid, rels);
  const bases = {};
  for (const rel of rels) {
    const oid = oids[rel];
    if (oid && (!OID_RE.test(oid) || git(wt, ["cat-file", "-e", `${oid}^{blob}`]).status !== 0)) {
      throw readFail(`the reviewed blob ${oid} of ${rel} is missing`);
    }
    bases[rel] = oid || "-";
  }
  return bases;
}

// fullBases(wt, rels) -> {rel: oid of the blob at the merge base, "-" without one}.
function fullBases(wt, rels) {
  const tree = git(wt, ["ls-tree", "-r", "-z", resolveMergeBase(wt) || "HEAD"]);
  const oids = new Map();
  for (const row of tree.status === 0 ? tree.out.split("\0") : []) {
    const m = row.match(/^\d+ blob ([0-9a-f]+)\t(.*)$/s);
    if (m) oids.set(m[2], m[1]);
  }
  return Object.fromEntries(rels.map((rel) => [rel, oids.get(rel) || "-"]));
}

// diffTargets(wt, rels, bases, blobs) -> [{rel, body, info}]: the diff from base to blob, the whole blob for "-".
function diffTargets(wt, rels, bases, blobs) {
  const repo = openRepo(wt);
  return rels.map((rel) => {
    if (bases[rel] !== "-") {
      return { rel, body: blobDiff(repo, bases[rel], blobs[rel], rel) || "(no change since the reviewed version)\n", info: "diff" };
    }
    const show = git(wt, ["cat-file", "blob", blobs[rel]]);
    if (show.status !== 0) throw readFail(`the sent blob ${blobs[rel]} of ${rel} is missing (${show.err})`);
    return { rel, body: show.out, info: "" };
  });
}

function deltaTargets(wt, sid, rels) {
  const blobs = {};
  for (const rel of rels) {
    const idx = git(wt, ["rev-parse", `:${rel}`]);
    if (idx.status !== 0) throw new Error(`git rev-parse :${rel} failed: ${idx.err}`);
    blobs[rel] = idx.out.trim();
  }
  return diffTargets(wt, rels, deltaBases(wt, sid, rels), blobs);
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

module.exports = { deltaBases, fullBases, diffTargets, deltaTargets, recordOverLimit, BaselineError };
