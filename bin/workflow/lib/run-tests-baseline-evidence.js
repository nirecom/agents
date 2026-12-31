"use strict";
// run-tests-baseline-evidence.js — the state side of bin/run-tests-baseline (#2431).
// `failing` hands the hook-recorded failing list to the CLI; `record` completes
// run_tests when the classification passes the #2688 allow-list (disposition.js) and nothing else is left open;
// a run left with block rows only takes the user's accept (approval.js, #3093). Each check and its write share
// ONE appendEvents builder so no other run or reset can slip in between (observed evidence, Class O; not markStep).

const fs = require("fs");
const path = require("path");
const disposition = require(path.join(__dirname, "run-tests-baseline-evidence", "disposition"));
const prior = require(path.join(__dirname, "run-tests-baseline-evidence", "prior"));
const carry = require(path.join(__dirname, "run-tests-baseline-evidence", "accept-carry"));
const {
  NO_LIST, HITS_WHY, BASE_OBSERVATIONS, hitCount, failingPrecondition, dispatchPrecondition, unrunnablePrecondition, coverStatus,
} = require(path.join(__dirname, "run-tests-baseline-evidence", "preconditions"));

const STATE_IO = path.join(__dirname, "..", "..", "..", "hooks", "workflow-state", "state-io");
const ORIGIN = "run-tests-baseline-evidence";
const VALID_CLASSES = ["preexisting", "preexisting-inherited", "broken", "undetermined",
  "flaky-timeout-on-branch", "passes-alone-on-branch", "file-verdict-preexisting", "new-case-failure-on-branch"];
const { SCOPES } = disposition;

// Exit codes: 0 completed / listed, 1 classification does not authorize
// completion, 2 usage error, 3 state is not in the expected shape (or moved),
// 7 `failing` found a run with unattributed hits (#2669; the CLI reports it as its own exit 6),
// 8 the classification did not finish (budget, worktree, setup); re-run bin/run-tests-baseline only,
// 10 no progress: the same interval (an unresolved base on both runs included) left at least as many
// re-run requests as the run before (prior.js).
const EXIT = { OK: 0, UNMET: 1, USAGE: 2, STATE: 3, HITS: 7, RERUN: 8, NO_PROGRESS: 10 };

function stateIo() {
  return require(STATE_IO);
}

function runTestsEntry(steps) {
  return steps && typeof steps === "object" ? steps.run_tests || null : null;
}

function isListless(entry) {
  const ft = entry.failing_tests;
  return ft === null || ft === undefined || (Array.isArray(ft) && ft.length === 0);
}

// A list-less failing run names no test to classify; only a fresh run can record the list.
function listlessHint(entry, pre) {
  if (pre !== NO_LIST || !isListless(entry)) return "";
  return "\nRe-run /run-tests so the failing tests are recorded, then run bin/run-tests-baseline again.";
}

function failing(sessionId) {
  let entry;
  try {
    const state = stateIo().readState(sessionId);
    entry = runTestsEntry(state && state.steps);
  } catch (e) {
    return { code: EXIT.STATE, stderr: `cannot read state: ${e.message}` };
  }
  const pre = failingPrecondition(entry);
  if (pre === HITS_WHY) {
    const summary = Array.isArray(entry.hit_summary) ? entry.hit_summary.filter((h) => typeof h === "string") : [];
    return { code: EXIT.HITS, stdout: [`HIT_COUNT=${hitCount(entry)}`].concat(summary).join("\n") + "\n" };
  }
  const why = pre || dispatchPrecondition(sessionId, entry);
  if (why !== null) return { code: EXIT.STATE, stderr: why + listlessHint(entry, pre) };
  const seq = entry.updated_seq;
  if (!Number.isInteger(seq)) return { code: EXIT.STATE, stderr: "run_tests has no updated_seq" };
  return { code: EXIT.OK, stdout: [`SEQ=${seq}`].concat(entry.failing_tests, exitLines(entry), prior.priorLines(entry)).join("\n") + "\n" };
}

// `EXIT\t<code>\t<path>` for each failing path whose own exit was recorded (#2688 branch stage).
function exitLines(entry) {
  const exits = entry.failing_test_exits;
  if (!exits || typeof exits !== "object" || Array.isArray(exits)) return [];
  return entry.failing_tests
    .filter((p) => Number.isInteger(exits[p]) && exits[p] >= 0)
    .map((p) => `EXIT\t${exits[p]}\t${p}`);
}

// The 5th column: a JSON array of strings (the comparer's first new lines).
function parseHead(text) {
  let head;
  try {
    head = JSON.parse(text);
  } catch {
    throw new Error("malformed classification line (new-lines head is not JSON)");
  }
  if (!Array.isArray(head) || !head.every((l) => typeof l === "string")) {
    throw new Error("malformed classification line (new-lines head is not a string list)");
  }
  return head;
}

