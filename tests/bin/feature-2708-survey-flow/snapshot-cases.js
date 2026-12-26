"use strict";
// issue-snapshot.js: what is read from GitHub, and what a failed read looks like (#2708).

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const F = require("./fixture");

const SNAPSHOT = "issue-snapshot.js";
const target = { repo: F.REPO };
const at = "2026-01-02T03:04:05Z";
const comment = (body, author = "author-b") => ({ author, body, createdAt: at });

async function listsEveryOpenIssue() {
  const { fetchAllOpen } = F.load(SNAPSHOT);
  const issues = {};
  for (let n = 1; n <= 1010; n++) issues[n] = F.issue(n, { state: n % 200 === 0 ? "CLOSED" : "OPEN" });
  const prs = Object.fromEntries([1500, 1501, 3000].map((n) => [n, { title: "PR", body: "", state: "OPEN", createdAt: at }]));
  issues[2000] = F.issue(2000, { body: "" });
  const io = F.unitIo({ issues, prs });
  const got = await fetchAllOpen(target, io);
  assert.equal(got.ok, true, io.why());
  const want = Object.keys(issues).map(Number).filter((n) => issues[n].state === "OPEN").sort((a, b) => a - b);
  assert.ok(want.length > 1000, "the list is longer than one gh issue list call can return");
  assert.deepEqual(got.issues.map((i) => i.number), want, "every open issue in ascending order, without a pull request");
  assert.equal(got.issues[got.issues.length - 1].body, "", "an empty body is a string");
}

async function listFailureIsNotAShortList() {
  const { fetchAllOpen } = F.load(SNAPSHOT);
  const firstPage = JSON.stringify([{ number: 1, title: "Issue 1", body: "b", state: "open", labels: [], created_at: at }]);
  for (const [name, stdout] of [["no output", ""], ["the first page only", firstPage]]) {
    const io = F.unitIo({ issues: { 1: F.issue(1) }, fail: [{ match: "issues", stdout }] });
    const got = await fetchAllOpen(target, io);
    assert.equal(got.ok, false, `${name}: ${io.why()}`);
    assert.ok(typeof got.reason === "string" && got.reason !== "", `${name}: the failure has a reason`);
  }
}

async function readsAllComments() {
  const { fetchIssues } = F.load(SNAPSHOT);
  const comments = Array.from({ length: 130 }, (_, i) => comment(`comment ${i + 1}`));
  const one = { title: "Title", body: "Body", state: "CLOSED", labels: ["b", "a"], comments, createdAt: at };
  const io = F.unitIo({ issues: { 5: one, 6: F.issue(6) } });
  const got = await fetchIssues([5, 6, 7], target, io);
  assert.deepEqual([...got.keys()].sort(), [5, 6, 7]);
  assert.equal(got.get(5).ok, true, io.why());
  assert.deepEqual({ ...got.get(5).issue, labels: [...got.get(5).issue.labels].sort() }, { number: 5, ...one, labels: ["a", "b"] });
  assert.equal(got.get(6).ok, true, "the others are still read");
  assert.equal(got.get(7).ok, false, "an issue that does not exist");
  assert.notEqual(got.get(7).reason, "");
}

async function issueFailureIsReported() {
  const { fetchIssues } = F.load(SNAPSHOT);
  const down = await fetchIssues([5, 6], target, F.unitIo({ issues: { 5: F.issue(5), 6: F.issue(6) }, fail: [{ match: "." }] }));
  for (const n of [5, 6]) assert.deepEqual([down.get(n).ok, down.get(n).reason !== ""], [false, true], `#${n}: GitHub does not answer`);
  const comments = [comment("one"), comment("two")];
  const part = await fetchIssues([5], target, F.unitIo({ issues: { 5: F.issue(5, { comments }) }, fail: [{ match: "issues/5/comments" }] }));
  assert.ok(!part.get(5).ok || part.get(5).issue.comments.length === 2, "an issue without its comments never reads as complete");
}

const base = { number: 1, title: "Title", body: "Body", state: "OPEN", labels: ["a", "b"], comments: [comment("one"), comment("two")], createdAt: at };
const FINGERPRINTS = [
  { name: "the order of the labels", over: { labels: ["b", "a"] }, same: true },
  { name: "the creation date", over: { createdAt: "2026-05-05T00:00:00Z" }, same: true },
  { name: "the title", over: { title: "Title." }, same: false },
  { name: "the body", over: { body: "Body." }, same: false },
  { name: "the state", over: { state: "CLOSED" }, same: false },
  { name: "a new comment", over: { comments: [...base.comments, comment("three")] }, same: false },
  { name: "an edited comment", over: { comments: [comment("one"), comment("two, edited")] }, same: false },
  { name: "a new label", over: { labels: ["a", "b", "c"] }, same: false },
  { name: "a removed label", over: { labels: ["a"] }, same: false },
  { name: "text moved from the title to the body", over: { title: "Titl", body: "eBody" }, same: false },
  { name: "two comments joined into one", over: { comments: [comment("one\ntwo")] }, same: false },
];
function fingerprints() {
  const { fingerprintIssue } = F.load(SNAPSHOT);
  const input = structuredClone(base);
  const print = fingerprintIssue(input);
  assert.match(print, /^[0-9a-f]{64}$/);
  assert.deepEqual(input, base, "the issue itself is not changed");
  for (const { name, over, same } of FINGERPRINTS) assert.equal(fingerprintIssue({ ...base, ...over }) === print, same, name);
}

