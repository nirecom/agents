"use strict";
// Tests: hooks/lib/worktree-copy-report.js, bin/worktree-copy-include.js, bin/worktree-write-notes.js, hooks/lib/worktree-notes.js, bin/worker-dispatch/workers/worktree-copy.js
// Tags: feature-2826, feature-2567, worktree-copy, worktree-notes, worker-dispatch, bounded-output, table-driven, scope:issue-specific, TL2, pwsh-not-required
// #2826: the report the worker reads and hands to the notes CLI in one environment variable stays
// within 64 KiB; totals keep the exact counts, so a shortened list hides no denial or error.
// The worker cases stub only the spawn seam (tests/feature-1643-worker-dispatch-lib/spawn-stub.js).

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const F = require("../lib/worktree-leftover-fixture");

const restore = isolate();
const SB = F.makeBase("f2826rp-");
after(() => {
  restore();
  fs.rmSync(SB, { recursive: true, force: true });
});

const REPORT_LIB = "hooks/lib/worktree-copy-report.js";
const COPY_CLI = F.rel("bin/worktree-copy-include.js");
const NOTES_CLI = F.rel("bin/worktree-write-notes.js");
const HOME = path.join(SB, "home");
const CONF = path.join(SB, "conf");
const PLANS = path.join(SB, "plans");
const WF = path.join(SB, "wf");
for (const d of [HOME, CONF, PLANS, WF]) fs.mkdirSync(d, { recursive: true });
const fwd = (p) => p.replace(/\\/g, "/");

const KIB = 1024;
const LIMIT = 64 * KIB;
const BUDGET = { copied: 32 * KIB, denied: 14 * KIB, errors: 14 * KIB };
const sizeOf = (item) => Buffer.byteLength(JSON.stringify(item)) + 1;
const outputBytes = (report) => Buffer.byteLength(JSON.stringify(report) + "\n");
const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));

function childEnv(extra) {
  const env = Object.assign({}, process.env, {
    HOME, USERPROFILE: HOME, AGENTS_MAIN_ROOT: CONF, WORKFLOW_PLANS_DIR: fwd(PLANS), WORKFLOW_STATE_DIR: fwd(WF),
  }, extra);
  delete env.WORKTREE_BASE_DIR;
  delete env.CLAUDE_CODE_SESSION_ID;
  return env;
}

let shared = null;
function sharedRepo() {
  if (shared) return shared;
  const main = F.makeRepo(path.join(SB, "shared", "main"));
  shared = { main, wt: F.addWorktree(main, path.join(SB, "shared", "linked"), "feature/rp") };
  return shared;
}

// The "Gitignored files copied from main" section the real notes CLI writes for one COPIED_JSON.
function notesSection(copiedJson) {
  const { main, wt } = sharedRepo();
  const notes = path.join(wt, "WORKTREE_NOTES.md");
  fs.rmSync(notes, { force: true });
  const r = F.runNode([NOTES_CLI, fwd(main), fwd(wt), "feature/rp", "", ""], { cwd: main, env: childEnv({ COPIED_JSON: copiedJson }) });
  assert.equal(r.rc, 0, `notes CLI: ${r.err || r.error}`);
  const lines = fs.readFileSync(notes, "utf8").split("\n");
  const from = lines.indexOf("## Gitignored files copied from main");
  return lines.slice(from + 1, lines.indexOf("", from));
}

let dispatchSeq = 0;
function dispatchStubbed(rules) {
  const { main, wt } = sharedRepo();
  const canned = path.join(SB, "canned.json");
  const calls = path.join(SB, "calls.jsonl");
  const payload = path.join(WF, "f2826rp.control", `worker-worktree-copy-${(dispatchSeq += 1)}.json`);
  fs.mkdirSync(path.dirname(payload), { recursive: true });
  fs.writeFileSync(canned, JSON.stringify([...rules, {}]));
  fs.writeFileSync(calls, "");
  fs.writeFileSync(payload, JSON.stringify({ worktree_path: fwd(wt), branch: "feature/rp", artifact_dir: fwd(PLANS) }));
  const env = childEnv({ WD_SPAWN_MODULE: F.rel("bin/worker-dispatch/spawn.js"), WD_CANNED: canned, WD_CALL_LOG: calls });
  const r = F.runNode(["-r", F.rel("tests/feature-1643-worker-dispatch-lib/spawn-stub.js"), F.rel("bin/worker-dispatch.js"),
    "worktree-copy", fwd(main), fwd(payload)], { cwd: main, env });
  const field = (k) => (new RegExp(`^${k}: "?(.*?)"?$`, "m").exec(r.out) || [])[1] || "";
  const artifact = field("artifact_path");
  return {
    status: field("status"), summary: field("summary"), raw: r.out + r.err,
    log: fs.existsSync(artifact) ? fs.readFileSync(artifact, "utf8") : "",
    calls: fs.readFileSync(calls, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)),
  };
}

