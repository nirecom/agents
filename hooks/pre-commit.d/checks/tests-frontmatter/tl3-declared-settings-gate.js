"use strict";
// TL3 declaration gate of the tests-frontmatter check (#3333): a commit that touches a TL3 test or its
// dedicated directory is judged by lib/test-gates/tl3-declared-settings.js over the index. A file taken
// as-is from a parent during a merge starts no judgement. The session's WORKFLOW_OFF (not
// WORKTREE_OFF) passes with a notice; a marker probe error keeps the block.

const D = require("../../../lib/test-gates/tl3-declared-settings");
const G = require("../../../lib/test-gates/git-blobs");
const { MERGE_STATE } = require("../../../lib/merge-state");
const { spawnSync } = require("../../../lib/limited-child-process");
const { out, err } = require("../../output");
const { parentsOf } = require("./parents");
const { workflowOffMarker } = require("../../lib/support");

const GIT_TIMEOUT_MS = 60000;
const MAX_BUFFER = 256 * 1024 * 1024;

// indexBlobs(top, env) -> Map path -> blob id of the files under tests/ in the index.
function indexBlobs(top, env) {
  const r = spawnSync("git", ["ls-files", "-s", "-z", "--", "tests"], { cwd: top, env, timeout: GIT_TIMEOUT_MS, maxBuffer: MAX_BUFFER, windowsHide: true });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`git ls-files rc=${r.status}: ${String(r.stderr).trim()}`);
  const rows = r.stdout.toString("utf8").split("\0").filter(Boolean);
  return new Map(rows.map((row) => {
    const tab = row.indexOf("\t");
    return [row.slice(tab + 1), row.slice(0, tab).split(" ")[1]];
  }));
}

function highs({ context, snapshot, files }, tests) {
  const env = context.env || process.env;
  const par = parentsOf({ context, snapshot, files });
  const own = tests.filter((rel) => !(par.state === MERGE_STATE.MERGING && par.record(rel).same === 1));
  if (own.length === 0) return [];
  const oids = indexBlobs(snapshot.repoTop, env);
  const load = (rels) => {
    const blobs = G.blobs(snapshot.repoTop, env, rels.map((rel) => oids.get(rel)));
    return new Map(rels.filter((rel) => blobs.has(oids.get(rel))).map((rel) => [rel, blobs.get(oids.get(rel)).toString("utf8")]));
  };
  const paths = new Set(oids.keys());
  return D.judge(D.entriesOf(own, paths), { paths, load });
}

function gate({ context, snapshot, files }) {
  const tests = files.filter((f) => /^tests\/(?:[^/]+\/)?TL3-/.test(f) && snapshot.status(f) !== "D");
  const high = tests.length === 0 ? [] : highs({ context, snapshot, files }, tests);
  if (high.length === 0) return { block: false, messages: [] };
  const marker = workflowOffMarker(context.cfgDir);
  if (marker === 0) return { block: false, messages: [err("pre-commit: WORKFLOW_OFF session marker — TL3 declaration check bypassed")] };
  const messages = marker === 2 ? [] : [err(`pre-commit: WORKFLOW_OFF marker probe failed (rc=${marker}) — TL3 declaration check still applied`)];
  return { block: true, messages: [...messages, ...high.map(out), out(""), ...D.GUIDANCE.map(out)] };
}

module.exports = { gate };
