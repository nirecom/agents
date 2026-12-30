"use strict";
// Role cases of tests/hooks/feature-3019-pm-instructions.js (#3019, #2942, #3205): who gets which bundle — the PM
// role from PM state, the workflow role from the PM states holding the issue or its nearest held ancestor. No
// case markers (the dispatcher owns them).
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const W8 = require("./world");

const { P, MD_ENV, CONTRACT, BUNDLE, mark, fixtureMd, makeWorld, brief, firstLine } = W8;
// #3056: a PM header carries its level; a PM with no PML2 record is pml1.
const H_PM = "[pm-instructions role=pm level=pml1 timing=session-start]";
const H_WF = "[pm-instructions role=workflow timing=session-start]";
const LOOKUP = "bin/pm-state\" owner --issue <N>` and use the session_id it prints now";
const has = (r, s) => assert.ok(String(r.value).includes(s), `missing ${JSON.stringify(s)}: ${brief(r)}`);
const lacks = (r, s) => assert.ok(!String(r.value).includes(s), `unexpected ${JSON.stringify(s)}: ${brief(r)}`);
const none = (r) => assert.strictEqual(r.value, null, brief(r));
const only = (r, want) => {
  for (const c of CONTRACT) (want.includes(c) ? has : lacks)(r, mark(c));
  lacks(r, "BODY-in-a-comment");
};

// pmRole: an active PM -> the PM bundle with its name, id and issues; archived or unmarked -> nothing.
function pmRole(S) {
  const w = makeWorld(S, "pm-role");
  const md = { [MD_ENV]: S.md("pm-role", fixtureMd()) };
  const active = P.uuid(0x30190101);
  const archived = P.uuid(0x30190102);
  const plain = P.uuid(0x30190103);
  w.pm(active, P.pm({ id: "pm-roleaaaaaa", name: "PM-roleA", issues: [4101, { number: 4102, repo: "x/y" }] }));
  w.pm(archived, P.pm({ id: "pm-rolezzzzzz", name: "PM-roleZ", issues: [4103], archived_at: "2026-11-02T00:00:00.000Z" }));
  w.plain(plain);
  test("role-pm: an active PM gets the PM session bundle under the role=pm header", () => {
    const r = w.probe({ sid: active }, md);
    assert.strictEqual(firstLine(r.value), H_PM, brief(r));
    only(r, BUNDLE.pm);
  });
  test("role-pm: the PM block names its PM name and every assigned issue", () => {
    const r = w.probe({ sid: active }, md);
    for (const s of ["PM-roleA", "#4101", "x/y#4102"]) has(r, s);
    assert.strictEqual(r.calls, 0, brief(r));
  });
  test("role-pm: an archived PM (pm mark, archived_at set) gets nothing", () => none(w.probe({ sid: archived }, md)));
  test("role-pm: a session without a PM mark and without issues gets nothing", () => none(w.probe({ sid: plain }, md)));
  test("role-pm: a session with no state file at all gets nothing (fail-open, no throw)", () => none(w.probe({ sid: P.uuid(0x30190104) }, md)));
}

