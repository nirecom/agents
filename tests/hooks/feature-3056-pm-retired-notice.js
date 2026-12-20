"use strict";
// Tests: hooks/pm-session/retired-notice.js, hooks/user-prompt-submit-issue-title/title.js
// Tags: TL2, scope:issue-specific, issue-3056, pm-level, pm-session, pm-role, retired-notice, fail-open, peer-probe, issue-3283, own-record
// #3056 p3: a session whose PM moved away (successor_session_id) or ended (archived_at) is told once, on its next prompt,
// that it is no longer that PM; becoming a PM again clears the mark. The notice rides title.respond().context, which the
// UPS hook emits as hookSpecificOutput.additionalContext beside the retired session title.
// TL3 gap: whether a real Claude Code host shows the additionalContext to the model on that turn is not exercised.
// The world (isolated process, pinned state dir, fake gh, home checkout) is tests/hooks/feature-3056-pm-role-name/world.js.

const { caseBegin, caseEnd } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const V = require("./feature-3056-pm-role-name/world");

const { F, W, P, pm, workflow, show } = V;
const { rec, world, patchPm } = F;
const NOTICE = "hooks/pm-session/retired-notice.js";
const RN = () => P.load(NOTICE);
const HOOK = path.join(P.ROOT, "hooks", "user-prompt-submit-issue-title.js");
const ARCHIVED = "2026-12-01T00:00:00.000Z";
const RETIRED_RE = /no longer PM/;
// ctxOf(sid, prompt) -> the context title.respond gives for one prompt of sid ("" when none).
const ctxOf = (sid, prompt) => { const r = V.respond(sid, prompt); assert.ok(!r.block, `accepted: ${show(r)}`); return r.context || ""; };
const noticeLines = (ctx) => String(ctx || "").split("\n").filter((l) => RETIRED_RE.test(l));
// handedOver(name, pml2) -> {sid, name, next}: an active PM whose duties moved to session `next`.
function handedOver(name, pml2) {
  const s = pm(name, pml2);
  const next = W.nextSid();
  patchPm(s.sid, { successor_session_id: next });
  return Object.assign({}, s, { next });
}
// hook(sid, prompt) -> {code, out, json, ctx}: the real UPS hook process, stdin the input, env this process's pins.
// A sid that is no valid session id gets no transcript: the fixture would build a path from it.
function hook(sid, prompt) {
  const valid = /^[0-9a-f-]{36}$/.test(sid);
  const input = valid ? V.input(sid, prompt) : { session_id: sid, hook_event_name: "UserPromptSubmit", prompt, cwd: W.home };
  delete input.__origin;
  const r = cp.spawnSync(process.execPath, [HOOK], { cwd: V.TMP, env: process.env, input: JSON.stringify(input), encoding: "utf8", timeout: 60000 });
  let json = null;
  try { json = JSON.parse(String(r.stdout).trim()); } catch (_) { json = null; }
  const h = (json && json.hookSpecificOutput) || {};
  return { code: r.status, out: String(r.stdout || ""), err: String(r.stderr || ""), json, ctx: typeof h.additionalContext === "string" ? h.additionalContext : "", title: h.sessionTitle };
}
const brief = (r) => `code=${r.code} out=${r.out.slice(0, 400)} err=${r.err.slice(0, 300)}`;

caseBegin("retired-notice-told-once", "hooks/pm-session/retired-notice.js");
test("handed-over PM: the first prompt names the PM and the successor sid; the second prompt gets none", () => world(() => {
  const a = handedOver("PM-a", rec({ "o/x": 1 }));
  const first = RN().contextFor(a.sid);
  assert.strictEqual(typeof first, "string", `a notice on the first prompt: ${show(first)}`);
  assert.match(first, RETIRED_RE, first);
  assert.ok(first.includes("PM-a"), `names the PM: ${first}`);
  assert.ok(first.includes(a.next), `names the successor sid: ${first}`);
  assert.strictEqual(RN().contextFor(a.sid), null, "told once: the second prompt gets none");
}));
test("ended PM (archived_at, no successor): told once, without a successor sid", () => world(() => {
  const a = pm("PM-b");
  patchPm(a.sid, { archived_at: ARCHIVED });
  const first = RN().contextFor(a.sid);
  assert.strictEqual(typeof first, "string", `a notice: ${show(first)}`);
  assert.ok(first.includes("PM-b") && RETIRED_RE.test(first), first);
  assert.match(first, /ended/, first);
  assert.doesNotMatch(first, /took it over/, first);
  assert.strictEqual(RN().contextFor(a.sid), null, "told once");
}));
test("a session that becomes a PM again clears the mark: a later retirement is told again", () => world(() => {
  const a = pm("PM-c", rec({ "o/x": 1 }));
  patchPm(a.sid, { archived_at: ARCHIVED });
  assert.strictEqual(typeof RN().contextFor(a.sid), "string", "the first retirement is told");
  assert.strictEqual(RN().contextFor(a.sid), null, "told once");
  patchPm(a.sid, { archived_at: null });
  assert.strictEqual(RN().contextFor(a.sid), null, "an active PM again gets no notice");
  patchPm(a.sid, { archived_at: ARCHIVED });
  assert.strictEqual(typeof RN().contextFor(a.sid), "string", "the later retirement is told again");
  assert.strictEqual(RN().contextFor(a.sid), null, "and once only");
}));
caseEnd();

