"use strict";
// bin/lib/audit-test-debt/lines.js — reads one tests/run-all.sh output into the test debt audit's run
// record (#2488). Only column-0 lines are run-level: an indented line is a child test's own output.
// FAIL lines are read by test-runner's parseFailingTests / parseFailingExits, so the audit and the
// runner never disagree on what failed.
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { bashPath } = require("../bash-path");

const { parseFailingTests, parseFailingExits } =
  require(path.join(__dirname, "..", "..", "worker-dispatch", "workers", "test-runner.js"));

const XFAIL_RE = /^XFAIL: (\S+?)(?:::(\S+))? \(exit \d+\)\s*$/;
const XPASS_RE = /^XPASS: (\S+?)(?:::(\S+))? \(test-debt-ledger\)\s*$/;
const TIMEOUT_RE = /^TIMEOUT: (\S+)(?: \(\d+s\))?\s*$/;
const UNRUNNABLE_RE = /^UNRUNNABLE: (\S+)(?: \(.*\))?\s*$/;
const PASS_RE = /^PASS: (\S+)\s*$/;
const SKIP_RE = /^SKIP: (\S+)\s*$/;

// The drive form ("C:/<path>") and the MSYS form (a slash, then the drive letter) both become the MSYS form (drive letter lower-cased), so a Windows-form root matches the
// MSYS-form paths run-all prints under --all (its TARGET_ROOT went through cygpath -u), and back.
const driveCanon = (s) => s.replace(/^([A-Za-z]):(?=\/|$)/, (_, d) => `/${d.toLowerCase()}`)
  .replace(/^\/([A-Za-z])(?=\/|$)/, (_, d) => `/${d.toLowerCase()}`);

const MOUNT_FORM = /^\/(?![A-Za-z](\/|$))/;
const mountCache = new Map();

// mountPrefix(root, env) -> on win32, root as the Git Bash of env names it (`cygpath -u`, a mount such as /tmp
// included) plus "/", once per bash and root; null elsewhere. A failure throws: a path left absolute would drop tests.
function mountPrefix(root, env) {
  if (process.platform !== "win32") return null;
  const bash = bashPath(env);
  const key = `${bash}\n${root}`;
  if (!mountCache.has(key)) {
    const r = spawnSync(bash, ["-c", 'cygpath -u "$1"', "_", root],
      { env, encoding: "utf8", timeout: 30000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const out = String(r.stdout || "").trim();
    if (r.error || r.status !== 0 || !out.startsWith("/")) {
      const why = r.error ? r.error.code || r.error.message : `exit ${r.status}`;
      throw new Error(`Git Bash's form of the checkout path is unknown (cygpath -u: ${why}); nothing is published`);
    }
    mountCache.set(key, out.replace(/\/+$/, "") + "/");
  }
  return mountCache.get(key);
}

// relTo(root, env?) -> the one path normaliser of this module: a run-all path made checkout-relative
// ("\" -> "/", the root prefix in drive, MSYS or mount form and every leading "./" removed). No root: unchanged.
// env (default process.env) must be the one the output's script ran with: its bash decides the mount form.
function relTo(root, env) {
  if (root === undefined || root === null || root === "") return (p) => p;
  const prefix = driveCanon(String(root).replace(/\\/g, "/")).replace(/\/+$/, "") + "/";
  return (p) => {
    let s = String(p).replace(/\\/g, "/");
    const c = driveCanon(s);
    if (c.startsWith(prefix)) s = c.slice(prefix.length);
    else if (MOUNT_FORM.test(s)) {
      const m = mountPrefix(String(root), env);
      if (m && s.startsWith(m)) s = s.slice(m.length);
    }
    while (s.startsWith("./")) s = s.slice(2);
    return s;
  };
}

// parseRunOutput(text, root?, env?) -> {fail:[{path, exit}], xfail:[{path, case}], xpass:[{path, case}],
// timeout:[path], unrunnable:[path], pass:[path], skip:[path], hits:[line]}; a file-form XFAIL/XPASS has case
// "(file)". Every path is relative to root when root is given (relTo); hits stay the raw lines.
function parseRunOutput(text, root, env) {
  const rel = relTo(root, env);
  const unit = (m) => ({ path: rel(m[1]), case: m[2] || "(file)" });
  const all = String(text || "").split(/\r?\n/);
  const out = { fail: [], xfail: [], xpass: [], timeout: [], unrunnable: [], pass: [], skip: [], hits: [] };
  for (const line of all) {
    let m;
    if ((m = PASS_RE.exec(line))) out.pass.push(rel(m[1]));
    else if ((m = SKIP_RE.exec(line))) out.skip.push(rel(m[1]));
    else if ((m = XFAIL_RE.exec(line))) out.xfail.push(unit(m));
    else if ((m = XPASS_RE.exec(line))) out.xpass.push(unit(m));
    else if ((m = TIMEOUT_RE.exec(line))) out.timeout.push(rel(m[1]));
    else if ((m = UNRUNNABLE_RE.exec(line))) out.unrunnable.push(rel(m[1]));
    else if (line.startsWith("HIT:")) out.hits.push(line);
  }
  const exits = parseFailingExits(all);
  const seen = new Set();
  for (const p of parseFailingTests(all)) {
    const r = rel(p);
    if (seen.has(r)) continue;
    seen.add(r);
    out.fail.push({ path: r, exit: Object.prototype.hasOwnProperty.call(exits, p) ? exits[p] : null });
  }
  return out;
}

// passPaths(text, root?, env?) — the files run-all reported PASS (column 0), for the audit's last-ok record;
// relative to root when root is given (relTo).
function passPaths(text, root, env) {
  const rel = relTo(root, env);
  return String(text || "").split(/\r?\n/).map((l) => PASS_RE.exec(l)).filter(Boolean).map((m) => rel(m[1]));
}

// observedPaths(parsed) — every path the run reported PASS, FAIL, XFAIL, XPASS, TIMEOUT or UNRUNNABLE
// (column 0 only, as parseRunOutput reads them); a path once per report line.
function observedPaths(parsed) {
  return parsed.pass.concat(parsed.fail.map((f) => f.path), parsed.xfail.map((x) => x.path), parsed.xpass.map((x) => x.path),
    parsed.timeout, parsed.unrunnable);
}

// seenPaths(parsed) — observedPaths plus SKIP: a skipped path counts as observed but is never judged (#3291).
function seenPaths(parsed) {
  return observedPaths(parsed).concat(parsed.skip || []);
}

module.exports = { parseRunOutput, passPaths, observedPaths, seenPaths, relTo };
