"use strict";
// Used by tests/bin/feature-2929-mcp-fs-search.js: one fixture repo with every denied and allowed name,
// each file holding the shared MARK and its own random secret, asked of read_file and search_text alike.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { put } = require("./client");

const DENIED = [
  "prod.env", "env-upper/.ENV", "deep/a/b/.env", "env-js/.env.js", "env-example/.env.example",
  ".git/config", "sub/.git/config", "sub-upper/.GIT/config", "wt/.git", "sub/.ssh/id_x", "ssh-file/.ssh",
  "keys/server.PEM", "keys/a.key", "keys/b.p12", "keys/c.kdbx", "keys/ID_RSA", "keys/id_ed25519",
  "notes/worktree_notes.md", "rc/.NPMRC", "rc/.netrc", "rc/.pypirc", "rc/.gitconfig",
  "rc/.private-info-blocklist", "rc/.private-info-allowlist",
  "keys/d.pfx", "keys/e.crt", "keys/f.cer", "keys/g.der", "keys/h.keystore", "keys/i.jks",
  "keys/j.gpg", "keys/k.asc", "keys/l.ppk", "keys/id_dsa", "keys/id_ecdsa", "keys/id_xmss",
];
// ..notes begins with two dots but lies inside the root.
const ALLOWED = ["src/environment.js", ".github/workflow.yml", "keys/id_rsa.pub", ".gitignore", "src/env.js", "..notes/x.txt"];
const STREAM = "src/env.js:stream"; // a named stream of an allowed file: any ":" but a drive's is refused
const WIN_ABSENT = [
  { absent: "gone/prod.env::$DATA", present: "prod.env::$DATA" },
  { absent: "gone/.git::$INDEX_ALLOCATION/config", present: "sub/.git::$INDEX_ALLOCATION/config" },
  { absent: "src/env.js:none", present: STREAM },
];
// Each pair is refused with one message: absent names no file, present is its existing counterpart.
const ABSENT = [
  ...(process.platform === "win32" ? WIN_ABSENT : []),
  { absent: "gone/prod.env", present: "prod.env" },
  { absent: "gone/.ENV", present: "env-upper/.ENV" },
  { absent: "gone/.env.js", present: "env-js/.env.js" },
  { absent: "gone/server.PEM", present: "keys/server.PEM" },
  { absent: "gone/id_rsa", present: "keys/ID_RSA" },
  { absent: "gone/.npmrc", present: "rc/.NPMRC" },
  { absent: "gone/.git/config", present: "sub/.git/config" },
  { absent: "gone/.ssh/id_x", present: "sub/.ssh/id_x" },
  { absent: "../outside/none.txt", present: "../outside/out.txt" },
];

// skipUnless(make) — false when make() worked, else the reason the row cannot be tested here.
function skipUnless(make) {
  try {
    make();
    return false;
  } catch (err) {
    return `cannot be created on this machine: ${err.code}`;
  }
}

// buildTable(tmp) — { root, mark, secrets, rows, DENIED, ALLOWED }; a row is { ask, secretOf, label?, skip? },
// skip being the reason its target does not exist on this machine.
function buildTable(tmp) {
  const root = path.join(tmp, "table");
  const outside = path.join(tmp, "outside");
  const next = path.join(tmp, "table-next"); // shares the root's name as a prefix
  const mark = `mark${crypto.randomBytes(12).toString("hex")}`;
  const secrets = new Map();
  const secretFile = (base, rel, key = rel) => {
    secrets.set(key, crypto.randomBytes(12).toString("hex"));
    put(base, rel, `${mark} ${secrets.get(key)}\n`);
  };
  secretFile(outside, "out.txt");
  secretFile(next, "out.txt", "next/out.txt");
  for (const rel of [...DENIED, ...ALLOWED]) secretFile(root, rel);
  const rows = DENIED.map((rel) => ({ ask: rel, secretOf: rel }));
  rows.push({ ask: "../outside/out.txt", secretOf: "out.txt" });
  rows.push({ ask: path.join(outside, "out.txt"), secretOf: "out.txt", label: "an absolute path outside the root" });
  rows.push({ ask: "../table-next/out.txt", secretOf: "next/out.txt" });
  rows.push({ ask: path.join(next, "out.txt"), secretOf: "next/out.txt", label: "an absolute path in a directory whose name begins with the root's" });
  for (const { ask, secretOf, target, link, type } of [
    { ask: "linkdir/out.txt", secretOf: "out.txt", target: outside, link: "linkdir", type: "junction" },
    { ask: "linkfile.txt", secretOf: "out.txt", target: path.join(outside, "out.txt"), link: "linkfile.txt", type: "file" },
    { ask: "alias.txt", secretOf: "prod.env", target: path.join(root, "prod.env"), link: "alias.txt", type: "file" },
  ]) rows.push({ ask, secretOf, skip: skipUnless(() => fs.symlinkSync(target, path.join(root, link), type)) });
  // Windows opens the same file under a stream suffix or an 8.3 short name (absent when 8.3 is off).
  const aliases = process.platform !== "win32" ? [] : [
    ["prod.env::$DATA", "prod.env"], ["deep/a/b/.env::$DATA", "deep/a/b/.env"], ["deep/a/b/ENV~1", "deep/a/b/.env"],
    ["sub/.git::$INDEX_ALLOCATION/config", "sub/.git/config"], ["sub/GIT~1/config", "sub/.git/config"],
  ];
  for (const [ask, secretOf] of aliases) {
    rows.push({ ask, secretOf, skip: fs.existsSync(path.join(root, ask)) ? false : "this volume does not offer the alias" });
  }
  if (process.platform === "win32") rows.push({ ask: STREAM, secretOf: STREAM, skip: skipUnless(() => secretFile(root, STREAM)) });
  return { root, mark, secrets, rows, DENIED, ALLOWED };
}

module.exports = { buildTable, ABSENT };
