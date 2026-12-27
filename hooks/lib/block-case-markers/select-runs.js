"use strict";
// Which bin/ CLIs hooks/block-case-markers.js runs for the files one edit writes (#3318).
// A state is {rel, top, head, post}: head is the HEAD blob (Buffer), null for a new file, undefined
// when git cannot give it; post is the post-edit content, null when it cannot be rebuilt.
// head and post may be lazy getters that spawn git: read them only after the filters on rel.
// Design: docs/architecture/claude-code/case-marker-gate.md.

const fs = require("fs");
const path = require("path");
const PRH = require("./prose-read");
const { readerEntry, isReaderlessCaseMarkerTarget } = require("../test-gates/placement");
const TR = require("../test-gates/registry");

// A missing CLI file skips that CLI only.
const binOf = (n) => path.resolve(__dirname, "..", "..", "..", "bin", n);
const CASE_MARKER_CHECKER = binOf("check-case-markers.sh");
const SELF_IMPL_CHECKER = binOf("check-self-impl.sh");
const TEST_RUNNER_CHECKER = binOf("check-test-runner.sh");
const CHECKERS = [CASE_MARKER_CHECKER, SELF_IMPL_CHECKER, TEST_RUNNER_CHECKER];
const LANGUAGE_MATCH_CHECKER = binOf("check-test-language-match.sh");
const PROSE_READ_CHECKER = binOf("check-prose-read.sh");

const anyCheckerExists = () => [...CHECKERS, LANGUAGE_MATCH_CHECKER, PROSE_READ_CHECKER].some((c) => fs.existsSync(c));

// The CLIs .agents.json switches off for root (#2473): caseMarker off drops the case-marker CLI,
// testHarness off the self-impl CLI. An uninitialized repo keeps all of them.
function switchedOff(root) {
  const l = TR.layoutFor(root);
  if (!l.initialized) return new Set();
  const off = new Set();
  if (l.caseMarker === "off") off.add(CASE_MARKER_CHECKER);
  if (l.testHarness === "off") off.add(SELF_IMPL_CHECKER);
  return off;
}

// caseMarkerCandidates — the case-marker entrypoints among states (a new reader-less file carries
// readerless: true); none when the registry is unreadable (fail-open). An undefined head is left
// out: judging it as new could block a self-impl HEAD already had. notes collects the
// REPO_SETTINGS_UNINITIALIZED WARN when a candidate is dropped only because an uninitialized repo
// lacks the helper library (#2473).
function caseMarkerCandidates(states, notes) {
  const out = [];
  let reg;
  for (const state of states) {
    const { rel, top } = state;
    if (!rel.startsWith("tests/")) continue;
    if (reg === undefined) {
      try {
        reg = require("../test-language-registry").loadRegistry();
      } catch (e) {
        try { fs.writeSync(2, `[block-case-markers] test language registry not readable — check skipped: ${String(e.message).split("\n")[0]}\n`); } catch (_) {}
        return [];
      }
    }
    const entry = readerEntry(rel, reg, top);
    if (!entry) {
      // A new reader-less one goes to the case-marker CLI for its WARN, helper library or not.
      if (!isReaderlessCaseMarkerTarget(rel, reg, top) || state.head !== null) continue;
      const { post } = state;
      if (typeof post === "string") out.push({ rel, top, post, entry: null, head: null, readerless: true });
      continue;
    }
    if (!entry.helperLibrary) continue;
    if (!TR.layoutFor(top).initialized && !fs.existsSync(path.join(top, ...entry.helperLibrary.path.split("/")))) {
      const w = TR.uninitializedWarn(top);
      if (w) notes.push(w);
      continue;
    }
    const { head } = state;
    if (head === undefined) continue;
    const { post } = state;
    if (typeof post !== "string") continue;
    // Content identical to HEAD has nothing new for check-self-impl --head; skip its spawn.
    if (head !== null && head.equals(Buffer.from(post))) continue;
    out.push({ rel, top, post, entry, head });
  }
  return out;
}

// languageMatchCandidates — every tests/ file outside tests/_archive/ and tests/lib/, new or
// existing, whatever its language (an unregistered one gets the CLI's TEST_LANGUAGE_UNSUPPORTED
// notice). An undefined head is left out: judging it as new could block a mismatch HEAD already had.
function languageMatchCandidates(states) {
  return states
    .filter((s) => s.rel.startsWith("tests/") && !/^tests\/(_archive|lib)\//.test(s.rel) && s.head !== undefined && typeof s.post === "string")
    .map(({ rel, top, head, post }) => ({ rel, top, post, head }));
}

// selectRuns — {runs: [{rel, top, post, head, entry, clis}], notes}. Two candidate sets, in order:
// case-marker entrypoints — a new one for the case-marker, self-impl and test-runner CLIs, an
// existing one for the self-impl and test-runner CLIs (the case-marker check stays on new files,
// #2440), a new reader-less one for the case-marker CLI only (its WARN) — then every tests/ file
// for the language-match CLI and, in a language it judges, the prose-read CLI (#1452).
// proseReadOff() is asked once, and only when there is a file to prose-read.
function selectRuns(states, { proseReadOff }) {
  const clis = CHECKERS.filter((c) => fs.existsSync(c));
  const lmCli = fs.existsSync(LANGUAGE_MATCH_CHECKER) ? LANGUAGE_MATCH_CHECKER : null;
  const prCli = fs.existsSync(PROSE_READ_CHECKER) ? PROSE_READ_CHECKER : null;
  const runs = [];
  const notes = [];
  for (const { readerless, ...c } of clis.length > 0 ? caseMarkerCandidates(states, notes) : []) {
    const off = switchedOff(c.top);
    const cs = (readerless
      ? clis.filter((cli) => cli !== SELF_IMPL_CHECKER && cli !== TEST_RUNNER_CHECKER)
      : c.head === null ? clis : clis.filter((cli) => cli === SELF_IMPL_CHECKER || cli === TEST_RUNNER_CHECKER)).filter((cli) => !off.has(cli));
    if (cs.length > 0) runs.push({ ...c, clis: cs });
  }
  if (lmCli || prCli) {
    const cands = languageMatchCandidates(states);
    const prOff = prCli && cands.some(PRH.isProseReadCandidate) && proseReadOff();
    if (prOff) notes.push(PRH.PROSE_READ_BYPASS_NOTICE);
    for (const c of cands) {
      const cs = [lmCli, !prOff && PRH.isProseReadCandidate(c) && prCli].filter(Boolean);
      if (cs.length > 0) runs.push({ ...c, entry: null, clis: cs });
    }
  }
  return { runs, notes };
}

module.exports = { selectRuns, anyCheckerExists, LANGUAGE_MATCH_CHECKER, PROSE_READ_CHECKER };
