"use strict";

// CLI for bin/check-plans-dir-isolation.sh (#2512 stage 4).
// Exit 0 = clean (N- lines are informational), 1 = violation, 2 = usage error.
//   (no args)      isolation scan of <repo>/tests + residual token over tracked files
//   --staged       residual token over staged files; scan the index's tests/*.sh blobs
//                  only if a tests/*.sh is staged
//   --root <dir>   isolation scan of <dir> only
//   <file>...      isolation verdict for the named files only
//   --write-baseline  write the fixture git baseline from the tree (shrink only)
// The fixture git axes (G-) are judged against the baseline in tree and --staged mode only.

const fs = require("fs");
const path = require("path");
const { parseShell } = require("./shell-lines");
const { analyze, verdict, isViolation } = require("./classify");
const { sourceEdges } = require("./source-resolve");
const { buildGraph } = require("./source-graph");
const { addDeclaredEdges } = require("./declared-parents");
const { listShellFiles, readIndexShellFiles } = require("./scan");
const residual = require("./residual-token");
const { fixtureAxes, scopeKey } = require("./fixture-fragment");
const fixtureBaseline = require("./fixture-baseline");

// The module set may be copied into a throwaway repo, so the repo is located from here.
const SCRIPT_CHECKOUT_ROOT = path.resolve(__dirname, "..", "..");
const TESTS_RE = /^tests\/.*\.sh$/;

class UsageError extends Error {}

// Git Bash may hand over MSYS drive paths (C: as /c); Node's fs needs C:/... on Windows.
function nativePath(p) {
  const m = process.platform === "win32" && /^\/([A-Za-z])(\/.*)?$/.exec(p);
  return m ? `${m[1].toUpperCase()}:${m[2] || "/"}` : p;
}

const slash = (p) => p.split(path.sep).join("/");

function parseArgs(argv) {
  const opts = { staged: false, root: null, files: [], writeBaseline: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--staged") opts.staged = true;
    else if (a === "--write-baseline") opts.writeBaseline = true;
    else if (a === "--root") {
      if (i + 1 >= argv.length || argv[i + 1] === "") throw new UsageError("--root needs a directory");
      opts.root = argv[++i];
    } else if (a.startsWith("-")) throw new UsageError(`unknown option: ${a}`);
    else opts.files.push(a);
  }
  if (opts.files.length > 0 && (opts.staged || opts.root !== null)) {
    throw new UsageError("file arguments cannot be combined with --root or --staged");
  }
  if (opts.staged && opts.root !== null) throw new UsageError("--staged cannot be combined with --root");
  if (opts.writeBaseline && (opts.staged || opts.root !== null || opts.files.length > 0)) {
    throw new UsageError("--write-baseline cannot be combined with --staged, --root or file arguments");
  }
  if (opts.root !== null && !fs.statSync(nativePath(opts.root), { throwIfNoEntry: false })?.isDirectory()) {
    throw new UsageError(`--root is not a directory: ${opts.root}`);
  }
  for (const f of opts.files) {
    if (!fs.statSync(nativePath(f), { throwIfNoEntry: false })?.isFile()) throw new UsageError(`no such file: ${f}`);
  }
  return opts;
}

const readWorktree = (file) => fs.readFileSync(file, "utf8");

// loadUnits(files, read) → Map<absPath, { text, lines, facts, edges }> (the files are read, never run).
function loadUnits(files, read) {
  const units = new Map();
  for (const file of files) {
    if (units.has(file)) continue;
    const text = read(file).replace(/\r\n/g, "\n");
    const lines = parseShell(text);
    units.set(file, { text, lines, facts: analyze(lines, text), edges: sourceEdges(file, lines, SCRIPT_CHECKOUT_ROOT) });
  }
  addDeclaredEdges(units);
  return units;
}

// isolation(targets, universe, read) → { out, fixture }; targets: [{ abs, shown }], universe adds
// parent candidates; fixture is [{ shown, lines }] of the targets for the fixture git axes.
function isolation(targets, universe, read = readWorktree) {
  const units = loadUnits([...targets.map((t) => t.abs), ...universe], read);
  const graph = buildGraph(units);
  const out = [];
  for (const t of targets) {
    out.push(...verdict(t.shown, units.get(t.abs).facts, (kind) => graph.pinAt(t.abs, kind)));
  }
  return { out, fixture: targets.map((t) => ({ shown: t.shown, lines: units.get(t.abs).lines })) };
}

function scanRoot(root, shownBase) {
  const files = listShellFiles(root);
  const targets = files.map((abs) => ({ abs, shown: slash(path.relative(shownBase, abs)) }));
  return isolation(targets, []);
}

const plain = (r) => [...r.out, ...fixtureAxes(r.fixture)];

