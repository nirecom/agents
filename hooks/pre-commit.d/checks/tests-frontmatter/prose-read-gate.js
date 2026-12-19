"use strict";
// Prose-read gate of the tests-frontmatter check (#1452): a staged tests/ file (tests/_archive/ and
// tests/lib/ excluded) in a language the check judges may not read a prompt or docs .md as text
// more often than its first parent did; a new file is judged against the commit's move sources.
// A file taken as-is from a parent during a merge is not judged. The session's WORKFLOW_OFF (not
// WORKTREE_OFF) passes with a notice; a marker probe error keeps the block.

const S = require("../../../lib/test-gates/source");
const PR = require("../../../lib/test-gates/prose-read");
const { MERGE_STATE } = require("../../../lib/merge-state");
const { readAll } = require("../../../lib/test-gates/frontmatter/parents");
const { subtractProseRead, MOVE_SOURCE_GUIDANCE } = require("../../../lib/test-gates/move-source-pool");
const { out, err } = require("../../output");
const { parentsOf } = require("./parents");
const { sourcePoolOf } = require("./source-pool");
const { workflowOffMarker } = require("../../lib/support");

const ACMR = new Set(["A", "C", "M", "R"]);

// baselineOid(rec, state) — the first parent's blob, "" for a new file, null when not judged.
function baselineOid(rec, state) {
  if (rec.same === 1 && state === MERGE_STATE.MERGING) return null;
  return rec.b1 || "";
}

// highs(...) -> the HIGH lines of the staged files (messages collects the notes).
function highs({ context, snapshot, files }, rels, messages) {
  const par = parentsOf({ context, snapshot, files });
  messages.push(...par.note());
  const oids = new Map(rels.map((rel) => [rel, baselineOid(par.record(rel), par.state)]));
  const blobs = readAll([...new Set([...oids.values()].filter(Boolean))], par.blobs);
  const high = [];
  for (const rel of rels) {
    const oid = oids.get(rel);
    if (oid === null) continue;
    const blob = snapshot.content(rel);
    if (!blob || (oid && !blobs.has(oid))) {
      messages.push(err(`pre-commit: cannot read a staged or parent blob for ${rel} — prose-read check skipped for it`));
      continue;
    }
    const post = S.mem(rel, blob);
    const j = oid
      ? PR.judge(post, rel, { head: S.mem(rel, blobs.get(oid)) })
      : subtractProseRead(PR.judge(post, rel), sourcePoolOf({ context, snapshot, files }), rel);
    high.push(...j.lines.map((l) => l.text));
  }
  return high;
}

function gate({ context, snapshot, files }) {
  const rels = files.filter((f) => ACMR.has(snapshot.status(f)) && PR.inRange(f));
  const messages = [];
  const judged = rels.filter((rel) => {
    const blob = snapshot.content(rel);
    return !blob || PR.languageOf(rel, blob.toString("utf8")) !== null;
  });
  const high = judged.length === 0 ? [] : highs({ context, snapshot, files }, judged, messages);
  if (high.length === 0) return { block: false, messages };
  const marker = workflowOffMarker(context.cfgDir);
  if (marker === 0) {
    messages.push(err("pre-commit: WORKFLOW_OFF session marker — prose-read check bypassed"));
    return { block: false, messages };
  }
  if (marker !== 2) messages.push(err(`pre-commit: WORKFLOW_OFF marker probe failed (rc=${marker}) — prose-read check still applied`));
  return { block: true, messages: [...messages, ...high.map(out), out(""), out(PR.proseReadGuidance("Commit")), out(MOVE_SOURCE_GUIDANCE)] };
}

module.exports = { gate };
