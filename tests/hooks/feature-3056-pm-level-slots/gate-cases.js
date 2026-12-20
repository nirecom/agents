"use strict";
// Gate and drain cases of tests/hooks/feature-3056-pm-level-slots.js (#3056 p3 S1-4, S1-6, S6). The dispatcher wraps each
// exported function in caseBegin / caseEnd. The gate is tested black-box through the slot process (detail table).
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const V = require("./world");

const { P, PART_HEAD_RE, PARTS_NOTICE_RE } = V;
const silent = (r, label) => { assert.strictEqual(r.code, 0, `${label}: ${V.brief(r)}`); assert.strictEqual(r.out.trim(), "", `${label}: the slot must print nothing: ${V.brief(r)}`); };
const part1 = (r, label) => { assert.strictEqual(r.code, 0, `${label}: ${V.brief(r)}`); const h = V.headOf(r.ctx); assert.ok(h && h[1] === "1", `${label}: slot 1 prints part 1: ${V.brief(r)}`); return h; };
// probePrompt() -> a cross-session message carrying probe.MARK and a nonce (the probe module's own text when it has one).
function probePrompt() {
  const pr = V.mod("hooks/lib/peer-address/probe.js");
  const nonce = "3056abcdef0123456789";
  const text = typeof pr.textFor === "function" ? pr.textFor(nonce) : `${pr.MARK} ${nonce}`;
  // A probe is the whole wrapper body: SendMessage sends it raw, so it carries no peer-msg header line.
  const prompt = P.rawCrossSession(text);
  assert.strictEqual(pr.isProbe(prompt), true, `fixture: the probe module must judge this prompt a probe: ${prompt}`);
  return prompt;
}

// /pm-promote --all: no home origin needed (promote.js resolves the home only for a bare /pm-promote).
const PROMOTE = P.wrapped("pm-promote", "--all");
// reinjectAll(sid, n) -> the additionalContext of n PostToolUse reinject runs of sid.
const reinjectAll = (sid, n) => Array.from({ length: n }, () => V.run("conv-lang-reinject.js", [], V.ev(sid, "PostToolUse", { tool_name: "Bash" })).ctx);
const partsIn = (ctxs) => ctxs.flatMap((c) => c.split("\n").filter((l) => PART_HEAD_RE.test(l)));
// drainedHeads(sid, runs) -> [k, n, set] of every part head the drain delivered over `runs` PostToolUse runs, in order.
const drainedHeads = (sid, runs) => partsIn(reinjectAll(sid, runs)).map((l) => { const h = l.match(PART_HEAD_RE); return [Number(h[1]), Number(h[2]), h[3]]; });
// expectHeads(m) -> [k, n, set] for k = 1..n of a parts notice match m.
const expectHeads = (m) => Array.from({ length: Number(m[1]) }, (_, i) => [i + 1, Number(m[1]), m[2]]);
// promotePart0(sid) -> the parts notice match of part 0 the title hook prints for a typed /pm-promote --all.
function promotePart0(sid) {
  const r = V.run("user-prompt-submit-issue-title.js", [], V.ups(sid, PROMOTE));
  assert.strictEqual(r.code, 0, V.brief(r));
  const m = r.ctx.match(PARTS_NOTICE_RE);
  assert.ok(m, `/pm-promote prints part 0 with the parts notice: ${V.brief(r)} tail=${JSON.stringify(r.ctx.slice(-300))}`);
  return m;
}

