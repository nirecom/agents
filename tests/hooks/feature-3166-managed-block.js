"use strict";
// Tests: hooks/lib/repo-ignore/managed-block.js, hooks/lib/repo-ignore.js
// Tags: feature-3166, gitignore, managed-block, atomic-write, idempotency, crlf, symlink, mixed-eol, blank-lines, scope:issue-specific, TL2, pwsh-not-required
// TL3 gap: the writer runs against temp files only; a real ~/.config/git/ignore and a real
// installer run are not touched here.
//
// #3166: the agents-managed block has one definition (BLOCK_LINES) and one writer
// (applyManagedBlock). The writer never throws, writes through a temp file + rename, keeps every
// line outside the block, reaches its fixed point on the first run, and never rewrites a file
// whose markers are malformed.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const F = require("../lib/worktree-leftover-fixture");

const restore = isolate();
const SB = F.makeBase("f3166mb-");
after(() => {
  restore();
  fs.rmSync(SB, { recursive: true, force: true });
});

const MOD = "hooks/lib/repo-ignore/managed-block.js";
const BEGIN = "# --- BEGIN agents-managed ---";
const END = "# --- END agents-managed ---";
const SKIP_CODES = new Set(["EPERM", "EACCES", "ENOSYS", "EOPNOTSUPP"]);

const apply = () => F.need(MOD, "applyManagedBlock");
const blockText = (eol) => F.need(MOD, "BLOCK_LINES").join(eol) + eol;
let n = 0;
const fresh = (content) => {
  const dir = path.join(SB, `c${++n}`);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "ignore");
  if (content !== undefined) fs.writeFileSync(file, content);
  return file;
};
const read = (f) => fs.readFileSync(f, "utf8");

caseBegin("entrypoint-re-exports-every-submodule", "hooks/lib/repo-ignore.js");
test("entrypoint-re-exports-every-submodule", () => {
  const entry = require(F.rel("hooks/lib/repo-ignore.js"));
  const parts = ["managed-block", "excludes-target", "global-layer", "exclude", "gitlinks", "command-repos"];
  for (const part of parts) {
    const sub = require(F.rel(`hooks/lib/repo-ignore/${part}.js`));
    assert.ok(Object.keys(sub).length > 0, `${part} exports something`);
    for (const [key, value] of Object.entries(sub)) {
      assert.equal(entry[key], value, `${part}.${key} is re-exported as the same value`);
    }
  }
});
caseEnd();

caseBegin("block-lines-are-the-single-definition", "hooks/lib/repo-ignore/managed-block.js");
test("block-lines-are-the-single-definition", () => {
  const lines = F.need(MOD, "BLOCK_LINES");
  assert.ok(Object.isFrozen(lines), "BLOCK_LINES is frozen");
  assert.equal(lines[0], BEGIN, "the BEGIN marker is first");
  assert.equal(lines[lines.length - 1], END, "the END marker is last");
  const inner = lines.slice(1, -1);
  assert.ok(!inner.includes(BEGIN) && !inner.includes(END), "markers appear once each");
  for (const entry of ["WORKTREE_NOTES.md", ".codegraph/", ".claude/worktrees/"]) {
    assert.ok(inner.includes(entry), `the block ignores ${entry}`);
  }
  assert.equal(F.need(MOD, "BEGIN"), BEGIN, "exported BEGIN is the marker installers match");
  assert.equal(F.need(MOD, "END"), END, "exported END is the marker installers match");
});
caseEnd();

caseBegin("missing-file-with-parent-is-created", "hooks/lib/repo-ignore/managed-block.js");
test("missing-file-with-parent-is-created", () => {
  const file = fresh();
  const r = apply()(file);
  assert.equal(r.status, "created", JSON.stringify(r));
  assert.equal(read(file), blockText("\n"));
});
caseEnd();

caseBegin("missing-parent-is-error-and-nothing-created", "hooks/lib/repo-ignore/managed-block.js");
test("missing-parent-is-error-and-nothing-created", () => {
  const file = path.join(SB, "no-parent", "git", "ignore");
  const r = apply()(file);
  assert.equal(r.status, "error", JSON.stringify(r));
  assert.ok(!fs.existsSync(path.dirname(file)), "the parent directory is not created");
});
caseEnd();

caseBegin("user-lines-kept-and-first-run-is-fixed-point-lf", "hooks/lib/repo-ignore/managed-block.js");
test("user-lines-kept-and-first-run-is-fixed-point-lf", () => {
  const file = fresh("user-a\nuser-b\n");
  const r1 = apply()(file);
  assert.equal(r1.status, "appended", JSON.stringify(r1));
  const first = fs.readFileSync(file);
  assert.equal(first.toString("utf8"), "user-a\nuser-b\n\n" + blockText("\n"));
  const r2 = apply()(file);
  assert.equal(r2.status, "unchanged", JSON.stringify(r2));
  assert.ok(first.equals(fs.readFileSync(file)), "second run writes the same bytes");
});
caseEnd();

