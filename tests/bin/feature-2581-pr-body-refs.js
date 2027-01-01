"use strict";
// Tests: bin/worker-dispatch/workers/commit-push/pr/body.js, bin/worker-dispatch/workers/commit-push/pr.js
// Tags: TL2, bin, worker-dispatch, commit-push, pr-body, refs, marker, fake-spawn, table-driven, scope:issue-specific, pwsh-not-required
// #2581: a PR that only advances an issue carries `Refs` plus the marker, never a closing keyword, and a
// payload that would close such an issue fails before the commit. spawn.js is stubbed through require.cache.
// TL3 gap (what this test does NOT catch):
// - whether GitHub / GitLab really leaves the issue open when the PR is merged.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const REPO = path.join(__dirname, "..", "..");
const CP_DIR = path.join(REPO, "bin", "worker-dispatch", "workers", "commit-push");
const SPAWN_PATH = require.resolve(path.join(REPO, "bin", "worker-dispatch", "spawn.js"));

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2581-pr-body-"));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

const realSpawn = require(SPAWN_PATH);
let handler = () => { throw new Error("no spawn handler installed for this test"); };
require.cache[SPAWN_PATH] = {
  id: SPAWN_PATH, filename: SPAWN_PATH, loaded: true,
  exports: { ...realSpawn, run: (entry, opts) => handler(entry, opts) },
};
const procedure = require(path.join(CP_DIR, "procedure.js"));
const { prBody } = require(path.join(CP_DIR, "pr.js"));

const ok = (stdout) => ({ status: 0, signal: null, timedOut: false, spawnError: null, stdout: stdout || "", stderr: "" });
const err = (status, stderr) => ({ status, signal: null, timedOut: false, spawnError: null, stdout: "", stderr: stderr || "" });
const SHA = "1111111111111111111111111111111111111111";
const CLOSING = /\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\b/i;

const marker = (ref) => `<!-- issue-close-pr-of: ${ref.replace(/^#/, "")} -->`;
const basePayload = (over) => ({
  branch: "feature/2581-x",
  commit_message: "feat: a thing",
  session_id: "00000000-0000-4000-8000-000000002581",
  closes_issues: [],
  ...over,
});

// A ref is counted as a whole token: `#4` inside `#42`, and a bare `#4` inside `o/r#4`, do not count.
function countLine(body, keyword, ref) {
  const esc = ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return (body.match(new RegExp(`\\b${keyword}\\s+${esc}(?!\\d)`, "g")) || []).length;
}
const count = (body, text) => body.split(text).length - 1;

let seq = 0;
function runWorker(over, origin) {
  seq += 1;
  const dir = path.join(TMP, `p${seq}`);
  const worktree = path.join(dir, "worktree");
  for (const d of ["checkout", "worktree", "logs", "state"]) fs.mkdirSync(path.join(dir, d), { recursive: true });
  fs.writeFileSync(path.join(dir, "checkout", ".env"), `WORKFLOW_STATE_DIR=${path.join(dir, "state").replace(/\\/g, "/")}\n`);
  const payload = basePayload({ worktree_path: worktree, wip_mode: true, enforce_worktree: "on", ...over });
  const calls = [];
  const ctx = {
    entry: { name: "commit-push", binaries: { external: [], scripts: {} } },
    anchors: { scriptCheckoutRoot: path.join(dir, "checkout"), plansDir: dir },
    logDir: path.join(dir, "logs"),
    path,
    fsguard: { writeFile: (p) => p },
  };
  handler = (entry, opts) => {
    const args = opts.args || [];
    const a = args.join(" ");
    calls.push({ command: opts.command, args, input: opts.input });
    if (opts.command === "node" && opts.script === "workflowGate") return ok(JSON.stringify({ decision: "approve" }));
    if (opts.command === "bash" && opts.script === "bootstrapProbe") return err(1, "");
    if (opts.command === "gh" || opts.command === "glab") {
      if (args.includes("view")) return err(1, "no open PR");
      if (args.includes("create")) return ok(opts.command === "gh" ? "https://github.com/o/r/pull/7\n" : "https://gitlab.com/o/r/-/merge_requests/7\n");
      return ok("main\n");
    }
    if (opts.command !== "git") return ok("");
    if (a === "rev-parse --abbrev-ref HEAD") return ok(`${payload.branch}\n`);
    if (a === "diff --cached --stat") return ok(" a.txt | 1 +\n");
    if (a === "diff --cached --name-only -z") return ok("a.txt\0");
    if (args[0] === "rev-list") return ok("0\n");
    if (a.includes("@{upstream}")) return err(128, "no upstream");
    if (a === "symbolic-ref refs/remotes/origin/HEAD") return ok("refs/remotes/origin/main\n");
    if (a === "remote get-url origin") return ok(`${origin || "https://github.com/o/r.git"}\n`);
    if (args.includes("--show-toplevel")) return ok(`${worktree.replace(/\\/g, "/")}\n`);
    if (args.includes("ls-files")) return ok("");
    if (args.includes("rev-parse")) return ok(`${SHA}\n`);
    return ok("");
  };
  const res = procedure.run(payload, ctx);
  const git = calls.filter((c) => c.command === "git");
  return {
    res, payload,
    commits: git.filter((c) => c.args.includes("commit")).length,
    pushes: git.filter((c) => c.args[0] === "push").length,
    creates: calls.filter((c) => (c.command === "gh" || c.command === "glab") && c.args.includes("create")),
  };
}

