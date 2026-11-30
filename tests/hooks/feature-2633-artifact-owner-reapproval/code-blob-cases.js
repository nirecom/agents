"use strict";
// Code-blob and skip-value key cases for ../feature-2633-artifact-owner-reapproval.js, which owns the
// case markers and the isolate() pins. Each export takes the node:test context and runs subtests.
// #3170 S1-2 / S1-3 / S1-4: the code side keys a regular file by its git blob id (clean filter and
// `text` attribute applied), keeps the per-kind treatment of gitlinks, directories, deletions and
// symlinks, fails closed to null when git fails, and carries the `n1:` prefix. The plan side gives
// a skipped plan step a fixed value, while an absent-but-not-skipped artifact or an unreadable
// state stays null. Real temp repos, public computeInputVersion / computeArtifactKey only.
// TL3 gap: a clean filter configured by a real developer (git-lfs, a smudge/clean pair) and a CRLF
// checkout produced by core.autocrlf=true on a Windows host are not exercised here.
const { after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const R = require("./blob-repo");
after(() => R.cleanup());

async function codeSide(t) {
  await t.test("text=auto: a CRLF-only rewrite of a changed file keeps the key", () => {
    const d = R.repo({ ".gitattributes": "* text=auto\n", "f.txt": "a\n" });
    R.write(d, "f.txt", "x\ny\n");
    const lf = R.version(d);
    assert.ok(lf, "input version must not be null");
    R.write(d, "f.txt", "x\r\ny\r\n");
    assert.strictEqual(R.version(d), lf);
  });

  await t.test("-text: a CRLF-only rewrite moves the key (the committed bytes differ)", () => {
    const d = R.repo({ ".gitattributes": "* -text\n", "f.txt": "a\n" });
    R.write(d, "f.txt", "x\ny\n");
    const lf = R.version(d);
    R.write(d, "f.txt", "x\r\ny\r\n");
    assert.notStrictEqual(R.version(d), lf);
  });

  await t.test("a whitespace change moves the key", () => {
    const d = R.repo({ ".gitattributes": "* text=auto\n", "f.txt": "a\n" });
    R.write(d, "f.txt", "x\ny\n");
    const before = R.version(d);
    R.write(d, "f.txt", "x \ny\n");
    assert.notStrictEqual(R.version(d), before);
  });

  await t.test("the input version carries the n1: prefix over a full 64-hex digest", () => {
    const d = R.repo({ "f.txt": "a\n" });
    R.write(d, "f.txt", "b\n");
    assert.match(String(R.version(d)), /^n1:[0-9a-f]{64}$/);
  });

  await t.test("gitlink: an updated submodule keys non-null, moves with the submodule HEAD, mixes with a file", () => {
    const d = R.repo({ "f.txt": "a\n" });
    R.nestedRepo(path.join(d, "sub"));
    R.git(d, "add", "sub");
    R.git(d, "commit", "-q", "-m", "add gitlink");
    R.commit(path.join(d, "sub"), "c2");
    R.git(d, "add", "sub");
    R.write(d, "f.txt", "b\n");
    const first = R.version(d);
    assert.ok(first, "a diff holding a gitlink and a file must key non-null");
    R.commit(path.join(d, "sub"), "c3");
    const moved = R.version(d);
    assert.ok(moved, "key must stay non-null after the submodule HEAD moves");
    assert.notStrictEqual(moved, first);
  });

  await t.test("a deleted tracked file keys non-null", () => {
    const d = R.repo({ "f.txt": "a\n", "g.txt": "g\n" });
    fs.rmSync(path.join(d, "g.txt"));
    assert.ok(R.version(d));
  });

  await t.test("an untracked nested repo (a directory) keys non-null", () => {
    const d = R.repo({ "f.txt": "a\n" });
    R.nestedRepo(path.join(d, "nested"));
    assert.ok(R.version(d));
  });

  await t.test("a symlink keys non-null and moves with its target string", (st) => {
    const d = R.repo({ "f.txt": "a\n" });
    try { fs.symlinkSync("f.txt", path.join(d, "ln")); } catch (_) { st.skip("symlink cannot be created here"); return; }
    const first = R.version(d);
    assert.ok(first);
    fs.rmSync(path.join(d, "ln"));
    fs.symlinkSync("other.txt", path.join(d, "ln"));
    assert.notStrictEqual(R.version(d), first);
  });

  await t.test("a path holding a newline keys non-null", (st) => {
    const d = R.repo({ "f.txt": "a\n" });
    try { fs.writeFileSync(path.join(d, "a\nb.txt"), "nl\n"); } catch (_) { st.skip("a newline path cannot be created here"); return; }
    const first = R.version(d);
    assert.ok(first);
    fs.writeFileSync(path.join(d, "a\nb.txt"), "nl2\n");
    assert.notStrictEqual(R.version(d), first);
  });

  await t.test("a directory that is not a repo gives null (git fails, fail closed)", () => {
    const d = path.join(R.BASE, "not-a-repo");
    fs.mkdirSync(d, { recursive: true });
    assert.strictEqual(R.version(d), null);
  });
}

async function skipSide(t) {
  await t.test("skip: a skipped outline gets one fixed n1 key, the same for every session", () => {
    const a = R.newSid();
    const b = R.newSid();
    R.writeSteps(a, { clarify_intent: "complete", outline: "skipped" });
    R.writeSteps(b, { clarify_intent: "complete", outline: "skipped" });
    const ka = R.planKey(a, ["outline"]);
    assert.match(String(ka), /^n1:[0-9a-f]{64}$/);
    assert.strictEqual(R.planKey(b, ["outline"]), ka);
  });

  await t.test("skip: the outline-detail key of an outline-skipped session is non-null", () => {
    const sid = R.newSid();
    R.writeSteps(sid, { clarify_intent: "complete", outline: "skipped", detail: "in_progress" });
    R.writePlan(sid, "intent");
    R.writePlan(sid, "detail");
    assert.ok(R.planKey(sid, ["intent", "outline", "detail"]), "outline-detail must key over the skip value");
  });

  await t.test("skip: the freshness key of an outline-skipped session is non-null", () => {
    const d = R.repo({ "f.txt": "a\n" });
    R.write(d, "f.txt", "b\n");
    const sid = R.newSid();
    R.writeSteps(sid, { clarify_intent: "complete", outline: "skipped", detail: "complete" });
    R.writePlan(sid, "intent");
    R.writePlan(sid, "detail");
    assert.ok(R.freshness(d, sid).freshness_key);
  });

  await t.test("skip: an absent outline whose step is not skipped stays null", () => {
    const sid = R.newSid();
    R.writeSteps(sid, { clarify_intent: "complete", outline: "in_progress" });
    assert.strictEqual(R.planKey(sid, ["outline"]), null);
  });

  await t.test("skip: an unreadable workflow state is not read as a skip (null)", () => {
    const sid = R.newSid();
    R.writeCorrupt(sid);
    assert.strictEqual(R.planKey(sid, ["outline"]), null);
  });

  await t.test("skip: a session with no workflow state is not read as a skip (null)", () => {
    assert.strictEqual(R.planKey(R.newSid(), ["outline"]), null);
  });
}

module.exports = { codeSide, skipSide };
