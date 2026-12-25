"use strict";
// bin/lib/review-baseline/store.js — the reviewed version of one format, as a commit on
// refs/agents-review/<firstSid>/<format> in the common git dir. Design: docs/architecture/claude-code/review-baseline.md.
const fs = require("fs");
const { BaselineError, openRepo, withTempIndex } = require("./git");
const records = require("./records");
const { resolveFirstSid } = require("../../../hooks/workflow-state/state-ancestry");

const READ_HINT = "the recorded review version cannot be read; discard it with a downstream reset of the workflow";
const WRITE_HINT = "the review version could not be written; remove the cause and rerun the review loop";

const refName = (sid, format) => {
  records.assertFormat(format);
  return `refs/agents-review/${resolveFirstSid(sid)}/${format}`;
};

function readFail(what, detail) {
  return new BaselineError("read", `review-baseline: ${what} (${String(detail || "").trim()}); ${READ_HINT}`);
}

function refCommit(repo, ref) {
  const r = repo.git(["for-each-ref", "--format=%(objectname)", ref]);
  if (r.status !== 0) throw readFail(`cannot list ${ref}`, r.err);
  return r.out.split(/\r?\n/).map((s) => s.trim()).find(Boolean) || null;
}

function parseCommit(text) {
  const tree = (text.match(/^tree ([0-9a-f]+)$/m) || [])[1];
  const committer = text.match(/^committer .* (\d+) [+-]\d{4}$/m);
  const head = (text.match(/^review-head: ([0-9a-f]+)$/m) || [])[1] || null;
  const run = (text.match(/^review-run: ([0-9a-f]+)$/m) || [])[1] || null;
  return { tree, sec: committer ? Number(committer[1]) : NaN, head, run };
}

function readEntries(repo, tree) {
  const ls = repo.git(["ls-tree", "-r", "-z", tree]);
  if (ls.status !== 0) throw readFail(`cannot read tree ${tree}`, ls.err);
  const entries = {};
  const modes = {};
  for (const rec of ls.out.split("\0").filter(Boolean)) {
    const m = rec.match(/^(\d+) (\w+) ([0-9a-f]+)\t(.*)$/s);
    if (!m) throw readFail(`unparsable tree entry in ${tree}`, rec);
    entries[m[4]] = m[3];
    modes[m[4]] = m[1];
  }
  const oids = Object.entries(entries).filter(([p]) => modes[p] !== "160000").map(([, oid]) => oid);
  if (oids.length) {
    const chk = repo.git(["cat-file", "--batch-check=%(objectname) %(objecttype)"], { input: oids.join("\n") + "\n" });
    const missing = chk.out.split(/\r?\n/).filter((l) => / missing$/.test(l));
    if (chk.status !== 0 || missing.length) throw readFail(`missing objects in ${tree}`, missing.join(", ") || chk.err);
  }
  return { entries, modes };
}

// load(repo, sid, format) -> {ref, commit, record|null}; record null = no record (absent or discarded by a reset).
function load(repo, sid, format) {
  const ref = refName(sid, format);
  const commit = refCommit(repo, ref);
  if (!commit) return { ref, commit: null, record: null };
  const c = repo.git(["cat-file", "commit", commit]);
  if (c.status !== 0) throw readFail(`cannot read commit ${commit} of ${ref}`, c.err);
  const meta = parseCommit(c.out);
  if (!meta.tree || !Number.isFinite(meta.sec)) throw readFail(`unparsable commit ${commit} of ${ref}`, "");
  const cutoff = records.resetCutoffMs(sid);
  if (cutoff !== null && meta.sec * 1000 < Math.floor(cutoff / 1000) * 1000) return { ref, commit, record: null };
  const { entries, modes } = readEntries(repo, meta.tree);
  return { ref, commit, record: { commit, tree: meta.tree, head: meta.head, run: meta.run, entries, modes } };
}

// readBaseline({sid, format, cwd}) -> {commit, tree, head, run, entries} or null; throws BaselineError.
// run: the run_id of the round row that reviewed this version.
function readBaseline({ sid, format, cwd }) {
  return load(openRepo(cwd), sid, format).record;
}

function indexLines(sent, modes) {
  const skip = new Set(sent.withheld.concat(sent.dropped));
  const out = [];
  for (const [p, oid] of Object.entries(sent.entries)) {
    if (skip.has(p)) continue;
    if (oid === "-") out.push(`0 ${"0".repeat(40)}\t${p}`);
    else if (/^[0-9a-f]{40,64}$/.test(oid)) out.push(`${(sent.modes && sent.modes[p]) || (modes && modes[p]) || "100644"} ${oid}\t${p}`);
    else throw new BaselineError("write", `review-baseline: invalid oid for ${p}; ${WRITE_HINT}`);
  }
  return out;
}

