"use strict";
// Tests: bin/lib/mcp-fs-server/review-input.js, bin/mcp-fs-server.js
// Tags: TL2, scope:common,issue-3337, codex, review, review-groups, mcp, json-rpc, read-log, real-git
// #3337 Step 12: read_review_diff and read_plan_file serve only what the manifest names, in replies of at most
// 60,000 characters, and record the returned line range. A real server child answers every case.
// lang-check: ignore -- non-ASCII text shows that the limit counts characters, not bytes.
// TL3 gap (what this test does NOT catch):
// - a real codex following the offset line until the end of a long diff
// Closest-to-action mitigation: bin/check-verification-gate.sh category: wrapper-exec
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
delete process.env.MCP_FS_REVIEW_MANIFEST;
const { withServer, textOf, codeOf } = require("./feature-2929-mcp-fs/client");
const { SECRET, makeWorld, sha, countLines, fwd } = require("./review-groups-plan/chunk-world");

const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "mcp-review-input-")));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const LIMIT = 60000;
const [REFUSED, NOT_RETURNED, FAILED] = [-32000, -32001, -32603];
const world = makeWorld(TMP);
const PLANS = path.join(TMP, "plans");
fs.mkdirSync(PLANS);
const OUTLINE = "# Outline\n\nstep one\n";
fs.writeFileSync(path.join(PLANS, "s-outline.md"), OUTLINE);
fs.writeFileSync(path.join(PLANS, "s-intent.md"), "an unlisted plan\n");

let seq = 0;
// input(files, planBody) — a manifest over {path: chunk text}, the read log, and serve(fn) with a live server.
function input(files, { planBody = OUTLINE, groups = {}, log } = {}) {
  seq += 1;
  const dir = path.join(TMP, `input-${seq}`);
  fs.mkdirSync(dir);
  const rows = Object.entries(files).map(([rel, body], i) => {
    if (body === null) return { path: rel, group: null, lines: 0, chunk_file: null, sha256: null, withheld: true, change: "modified" };
    const file = path.join(dir, `chunk-${i}`);
    fs.writeFileSync(file, body);
    return { path: rel, group: rel in groups ? groups[rel] : 1, lines: countLines(body), chunk_file: fwd(file), sha256: sha(body), withheld: false };
  });
  const plan = path.join(PLANS, `listed-${seq}.md`);
  fs.writeFileSync(plan, planBody);
  return fromRows(dir, rows, [{ name: "outline", path: fwd(plan) }], log);
}
function fromRows(dir, files, planFiles, log = path.join(dir, "read.log")) {
  const ids = [...new Set(files.map((f) => f.group).filter((g) => g !== null))].sort();
  const groups = ids.map((id) => {
    const own = files.filter((f) => f.group === id);
    return { id, files: own.map((f) => f.path), lines: own.reduce((n, f) => n + f.lines, 0) };
  });
  const manifest = path.join(dir, "manifest.json");
  fs.writeFileSync(manifest, JSON.stringify({ format: "security-code", groups, files, plan_files: planFiles }));
  const env = { MCP_FS_REVIEW_MANIFEST: fwd(manifest), MCP_FS_READ_LOG: log };
  return {
    files,
    serve: (fn) => withServer(world.repo, { env }, fn),
    records: () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []),
  };
}
const diff = (s, rel, offset) => s.call("read_review_diff", { path: rel, ...(offset ? { offset } : {}) });
const planFile = (s, name, offset) => s.call("read_plan_file", { name, ...(offset ? { offset } : {}) });

// readAll(ask) — follows the offset line to the end; per reply its size with the offset line, its lines, and the offset asked for.
async function readAll(ask) {
  const pages = [];
  let offset;
  do {
    const reply = textOf(await ask(offset));
    const lines = reply.split("\n");
    if (lines[lines.length - 1] === "") lines.pop();
    const more = /offset: (\d+)/.exec(lines[lines.length - 1]);
    if (more) lines.pop();
    pages.push({ from: offset || 1, size: reply.length, lines });
    const next = more ? Number(more[1]) : null;
    assert.ok(next === null || next > (offset || 1), `the offset goes on: ${next}`);
    offset = next;
  } while (offset);
  return pages;
}
const linesOf = (text) => text.replace(/\n$/, "").split("\n");
const row = (n, width = 100) => `+${String(n).padStart(6, "0")}${"x".repeat(width - 8)}\n`; // width characters
const body = (count) => Array.from({ length: count }, (_, i) => row(i + 1)).join("");

