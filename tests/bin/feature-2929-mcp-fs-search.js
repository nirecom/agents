"use strict";
// Tests: bin/mcp-fs-server.js, bin/lib/mcp-fs-server/access.js, bin/lib/mcp-fs-server/search.js
// Tags: TL2, scope:issue-specific, issue-2929, mcp-fs, search-text, denied-names, error-code
// #2929 Step 20: one access rule for both tools, the search_text output and caps, -32603 against -32000.
// TL3 gap (what this test does NOT catch):
// - a real codex launching the server, approving search_text and reading its result
// - a file the OS itself refuses to open; the failures here are injected at the fs calls
// Closest-to-action mitigation: tests/bin/TL3-codex-reviewer-mcp-fs.sh; bin/check-verification-gate.sh category: wrapper-exec
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { startServer, withServer, textOf, codeOf, put } = require("./feature-2929-mcp-fs/client");
const { buildTable, ABSENT } = require("./feature-2929-mcp-fs/access-table");
const { MATCH, parts, hasNumber } = require("./feature-2929-mcp-fs/search-text");
const partialFailureCases = require("./feature-2929-mcp-fs/partial-failure-cases");

const restore = isolate();
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f2929-mcpfs-")));
let shared = null;
after(async () => {
  if (shared) await shared.close();
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});
const CAP = 5 * 1024 * 1024;
let made = 0; // repoWith(files) makes a fresh root holding { rel: content }
function repoWith(files) {
  const root = path.join(TMP, `repo-${++made}`);
  fs.mkdirSync(root);
  for (const [rel, content] of Object.entries(files)) put(root, rel, content);
  return root;
}
const search = (root, args, opts = {}) => withServer(root, opts, async (s) => textOf(await s.call("search_text", args)));

// ---- the denied and allowed names, one table for both tools ----
const { root: TABLE_ROOT, mark: MARK, secrets, rows: deniedRows, DENIED, ALLOWED } = buildTable(TMP);
before(() => { shared = startServer(TABLE_ROOT); });

caseBegin("read-file-refuses-every-denied-path", "bin/lib/mcp-fs-server/access.js");
for (const { ask, secretOf, label, skip } of deniedRows) {
  test(`read_file refuses ${label || ask}`, { skip }, async () => {
    const reply = await shared.call("read_file", { path: ask });
    assert.strictEqual(codeOf(reply), -32000);
    assert.ok(!JSON.stringify(reply).includes(secrets.get(secretOf)), "the content is not in the refusal");
  });
}
caseEnd();

caseBegin("search-text-refuses-a-denied-start-path", "bin/lib/mcp-fs-server/access.js");
for (const { ask, secretOf, label, skip } of deniedRows) {
  test(`search_text refuses to start at ${label || ask} with the same error as read_file`, { skip }, async () => {
    const reply = await shared.call("search_text", { query: MARK, path: ask });
    const read = await shared.call("read_file", { path: ask });
    assert.strictEqual(codeOf(reply), -32000);
    assert.strictEqual(reply.error.message, read.error && read.error.message);
    assert.ok(!JSON.stringify(reply).includes(secrets.get(secretOf)), "the content is not in the refusal");
  });
}
for (const dir of ["sub/.git", "sub/.ssh"]) {
  test(`search_text refuses the denied directory ${dir}`, async () => {
    const reply = await shared.call("search_text", { query: MARK, path: dir });
    assert.strictEqual(codeOf(reply), -32000);
    assert.doesNotMatch(reply.error.message, /unknown tool/);
  });
}
caseEnd();

