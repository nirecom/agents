"use strict";
// tests/lib/fix-3229-glab-stub.js
// Tests: tests/lib/fix-3229-glab-stub.js
// Tags: test-infrastructure, shared-lib, glab-stub, fixture, fix-3229, scope:issue-specific

// Shared #3229 fixture: a `glab` on PATH (node hard link + preload, as fix-3229-gh-stub.js) that answers the
// merge request reads and the update of the disclosure. Not a test on its own; it never opens a connection.
//   api [--hostname <h>] projects/<enc>/merge_requests?<query>: the MRs of that host and project (read from their
//     web_url), narrowed or ordered only as the query asks: state, source_branch, order_by=updated_at, sort.
//   api --method PUT --input - projects/<enc>/merge_requests/<iid>: merges the stdin JSON into that MR.
// The MRs live in the file GLAB3229_MRS; GLAB3229_FAIL=all|PUT makes those calls exit 1. Anything else exits 1.
// Every call is appended to GLAB3229_LOG as one JSON line {args, input}.

const fs = require("node:fs");
const path = require("node:path");

const PRELOAD_SRC = String.raw`
const path = require("path"); const fs = require("fs");
if (path.basename(process.execPath).replace(/\.exe$/i, "").toLowerCase() === "glab") {
  const a = process.argv.slice(1); if (a.length) a[0] = path.basename(a[0]);
  const env = process.env;
  const opt = (...names) => { for (const n of names) { const i = a.indexOf(n); if (i >= 0) return a[i + 1]; } return undefined; };
  const input = opt("--input") === "-" ? fs.readFileSync(0, "utf8") : null;
  fs.appendFileSync(env.GLAB3229_LOG, JSON.stringify({ args: a, input }) + "\n");
  const die = (msg) => { fs.writeSync(2, "glab stub: " + msg + "\n"); process.exit(1); };
  const out = (v) => { fs.writeSync(1, JSON.stringify(v) + "\n"); process.exit(0); };
  const method = String(opt("--method", "-X") || "GET").toUpperCase();
  if (env.GLAB3229_FAIL === "all" || env.GLAB3229_FAIL === method) die("HTTP 502");
  const endpoint = a.slice(1).find((x) => /^projects\//.test(x)) || "";
  const mrs = JSON.parse(fs.readFileSync(env.GLAB3229_MRS, "utf8"));
  const project = decodeURIComponent((/^projects\/([^/?]+)/.exec(endpoint) || ["", ""])[1]);
  const web = "https://" + (opt("--hostname") || "gitlab.com") + "/" + project + "/-/merge_requests/";
  const here = mrs.filter((m) => m.web_url.startsWith(web));
  if (mrs.length > 0 && here.length === 0) die("404 Project Not Found: " + web);
  if (a[0] === "api" && method === "GET" && /\/merge_requests(\?|$)/.test(endpoint)) {
    const q = new URLSearchParams(endpoint.split("?")[1] || "");
    const [state, branch] = [q.get("state") || "all", q.get("source_branch")];
    const rows = here.filter((m) => (branch === null || m.source_branch === branch) && (state === "all" || m.state === state));
    if (q.get("order_by") === "updated_at") rows.sort((x, y) => (q.get("sort") === "asc" ? 1 : -1) * x.updated_at.localeCompare(y.updated_at));
    out(rows);
  }
  const put = /\/merge_requests\/(\d+)$/.exec(endpoint);
  if (a[0] === "api" && method === "PUT" && put && input !== null) {
    const mr = here.find((m) => m.iid === Number(put[1]));
    if (!mr) die("404");
    Object.assign(mr, JSON.parse(input));
    fs.writeFileSync(env.GLAB3229_MRS, JSON.stringify(mrs));
    out(mr);
  }
  die("unsupported: " + a.join(" "));
}
`;

const pathKey = (env) => Object.keys(env).find((k) => k.toUpperCase() === "PATH") || "PATH";

// makeGlab3229Stub(dir) — builds the stub under <dir>; returns { env(opts), calls(env), mrs(env) }.
function makeGlab3229Stub(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const n of ["glab", "glab.exe"]) {
    const p = path.join(dir, n);
    if (fs.existsSync(p)) continue;
    try { fs.linkSync(process.execPath, p); } catch (_) { fs.copyFileSync(process.execPath, p); }
  }
  const preload = path.join(dir, "glab3229-stub-preload.js");
  fs.writeFileSync(preload, PRELOAD_SRC);
  let seq = 0;
  // env({ mrs, fail, base }): base (default process.env) with the stub first on PATH and a fresh log and MR file.
  function env(opts = {}) {
    const e = Object.assign({}, opts.base || process.env);
    const key = pathKey(e);
    e[key] = dir + path.delimiter + (e[key] || "");
    e.NODE_OPTIONS = `${e.NODE_OPTIONS ? e.NODE_OPTIONS + " " : ""}--require "${preload.replace(/\\/g, "/")}"`;
    const id = ++seq;
    e.GLAB3229_LOG = path.join(dir, `glab-${id}.log`);
    e.GLAB3229_MRS = path.join(dir, `mrs-${id}.json`);
    fs.writeFileSync(e.GLAB3229_MRS, JSON.stringify(opts.mrs || []));
    if (opts.fail) e.GLAB3229_FAIL = opts.fail; else delete e.GLAB3229_FAIL;
    delete e.CLAUDE_CODE_SESSION_ID;
    return e;
  }
  const calls = (e) => (fs.existsSync(e.GLAB3229_LOG)
    ? fs.readFileSync(e.GLAB3229_LOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const mrs = (e) => JSON.parse(fs.readFileSync(e.GLAB3229_MRS, "utf8"));
  return { env, calls, mrs };
}

module.exports = { makeGlab3229Stub };
