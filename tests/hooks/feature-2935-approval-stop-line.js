"use strict";
// Tests: hooks/lib/plan-link-turn-check.js, hooks/lib/presentation-version.js
// Tags: TL2, hooks, stop-hook, confirm-gate, plan-link, pr-link, approval, table-driven, scope:issue-specific
// #2935: how the Stop hook reads the line the last message shows: which version it names, how a local path
// may be spelled, and where in the message a line counts. Lines of something else: feature-2935-approval-line.js.
// TL3 gap (what this test does NOT catch):
// - the line as a real claude turn writes it, and the approval dialog itself
// Closest-to-action mitigation: the registered hook runs as a process on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

const WIN = process.platform === "win32";

caseBegin("T4-line-of-another-version-continues-with-the-present-line", "hooks/lib/presentation-version.js");
each("T4", X.ALL, "the line of an older version (plan: older commit, PR: older head) -> the present line", async (m) => {
  const s = X.scene(m);
  const old = X.line(s);
  X.change(s);
  assert.notStrictEqual(X.line(s), old, "setup: the present line differs");
  J.continuesWithLine(s, await X.stop(s, old), "T4");
});
caseEnd();

caseBegin("T4-one-present-line-among-older-ones-is-enough", "hooks/lib/plan-link-turn-check.js");
for (const order of ["older first", "present first"]) {
  each("T4", X.ALL, `an older line and the present line, ${order} -> the sentinel`, async (m) => {
    const s = X.scene(m);
    const lines = [X.line(s)];
    X.change(s);
    lines.push(X.line(s));
    if (order === "present first") lines.reverse();
    J.continuesWithSentinel(s, await X.stop(s, lines.join("\n\n")), `T4 ${order}`);
  });
}
caseEnd();

caseBegin("T5-same-content-at-another-commit-is-the-present-version", "hooks/lib/presentation-version.js");
each("T5", X.PLANS, "a line whose commit differs but whose content is the same -> the sentinel", async (m) => {
  const s = X.scene(m);
  const old = X.line(s);
  X.scene("intent");
  assert.notStrictEqual(X.line(s), old, "setup: another plan moved origin/main");
  J.continuesWithSentinel(s, await X.stop(s, old), "T5");
});
caseEnd();

caseBegin("T6-unprovisioned-plans-dir-local-path-line-reaches-the-dialog", "hooks/lib/plan-link-turn-check.js");
each("T6", X.PLANS, "no publish destination, the local path line -> the sentinel, and the echo opens the dialog", async (m) => {
  const s = X.planScene(m, { unprovisioned: true });
  // bin/plan-link prints this same line, but running it here would leave a record the case is about not needing.
  const text = X.line(s, { reason: "not-provisioned" });
  J.continuesWithSentinel(s, await X.stop(s, text), "T6");
  J.dialog(await X.echo(s), "T6");
});
caseEnd();

const fwd = (p) => p.replace(/\\/g, "/");
const drive = (p) => fwd(p).replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`);
const SPELLINGS = [
  ["native", (s) => ({ file: path.resolve(s.file) })],
  ["forward slashes", (s) => ({ file: fwd(s.file) })],
  ["~ home", (s) => ({ file: fwd(s.file).replace(fwd(X.PS.DIRS.work), "~"), env: { HOME: fwd(X.PS.DIRS.work), USERPROFILE: path.resolve(X.PS.DIRS.work) } })],
  ["file URI", (s) => ({ file: `file://${WIN ? "/" : ""}${fwd(s.file)}` })],
  ["POSIX drive", (s) => ({ file: drive(s.file) }), true],
  ["native path, POSIX drive cwd", (s) => ({ file: path.resolve(s.file), cwd: drive(s.cwd) }), true],
];
caseBegin("T14-every-spelling-of-a-local-plan-path-is-read", "hooks/lib/plan-link-turn-check.js");
for (const [name, spell, winOnly] of SPELLINGS) {
  for (const m of X.PLANS) {
    test(`T14 ${m}: a local path line spelled as ${name} -> the sentinel`, { skip: winOnly && !WIN ? "a drive letter exists on Windows only" : false }, async () => {
      const s = X.planScene(m, { unprovisioned: true });
      const a = spell(s);
      const opt = { env: a.env, cwd: a.cwd, processCwd: a.cwd ? os.tmpdir() : undefined };
      J.continuesWithSentinel(s, await X.stop(s, X.line(s, { file: a.file, reason: "not-provisioned" }), opt), `T14 ${name}`);
    });
  }
}
caseEnd();

caseBegin("T15-line-inside-a-code-fence-is-not-a-presentation", "hooks/lib/plan-link-turn-check.js");
each("T15", X.ALL, "the line only inside a code fence -> the present line", async (m) => {
  const s = X.scene(m);
  // A PR waits for its approval only once its line was shown.
  if (m === "pr") {
    await J.present(s, "T15 setup", X.cliLine(s));
    X.newTurn(s, "go on");
  }
  J.continuesWithLine(s, await X.stop(s, `The command printed:\n\n\`\`\`\n${X.line(s)}\n\`\`\`\n`), "T15");
});
caseEnd();