// `<rel-path>\t<class>\t<detail>\t<new-count>\t<new-head-json>\t<base_observation>\t<attempted 0|1>
// [\t<scope>\t<scope_digest>]` per line (#2956 S8, #3072, #3088, #3093); a 7-column line or a scope outside
// the vocabulary reads as undeterminable / `-`. Blank lines ignored, other shapes are errors.
function parseClassification(text) {
  const entries = [];
  for (const raw of String(text).replace(/\r\n/g, "\n").split("\n")) {
    if (raw.trim() === "") continue;
    const cols = raw.split("\t");
    const [p, cls, detail, count, head, obs, att, scope, digest] = cols;
    if ((cols.length !== 7 && cols.length !== 9) || !p || !VALID_CLASSES.includes(cls)) throw new Error("malformed classification line");
    if (!/^(0|[1-9][0-9]*)$/.test(count)) throw new Error("malformed classification line (new-lines count)");
    if (!BASE_OBSERVATIONS.includes(obs)) throw new Error("malformed classification line (base_observation)");
    if (att !== "0" && att !== "1") throw new Error("malformed classification line (attempted)");
    const known = SCOPES.includes(scope);
    entries.push({ path: p, class: cls, detail, new_lines: { count: Number(count), head: parseHead(head) },
      base_observation: obs, attempted: att === "1", scope: known ? scope : "undeterminable", scope_digest: known ? digest : "-" });
  }
  return entries;
}

// baseline_new_lines_seen: the prior value plus this record's rows with new lines, per path.
// Not a RUN_TOMBSTONE, so a later run or a green completion still discloses it (#2956 S9).
function newLinesSeen(entry, entries) {
  const add = {};
  for (const e of entries) {
    if (!e.new_lines || e.new_lines.count <= 0) continue;
    add[e.path] = { count: e.new_lines.count, head: e.new_lines.head, class: e.class, detail: e.detail };
  }
  if (Object.keys(add).length === 0) return [];
  const prior = entry.baseline_new_lines_seen;
  const base = prior && typeof prior === "object" && !Array.isArray(prior) ? prior : {};
  return [annotation("baseline_new_lines_seen", Object.assign({}, base, add))];
}

function annotation(key, value) {
  return { kind: "step_annotation", step: "run_tests", key, value, provenance: "observed", origin: ORIGIN };
}

function record(sessionId, seq, entries, base, note, head) {
  const verdict = { code: EXIT.STATE, reason: "state was not examined" };
  stateIo().appendEvents(sessionId, (_events, current) => {
    const entry = runTestsEntry(current && current.steps);
    if (!entry || entry.updated_seq !== seq) {
      verdict.reason = "run_tests changed since `failing` was read (seq mismatch)";
      return [];
    }
    const why = failingPrecondition(entry) || dispatchPrecondition(sessionId, entry);
    if (why !== null) {
      verdict.reason = why;
      return [];
    }
    const kept = entry.baseline_classification;
    const classification = [annotation("baseline_classification", Object.assign({ base: base || null }, head ? { head } : {}, { seq, entries }))]
      .concat(newLinesSeen(entry, entries));
    const cover = coverStatus(entry.failing_tests, entries);
    if (!cover.covered) {
      verdict.code = EXIT.UNMET;
      verdict.reason = `classification does not cover failing_tests (missing=${cover.missing.length}, foreign=${cover.foreign.length})`;
      return classification;
    }
    const keptAccepts = carry.keptAccepts(entry, entries);
    if (keptAccepts !== null) classification.push(annotation("failure_accepts", keptAccepts));
    const agg = disposition.aggregate(carry.unsettledRows(entry, entries));
    if (agg.verdict === "pending") {
      verdict.code = EXIT.UNMET;
      verdict.reason = `${agg.count} failing test(s) are neither pre-existing at the merge base nor an auto-accepted cause`;
      return classification;
    }
    if (agg.verdict === "rerun") {
      const stuck = prior.sameInterval(kept, seq, head || null, base || null) && prior.rerunCount(entries) >= prior.rerunCount(kept.entries);
      verdict.code = stuck ? EXIT.NO_PROGRESS : EXIT.RERUN;
      verdict.reason = (stuck ? prior.noProgressReason(entries, { baseUnresolved: !base })
        : `${agg.count} failing test(s) could not be classified this time; re-run bin/run-tests-baseline only (re-running /run-tests discards the kept classification)`);
      return classification;
    }
    const unrunnable = unrunnablePrecondition(entry);
    if (unrunnable !== null) {
      verdict.code = EXIT.UNMET;
      verdict.reason = unrunnable;
      return classification;
    }
    const clean = disposition.sanitizeNote(note);
    const settled = carry.settlement(entry, carry.acceptRows(entry, entries, { note: clean }));
    verdict.code = settled.open ? EXIT.UNMET : EXIT.OK;
    verdict.reason = settled.open
      ? ["every failing test is accepted and recorded; run_tests still waits for:"]
        .concat(settled.remaining.map((l) => `${carry.REMAINING_PREFIX} ${l}`)).join("\n")
      : null;
    verdict.basis = settled.basis;
    return classification.concat(
      Object.entries(settled.annotations).map(([key, value]) => annotation(key, value)),
      clean === null ? [] : [annotation("baseline_note", clean)],
      settled.open ? [] : [{ kind: "step_status", step: "run_tests", status: "complete", provenance: "observed", origin: ORIGIN }],
    );
  });
  return verdict;
}

function recordFromFile(sessionId, seq, file, base, note, head) {
  let entries;
  try {
    entries = parseClassification(fs.readFileSync(file, "utf8"));
  } catch (e) {
    return { code: EXIT.USAGE, reason: `cannot read classification: ${e.message}` };
  }
  try {
    return record(sessionId, seq, entries, base, note, head);
  } catch (e) {
    return { code: EXIT.STATE, reason: `state write failed: ${e.message}` };
  }
}

module.exports = {
  EXIT,
  ORIGIN,
  failing,
  parseClassification,
  coverStatus,
  record,
  recordFromFile,
  hitCount,
};