caseBegin("retired-notice-none", "hooks/pm-session/retired-notice.js");
test("no notice for a workflow session, an active PML1 and an active PML2, over repeated prompts", () => world(() => {
  const cases = { workflow: workflow(), pml1: pm("PM-d").sid, pml2: pm("PM-e", rec({ "o/x": 1 })).sid };
  assert.strictEqual(V.roleOf(cases.pml2).role, "pml2", "fixture: PM-e is a PML2");
  assert.strictEqual(V.roleOf(cases.pml1).role, "pml1", "fixture: PM-d is a PML1");
  for (const [label, sid] of Object.entries(cases)) {
    for (let i = 0; i < 2; i++) assert.strictEqual(RN().contextFor(sid), null, `${label}, prompt ${i + 1}`);
  }
}));
test("error paths give null: a missing, empty or non-string sid, a sid with no state, an unreadable state file", () => world(() => {
  for (const sid of [undefined, null, "", 42, {}]) assert.strictEqual(RN().contextFor(sid), null, `sid=${show(sid)}`);
  assert.strictEqual(RN().contextFor(W.nextSid()), null, "no state at all");
  const a = pm("PM-f");
  patchPm(a.sid, { archived_at: ARCHIVED });
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${a.sid}.json`), "{not json");
  assert.strictEqual(RN().contextFor(a.sid), null, "unreadable state");
}));
test("an unwritable mark gives no notice (fail-open: the session is never told without its mark)", () => world(() => {
  const a = pm("PM-g");
  patchPm(a.sid, { archived_at: ARCHIVED });
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${a.sid}.control`), "not a dir");
  assert.strictEqual(RN().contextFor(a.sid), null, "control dir is a file");
}));
caseEnd();

