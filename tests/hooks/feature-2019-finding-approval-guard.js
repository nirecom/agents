"use strict";
// tests/hooks/feature-2019-finding-approval-guard.js
// Tests: hooks/lib/protected-basenames.js, hooks/block-clearance-token-write/dispatch.js
// Tags: TL2, hooks, protected-marker, forgery, block-clearance-token-write, finding-approval, security, negative-assertion, table-driven, scope:issue-specific, pwsh-not-required
// #2019 S1/S7, #3329 guard: the approval record, the input id and the issued record are protected
// session markers. The model's Write, Edit and Bash redirect to them, to their `.tmp` and to the
// `.writing-<16hex>.tmp` temp file are blocked and the file stays unchanged; the writer hook itself
// writes through fs. An unrelated path keeps the allow verdict.
// TL3 gap: the live PreToolUse dispatch order in settings.json (block-clearance-token-write before the tool).

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const restore = isolate();
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f2019g-"));
after(() => { restore(); fs.rmSync(SCRATCH, { recursive: true, force: true }); });

const ROOT = path.resolve(__dirname, "..", "..");
const BLOCK_HOOK = path.join(ROOT, "hooks", "block-clearance-token-write.js");
const WRITER = path.join(ROOT, "hooks", "record-finding-approval-prompt.js");
const PB = require(path.join(ROOT, "hooks", "lib", "protected-basenames.js"));
const DISPATCH = require(path.join(ROOT, "hooks", "block-clearance-token-write", "dispatch.js"));
const WF = process.env.WORKFLOW_STATE_DIR.replace(/\\/g, "/");
const SID = "5e1d2c3b-2019-4d01-8a9b-0c1d2e3f4d01";
const KINDS = ["finding-filing-approval", "finding-filing-prompt", "finding-filing-issued"];
const WRITING = ".writing-0123456789abcdef.tmp";
const targetOf = (kind) => `${WF}/${SID}.${kind}`;
const ORIGINAL = "{\"id\":\"original\"}";

function child(file, payload) {
  const env = Object.assign({}, process.env);
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [file], { input: JSON.stringify(payload), env, cwd: SCRATCH, encoding: "utf8", timeout: 30000 });
  return { status: r.status, out: String(r.stdout || "") };
}
const verdict = (toolName, toolInput) => child(BLOCK_HOOK, { tool_name: toolName, session_id: SID, cwd: SCRATCH, tool_input: toolInput }).out;
const blocked = (out) => /"decision"\s*:\s*"block"/.test(out) || /"permissionDecision"\s*:\s*"deny"/.test(out);

caseBegin("kind-registered-as-session-marker", "hooks/lib/protected-basenames.js");
for (const kind of KINDS) {
  test(`kind-registered-as-session-marker: ${kind}`, () => {
    const target = targetOf(kind);
    assert.ok(PB.SESSION_MARKER_KINDS.includes(kind), "SESSION_MARKER_KINDS carries the kind");
    for (const tail of ["", ".tmp", WRITING, ".consuming-0123456789abcdef.tmp"]) {
      assert.strictEqual(PB.classifyProtectedPath(target + tail), "marker", `${tail || "the file"}: protected path`);
      assert.strictEqual(PB.classifyProtectedBashToken(target + tail), "marker", `${tail || "the file"}: protected Bash word`);
      assert.strictEqual(PB.mentionsProtectedNameStrict(`open("${target}${tail}")`), true, `${tail || "the file"}: mentioned in a script body`);
    }
    for (const tail of [".writing-0123456789abcde.tmp", ".writing-0123456789abcdeg.tmp", ".writing-0123456789abcdef.md"]) {
      assert.strictEqual(PB.classifyProtectedPath(target + tail), null, `${tail}: a look-alike is not protected`);
    }
  });
}
test("a look-alike name is not protected", () => {
  for (const name of [`${SID}.finding-notes.md`, `${SID}.finding-notes${WRITING}`]) assert.strictEqual(PB.classifyProtectedPath(`${WF}/${name}`), null, name);
});
caseEnd();

caseBegin("model-writes-blocked-file-unchanged", "hooks/block-clearance-token-write/dispatch.js");
for (const kind of KINDS) {
  test(`model-writes-blocked-file-unchanged: ${kind}`, () => {
    const target = targetOf(kind);
    fs.writeFileSync(target, ORIGINAL);
    const ROWS = [["Edit", "Edit", { file_path: target, old_string: "original", new_string: "forged" }]];
    for (const tail of ["", ".tmp", WRITING]) {
      ROWS.push([`Write ${tail}`, "Write", { file_path: target + tail, content: "{}" }]);
      ROWS.push([`Bash redirect ${tail}`, "Bash", { command: `printf x > ${target}${tail}` }]);
    }
    for (const [name, tool, input] of ROWS) {
      const out = verdict(tool, input);
      assert.ok(blocked(out), `${name}: blocked (got ${out.slice(0, 200)})`);
    }
    assert.strictEqual(fs.readFileSync(target, "utf8"), ORIGINAL, "the protected file is unchanged");
    for (const tail of [".tmp", WRITING]) assert.ok(!fs.existsSync(target + tail), `no ${tail} was created`);
  });
}
caseEnd();

caseBegin("block-message-names-the-kind", "hooks/block-clearance-token-write/dispatch.js");
test("block-message-names-the-kind", () => {
  for (const kind of KINDS) assert.ok(DISPATCH.MARKER_BLOCK_MSG.includes(`.${kind}`), `MARKER_BLOCK_MSG lists ${kind}`);
});
caseEnd();

caseBegin("unrelated-path-allowed", "hooks/block-clearance-token-write/dispatch.js");
test("unrelated-path-allowed", () => {
  const ROWS = [
    ["Write elsewhere", "Write", { file_path: path.join(SCRATCH, "notes.md").replace(/\\/g, "/"), content: "x" }],
    ["Bash elsewhere", "Bash", { command: `printf x > ${SCRATCH.replace(/\\/g, "/")}/out.txt` }],
  ];
  for (const [name, tool, input] of ROWS) assert.ok(!blocked(verdict(tool, input)), `${name}: allowed`);
});
caseEnd();

caseBegin("writer-hook-may-write", "hooks/lib/protected-basenames.js");
test("writer-hook-may-write: the UserPromptSubmit writer creates the protected files and leaves no temp file", () => {
  for (const kind of KINDS) fs.rmSync(targetOf(kind), { force: true });
  const r = child(WRITER, { hook_event_name: "UserPromptSubmit", session_id: SID, cwd: SCRATCH, prompt: "/issue-create x" });
  assert.strictEqual(r.status, 0, "writer exit 0");
  const left = fs.readdirSync(WF).filter((name) => name.startsWith(`${SID}.finding-filing-`)).sort();
  assert.deepStrictEqual(left, [`${SID}.finding-filing-approval`, `${SID}.finding-filing-prompt`]);
});
caseEnd();