caseBegin("crlf-file-stays-crlf-and-is-fixed-point", "hooks/lib/repo-ignore/managed-block.js");
test("crlf-file-stays-crlf-and-is-fixed-point", () => {
  const file = fresh("user-a\r\n");
  assert.equal(apply()(file).status, "appended");
  const first = fs.readFileSync(file);
  assert.equal(first.toString("utf8"), "user-a\r\n\r\n" + blockText("\r\n"));
  assert.equal(apply()(file).status, "unchanged");
  assert.ok(first.equals(fs.readFileSync(file)), "second run writes the same bytes");
});
caseEnd();

// Mixed line endings: user lines before and after the block keep their bytes; the block is CRLF.
caseBegin("mixed-eol-keeps-outside-bytes-and-block-is-crlf", "hooks/lib/repo-ignore/managed-block.js");
test("mixed-eol-keeps-outside-bytes-and-block-is-crlf", () => {
  const pre = "u-crlf-1\r\nu-lf-2\nu-crlf-3\r\n\r\n";
  const post = "u-lf-4\nu-crlf-5\r\nu-lf-6\n";
  const file = fresh(pre + `${BEGIN}\nstale-line\r\n${END}\n` + post);
  const r1 = apply()(file);
  assert.equal(r1.status, "updated", JSON.stringify(r1));
  const first = fs.readFileSync(file);
  const body = first.toString("utf8");
  assert.ok(body.startsWith(pre), `lines before the block keep their bytes: ${JSON.stringify(body)}`);
  assert.ok(body.endsWith(post), `lines after the block keep their bytes: ${JSON.stringify(body)}`);
  assert.equal(body.slice(pre.length, body.length - post.length), blockText("\r\n"), "the block lines are CRLF");
  const r2 = apply()(file);
  assert.equal(r2.status, "unchanged", JSON.stringify(r2));
  assert.ok(first.equals(fs.readFileSync(file)), "second run writes the same bytes");
});
caseEnd();

caseBegin("stale-block-replaced-in-place-same-bytes-as-append","hooks/lib/repo-ignore/managed-block.js");
test("stale-block-replaced-in-place-same-bytes-as-append", () => {
  const stale = fresh(["user-before", "", BEGIN, "stale-line", END, "user-after", ""].join("\n"));
  const r = apply()(stale);
  assert.equal(r.status, "updated", JSON.stringify(r));
  const body = read(stale);
  assert.equal(body, "user-before\n\n" + blockText("\n") + "user-after\n");
  assert.ok(!body.includes("stale-line"));
  assert.equal(apply()(stale).status, "unchanged");
  const appended = fresh("user-before\n");
  apply()(appended);
  const replacedOnly = fresh(["user-before", "", BEGIN, "stale-line", END, ""].join("\n"));
  apply()(replacedOnly);
  assert.equal(read(replacedOnly), read(appended), "append and replace write the same bytes");
});
caseEnd();

caseBegin("non-full-line-marker-is-not-a-marker", "hooks/lib/repo-ignore/managed-block.js");
test("non-full-line-marker-is-not-a-marker", () => {
  const file = fresh(`x ${BEGIN}\n`);
  assert.equal(apply()(file).status, "appended");
  assert.ok(read(file).startsWith(`x ${BEGIN}\n\n${BEGIN}\n`));
});
caseEnd();

function assertCorrupt(lines) {
  const content = lines.join("\n") + "\n";
  const file = fresh(content);
  const r = apply()(file);
  assert.equal(r.status, "corrupt", JSON.stringify(r));
  assert.equal(read(file), content, "file untouched");
}

caseBegin("corrupt-begin-without-end-not-rewritten", "hooks/lib/repo-ignore/managed-block.js");
test("corrupt-begin-without-end-not-rewritten", () => assertCorrupt(["u", BEGIN, "x"]));
caseEnd();

caseBegin("corrupt-end-before-begin-not-rewritten", "hooks/lib/repo-ignore/managed-block.js");
test("corrupt-end-before-begin-not-rewritten", () => assertCorrupt(["u", END, "x", BEGIN]));
caseEnd();

caseBegin("corrupt-two-begins-not-rewritten", "hooks/lib/repo-ignore/managed-block.js");
test("corrupt-two-begins-not-rewritten", () => assertCorrupt([BEGIN, "x", BEGIN, "y", END]));
caseEnd();