caseBegin("a-refusal-does-not-tell-whether-the-path-exists", "bin/lib/mcp-fs-server/access.js");
for (const { absent, present } of ABSENT) {
  test(`both tools refuse the absent ${absent} as they refuse ${present}`, async () => {
    // A message may carry the asked path or its last name; nothing else may differ.
    const shape = ({ message }, asked) => message.split(asked).join("P").split(path.posix.basename(asked)).join("P");
    for (const [tool, args] of [["read_file", {}], ["search_text", { query: MARK }]]) {
      const gone = await shared.call(tool, { ...args, path: absent });
      const there = await shared.call(tool, { ...args, path: present });
      assert.deepStrictEqual([codeOf(gone), codeOf(there)], [-32000, -32000], tool);
      assert.strictEqual(shape(gone.error, absent), shape(there.error, present), tool);
    }
  });
}
caseEnd();

caseBegin("whole-repo-search-shows-allowed-and-hides-denied", "bin/lib/mcp-fs-server/search.js");
test("a search over the root finds each allowed file and no denied path or content", async () => {
  const text = textOf(await shared.call("search_text", { query: MARK }));
  assert.deepStrictEqual(parts(text).matches.sort(), ALLOWED.map((rel) => `${rel}:1: ${MARK} ${secrets.get(rel)}`).sort());
  for (const rel of [...DENIED, "out.txt", "linkdir", "linkfile.txt", "alias.txt"]) {
    assert.ok(!text.split(/[\s:]/).includes(rel), `the path ${rel} is not shown`);
    if (secrets.has(rel)) assert.ok(!text.includes(secrets.get(rel)), `the content of ${rel} is not shown`);
  }
});
caseEnd();

caseBegin("read-file-still-serves-allowed-names", "bin/mcp-fs-server.js");
for (const rel of ALLOWED) {
  test(`read_file serves ${rel}`, async () => {
    assert.strictEqual(textOf(await shared.call("read_file", { path: rel })), `${MARK} ${secrets.get(rel)}\n`);
  });
}
caseEnd();

// ---- search_text results ----
caseBegin("search-text-is-listed-with-its-arguments", "bin/mcp-fs-server.js");
test("tools/list offers search_text with query required and path optional", async () => {
  const tool = (await shared.rpc("tools/list", {})).result.tools.find((t) => t.name === "search_text");
  assert.ok(tool, "search_text is listed");
  assert.deepStrictEqual(Object.keys(tool.inputSchema.properties).sort(), ["path", "query"]);
  assert.deepStrictEqual(tool.inputSchema.required, ["query"]);
});
caseEnd();

caseBegin("search-matches-literal-text-per-line", "bin/lib/mcp-fs-server/search.js");
const LITERAL = {
  "a.js": "one\nf(x.*)[a-z]+$ here\n  f(x.*)[a-z]+$\n",
  "src/b.js": "f(x.*)[a-z]+$\r\nplain\r\n",
  "src/deep/c.txt": "fx__abc\nF(X.*)[A-Z]+$\nlast f(x.*)[a-z]+$",
};
for (const { name, args, want } of [
  { name: "regex symbols are plain characters, case counts, CR is dropped", args: { query: "f(x.*)[a-z]+$" }, want: ["a.js:2: f(x.*)[a-z]+$ here", "a.js:3:   f(x.*)[a-z]+$", "src/b.js:1: f(x.*)[a-z]+$", "src/deep/c.txt:3: last f(x.*)[a-z]+$"] },
  { name: "a directory path narrows the search", args: { query: "f(x.*)", path: "src" }, want: ["src/b.js:1: f(x.*)[a-z]+$", "src/deep/c.txt:3: last f(x.*)[a-z]+$"] },
  { name: "a file path searches that file", args: { query: "f(x.*)", path: "src/b.js" }, want: ["src/b.js:1: f(x.*)[a-z]+$"] },
  { name: "no match is a normal result with no match line", args: { query: "absent-everywhere" }, want: [] },
]) {
  test(name, async () => {
    const got = parts(await search(repoWith(LITERAL), args));
    assert.deepStrictEqual(got.matches.sort(), want.sort());
  });
}
caseEnd();