caseBegin("the-tools-exist-with-a-manifest-only", "bin/mcp-fs-server.js");
test("both tools are listed with a manifest, and neither listed nor callable without", async () => {
  const names = async (s) => (await s.rpc("tools/list", {})).result.tools.map((t) => t.name);
  await input({ "a.md": "+x\n" }).serve(async (s) => {
    const listed = await names(s);
    assert.ok(listed.includes("read_review_diff") && listed.includes("read_plan_file"), String(listed));
  });
  await withServer(world.repo, {}, async (s) => {
    assert.deepStrictEqual((await names(s)).filter((n) => /review_diff|plan_file/.test(n)), []);
    assert.strictEqual(codeOf(await diff(s, "a.md")), REFUSED);
    assert.strictEqual(codeOf(await planFile(s, "outline")), REFUSED);
  });
});
caseEnd();

caseBegin("the-reply-is-the-chunk", "bin/lib/mcp-fs-server/review-input.js");
for (const { name, made } of [
  { name: "a full code review", made: () => world.full() },
  { name: "a delta", made: () => world.delta() },
  { name: "a test review, the index version", made: () => world.index() },
]) {
  test(`${name}: each file comes back as the bytes of its chunk, and is recorded whole`, async () => {
    const got = made();
    const shown = got.files.filter((f) => !f.withheld);
    assert.ok(shown.length > 0, "fixture: there is a chunk");
    const at = fromRows(got.work, got.files.map((f) => ({ ...f, group: f.withheld ? null : 1 })), []);
    await at.serve(async (s) => {
      for (const f of shown) assert.strictEqual(textOf(await diff(s, f.path)), fs.readFileSync(f.chunk_file, "utf8"), f.path);
    });
    assert.deepStrictEqual(at.records(), shown.map((f) => (
      { kind: "served-diff", path: f.path, sha256: f.sha256, from: 1, to: f.lines, total: f.lines })));
  });
}
test("a file of another group is readable", async () => {
  const at = input({ "a.md": "+a\n", "b.md": "+b\n" }, { groups: { "b.md": 2 } });
  await at.serve(async (s) => {
    assert.strictEqual(textOf(await diff(s, "a.md")), "+a\n");
    assert.strictEqual(textOf(await diff(s, "b.md")), "+b\n");
  });
});
test("a diff without a line comes back empty and is recorded as line 1 to 0 of 0", async () => {
  const at = input({ "empty.md": "" });
  assert.strictEqual(at.files[0].lines, 0, "fixture: no line");
  await at.serve(async (s) => assert.strictEqual(textOf(await diff(s, "empty.md")), ""));
  assert.deepStrictEqual(at.records(), [{ kind: "served-diff", path: "empty.md", sha256: sha(""), from: 1, to: 0, total: 0 }]);
});
test("a plan file is read by its name and recorded by its name", async () => {
  const at = input({ "a.md": "+a\n" });
  await at.serve(async (s) => assert.strictEqual(textOf(await planFile(s, "outline")), OUTLINE));
  assert.deepStrictEqual(at.records(), [{ kind: "served-plan", name: "outline", from: 1, to: 3, total: 3 }]);
});
caseEnd();