const USER_BLOCKS = [
  { name: "none", body: "text", comments: ["text"], want: false },
  { name: "in the body", body: "a\n<user>\nmine\n</user>", comments: [], want: true },
  { name: "in a comment", body: "text", comments: ["text", "<user>mine</user>"], want: true },
  { name: "with an attribute, in capitals", body: "<USER name=\"x\">mine</USER>", comments: [], want: true },
  { name: "not closed", body: "<user>\nmine", comments: [], want: true },
  { name: "only the word", body: "the user and <username>", comments: ["</user>"], want: false },
];
function userBlocks() {
  const { issueHasUserBlock } = F.load(SNAPSHOT);
  for (const { name, body, comments, want } of USER_BLOCKS) {
    assert.equal(issueHasUserBlock({ ...base, body, comments: comments.map((c) => comment(c)) }), want, name);
  }
}

const CHILDREN = [
  { exit: 0, want: "all-closed" }, { exit: 1, want: "open" }, { exit: 2, want: "none" }, { exit: 3, want: "failed" },
  { exit: 124, want: "failed" }, { exit: null, want: "failed" },
];
async function children() {
  const { childrenState } = F.load(SNAPSHOT);
  for (const { exit, want } of CHILDREN) {
    const asked = [];
    const io = F.unitIo({}, { bash: (args) => { asked.push(args.join(" ")); return { status: exit }; } });
    assert.equal(await childrenState(5, target, io), want, `exit ${exit}`);
    assert.equal(asked.length, 1, `exit ${exit}: asked once`);
    assert.match(asked[0], /parent-all-closed-check\.sh.* 5$/, `exit ${exit}: the shared script decides`);
  }
}

async function parents() {
  const { fetchParents } = F.load(SNAPSHOT);
  const issues = {
    1: F.issue(1, { parent: 11 }), 2: F.issue(2), 3: F.issue(3, { parent: 13 }), 4: F.issue(4, { parent: 14 }), 5: F.issue(5, { parent: 15 }),
    11: F.issue(11), 13: F.issue(13, { labels: ["meta"] }), 14: F.issue(14, { body: "<user>mine</user>" }), 15: F.issue(15, { comments: [comment("<user>mine</user>")] }),
  };
  const cases = [
    { name: "an ordinary parent", n: 1, want: { ok: true, parent: 11, update: true, reason: "" } },
    { name: "no parent", n: 2, want: { ok: true, parent: null, update: false, reason: "none" } },
    { name: "a meta parent", n: 3, want: { ok: true, parent: 13, update: false, reason: "meta" } },
    { name: "a user block in the body of the parent", n: 4, want: { ok: true, parent: 14, update: false, reason: "user-block" } },
    { name: "a user block in a comment of the parent", n: 5, want: { ok: true, parent: 15, update: false, reason: "user-block" } },
  ];
  const io = F.unitIo({ issues });
  const got = await fetchParents([1, 2, 3, 4, 5, 999], target, io);
  for (const { name, n, want } of cases) assert.deepEqual(got.get(n), want, `${name}\n${io.why()}`);
  assert.deepEqual([got.get(999).ok, got.get(999).update, got.get(999).reason], [false, false, "fetch-failed"], "an unread issue is not one without a parent");
  assert.equal(io.seen.filter((c) => c.cmd === "gh").length, 1, "all parents come from one query");
  const down = await fetchParents([1, 2], target, F.unitIo({ issues, fail: [{ match: "." }] }));
  for (const n of [1, 2]) assert.deepEqual([down.get(n).ok, down.get(n).update, down.get(n).reason], [false, false, "fetch-failed"], `#${n}: GitHub does not answer`);
}

const cli = F.scenario(async () => {
  const script = F.modulePath(SNAPSHOT);
  const w = F.world({ issues: { 3: F.issue(3, { labels: ["a"] }), 1: F.issue(1), 2: F.issue(2, { state: "CLOSED" }) }, prs: { 9: { title: "PR", body: "", state: "OPEN", createdAt: at } } });
  const out = F.slash(path.join(w.dir, "all.json"));
  const run = (...args) => F.exec(w, process.execPath, [script, ...args]);
  const good = await run("--repo", F.REPO, "--out", out);
  const band = await F.exec(w, "bash", [F.slash(path.join(F.ROOT, "bin", "sweep-issues", "list-band.sh")), "--repo", F.REPO, "--snapshot-in", out]);
  w.data.fail = [{ match: "." }];
  w.save();
  const lost = F.slash(path.join(w.dir, "lost.json"));
  return { out, good, band, lost, bad: await run("--repo", F.REPO, "--out", lost), usage: await run("--repo", F.REPO) };
});
async function snapshotFile() {
  const { out, good, band, lost, bad, usage } = await cli();
  assert.equal(good.status, 0, good.stderr);
  const rows = F.readJson(out);
  assert.deepEqual(rows.map((r) => r.number), [1, 3]);
  for (const key of ["title", "body", "labels", "createdAt"]) assert.ok(rows.every((r) => key in r), `the rows carry ${key}`);
  assert.deepEqual(JSON.parse(band.stdout).map((r) => r.number), [1, 3], `list-band.sh reads the file: ${band.stderr}`);
  assert.deepEqual([bad.status, fs.existsSync(lost)], [1, false], "a failed read leaves no file to take for the list");
  assert.equal(usage.status, 2, "no --out");
}

module.exports = { listsEveryOpenIssue, listFailureIsNotAShortList, readsAllComments, issueFailureIsReported, fingerprints, userBlocks, children, parents, snapshotFile };