const dispatchReport = (report) => dispatchStubbed([{ match: "includeFilter", stdout: JSON.stringify(report) }]);

caseBegin("bounded-report-fits-64kib-with-exact-totals", "hooks/lib/worktree-copy-report.js");
test("bounded-report-fits-64kib-with-exact-totals", () => {
  const boundCopyReport = F.need(REPORT_LIB, "boundCopyReport");
  const small = { copied: [".env"], denied: [".env.production"], errors: ["Failed to copy x"] };
  const makers = [
    ["plain", (i) => `dir/sub/file-${i}.env`],
    ["long path", (i) => `${"d".repeat(200)}/${"e".repeat(200)}/${i}`],
    ["multi-byte", (i) => `${"\u8a2d\u5b9a".repeat(30)}/${i}`],
    ["quote and backslash", (i) => `a"b\\c"${i}`],
    ["control characters", (i) => `${"\u0001\n\t".repeat(40)}${i}`],
  ];
  for (const [label, make] of makers) {
    const big = many(5000, make);
    for (const over of [["copied"], ["denied"], ["errors"], ["copied", "denied", "errors"]]) {
      const name = `${label} / ${over.join("+")}`;
      const input = { ...small, skipped: many(7, String), recursionBlocked: 3 };
      for (const k of over) input[k] = big;
      const out = boundCopyReport(input);
      assert.ok(outputBytes(out) <= LIMIT, `${name}: ${outputBytes(out)} bytes`);
      assert.deepEqual(Object.keys(out).sort(), ["copied", "denied", "errors", "recursionBlocked", "totals"], name);
      assert.equal(out.recursionBlocked, 3, name);
      assert.deepEqual(out.totals, {
        copied: input.copied.length, skipped: 7, denied: input.denied.length, errors: input.errors.length,
      }, name);
      for (const k of Object.keys(BUDGET)) {
        if (!over.includes(k)) {
          assert.deepEqual(out[k], small[k], `${name}: ${k} is not pushed out by another section`);
          continue;
        }
        const used = out[k].reduce((n, item) => n + sizeOf(item), 0);
        assert.ok(used <= BUDGET[k], `${name}: ${k} uses ${used}`);
        assert.ok(used > BUDGET[k] - 2 * KIB, `${name}: ${k} fills its budget, used ${used}`);
        if (k !== "errors") assert.deepEqual(out[k], big.slice(0, out[k].length), `${name}: ${k} keeps whole paths in order`);
      }
    }
  }
});
caseEnd();

caseBegin("oversized-path-is-omitted-whole", "hooks/lib/worktree-copy-report.js");
test("oversized-path-is-omitted-whole", () => {
  const boundCopyReport = F.need(REPORT_LIB, "boundCopyReport");
  const huge = "x".repeat(40 * KIB);
  const out = boundCopyReport({ copied: ["a", huge, "b"], skipped: [], denied: [huge, "c"], errors: [], recursionBlocked: 0 });
  assert.deepEqual(out.copied, ["a", "b"], "a later path that fits is still listed");
  assert.deepEqual(out.denied, ["c"]);
  assert.deepEqual(out.totals, { copied: 3, skipped: 0, denied: 2, errors: 0 });
});
caseEnd();

caseBegin("long-error-is-cut-at-300-characters", "hooks/lib/worktree-copy-report.js");
test("long-error-is-cut-at-300-characters", () => {
  const boundCopyReport = F.need(REPORT_LIB, "boundCopyReport");
  const rows = [["x".repeat(300), "x".repeat(300)], ["x".repeat(301), "x".repeat(300) + "\u2026(truncated)"],
    ["\u5931".repeat(5000), "\u5931".repeat(300) + "\u2026(truncated)"], ["\u0001".repeat(9000), "\u0001".repeat(300) + "\u2026(truncated)"]];
  for (const [error, want] of rows) {
    const out = boundCopyReport({ copied: [], skipped: [], denied: [], errors: [error], recursionBlocked: 0 });
    assert.deepEqual(out.errors, [want], `length ${error.length}`);
    assert.equal(out.totals.errors, 1);
  }
});
caseEnd();

