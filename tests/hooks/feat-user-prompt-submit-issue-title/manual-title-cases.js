"use strict";
// Manual-name (custom-title) cache cases of tests/hooks/feat-user-prompt-submit-issue-title.js (#3026).
// No case markers. Assumed API: hooks/user-prompt-submit-issue-title/custom-title.js exports
// latestCustomTitleCached(rec, transcriptPath, fsDeps) -> the latest customTitle string or null; it keeps
// rec.manual = {transcript, name, anchor_offset, anchor_hash, end_offset, window_len, window_hash}
// (window_len = min(4096, end_offset)) and reads all file bytes through fsDeps (fs-shaped). It reads only
// the anchor line, the window and the growth unless the manual is missing or incomplete, the transcript
// differs, the file is shorter than end_offset, or the anchor or window hash differs.
// Bytes are counted on fsDeps (readSync results, readFileSync lengths); the first full read must count
// the whole file, so a module that ignores fsDeps cannot pass the bound checks vacuously.
const assert = require("node:assert");
const { test } = require("node:test");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { sfx } = require("./name-cases");

const titleLine = (t) => `${JSON.stringify({ type: "custom-title", sessionId: "s", customTitle: t })}\n`;
const userLine = (i, pad = 0) => `${JSON.stringify({ type: "user", i, text: "u".repeat(80 + pad) })}\n`;
const filler = (from, n) => Array.from({ length: n }, (_, i) => userLine(from + i)).join("");
const FULL_KEYS = ["transcript", "name", "anchor_offset", "anchor_hash", "end_offset", "window_len", "window_hash"];
// One chunk of slack: reading the anchor line up to its newline may overshoot by a read buffer.
const ANCHOR_READ_SLACK = 4096;