caseBegin("a-long-text-comes-in-parts", "bin/lib/mcp-fs-server/review-input.js");
test("60,000 characters come in one reply, counted as characters and not bytes", async () => {
  const wide = `+${"語".repeat(98)}\n`.repeat(LIMIT / 100);
  assert.deepStrictEqual([body(600).length, wide.length], [LIMIT, LIMIT], "fixture: the length");
  await input({ "a.md": body(600), "wide.md": wide }).serve(async (s) => {
    assert.strictEqual(textOf(await diff(s, "a.md")), body(600));
    assert.strictEqual(textOf(await diff(s, "wide.md")), wide);
  });
});
for (const { name, ask, kind } of [
  { name: "a diff", ask: (s) => (offset) => diff(s, "a.md", offset), kind: "served-diff" },
  { name: "a plan file", ask: (s) => (offset) => planFile(s, "outline", offset), kind: "served-plan" },
]) {
  test(`${name} over the limit: following the offsets returns every line once, and the records say so`, async () => {
    const text = body(1500);
    const at = input({ "a.md": text }, { planBody: text });
    const pages = await at.serve((s) => readAll(ask(s)));
    assert.ok(pages.length >= 3, `${pages.length} replies`);
    assert.deepStrictEqual(pages.flatMap((p) => p.lines), linesOf(text));
    for (const p of pages) assert.ok(p.size <= LIMIT, `a reply of ${p.size}`);
    const ranges = pages.map((p) => [kind, p.from, p.from + p.lines.length - 1, 1500]);
    assert.deepStrictEqual(at.records().map((r) => [r.kind, r.from, r.to, r.total]), ranges);
    if (kind === "served-diff") assert.deepStrictEqual([...new Set(at.records().map((r) => r.sha256))], [sha(text)]);
  });
}
test("one line over the limit by itself is returned whole", async () => {
  const text = `+short\n+${"y".repeat(70000)}\n+last\n`;
  const pages = await input({ "a.md": text }).serve((s) => readAll((offset) => diff(s, "a.md", offset)));
  assert.deepStrictEqual(pages.flatMap((p) => p.lines), linesOf(text));
});
test("an offset starts at that line, and the last line needs no newline", async () => {
  const at = input({ "a.md": "+one\n+two\n+three" });
  await at.serve(async (s) => assert.deepStrictEqual(linesOf(textOf(await diff(s, "a.md", 2))), ["+two", "+three"]));
  assert.deepStrictEqual(at.records().map((r) => [r.from, r.to, r.total]), [[2, 3, 3]]);
});
caseEnd();

caseBegin("only-names-of-the-manifest", "bin/lib/mcp-fs-server/review-input.js");
test("any other path or name is refused and leaves no record", async () => {
  const at = input({ "docs/a.md": "+a\n" });
  await at.serve(async (s) => {
    const paths = ["b.md", "a.md", "docs", "./docs/a.md", "docs/../docs/a.md", "../repo/docs/a.md", "docs\\a.md",
      fwd(path.join(world.repo, "docs/a.md")), at.files[0].chunk_file, "outline", ""];
    for (const p of paths) assert.strictEqual(codeOf(await diff(s, p)), REFUSED, `path ${p}`);
    const names = ["detail", "Outline", "s-intent.md", "../plans/s-intent.md", fwd(path.join(PLANS, "s-intent.md")), "docs/a.md", ""];
    for (const n of names) assert.strictEqual(codeOf(await planFile(s, n)), REFUSED, `name ${n}`);
    assert.strictEqual(textOf(await diff(s, "docs/a.md")), "+a\n");
  });
  assert.deepStrictEqual(at.records().map((r) => r.path), ["docs/a.md"]);
});
test("a diff left out as oversize is refused and leaves no record, the others still come", async () => {
  const at = input({ "a.md": "+a\n", "big.md": "+big\n" }, { groups: { "big.md": null } });
  await at.serve(async (s) => {
    assert.strictEqual(codeOf(await diff(s, "big.md")), REFUSED);
    assert.strictEqual(textOf(await diff(s, "a.md")), "+a\n");
  });
  assert.deepStrictEqual(at.records().map((r) => r.path), ["a.md"]);
});
test("a withheld file gives its path and the kind of change, and is recorded as withheld", async () => {
  const at = input({ "a.md": "+a\n", [SECRET]: null });
  await at.serve(async (s) => {
    const text = textOf(await diff(s, SECRET));
    assert.ok(text.includes(SECRET) && text.includes("modified"), text);
  });
  assert.deepStrictEqual(at.records(), [{ kind: "withheld-diff", path: SECRET }]);
});
caseEnd();

caseBegin("what-cannot-be-returned-or-recorded", "bin/lib/mcp-fs-server/review-input.js");
test("a chunk that is gone is -32001, the others still come", async () => {
  const at = input({ "a.md": "+a\n", "b.md": "+b\n" });
  fs.rmSync(at.files[0].chunk_file);
  await at.serve(async (s) => {
    assert.strictEqual(codeOf(await diff(s, "a.md")), NOT_RETURNED);
    assert.strictEqual(textOf(await diff(s, "b.md")), "+b\n");
  });
});
test("a record that cannot be written is -32603 for every kind of reply", async () => {
  const at = input({ "a.md": "+a\n", [SECRET]: null }, { log: PLANS }); // a directory cannot be appended to
  await at.serve(async (s) => {
    assert.strictEqual(codeOf(await diff(s, "a.md")), FAILED);
    assert.strictEqual(codeOf(await planFile(s, "outline")), FAILED);
    assert.strictEqual(codeOf(await diff(s, SECRET)), FAILED);
  });
});
caseEnd();