function gates() {
  test("SessionStart: no state, a workflow session and an archived PM get no parts", () => {
    silent(V.slot(1, V.ev(V.bareSid(), "SessionStart")), "no state");
    silent(V.slot(1, V.ev(V.plainSid(), "SessionStart")), "workflow session");
    silent(V.slot(1, V.ev(V.pmSid({ archived: true }), "SessionStart")), "archived PM");
  });
  test("SessionStart(resume / compact): a PM with successor_session_id (handed over) gets no part; the same PM without it does (control)", () => {
    for (const source of ["resume", "compact"]) {
      for (const level of [undefined, "pml2"]) {
        const label = `${source}, ${level || "pml1"}`;
        silent(V.slot(1, V.ev(V.pmSid({ level, successor: V.bareSid() }), "SessionStart", { source })), `handed over, ${label}`);
        const h = part1(V.slot(1, V.ev(V.pmSid({ level }), "SessionStart", { source })), `control, ${label}`);
        assert.ok(h, label);
      }
    }
  });
  test("UPS: a prompt that is no PM delivery (plain text, /pm-demote, /pm-add, /pm-remove, /wf-init) gets no parts", () => {
    const sid = V.pmSid();
    silent(V.slot(1, V.ups(sid, "hello")), "plain prompt");
    for (const [name, args] of [["pm-demote", ""], ["pm-add", "#7001"], ["pm-remove", "#7001"], ["workflow-init", ""]]) silent(V.slot(1, V.ups(sid, P.wrapped(name, args))), `/${name}`);
  });
  test("UPS typed /pm-init gets the parts from the prompt alone (no state read); a session with no state included", () => {
    part1(V.slot(1, V.ups(V.bareSid(), P.wrapped("pm-init", "PM-slotinit #7002"))), "/pm-init, no state");
  });
  test("UPS rejected /pm-init: the slot still prints the parts, the title hook prints no part 0, the head marks the part invalid alone", () => {
    const sid = V.bareSid();
    const input = V.ups(sid, P.wrapped("pm-init", "bad!!name #7003"));
    const h = part1(V.slot(1, input), "rejected /pm-init");
    const title = V.run("user-prompt-submit-issue-title.js", [], input);
    assert.strictEqual(title.code, 0, V.brief(title));
    assert.ok(!PARTS_NOTICE_RE.test(title.ctx), `a refused /pm-init has no part 0: ${V.brief(title)}`);
    assert.ok(/usage: \/pm-init/.test(title.out), `fixture: the writer refused the name: ${V.brief(title)}`);
    assert.ok(h.input.includes("part 0"), `the head says the part is valid only with part 0 of set=${h[3]}`);
  });
  test("UPS typed /pm-promote is no slot event (detail row 6): no slot prints; the drain delivers parts 1..n in order, none missing", () => {
    for (const sid of [V.plainSid(), V.pmSid({ archived: true })]) V.allSlots(V.ups(sid, PROMOTE)).forEach((r, i) => silent(r, `/pm-promote, slot ${i + 1}, no active PM`));
    const sid = V.pmSid();
    const input = V.ups(sid, PROMOTE);
    V.allSlots(input).forEach((r, i) => silent(r, `/pm-promote, slot ${i + 1}, active PM`));
    const m = promotePart0(sid);
    assert.deepStrictEqual(drainedHeads(sid, Number(m[1]) + 2), expectHeads(m), "the drain delivers parts 1..n of the promote's set once each, in order");
  });
  test("UPS typed --from: the parts come when the origin has a PM mark, not when it is a workflow session", () => {
    const nu = V.bareSid();
    part1(V.slot(1, V.ups(nu, P.wrapped("resume-session", `--from ${V.pmSid()}`))), "--from a PM");
    silent(V.slot(1, V.ups(V.bareSid(), P.wrapped("resume-session", `--from ${V.plainSid()}`))), "--from a workflow session");
  });
  test("a peer probe prompt (a cross-session message with probe.MARK and a nonce) gets no parts in an active PM session", () => {
    silent(V.slot(1, V.ups(V.pmSid(), probePrompt())), "probe");
  });
  test("fail-open: unreadable stdin, k of 0, a non-number or an empty k print nothing and exit 0", () => {
    silent(V.slot(1, "{not json"), "bad stdin");
    const input = V.ev(V.pmSid(), "SessionStart");
    for (const k of ["0", "x", ""]) silent(V.slot(k, input), `k=${JSON.stringify(k)}`);
  });
}

