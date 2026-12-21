"use strict";
// Tests: hooks/confirm-checkpoint.js, hooks/confirm-checkpoint/user-verified.js, hooks/lib/presentation-version.js
// Tags: TL2, hooks, pre-tool-use, confirm-gate, user-verified, pr-link, approval, table-driven, scope:issue-specific
// #2935: the sentinel echo opens the dialog only for the version the Stop hook asked the sentinel for, and
// every refusal hands over the line that leads there.
// TL3 gap (what this test does NOT catch):
// - the real permissions.ask dialog opening in the terminal and in VS Code
// - a real claude turn re-issuing the echo after a refusal; a real forge answering gh pr view
// Closest-to-action mitigation: both PreToolUse hooks run as processes on real git repos; the dialog was checked by hand.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const os = require("node:os");

const restore = isolate();
const X = require("../lib/approval-scene-fixture");
const J = require("../lib/approval-scene-judge");
const { each } = J;
after(() => { X.finish(); restore(); });

const WIN = process.platform === "win32";

caseBegin("T8-echo-after-a-cut-off-stop-is-refused-with-the-line-and-recovers", "hooks/confirm-checkpoint.js");
each("T8", X.ALL, "the Stop hook was cut off -> the echo is refused with the present line, and presenting it reaches the dialog", async (m) => {
  const s = X.scene(m);
  X.say(s, X.line(s));
  J.deniedWithLine(s, await X.echo(s), "T8");
  await J.present(s, "T8");
  J.dialog(await X.echo(s), "T8");
});
caseEnd();

caseBegin("T13-echo-for-a-changed-version-is-refused-with-the-present-line", "hooks/lib/presentation-version.js");
each("T13", X.ALL, "the content or the head changed after the presentation -> refused with the present line", async (m) => {
  const s = X.scene(m);
  await J.present(s, "T13 setup", X.cliLine(s));
  X.change(s);
  J.deniedWithLine(s, await X.echo(s), "T13");
});
caseEnd();

caseBegin("T14-a-posix-drive-cwd-of-the-pr-repo-is-read", "hooks/confirm-checkpoint/user-verified.js");
test("T14 pr: the hook input's cwd in POSIX drive form -> the sentinel, and the dialog opens", { skip: WIN ? false : "a drive letter exists on Windows only" }, async () => {
  const s = X.prScene();
  const at = { cwd: s.repo.replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`), processCwd: os.tmpdir() };
  J.continuesWithSentinel(s, await X.stop(s, X.line(s), at), "T14");
  J.dialog(await X.echo(s, at), "T14");
});
caseEnd();
