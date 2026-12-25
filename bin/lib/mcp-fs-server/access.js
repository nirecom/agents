"use strict";
// bin/lib/mcp-fs-server/access.js — the one place that decides whether a path may be shown to a reviewer (#2929 Step 20-1).
// Every judgement returns { status, ... }: "ok", "denied" (outside the root or a denied name), "missing", "too-large",
// "binary", "unreadable". All but "ok" carry the message for the reply; all but "denied" carry rel, the
// repo-relative path in "/" form. A refusal has one wording, so it never tells whether the path exists, and
// whatever cannot be decided is refused.

const fs = require("node:fs");
const path = require("node:path");
const { normalizeCwd } = require("../../../hooks/lib/path-normalize");

const WIN32 = process.platform === "win32";
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const BINARY_PROBE_BYTES = 8192;

const DENIED_SEGMENTS = new Set([".git", ".ssh"]);
const DENIED_NAMES = new Set([
  "worktree_notes.md", ".netrc", ".npmrc", ".pypirc", ".gitconfig", ".private-info-blocklist", ".private-info-allowlist",
]);
const DENIED_PATTERNS = [
  /^\.env(\..+)?$/,
  /\.env$/,
  /^id_(rsa|dsa|ecdsa|ed25519|xmss)$/,
  /\.(key|pem|p12|pfx|crt|cer|der|keystore|jks|gpg|asc|ppk|kdbx)$/,
];
// A name Windows may have generated for another file (ENV~1 for .env.js).
const SHORT_NAME = /^[^.]{0,6}~\d{1,6}(\.[^.]{0,3})?$/;

const toPosix = (rel) => rel.split(path.sep).join("/");
const isMissing = (err) => Boolean(err) && (err.code === "ENOENT" || err.code === "ENOTDIR");
// shown(asked) — the asked path as a message may repeat it: one line, no control characters.
// eslint-disable-next-line no-control-regex
const shown = (asked) => String(asked).replace(/[\u0000-\u001f\u007f]/g, "?");

const denied = (asked) => ({ status: "denied", message: `path is refused (a denied name, or outside the repository): ${shown(asked)}` });
const missing = (asked, rel) => ({ status: "missing", rel, message: `file not found: ${shown(asked)}` });
const unreadable = (asked, rel, err) => ({ status: "unreadable", rel, message: `cannot read ${shown(asked)}: ${(err && err.code) || "unknown error"}` });
const failed = (asked, rel, err) => (isMissing(err) ? missing(asked, rel) : unreadable(asked, rel, err));

// resolveRoot(dir) — the root every other function takes; throws when dir does not resolve.
function resolveRoot(dir) {
  const given = path.resolve(normalizeCwd(dir) || dir);
  return { given, real: fs.realpathSync.native(given) };
}

// inside(base, abs) — abs relative to base, or null when it is not in base ("..notes" is a name, not a way up).
function inside(base, abs) {
  const rel = path.relative(base, abs);
  return rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) ? null : rel;
}

function hasDeniedName(rel) {
  const names = rel.split(path.sep).map((name) => (WIN32 ? name.replace(/[. ]+$/, "") : name).toLowerCase());
  const base = names[names.length - 1];
  return names.some((name) => DENIED_SEGMENTS.has(name)) || DENIED_NAMES.has(base) || DENIED_PATTERNS.some((re) => re.test(base));
}

// judgeLexical(root, asked) — the judgement on the path as written, with no look at the file system:
// { status: "ok", rel } or a refusal. "ok" does not say that the path exists, nor where a link leads.
function judgeLexical(root, asked) {
  if (typeof asked !== "string" || asked === "" || asked.includes("\0")) return denied(asked);
  if (WIN32 && asked.replace(/^[A-Za-z]:(?=[\\/])/, "").includes(":")) return denied(asked);
  const native = normalizeCwd(asked);
  const abs = path.resolve(root.real, native);
  const rel = inside(root.real, abs) ?? (path.isAbsolute(native) ? inside(root.given, abs) : null);
  if (rel === null || hasDeniedName(rel)) return denied(asked);
  return { status: "ok", rel: toPosix(rel) };
}

