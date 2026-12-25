"use strict";
// Tests: bin/mcp-fs-server.js, bin/lib/mcp-fs-server/codegraph.js
// Tags: TL2, scope:issue-specific, issue-2929, mcp-fs, codegraph, index-boundary, option-injection
// #2929 Step 20-3 / 20-5: when codegraph_explore is offered, what reaches the codegraph command, which index
// it may use, and the "unusable" answer for every failure. The command is a fake that records its launch.
// lang-check: ignore -- the non-ASCII query is test input.
// TL3 gap (what this test does NOT catch):
// - the real codegraph binary's options, output shape and index; the PATH a real codex gives the server
// Closest-to-action mitigation: tests/bin/TL3-codex-reviewer-mcp-fs.sh; bin/check-verification-gate.sh category: wrapper-exec
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, beforeEach, test } = require("node:test");
const { withServer, textOf, codeOf, put, cleanEnv } = require("./feature-2929-mcp-fs/client");
const { installFake, makeIndex } = require("./feature-2929-mcp-fs/fake-codegraph");

const restore = isolate();
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f2929-mcpcg-")));
after(() => { restore(); fs.rmSync(TMP, { recursive: true, force: true }); });

const AGENTS = path.join(__dirname, "..", "..");
const BOUNDARY = path.join(AGENTS, "hooks", "lib", "codegraph-boundary.js");
const MODULE = path.join(AGENTS, "bin", "lib", "mcp-fs-server", "codegraph.js");
const UNUSABLE = /^codegraph cannot be used: (\S.*)\. Continue with read_file and search_text\.\s*$/;
const BODY = "**`src/app.js`** — main\n\n```javascript\n1\tfunction main() {}\n```\n";
const GOOD = `**Exploration: main**\n\n${BODY}`;
const fake = installFake(path.join(TMP, "fake-bin"));
const EMPTY_BIN = path.join(TMP, "empty-bin");
fs.mkdirSync(EMPTY_BIN);
let noSqlite = false;
try {
  require("node:sqlite");
} catch {
  noSqlite = "this Node has no node:sqlite, so no index can be valid";
}

let made = 0;
// repo({ index }) — a root with src/app.js and prod.env; index: false | true | an index_state value.
function repo({ index = true, at } = {}) {
  const root = at || path.join(TMP, `repo-${++made}`);
  put(root, "src/app.js", "function main() {}\n");
  put(root, "prod.env", "TOKEN=fixture\n");
  if (index) makeIndex(root, index === true ? "complete" : index);
  return root;
}
const on = (extra = {}) => ({ env: { ...fake.env, CODEGRAPH: "on", ...extra } });
const explore = (root, args, opts = on()) => withServer(root, opts, (s) => s.call("codegraph_explore", args));
const toolNames = async (s) => (await s.rpc("tools/list", {})).result.tools.map((t) => t.name).sort();
const samePath = (got, want) => assert.strictEqual(fs.realpathSync.native(got).toLowerCase(), fs.realpathSync.native(want).toLowerCase());
// stillServes(server) — the other two tools answer on the same connection.
async function stillServes(s) {
  assert.strictEqual(textOf(await s.call("read_file", { path: "src/app.js" })), "function main() {}\n");
  assert.match(textOf(await s.call("search_text", { query: "main()" })), /^src\/app\.js:1: /m);
}
beforeEach(() => { fake.reset(); fake.behave({ stdout: GOOD }); });

caseBegin("fixture-fake-command-is-reachable-through-the-boundary", "bin/lib/mcp-fs-server/codegraph.js");
test("the fake command runs through spawnCodegraph and the fixture index is valid", { skip: noSqlite }, () => {
  const root = repo();
  const code = "const b=require(process.argv[1]);const h=require(process.argv[2]);const r=b.spawnCodegraph(['x y'],{encoding:'utf8'});process.stdout.write(JSON.stringify([r.status,String(r.stdout),h.classifyIndex(process.argv[3])]))";
  const r = spawnSync(process.execPath, ["-e", code, BOUNDARY, path.join(AGENTS, "bin", "codegraph-lifecycle", "index-health.js"), root], { encoding: "utf8", env: cleanEnv(fake.env), timeout: 30000 });
  assert.deepStrictEqual(JSON.parse(r.stdout), [0, GOOD, "valid"], r.stderr);
  assert.deepStrictEqual(fake.calls().map((c) => c.argv), [["x y"]]);
});
caseEnd();

