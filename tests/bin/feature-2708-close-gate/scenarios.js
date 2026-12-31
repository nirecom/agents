"use strict";
// node scenarios.js <shadow> <repo> <scn-root> — writes every scenario of the close-gate test:
// <scn-root>/<name>/{issues,store,origin-head,fail,on-scan.sh,faults.js}. A module that cannot be loaded is
// reported on stderr and leaves the fixture incomplete; the cases then fail one by one.

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const [shadow, repo, root] = process.argv.slice(2);
const SID = "fixture-sid-2708";
const SLUG = "fixture-org/fixture-repo";
const HEAD = spawnSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
const OLD = "2025-01-10T00:00:00.000Z";
const FIVE_HOURS = 300;
const BLOCK = "<user>\nprivate words of the owner\n</user>";

function load(rel) {
  try {
    return require(path.join(shadow, "bin/sweep-issues", rel));
  } catch (e) {
    process.stderr.write(`${rel}: ${String(e.message).split("\n")[0]}\n`);
    return null;
  }
}
const snapshot = load("issue-snapshot.js");
const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

const issue = (number, over = {}) => ({
  number, title: `fixture issue ${number}`, body: `this is a dummy issue ${number}`, state: "OPEN", labels: [], comments: [], parent: "", children: [], ...over,
});
const NO_EVIDENCE = { prs: [], issues: [], commits: [], files: [], tests: [], paths: [], children: [], body_quote: "" };

// The parent as the approval screen showed it: its number, and whether closing the issue may tick its checkbox.
function shownParent(it, others) {
  const up = others.find((o) => String(o.number) === it.parent);
  return { number: up ? up.number : null, update: Boolean(up) && !up.labels.includes("meta") && !up.body.includes("<user>") };
}

// One row of a scenario: the issue, its candidate, and the other issues it needs. A tier-1 candidate
// has no verification_level key at all. Only an approval leaves an approved_parent.
function row(it, candidate, others = [], evidence = {}) {
  const level = candidate.source === "tier-1" ? {} : { verification_level: "deep" };
  const unapproved = ["pending", "declined"].includes(candidate.state);
  return {
    it, others,
    candidate: {
      schema_version: 1, number: it.number, title: it.title, state: "approved", source: "semantic", confidence: "high", ...level,
      survey_id: "survey-1", created_at: ago(60), reason: "checked", comment: `closing note ${it.number}`, evidence: { ...NO_EVIDENCE, ...evidence },
      merge_into: null, done: [], remaining: [], owner: { session: SID, since: ago(10) }, declined_at: null, execution: null, last_failure: null,
      approved_parent: unapproved ? null : shownParent(it, others), ...candidate,
    },
  };
}
const cancel = (n, over = {}, it = {}) => row(issue(n, it), { category: "7", operation: "cancelled", ...over }, [], { body_quote: `dummy issue ${n}` });
function tier1(n, over = {}, { parent, child = {}, bystander } = {}) {
  const childNumber = n * 100;
  const others = [issue(childNumber, { state: "CLOSED", parent: String(n), ...child }), ...[parent, bystander].filter(Boolean)];
  const it = issue(n, { labels: ["meta"], children: [childNumber], parent: parent ? String(parent.number) : "" });
  return row(it, { source: "tier-1", category: "tier-1", operation: "completed", survey_id: null, ...over }, others,
    { children: [{ number: childNumber, state: "CLOSED" }] });
}
const parentOf = (n, child, over = {}) => issue(n, { body: `- [ ] #${child}\n- [ ] another row`, children: [child], ...over });
const onCommit = (n, over = {}) => row(issue(n), { category: "3", operation: "cancelled", ...over }, [], { commits: [{ sha: HEAD, at: OLD }] });
function rewrite(n, it = {}, over = {}) {
  const full = issue(n, { title: "fix bin/old-tool.sh", body: "run bin/old-tool.sh now", ...it });
  return row(full, { category: "6", operation: "rewrite-paths", ...over }, [], { commits: [{ sha: HEAD, at: OLD }], paths: [{ path: "bin/old-tool.sh", state: "moved", target: "bin/new-tool.sh" }] });
}
// Issue n goes into another issue; `seen` is what the approval saw of the target when it has changed since.
function migrate(n, into, seen = {}, over = {}) {
  const target = issue(into, over);
  const hash = snapshot && snapshot.hashTitleBody ? snapshot.hashTitleBody({ title: target.title, body: target.body, ...seen }) : "0";
  return row(issue(n), { category: "4", operation: "migrated", merge_into: { number: into, overlap: "full", explanation: "the target covers all of it", hash } }, [target], { body_quote: `dummy issue ${n}` });
}
const nobody = { owner: null };
const heldFor5h = { session: SID, since: ago(FIVE_HOURS) };
const running = (started) => ({
  state: "executing", owner: heldFor5h, execution: { write_started_at: started, last_step: "", before: { issue: "0", parent: null } },
});