// workflowDirect: an active PM's state lists the session's own issue -> the workflow bundle.
function workflowDirect(S) {
  const w = makeWorld(S, "wf-direct");
  const md = { [MD_ENV]: S.md("wf-direct", fixtureMd()) };
  const pmSid = P.uuid(0x30190201);
  const wf = P.uuid(0x30190202);
  const bare = P.uuid(0x30190203);
  w.pm(pmSid, P.pm({ id: "pm-diraaaaaaa", name: "PM-dirA", issues: [4201] }));
  w.plain(wf);
  w.intent(wf, ["#4201"]);
  w.plain(bare);
  test("role-workflow: intent ## Issues held by an active PM -> the workflow bundle under the role=workflow header", () => {
    const r = w.probe({ sid: wf, deadline: "hook" }, md);
    assert.strictEqual(firstLine(r.value), H_WF, brief(r));
    only(r, BUNDLE.workflow);
    assert.strictEqual(r.err.trim(), "", brief(r));
  });
  test("role-workflow: the block names the PM name and its PM id via bin/pm-state owner; a direct hold reads no forge", () => {
    const r = w.probe({ sid: wf, deadline: "hook" }, md);
    has(r, "PM-dirA");
    has(r, "pm-diraaaaaaa");
    assert.strictEqual(r.calls, 0, `a directly held issue read the forge: ${brief(r)}`);
  });
  // A PM hand-over changes the PM's session id while the workflow session keeps its injected context (#3229).
  test("role-workflow: the block carries no PM session id, only the step to look it up at each contact", () => {
    const r = w.probe({ sid: wf, deadline: "hook" }, md);
    lacks(r, pmSid);
    lacks(r, pmSid.slice(0, 8));
    has(r, LOOKUP);
  });
  test("role-workflow: explicit issues replace the intent lookup (a session without an intent resolves too)", () => {
    const r = w.probe({ sid: bare, issues: [{ number: 4201 }], deadline: "hook" }, md);
    assert.strictEqual(firstLine(r.value), H_WF, brief(r));
    has(r, "PM-dirA");
    lacks(r, pmSid);
  });
  test("role-workflow: explicit empty issues -> nothing (the startup case)", () => none(w.probe({ sid: bare, issues: [], deadline: "hook" }, md)));
}

// failLine(r) -> asserts exactly one stderr line, the inject.js fail-open reason of a failed owner lookup.
const failLine = (r) => {
  const lines = String(r.err).split(/\r?\n/).filter(Boolean);
  assert.strictEqual(lines.length, 1, `stderr lines: ${JSON.stringify(r.err)}`);
  assert.ok(lines[0].startsWith("pm-instructions: owner lookup failed"), `stderr: ${JSON.stringify(r.err)}`);
  return lines[0];
};