caseBegin("search-argument-errors", "bin/mcp-fs-server.js");
for (const { name, args } of [
  { name: "no query", args: {} },
  { name: "an empty query", args: { query: "" } },
]) {
  test(`${name} is -32000, naming neither an unknown tool nor a crash`, async () => {
    const reply = await shared.call("search_text", args);
    assert.strictEqual(codeOf(reply), -32000);
    assert.doesNotMatch(reply.error.message, /unknown tool/);
  });
}
caseEnd();

caseBegin("search-caps-matches-and-line-length", "bin/lib/mcp-fs-server/search.js");
test("exactly 200 matches come back whole, with no cut-off line", async () => {
  const got = parts(await search(repoWith({ "a.txt": "hit\n".repeat(200) }), { query: "hit" }));
  assert.strictEqual(got.matches.length, 200);
  assert.deepStrictEqual(got.notes, []);
});
test("250 matches stop at 200 and the last line says so", async () => {
  const got = parts(await search(repoWith({ "a.txt": "hit\n".repeat(120), "b.txt": "hit\n".repeat(130) }), { query: "hit" }));
  assert.strictEqual(got.matches.length, 200);
  assert.ok(got.notes.length >= 1, "a cut-off line is written");
  assert.doesNotMatch(got.last, MATCH);
});
test("a 300-character line comes back whole, with no cut-off line", async () => {
  const line = "hit".padEnd(300, "x");
  const got = parts(await search(repoWith({ "a.txt": `${line}\n` }), { query: "hit" }));
  assert.deepStrictEqual(got.matches, [`a.txt:1: ${line}`]);
  assert.deepStrictEqual(got.notes, []);
});
test("a longer line shows its first 300 characters and the last line says it was cut", async () => {
  const head = "hit".padEnd(300, "x");
  const got = parts(await search(repoWith({ "a.txt": `${head}TAIL\n` }), { query: "hit" }));
  assert.strictEqual(got.matches.length, 1);
  assert.ok(got.matches[0].startsWith(`a.txt:1: ${head}`), got.matches[0].slice(0, 60));
  assert.ok(!got.matches[0].includes("TAIL"), "nothing past 300 characters");
  assert.ok(got.notes.length >= 1, "a cut-off line is written");
  assert.doesNotMatch(got.last, MATCH);
});
caseEnd();

caseBegin("search-skips-binary-and-node-modules-and-counts-oversized", "bin/lib/mcp-fs-server/search.js");
test("only the file over 5 MB is counted as unsearched; a 5 MB file is searched", async () => {
  const pad = (size) => Buffer.concat([Buffer.from("hit\n"), Buffer.alloc(size - 4, 0x61)]);
  const root = repoWith({
    "bin.dat": Buffer.from("hit\n\0\n"), "over.txt": pad(CAP + 1), "at-cap.txt": pad(CAP),
    "node_modules/m/index.js": "hit\n", "pkg/node_modules/m/index.js": "hit\n", "ok.txt": "hit\n",
  });
  const got = parts(await search(root, { query: "hit" }));
  assert.deepStrictEqual(got.matches.sort(), ["at-cap.txt:1: hit", "ok.txt:1: hit"]);
  const notes = got.notes.join("\n");
  assert.ok(notes.includes("over.txt") && hasNumber(notes, 1), notes);
  assert.ok(!notes.includes("bin.dat") && !notes.includes("node_modules"), notes);
});
caseEnd();

// ---- failures in the middle of a search ----
const partial = partialFailureCases({ repoWith, search });
caseBegin("search-reports-what-it-could-not-read", "bin/lib/mcp-fs-server/search.js");
partial.reportsUnreadable();
caseEnd();

caseBegin("search-does-not-report-denied-paths", "bin/lib/mcp-fs-server/search.js");
partial.skipsDenied();
caseEnd();

