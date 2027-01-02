"use strict";
// Rename log, binding and /pm-rename cases (#3326 decisions 3 and 9). No case markers.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { R, SHARED } = require("./world");

const WF = "/wf-init #12";
const T = "Fix login";
const kept = (s, msg) => assert.strictEqual(s.ask(WF).title, null, msg || "a user name was replaced");
const replaced = (s, msg) => assert.strictEqual(s.ask(WF).title, s.name(12), msg || "the hook's name was not replaced");

function log(W) {
  for (const [label, o] of [
    ["a failed run (is_error true)", { error: true }],
    ["a pending run", { pending: true }],
    ["a sidechain run", { sidechain: true }],
    ["a run seen only in an api-request-blob", { blob: "only" }],
    ["a run whose input has no name", { input: { isAskedFor: false } }],
    ["a run of another server's renameSession", { tool: "mcp__other__renameSession" }],
  ]) {
    test(`${label} is no evidence: the title stays the user's`, () => {
      const s = W.named();
      s.rename(T, o);
      kept(s);
    });
  }
  for (const o of [{ title: "before" }, { title: "after" }, { title: "before", blob: "mirror" }]) {
    test(`a successful isAskedFor false run counts: ${JSON.stringify(o)}`, () => {
      const s = W.named();
      s.rename(T, o);
      replaced(s);
    });
  }
  test("a run pending at one prompt counts once its result is there", () => {
    const s = W.named();
    s.rename(T, { pending: true, id: "toolu_late", title: "none" });
    assert.strictEqual(s.ask("hello").title, null);
    s.append([R.titleRow(s.sid, T), R.resultRow(s.sid, "toolu_late", W.tick())]);
    replaced(s);
  });
  test("a pending run and another tool's successful result: the title stays the user's", () => {
    const s = W.named();
    s.rename(T, { pending: true, id: "toolu_waiting" });
    const read = { type: "assistant", isSidechain: false, sessionId: s.sid, timestamp: new Date(W.tick()).toISOString(), message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_read", name: "Read", input: { file_path: "x" } }] } };
    s.append([read, R.resultRow(s.sid, "toolu_read", W.tick())]);
    kept(s, "another tool's result was taken for the rename's");
    s.append([R.resultRow(s.sid, "toolu_waiting", W.tick())]);
    replaced(s, "the run's own result was not taken");
  });
  // Two runs of one title with crossed outcomes: only the one whose own result succeeded is evidence.
  for (const [label, failed, judge] of [["true failed, false succeeded", true, replaced], ["false failed, true succeeded", false, kept]]) {
    test(`each result goes to the run of its id: ${label}`, () => {
      const s = W.named();
      for (const asked of [true, false]) s.rename(T, { asked, pending: true, id: `toolu_${asked}` });
      s.append([R.resultRow(s.sid, "toolu_false", W.tick(), { error: failed === false }), R.resultRow(s.sid, "toolu_true", W.tick(), { error: failed === true })]);
      judge(s);
    });
  }
  test("a run called before the hook's last name but finished after it counts: the result gives the time", () => {
    const s = W.named();
    s.rename(T, { useAt: W.F.T0 - 3600 * 1000 });
    replaced(s);
  });
  test("of several runs of one title the last wins", () => {
    const user = W.named();
    user.rename(T, { asked: false });
    user.rename(T, { asked: true });
    kept(user);
    const hook = W.named();
    hook.rename(T, { asked: true });
    hook.rename(T, { asked: false });
    replaced(hook);
  });
  test("a run whose isAskedFor is no boolean is the user's, unless it sets a name the hook gave", () => {
    const user = W.named();
    user.rename(T, { input: { name: T } });
    kept(user);
    const hook = W.named();
    hook.rename(hook.none, { input: { name: hook.none } });
    replaced(hook);
  });
  test("a run older than the hook's last name is ignored", () => {
    const s = W.named();
    s.rename(s.none, { asked: true, at: W.F.T0 - 3600 * 1000 });
    replaced(s);
    // A run later than the hook's first run here, but older than its last name.
    const later = W.named();
    const at = W.tick();
    assert.strictEqual(later.shown(WF).title, later.name(12));
    later.rename(later.name(12), { asked: true, at });
    assert.strictEqual(later.ask("/wf-init #13").title, later.name(13));
  });
  test("a cache without renames is read again in full once", () => {
    const s = W.summed();
    s.append(Array.from({ length: 400 }, () => ({ type: "assistant", pad: "x".repeat(1000), message: { content: [] } })));
    s.ask("hello");
    const p = path.join(process.env.WORKFLOW_STATE_DIR, `${s.sid}.control`, SHARED);
    const rec = JSON.parse(fs.readFileSync(p, "utf8"));
    assert.ok(rec.manual && "renames" in rec.manual, `no renames in the cache: ${JSON.stringify(rec.manual)}`);
    delete rec.manual.renames;
    fs.writeFileSync(p, JSON.stringify(rec));
    const size = fs.statSync(s.tp).size;
    assert.ok(bytesRead(s.tp, () => s.ask("hello")) >= size, "the transcript was not read again in full");
    assert.ok(bytesRead(s.tp, () => s.ask("hello")) < size / 8, "more than the new rows is read on every prompt");
    replaced(s);
  });
}

// bytesRead(file, fn) -> the bytes fn read from file through node:fs.
function bytesRead(file, fn) {
  const real = { openSync: fs.openSync, readSync: fs.readSync, readFileSync: fs.readFileSync };
  const fds = new Set();
  let n = 0;
  const mine = (p) => typeof p === "string" && path.resolve(p) === path.resolve(file);
  fs.openSync = (p, ...a) => { const fd = real.openSync(p, ...a); if (mine(p)) fds.add(fd); else fds.delete(fd); return fd; };
  fs.readSync = (fd, ...a) => { const got = real.readSync(fd, ...a); if (fds.has(fd)) n += got; return got; };
  fs.readFileSync = (p, ...a) => { const got = real.readFileSync(p, ...a); if (mine(p)) n += Buffer.byteLength(got); return got; };
  try { fn(); } finally { Object.assign(fs, real); }
  return n;
}

function binding(W) {
  test("summary A, then B, then A again within one prompt gap: A is the user's", () => {
    const s = W.summed();
    s.title("B");
    s.title(s.summary);
    kept(s);
  });
  test("summary A taken in, then B, then A again: A is the user's", () => {
    const s = W.summed();
    s.ask("hello");
    assert.strictEqual(s.own().adopted, true, "A was not taken in");
    s.title("B");
    s.title(s.summary);
    kept(s);
  });
  test("summary A with the same row repeated on later prompts is replaced", () => {
    const s = W.summed();
    s.title(s.summary);
    s.ask("hello");
    s.title(s.summary);
    s.title(s.summary);
    replaced(s);
  });
  for (const taken of [false, true]) {
    test(`a typed /rename to A keeps A (${taken ? "after A was taken in" : "within one prompt gap"})`, () => {
      const s = W.summed();
      if (taken) s.ask("hello");
      s.typed(s.summary);
      kept(s);
    });
  }
  test("a typed /rename record ends the binding by itself, whatever its argument", () => {
    const s = W.summed();
    s.append([R.typedRenameRows(s.sid, "B", W.tick())[0]]);
    kept(s);
  });
  for (const [label, steps, want] of [
    ["A, A", (s) => [() => s.rename(T), () => s.title(T), () => s.title(T)], "hook"],
    ["A, B, A", (s) => [() => s.rename(T), () => s.title("B"), () => s.title(T)], "user"],
    ["A, /rename A", (s) => [() => s.rename(T), () => s.typed(T)], "user"],
    ["B, A", (s) => [() => s.rename("B"), () => s.rename(T)], "hook"],
  ]) {
    test(`reading row by row and reading at once agree: ${label} -> ${want}`, () => {
      for (const each of [false, true]) {
        const s = W.named();
        for (const step of steps(s)) { step(); if (each) s.ask("hello"); }
        (want === "hook" ? replaced : kept)(s, `${want} expected, read ${each ? "row by row" : "at once"}`);
      }
    });
  }
}

function pmRename(W) {
  const cmd = (name) => W.wrapped("pm-rename", name);
  const pmName = (s, name) => `[PM] ${name}: #5101 Title5101${s.sfx}`;
  test("the hook's name follows /pm-rename on the same prompt", () => {
    const s = W.pmSession({ name: "PM-old" });
    assert.strictEqual(s.shown("hello").title, pmName(s, "PM-old"));
    assert.strictEqual(s.ask(cmd("PM-new")).title, pmName(s, "PM-new"));
  });
  test("a user name stays while the PM name changes", () => {
    const s = W.pmSession({ name: "PM-old" });
    s.shown("hello");
    s.title("mine");
    assert.strictEqual(s.ask(cmd("PM-new2")).title, null);
    assert.strictEqual(s.pm().name, "PM-new2");
  });
  test("typing the candidate by /rename returns to the automatic name", () => {
    const s = W.pmSession({ name: "PM-old3" });
    s.shown("hello");
    s.title("mine");
    s.ask("hello");
    s.typed(pmName(s, "PM-old3"));
    assert.strictEqual(s.ask("hello").title, null);
    assert.strictEqual(s.ask(cmd("PM-new3")).title, pmName(s, "PM-new3"));
  });
  test("an unreadable origin changes the PM name only; the title follows on the next prompt", () => {
    const s = W.pmSession({ name: "PM-old4", issues: [{ number: 5101, repo: "o/r" }] });
    s.shown("hello");
    const r = s.ask(cmd("PM-new4"), { input: W.noOrigin() });
    assert.strictEqual(r.title, null);
    assert.strictEqual(s.pm().name, "PM-new4");
    assert.strictEqual(s.ask("hello").title, pmName(s, "PM-new4"));
  });
}

module.exports = { log, binding, pmRename, bytesRead };