caseBegin("report-total-reads-totals-or-list-length", "hooks/lib/worktree-copy-report.js");
test("report-total-reads-totals-or-list-length", () => {
  const reportTotal = F.need(REPORT_LIB, "reportTotal");
  const two = ["a", "b"];
  const rows = [
    ["no totals", { denied: two }, 2],
    ["no list", {}, 0],
    ["totals above the list", { denied: two, totals: { denied: 9 } }, 9],
    ["totals with an empty list", { denied: [], totals: { denied: 3 } }, 3],
    ["totals without a list", { totals: { denied: 3 } }, 3],
    ["totals below the list", { denied: two, totals: { denied: 1 } }, 2],
    ["totals for another key", { denied: two, totals: { copied: 9 } }, 2],
    ["null totals", { denied: two, totals: null }, 2],
    ["negative", { denied: two, totals: { denied: -5 } }, 2],
    ["fraction", { denied: two, totals: { denied: 3.5 } }, 2],
    ["string", { denied: two, totals: { denied: "9" } }, 2],
  ];
  for (const [label, report, want] of rows) assert.equal(reportTotal(report, "denied"), want, label);
});
caseEnd();

caseBegin("bounded-output-flag-selects-the-shape", "bin/worktree-copy-include.js");
test("bounded-output-flag-selects-the-shape", () => {
  const main = F.makeRepo(path.join(SB, "cli", "main"));
  const wt = path.join(SB, "cli", "wt");
  fs.mkdirSync(wt);
  for (const [name, body] of [[".gitignore", "*.env\n"], [".worktreeinclude", "*.env\n!skip.env\n"], [".worktree-copyignore", "deny.env\n"],
    ["a.env", "x"], ["deny.env", "x"], ["skip.env", "x"]]) fs.writeFileSync(path.join(main, name), body);
  const argv = ["--target-main-root", fwd(main), "--worktree-path", fwd(wt)];
  const full = { copied: ["a.env"], skipped: ["skip.env"], denied: ["deny.env"], errors: [], recursionBlocked: 0 };
  const bounded = {
    copied: ["a.env"], denied: ["deny.env"], errors: [], recursionBlocked: 0,
    totals: { copied: 1, skipped: 1, denied: 1, errors: 0 },
  };
  const stdin = JSON.stringify({ targetMainRoot: fwd(main), worktreePath: fwd(wt) });
  const rows = [
    ["argv without the flag", argv, undefined, full],
    ["stdin form", [], stdin, full],
    ["flag last", [...argv, "--bounded-output"], undefined, bounded],
    ["flag first takes no value", ["--bounded-output", ...argv], undefined, bounded],
  ];
  for (const [label, args, input, want] of rows) {
    const r = F.runNode([COPY_CLI, ...args], { cwd: main, env: childEnv(), input });
    assert.equal(r.rc, 0, `${label}: ${r.err}`);
    assert.deepEqual(JSON.parse(r.out), want, label);
  }
});
caseEnd();

caseBegin("worker-judges-by-totals-not-lists", "bin/worker-dispatch/workers/worktree-copy.js");
test("worker-judges-by-totals-not-lists", () => {
  const empty = { copied: [], denied: [], errors: [], recursionBlocked: 0 };
  const zero = { copied: 0, skipped: 0, denied: 0, errors: 0 };
  const rows = [
    ["unlisted denials", { ...empty, totals: { ...zero, denied: 3 } }, "partial", /^0 files copied.*; 3 copy issue\(s\)/, "denied", 3],
    ["unlisted errors", { ...empty, totals: { ...zero, errors: 2 } }, "partial", /^0 files copied.*; 2 copy issue\(s\)/, "errors", 2],
    ["unlisted copies", { ...empty, copied: ["a"], totals: { ...zero, copied: 5 } }, "complete", /^5 files copied; WORKTREE_NOTES\.md written$/, "copied", 4],
  ];
  for (const [label, report, status, summary, section, omitted] of rows) {
    const r = dispatchReport(report);
    assert.equal(r.status, status, `${label}: ${r.raw}`);
    assert.match(r.summary, summary, label);
    assert.ok(r.log.includes(`(+${omitted} more ${section}, not listed)`), `${label}: log names what is not listed:\n${r.log}`);
    assert.equal(r.log.split("not listed)").length - 1, 1, `${label}: only that section is shortened`);
    assert.match(r.log, new RegExp(`^${section}: ${report.totals[section]}$`, "m"), label);
  }
});
caseEnd();

