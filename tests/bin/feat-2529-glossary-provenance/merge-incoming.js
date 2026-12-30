"use strict";
// Tests: bin/check-glossary-provenance
// Tags: TL2, bin, glossary, provenance, merge, scope:issue-specific
// #3314 / #2607 part of tests/bin/feat-2529-glossary-provenance-case.js: a glossary operation whose
// staged state equals the state at MERGE_HEAD came in with the merge and needs no intent row; every
// other operation still does. The check runs as a process on a repo left in an uncommitted merge.
// Regression cases (pass before #3314 too): notMerging, resolvedDifferently, and the
// "every operation is judged" checks of undecidableJudgesEverything. Holds no case markers.

const fs = require("fs");
const C = require("./common");
const M = require("../../hooks/feat-2761-glossary-merge/fixture");

const { check, eq, ok, DEFS, glossaryText } = C;
const P_USER = "docs/glossary/user.md";
const P_INT = "docs/glossary/internal.md";
const BETA = "A term that came in from upstream.";
const ALPHA2 = "The first fixture term, redefined upstream.";
const OURS = "A term this session adds.";
const UNRELATED = [["zz", "session", "add", "A session word."]];

const user = (entries) => ({ [P_USER]: glossaryText("user", entries) });
const internal = (entries) => ({ [P_INT]: glossaryText("internal", entries) });
const A = ["alpha", DEFS.alpha];
const O = ["omega", DEFS.omega];
const K = ["kilo", DEFS.kilo];
const withBeta = () => user([A, ["beta", BETA], O]);

// merged(tag, spec) — a fixture repo with spec's merge in progress (see startMerge).
function merged(tag, spec) {
  const repo = C.mkRepo(tag);
  M.startMerge(repo, spec);
  return repo;
}
const stateFiles = () => fs.readdirSync(C.STATE_DIR).sort();
const blockedKeys = (sid) => C.blockedOf(sid).map((b) => `${b.term}/${b.operation}/${b.category}`).sort();

// passesWithoutSession(name, repo) — exit 0 with no session at all, and no state file written.
function passesWithoutSession(name, repo) {
  check(name, () => {
    const before = stateFiles();
    const r = C.prov(repo, null);
    eq(r.code, 0, `exit (${r.all})`);
    ok(!/BLOCK/.test(r.all), `unexpected BLOCK (${r.all})`);
    eq(stateFiles(), before, "state files");
  });
}
// asksOnlyFor(name, repo, keys) — an approved intent without a matching row leaves exactly `keys` blocked.
function asksOnlyFor(name, repo, keys) {
  check(name, () => {
    const sid = C.approvedSession("minc", UNRELATED, { cwd: repo });
    const r = C.prov(repo, sid);
    eq(r.code, 1, `exit (${r.all})`);
    eq(blockedKeys(sid), keys, "recorded blocked");
  });
}

function incomingOnly() {
  const cases = [
    ["add", withBeta()],
    ["redefine", user([["alpha", ALPHA2], O])],
    ["delete", user([A])],
    ["category move", Object.assign(user([A]), internal([K, O]))],
  ];
  for (const [name, upstream] of cases) {
    const repo = merged(`minc-${name.replace(" ", "-")}`, { upstream });
    passesWithoutSession(`#3314 a merge bringing in only a ${name} passes with no session and no approval`, repo);
  }
}

// PM decision on #3314: the merge parent decides, not the name of the branch it came from.
function incomingFromAnotherBranch() {
  const repo = C.mkRepo("minc-topic");
  C.git(repo, ["checkout", "-q", "-b", "feature/topic-under-review"]);
  M.commitAll(repo, withBeta(), "fixture: topic adds beta");
  C.git(repo, ["checkout", "-q", "-"]);
  C.git(repo, M.IDENT.concat(["merge", "--no-commit", "--no-ff", "feature/topic-under-review"]));
  passesWithoutSession("#3314 a merge of a branch other than main excludes the operations equal to its side too", repo);
}