// recordBaseline({sid, format, cwd, sent, meta}) -> new commit; the sent entries land on the previous
// record's tree (else sent.base_tree, else empty) and the ref moves only if it still holds the commit read.
function recordBaseline({ sid, format, cwd, sent, meta }) {
  const repo = openRepo(cwd);
  const prev = load(repo, sid, format);
  const base = prev.record ? prev.record.tree : sent.base_tree;
  const lines = indexLines(sent, prev.record && prev.record.modes);
  const wfail = (what, r) => new BaselineError("write", `review-baseline: ${what} (${String(r.err).trim()}); ${WRITE_HINT}`);
  const tree = withTempIndex((env) => {
    const rt = repo.git(base ? ["read-tree", base] : ["read-tree", "--empty"], { env });
    if (rt.status !== 0) throw wfail("read-tree failed", rt);
    if (lines.length) {
      const ui = repo.git(["update-index", "--index-info"], { env, input: lines.join("\n") + "\n" });
      if (ui.status !== 0) throw wfail("update-index failed", ui);
    }
    const wt = repo.git(["write-tree"], { env });
    if (wt.status !== 0) throw wfail("write-tree failed", wt);
    return wt.out.trim();
  });
  const msg = `review-baseline ${format}\n\nreview-head: ${sent.head || ""}\nreview-run: ${(meta && meta.run) || ""}\n`;
  const ct = repo.git(["commit-tree", tree].concat(prev.record ? ["-p", prev.commit] : []), { input: msg });
  if (ct.status !== 0) throw wfail("commit-tree failed", ct);
  const commit = ct.out.trim();
  const old = prev.commit || "0".repeat(commit.length);
  const ur = repo.git(["update-ref", "-m", `review-baseline ${format}`, prev.ref, commit, old]);
  if (ur.status !== 0) throw wfail(`update-ref ${prev.ref} failed`, ur);
  try { records.settleDropped(sid, format, sent, meta); } catch (e) { throw afterRecordFail("the Dropped record could not be updated", e); }
  return commit;
}

// afterRecordFail(what, e) — a failure once the ref has moved: the loop then writes no row for the version, so a
// rerun alone stays BASELINE_FAILED (scope.js).
function afterRecordFail(what, e) {
  return new BaselineError("write", `review-baseline: the review version is recorded but ${what} (${e.message}); remove the cause, discard the version with a downstream reset (re-run /workflow-init), then rerun the review loop`);
}

// clearBaseline({sid, cwd}) -> number of refs deleted under refs/agents-review/<firstSid>/. The sent records go
// too: a reset is in the state of the session that ran it, which a loop holding another sid of the chain never reads.
function clearBaseline({ sid, cwd }) {
  records.clearAllSent(sid);
  const repo = openRepo(cwd);
  const prefix = `refs/agents-review/${resolveFirstSid(sid)}/`;
  const ls = repo.git(["for-each-ref", "--format=%(refname)", prefix]);
  if (ls.status !== 0) throw new BaselineError("write", `review-baseline: cannot list ${prefix} (${ls.err.trim()})`);
  const refs = ls.out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (refs.length) {
    const r = repo.git(["update-ref", "--stdin"], { input: refs.map((x) => `delete ${x}\n`).join("") });
    if (r.status !== 0) throw new BaselineError("write", `review-baseline: cannot delete ${prefix} (${r.err.trim()})`);
  }
  return refs.length;
}

// readDroppedOrFail(sid, format) -> readDropped, but an unreadable record throws (exit 11). Something other than
// a file in its place is a write failure: a reset would not remove it.
function readDroppedOrFail(sid, format) {
  const d = records.readDropped(sid, format);
  if (d.state !== "unreadable") return d;
  const file = records.droppedPath(sid, format);
  const st = fs.statSync(file, { throwIfNoEntry: false });
  if (st && !st.isFile()) throw new BaselineError("write", `review-baseline: Dropped record not written: ${file} is not a file; ${WRITE_HINT}`);
  throw readFail(`the Dropped record of ${format} cannot be read`, file);
}

// clearPendingDropped(sid, format) -> true when a pending record was removed; the caller has made sure
// nothing is left to send. An accepted record stays.
function clearPendingDropped(sid, format) {
  if (readDroppedOrFail(sid, format).state !== "pending") return false;
  try { records.clearDropped(sid, format); } catch (e) {
    throw new BaselineError("write", `review-baseline: cannot remove the Dropped record of ${format} (${e.message}); ${WRITE_HINT}`);
  }
  return true;
}

// probe({sid, format, cwd}) — the repo resolves, the record reads, and an object can be written.
function probe({ sid, format, cwd }) {
  const repo = openRepo(cwd);
  load(repo, sid, format);
  const w = repo.git(["hash-object", "-w", "--stdin"], { input: "" });
  if (w.status !== 0) throw new BaselineError("write", `review-baseline: cannot write objects (${w.err.trim()}); ${WRITE_HINT}`);
}

module.exports = {
  BaselineError, READ_HINT, WRITE_HINT, refName, readBaseline, recordBaseline, clearBaseline, probe,
  readSent: records.readSent, writeSent: records.writeSent, readDropped: records.readDropped,
  writeDropped: records.writeDropped, acceptDropped: records.acceptDropped, clearDropped: records.clearDropped,
  readDroppedOrFail, clearPendingDropped, afterRecordFail,
};