caseBegin("symlink-target-rewritten-and-link-kept", "hooks/lib/repo-ignore/managed-block.js");
test("symlink-target-rewritten-and-link-kept", (t) => {
  const target = fresh("user\n");
  const at = path.join(path.dirname(target), "link-ignore");
  try {
    fs.symlinkSync(target, at, "file");
  } catch (e) {
    if (process.platform === "win32" && SKIP_CODES.has(e.code)) return t.skip(`file symlink unavailable here (${e.code})`);
    throw e;
  }
  const r = apply()(at);
  assert.ok(["appended", "updated"].includes(r.status), JSON.stringify(r));
  assert.ok(fs.lstatSync(at).isSymbolicLink(), "the link itself is kept");
  assert.ok(read(target).includes(".claude/worktrees/\n"), "the link target holds the block");
});
caseEnd();

caseBegin("directory-target-is-error", "hooks/lib/repo-ignore/managed-block.js");
test("directory-target-is-error", () => {
  const dir = fresh();
  fs.mkdirSync(dir);
  const r = apply()(dir);
  assert.equal(r.status, "error", JSON.stringify(r));
  assert.ok(fs.statSync(dir).isDirectory());
});
caseEnd();

caseBegin("read-only-file-is-error-and-untouched", "hooks/lib/repo-ignore/managed-block.js");
test("read-only-file-is-error-and-untouched", (t) => {
  const file = fresh("user\n");
  fs.chmodSync(file, 0o444);
  t.after(() => fs.chmodSync(file, 0o644));
  let writable = true;
  try {
    fs.accessSync(file, fs.constants.W_OK);
  } catch (_e) {
    writable = false;
  }
  if (writable) return t.skip("running as a user that can write a 0444 file (root)");
  const r = apply()(file);
  assert.equal(r.status, "error", JSON.stringify(r));
  assert.equal(read(file), "user\n");
});
caseEnd();

caseBegin("throw-before-rename-keeps-original-file", "hooks/lib/repo-ignore/managed-block.js");
test("throw-before-rename-keeps-original-file", (t) => {
  const fn = apply();
  const file = fresh("user\n");
  const real = fs.renameSync;
  fs.renameSync = () => {
    throw Object.assign(new Error("injected rename failure"), { code: "EIO" });
  };
  t.after(() => {
    fs.renameSync = real;
  });
  let r;
  assert.doesNotThrow(() => {
    r = fn(file);
  }, "applyManagedBlock never throws");
  fs.renameSync = real;
  assert.equal(r.status, "error", JSON.stringify(r));
  assert.equal(read(file), "user\n", "original file intact");
  const left = fs.readdirSync(path.dirname(file)).filter((f) => f !== "ignore");
  assert.deepEqual(left, [], `no temp file left behind: ${left}`);
});
caseEnd();

caseBegin("file-mode-kept-after-atomic-rename", "hooks/lib/repo-ignore/managed-block.js");
test("file-mode-kept-after-atomic-rename", { skip: process.platform === "win32" ? "POSIX mode bits are not kept by NTFS" : false }, () => {
  const file = fresh("user\n");
  fs.chmodSync(file, 0o600);
  assert.equal(apply()(file).status, "appended");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});
caseEnd();

// Review C4: blank lines the user kept before the block are user content, never trimmed.
caseBegin("blank-lines-before-stale-block-kept-and-fixed-point", "hooks/lib/repo-ignore/managed-block.js");
test("blank-lines-before-stale-block-kept-and-fixed-point", () => {
  const pre = "user-a\n\n\nuser-b\n\n\n\n";
  const post = "user-after\n";
  const file = fresh(pre + `${BEGIN}\nstale-line\n${END}\n` + post);
  const r1 = apply()(file);
  assert.equal(r1.status, "updated", JSON.stringify(r1));
  const first = fs.readFileSync(file);
  assert.equal(first.toString("utf8"), pre + blockText("\n") + post, "lines before and after keep their bytes");
  const r2 = apply()(file);
  assert.equal(r2.status, "unchanged", JSON.stringify(r2));
  assert.ok(first.equals(fs.readFileSync(file)), "second run writes the same bytes");
});
caseEnd();

caseBegin("append-after-trailing-blank-lines-keeps-them-and-fixed-point", "hooks/lib/repo-ignore/managed-block.js");
test("append-after-trailing-blank-lines-keeps-them-and-fixed-point", () => {
  const pre = "user-a\n\n\n\n";
  const file = fresh(pre);
  const r1 = apply()(file);
  assert.equal(r1.status, "appended", JSON.stringify(r1));
  const first = fs.readFileSync(file);
  assert.equal(first.toString("utf8"), pre + blockText("\n"), "trailing blank lines kept, no extra separator");
  const r2 = apply()(file);
  assert.equal(r2.status, "unchanged", JSON.stringify(r2));
  assert.ok(first.equals(fs.readFileSync(file)), "second run writes the same bytes");
});
caseEnd();