caseBegin("worker-logs-guard-count-without-lowering-status", "bin/worker-dispatch/workers/worktree-copy.js");
test("worker-logs-guard-count-without-lowering-status", () => {
  const base = { copied: [], denied: [], errors: [], totals: { copied: 0, skipped: 6, denied: 0, errors: 0 } };
  for (const [blocked, want] of [[4, 4], [undefined, 0], [-1, 0], ["4", 0]]) {
    const r = dispatchReport({ ...base, recursionBlocked: blocked });
    assert.equal(r.status, "complete", `recursionBlocked=${blocked}: ${r.raw}`);
    assert.match(r.log, new RegExp(`^recursion guard blocked: ${want}$`, "m"), `recursionBlocked=${blocked}`);
    assert.match(r.log, /^skipped: 6$/m);
    const copyCall = r.calls.find((c) => c.script === "includeFilter");
    assert.ok(copyCall.args.includes("--bounded-output"), "the worker asks for the bounded report");
  }
});
caseEnd();

caseBegin("inventory-overrun-names-both-limits", "bin/worker-dispatch/workers/worktree-copy.js");
test("inventory-overrun-names-both-limits", () => {
  const r = dispatchStubbed([{ match: "ls-files", timedOut: true }]);
  assert.equal(r.status, "failed", r.raw);
  assert.match(r.summary, /git ls-files \(ignored\) exceeded its time budget or the 32 MiB output limit/);
});
caseEnd();

caseBegin("notes-without-totals-are-unchanged", "bin/worktree-write-notes.js");
test("notes-without-totals-are-unchanged", () => {
  const rows = [
    [{ copied: [".env", "a/b.env"], skipped: ["s"], denied: [], errors: [] }, ["- .env", "- a/b.env"]],
    [[".env"], ["- .env"]],
    [{ copied: [] }, ["- (none)"]],
    [{ copied: [".env"], totals: { copied: 1 } }, ["- .env"]],
  ];
  for (const [input, want] of rows) assert.deepEqual(notesSection(JSON.stringify(input)), want, JSON.stringify(input));
  assert.deepEqual(notesSection(""), ["- (none)"], "empty COPIED_JSON");
});
caseEnd();

caseBegin("notes-name-the-omitted-count", "hooks/lib/worktree-notes.js");
test("notes-name-the-omitted-count", () => {
  const rows = [
    [{ copied: [".env"], totals: { copied: 5 } }, ["- .env", "- (+4 more copied, not listed)"]],
    [{ copied: [], totals: { copied: 2 } }, ["- (+2 more copied, not listed)"]],
  ];
  for (const [input, want] of rows) assert.deepEqual(notesSection(JSON.stringify(input)), want, JSON.stringify(input));
});
caseEnd();

// Runs on every platform: it is the check that this OS carries such a variable to the child whole.
caseBegin("near-limit-report-reaches-the-notes-cli-whole", "bin/worktree-write-notes.js");
test("near-limit-report-reaches-the-notes-cli-whole", () => {
  const boundCopyReport = F.need(REPORT_LIB, "boundCopyReport");
  const list = many(2000, (i) => `\u8a2d\u5b9a"\u30d5\u30a1\u30a4\u30eb"/\u79d8\u5bc6\u306e\u5024${i}.env`);
  const report = boundCopyReport({
    copied: list, skipped: [], denied: list, errors: list.map((p) => `Failed to copy ${p}`), recursionBlocked: 1,
  });
  const json = JSON.stringify(report);
  const bytes = Buffer.byteLength(json);
  assert.ok(bytes >= 56 * KIB && outputBytes(report) <= LIMIT, `the report must sit near the limit: ${bytes}`);
  for (const k of ["copied", "denied", "errors"]) assert.ok(report[k].length < list.length, `${k} exceeds its budget`);
  const want = report.copied.map((p) => `- ${p}`);
  want.push(`- (+${list.length - report.copied.length} more copied, not listed)`);
  assert.deepEqual(notesSection(json), want);
});
caseEnd();
