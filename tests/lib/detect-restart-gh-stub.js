"use strict";
// Node --require preload answering as `gh` for detect-restart.sh and its Stage C helper; not a test.
// Loaded by tests/lib/detect-restart-fixture.sh; inert unless the process binary is named gh.
// Answers come from STUB_GH_DIR in GitHub's own shape: pull.json, compare.json, files.jsonl (one
// record per line, also the source of `pr view --json files`) and diff.txt. Only the caller's --jq
// decides what is printed; a filter outside the subset below fails the call.
// STUB_GH_FAIL=view|diff|pull|compare|files makes that one call exit 1.

const fs = require("node:fs");
const path = require("node:path");

const API_PREFIX = "repos/{owner}/{repo}/";
const FIRST_PAGE = 30;
const JQ_PATH = /^(?:\.\[\]|\.\w+)(?:\[\]|\.\w+)*$/;
const JQ_FIELD = /^(\w+)(?:\s*:\s*(\S+))?$/;
const isGh = [process.execPath, process.argv0]
  .some((p) => path.basename(String(p || "")).replace(/\.exe$/i, "").toLowerCase() === "gh");

function die(why) {
  fs.writeSync(2, `gh stub: ${why}\n`);
  process.exit(1);
}

// The real gh expands {owner}/{repo} from its cwd, so an api call from another directory fails.
function assertCwdIsWorktree() {
  const real = (p) => { try { return fs.realpathSync.native(p).toLowerCase(); } catch { return null; } };
  const want = real(process.env.STUB_GH_WT || "");
  if (want === null || want !== real(process.cwd())) die(`api call outside the PR worktree: ${process.cwd()}`);
}

function optionValue(args, name) {
  const at = args.indexOf(name);
  return at === -1 ? null : args[at + 1] || "";
}

// jqPath(".a[].b", value) -> every output. As in jq, a missing key or a key of null is null.
function jqPath(expr, value) {
  if (!JQ_PATH.test(expr)) die(`unsupported --jq path: ${expr}`);
  return expr.match(/\[\]|\w+/g).reduce((values, step) => values.flatMap((v) => {
    if (step === "[]") return Array.isArray(v) ? v : die(`--jq ${expr}: cannot iterate over a non-array`);
    if (v === null) return [null];
    if (typeof v !== "object" || Array.isArray(v)) return die(`--jq ${expr}: cannot index with "${step}"`);
    return [v[step] ?? null];
  }), [value]);
}

// jqObject("{a, b: .c.d}", value) -> the one built object.
function jqObject(expr, value) {
  return Object.fromEntries(expr.slice(1, -1).split(",").map((part) => {
    const field = JQ_FIELD.exec(part.trim());
    if (!field) return die(`unsupported --jq object: ${expr}`);
    const outputs = jqPath(field[2] || `.${field[1]}`, value);
    return outputs.length === 1 ? [field[1], outputs[0]] : die(`unsupported --jq object: ${expr}`);
  }));
}

// Without --jq gh prints the whole response; with it, one line per output, strings bare, null empty.
function render(args, response) {
  const filter = optionValue(args, "--jq");
  if (filter === null) return `${JSON.stringify(response)}\n`;
  const outputs = filter.split("|").map((s) => s.trim()).reduce((values, stage) => values
    .flatMap((v) => (/^\{.*\}$/.test(stage) ? [jqObject(stage, v)] : jqPath(stage, v))), [response]);
  const text = (v) => (typeof v === "string" ? v : JSON.stringify(v));
  return outputs.map((v) => `${v === null ? "" : text(v)}\n`).join("");
}

function viewResponse(args, records) {
  const fields = optionValue(args, "--json");
  if (fields !== "files") return die(`unsupported pr view fields: ${fields}`);
  return { files: records.map((r) => ({ path: r.filename, additions: 1, deletions: 1 })) };
}

function route(args, read) {
  const records = () => read("files.jsonl").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  if (args[0] === "pr" && args[1] === "view") return ["view", () => render(args, viewResponse(args, records()))];
  if (args[0] === "pr" && args[1] === "diff") return ["diff", () => read("diff.txt")];
  const endpoint = args[0] === "api" ? args.find((a) => a.startsWith(API_PREFIX)) : null;
  if (!endpoint) return die(`unknown call: ${args.join(" ")}`);
  assertCwdIsWorktree();
  const rest = endpoint.slice(API_PREFIX.length).replace(/\?.*$/, "");
  const pull = JSON.parse(read("pull.json"));
  if (/^pulls\/\d+$/.test(rest)) return ["pull", () => render(args, pull)];
  if (rest === `compare/${pull.base.sha}...${pull.head.sha}`) {
    return ["compare", () => render(args, JSON.parse(read("compare.json")))];
  }
  if (/^pulls\/\d+\/files$/.test(rest)) {
    return ["files", () => render(args, args.includes("--paginate") ? records() : records().slice(0, FIRST_PAGE))];
  }
  return die(`unknown endpoint: ${endpoint}`);
}

if (isGh) {
  const dir = process.env.STUB_GH_DIR || die("STUB_GH_DIR is unset");
  const args = process.argv.slice(1);
  if (args.length) args[0] = path.basename(args[0]);
  fs.appendFileSync(path.join(dir, "gh.log"), `${args.join(" ")}\n`);
  const [name, answer] = route(args, (f) => fs.readFileSync(path.join(dir, f), "utf8"));
  if (process.env.STUB_GH_FAIL === name) die(`${name} fails on request`);
  fs.writeSync(1, answer());
  process.exit(0);
}