function collectStaged(only) {
  let staged = residual.stagedPaths(SCRIPT_CHECKOUT_ROOT);
  if (only !== null) staged = staged.filter((p) => only.has(p));
  const out = residual.stagedHits(SCRIPT_CHECKOUT_ROOT, staged);
  const stagedTests = staged.filter((p) => TESTS_RE.test(p));
  const baselineStaged = staged.includes(fixtureBaseline.baselineRel(SCRIPT_CHECKOUT_ROOT));
  let gLines = [];
  let inScope = () => false;
  if (stagedTests.length > 0) {
    // The commit carries the index, so every tests/*.sh is judged by its staged blob.
    const blobs = readIndexShellFiles(SCRIPT_CHECKOUT_ROOT, "tests");
    const targets = [...blobs.keys()].map((abs) => ({ abs, shown: slash(path.relative(SCRIPT_CHECKOUT_ROOT, abs)) }));
    const r = isolation(targets, [], (file) => blobs.get(file));
    out.push(...r.out);
    const scopes = new Set(stagedTests.map(scopeKey));
    inScope = (p) => scopes.has(scopeKey(p));
    gLines = fixtureAxes(r.fixture.filter((e) => inScope(e.shown)));
  }
  if (stagedTests.length > 0 || baselineStaged) {
    out.push(...fixtureBaseline.stagedVerdict({ repoRoot: SCRIPT_CHECKOUT_ROOT, gLines, inScope, stagedTests, baselineStaged }));
  }
  return out;
}

function collect(opts, only) {
  const testsRoot = path.join(SCRIPT_CHECKOUT_ROOT, "tests");
  if (opts.root !== null) {
    const root = path.resolve(nativePath(opts.root));
    return plain(scanRoot(root, root));
  }
  if (opts.files.length > 0) {
    const targets = opts.files.map((f) => ({ abs: path.resolve(nativePath(f)), shown: f.replace(/\\/g, "/") }));
    return plain(isolation(targets, listShellFiles(testsRoot)));
  }
  if (opts.staged) return collectStaged(only);
  const r = scanRoot(testsRoot, SCRIPT_CHECKOUT_ROOT);
  return [...r.out, ...fixtureBaseline.treeVerdict(fixtureAxes(r.fixture)), ...residual.trackedHits(SCRIPT_CHECKOUT_ROOT)];
}

// defaultProbe(env) → 0 WORKFLOW_OFF marker, 2 none (or no session in env), 3 probe error.
// Loaded lazily: a copied module set may lack the hooks tree.
function defaultProbe(env) {
  try {
    const { fromCfg, withQuietStderr } = require("../../hooks/pre-commit.d/lib/support");
    return withQuietStderr(() => {
      const raw = String(env.CLAUDE_CODE_SESSION_ID || "").trim();
      if (!raw) return 2;
      const sid = fromCfg(SCRIPT_CHECKOUT_ROOT, "hooks/workflow-state.js").resolveSessionId({ sessionIdFromInput: raw });
      if (!sid) return 2;
      return fromCfg(SCRIPT_CHECKOUT_ROOT, "hooks/lib/session-markers.js").isWorkflowOff(sid) ? 0 : 2;
    });
  } catch {
    return 3;
  }
}

// guardExit(probe, env, stderr) → whether the WORKFLOW_OFF exit lifts the G- violations.
function guardExit(probe, env, stderr) {
  const rc = probe(env);
  if (rc === 0) {
    stderr.write("check-plans-dir-isolation: WORKFLOW_OFF session marker — fixture git guard bypassed\n");
    return true;
  }
  if (rc !== 2) stderr.write(`check-plans-dir-isolation: probe failed (rc=${rc}) — fixture git guard still applied\n`);
  return false;
}

// run({ argv, stagedPaths, env, probeWorkflowOff, stdout, stderr }) -> rc; the repo judged is this
// module's checkout, never cwd. stagedPaths, when given, limits --staged to those paths (merge narrowing).
function run({ argv = [], stagedPaths = null, env = process.env, probeWorkflowOff = defaultProbe, stdout = process.stdout, stderr = process.stderr } = {}) {
  let lines;
  try {
    const opts = parseArgs(argv);
    if (opts.writeBaseline) {
      const r = scanRoot(path.join(SCRIPT_CHECKOUT_ROOT, "tests"), SCRIPT_CHECKOUT_ROOT);
      return fixtureBaseline.writeBaseline(fixtureAxes(r.fixture), stderr);
    }
    lines = collect(opts, stagedPaths === null ? null : new Set(stagedPaths));
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    stderr.write(`check-plans-dir-isolation: ${e.message}\n`);
    return 2;
  }
  lines.sort();
  if (lines.length > 0) stdout.write(lines.join("\n") + "\n");
  const isolationHits = lines.filter((l) => isViolation(l) && !l.startsWith("G-")).length;
  let guardHits = lines.filter((l) => l.startsWith("G-")).length;
  if (guardHits > 0 && guardExit(probeWorkflowOff, env, stderr)) guardHits = 0;
  if (isolationHits > 0) {
    stderr.write(
      `check-plans-dir-isolation: ${isolationHits} violation(s). Pin WORKFLOW_STATE_DIR and ` +
        "WORKFLOW_PLANS_DIR once at top level before the first exec (rules/test/fixture-isolation.md).\n",
    );
  }
  if (guardHits > 0) {
    stderr.write(
      `check-plans-dir-isolation: ${guardHits} fixture git guard violation(s). Write git -C "\${VAR:?}" and ` +
        'mark fragments (rules/test/fixture-isolation.md "Guard fixture git calls").\n',
    );
  }
  return isolationHits + guardHits > 0 ? 1 : 0;
}

module.exports = { run };

if (require.main === module) process.exitCode = run({ argv: process.argv.slice(2) });
