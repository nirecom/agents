"use strict";
// The gate's child processes (#3275). Every call is spawnSync with an argv array and no shell, so
// none can be chained, piped or env-prefixed. Each step returns {out} or {halt: [reason, detail]}.

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..", "..", "..", "..").replace(/\\/g, "/");
const CHILD_TIMEOUT_MS = 570000; // under the gate step's 600000 Bash timeout
const APPEND_DOC = path.join(ROOT, "skills", "_shared", "test-design", "append-vs-new.md");

function call(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", timeout: CHILD_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
  const timedOut = Boolean(r.error && r.error.code === "ETIMEDOUT");
  return { status: timedOut ? "timeout" : r.status, out: String(r.stdout || "").replace(/\r/g, ""), err: String(r.stderr || "").trim() };
}
const bash = (rel, args, cwd) => call("bash", [ROOT + "/" + rel, ...args], cwd);
const halt = (reason, r, what) => ({ halt: [reason, what + " exited " + r.status + (r.err ? ": " + r.err : "")] });

// resolveSession(given) -> {session} ("" = no session) | {halt}. Exit 2 alone means no session.
function resolveSession(given) {
  if (given !== undefined) return { session: given };
  const r = bash("bin/resolve-session-id", [], process.cwd());
  if (r.status === 0) return { session: r.out.trim() };
  if (r.status === 2) return { session: "" };
  return halt("session-resolver-fault", r, "bin/resolve-session-id");
}

// resolveWorktree(session) -> {worktree} ("" for NOSTATE: the scripts fall back to the CWD) | {halt}.
function resolveWorktree(session) {
  const r = bash("bin/resolve-worktree-path", session ? ["--session", session] : [], process.cwd());
  if (r.status !== 0) return halt("worktree-resolver-error", r, "bin/resolve-worktree-path");
  const wt = r.out.trim();
  return { worktree: wt === "NOSTATE" ? "" : wt, unresolved: wt === "" };
}

// addedTests(cwd) -> {added: tests/ paths newly added} | {unresolved} | {halt}.
function addedTests(cwd) {
  const r = bash("skills/review-tests/scripts/select-staged-files.sh", ["--added-only"], cwd);
  if (r.status === 3) return { unresolved: true };
  if (r.status !== 0) return halt("staged-listing-error", r, "select-staged-files.sh --added-only");
  return { added: r.out.split("\n").map((s) => s.trim()).filter((s) => s.startsWith("tests/")) };
}

// queryCap() -> the per-invocation query cap append-vs-new.md owns.
function queryCap() {
  const m = /Cap one invocation at (\d+) queries/.exec(fs.readFileSync(APPEND_DOC, "utf8"));
  return m ? Number(m[1]) : 0;
}

// appendRows(added, worktree, cwd) -> {out: TSV rows} | {halt}; batches of repeated --test-file.
function appendRows(added, worktree, cwd) {
  if (added.length === 0) return { out: "" };
  const cap = queryCap();
  if (!cap) return { halt: ["append-cap-missing", APPEND_DOC + " no longer states the per-invocation query cap"] };
  let out = "";
  for (let i = 0; i < added.length; i += cap) {
    const args = ["--with-language", "--with-time"].concat(added.slice(i, i + cap).flatMap((p) => ["--test-file", p]));
    if (worktree) args.push("--root", worktree);
    const r = bash("bin/find-tests-for-source.sh", args, cwd);
    // exit 4: no host test lane freed within the wait cap.
    if (r.status !== 0) return halt(r.status === 4 ? "test-lane-wait-cap" : "find-tests-error", r, "find-tests-for-source.sh");
    out += r.out;
  }
  return { out };
}

function caseMarkers(added, cwd) {
  if (added.length === 0) return { out: "" };
  const r = bash("bin/check-case-markers.sh", added, cwd);
  if (r.status !== 0 && r.status !== 1) return halt("case-markers-error", r, "check-case-markers.sh");
  return { out: r.out };
}

function heavyTests(worktree, cwd) {
  const r = bash("skills/review-tests/scripts/check-heavy-tests.sh", worktree ? ["--root", worktree] : [], cwd);
  if (r.status !== 0) return halt("heavy-check-error", r, "check-heavy-tests.sh");
  return { out: r.out };
}

function languageCoverage(cwd) {
  const r = call(process.execPath, [ROOT + "/bin/test-language-coverage", "--branch"], cwd);
  if (r.status !== 0) return halt("coverage-error", r, "test-language-coverage --branch");
  return { out: r.out };
}

// tagsReader(cwd) -> tagsOf(query): the file's `# Tags:` (or `// Tags:`) value, "" when unreadable.
function tagsReader(cwd) {
  return (query) => {
    try {
      const head = fs.readFileSync(path.join(cwd, query), "utf8").split("\n").slice(0, 15).join("\n");
      const m = /^\s*(?:#|\/\/)\s*Tags:\s*(.*)$/m.exec(head);
      return m ? m[1] : "";
    } catch (_) {
      return "";
    }
  };
}

module.exports = { resolveSession, resolveWorktree, addedTests, appendRows, caseMarkers, heavyTests, languageCoverage, tagsReader };
