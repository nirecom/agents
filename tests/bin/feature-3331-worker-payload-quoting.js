"use strict";
// tests/bin/feature-3331-worker-payload-quoting.js
// Tests: bin/lib/skill-driver/worker-payload.js, bin/lib/procedure-steps/lib/render.js, bin/lib/procedure-steps/worker-dispatch.js
// Tags: TL2, worker-dispatch, enforce-worktree, driver, quoting, scope:issue-specific, issue-3331
// #3331: in a main worktree the guard lets a dispatch through only when the script path is double-quoted.
// TL3 gap (what this test does NOT catch):
// - the whole PreToolUse hook judging the printed command inside a Claude Code session.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: hook-registration.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const restore = isolate();
const CHECKOUT = path.resolve(__dirname, "../..");
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f3331quote-")));
const HOME_DIR = process.cwd();
process.env.AGENTS_MAIN_ROOT = CHECKOUT;
delete process.env.ENFORCE_WORKTREE_ADDITIONAL_REPOS;
const { makeProcedures, go, done } = require("./feature-3331-procedure-steps/world");
const { publishPayload, printedDispatch } = require("../../bin/lib/skill-driver/worker-payload");
const { matchWorkerDispatchOverlay } = require("../../hooks/enforce-worktree/main-worktree-allows/worker-dispatch-overlay");
const render = require("../../bin/lib/procedure-steps/lib/render");

let P = null;
after(() => {
  process.chdir(HOME_DIR);
  if (P) P.W.cleanup();
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const fwd = (p) => p.replace(/\\/g, "/");
const SCRIPT = `${fwd(fs.realpathSync(CHECKOUT))}/bin/worker-dispatch.js`;
const NO_SPACE = { skip: /\s/.test(SCRIPT + TMP) ? "the guard refuses every path with a space" : false };
const SID = "sid-3331-quote";
const main = path.join(TMP, "main");
fs.mkdirSync(main);
gitInit(main);
fs.writeFileSync(path.join(main, "a.txt"), "x\n");
for (const args of [["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--no-verify", "-m", "fixture"]]) {
  assert.equal(spawnSync("git", ["-C", main, ...args]).status, 0, args.join(" "));
}
process.chdir(main);

// The part of a driver call the publishers use, with the real CLIs of this checkout behind it.
const c = {
  sid: SID,
  cli(rel, args) {
    const r = spawnSync(process.execPath, [path.join(CHECKOUT, rel), ...args.map(String)], { encoding: "utf8", cwd: main });
    return { code: r.status, out: r.stdout, err: r.stderr };
  },
};
const build = () => ({ cwd: fwd(main), test_args: ["tests/a.js"] });

function assertAccepted(command, payload) {
  assert.ok(command.startsWith(`node "${SCRIPT}" test-runner `), `the script path stands in double quotes: ${command}`);
  const hit = matchWorkerDispatchOverlay(command, main);
  assert.ok(hit, `refused by the guard: ${command}`);
  assert.deepEqual([hit.worker, fwd(hit.payloadPath)], ["test-runner", payload]);
}
const payloadFile = (seq) => `${fwd(process.env.WORKFLOW_STATE_DIR)}/${SID}.control/worker-test-runner-${seq}.json`;

caseBegin("published-dispatch-passes-the-main-worktree-guard", "bin/lib/skill-driver/worker-payload.js");
test("the command of publishPayload is the shape the guard allows", NO_SPACE, () => {
  const command = publishPayload(c, "test-runner", build);
  assert.ok(fs.existsSync(payloadFile(1)), "the payload was published");
  assertAccepted(command, payloadFile(1));
});
caseEnd();

caseBegin("printed-dispatch-passes-the-main-worktree-guard", "bin/lib/skill-driver/worker-payload.js");
for (const soft of [false, true]) {
  test(`the second line of printedDispatch is the shape the guard allows (soft: ${soft})`, NO_SPACE, () => {
    const lines = printedDispatch(c, "test-runner", build, { offset: 4, soft });
    assert.equal(lines.length, 2);
    assert.match(lines[0].cmd, /^(?:node|bash) "\$AGENTS_MAIN_ROOT\/bin\/worker-dispatch-payload" /);
    assert.deepEqual(lines.map((l) => typeof l.cmd), ["string", "string"]);
    assert.equal(lines[1].kind, soft ? "cont" : "run");
    const seq = Number(/worker-test-runner-(\d+)\.json$/.exec(lines[1].cmd)[1]);
    assert.ok(seq >= 5, `offset 4 is counted in: ${seq}`);
    assertAccepted(lines[1].cmd, payloadFile(seq));
  });
}
caseEnd();

caseBegin("the-guard-refuses-a-bare-script-path", "bin/lib/skill-driver/worker-payload.js");
test("control: the same command without the quotes is refused", NO_SPACE, () => {
  assert.equal(matchWorkerDispatchOverlay(`node ${SCRIPT} test-runner ${fwd(main)} ${payloadFile(1)}`, main), null);
});
caseEnd();

caseBegin("render-exports-quoted-path", "bin/lib/procedure-steps/lib/render.js");
test("quotedPath always quotes, and in single quotes only what double quotes would expand", () => {
  assert.equal(typeof render.quotedPath, "function", "render.js exports quotedPath");
  for (const plain of ["C:/fx/bin/a.js", "C:/a b/it's.js", "bin/a.js"]) assert.equal(render.quotedPath(plain), `"${plain}"`);
  for (const risky of ["C:/$x/a.js", "C:/a`b.js", "C:\\fx\\a.js", "C:/a!b.js", 'C:/a"b.js']) assert.equal(render.quotedPath(risky), `'${risky}'`);
});
caseEnd();

caseBegin("worker-dispatch-procedure-prints-as-before", "bin/lib/procedure-steps/worker-dispatch.js");
test("the worker-dispatch procedure still quotes the script, the target and the payload", () => {
  // Made only here: it pins the state directory to a path with a space, which the guard refuses.
  P = makeProcedures();
  const walk = (dispatch, root, payload) => P.walk("worker-dispatch", [
    ["start", { input: { worker: "doc-append" } }, go("publish")], ["publish", {}, go("payload", { cmds: ["bin/worker-dispatch-payload "] })],
    ["payload", { input: `PAYLOAD=${payload}\n` }, { action: "go", next: "result", cmds: ["*"] }]],
  { cli: { "bin/worker-dispatch-paths": `DISPATCH=${dispatch}\nTARGET_MAIN_ROOT=${root}\nPLANS_DIR=C:/fx/plans\n` } });
  assert.deepEqual(walk("C:/fx/d.js", "C:/fx/main", "C:/fx/p.json").runs, ['node "C:/fx/d.js" doc-append "C:/fx/main" "C:/fx/p.json"']);
  const r = walk("C:/a b/d.js", "C:/$m/x", "C:/fx/it's.json");
  assert.deepEqual(r.runs, [`node "C:/a b/d.js" doc-append 'C:/$m/x' "C:/fx/it's.json"`]);
  P.walk("worker-dispatch", [["result", { result: 0 }, done()]], { sid: r.sid });
});
caseEnd();
