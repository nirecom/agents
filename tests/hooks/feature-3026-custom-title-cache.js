"use strict";
// Tests: hooks/user-prompt-submit-issue-title/custom-title.js
// Tags: feature-3026, issue-3026, custom-title, transcript, cache, incremental-read, scope:issue-specific, TL1, pwsh-not-required
// #3026: latestCustomTitleCached reads the transcript in full once, then only the anchor line, the window
// and the growth while rec.manual still holds; every case runs on a transcript jsonl in a temp directory and
// counts readFileSync through an fsDeps spy, since a full read is the only call that uses it.
// TL3 gap: a live UserPromptSubmit run against a transcript Claude Code itself is appending to.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const MOD = require(path.join(__dirname, "..", "..", "hooks", "user-prompt-submit-issue-title", "custom-title.js"));
const { latestCustomTitleCached, isManual, WINDOW_MAX } = MOD;

const restoreIsolation = isolate();
const SB = fs.mkdtempSync(path.join(os.tmpdir(), "f3026-ct-"));
after(() => {
  restoreIsolation();
  fs.rmSync(SB, { recursive: true, force: true });
});

let seq = 0;
const tpath = () => path.join(SB, `t${++seq}.jsonl`);
const title = (name) => JSON.stringify({ type: "custom-title", customTitle: name, sessionId: "s" });
const user = (text) => JSON.stringify({ type: "user", message: { content: text } });
const jsonl = (...lines) => lines.map((l) => l + "\n").join("");

// sized(build, len) -> a JSON line of exactly len bytes: build(pad) with the pad grown to fit.
function sized(build, len) {
  const base = build("").length;
  assert.ok(len >= base, `sized: ${len} < ${base}`);
  const line = build("x".repeat(len - base));
  assert.strictEqual(Buffer.byteLength(line), len);
  return line;
}
const padUser = (len) => sized((p) => JSON.stringify({ type: "user", pad: p }), len);
const padTitle = (name, len) => sized((p) => JSON.stringify({ type: "custom-title", customTitle: name, pad: p }), len);

// spy() -> {fsx, reads}: the real fs with readFileSync counted.
function spy() {
  const s = { reads: 0 };
  s.fsx = Object.assign({}, fs, {
    readFileSync: (...a) => { s.reads += 1; return fs.readFileSync(...a); },
  });
  return s;
}

// primed(content) -> {p, rec, s}: a transcript written and read once in full.
function primed(content) {
  const p = tpath();
  fs.writeFileSync(p, content);
  const rec = {};
  const s = spy();
  latestCustomTitleCached(rec, p, s.fsx);
  assert.strictEqual(s.reads, 1, "the first call reads the whole file");
  s.reads = 0;
  return { p, rec, s };
}

caseBegin("first-read-returns-last-title-and-records-manual", "hooks/user-prompt-submit-issue-title/custom-title.js");
test("first call reads in full, returns the last customTitle and records all 7 manual fields", () => {
  const head = jsonl(user("hi"), title("alpha"), user("mid"));
  const content = head + jsonl(title("beta"), user("tail"));
  const p = tpath();
  fs.writeFileSync(p, content);
  const rec = {};
  const s = spy();
  assert.strictEqual(latestCustomTitleCached(rec, p, s.fsx), "beta");
  assert.strictEqual(s.reads, 1);
  const m = rec.manual;
  assert.ok(isManual(m), `isManual(rec.manual): ${JSON.stringify(m)}`);
  assert.deepStrictEqual(Object.keys(m).sort(),
    ["anchor_hash", "anchor_offset", "end_offset", "name", "transcript", "window_hash", "window_len"]);
  assert.strictEqual(m.transcript, p);
  assert.strictEqual(m.name, "beta");
  assert.strictEqual(m.anchor_offset, Buffer.byteLength(head));
  assert.strictEqual(m.end_offset, Buffer.byteLength(content));
  assert.strictEqual(m.window_len, Buffer.byteLength(content));
  assert.notStrictEqual(m.anchor_hash, "");
});
caseEnd();

caseBegin("no-title-returns-null-with-anchor-minus-one", "hooks/user-prompt-submit-issue-title/custom-title.js");
test("a transcript without custom-title returns null and anchor_offset -1", () => {
  const p = tpath();
  fs.writeFileSync(p, jsonl(user("a"), user("custom-title mentioned in text only")));
  const rec = {};
  assert.strictEqual(latestCustomTitleCached(rec, p, spy().fsx), null);
  assert.ok(isManual(rec.manual));
  assert.strictEqual(rec.manual.name, null);
  assert.strictEqual(rec.manual.anchor_offset, -1);
  assert.strictEqual(rec.manual.anchor_hash, "");
});
caseEnd();