// ---- error codes of the target itself ----
const OPS = ["realpath", "stat", "open", "read"];
// targetFault(tool, op, code) — the reply for a target file whose op fails, plus the proof it fired.
async function targetFault(tool, op, code) {
  const root = repoWith({ "t.txt": "hit\n" });
  const server = startServer(root, { faults: [{ op, path: path.join(root, "t.txt"), code }] });
  const reply = await server.call(tool, tool === "read_file" ? { path: "t.txt" } : { query: "hit", path: "t.txt" });
  const stderr = await server.close();
  return { reply, fired: stderr.includes(`FAULT ${op} `) };
}

caseBegin("read-file-target-failure-is-32603", "bin/mcp-fs-server.js");
for (const op of OPS) {
  test(`read_file: a ${op} that fails with EACCES or EIO is -32603`, async () => {
    for (const code of ["EACCES", "EIO"]) {
      const { reply, fired } = await targetFault("read_file", op, code);
      assert.ok(fired, `${op} was reached`);
      assert.strictEqual(codeOf(reply), -32603, code);
    }
  });
}
caseEnd();

caseBegin("search-start-failure-is-32603", "bin/lib/mcp-fs-server/search.js");
for (const op of OPS) {
  test(`search_text: a start file whose ${op} fails is -32603`, async () => {
    const { reply, fired } = await targetFault("search_text", op, "EACCES");
    assert.ok(fired, `${op} was reached`);
    assert.strictEqual(codeOf(reply), -32603);
  });
}
for (const { name, start, args } of [
  { name: "the repo root", start: ".", args: { query: "hit" } },
  { name: "a start directory", start: "src", args: { query: "hit", path: "src" } },
]) {
  test(`search_text: ${name} that cannot be listed is -32603`, async () => {
    const root = repoWith({ "src/a.txt": "hit\n" });
    await withServer(root, { faults: [{ op: "readdir", path: path.join(root, start), code: "EACCES" }] }, async (s) => {
      assert.strictEqual(codeOf(await s.call("search_text", args)), -32603);
    });
  });
}
caseEnd();

caseBegin("a-target-it-cannot-return-is-32001", "bin/mcp-fs-server.js");
for (const code of ["ENOENT", "ENOTDIR"]) {
  for (const op of ["realpath", "open"]) {
    test(`a target whose ${op} fails with ${code} is -32001 for both tools`, async () => {
      for (const tool of ["read_file", "search_text"]) {
        const { reply, fired } = await targetFault(tool, op, code);
        assert.ok(fired, `${tool} reached ${op}`);
        assert.strictEqual(codeOf(reply), -32001, tool);
      }
    });
  }
}
for (const { name, rel, content } of [
  { name: "a missing file", rel: "none.txt" },
  { name: "a path below a file", rel: "ok.txt/none.txt" },
  { name: "a binary file", rel: "b.dat", content: Buffer.from("a\0b") },
  { name: "a file over 5 MB", rel: "big.txt", content: Buffer.alloc(CAP + 1, 0x61) },
]) {
  test(`${name} is -32001 for both tools, with one message`, async () => {
    await withServer(repoWith({ "ok.txt": "hit\n", ...(content ? { [rel]: content } : {}) }), {}, async (s) => {
      const read = await s.call("read_file", { path: rel });
      const start = await s.call("search_text", { query: "a", path: rel });
      assert.deepStrictEqual([codeOf(read), codeOf(start)], [-32001, -32001]);
      assert.strictEqual(start.error.message, read.error.message);
    });
  });
}
caseEnd();

caseBegin("bad-requests-stay-32000", "bin/mcp-fs-server.js");
for (const { name, tool, args } of [
  { name: "read_file on a directory", tool: "read_file", args: { path: "src" } },
  { name: "read_file with no path", tool: "read_file", args: {} },
  { name: "an unknown tool", tool: "no_such_tool", args: { path: "src/env.js" } },
]) {
  test(`${name} is -32000`, async () => assert.strictEqual(codeOf(await shared.call(tool, args)), -32000));
}
caseEnd();
