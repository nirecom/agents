"use strict";

// Judges whether a merged PR needs an installer rerun (#3353), from how each changed file is
// deployed: install/deployed-sources.txt (its header owns the format), not the file's location.
// argv[2]: PR number. argv[3]: the PR-side worktree path.
// stdout: one line `installer_rerun=<required|not_required>|<reason>`. Always exits 0.
// "Before" is the merge-base commit's tree, "after" the worktree's files; both declarations
// count, and one required finding is enough. Missing information never reads as not_required.

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const { interpreterOfText } = require(path.resolve(__dirname, "../../../hooks/lib/allow-command-list.js"));
const { normalizeCwd } = require(path.resolve(__dirname, "../../../hooks/lib/path-normalize.js"));

const TIMEOUT_MS = 30000;
const MAX_BUFFER = 256 * 1024 * 1024;
const SHA_RE = /^[0-9a-f]{40,64}$/;
const DECL_REL = "install/deployed-sources.txt";
const ENTRY_INSTALLERS = ["install.ps1", "install.sh"];
const NO_RERUN_ROLES = new Set(["runtime-data", "docs", "unreached"]);

const REASON_INSTALL = "installer script modified in PR";
const REASON_SOURCE = "installer-deployed source modified in PR";
const REASON_UNKNOWN = "installer rerun could not be judged";

const required = (reason) => `installer_rerun=required|${reason}`;
const NOT_REQUIRED = "installer_rerun=not_required|";

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, {
    cwd, encoding: "utf8", timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER, windowsHide: true,
  });
  if (r.error || r.status !== 0) throw new Error(`${cmd} ${args[0]} failed`);
  return r.stdout;
}

// gh expands {owner}/{repo} from its cwd, so every call runs in the worktree.
const ghApi = (wt, endpoint, ...rest) => run("gh", ["api", `repos/{owner}/{repo}/${endpoint}`, ...rest], wt);

function fetchFiles(wt, pr) {
  const out = ghApi(wt, `pulls/${pr}/files?per_page=100`, "--paginate", "--jq", ".[] | {filename, status, previous_filename}");
  const files = out.split("\n").filter((l) => l.trim() !== "").map((l) => JSON.parse(l));
  const bad = (v) => typeof v !== "string" || v === "";
  if (files.some((f) => bad(f.filename) || bad(f.status))) throw new Error("bad file entry");
  return files;
}

function fetchPull(wt, pr) {
  const pull = JSON.parse(ghApi(wt, `pulls/${pr}`, "--jq", "{base: .base.sha, head: .head.sha, changed_files}"));
  if (!SHA_RE.test(pull.base) || !SHA_RE.test(pull.head)) throw new Error("bad pull sha");
  return pull;
}

function fetchMergeBase(wt, pull) {
  const sha = ghApi(wt, `compare/${pull.base}...${pull.head}`, "--jq", ".merge_base_commit.sha").trim();
  if (!SHA_RE.test(sha)) throw new Error("bad merge-base sha");
  return sha;
}

// A rename counts as removing the old path and adding the new one; a copy leaves its origin as is.
function changedPaths(files) {
  const paths = new Set();
  for (const f of files) {
    paths.add(f.filename);
    if (f.status === "renamed") {
      if (typeof f.previous_filename !== "string") throw new Error("rename without a previous path");
      paths.add(f.previous_filename);
    }
  }
  return [...paths];
}

// A side answers kind(rel) -> "file" | "dir" | null and read(rel) -> text (throws when unreadable).
function commitSide(wt, sha) {
  const kinds = new Map();
  for (const rec of run("git", ["-C", wt, "ls-tree", "-r", "-t", "-z", "--full-tree", sha], wt).split("\0")) {
    if (rec === "") continue;
    const tab = rec.indexOf("\t");
    kinds.set(rec.slice(tab + 1), rec.slice(0, tab).split(" ")[1] === "blob" ? "file" : "dir");
  }
  return {
    kind: (rel) => kinds.get(rel) || null,
    read: (rel) => run("git", ["-C", wt, "cat-file", "blob", `${sha}:${rel}`], wt),
  };
}

// Names come from readdir, not stat, so a case-only rename also shows on a case-insensitive disk.
function worktreeSide(wt) {
  const listings = new Map();
  const list = (dir) => {
    if (!listings.has(dir)) {
      const entries = fs.readdirSync(path.join(wt, dir), { withFileTypes: true });
      listings.set(dir, new Map(entries.map((e) => [e.name, e.isDirectory() ? "dir" : "file"])));
    }
    return listings.get(dir);
  };
  const kind = (rel) => {
    if (rel === ".") return "dir";
    const parent = path.posix.dirname(rel);
    return kind(parent) === "dir" ? list(parent).get(path.posix.basename(rel)) || null : null;
  };
  return { kind, read: (rel) => fs.readFileSync(path.join(wt, rel), "utf8") };
}

const contentLines = (text) => text.split("\n").map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("#"));

function parseDeclaration(text) {
  return contentLines(text).map((line) => {
    const cols = line.split(/\s+/);
    const [role, rel, need] = cols;
    // Any other spelling of a path would match nothing and so read as "no rerun".
    const wellFormed = cols.length === 3 && (need === "required" || need === "optional")
      && !/^[A-Za-z]:|\\/.test(rel)
      && !rel.replace(/\/$/, "").split("/").some((seg) => seg === "" || seg === "." || seg === "..");
    if (!wellFormed) throw new Error(`malformed declaration line: ${line}`);
    return { role, rel, optional: need === "optional" };
  });
}