caseBegin("codegraph-off-hides-the-tool", "bin/mcp-fs-server.js");
const cfgOn = path.join(TMP, "cfg-on");
put(cfgOn, ".env", "CODEGRAPH=on\n");
for (const { name, env } of [
  { name: "unset", env: {} },
  { name: "empty", env: { CODEGRAPH: "" } },
  { name: "off", env: { CODEGRAPH: "off" } },
  { name: "1", env: { CODEGRAPH: "1" } },
  { name: "unset while the .env file says on", env: { AGENTS_MAIN_ROOT: cfgOn } },
]) {
  test(`CODEGRAPH ${name}: two tools, and a direct call is an unknown tool`, { skip: noSqlite }, async () => {
    await withServer(repo(), { env: { ...fake.env, ...env } }, async (s) => {
      assert.deepStrictEqual(await toolNames(s), ["read_file", "search_text"]);
      const reply = await s.call("codegraph_explore", { query: "main" });
      const unknown = await s.call("no_such_tool", { query: "main" });
      assert.strictEqual(codeOf(reply), -32000);
      assert.strictEqual(reply.error.message, unknown.error.message.replace("no_such_tool", "codegraph_explore"));
    });
    assert.deepStrictEqual(fake.calls(), []);
  });
}
caseEnd();

caseBegin("codegraph-on-runs-the-command-for-this-root", "bin/lib/mcp-fs-server/codegraph.js");
test("CODEGRAPH=on lists three tools and codegraph_explore takes no path", { skip: noSqlite }, async () => {
  await withServer(repo(), on(), async (s) => {
    assert.deepStrictEqual(await toolNames(s), ["codegraph_explore", "read_file", "search_text"]);
    const tool = (await s.rpc("tools/list", {})).result.tools.find((t) => t.name === "codegraph_explore");
    assert.deepStrictEqual(Object.keys(tool.inputSchema.properties).sort(), ["max_files", "query"]);
    assert.deepStrictEqual(tool.inputSchema.required, ["query"]);
  });
});
for (const { name, args, flags } of [
  { name: "max_files is passed on", args: { query: "main", max_files: 5 }, flags: ["--max-files", "5"] },
  { name: "without max_files no option is added", args: { query: "main" }, flags: [] },
]) {
  test(`the result, argv, cwd and telemetry env: ${name}`, { skip: noSqlite }, async () => {
    const root = repo();
    assert.ok(textOf(await explore(root, args)).includes(BODY), "the command's result is returned");
    const [call, ...more] = fake.calls();
    assert.deepStrictEqual(more, [], "one launch");
    const [verb, pathFlag, rootArg, ...rest] = call.argv;
    assert.deepStrictEqual([verb, pathFlag, ...rest], ["explore", "--path", ...flags, "--", "main"]);
    samePath(rootArg, root);
    samePath(call.cwd, root);
    assert.deepStrictEqual(call.env, require(BOUNDARY).telemetryEnv());
  });
}
caseEnd();

caseBegin("no-usable-index-or-command-is-a-normal-answer", "bin/lib/mcp-fs-server/codegraph.js");
for (const { name, index, setup = () => {}, env } of [
  { name: "no index", index: false },
  { name: "a 0-byte database", index: false, setup: (root) => put(root, ".codegraph/codegraph.db", "") },
  { name: "an index still being built", index: "indexing" },
  { name: "no codegraph command", index: true, env: { PATH: EMPTY_BIN } },
]) {
  test(`${name}: unusable, nothing is launched, the other tools go on`, { skip: noSqlite }, async () => {
    const root = repo({ index });
    setup(root);
    await withServer(root, on(env), async (s) => {
      assert.match(textOf(await s.call("codegraph_explore", { query: "main" })), UNUSABLE);
      await stillServes(s);
    });
    assert.deepStrictEqual(fake.calls(), []);
  });
}
for (const linked of [false, true]) {
  test(`an index only in the parent repo${linked ? ", reached by a .codegraph link," : ""} is not used`, { skip: noSqlite }, async (t) => {
    const main = repo();
    const root = repo({ index: false, at: path.join(main, ".claude", "worktrees", "x") });
    if (linked) {
      try {
        fs.symlinkSync(path.join(main, ".codegraph"), path.join(root, ".codegraph"), "junction");
      } catch (err) {
        t.skip(`cannot create a directory link: ${err.code}`);
        return;
      }
    }
    assert.match(textOf(await explore(root, { query: "main" })), UNUSABLE);
    assert.deepStrictEqual(fake.calls(), []);
  });
}
caseEnd();