// A candidate resting on a test file: its hashes come from the code that will check them.
function tested(n, name) {
  const it = issue(n, { body: `${name} fails` });
  const evidence = { tests: [{ path: name, hash: "" }] };
  const [verify, moved] = [load("verify-evidence.js"), load("moved-paths.js")];
  if (verify && moved) {
    const result = {
      number: n, verification_level: "deep", verdict: "candidate", category: "2", confidence: "high", operation: "completed", merge_into: null,
      evidence: { prs: [], issues: [], commits: [], files: [], tests: [name], body_quote: "" }, reason: "checked", done: [], remaining: [], records: { a: "a", b: "b", c: "c", d: "d" },
    };
    const got = verify.verifyResult(result, {
      repo: SLUG, repoRoot: repo, checkout: { ok: true, reason: "", head: HEAD, branch: "main" }, issue: { ...it, createdAt: OLD },
      history: moved.loadHistory({ repoRoot: repo }), previousComments: [],
    });
    if (got.outcome === "ok") Object.assign(evidence, got.evidence);
    else process.stderr.write(`verifyResult: ${got.outcome} ${got.reason}\n`);
  }
  return row(it, { category: "2", operation: "completed" }, [], evidence);
}

// Hooks that run at every scan of an outgoing text, the moment between a claim and its first write.
const HOOK_HEAD = `cd "$F2708_SCN" || exit 0
store=store/${SLUG.replace("/", "__")}
claimed() { grep -qsE '"state": *"executing"' "$store/candidates/$1.json"; }
`;
// Once #55 is claimed it moves to another parent, and once #56 is claimed it leaves its parent.
const PARENT_SWAPS = `${HOOK_HEAD}if claimed 55; then printf 66 >issues/55/parent; touch hook-55; fi
if claimed 56; then : >issues/56/parent; touch hook-56; fi
`;
// Acts once per issue: after #71 is claimed its revision changes under the run, and after #51 is
// claimed someone edits another row of its parent.
const MID_RUN_CHANGES = `${HOOK_HEAD}if claimed 71 && [ ! -e hook-71 ]; then
  node -e 'const fs = require("fs"); const s = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); s.issues["71"].revision = "taken-over"; fs.writeFileSync(process.argv[1], JSON.stringify(s, null, 2));' "$store/state.json"
  touch hook-71
fi
if claimed 51 && [ ! -e hook-51 ]; then
  printf '\\n- [ ] added after the approval' >>issues/61/body
  touch hook-51
fi
`;

// Once #98 is claimed its target closes, and once #100 is claimed a word of its comment is blocked.
const LATE_REFUSALS = `${HOOK_HEAD}if claimed 98; then printf CLOSED >issues/99/state; touch hook-98; fi
if claimed 100 && [ ! -e hook-100 ]; then printf 'late-blocked-word\\n' >>../../agents/.private-info-blocklist; touch hook-100; fi
`;

// Loaded into every node of the run (see close_batch): the disk is full when the claim of #105 writes
// the text to post, and when the claim of #106 makes the temp directory of its re-check.
const DISK_FULL = `"use strict";
const fs = require("node:fs");
const [, script = "", command, number] = process.argv;
const full = () => { throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" }); };
if (/pipeline\\.js$/.test(script) && command === "claim") {
  const write = fs.writeFileSync;
  if (number === "105") fs.writeFileSync = (file, ...rest) => (/[\\\\/]105-comment\\.md$/.test(String(file)) ? full() : write(file, ...rest));
  if (number === "106") fs.mkdtempSync = full;
}
`;

