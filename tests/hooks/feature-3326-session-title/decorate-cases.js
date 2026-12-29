"use strict";
// The form of the wait decoration within NAME_MAX (#3326 decision 7): what goes, in which order, and that nothing goes
// needlessly, so the exact string is compared. C<N> is a review finding's number. No case markers.
const assert = require("node:assert");
const { test } = require("node:test");
const { PS } = require("./world");
const WN = require("../../../hooks/user-prompt-submit-issue-title/wait-name");

const complete = { status: "complete" };
const SID = " sid-0badc0de";
const refs = (n, from = 1000) => Array.from({ length: n }, (_, i) => `#${from + i}`).join(" ");
const at = (number, repo = "o/r") => ({ repo, number });
// long(tag, n) -> an owner/repo of 31 + n characters.
const long = (tag, n) => `${tag.repeat(30)}/${tag.repeat(n)}`;

// inState(W) — through the hook: the decorated title on a prompt, and the title before it once the wait is cleared.
function inState(W) {
  test("C1: a summary near NAME_MAX comes back whole after two prompts under the decoration", () => {
    const s = W.summed("m".repeat(200 - 13), complete);
    assert.strictEqual(s.summary.length, 200);
    s.ask("hello");
    s.wait();
    const first = s.shown("hello").title;
    assert.ok(first.length > 195 && first.length <= 200, `${first.length}: ${first}`);
    assert.ok(/^-wait #7600 m+…? sid-/.test(first) && first.endsWith(s.sfx), first);
    for (let i = 0; i < 2; i += 1) s.shown("hello");
    s.unwait();
    assert.strictEqual(s.shown("hello").title, s.summary);
  });
  for (const n of [31, 60]) {
    test(`C2: ${n} refs under a wait keep the wait, the sid and the first 29 refs, and the clear brings every ref back`, () => {
      const s = W.session(complete);
      const { title } = s.shown(`/wf-init ${refs(n)}`);
      assert.ok(title.startsWith(`${refs(29)} `), `fixture: ${title}`);
      s.wait();
      const shown = s.shown("hello").title;
      // 198 characters: a 30th ref would need 204.
      assert.strictEqual(shown, `-${refs(29)} wait #7600${s.sfx}`);
      assert.strictEqual(WN.stripWait(shown), `${refs(29)}${s.sfx}`);
      s.shown("hello");
      s.unwait();
      assert.strictEqual(s.shown("hello").title, title);
    });
  }
  test("two long refs waited for through the state: decorated on the prompt, the base restored on the clear", () => {
    const s = W.named(complete);
    const [a, b] = [long("a", 80), long("b", 80)];
    const r = PS.load("hooks/lib/session-wait/write.js").setWait(s.sid, [at(1, a), at(2, b)], "pm-cli");
    assert.ok(r && r.ok, `fixture: setWait refused: ${JSON.stringify(r)}`);
    assert.strictEqual(s.shown("hello").title, `-wait ${a}#1 +1 ${s.none}`);
    s.unwait();
    assert.strictEqual(s.shown("hello").title, s.none);
  });
}

// form() — on decorateWait(name, refs, home) and stripWait(name).
function form() {
  const three = [at(7600), at(7601), at(7602)];
  const A = at(1, long("a", 80));
  const B = at(2, long("b", 80));
  const [P, Q] = [at(1, long("p", 52)), at(1, long("q", 52))];
  const text = ({ repo, number }) => `${repo}#${number}`;
  for (const [label, name, by, want, back] of [
    // Everything fits: nothing is cut. Without `back`, stripWait gives the name back as it was.
    ["a summary, one wait", "Fix login", three.slice(0, 1), "-wait #7600 Fix login"],
    ["a summary, two waits", "Fix login", three.slice(0, 2), "-wait #7600, #7601 Fix login"],
    ["a summary, three waits", "Fix login", three, "-wait #7600, #7601 +1 Fix login"],
    ["a ref and a text", "#9 Old", three.slice(0, 1), "-#9 wait #7600 Old"],
    ["refs and +N", "#9 #10 +58", three.slice(0, 2), "-#9 #10 +58 wait #7600, #7601"],
    ["a ref, +N and a text", "#9 +2 Old", three, "-#9 +2 wait #7600, #7601 +1 Old"],
    // The length: 1 + refs + " wait " + waits + body + 13 (the sid) <= 200.
    ["C17: the body is cut to the room left before a leading ref goes", `${refs(25)} ${"m".repeat(30)}`, three.slice(0, 1), `-${refs(25)} wait #7600 ${"m".repeat(24)}…`, `${refs(25)} ${"m".repeat(24)}…`],
    ["C17: +N goes first, and alone when that is enough", `${refs(28)} +4`, three.slice(0, 2), `-${refs(28)} wait #7600, #7601`, refs(28)],
    ["C17: then as many leading refs from the back as needed, the second wait staying", `${refs(30)} +4`, three.slice(0, 2), `-${refs(28)} wait #7600, #7601`, refs(28)],
    ["C17: down to one leading ref before the second wait goes", refs(3), [P, Q], `-#1000 wait ${text(P)}, ${text(Q)}`, "#1000"],
    ["the second wait goes into +1 before the last leading ref", "#9 Old", [A, B], `-#9 wait ${text(A)} +1 Old`],
    ["two long waits: one and +1", "Fix login", [A, B], `-wait ${text(A)} +1 Fix login`],
    ["two long waits and a short one: one and +2", "Fix login", [A, B, at(3)], `-wait ${text(A)} +2 Fix login`],
    ["a wait that fits alone takes the last leading ref's place", `${long("c", 20)}#9 Old`, [at(1, long("a", 130))], `-wait ${long("a", 130)}#1 Old`, "Old"],
  ]) {
    test(`decorateWait and stripWait: ${label}`, () => {
      const d = WN.decorateWait(name + SID, by, "o/r");
      assert.ok(d.length <= 200, `${d.length}: ${d}`);
      assert.strictEqual(d, want + SID);
      assert.strictEqual(WN.stripWait(d), (back || name) + SID);
    });
  }
  test("a wait ref that does not fit alone gives no decoration", () => {
    const name = `#9 Old${SID}`;
    assert.strictEqual(WN.decorateWait(name, [at(1, long("a", 170)), at(7600)], "o/r"), name);
  });
}

module.exports = { inState, form };