caseBegin("incremental-growth-picks-new-title-without-full-read", "hooks/user-prompt-submit-issue-title/custom-title.js");
test("growth with a new custom-title returns the new name without readFileSync", () => {
  const { p, rec, s } = primed(jsonl(user("a"), title("alpha"), user("b")));
  const before = fs.statSync(p).size;
  fs.appendFileSync(p, jsonl(user("c"), title("gamma"), user("d")));
  assert.strictEqual(latestCustomTitleCached(rec, p, s.fsx), "gamma");
  assert.strictEqual(s.reads, 0, "the incremental path must not read the whole file");
  assert.ok(rec.manual.anchor_offset > before, "the anchor moved into the growth");
  assert.strictEqual(rec.manual.end_offset, fs.statSync(p).size);
});
caseEnd();

caseBegin("incremental-growth-without-title-keeps-name", "hooks/user-prompt-submit-issue-title/custom-title.js");
test("growth without a custom-title keeps the previous name without readFileSync", () => {
  const { p, rec, s } = primed(jsonl(user("a"), title("alpha"), user("b")));
  const anchor = rec.manual.anchor_offset;
  fs.appendFileSync(p, jsonl(user("c"), user("d")));
  assert.strictEqual(latestCustomTitleCached(rec, p, s.fsx), "alpha");
  assert.strictEqual(s.reads, 0);
  assert.strictEqual(rec.manual.anchor_offset, anchor);
  assert.strictEqual(rec.manual.end_offset, fs.statSync(p).size);
});
caseEnd();

caseBegin("full-reread-when-cache-no-longer-holds", "hooks/user-prompt-submit-issue-title/custom-title.js");
test("a shorter file, a changed anchor, a changed window, another path or a malformed record reads in full", () => {
  // Filler after the anchor pushes the anchor line out of the window, so 5b exercises the anchor hash alone.
  const ANCHOR_LEN = 80;
  const FILL = padUser(200);
  const fillers = Array.from({ length: Math.ceil((WINDOW_MAX + 400) / 201) }, () => FILL);
  const base = () => jsonl(user("a"), padTitle("alpha", ANCHOR_LEN), ...fillers);

  const rows = [
    {
      name: "5a file shorter than end_offset",
      mutate: (p) => fs.writeFileSync(p, jsonl(title("short"))),
      want: "short",
    },
    {
      name: "5b anchor line hash differs",
      mutate: (p) => {
        const c = base().replace(padTitle("alpha", ANCHOR_LEN), padTitle("omega", ANCHOR_LEN));
        assert.strictEqual(Buffer.byteLength(c), fs.statSync(p).size);
        fs.writeFileSync(p, c);
      },
      want: "omega",
    },
    {
      name: "5c window hash differs",
      mutate: (p) => {
        const lines = base().split("\n");
        lines[lines.length - 3] = padTitle("windowed", 200);
        const c = lines.join("\n");
        assert.strictEqual(Buffer.byteLength(c), fs.statSync(p).size);
        fs.writeFileSync(p, c);
      },
      want: "windowed",
    },
  ];
  for (const r of rows) {
    const { p, rec, s } = primed(base());
    assert.strictEqual(rec.manual.name, "alpha", r.name);
    assert.ok(rec.manual.anchor_offset < rec.manual.end_offset - rec.manual.window_len, `${r.name}: anchor outside the window`);
    r.mutate(p);
    assert.strictEqual(latestCustomTitleCached(rec, p, s.fsx), r.want, r.name);
    assert.strictEqual(s.reads, 1, `${r.name}: readFileSync`);
    assert.strictEqual(rec.manual.end_offset, fs.statSync(p).size, `${r.name}: end_offset`);
  }

  // 5d: rec.manual belongs to another transcript.
  const a = primed(jsonl(title("from-a")));
  const pb = tpath();
  fs.writeFileSync(pb, jsonl(title("from-a"), user("x"), title("from-b")));
  assert.strictEqual(latestCustomTitleCached(a.rec, pb, a.s.fsx), "from-b", "5d");
  assert.strictEqual(a.s.reads, 1, "5d: readFileSync");
  assert.strictEqual(a.rec.manual.transcript, pb);

  // 5e: an old or malformed record (isManual false) is ignored.
  const good = primed(jsonl(title("real"))).rec.manual;
  const bad = [
    { name: "missing fields", m: { transcript: "", name: "stale" } },
    { name: "end_offset as string", m: Object.assign({}, good, { end_offset: String(good.end_offset) }) },
    { name: "window_len negative", m: Object.assign({}, good, { window_len: -1 }) },
    { name: "name as number", m: Object.assign({}, good, { name: 7 }) },
    { name: "array", m: [] },
  ];
  for (const b of bad) {
    const p = tpath();
    fs.writeFileSync(p, jsonl(title("real")));
    const m = Array.isArray(b.m) ? b.m : Object.assign({}, b.m, { transcript: p });
    assert.strictEqual(isManual(m), false, `5e ${b.name}: isManual`);
    const rec = { manual: m };
    const s = spy();
    assert.strictEqual(latestCustomTitleCached(rec, p, s.fsx), "real", `5e ${b.name}`);
    assert.strictEqual(s.reads, 1, `5e ${b.name}: readFileSync`);
    assert.ok(isManual(rec.manual), `5e ${b.name}: rewritten`);
  }
});
caseEnd();

