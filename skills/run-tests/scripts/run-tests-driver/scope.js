"use strict";
// The one range of changes the Tier 2 judgment reads (#3275), from the resolver bin/select-tests.sh uses too.
// Paths are listed with -z and passed after --, so a line break or a leading dash in a name does no harm.

const path = require("node:path");
const F = require("../../../../bin/lib/skill-driver/frame");

const { line, raw, quoted, parseKv, whyOf, stop } = F;
const RESOLVER = "bin/resolve-merge-base.sh";

// chooseRange({baseIsHead, baseSha, headSha}): an absent base_is_head compares the shas and is never read as false.
function chooseRange({ baseIsHead, baseSha, headSha }) {
  if (baseIsHead === "true") return { range: "working-tree", reason: "base_is_head=true: the branch has no own commits, so the working tree against HEAD is the change" };
  if (baseIsHead === "false") return { range: "committed", reason: "base_is_head=false: the committed range <base>...HEAD is the change" };
  if (baseSha && headSha && baseSha === headSha) return { range: "working-tree", reason: "base_is_head absent: base equals HEAD, so the working tree against HEAD is the change" };
  return { range: "committed", reason: "base_is_head absent: base differs from HEAD, so the committed range <base>...HEAD is the change" };
}

const git = (cwd, args) => F.exec("git", ["-C", cwd, ...args]);
function gitOk(cwd, args) {
  const r = git(cwd, args);
  return r.code === 0 ? r.out : stop(whyOf(`git ${args[0]}`, r));
}
const shaOf = (cwd, ref) => git(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).out.trim();
const nulList = (s) => s.split("\0").filter((p) => p !== "");
const untrackedFiles = (cwd) => nulList(gitOk(cwd, ["ls-files", "--others", "--exclude-standard", "-z"]));

function changedFiles(cwd, { range, base }) {
  if (range === "committed") return nulList(gitOk(cwd, ["diff", "--name-only", "-z", `${base}...HEAD`]));
  return [...new Set([...nulList(gitOk(cwd, ["diff", "HEAD", "--name-only", "-z"])), ...untrackedFiles(cwd)])];
}

// Files shaped like credentials stay out of the diff body: untracked files are the least vetted of all.
const CREDENTIAL_RE = /^(\.env(\..*)?|.*\.(pem|key|p12|pfx|keystore|jks)|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|credentials(\.json)?|.*secrets?\.(json|ya?ml|env))$/i;
const isCredentialShaped = (p) => CREDENTIAL_RE.test(path.posix.basename(String(p).replace(/\\/g, "/")));

function diffBody(cwd, { range, base }, files) {
  if (files.length === 0) return "";
  if (range === "committed") return gitOk(cwd, ["diff", `${base}...HEAD`, "--", ...files]);
  const untracked = new Set(untrackedFiles(cwd));
  // --no-index exits 1 when the files differ, so its status is no error.
  return files.map((p) => (untracked.has(p) ? git(cwd, ["diff", "--no-index", "--", "/dev/null", p]).out : gitOk(cwd, ["diff", "HEAD", "--", p]))).join("");
}

// scopeOf(c, cwd) -> {changed, body}: the changed files and the lines that show them.
function scopeOf(c, cwd) {
  const r = c.cli(RESOLVER, ["--format", "kv"], { cwd });
  const { base = "", base_is_head: baseIsHead } = parseKv(r.out);
  if (r.code !== 0 || !base) stop(whyOf(RESOLVER, r));
  const { range, reason } = chooseRange({ baseIsHead, baseSha: shaOf(cwd, base), headSha: shaOf(cwd, "HEAD") });
  const changed = changedFiles(cwd, { range, base });
  const text = diffBody(cwd, { range, base }, changed.filter((p) => !isCredentialShaped(p)));
  return { changed, body: [line("RANGE", range), line("RANGE_REASON", reason), line("BASE", base),
    changed.map((p) => raw(`${isCredentialShaped(p) ? "EXCLUDED" : "CHANGED"}=${JSON.stringify(p)}`)), raw("DIFF_BODY:"), quoted(text, "DIFF")] };
}

module.exports = { chooseRange, changedFiles, isCredentialShaped, shaOf, scopeOf };