function mixedWithSessionChange() {
  const spec = () => ({ upstream: user([["alpha", ALPHA2], O]), resolve: user([["alpha", ALPHA2], ["gamma", OURS], O]) });
  asksOnlyFor("#3314 an incoming redefine next to a session add: only the session add is asked for", merged("minc-mixed", spec()), ["gamma/add/user"]);
  check("#3314 the same merge passes when the approved intent holds just the session add", () => {
    const repo = merged("minc-mixed-ok", spec());
    const sid = C.approvedSession("minc-ok", [["gamma", "user", "add", OURS]], { cwd: repo });
    const r = C.prov(repo, sid);
    eq(r.code, 0, `exit (${r.all})`);
    eq(blockedKeys(sid), [], "recorded blocked");
  });
  check("#3314 the session's part of the merge is not judged without a session (no-session)", () => {
    const r = C.prov(merged("minc-mixed-nosess", spec()), null);
    eq(r.code, 1, `exit (${r.all})`);
    ok(/BLOCK: no-session/.test(r.all), `want the no-session BLOCK, got: ${r.all}`);
  });
  asksOnlyFor("#3314 an incoming user delete re-added by the session as internal: only the internal add is asked for",
    merged("minc-mixed-cat", { upstream: user([A]), resolve: internal([K, O]) }), ["omega/add/internal"]);
}

function resolvedDifferently() {
  const field = (def, line) => C.entry("beta", def).replace("\n- **Related**", `\n${line}\n- **Related**`);
  const userWithBeta = (betaEntry) => ({ [P_USER]: `# Glossary — user terms\n\n${C.entry(...A)}\n${betaEntry}\n${C.entry(...O)}` });
  const cases = [
    ["a conflict resolved to a third definition", ["alpha/redefine/user"], {
      upstream: user([["alpha", ALPHA2], O]), branch: { "docs/branch.md": "# Branch\n" }, resolve: user([["alpha", "A third wording."], O]) }],
    ["an incoming add resolved with another heading spelling", ["Beta/add/user"], {
      upstream: withBeta(), resolve: user([A, ["Beta", BETA], O]) }],
    ["an incoming add resolved with another Short forms field", ["beta/add/user"], {
      upstream: userWithBeta(field(BETA, "- **Short forms**: `bt`")), resolve: userWithBeta(field(BETA, "- **Short forms**: `ba`")) }],
    ["an incoming redefine resolved without its Short forms field", ["alpha/redefine/user"], {
      upstream: { [P_USER]: glossaryText("user", [["alpha", ALPHA2], O]).replace("\n- **Related**", "\n- **Short forms**: `al`\n- **Related**") },
      resolve: user([["alpha", ALPHA2], O]) }],
  ];
  cases.forEach(([name, keys, spec], i) => {
    asksOnlyFor(`#3314 ${name} stays a session change`, merged(`minc-diff-${i}`, spec), keys);
  });
}

function notMerging() {
  const repo = C.mkRepo("minc-none");
  M.apply(repo, withBeta());
  asksOnlyFor("#3314 the same staged add outside a merge is asked for", repo, ["beta/add/user"]);
  check("#3314 outside a merge the approved row still passes it", () => {
    const sid = C.approvedSession("minc-none", [["beta", "user", "add", BETA]], { cwd: repo });
    eq(C.prov(repo, sid).code, 0, "exit");
  });
}

function undecidableJudgesEverything() {
  const unreadable = merged("minc-unread", { upstream: withBeta() });
  const headPath = M.mergeHeadPathOf(unreadable);
  fs.rmSync(headPath);
  fs.mkdirSync(headPath);
  const missing = merged("minc-missing", { upstream: withBeta() });
  M.corruptMergeHead(missing);
  const octopus = merged("minc-octopus", { upstream: withBeta(), upstream2: { "docs/other.md": "# Other\n" } });
  for (const [name, repo] of [["an unreadable MERGE_HEAD", unreadable], ["a MERGE_HEAD naming a missing commit", missing], ["an octopus merge", octopus]]) {
    asksOnlyFor(`#3314 ${name}: the incoming add is judged like any other`, repo, ["beta/add/user"]);
    check(`#3314 ${name}: stderr says why nothing was excluded, and an approved row is the exit`, () => {
      const sid = C.approvedSession("minc-und", [["beta", "user", "add", BETA]], { cwd: repo });
      const r = C.prov(repo, sid);
      eq(r.code, 0, `exit (${r.all})`);
      ok(/merge/i.test(r.err), `want the merge-state reason on stderr, got: ${r.err || "(empty)"}`);
    });
  }
}

module.exports = { incomingOnly, incomingFromAnotherBranch, mixedWithSessionChange, resolvedDifferently, notMerging, undecidableJudgesEverything };