// slotEvent(kind) -> {sid, input}: one event of a slotted route, its body hook and slots 1..N run on one input; afterwards
// sid is an active PML1 whose <sid>.control holds the slots' marks of this event.
function slotEvent(kind) {
  const body = (file, input) => { const r = V.run(file, [], input); assert.strictEqual(r.code, 0, `${kind}: ${V.brief(r)}`); return r; };
  let sid;
  let input;
  if (kind === "pm-init") {
    sid = V.bareSid();
    input = V.ups(sid, P.wrapped("pm-init", `PM-rg${sid.slice(-4)} #7801`));
    body("user-prompt-submit-issue-title.js", input);
  } else if (kind === "SessionStart") {
    sid = V.pmSid();
    input = V.ev(sid, "SessionStart", { source: "startup" });
    body("session-start.js", input);
  } else if (kind === "--from") {
    const old = V.pmSid();
    sid = V.bareSid();
    input = V.ups(sid, P.wrapped("resume-session", `--from ${old}`));
    body("user-prompt-submit-issue-title.js", input);
  } else {
    const old = V.pmSid();
    sid = V.bareSid();
    const rows = [{ type: "derived-from", v: 1, sessionId: sid, sessions: [{ type: "claude_code_session", id: old, via: "clear" }] }, { type: "pad", pad: "x".repeat(5000) }];
    fs.writeFileSync(V.tpath(sid), rows.map((x) => JSON.stringify(x)).join("\n") + "\n");
    body("session-start.js", V.ev(sid, "SessionStart", { source: "clear" }));
    input = V.ups(sid, "hello");
    body("user-prompt-submit-issue-title.js", input);
  }
  const printed = V.allSlots(input).filter((r) => r.ctx);
  assert.ok(printed.length > 0, `fixture: the slots of ${kind} printed parts`);
  return { sid, set: V.headOf(printed[0].ctx)[3] };
}

