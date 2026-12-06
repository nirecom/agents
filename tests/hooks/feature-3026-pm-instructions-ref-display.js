"use strict";
// tests/hooks/feature-3026-pm-instructions-ref-display.js
// Tests: hooks/lib/pm-instructions/render.js, hooks/lib/pm-instructions/role.js
// Tags: TL1, scope:issue-specific, issue-3026, pm-session, dup-group-keep:time-hard-limit
// #3026 decision 1: the PM instructions block shows a home-repo ref as #N (refDisplay with role.home) and another
// repo's ref in full; resolveRole adds home (the owner/repo of the cwd's origin) to its result. The owner-lookup
// child keeps full refs in its argv and in the failure reason (machine use).
// Assumed API: render(role, timing, sections) reads role.home; resolveRole(...) -> {..., home}.
// The owner child is never run: child_process.spawnSync is replaced for process.execPath calls only.
// TL3 gap: the block injected by a live PostCompact / SessionStart hook is not observed here.

const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const P = require("../lib/pm-state-fixture");

const restore = isolate();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pm-instr-ref-"));
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); restore(); });

const HOME = "acme/widgets";
const R = (n, repo) => ({ number: n, repo: repo || HOME });
const SECTIONS = [{ entry: { h2: "PM duties", h3: "Contact" }, body: "fixture body" }];
const render = () => P.load("hooks/lib/pm-instructions/render.js").render;
const role = () => P.load("hooks/lib/pm-instructions/role.js");

// repoWithOrigin(url) -> a fixture repo whose origin is url (no installed hook fires in it).
let n = 0;
function repoWithOrigin(url) {
  const dir = path.join(tmp, `repo-${++n}`);
  gitInit(dir);
  const r = cp.spawnSync("git", ["-C", dir, "remote", "add", "origin", url], { encoding: "utf8", timeout: 30000 });
  if (r.status !== 0) throw new Error(`git remote add: ${r.stderr}`);
  return dir;
}

// withOwnerChild(answer, fn) -> fn's value while spawnSync of process.execPath answers `answer`; calls records argv.
function withOwnerChild(answer, fn) {
  const real = cp.spawnSync;
  const calls = [];
  cp.spawnSync = (cmd, args, opts) => {
    if (cmd !== process.execPath) return real(cmd, args, opts);
    calls.push(args);
    return Object.assign({ status: 0, stdout: "", stderr: "" }, answer);
  };
  try { return { value: fn(), calls }; } finally { cp.spawnSync = real; }
}
const deadline = { sliceMs: () => 2000 };

caseBegin("pm-instructions-render-ref-display", "hooks/lib/pm-instructions/render.js");
test("R1 a pm block lists '#5 other/x#6' under home acme/widgets", () => {
  const out = String(render()({ role: "pm", id: "pm-aaaaaaaaaa", name: "PM-a", issues: [R(5), R(6, "other/x")], home: HOME }, "post-compact", SECTIONS));
  assert.ok(out.includes("assigned issues: #5 other/x#6"), out);
});
test("R2 a workflow block names 'Assigned PM of #5:' and keeps other/x#6 in full", () => {
  const owners = [{ issue: R(5), id: "pm-aaaaaaaaaa", name: "PM-a", session_id: P.uuid(1) }, { issue: R(6, "other/x"), id: "pm-bbbbbbbbbb", name: "PM-b", session_id: P.uuid(2) }];
  const out = String(render()({ role: "workflow", owners, home: HOME }, "post-compact", SECTIONS));
  assert.ok(out.includes("Assigned PM of #5: ") && out.includes("Assigned PM of other/x#6: "), out);
  assert.ok(!out.includes(`${HOME}#5`), out);
});
caseEnd();

caseBegin("pm-instructions-role-home", "hooks/lib/pm-instructions/role.js");
test("H1 resolveRole of a PM session carries home = the owner/repo of the cwd's origin", () => {
  const sid = P.uuid(0x3026a001);
  P.seedPm(sid, P.pm({ id: "pm-hhhhhhhhhh", name: "PM-home", issues: [R(5)] }));
  const cwd = repoWithOrigin("https://github.com/acme/widgets.git");
  const r = role().resolveRole(sid, { issues: [], deadline, reserveMs: 0, cwd });
  assert.strictEqual(r.role, "pm", JSON.stringify(r));
  assert.strictEqual(r.home, HOME, JSON.stringify(r));
});
test("H2 a workflow role carries home too, and the owner child still gets acme/widgets#5 in full", () => {
  const sid = P.uuid(0x3026a002);
  P.seedState(sid);
  const cwd = repoWithOrigin("https://github.com/acme/widgets.git");
  const x = withOwnerChild({ stdout: JSON.stringify({ id: "pm-aaaaaaaaaa", name: "PM-a", session_id: P.uuid(3) }) },
    () => role().resolveRole(sid, { issues: [R(5)], deadline, reserveMs: 0, cwd }));
  assert.strictEqual(x.calls.length, 1, JSON.stringify(x.calls));
  assert.ok(x.calls[0].includes(`${HOME}#5`), JSON.stringify(x.calls[0]));
  assert.strictEqual(x.value.role, "workflow", JSON.stringify(x.value));
  assert.strictEqual(x.value.home, HOME, JSON.stringify(x.value));
});
test("H3 a failed owner lookup keeps the full ref in its reason (machine-facing)", () => {
  const sid = P.uuid(0x3026a003);
  P.seedState(sid);
  const cwd = repoWithOrigin("https://github.com/acme/widgets.git");
  const x = withOwnerChild({ status: 1 }, () => role().resolveRole(sid, { issues: [R(5)], deadline, reserveMs: 0, cwd }));
  assert.strictEqual(x.value.role, null, JSON.stringify(x.value));
  assert.ok(String(x.value.reason).includes(`${HOME}#5`), JSON.stringify(x.value));
});
caseEnd();
