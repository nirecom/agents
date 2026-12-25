"use strict";
// Tests: bin/lib/mcp-fs-server/read-log.js, bin/mcp-fs-server.js, bin/lib/mcp-fs-server/search.js
// Tags: TL2, scope:issue-specific, issue-2929, mcp-fs, read-log, error-code, denied-names
// #2929 Step 20-7: the record of what the server returned and what it could not return, one JSON line each.
// lang-check: ignore -- the multibyte file body is the fixture under test.
// TL3 gap (what this test does NOT catch):
// - a real codex passing MCP_FS_READ_LOG through mcp_servers.fs.env to the server it launches
// Closest-to-action mitigation: tests/bin/TL3-codex-reviewer-mcp-fs.sh; bin/check-verification-gate.sh category: wrapper-exec
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");
const { startServer, withServer, textOf, codeOf, put } = require("./feature-2929-mcp-fs/client");

const restore = isolate();
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f2929-readlog-")));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const CAP = 5 * 1024 * 1024;
const MARK = `mark${crypto.randomBytes(12).toString("hex")}`;
const BODY = Buffer.from(`${MARK}\r\n検索 text\n`);
const sha = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const served = (rel, bytes = BODY) => ({ kind: "served", path: rel, sha256: sha(bytes) });
const unserved = (rel, scope, reason) => ({ kind: "unserved", path: rel, scope, reason });

let made = 0;
// fixture(files) — a fresh root plus the record file beside it, created empty as the caller's mktemp does.
function fixture(files = {}) {
  const base = path.join(TMP, `case-${++made}`);
  const root = path.join(base, "repo");
  const log = path.join(base, "read.log");
  for (const [rel, content] of Object.entries({ "src/a.txt": BODY, ...files })) put(root, rel, content);
  put(base, "outside.txt", MARK);
  fs.writeFileSync(log, "");
  return { root, log, base, env: { MCP_FS_READ_LOG: log } };
}
const linesOf = (log) => {
  const text = fs.readFileSync(log, "utf8");
  assert.ok(text === "" || text.endsWith("\n"), "every line is finished");
  return text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
};

caseBegin("a-returned-file-leaves-its-path-and-hash", "bin/lib/mcp-fs-server/read-log.js");
for (const { name, ask } of [
  { name: "the plain path", ask: () => "src/a.txt" },
  { name: "./ in front", ask: () => "./src/a.txt" },
  { name: "b/../ inside", ask: () => "src/b/../a.txt" },
  { name: "an absolute path", ask: (root) => path.join(root, "src", "a.txt") },
]) {
  test(`${name}: one line with the repo-relative path and the sha256 of the bytes`, async () => {
    const { root, log, env } = fixture({ "src/b/x.txt": "x\n" });
    await withServer(root, { env }, async (s) => {
      assert.strictEqual(textOf(await s.call("read_file", { path: ask(root) })), BODY.toString("utf8"));
      assert.deepStrictEqual(linesOf(log), [served("src/a.txt")], "the line is there when the reply is");
    });
    assert.ok(!fs.readFileSync(log, "utf8").includes(MARK), "no content is recorded");
  });
}
test("two reads append two lines, each with the bytes returned then", async () => {
  const { root, log, env } = fixture();
  const next = Buffer.from("changed\n");
  await withServer(root, { env }, async (s) => {
    await s.call("read_file", { path: "src/a.txt" });
    put(root, "src/a.txt", next);
    await s.call("read_file", { path: "src/a.txt" });
  });
  assert.deepStrictEqual(linesOf(log), [served("src/a.txt"), served("src/a.txt", next)]);
});
test("an empty file is a returned file", async () => {
  const { root, log, env } = fixture({ "empty.txt": "" });
  await withServer(root, { env }, async (s) => assert.strictEqual(codeOf(await s.call("read_file", { path: "empty.txt" })).startsWith("result"), true));
  assert.deepStrictEqual(linesOf(log), [served("empty.txt", Buffer.alloc(0))]);
});
caseEnd();

caseBegin("a-target-it-cannot-return-leaves-a-reason", "bin/mcp-fs-server.js");
for (const tool of ["read_file", "search_text"]) {
  for (const { name, rel, content, reason } of [
    { name: "a missing file", rel: "none/x.txt", reason: "missing" },
    { name: "a file over 5 MB", rel: "big.txt", content: Buffer.alloc(CAP + 1, 0x61), reason: "too-large" },
    { name: "a binary file", rel: "b.dat", content: Buffer.from("a\0b"), reason: "binary" },
  ]) {
    test(`${tool}: ${name} is recorded as a target, ${reason}`, async () => {
      const { root, log, env } = fixture(content ? { [rel]: content } : {});
      const reply = await withServer(root, { env }, (s) => s.call(tool, { path: `./${rel}`, query: "a" }));
      assert.strictEqual(codeOf(reply), -32001);
      assert.deepStrictEqual(linesOf(log), [unserved(rel, "target", reason)]);
    });
  }
}
test("a read that works after a miss adds the returned line", async () => {
  const { root, log, env } = fixture();
  await withServer(root, { env }, async (s) => {
    await s.call("read_file", { path: "late.txt" });
    put(root, "late.txt", BODY);
    await s.call("read_file", { path: "late.txt" });
  });
  assert.deepStrictEqual(linesOf(log), [unserved("late.txt", "target", "missing"), served("late.txt")]);
});
caseEnd();