caseBegin("retired-notice-respond", "hooks/user-prompt-submit-issue-title/title.js");
test("title.respond joins the notice into context on the first prompt only", () => world(() => {
  const a = handedOver("PM-h", rec({ "o/x": 1 }));
  const first = noticeLines(ctxOf(a.sid, "next"));
  assert.strictEqual(first.length, 1, `one notice line: ${show(first)}`);
  assert.ok(first[0].includes(a.next) && first[0].includes("PM-h"), first[0]);
  assert.deepStrictEqual(noticeLines(ctxOf(a.sid, "again")), [], "the second prompt gets none");
}));
test("title.respond: no notice for a workflow session and active PMs", () => world(() => {
  for (const sid of [workflow(), pm("PM-i").sid, pm("PM-j", rec({ "o/y": 1 })).sid]) assert.deepStrictEqual(noticeLines(ctxOf(sid, "next")), [], sid);
}));
test("hook process: the first prompt emits additionalContext with the notice beside the retired session title; the second none", () => world(() => {
  const a = handedOver("PM-k", rec({ "o/x": 1 }));
  const r = hook(a.sid, "next");
  assert.strictEqual(r.code, 0, brief(r));
  assert.strictEqual(noticeLines(r.ctx).length, 1, `additionalContext carries the notice: ${brief(r)}`);
  assert.ok(r.ctx.includes(a.next), brief(r));
  assert.strictEqual(typeof r.title, "string", `a sessionTitle in the same output: ${brief(r)}`);
  assert.ok(r.title.startsWith("[PML2-retired]") && r.title.includes("PM-k"), `the retired session title: ${r.title}`);
  const again = hook(a.sid, "again");
  assert.strictEqual(again.code, 0, brief(again));
  assert.deepStrictEqual(noticeLines(again.ctx), [], `told once: ${brief(again)}`);
}));
test("hook process: a refused PM command and a peer probe emit no notice and leave the mark for the next prompt", () => world(() => {
  const a = pm("PM-l");
  patchPm(a.sid, { archived_at: ARCHIVED });
  const refused = hook(a.sid, P.wrapped("pm-init", "bad!!name #7003"));
  assert.strictEqual(refused.code, 0, brief(refused));
  assert.strictEqual(refused.json && refused.json.decision, "block", `fixture: the PM command is refused: ${brief(refused)}`);
  assert.doesNotMatch(refused.out, RETIRED_RE, brief(refused));
  const probe = hook(a.sid, P.rawCrossSession(P.load("hooks/lib/peer-address/probe.js").textFor("3056abcdef0123456789")));
  assert.strictEqual(probe.code, 0, brief(probe));
  assert.strictEqual(probe.json && probe.json.decision, "block", `fixture: the probe is answered by a block: ${brief(probe)}`);
  assert.doesNotMatch(probe.out, RETIRED_RE, brief(probe));
  const next = hook(a.sid, "next");
  assert.strictEqual(noticeLines(next.ctx).length, 1, `the mark was not consumed: ${brief(next)}`);
}));
test("hook process: bad sid and unreadable state still exit 0 with no notice", () => world(() => {
  const a = pm("PM-m");
  patchPm(a.sid, { archived_at: ARCHIVED });
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${a.sid}.json`), "{not json");
  for (const sid of [a.sid, "../not-a-sid"]) {
    const r = hook(sid, "next");
    assert.strictEqual(r.code, 0, brief(r));
    assert.doesNotMatch(r.out, RETIRED_RE, brief(r));
  }
}));
caseEnd();

// #3283: with no own record yet, an unwritable own record must not move the shared last_emitted either; otherwise the
// old hook name still shown matches neither record on the next prompt and is taken for the user's name for good.
const OR = require("./feature-3056-pm-level-cost/own-record-cases.js");
const orCtx = { W, P, seed: F.seed, world, patchPm, neutral: V.TMP };
// blockedFirstEmit(H, s, old) -> the first prompt's name with the own-record path held by a directory, which is then removed.
function blockedFirstEmit(H, s, old) {
  H.putShared(s.sid, old);
  H.customTitle(s.sid, old);
  fs.mkdirSync(H.ownPath(s.sid), { recursive: true });
  let first;
  assert.doesNotThrow(() => { first = H.nameNow(s.sid); });
  assert.strictEqual(first, null, "a name was returned though the own record was not written");
  assert.strictEqual(H.RECORD().readRecord(s.sid).last_emitted, old, "the shared last_emitted moved though nothing was emitted");
  fs.rmSync(H.ownPath(s.sid), { recursive: true, force: true });
}

caseBegin("own-record-unwritable-keeps-shared", "hooks/user-prompt-submit-issue-title/title.js");
test("PM without an own record: an unwritable own record leaves the shared name; the next prompt emits the new name", () => world(() => {
  const H = OR.make(orCtx);
  const s = H.pmRoot("PM-ow1", { issues: [{ number: 9981 }] });
  const old = H.nameOf(s.sid);
  H.addIssue(s.sid, { number: 9982 });
  assert.notStrictEqual(H.nameOf(s.sid), old, "fixture: the candidate differs from the old hook name");
  blockedFirstEmit(H, s, old);
  const n = H.nameNow(s.sid);
  assert.strictEqual(n, H.nameOf(s.sid), "the old hook name was taken for the user's: auto-update stopped");
  const o = H.own(s.sid);
  assert.ok(o && o.last_emitted === n, `own record after the retry: ${JSON.stringify(o)}`);
}));
test("retired session without an own record: an unwritable own record leaves the shared name; the next prompt emits the retired name", () => world(() => {
  const H = OR.make(orCtx);
  const s = H.pmRoot("PM-ow2");
  const old = `[PM] PM-ow2: #9983 Old title${P.suffix(s.sid)}`;
  patchPm(s.sid, { archived_at: ARCHIVED });
  assert.strictEqual(V.roleOf(s.sid).role, "retired", "fixture: the session is retired");
  blockedFirstEmit(H, s, old);
  const n = H.nameNow(s.sid);
  const want = V.SN().composeSessionName({ kind: "pm", retired: true, name: "PM-ow2", level: "pml1", refs: [], title: P.readPm(s.sid).objective || null, sessionId: s.sid, home: null });
  assert.strictEqual(n, want, "the old hook name was taken for the user's and given the retired head");
  const o = H.own(s.sid);
  assert.ok(o && o.last_emitted === n && o.retired_done === true, `own record after the retry: ${JSON.stringify(o)}`);
}));
caseEnd();