function drain() {
  // The regression the slotted flag fixes: a mark of a slot event less than SAME_EVENT_MS old must not make the drain
  // skip a promote's parts, which no slot printed; the slotted route's own queue is still skipped (control).
  for (const kind of ["pm-init", "SessionStart", "--from", "/clear"]) {
    test(`${kind} then /pm-promote within ${V.mod("hooks/lib/pm-instructions/delivered-marks.js").SAME_EVENT_MS / 1000} s: the drain skips the ${kind} queue (control) and delivers every promote part`, () => {
      const { sid, set } = slotEvent(kind);
      assert.deepStrictEqual(drainedHeads(sid, V.partsNow("session-start").parts.length + 2), [], `control: the drain delivered a part a ${kind} slot printed`);
      const m = promotePart0(sid);
      assert.strictEqual(m[2], set, "fixture: the promote's parts are the ones the slots marked (same set, same digests)");
      const q = V.queueOf(sid);
      assert.ok(q && q.slotted === false, `the promote queue is marked slotted:false: ${JSON.stringify(q).slice(0, 200)}`);
      const SAME = V.mod("hooks/lib/pm-instructions/delivered-marks.js").SAME_EVENT_MS;
      const marks = Array.from({ length: Number(m[1]) }, (_, i) => JSON.parse(fs.readFileSync(V.markPath(sid, i + 1), "utf8")));
      assert.ok(marks.every((k) => Math.abs(Date.parse(k.at) - Date.parse(q.made_at)) <= SAME), `fixture: every mark is within ${SAME} ms of the promote queue: ${JSON.stringify(marks)} made_at=${q.made_at}`);
      assert.deepStrictEqual(drainedHeads(sid, Number(m[1]) + 2), expectHeads(m), "the drain skipped a promote part for an earlier slot mark");
    });
  }
  test("drain skips the parts the slots marked; without the marks the queued parts arrive (control)", () => {
    const n = V.partsNow("session-start").parts.length;
    const marked = V.pmSid();
    const input = V.ev(marked, "SessionStart", { source: "startup" });
    assert.strictEqual(V.run("session-start.js", [], input).code, 0);
    V.allSlots(input);
    assert.deepStrictEqual(partsIn(reinjectAll(marked, n + 2)), [], "a part a slot printed came again through the drain");
    const control = V.pmSid();
    assert.strictEqual(V.run("session-start.js", [], V.ev(control, "SessionStart", { source: "startup" })).code, 0);
    const got = partsIn(reinjectAll(control, n + 2)).map((l) => Number(l.match(PART_HEAD_RE)[1]));
    assert.deepStrictEqual(got, Array.from({ length: n }, (_, i) => i + 1), "control: the drain delivers parts 1..n once each");
  });
  test("a probe prompt at UPS leaves the continuation queue as it was; the next PostToolUse still drains it", () => {
    const sid = V.pmSid();
    V.run("conv-lang-reinject.js", [], V.ev(sid, "PostToolUse", { tool_name: "Bash" }));
    V.withEnv(() => V.mod("hooks/lib/pm-instructions/continuation.js").enqueue(sid, ["Q-PROBE-1", "Q-PROBE-2"], { mode: "replace" }));
    const before = JSON.stringify(V.queueOf(sid).chunks);
    const prompt = probePrompt();
    for (let i = 0; i < 2; i++) {
      const r = V.run("conv-lang-reinject.js", [], V.ups(sid, prompt));
      assert.strictEqual(r.code, 0, V.brief(r));
      assert.ok(!r.ctx.includes("Q-PROBE"), `the probe turn consumed a chunk: ${V.brief(r)}`);
    }
    assert.strictEqual(JSON.stringify(V.queueOf(sid).chunks), before, "the probe changed the queue");
    assert.ok(reinjectAll(sid, 1)[0].includes("Q-PROBE-1"), "control: the queue still drains on PostToolUse");
  });
  test("a multi-line peer message that quotes a probe line is an ordinary prompt: it is not swallowed and takes one chunk off the queue", () => {
    const pr = V.mod("hooks/lib/peer-address/probe.js");
    const sid = V.pmSid();
    V.run("conv-lang-reinject.js", [], V.ev(sid, "PostToolUse", { tool_name: "Bash" }));
    V.withEnv(() => V.mod("hooks/lib/pm-instructions/continuation.js").enqueue(sid, ["Q-QUOTE-1", "Q-QUOTE-2"], { mode: "replace" }));
    const prompt = P.crossSession(`For reference, a probe looks like this:\n${pr.MARK} 3056abcdef0123456789\nPlease ignore it and review PR #12.`);
    assert.strictEqual(pr.isProbe(prompt), false, "fixture: a quoted probe line inside a longer message is no probe");
    const r = V.run("conv-lang-reinject.js", [], V.ups(sid, prompt));
    assert.strictEqual(r.code, 0, V.brief(r));
    assert.ok(r.ctx.includes("Q-QUOTE-1"), `the ordinary multi-line prompt was handled as a probe: ${V.brief(r)}`);
    assert.deepStrictEqual(V.queueOf(sid).chunks, ["Q-QUOTE-2"]);
  });
  test("the mark file is per slot: <sid>.control/pm-duties-delivered-<k>.json, one per printed part", () => {
    const sid = V.pmSid();
    const n = V.partsNow("session-start").parts.length;
    V.allSlots(V.ev(sid, "SessionStart"));
    const marks = fs.readdirSync(path.dirname(V.markPath(sid, 1))).filter((f) => /^pm-duties-delivered-\d+\.json$/.test(f)).sort();
    assert.deepStrictEqual(marks, Array.from({ length: n }, (_, i) => `pm-duties-delivered-${i + 1}.json`).sort());
  });
}

module.exports = { gates, drain };
