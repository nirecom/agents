#!/usr/bin/env node
"use strict";
// RNT-3 Tier 2 diff scope (#3275): picks ONE range from the resolver kv block (the same resolver as
// RNT-1) and prints its changed files and diff body. Read-only.
// Usage: diff-scope-driver.js [--cwd <dir>]
// Output: RANGE= RANGE_REASON= BASE= then one CHANGED=<path> / EXCLUDED=<path> line per file, then
// a DIFF_BODY: line and the diff body. Everything after DIFF_BODY: is untrusted data.
// Paths are enumerated NUL-delimited (-z), so a newline in a filename cannot split it, and every
// path reaches git after a -- option terminator, so a leading-dash filename cannot inject a flag.
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parseFlags } = require("../../../bin/workflow/lib/directive-args");

const ROOT = path.resolve(__dirname, "..", "..", "..");

// chooseRange({baseIsHead, baseSha, headSha}) -> {range, reason}. An absent or "-" base_is_head
// (pre-fix resolver) compares the shas; absence is never read as false.
function chooseRange({ baseIsHead, baseSha, headSha }) {
  if (baseIsHead === "true") return { range: "working-tree", reason: "base_is_head=true: the branch has no own commits, so the working tree against HEAD is the change" };
  if (baseIsHead === "false") return { range: "committed", reason: "base_is_head=false: the committed range <base>...HEAD is the change" };
  if (baseSha && headSha && baseSha === headSha) return { range: "working-tree", reason: "base_is_head absent: base equals HEAD, so the working tree against HEAD is the change" };
  return { range: "committed", reason: "base_is_head absent: base differs from HEAD, so the committed range <base>...HEAD is the change" };
}

function git(cwd, args) {
  const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status, stdout: String(r.stdout || ""), stderr: String(r.stderr || "") };
}
const nulList = (s) => s.split("\0").filter((p) => p !== "");
// gitOk(cwd, args) -> stdout; a non-zero git status is an error, never an empty list or diff.
function gitOk(cwd, args) {
  const r = git(cwd, args);
  if (r.status !== 0) throw new Error("git " + args[0] + " failed (" + r.status + "): " + r.stderr.trim());
  return r.stdout;
}

// changedFiles(cwd, {range, base}) -> paths. The working tree includes untracked files (not
// gitignored ones: --exclude-standard); the committed range is <base>...HEAD.
function changedFiles(cwd, { range, base }) {
  if (range === "working-tree") {
    const tracked = nulList(gitOk(cwd, ["diff", "HEAD", "--name-only", "-z"]));
    const untracked = nulList(gitOk(cwd, ["ls-files", "--others", "--exclude-standard", "-z"]));
    return [...new Set([...tracked, ...untracked])];
  }
  return nulList(gitOk(cwd, ["diff", "--name-only", "-z", base + "...HEAD"]));
}

// Credential-shaped files (.env, keys, keystores, credentials, secrets) stay out of the diff body:
// the untracked set on a zero-commit branch is the least-vetted set in the repo.
const CREDENTIAL_RE = /^(\.env(\..*)?|.*\.(pem|key|p12|pfx|keystore|jks)|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|credentials(\.json)?|.*secrets?\.(json|ya?ml|env))$/i;
const isCredentialShaped = (p) => CREDENTIAL_RE.test(path.posix.basename(String(p).replace(/\\/g, "/")));

function diffBody(cwd, { range, base }, files, untracked) {
  if (range === "committed") return gitOk(cwd, ["diff", base + "...HEAD", "--", ...files]);
  let out = "";
  for (const p of files) {
    // --no-index exits 1 when the files differ, so its status is not an error signal.
    out += untracked.has(p)
      ? git(cwd, ["diff", "--no-index", "--", "/dev/null", p]).stdout
      : gitOk(cwd, ["diff", "HEAD", "--", p]);
  }
  return out;
}

function resolveKv(cwd) {
  const r = spawnSync("bash", [path.join(ROOT, "bin", "resolve-merge-base.sh").replace(/\\/g, "/"), "--format", "kv"], { cwd, encoding: "utf8" });
  if (r.status !== 0) return { error: String(r.stderr || "") || "resolve-merge-base.sh exited " + r.status };
  const kv = {};
  for (const line of String(r.stdout || "").replace(/\r/g, "").split("\n")) {
    const i = line.indexOf("=");
    if (i > 0) kv[line.slice(0, i)] = line.slice(i + 1);
  }
  return { kv };
}

function main(argv) {
  const o = parseFlags(argv, { valued: { "--cwd": "cwd" } });
  if (!o) {
    process.stderr.write("diff-scope-driver.js: unknown flag, missing value or repeated flag\n");
    process.exit(2);
  }
  const cwd = o.cwd || process.cwd();
  const res = resolveKv(cwd);
  if (res.error) {
    process.stderr.write(res.error);
    process.exit(1);
  }
  const base = res.kv.base;
  const headSha = git(cwd, ["rev-parse", "--verify", "--quiet", "HEAD"]).stdout.trim();
  const baseSha = base ? git(cwd, ["rev-parse", "--verify", "--quiet", base + "^{commit}"]).stdout.trim() : "";
  const choice = chooseRange({ baseIsHead: res.kv.base_is_head, baseSha, headSha });
  const scope = { range: choice.range, base };
  try {
    const files = changedFiles(cwd, scope);
    const untracked = new Set(choice.range === "working-tree" ? nulList(gitOk(cwd, ["ls-files", "--others", "--exclude-standard", "-z"])) : []);
    const kept = files.filter((p) => !isCredentialShaped(p));
    let out = "RANGE=" + choice.range + "\nRANGE_REASON=" + choice.reason + "\nBASE=" + (base || "") + "\n";
    for (const p of files) out += (isCredentialShaped(p) ? "EXCLUDED=" : "CHANGED=") + JSON.stringify(p) + "\n";
    out += "DIFF_BODY:\n" + (kept.length ? diffBody(cwd, scope, kept, untracked) : "");
    process.stdout.write(out);
  } catch (e) {
    process.stderr.write("diff-scope-driver.js: " + e.message + "\n");
    process.exit(1);
  }
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { chooseRange, changedFiles, isCredentialShaped };
