"use strict";
// Shared #3229 fixture: a `gh` on PATH (node-copy + preload, as tests/lib/gh-state-stub.js) that
// answers the reads the D4 CLIs make. Not a test on its own.
//   issue view <N> --json labels: GH3229_LABELS `<repo>#<N>` / `<N>` -> label names, or "FAIL".
//   pr view: GH3229_PR_STATE OPEN|CLOSED|MERGED|NONE|FAIL; the body is the file GH3229_PR_BODY.
//   pr edit --body <t> | --body-file <p|->: rewrites GH3229_PR_BODY (GH3229_PR_EDIT=FAIL -> exit 1).
//   Both know one PR, #42 of example/repo: another number or --repo exits 1, and so does a call from outside
//   GH3229_PR_CWD (when set), the checkout whose branch has that PR.
// --jq `.labels[].name` / `[.labels[].name]` / `.<field>` are understood; otherwise the --json object.
// Every call's argv (argv[0] = "issue" / "pr") is appended to GH3229_LOG as one JSON line.

const fs = require("node:fs");
const path = require("node:path");

const PRELOAD_SRC = String.raw`
const path = require("path"); const fs = require("fs");
if (path.basename(process.execPath).replace(/\.exe$/i, "").toLowerCase() === "gh") {
  const a = process.argv.slice(1); if (a.length) a[0] = path.basename(a[0]);
  const env = process.env;
  if (env.GH3229_LOG) fs.appendFileSync(env.GH3229_LOG, JSON.stringify(a) + "\n");
  const opt = (name) => { const i = a.indexOf(name); return i >= 0 ? a[i + 1] : undefined; };
  const die = (msg) => { fs.writeSync(2, "gh stub: " + msg + "\n"); process.exit(1); };
  const out = (s) => { fs.writeSync(1, s.endsWith("\n") ? s : s + "\n"); process.exit(0); };
  const jq = opt("--jq") || opt("-q");
  if (a[0] === "issue" && a[1] === "view") {
    const map = JSON.parse(env.GH3229_LABELS || "{}");
    const n = (a.slice(2).find((x) => /^#?[0-9]+$/.test(x)) || "").replace(/^#/, "");
    const repo = String(opt("--repo") || opt("-R") || "").toLowerCase();
    const v = (repo && map[repo + "#" + n]) || map[n];
    if (!Array.isArray(v)) die("no answer for issue " + n);
    const labels = v.map((name) => ({ name }));
    if (jq && /\[\s*\.labels\[\]\.name\s*\]|map\(\s*\.name\s*\)/.test(jq)) out(JSON.stringify(v));
    if (jq && /\.labels\[\]\.name/.test(jq)) out(v.join("\n"));
    const fields = String(opt("--json") || "labels").split(",");
    const obj = {};
    for (const f of fields) obj[f] = f === "labels" ? labels : f === "state" ? "OPEN" : f === "number" ? Number(n) : null;
    out(JSON.stringify(obj));
  }
  if (a[0] === "pr") {
    const real = (p) => fs.realpathSync.native(p).toLowerCase();
    if (env.GH3229_PR_CWD && real(process.cwd()) !== real(env.GH3229_PR_CWD)) die("not the checkout of the PR: " + process.cwd());
    const repo = opt("--repo") || opt("-R");
    if (repo !== undefined && repo.toLowerCase() !== "example/repo") die("another repository: " + repo);
    if (a[2] !== undefined && !a[2].startsWith("-") && a[2] !== "42") die("another pull request: " + a[2]);
  }
  if (a[0] === "pr" && a[1] === "view") {
    const st = env.GH3229_PR_STATE || "NONE";
    if (st === "NONE") die("no pull requests found for branch");
    if (st === "FAIL") die("HTTP 502");
    let body = "";
    try { body = fs.readFileSync(env.GH3229_PR_BODY, "utf8"); } catch (_) { die("body file unreadable"); }
    const obj = { body, state: st, number: 42, url: "https://github.com/example/repo/pull/42", headRefName: "fix/3229-x" };
    const m = jq ? /^\s*\.(\w+)\s*$/.exec(jq) : null;
    if (m) out(typeof obj[m[1]] === "string" ? obj[m[1]] : JSON.stringify(obj[m[1]]));
    const fields = String(opt("--json") || "body,state,number,url").split(",");
    const pick = {};
    for (const f of fields) pick[f] = obj[f] === undefined ? null : obj[f];
    out(JSON.stringify(pick));
  }
  if (a[0] === "pr" && a[1] === "edit") {
    if (env.GH3229_PR_EDIT === "FAIL") die("edit refused");
    let body = opt("--body");
    const file = opt("--body-file") || opt("-F");
    if (body === undefined && file !== undefined) body = file === "-" ? fs.readFileSync(0, "utf8") : fs.readFileSync(file, "utf8");
    if (body === undefined) die("pr edit without a body");
    fs.writeFileSync(env.GH3229_PR_BODY, body);
    out("https://github.com/example/repo/pull/42");
  }
  die("unsupported: " + a.join(" "));
}
`;

const pathKey = (env) => Object.keys(env).find((k) => k.toUpperCase() === "PATH") || "PATH";

// makeGh3229Stub(dir) — builds the stub under <dir>; returns { dir, env(opts), calls(env), body(env) }.
function makeGh3229Stub(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const n of ["gh", "gh.exe"]) {
    const p = path.join(dir, n);
    if (fs.existsSync(p)) continue;
    try { fs.linkSync(process.execPath, p); } catch (_) { fs.copyFileSync(process.execPath, p); }
  }
  const preload = path.join(dir, "gh3229-stub-preload.js");
  fs.writeFileSync(preload, PRELOAD_SRC);
  let seq = 0;
  // env({ labels, prState, prBody, prEdit, prCwd, base }) — base (default process.env) with the stub first
  // on PATH, the preload on, a fresh call log and a fresh PR body file.
  function env(opts = {}) {
    const e = Object.assign({}, opts.base || process.env);
    const key = pathKey(e);
    e[key] = dir + path.delimiter + (e[key] || "");
    e.NODE_OPTIONS = `${e.NODE_OPTIONS ? e.NODE_OPTIONS + " " : ""}--require "${preload.replace(/\\/g, "/")}"`;
    const id = ++seq;
    e.GH3229_LABELS = JSON.stringify(opts.labels || {});
    e.GH3229_LOG = path.join(dir, `gh-${id}.log`);
    e.GH3229_PR_STATE = opts.prState || "NONE";
    e.GH3229_PR_BODY = path.join(dir, `pr-body-${id}.md`);
    fs.writeFileSync(e.GH3229_PR_BODY, opts.prBody === undefined ? "" : opts.prBody);
    if (opts.prEdit) e.GH3229_PR_EDIT = opts.prEdit; else delete e.GH3229_PR_EDIT;
    if (opts.prCwd) e.GH3229_PR_CWD = opts.prCwd; else delete e.GH3229_PR_CWD;
    delete e.CLAUDE_CODE_SESSION_ID;
    return e;
  }
  function calls(e) {
    try {
      return fs.readFileSync(e.GH3229_LOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
    } catch (_) { return []; }
  }
  const body = (e) => fs.readFileSync(e.GH3229_PR_BODY, "utf8");
  return { dir, env, calls, body };
}

module.exports = { makeGh3229Stub };