caseBegin("refs-lines-and-markers-added", "bin/worker-dispatch/workers/commit-push/pr/body.js");
test("each refs issue gets one Refs line and one marker, each closes issue keeps Closes", () => {
  // [name, closes_issues, refs_issues, template, refs tokens, closes tokens]
  const ROWS = [
    ["one refs issue", [], [{ number: 4 }], undefined, ["#4"], []],
    ["two refs issues", [], [{ number: 4 }, { number: 42 }], undefined, ["#4", "#42"], []],
    ["repo-qualified ref", [], [{ number: 4, repo: "o/r" }], undefined, ["o/r#4"], []],
    ["same number in two repos", [], [{ number: 4, repo: "o/r" }, { number: 4, repo: "x/y" }], undefined, ["o/r#4", "x/y#4"], []],
    ["closes and refs mixed", [{ number: 7 }], [{ number: 4 }, { number: 9, repo: "x/y" }], undefined, ["#4", "x/y#9"], ["#7"]],
    ["template without the ref", [], [{ number: 4 }], "## Summary\n\nWork.", ["#4"], []],
    ["template already has Refs", [], [{ number: 4 }], "Work.\n\nRefs #4", ["#4"], []],
    ["template already has the marker", [], [{ number: 4 }], `Work.\n\n${marker("#4")}`, ["#4"], []],
    ["template has both", [], [{ number: 4 }], `Work.\n\nRefs #4\n${marker("#4")}`, ["#4"], []],
    ["template has only the longer number", [], [{ number: 4 }], `Work.\n\nRefs #42\n${marker("#42")}`, ["#4", "#42"], []],
    ["template has the repo-qualified twin", [], [{ number: 4, repo: "o/r" }], `Work.\n\nRefs x/y#4\n${marker("x/y#4")}`, ["o/r#4", "x/y#4"], []],
  ];
  for (const [name, closes, refs, template, refTokens, closeTokens] of ROWS) {
    const over = { closes_issues: closes, refs_issues: refs };
    if (template !== undefined) over.pr_body_template = template;
    const body = prBody(basePayload(over));
    for (const t of refTokens) {
      assert.strictEqual(countLine(body, "Refs", t), 1, `${name}: one Refs ${t}\n${body}`);
      assert.strictEqual(count(body, marker(t)), 1, `${name}: one marker for ${t}\n${body}`);
      assert.strictEqual(countLine(body, "Closes", t), 0, `${name}: no Closes ${t}\n${body}`);
    }
    for (const t of closeTokens) {
      assert.strictEqual(countLine(body, "Closes", t), 1, `${name}: one Closes ${t}\n${body}`);
      assert.strictEqual(count(body, marker(t)), 1, `${name}: one marker for ${t}\n${body}`);
      assert.strictEqual(countLine(body, "Refs", t), 0, `${name}: no Refs ${t}\n${body}`);
    }
    // The marker text itself contains "close", so it is removed first.
    if (closeTokens.length === 0) assert.ok(!CLOSING.test(body.replace(/<!--.*?-->/g, "")),`${name}: no closing keyword\n${body}`);
  }
});
test("a ref listed second after Refs gets its marker but no second Refs line", () => {
  const template = "Work.\n\nRefs #5, #4";
  const body = prBody(basePayload({ session_id: undefined, refs_issues: [{ number: 4 }], pr_body_template: template }));
  assert.strictEqual(body, `${template}\n\n${marker("#4")}\n`);
});
caseEnd();