function launcherListPaths(side, row) {
  if (row.optional && side.kind(row.rel) === null) return new Set();
  return new Set(contentLines(side.read(row.rel)).map((name) => `bin/${name}`));
}

// A directory is declared with a trailing `/` and a file without; a mismatch would match nothing.
function checkShape(side, row) {
  const isDirRow = row.rel.endsWith("/");
  const kind = side.kind(isDirRow ? row.rel.slice(0, -1) : row.rel);
  if (kind !== null && (kind === "dir") !== isDirRow) throw new Error(`file/directory mismatch: ${row.rel}`);
}

function loadDeclaration(side) {
  return parseDeclaration(side.read(DECL_REL)).map((row) => {
    checkShape(side, row);
    return row.role === "launcher-list" ? { ...row, listed: launcherListPaths(side, row) } : row;
  });
}

function existenceChanged(sides, rel) {
  const [want, target] = rel.endsWith("/") ? ["dir", rel.slice(0, -1)] : ["file", rel];
  return (sides.before.kind(target) === want) !== (sides.after.kind(target) === want);
}

function launcherChanged(sides, rel) {
  if (existenceChanged(sides, rel)) return true;
  const [before, after] = [sides.before, sides.after].map((side) => interpreterOfText(side.read(rel)));
  if (before === null || after === null) throw new Error(`unknown interpreter: ${rel}`);
  return before !== after;
}

const covers = (row, rel) => (row.rel.endsWith("/") ? rel.startsWith(row.rel) : rel === row.rel);

function rowNeedsRerun(sides, row, rel) {
  if (row.role === "launcher-list") {
    return covers(row, rel) || (row.listed.has(rel) && launcherChanged(sides, rel));
  }
  if (!covers(row, rel) || NO_RERUN_ROLES.has(row.role)) return false;
  if (row.role === "symlink-source") return existenceChanged(sides, row.rel);
  if (row.role === "launcher-source") return launcherChanged(sides, rel);
  return true;
}

function pathNeedsRerun(sides, rows, rel) {
  const matching = rows.filter((row) => covers(row, rel) || (row.listed && row.listed.has(rel)));
  if (matching.length === 0) return rel.startsWith("install/");
  let failure = null;
  for (const row of matching) {
    try {
      if (rowNeedsRerun(sides, row, rel)) return true;
    } catch (e) {
      failure = e;
    }
  }
  if (failure) throw failure;
  return false;
}

// The sides whose declaration classifies a path: those holding it as a file, or, for a
// submodule (a directory on disk), those holding it at all.
function sidesHolding(sides, rel) {
  const names = ["before", "after"];
  const asFile = names.filter((n) => sides[n].kind(rel) === "file");
  return asFile.length > 0 ? asFile : names.filter((n) => sides[n].kind(rel) !== null);
}

function judgeBySides(sides, paths, complete) {
  let judged = complete;
  const attempt = (fn, fallback) => {
    try {
      return fn();
    } catch (_e) {
      judged = false;
      return fallback;
    }
  };
  const rows = {
    before: attempt(() => loadDeclaration(sides.before), null),
    after: attempt(() => loadDeclaration(sides.after), null),
  };
  // A side without a usable declaration outranks any hit the other side yields.
  if (rows.before === null || rows.after === null) return required(REASON_UNKNOWN);
  const hits = paths.filter((rel) => {
    const holding = attempt(() => sidesHolding(sides, rel), []);
    if (holding.length === 0) judged = false;
    return holding.some((n) => attempt(() => pathNeedsRerun(sides, rows[n], rel), false));
  });
  if (hits.some((rel) => rel.startsWith("install/"))) return required(REASON_INSTALL);
  if (hits.length > 0) return required(REASON_SOURCE);
  return judged ? NOT_REQUIRED : required(REASON_UNKNOWN);
}

function judge(pr, worktreeArg) {
  if (!/^\d+$/.test(pr || "") || !worktreeArg) throw new Error("missing argument");
  const wt = normalizeCwd(worktreeArg);
  if (!fs.statSync(wt).isDirectory()) throw new Error("worktree is not a directory");

  const files = fetchFiles(wt, pr);
  const paths = changedPaths(files);
  const entry = ENTRY_INSTALLERS.find((name) => paths.some((p) => path.posix.basename(p) === name));
  if (entry) return required(`${entry} modified in PR`);

  const pull = fetchPull(wt, pr);
  // A cut-off list can still prove "required", never "not required".
  const complete = files.length === pull.changed_files;
  const sides = { before: commitSide(wt, fetchMergeBase(wt, pull)), after: worktreeSide(wt) };
  const hasInstaller = ENTRY_INSTALLERS.some((name) => sides.before.kind(name) !== null || sides.after.kind(name) !== null);
  if (!hasInstaller) return complete ? NOT_REQUIRED : required(REASON_UNKNOWN);
  return judgeBySides(sides, paths, complete);
}

let line;
try {
  line = judge(process.argv[2], process.argv[3]);
} catch (_e) {
  line = required(REASON_UNKNOWN);
}
process.stdout.write(`${line}\n`);