caseBegin("last-line-without-newline", "hooks/user-prompt-submit-issue-title/custom-title.js");
test("an unterminated last line counts when it parses and is re-read when half-written", () => {
  const p1 = tpath();
  const full = jsonl(title("alpha")) + title("tail");
  fs.writeFileSync(p1, full);
  const r1 = {};
  assert.strictEqual(latestCustomTitleCached(r1, p1, spy().fsx), "tail");
  assert.strictEqual(r1.manual.end_offset, Buffer.byteLength(full));

  const head = jsonl(title("alpha"));
  const line = title("delta");
  const cut = 20;
  const p2 = tpath();
  fs.writeFileSync(p2, head + line.slice(0, cut));
  const r2 = {};
  const s = spy();
  assert.strictEqual(latestCustomTitleCached(r2, p2, s.fsx), "alpha");
  assert.strictEqual(r2.manual.end_offset, Buffer.byteLength(head), "end_offset sits at the half-written line's start");
  s.reads = 0;
  fs.appendFileSync(p2, line.slice(cut) + "\n");
  assert.strictEqual(latestCustomTitleCached(r2, p2, s.fsx), "delta");
  assert.strictEqual(s.reads, 0, "the completed line is read on the incremental path");
  assert.strictEqual(r2.manual.end_offset, fs.statSync(p2).size);
});
caseEnd();

caseBegin("invalid-path-and-missing-file", "hooks/user-prompt-submit-issue-title/custom-title.js");
test("a non-string or empty path returns null; a missing file returns null and drops rec.manual", () => {
  for (const bad of ["", undefined, null, 123, {}]) {
    const s = spy();
    assert.strictEqual(latestCustomTitleCached({}, bad, s.fsx), null, `path ${JSON.stringify(bad)}`);
    assert.strictEqual(s.reads, 0, `path ${JSON.stringify(bad)}: no read`);
  }
  const { p, rec } = primed(jsonl(title("gone")));
  fs.rmSync(p);
  assert.strictEqual(latestCustomTitleCached(rec, p, spy().fsx), null);
  assert.strictEqual("manual" in rec, false);
  const fresh = {};
  assert.strictEqual(latestCustomTitleCached(fresh, path.join(SB, "never.jsonl"), spy().fsx), null);
  assert.strictEqual("manual" in fresh, false);
});
caseEnd();

caseBegin("window-capped-at-window-max", "hooks/user-prompt-submit-issue-title/custom-title.js");
test("a transcript longer than WINDOW_MAX records window_len = WINDOW_MAX and stays incremental", () => {
  const fill = Array.from({ length: 30 }, () => padUser(300));
  const { p, rec, s } = primed(jsonl(title("big"), ...fill));
  assert.ok(rec.manual.end_offset > WINDOW_MAX);
  assert.strictEqual(rec.manual.window_len, WINDOW_MAX);
  fs.appendFileSync(p, jsonl(title("bigger")));
  assert.strictEqual(latestCustomTitleCached(rec, p, s.fsx), "bigger");
  assert.strictEqual(s.reads, 0);
  assert.strictEqual(rec.manual.window_len, WINDOW_MAX);
});
caseEnd();