// stateDecides: the PM states alone decide the owner (#2942, #3205). The former local tie-break by assigned_at
// is gone — two active PMs listing one issue is undecidable (bin/pm-state owner refuses), not a race won by
// the earlier one; a PM whose list lacks the issue is never its owner.
function stateDecides(S) {
  const w = makeWorld(S, "state-decides");
  const md = { [MD_ENV]: S.md("state-decides", fixtureMd()) };
  const held = (id, name, n, at) => P.pm({ id, name, issues: [n], current_since: at, assignment_log: [{ at, op: "init", issues: [{ number: n }], reason: "fixture" }] });
  const listed = P.uuid(0x30190309);
  w.pm(P.uuid(0x3019030a), held("pm-lateaaaaaa", "PM-late", 4301, "2026-11-06T00:00:00.000Z"));
  w.pm(P.uuid(0x3019030b), held("pm-earlyaaaaa", "PM-early", 4301, "2026-11-02T00:00:00.000Z"));
  w.pm(P.uuid(0x30190308), P.pm({ id: "pm-unlistedaa", name: "PM-unlisted", issues: [] }));
  w.pm(listed, P.pm({ id: "pm-listedaaaa", name: "PM-listed", issues: [4303] }));
  w.setMap({ "o/r#4302": { parent: null } });
  const probe = (n) => w.probe({ sid: P.uuid(0x30190399), issues: [{ number: n }], deadline: "hook" }, md);
  test("role-workflow-state: two active PMs list the issue -> bin/pm-state owner refuses (several PMs), no injection, one owner-lookup-failed line", () => {
    assert.throws(() => w.pmState(["owner", "--issue", "#4301"]), /several PMs/);
    const r = probe(4301);
    none(r);
    assert.match(failLine(r), /#4301/);
  });
  test("role-workflow-state: no PM lists the issue or an ancestor (a PM with an empty list exists) -> no injection, no stderr line", () => {
    const r = probe(4302);
    none(r);
    assert.strictEqual(r.err.trim(), "", brief(r));
  });
  test("role-workflow-state: an active PM's state lists the issue -> that PM is injected without a forge read", () => {
    const r = probe(4303);
    has(r, "PM-listed");
    has(r, "pm-listedaaaa");
    lacks(r, listed);
    assert.strictEqual(r.calls, 0, brief(r));
  });
}

// metaRouted: no PM holds the child but one holds its meta parent -> the ancestor's PM, read by one
// bin/pm-state owner spawn inside the deadline slice; every failed lookup is one stderr reason line.
function metaRouted(S) {
  const w = makeWorld(S, "meta");
  const md = { [MD_ENV]: S.md("meta", fixtureMd()) };
  const pmSid = P.uuid(0x30190401);
  const wf = P.uuid(0x30190402);
  const failing = P.uuid(0x30190403);
  w.pm(pmSid, P.pm({ id: "pm-metaaaaaaa", name: "PM-meta", issues: [4400] }));
  w.plain(wf);
  w.intent(wf, ["#4401"]);
  w.plain(failing);
  w.intent(failing, ["#4409"]);
  w.setMap({
    "o/r#4400": { parent: null, labels: ["meta"] }, "o/r#4401": { parent: { number: 4400, repo: "o/r" } },
    "o/r#4409": { fail: true },
  });
  test("role-meta: a child of a meta held by an active PM resolves through the ancestor chain and is injected", () => {
    const r = w.probe({ sid: wf, deadline: "hook" }, md);
    assert.strictEqual(firstLine(r.value), H_WF, brief(r));
    has(r, "PM-meta");
    has(r, "pm-metaaaaaaa");
    lacks(r, pmSid);
    has(r, LOOKUP);
    assert.ok(r.calls >= 1, `fake gh was never called: ${brief(r)}`);
  });
  test("role-meta: a deadline whose slice is 0 -> no spawn, no injection, one owner-lookup-failed line (fail-open)", () => {
    const r = w.probe({ sid: wf, deadline: "zero" }, md);
    none(r);
    assert.strictEqual(r.calls, 0, brief(r));
    failLine(r);
  });
  test("role-meta: a slow forge -> the owner lookup times out inside the hook budget, no injection, one owner-lookup-failed line", () => {
    const r = w.probe({ sid: wf, deadline: "hook" }, Object.assign({ PM_FAKE_GH_SLEEP_MS: 8000 }, md));
    none(r);
    assert.ok(r.innerMs < 7000, `the lookup took ${r.innerMs} ms against a 1500 ms slice`);
    assert.match(failLine(r), /#4401 timeout/);
  });
  test("role-meta: the forge read fails (bin/pm-state owner exits non-zero) -> no injection, one owner-lookup-failed line", () => {
    const r = w.probe({ sid: failing, deadline: "hook" }, md);
    none(r);
    assert.match(failLine(r), /#4409 exit 1/);
  });
  // A PM state file that does not parse makes every owner undecidable (pm-state-unreadable), never "no owner".
  const w3 = makeWorld(S, "meta-unreadable");
  const stranger = P.uuid(0x30190406);
  w3.pm(P.uuid(0x30190407), P.pm({ id: "pm-strangeraa", name: "PM-stranger", issues: [4407] }));
  fs.writeFileSync(path.join(w3.state, `${P.uuid(0x30190408)}.json`), "{ not json");
  w3.plain(stranger);
  w3.intent(stranger, ["#4408"]);
  w3.setMap({ "o/r#4408": { parent: null } });
  test("role-meta: a PM state file that does not parse (pm-state-unreadable) -> no injection, one owner-lookup-failed line", () => {
    const r = w3.probe({ sid: stranger, deadline: "hook" }, md);
    none(r);
    assert.match(failLine(r), /#4408/);
  });
  const w2 = makeWorld(S, "meta-none");
  const wf2 = P.uuid(0x30190404);
  w2.pm(P.uuid(0x30190405), P.pm({ id: "pm-goneaaaaaa", name: "PM-gone", issues: [4400], archived_at: "2026-11-02T00:00:00.000Z" }));
  w2.plain(wf2);
  w2.intent(wf2, ["#4401"]);
  w2.setMap({ "o/r#4400": { parent: null, labels: ["meta"] }, "o/r#4401": { parent: { number: 4400, repo: "o/r" } } });
  test("role-meta: only an ended (archived) PM holds the meta -> no owner: no injection, no stderr line", () => {
    const r = w2.probe({ sid: wf2, deadline: "hook" }, md);
    none(r);
    assert.strictEqual(r.err.trim(), "", brief(r));
  });
}

// peerOnly: a recorded role=pm peer-msg header is a self-claim and never decides the role.
function peerOnly(S) {
  const w = makeWorld(S, "peer");
  const md = { [MD_ENV]: S.md("peer", fixtureMd()) };
  const wf = P.uuid(0x30190501);
  const peer = P.uuid(0x30190502);
  w.pm(P.uuid(0x30190503), P.pm({ id: "pm-otheraaaaa", name: "PM-other", issues: [4599] }));
  w.plain(peer);
  w.plain(wf);
  w.intent(wf, ["#4501"]);
  w.progress(wf, `[peer-msg v1] from-session=${peer} msg-id=00000000-0000-4000-8000-000000004501 reply-to=${peer} reply-kind=session-id role=pm pm-issues=#4501`);
  w.setMap({ "o/r#4501": { parent: null } });
  test("role-peer: only a recorded role=pm header and no PM holding the issue -> nothing", () => {
    const r = w.probe({ sid: wf, deadline: "hook" }, md);
    none(r);
  });
}

// constOf(file, re) -> the number a source constant is set to; throws when the pattern no longer matches.
function constOf(file, re) {
  const m = re.exec(fs.readFileSync(path.join(W8.ROOT, "hooks", ...file), "utf8"));
  if (!m) throw new Error(`${file.join("/")}: ${re} not found`);
  return Number(m[1]);
}

// hookSlowForge: the real hooks against a forge slower than the hook budget stay inside that budget and
// leave the meta-routed owner out while the session-id line survives.
function hookSlowForge(S) {
  const w = makeWorld(S, "hook-slow");
  const md = { [MD_ENV]: S.md("hook-slow", fixtureMd()) };
  const wf = P.uuid(0x30190c01);
  w.pm(P.uuid(0x30190c02), P.pm({ id: "pm-slowaaaaaa", name: "PM-slow", issues: [4410] }));
  w.plain(wf);
  w.intent(wf, ["#4411"]);
  w.setMap({ "o/r#4410": { parent: null, labels: ["meta"] }, "o/r#4411": { parent: { number: 4410, repo: "o/r" } } });
  // The deadline is anchored at the hook's process start and already keeps a safety margin back, and the
  // owner spawn takes its kill margin out of its slice, so a correct hook exits before the budget. Allow one
  // TREE_KILL_MARGIN_MS on top for what the child clock cannot see: process creation and pipe teardown.
  const killMargin = constOf(["lib", "pm-instructions", "role.js"], /const TREE_KILL_MARGIN_MS = (\d+);/);
  // #3380: the owner lookup runs in the second SessionStart hook, the session-id line comes from the first.
  const timeoutRe = /const HOOK_TIMEOUT_MS = (\d+);/;
  const rows = [
    ["session-start.js", "SessionStart", timeoutRe, true],
    ["session-start-followup.js", "SessionStart", timeoutRe, false],
    ["post-compact.js", "PostCompact", /createDeadline\(\{ hookTimeoutMs: (\d+) \}\)/, true],
  ];
  for (const [file, event, re, announces] of rows) {
    test(`role-hook-slow-forge ${file}: elapsed within its budget + ${killMargin} ms, no owner block${announces ? ", session-id line kept" : ""}`, () => {
      const budget = constOf([file], re);
      const sleep = budget * 2;
      const r = w.hook(file, wf, event, Object.assign({ PM_FAKE_GH_SLEEP_MS: sleep }, md));
      const ctxBrief = `code=${r.code} ms=${r.ms} ctx=${JSON.stringify(r.ctx.slice(-600))} err=${JSON.stringify(r.err.slice(0, 300))}`;
      assert.strictEqual(r.code, 0, ctxBrief);
      assert.ok(r.ms < budget + killMargin, `the hook took ${r.ms} ms: ${ctxBrief}`);
      if (announces) assert.ok(r.ctx.includes(`Current workflow session_id: ${wf}`), ctxBrief);
      assert.ok(!r.ctx.includes("[pm-instructions") && !r.ctx.includes("PM-slow"), ctxBrief);
    });
  }
}

module.exports = { pmRole, workflowDirect, stateDecides, metaRouted, peerOnly, hookSlowForge };