caseBegin("body-unchanged-without-refs", "bin/worker-dispatch/workers/commit-push/pr/body.js");
test("an absent or empty refs_issues leaves the body as it was", () => {
  const plain = basePayload({ session_id: undefined });
  assert.strictEqual(prBody(plain), "## Summary\n\nfeat: a thing\n", "no issue at all");
  for (const over of [
    { closes_issues: [{ number: 7 }] },
    { closes_issues: [{ number: 7, repo: "o/r" }, { number: 8 }] },
    { closes_issues: [{ number: 7 }], pr_body_template: "Work.\n\nCloses #7" },
  ]) {
    const before = prBody(basePayload(over));
    assert.ok(/Closes/.test(before) && !/Refs/.test(before), `Closes only\n${before}`);
    assert.strictEqual(prBody(basePayload({ ...over, refs_issues: [] })), before, "empty refs_issues");
  }
});
caseEnd();

caseBegin("github-and-gitlab-send-same-body", "bin/worker-dispatch/workers/commit-push/pr.js");
test("the PR and the MR are created with the same Refs body", () => {
  const over = { closes_issues: [{ number: 7 }], refs_issues: [{ number: 4 }, { number: 9, repo: "x/y" }] };
  const bodies = ["https://github.com/o/r.git", "https://gitlab.com/o/r.git"].map((origin) => {
    const r = runWorker(over, origin);
    assert.deepStrictEqual([r.commits, r.pushes, r.creates.length], [1, 1, 1], `${origin}: commit, push, create (${r.res.summary})`);
    return String(r.creates[0].input);
  });
  assert.strictEqual(bodies[0], bodies[1], "same body on both forges");
  for (const t of ["#4", "x/y#9"]) {
    assert.strictEqual(countLine(bodies[0], "Refs", t), 1, `Refs ${t}\n${bodies[0]}`);
    assert.strictEqual(count(bodies[0], marker(t)), 1, `marker ${t}\n${bodies[0]}`);
  }
});
caseEnd();

const KEYWORDS = ["close", "closes", "closed", "fix", "fixes", "fixed", "resolve", "resolves", "resolved"];
const ISSUE_URL = "https://github.com/o/r/issues/4";
// Every way to close issue 4 of o/r, the origin repo; a bare `#N` is an issue of the origin repo.
const CLOSING_TEXTS = [
  ...KEYWORDS.map((k) => `${k} #4`), "Closes #4", "FIXES #4", "ReSoLvEd #4",
  "Closes: #4", "Closes o/r#4", "Closes: o/r#4", `Closes ${ISSUE_URL}`, `Closes: ${ISSUE_URL}`,
  "This closes #4, finally.",
  // GitLab also closes the later issues of a list, and has more keywords than GitHub.
  "Closes #5, #4", "Closes #5,#4", "Closes #5 #4", "Fixes #5 and #4", "Closes #5, and #4", "Closes #5, #6 and #4",
  "Closes issue #4", "Closes issues #5, #4", `Closes #5, ${ISSUE_URL}`,
  ...["Closing", "Fixing", "Resolving", "Implement", "Implements", "Implemented", "Implementing"].map((k) => `${k} #4`),
];
// None of these closes issue 4 of o/r.
const HARMLESS_TEXTS = [
  "Closes #42", "Closes #14", "Refs #4", "This discloses #4", "Closes x/y#4", "Closes o/r#42",
  "Closes https://github.com/x/y/issues/4", `Closes ${ISSUE_URL}2`, `See ${ISSUE_URL}`,
  "Closes #5, Related to #4", "Closes #5, Refs #4", "Closes #5, #42", "Closes #5, x/y#4", "Closes #5\n#4", "Reimplements #4",
];
const REF_SPELLINGS = [[{ number: 4 }], [{ number: 4, repo: "o/r" }]];

