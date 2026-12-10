"use strict";
// tests/hooks/feature-3056-pm-level-notice.js
// Tests: bin/lib/pm-notify/pml2-notices.js, hooks/pm-session/promote.js
// Tags: TL2, scope:issue-specific, pm-session, pm-level, pm-notify, issue-3056
// #3056 T11: a promote that strips the removed PM down to PML1 marks its lost notice level:"pml1", and the inbox line
// of such a notice ends with the fixed PML1_NOW sentence; a removed PM that keeps another PML2 repo gets no mark.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "pm-level-notice-"));
const savedCwd = process.cwd();
process.chdir(neutral);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(neutral, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); fs.rmSync(neutral, { recursive: true, force: true }); restore(); });

const F = require(path.join(__dirname, "feature-3056-pm-level", "fixture.js"));
const { P, T, rec, seed, world, promote, ok, notices } = F;
const N = () => P.load("bin/lib/pm-notify/pml2-notices.js");

// The fixed sentence of the plan (Step 5); written here independently of the source.
const PML1_NOW = "PML2 duties no longer apply: you are PML1 now (level=pml1); follow only the PM session duties.";
const lost = (extra) => Object.assign({
  kind: "lost", by_name: "PM-c", by_id: "pm-c0000001", repos: ["o/x"], all: false, at: T(5),
}, extra || {});

caseBegin("pml2-lost-line-pml1", "bin/lib/pm-notify/pml2-notices.js");
test("T11a a lost notice marked level:pml1 renders a line that ends with PML1_NOW", () => {
  const line = N().lineOfPml2(lost({ level: "pml1" }), () => null);
  assert.strictEqual(typeof line, "string", `no line: ${line}`);
  assert.ok(line.includes("pml2-lost"), line);
  assert.ok(line.endsWith(PML1_NOW), line);
});
test("T11b a lost notice without the level mark keeps the line free of PML1_NOW", () => {
  const line = N().lineOfPml2(lost(), () => null);
  assert.strictEqual(typeof line, "string", `no line: ${line}`);
  assert.ok(!line.includes(PML1_NOW), line);
});
caseEnd();

caseBegin("pml2-lost-notice-level", "hooks/pm-session/promote.js");
test("T11c a promote that strips the removed PM of its only PML2 repo marks its notice level:pml1", () => world(() => {
  const a = seed("PM-a", rec({ "o/x": 1 }));
  const c = seed("PM-c");
  ok(promote(c.sid, "--repo x"));
  const [n] = notices(a.sid);
  assert.ok(n, "no lost notice in the removed PM's state");
  assert.strictEqual(n.level, "pml1", JSON.stringify(n));
}));
test("T11d a removed PM that keeps another PML2 repo gets no level:pml1 mark", () => world(() => {
  const a = seed("PM-a", rec({ "o/x": 1, "o/y": 2 }));
  const c = seed("PM-c");
  ok(promote(c.sid, "--repo x"));
  const [n] = notices(a.sid);
  assert.ok(n, "no lost notice in the removed PM's state");
  assert.notStrictEqual(n.level, "pml1", JSON.stringify(n));
}));
caseEnd();