caseBegin("a-path-skipped-in-a-search-leaves-a-reason", "bin/lib/mcp-fs-server/search.js");
test("vanished, oversized and unreadable paths are recorded; binary, denied and node_modules are not", async () => {
  const { root, log, env } = fixture({
    "gone.txt": "x\n", "locked.txt": "x\n", "shut/a.txt": "x\n", "over.txt": Buffer.alloc(CAP + 1, 0x61),
    "b.dat": Buffer.from("a\0b"), "prod.env": Buffer.alloc(CAP + 1, 0x61), "node_modules/m/i.js": "x\n",
  });
  const fault = (op, rel, code) => ({ op, path: path.join(root, rel), code });
  const faults = [fault("open", "gone.txt", "ENOENT"), fault("open", "locked.txt", "EACCES"), fault("readdir", "shut", "EACCES")];
  await withServer(root, { env, faults }, async (s) => textOf(await s.call("search_text", { query: MARK })));
  const byPath = (a, b) => (a.path < b.path ? -1 : 1);
  assert.deepStrictEqual(linesOf(log).sort(byPath), [
    unserved("gone.txt", "search", "missing"), unserved("locked.txt", "search", "unreadable"),
    unserved("over.txt", "search", "too-large"), unserved("shut", "search", "unreadable"),
  ]);
});
test("all 25 unreadable files are recorded, past the 20 the reply names", async () => {
  const names = Array.from({ length: 25 }, (_, i) => `u${String(i).padStart(2, "0")}.txt`);
  const { root, log, env } = fixture(Object.fromEntries(names.map((n) => [n, "x\n"])));
  const faults = names.map((n) => ({ op: "open", path: path.join(root, n), code: "EACCES" }));
  await withServer(root, { env, faults }, async (s) => textOf(await s.call("search_text", { query: MARK })));
  assert.deepStrictEqual(linesOf(log).map((l) => l.path).sort(), names);
});
caseEnd();

caseBegin("calls-that-leave-no-record", "bin/lib/mcp-fs-server/read-log.js");
for (const { name, tool = "read_file", args, code } of [
  { name: "a denied name", args: { path: "prod.env" }, code: -32000 },
  { name: "a denied name that does not exist", args: { path: "none/prod.env" }, code: -32000 },
  { name: "a path outside the root", args: { path: "../outside.txt" }, code: -32000 },
  { name: "an absent path outside the root", args: { path: "../none.txt" }, code: -32000 },
  { name: "a directory given to read_file", args: { path: "src" }, code: -32000 },
  { name: "a denied search start", tool: "search_text", args: { query: MARK, path: "prod.env" }, code: -32000 },
  { name: "a search that finds a match", tool: "search_text", args: { query: MARK } },
  { name: "a search that finds nothing", tool: "search_text", args: { query: "absent-everywhere" } },
  { name: "codegraph_explore", tool: "codegraph_explore", args: { query: "main" } },
]) {
  test(`${name}: nothing is written`, async () => {
    const { root, log, env } = fixture({ "prod.env": `${MARK}\n` });
    const reply = await withServer(root, { env: { ...env, CODEGRAPH: "on" } }, (s) => s.call(tool, args));
    if (code) assert.strictEqual(codeOf(reply), code);
    else textOf(reply);
    assert.deepStrictEqual(linesOf(log), []);
  });
}
for (const { name, env } of [{ name: "unset", env: {} }, { name: "empty", env: { MCP_FS_READ_LOG: "" } }]) {
  test(`MCP_FS_READ_LOG ${name}: the file is served and nothing is written anywhere`, async () => {
    const { root, log, base } = fixture();
    const before = fs.readdirSync(base, { recursive: true }).sort();
    await withServer(root, { env }, async (s) => {
      textOf(await s.call("read_file", { path: "src/a.txt" }));
      assert.strictEqual(codeOf(await s.call("read_file", { path: "none.txt" })), -32001);
    });
    assert.deepStrictEqual(linesOf(log), []);
    assert.deepStrictEqual(fs.readdirSync(base, { recursive: true }).sort(), before);
  });
}
caseEnd();

caseBegin("a-record-it-cannot-write-fails-the-call", "bin/lib/mcp-fs-server/read-log.js");
for (const { name, tool, args, files = {} } of [
  { name: "a read that would succeed", tool: "read_file", args: { path: "src/a.txt" } },
  { name: "a read of a missing file", tool: "read_file", args: { path: "none.txt" } },
  { name: "a search that skipped a file", tool: "search_text", args: { query: MARK }, files: { "over.txt": Buffer.alloc(CAP + 1, 0x61) } },
]) {
  test(`${name} is -32603, without the content or the path of the record`, async () => {
    const { root, base } = fixture(files);
    // A directory cannot be appended to on any platform.
    const dir = path.join(base, "record-dir");
    fs.mkdirSync(dir);
    const server = startServer(root, { env: { MCP_FS_READ_LOG: dir } });
    const reply = await server.call(tool, args);
    const denied = await server.call("read_file", { path: "prod.env" });
    await server.close();
    assert.strictEqual(codeOf(reply), -32603);
    assert.ok(!JSON.stringify(reply).includes(MARK) && !reply.error.message.includes("record-dir"), reply.error.message);
    assert.strictEqual(codeOf(denied), -32000, "the server goes on, and a refusal needs no record");
  });
}
caseEnd();