caseBegin("query-reaches-the-command-as-one-argument", "bin/lib/mcp-fs-server/codegraph.js");
for (const { name, query, sent } of [
  { name: "an option name", query: "--help" },
  { name: "a path option", query: "--path=.." },
  { name: "a bare --", query: "--" },
  { name: "shell symbols", query: 'a & b | c > d; $(id) `id` %PATH% "q" \'s\' ^ \\' },
  { name: "non-ASCII text", query: "検索 main" },
  { name: "a line break becomes a space", query: "main\napp", sent: "main app" },
  { name: "1,000 characters", query: "a".repeat(1000) },
]) {
  test(`${name}`, { skip: noSqlite }, async () => {
    assert.ok(textOf(await explore(repo(), { query })).includes(BODY));
    const argv = fake.calls()[0].argv;
    assert.strictEqual(fake.calls().length, 1);
    assert.deepStrictEqual(argv.slice(argv.indexOf("--")), ["--", sent || query]);
    assert.strictEqual(argv.length, 5);
  });
}
caseEnd();

caseBegin("bad-arguments-are-refused-before-any-launch", "bin/lib/mcp-fs-server/codegraph.js");
for (const { name, args } of [
  { name: "no query", args: {} },
  { name: "an empty query", args: { query: "" } },
  { name: "a NUL in the query", args: { query: "a\0b" } },
  { name: "1,001 characters", args: { query: "a".repeat(1001) } },
  { name: "a query that is not a string", args: { query: 5 } },
  { name: "projectPath", args: { query: "main", projectPath: ".." } },
  { name: "path", args: { query: "main", path: ".." } },
  { name: "max_files 0", args: { query: "main", max_files: 0 } },
  { name: "max_files 21", args: { query: "main", max_files: 21 } },
  { name: "max_files 1.5", args: { query: "main", max_files: 1.5 } },
  { name: "max_files as a string", args: { query: "main", max_files: "3" } },
]) {
  test(`${name} is -32000`, { skip: noSqlite }, async () => {
    const reply = await explore(repo(), args);
    assert.strictEqual(codeOf(reply), -32000);
    assert.doesNotMatch(reply.error.message, /unknown tool/);
    assert.deepStrictEqual(fake.calls(), []);
  });
}
for (const n of [1, 20]) {
  test(`max_files ${n} is accepted`, { skip: noSqlite }, async () => {
    assert.ok(textOf(await explore(repo(), { query: "main", max_files: n })).includes(BODY));
    assert.ok(fake.calls()[0].argv.includes(String(n)));
  });
}
caseEnd();

// fenced(kb) — a well-formed result of about kb KB, so only its size can refuse it.
const fenced = (kb) => `${GOOD.slice(0, GOOD.lastIndexOf("```"))}${"2\t// padding line of the fixture\n".repeat(Math.ceil((kb * 1024) / 32))}\`\`\`\n`;

caseBegin("a-failed-run-is-unusable-and-the-server-goes-on", "bin/lib/mcp-fs-server/codegraph.js");
for (const { name, behavior } of [
  { name: "exit 1 with output", behavior: { stdout: GOOD, stderr: "STDERR-SECRET /abs/prod.env", exit: 1 } },
  { name: "more than 256 KB", behavior: { stdout: fenced(300) } },
  { name: "output that names a denied file", behavior: { stdout: `${GOOD}\n- \`TOKEN\` (prod.env:1)\n`, stderr: "STDERR-SECRET" } },
]) {
  test(`${name}`, { skip: noSqlite }, async () => {
    fake.behave(behavior);
    await withServer(repo(), on(), async (s) => {
      const text = textOf(await s.call("codegraph_explore", { query: "main" }));
      assert.match(text, UNUSABLE);
      assert.ok(!/STDERR-SECRET|prod\.env|function main/.test(text), text);
      await stillServes(s);
    });
    assert.strictEqual(fake.calls().length, 1);
  });
}
test("200 KB is under the cap and is returned", { skip: noSqlite }, async () => {
  fake.behave({ stdout: fenced(200), stderr: "STDERR-SECRET" });
  const text = textOf(await explore(repo(), { query: "main" }));
  assert.ok(text.length > 200 * 1024, `${text.length} characters`);
  assert.ok(!text.includes("STDERR-SECRET"));
});
test("a timeout is unusable (codegraphExplore called with a short limit)", { skip: noSqlite }, () => {
  fake.behave({ stdout: GOOD, sleepMs: 20000 });
  const code = "const m=require(process.argv[1]);Promise.resolve(m.codegraphExplore(process.argv[2],{query:'main'},{timeoutMs:1000})).then((r)=>process.stdout.write(JSON.stringify(r)))";
  const started = Date.now();
  const r = spawnSync(process.execPath, ["-e", code, MODULE, repo()], { encoding: "utf8", env: cleanEnv(on().env), timeout: 30000 });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(JSON.parse(r.stdout).text, UNUSABLE);
  assert.ok(Date.now() - started < 15000, "the short limit was used");
  assert.strictEqual(fake.calls().length, 1);
});
caseEnd();