const changed = (over) => ({ after: over });
const SCENARIOS = {
  idle: {
    faults: DISK_FULL,
    rows: [
      tier1(101, { approved_parent: { number: 112, update: true } }, { parent: parentOf(111, 101) }),
      tier1(102, { approved_parent: { number: 113, update: true } }), tier1(103, { approved_parent: undefined }),
      tier1(104, { approved_parent: { number: 114, update: false } }, { parent: parentOf(114, 104) }), cancel(105), cancel(106),
      cancel(10, { state: "partial", execution: { write_started_at: ago(20), last_step: "rationale comment", before: { issue: "0", parent: null } } }),
      cancel(11, { state: "pending", ...nobody }), cancel(12, { state: "declined", declined_at: ago(30), ...nobody }),
      tier1(13, { state: "pending", ...nobody }), cancel(14, { owner: { session: "other-session", since: ago(10) } }),
      cancel(15, { owner: heldFor5h }), cancel(16, running(null)), cancel(17, running(ago(FIVE_HOURS))),
      tier1(18, { state: "declined", declined_at: ago(30), ...nobody }), cancel(19),
    ],
  },
  // Each row or file here is one that a real run changes in the store before its first claim.
  dryrun: {
    leftover: "121.json.4242.tmp",
    rows: [cancel(121), cancel(122, { owner: heldFor5h }), cancel(123, running(null)), cancel(124, running(ago(FIVE_HOURS)))],
  },
  offmain: {
    head: "e".repeat(40),
    rows: [tested(21, "tests/bin/reported-off.sh"), onCommit(22), cancel(23), rewrite(24)],
  },
  step8a: {
    fail: ["wip-state clear 31", "^issue comment 35 ", "^issue comment 36 ", "^issue edit 37 "],
    rows: [
      tier1(31), cancel(32, {}, { stale: true }), cancel(33, { operation: "completed" }),
      cancel(34, { comment: `see ${BLOCK}` }), cancel(35), cancel(36, {}, changed({ body: "someone else wrote here" })), cancel(37),
    ],
  },
  step8b: {
    fail: ["^issue comment 38 ", "^issue edit 41 ", "^issue edit 43 "],
    rows: [
      cancel(38, {}, changed({ unreadable: "1" })), tier1(40, {}, { parent: parentOf(41, 40) }),
      tier1(42, {}, { parent: parentOf(43, 42, changed({ body: "- [x] #42\n- [ ] another row" })) }),
      tested(44, "tests/bin/reported-on.sh"), tier1(45, {}, { child: { state: "OPEN" } }),
    ],
  },
  parent: {
    hook: MID_RUN_CHANGES,
    rows: [
      tier1(51, {}, { parent: parentOf(61, 51) }), tier1(52, {}, { parent: parentOf(62, 52, { labels: ["meta"] }) }),
      tier1(53, {}, { parent: parentOf(63, 53, { body: `- [ ] #53\n${BLOCK}` }) }), tier1(54), cancel(71), cancel(72),
    ],
  },
  swap: {
    hook: PARENT_SWAPS,
    rows: [
      cancel(58), tier1(55, {}, { parent: parentOf(65, 55), bystander: parentOf(66, 55) }), tier1(56, {}, { parent: parentOf(67, 56) }),
    ],
  },
  merge: { rows: [migrate(91, 94), migrate(92, 95, { body: "what the approval saw of the target" })] },
  metatarget: {
    hook: LATE_REFUSALS,
    rows: [migrate(93, 96, {}, { labels: ["meta"] }), migrate(98, 99), cancel(100, { comment: "a late-blocked-word" }), cancel(110)],
  },
  content: {
    rows: [
      cancel(81, {}, { body: `this is a dummy issue 81\n${BLOCK}` }), rewrite(82, { comments: [BLOCK] }),
      rewrite(83, { title: "fix bin/old-tool.sh today", body: "run bin/old-tool.sh, then bin/gone-tool.sh" }), rewrite(84),
      row(issue(85), { category: "5", operation: "scope-reduce", done: ["part one"], remaining: ["part two"] }, [], { commits: [{ sha: HEAD, at: OLD }] }),
    ],
  },
};

function writeIssue(dir, it) {
  const files = {
    title: it.title, body: it.body, state: it.state, labels: it.labels.map((l) => `${l}\n`).join(""), parent: it.parent,
    children: it.children.map((c) => `${c}\n`).join(""), created: OLD,
  };
  for (const [name, text] of Object.entries(files)) put(path.join(dir, name), text);
  fs.mkdirSync(path.join(dir, "comments"), { recursive: true });
  it.comments.forEach((text, k) => put(path.join(dir, "comments", String(k + 1).padStart(3, "0")), text));
  for (const [name, text] of Object.entries(it.after || {})) put(path.join(dir, "after", name), text);
}

function fingerprint(it) {
  if (!snapshot) return "0";
  const seen = it.stale ? { ...it, body: "what the approval saw" } : it;
  return snapshot.fingerprintIssue({ ...seen, comments: it.comments.map((body) => ({ author: "author-a", body, createdAt: OLD })), createdAt: OLD });
}

for (const [name, scenario] of Object.entries(SCENARIOS)) {
  const dir = path.join(root, name);
  const store = path.join(dir, "store", SLUG.replace("/", "__"));
  put(path.join(dir, "origin-head"), scenario.head || HEAD);
  put(path.join(dir, "fail"), (scenario.fail || []).map((f) => `${f}\n`).join(""));
  if (scenario.hook) put(path.join(dir, "on-scan.sh"), scenario.hook);
  if (scenario.faults) put(path.join(dir, "faults.js"), scenario.faults);
  if (scenario.leftover) put(path.join(store, "candidates", scenario.leftover), "{");
  const issues = {};
  for (const { it, others, candidate } of scenario.rows) {
    for (const one of [it, ...others]) writeIssue(path.join(dir, "issues", String(one.number)), one);
    put(path.join(store, "candidates", `${it.number}.json`), JSON.stringify({ ...candidate, fingerprint: fingerprint(it) }, null, 2));
    issues[it.number] = { revision: `rev-${it.number}`, last_deep: { at: ago(60), survey_id: "survey-1" }, previous_deep_at: OLD, missed: { count: 0, reason: "" } };
  }
  put(path.join(store, "state.json"), JSON.stringify({ schema_version: 1, repo: SLUG, created_at: OLD, issues, round: null, surveys: {}, presentations: {} }, null, 2));
}