// judgeUnresolved — a path realpath could not resolve: judged from its nearest resolvable ancestor, so that a link
// leading outside refuses the paths behind it whether or not they exist.
function judgeUnresolved(root, asked, abs, err) {
  let rest = "";
  for (let at = abs; at !== root.real; at = path.dirname(at)) {
    try {
      if (fs.lstatSync(at).isSymbolicLink()) return denied(asked);
    } catch {
      // not there, or not to be looked at: the ancestor decides
    }
    rest = path.join(path.basename(at), rest);
    let parent;
    try {
      parent = fs.realpathSync.native(path.dirname(at));
    } catch {
      continue;
    }
    const rel = inside(root.real, path.join(parent, rest));
    return rel === null || hasDeniedName(rel) ? denied(asked) : failed(asked, toPosix(rel), err);
  }
  return failed(asked, toPosix(path.relative(root.real, abs)), err);
}

// judgePath(root, asked) — the full judgement, before and after links and aliases are resolved:
// { status: "ok", rel, real }, "denied", "missing" or "unreadable".
function judgePath(root, asked) {
  const lexical = judgeLexical(root, asked);
  if (lexical.status !== "ok") return lexical;
  const abs = path.join(root.real, lexical.rel);
  const maybeAlias = WIN32 && lexical.rel.split("/").some((name) => SHORT_NAME.test(name));
  let real;
  try {
    real = fs.realpathSync.native(abs);
  } catch (err) {
    return maybeAlias ? denied(asked) : judgeUnresolved(root, asked, abs, err);
  }
  const rel = inside(root.real, real);
  if (rel === null || hasDeniedName(rel)) return denied(asked);
  if (maybeAlias && toPosix(rel).toLowerCase() !== lexical.rel.toLowerCase()) return denied(asked);
  return { status: "ok", rel: toPosix(rel), real };
}

const NAMELESS = /^[./\\]+$/;
const NO_SUCH_NAME = new Set(["ENOENT", "ENOTDIR", "ENAMETOOLONG", "EINVAL", "ERR_INVALID_ARG_VALUE"]);

// judgeIfPresent(root, word) — judgePath for a word that may not be a path at all; null when it names nothing on disk.
// A network path outside the root is not looked up: the lookup itself would contact the host.
function judgeIfPresent(root, word) {
  if (word === "" || NAMELESS.test(word)) return null;
  const abs = path.resolve(root.real, normalizeCwd(word));
  if (/^[\\/]{2}/.test(word) && judgeLexical(root, word).status === "denied") return null;
  try {
    fs.lstatSync(abs);
  } catch (err) {
    if (NO_SUCH_NAME.has(err.code)) return null;
  }
  return judgePath(root, word);
}

// statTarget(root, asked) — judgePath plus the entry's kind: { status: "ok", rel, real, asked, kind, size }.
function statTarget(root, asked) {
  const judged = judgePath(root, asked);
  if (judged.status !== "ok") return judged;
  try {
    const stat = fs.statSync(judged.real);
    const kind = stat.isFile() ? "file" : stat.isDirectory() ? "directory" : "other";
    return { ...judged, asked, kind, size: stat.size };
  } catch (err) {
    return failed(asked, judged.rel, err);
  }
}

const tooLarge = (asked, rel) => ({ status: "too-large", rel, message: `file too large (the size cap is ${MAX_FILE_BYTES} bytes): ${shown(asked)}` });

function readAll(fd, size) {
  const bytes = Buffer.alloc(size);
  let length = 0;
  while (length < size) {
    const got = fs.readSync(fd, bytes, length, size - length, length);
    if (got === 0) break;
    length += got;
  }
  return bytes.subarray(0, length);
}

// readTarget(target) — the bytes of a statTarget result: { status: "ok", rel, bytes } or why there are none.
function readTarget({ asked, rel, real, kind, size }) {
  if (kind !== "file") return { status: "denied", message: `not a regular file: ${shown(asked)}` };
  if (size > MAX_FILE_BYTES) return tooLarge(asked, rel);
  let fd;
  try {
    fd = fs.openSync(real, "r");
    const now = fs.fstatSync(fd);
    if (now.size > MAX_FILE_BYTES) return tooLarge(asked, rel);
    const bytes = readAll(fd, now.size);
    if (bytes.subarray(0, BINARY_PROBE_BYTES).includes(0)) return { status: "binary", rel, message: `binary file not served: ${shown(asked)}` };
    return { status: "ok", rel, bytes };
  } catch (err) {
    return failed(asked, rel, err);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

module.exports = { resolveRoot, judgeLexical, judgePath, judgeIfPresent, statTarget, readTarget };
