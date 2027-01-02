"use strict";
// How /issue-create asks the PM for the review (#3342): the address, the message, the one wait and its end.
// Run by feature-3342-review-switch.js, which holds the case markers; each export registers the tests of one case.
const assert = require("node:assert");
const { test } = require("node:test");
const H = require("../feature-3331-drivers/harness");

module.exports = (T, steps) => {
  const { LIST, noHalt, exchange, toSend, toWait, withPm, timerOf, guardOf, answers } = steps;
  const { PM } = T.pm;
  const settled = () => T.review.calls().at(-1);
  const switched = () => T.all(settled(), "--switched");

  function pmAnswers() {
    test("the one PM in charge is asked with everything the reply needs", () => {
      const f = withPm();
      const r = toSend(f);
      noHalt(r);
      T.assertNoFiling(r);
      const [asked] = T.pm.calls();
      assert.deepStrictEqual([asked.sid, asked.repo, asked.pick], [f.sid, "example/app", undefined]);
      const { material, reply } = exchange(f);
      const text = r.out.replace(/\\/g, "/");
      for (const part of [`peer-of-${PM.session_id}`, `[peer-msg v1] msg-id=${T.peer.msg} `, H.fwd(material), H.fwd(reply), `node "$AGENTS_MAIN_ROOT/bin/peer-msg" ack --msg-id ${T.peer.msg}`]) {
        assert.ok(text.includes(part), `${part}\n${r.show}`);
      }
      assert.ok(!text.includes("--timing"), "the PM has no request of this kind to report a time for");
      assert.ok(!T.peer.calls()[0].includes("--request"), "the message is no known request kind");
    });
    test("the wait is one timer of at most 600 seconds for this message", () => {
      const r = toWait(withPm());
      const timers = timerOf(r);
      assert.strictEqual(timers.length, 1);
      assert.strictEqual(T.opt(timers[0].args, "--msg-id"), T.peer.msg);
      const seconds = Number(T.opt(timers[0].args, "--seconds"));
      assert.ok(seconds > 500 && seconds <= 600, `${seconds}`);
      assert.deepStrictEqual(guardOf(r), [1, 0], r.show);
    });
    test("a verified reply is settled as the PM's and the finding is filed", () => {
      const f = withPm({ pmFinal: { verdict: "sub-of", target: 9 } });
      toWait(f);
      const { reply } = exchange(f);
      const r = answers(f);
      T.assertDispatch(r, f, "sub-of", { "--parent": "9" });
      assert.deepStrictEqual(guardOf(r), [0, 1], r.show);
      assert.strictEqual(T.review.calls().length, 1);
      const args = settled();
      assert.deepStrictEqual([T.opt(args, "--reviewer-kind"), T.opt(args, "--pm-id"), T.opt(args, "--model"), switched()], ["pm", PM.id, undefined, []]);
      assert.strictEqual(H.norm(T.opt(args, "--reply")), H.norm(reply));
      assert.ok(reply.includes(`-${T.opt(args, "--request-id")}-`), "the settled request is the one that was sent");
      assert.deepStrictEqual(T.exchangeFiles(f), []);
    });
    test("a message from another session or for another msg-id counts for nothing and the wait goes on", () => {
      const f = withPm();
      const first = Number(T.opt(timerOf(toWait(f))[0].args, "--seconds"));
      for (const forged of [{ from: "sid-other" }, { msg: "m-other" }]) {
        const r = T.at(f, "review-reply", "received", T.peer.ack(forged));
        noHalt(r);
        assert.notStrictEqual(r.kv.ACTION, "launch-worker", r.show);
        assert.deepStrictEqual(guardOf(r), [0, 0], r.show);
        for (const t of timerOf(r)) assert.ok(Number(T.opt(t.args, "--seconds")) <= first, "a wrong message buys no time");
        assert.deepStrictEqual(T.review.calls(), []);
      }
      T.assertDispatch(answers(f), f, "none");
    });
  }

  function severalPms() {
    test("the user picks one of several PMs, and the message goes to that one", () => {
      const other = { id: "pm-id-2", name: "Plans PM", session_id: "sid-pm-2" };
      const f = withPm();
      T.pm.found([PM, other]);
      const r = toSend(f);
      H.assertAsk(r, "issue-create.review-pick");
      for (const pm of [PM, other]) assert.ok(decodeURIComponent(r.kv.QUESTION + r.kv.OPTIONS_DISPLAY).includes(pm.name), r.show);
      const sent = T.at(f, "review-pick", "answered", `${other.name}\n`);
      noHalt(sent);
      assert.strictEqual(String(T.pm.calls().at(-1).pick).trim(), other.name);
      assert.ok(sent.out.includes(`peer-of-${other.session_id}`), sent.show);
    });
  }

  // probed(): the address needs probes, which are asked for with one more list of agents.
  function probed() {
    const f = withPm();
    T.peer.probes();
    const r = toSend(f);
    noHalt(r);
    for (const part of ["peer-row-1", "[peer-probe v1] fixture-nonce", "--at review-pm", "--result listed"]) assert.ok(r.out.includes(part), `${part}\n${r.show}`);
    assert.ok(!r.out.includes(`[peer-msg v1] msg-id=${T.peer.msg}`), "the message goes out before its address is known");
    assert.notStrictEqual(r.kv.ACTION, "launch-worker", r.show);
    return f;
  }

  function probes() {
    test("after the probes the PM is found, and the message goes there", () => {
      const f = probed();
      const r = T.at(f, "review-pm", "listed", LIST);
      noHalt(r);
      assert.ok(r.out.includes(`peer-of-${PM.session_id}`), r.show);
      assert.deepStrictEqual(T.peer.looks().map((a) => a.includes("--probe-wait")), [false, true]);
      noHalt(T.at(f, "review-sent", "ok"));
      T.assertDispatch(answers(f), f, "none");
    });
    test("after the probes the PM is still not found, and the Anthropic reviewer answers", () => {
      const f = probed();
      T.peer.gone();
      const r = T.at(f, "review-pm", "listed", LIST);
      assert.match(r.out, /^NOTICE=./m, r.show);
      assert.deepStrictEqual(T.peer.looks().map((a) => a.includes("--probe-wait")), [false, true]);
      T.assertDispatch(T.reviewed(r, f), f, "none");
      assert.strictEqual(T.opt(settled(), "--reviewer-kind"), "anthropic");
      assert.strictEqual(switched().length, 1);
    });
  }

  return { pmAnswers, severalPms, probes };
};
