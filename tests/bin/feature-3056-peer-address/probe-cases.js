"use strict";
// S6 probe cases of tests/bin/feature-3056-peer-address.js: hooks/lib/peer-address/probe.js (isProbe), the receiver
// in front of hooks/user-prompt-submit-issue-title.js, and hooks/conv-lang-reinject.js leaving its queue alone on a
// probe prompt. No case markers (the dispatcher holds them).
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const W = require("./world");

const P = W.load("hooks/lib/peer-address/probe.js");
const UPS_TITLE = "hooks/user-prompt-submit-issue-title.js";
const REINJECT = "hooks/conv-lang-reinject.js";
const NONCE = "3056abcdef0123456789abcdef012345";

function ups(world, rel, sid, prompt) {
  return world.hook(rel, { session_id: sid, hook_event_name: "UserPromptSubmit", prompt, transcript_path: world.transcript, cwd: world.F.neutral }, {});
}
const answerFile = (world, nonce) => path.join(world.stateDir(), "peer-probe", `${nonce}.json`);

function isProbe() {
  test("S6 isProbe: the mark and a nonce inside the cross-session wrapper is a probe", () => {
    assert.strictEqual(P.isProbe(W.wrap(W.probeText(P, NONCE))), true);
  });
  test("S6 isProbe: the same text typed by the user (no wrapper) is not a probe", () => {
    assert.strictEqual(P.isProbe(W.probeText(P, NONCE)), false);
  });
  test("S6 isProbe: an ordinary cross-session message is not a probe", () => {
    assert.strictEqual(P.isProbe(W.wrap("please review PR #12")), false);
  });
  const line = () => W.probeText(P, NONCE);
  test("S6 nonceOf: a probe line with blank lines and spaces around it still yields the nonce", () => {
    const p = W.wrap(`\n  \n   ${line()}   \n\n`);
    assert.strictEqual(P.nonceOf(p), NONCE);
    assert.strictEqual(P.isProbe(p), true);
  });
  test("S6 nonceOf: a probe line between an explanation and another sentence is no probe", () => {
    const p = W.wrap(`The format of a probe is:\n${line()}\nPlease do not answer it.`);
    assert.strictEqual(P.nonceOf(p), null);
    assert.strictEqual(P.isProbe(p), false);
  });
  for (const [label, body] of [["a code block", () => `\`\`\`\n${line()}\n\`\`\``], ["a quotation", () => `"${line()}"`], ["a block quote", () => `> ${line()}`]]) {
    test(`S6 nonceOf: a probe line wrapped in ${label} is no probe`, () => {
      const p = W.wrap(body());
      assert.strictEqual(P.nonceOf(p), null);
      assert.strictEqual(P.isProbe(p), false);
    });
  }
}

function receiver(world) {
  test("S6 the receiver records {sid, at} under the nonce and blocks with no nonce and no additionalContext", () => {
    const sid = W.uuid("dddd0001");
    const r = ups(world, UPS_TITLE, sid, W.wrap(W.probeText(P, NONCE)));
    assert.ok(r.json && r.json.decision === "block", `block expected: ${r.out.slice(0, 300)} ${r.err.slice(0, 300)}`);
    assert.strictEqual(r.json.reason, "peer probe recorded");
    assert.ok(!r.out.includes(NONCE), "the nonce reached the stdout");
    assert.ok(!r.out.includes("additionalContext"), "additionalContext on a probe");
    const rec = world.readJson(answerFile(world, NONCE));
    assert.ok(rec && rec.sid === sid, `answer record: ${JSON.stringify(rec)}`);
    assert.ok(Number.isFinite(W.toMs(rec.at)), JSON.stringify(rec));
  });
  test("S6 control: the probe text typed without the wrapper is not recorded and not blocked as a probe", () => {
    const nonce = "3056ffffeeeeddddccccbbbbaaaa9999";
    const r = ups(world, UPS_TITLE, W.uuid("dddd0002"), `${P.MARK} ${nonce}`);
    assert.ok(!(r.json && r.json.reason === "peer probe recorded"), r.out);
    assert.ok(!fs.existsSync(answerFile(world, nonce)), "a typed prompt was recorded as a probe");
  });
}

// seed(world, sid) -> {queue, car}: two waiting continuation chunks and a pending "pm" once in the reinject sidecar.
function seed(world, sid) {
  const queue = world.writeJson(world.controlFile(sid, "pm-duties-continuation.json"), { v: 1, id: "q-3056", made_at: W.iso(W.NOW), delivered: {}, chunks: ["CHUNK-ONE-3056", "CHUNK-TWO-3056"] });
  const car = world.writeJson(world.controlFile(sid, "conv-lang-reinject.json"), { count: 3, epoch: 1, calls: [], pendingOnce: ["pm"] });
  return { queue, car };
}

function reinject(world) {
  test("S6 a probe prompt leaves the reinject queue and its sidecar untouched", () => {
    const sid = W.uuid("eeee0001");
    const f = seed(world, sid);
    const before = [fs.readFileSync(f.queue, "utf8"), fs.readFileSync(f.car, "utf8")];
    const r = ups(world, REINJECT, sid, W.wrap(W.probeText(P, NONCE)));
    assert.ok(!r.out.includes("CHUNK-ONE-3056"), "a chunk was handed out on a probe");
    assert.deepStrictEqual([fs.readFileSync(f.queue, "utf8"), fs.readFileSync(f.car, "utf8")], before);
  });
  test("S6 control: an ordinary prompt takes one chunk off the queue and consumes the pending once", () => {
    const sid = W.uuid("eeee0002");
    const f = seed(world, sid);
    const r = ups(world, REINJECT, sid, "an ordinary prompt");
    assert.ok(r.out.includes("CHUNK-ONE-3056"), r.out.slice(0, 300));
    assert.deepStrictEqual(world.readJson(f.queue).chunks, ["CHUNK-TWO-3056"]);
    assert.ok(!(world.readJson(f.car).pendingOnce || []).includes("pm"), "pendingOnce kept pm");
  });
}

module.exports = { isProbe, receiver, reinject, NONCE };