function assertRefused(name, over, origin) {
  const r = runWorker(over, origin);
  assert.deepStrictEqual([r.commits, r.pushes, r.creates.length], [0, 0, 0], `${name}: no commit, push or create (${r.res.status}: ${r.res.summary})`);
  assert.notStrictEqual(r.res.status, "pr_created", `${name}: status is not the accepted one`);
  assert.match(String(r.res.summary), /#(4|9)(?!\d)/, `${name}: the summary names the issue`);
}
function assertAccepted(name, over, origin) {
  const r = runWorker(over, origin);
  assert.deepStrictEqual([r.commits, r.pushes, r.creates.length], [1, 1, 1], `${name}: commit, push, create (${r.res.status}: ${r.res.summary})`);
  assert.strictEqual(r.res.status, "pr_created", name);
}

caseBegin("refs-issue-that-would-close-fails-before-commit", "bin/worker-dispatch/workers/commit-push/pr.js");
test("a refs issue that the PR would close stops the worker before the commit", () => {
  const refs = [{ number: 4 }];
  // [name, payload overrides]
  const ROWS = [
    ["same issue in both lists", { closes_issues: [{ number: 4 }], refs_issues: refs }],
    ["same repo-qualified issue in both lists", { closes_issues: [{ number: 4, repo: "o/r" }], refs_issues: [{ number: 4, repo: "o/r" }] }],
    ["second entry overlaps", { closes_issues: [{ number: 7 }, { number: 9 }], refs_issues: [{ number: 4 }, { number: 9 }] }],
    ["bare closes, origin-qualified refs", { closes_issues: [{ number: 4 }], refs_issues: [{ number: 4, repo: "o/r" }] }],
    ["origin-qualified closes, bare refs", { closes_issues: [{ number: 4, repo: "o/r" }], refs_issues: refs }],
    ["template closes after Refs", { refs_issues: refs, pr_body_template: "Refs #4\n\nCloses #4" }],
  ];
  for (const [name, over] of ROWS) assertRefused(name, over);
  assertRefused("SSH origin", { refs_issues: refs, pr_body_template: "Closes o/r#4" }, "git@github.com:o/r.git");
  for (const text of ["Closes https://gitlab.com/o/r/-/work_items/4", "Closes #5, https://gitlab.com/o/r/-/work_items/4"]) {
    assertRefused(`GitLab "${text}"`, { refs_issues: refs, pr_body_template: text }, "https://gitlab.com/o/r.git");
  }
});
test("a template that closes a refs issue in any spelling stops the worker before the commit", () => {
  for (const refs of REF_SPELLINGS) {
    for (const text of CLOSING_TEXTS) {
      assertRefused(`template "${text}", refs ${JSON.stringify(refs)}`, { refs_issues: refs, pr_body_template: `Work.\n\n${text}` });
    }
  }
});
caseEnd();

// A closing keyword in a commit message closes the issue too, once the commit is on the default branch.
caseBegin("commit-message-that-would-close-fails-before-commit", "bin/worker-dispatch/workers/commit-push/pr.js");
test("a commit message that closes a refs issue stops the worker before the commit", () => {
  for (const refs of REF_SPELLINGS) {
    for (const text of CLOSING_TEXTS) {
      assertRefused(`body "${text}", refs ${JSON.stringify(refs)}`, { refs_issues: refs, commit_message: `feat: a thing\n\nMore text.\n${text}` });
    }
  }
  const template = "## Summary\n\nWork.";
  for (const line of ["fix #4 parser crash", "fix: #4 parser crash", "feat: parser, closes #4"]) {
    assertRefused(`first line "${line}"`, { refs_issues: [{ number: 4 }], commit_message: line });
    assertRefused(`first line "${line}" with a clean template`, { refs_issues: [{ number: 4 }], commit_message: line, pr_body_template: template });
  }
});
caseEnd();

caseBegin("commit-message-not-closing-is-accepted", "bin/worker-dispatch/workers/commit-push/pr.js");
test("a commit message that closes no refs issue still opens the PR", () => {
  const refs_issues = [{ number: 4 }];
  for (const line of ["fix(#4): handle empty input", "fix #42 parser crash", "feat(#4, #5): a thing"]) {
    assertAccepted(`first line "${line}"`, { refs_issues, commit_message: line });
  }
  for (const text of HARMLESS_TEXTS) assertAccepted(`body "${text}"`, { refs_issues, commit_message: `feat: a thing\n\n${text}` });
  assertAccepted("closes its own issue", { closes_issues: [{ number: 4 }], commit_message: "fix #4 parser crash" });
});
caseEnd();

caseBegin("refs-issue-not-closed-is-accepted", "bin/worker-dispatch/workers/commit-push/pr.js");
test("a payload that closes only other issues still commits, pushes and opens the PR", () => {
  const refs = [{ number: 4 }];
  const ROWS = [
    ...HARMLESS_TEXTS.map((text) => [`template "${text}"`, { refs_issues: refs, pr_body_template: text }]),
    ["same number, other repo closed, bare refs", { closes_issues: [{ number: 4, repo: "x/y" }], refs_issues: refs }],
    ["template closes the same number elsewhere", { refs_issues: [{ number: 4, repo: "o/r" }], pr_body_template: "Closes x/y#4" }],
    ["same number, different repos", { closes_issues: [{ number: 4, repo: "x/y" }], refs_issues: [{ number: 4, repo: "o/r" }] }],
    ["distinct issues", { closes_issues: [{ number: 42 }], refs_issues: refs }],
    ["template closes an issue of closes_issues", { closes_issues: [{ number: 42 }], refs_issues: refs, pr_body_template: "Closes #42" }],
  ];
  for (const [name, over] of ROWS) assertAccepted(name, over);
});
caseEnd();