function counter() {
  const c = { bytes: 0 };
  c.fs = new Proxy(fs, {
    get(t, k) {
      if (k === "readSync") return (...a) => { const r = t.readSync(...a); c.bytes += r; return r; };
      if (k === "readFileSync") return (...a) => { const r = t.readFileSync(...a); c.bytes += Buffer.byteLength(r); return r; };
      if (k === "createReadStream" || k === "promises") throw new Error(`fsDeps.${String(k)} is not counted by this test`);
      const v = t[k];
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
  return c;
}

function manualTitle(F) {
  const dir = fs.mkdtempSync(path.join(path.dirname(F.neutral), "manual-title-"));
  let n = 0;
  const tfile = (text) => { const p = path.join(dir, `t-${++n}.jsonl`); fs.writeFileSync(p, text); return p; };
  const mod = () => require(path.join(F.ROOT, "hooks", "user-prompt-submit-issue-title", "custom-title.js"));
  const emptyRec = () => ({ v: 1, last_emitted: null, titles: {}, failures: {} });
  // read(rec, p) -> { got, bytes } through a counting fsDeps.
  const read = (rec, p) => { const c = counter(); const got = mod().latestCustomTitleCached(rec, p, c.fs); return { got, bytes: c.bytes }; };
  // primed(name) -> a transcript "<filler><custom-title name><filler>" read once (a full read, counted).
  const primed = (name = "A") => {
    const before = filler(0, 600);
    const p = tfile(before + titleLine(name) + filler(1000, 600));
    const rec = emptyRec();
    const first = read(rec, p);
    assert.strictEqual(first.got, name);
    assert.ok(first.bytes >= fs.statSync(p).size, `the first read did not go through fsDeps (${first.bytes} bytes counted)`);
    return { p, rec, anchorAt: Buffer.byteLength(before), anchorLen: Buffer.byteLength(titleLine(name)) };
  };
  const sha = (b) => crypto.createHash("sha256").update(b).digest();
  const hashIs = (got, buf) => [sha(buf).toString("hex"), sha(buf).toString("base64")].includes(got);
  const fullRead = (r, p) => assert.ok(r.bytes >= fs.statSync(p).size, `expected a full re-read, counted ${r.bytes} of ${fs.statSync(p).size}`);
  const overwrite = (p, at, text) => { const fd = fs.openSync(p, "r+"); try { fs.writeSync(fd, Buffer.from(text), 0, Buffer.byteLength(text), at); } finally { fs.closeSync(fd); } };

  test("MT1 a first read keeps the 7 manual fields: anchor line, end, window and their hashes", () => {
    const s = primed("A");
    const m = s.rec.manual;
    assert.ok(m && typeof m === "object", JSON.stringify(s.rec));
    for (const k of FULL_KEYS) assert.ok(Object.prototype.hasOwnProperty.call(m, k), `manual.${k} is missing`);
    const buf = fs.readFileSync(s.p);
    assert.strictEqual(m.transcript, s.p);
    assert.strictEqual(m.name, "A");
    assert.strictEqual(m.anchor_offset, s.anchorAt);
    const line = buf.subarray(s.anchorAt, s.anchorAt + s.anchorLen);
    assert.ok(hashIs(m.anchor_hash, line) || hashIs(m.anchor_hash, line.subarray(0, line.length - 1)), "anchor_hash is not the anchor line's sha256");
    assert.strictEqual(m.end_offset, buf.length);
    assert.strictEqual(m.window_len, Math.min(4096, buf.length));
    assert.ok(hashIs(m.window_hash, buf.subarray(m.end_offset - m.window_len, m.end_offset)), "window_hash is not the window's sha256");
  });

  test("MT2 a grown transcript is read as anchor line + window + growth only", () => {
    const s = primed("A");
    const growth = filler(5000, 10);
    fs.appendFileSync(s.p, growth);
    const r = read(s.rec, s.p);
    assert.strictEqual(r.got, "A");
    const bound = s.anchorLen + s.rec.manual.window_len + Buffer.byteLength(growth) + ANCHOR_READ_SLACK;
    assert.ok(r.bytes <= bound, `read ${r.bytes} bytes, bound ${bound} (file ${fs.statSync(s.p).size})`);
    assert.strictEqual(s.rec.manual.end_offset, fs.statSync(s.p).size);
  });

  test("MT3 a new custom-title in the growth becomes the anchor and the name", () => {
    const s = primed("A");
    const at = fs.statSync(s.p).size + Buffer.byteLength(filler(0, 3));
    fs.appendFileSync(s.p, filler(0, 3) + titleLine("B") + titleLine("C2") + filler(9, 2));
    const r = read(s.rec, s.p);
    assert.strictEqual(r.got, "C2");
    assert.strictEqual(s.rec.manual.anchor_offset, at + Buffer.byteLength(titleLine("B")));
  });

  test("MT4 a valid custom-title on an unterminated last line is the name; end_offset is EOF", () => {
    const s = primed("A");
    fs.appendFileSync(s.p, titleLine("tail").trimEnd());
    const r = read(s.rec, s.p);
    assert.strictEqual(r.got, "tail");
    assert.strictEqual(s.rec.manual.end_offset, fs.statSync(s.p).size);
  });

  test("MT5 a half-written last line is not adopted; once completed, the next read adopts it", () => {
    const s = primed("A");
    const full = titleLine("late");
    const lineAt = fs.statSync(s.p).size;
    fs.appendFileSync(s.p, full.slice(0, 20));
    assert.strictEqual(read(s.rec, s.p).got, "A");
    assert.strictEqual(s.rec.manual.end_offset, lineAt, "end_offset must stay at the half line's start");
    fs.appendFileSync(s.p, full.slice(20));
    assert.strictEqual(read(s.rec, s.p).got, "late");
  });

  for (const [label, spoil] of [
    ["no manual (an old record)", (s) => { delete s.rec.manual; }],
    ["a manual with a field missing", (s) => { delete s.rec.manual.window_hash; }],
  ]) {
    test(`MT6 ${label} is read in full again`, () => {
      const s = primed("A");
      spoil(s);
      const r = read(s.rec, s.p);
      assert.strictEqual(r.got, "A");
      fullRead(r, s.p);
      for (const k of FULL_KEYS) assert.ok(Object.prototype.hasOwnProperty.call(s.rec.manual, k), `manual.${k} not rebuilt`);
    });
  }
  test("MT6 another transcript path is read in full (the chain record spans generations)", () => {
    const s = primed("A");
    const other = tfile(filler(0, 50) + titleLine("other gen"));
    const r = read(s.rec, other);
    assert.strictEqual(r.got, "other gen");
    fullRead(r, other);
    assert.strictEqual(s.rec.manual.transcript, other);
  });
  test("MT6 a file shorter than end_offset (anchor line deleted) is read in full: no name", () => {
    const s = primed("A");
    const buf = fs.readFileSync(s.p);
    fs.writeFileSync(s.p, Buffer.concat([buf.subarray(0, s.anchorAt), buf.subarray(s.anchorAt + s.anchorLen)]));
    const r = read(s.rec, s.p);
    assert.strictEqual(r.got, null);
    fullRead(r, s.p);
  });
  test("MT6 an anchor line rewritten in place (same length) fails anchor_hash and is read in full", () => {
    const s = primed("A");
    overwrite(s.p, s.anchorAt, titleLine("B"));
    const r = read(s.rec, s.p);
    assert.strictEqual(r.got, "B");
    fullRead(r, s.p);
  });
  test("MT6 a window rewritten in place (same length) fails window_hash and is read in full", () => {
    const s = primed("A");
    const end = s.rec.manual.end_offset;
    overwrite(s.p, end - 40, "v".repeat(20));
    const r = read(s.rec, s.p);
    assert.strictEqual(r.got, "A");
    fullRead(r, s.p);
  });
}

// manualHook(F) — through run(): the cache keeps a manual name, and losing the anchor gives the none name.
function manualHook(F) {
  const dir = fs.mkdtempSync(path.join(path.dirname(F.neutral), "manual-hook-"));
  const runP = (sid, p) => require(F.ENTRY).run(Object.assign(F.input(sid, "hello"), { transcript_path: p }), F.deps());
  const session = (text) => { const sid = crypto.randomUUID(); const p = path.join(dir, `${sid}.jsonl`); fs.writeFileSync(p, text); return { sid, p }; };

  // The manual name has no level head: #3056 p3 S3 gives a session without `pm` whose name carries [PM] / [PML2] the
  // retired postfix (pinned in feature-3056-pm-role-name.js), which is not what MT7 is about.
  test("MT7 an unterminated last line with a valid custom-title keeps the manual name: no none name", () => {
    const s = session(filler(0, 5) + titleLine("my manual").trimEnd());
    assert.strictEqual(runP(s.sid, s.p), null);
    const m = (F.readRecord(s.sid) || {}).manual;
    assert.strictEqual(m && m.name, "my manual", `no manual kept in the record: ${JSON.stringify(F.readRecord(s.sid))}`);
    fs.appendFileSync(s.p, `\n${filler(10, 3)}`);
    assert.strictEqual(runP(s.sid, s.p), null);
  });
  for (const [label, edit] of [
    ["deleted", (s, at, len, buf) => Buffer.concat([buf.subarray(0, at), buf.subarray(at + len)])],
    ["rewritten to the same length", (s, at, len, buf) => Buffer.concat([buf.subarray(0, at), Buffer.from(userLine(1, len - Buffer.byteLength(userLine(1)))), buf.subarray(at + len)])],
    ["rewritten longer", (s, at, len, buf) => Buffer.concat([buf.subarray(0, at), Buffer.from(userLine(1, len)), buf.subarray(at + len)])],
  ]) {
    test(`MT8 the anchor line ${label} gives the none name on the next prompt`, () => {
      const head = filler(0, 5);
      const s = session(head + titleLine("mine") + filler(10, 5));
      assert.strictEqual(runP(s.sid, s.p), null);
      const at = Buffer.byteLength(head);
      const len = Buffer.byteLength(titleLine("mine"));
      const next = edit(s, at, len, fs.readFileSync(s.p));
      if (label.includes("same length")) assert.strictEqual(next.length, fs.statSync(s.p).size, "fixture: not the same length");
      fs.writeFileSync(s.p, next);
      assert.strictEqual(runP(s.sid, s.p), `neutral${sfx(s.sid)}`);
    });
  }
}

// manualRecord(F) — record.js readRecord drops a manual of the wrong type and keeps a well-typed one.
function manualRecord(F) {
  const rec = () => require(path.join(F.ROOT, "hooks", "user-prompt-submit-issue-title", "record.js"));
  const good = { transcript: "/t.jsonl", name: "n", anchor_offset: 0, anchor_hash: "a", end_offset: 10, window_len: 10, window_hash: "w" };
  const write = (manual) => {
    const sid = crypto.randomUUID();
    fs.mkdirSync(path.dirname(F.recordPath(sid)), { recursive: true });
    fs.writeFileSync(F.recordPath(sid), JSON.stringify({ v: 1, last_emitted: null, titles: {}, failures: {}, manual }));
    return sid;
  };
  test("MT9 readRecord keeps a well-typed manual", () => {
    assert.deepStrictEqual(rec().readRecord(write(good)).manual, good);
  });
  for (const [label, bad] of [
    ["a string", "x"],
    ["an array", []],
    ["a non-string transcript", Object.assign({}, good, { transcript: 1 })],
    ["a non-number end_offset", Object.assign({}, good, { end_offset: "10" })],
  ]) {
    test(`MT9 readRecord drops a manual that is ${label}`, () => {
      const r = rec().readRecord(write(bad));
      assert.strictEqual(r.manual, undefined, JSON.stringify(r));
      assert.deepStrictEqual(r.titles, {});
    });
  }
}

module.exports = { manualTitle, manualHook, manualRecord };
