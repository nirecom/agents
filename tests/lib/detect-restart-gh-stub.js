"use strict";
// Node --require preload answering as `gh` for detect-restart.sh and its Stage C helper; not a test.
// Loaded by tests/lib/detect-restart-fixture.sh; inert unless the process binary is named gh.
// Answers come from STUB_GH_DIR: view.txt, diff.txt, pull.json, merge-base.txt, files.jsonl.
// STUB_GH_FAIL=view|diff|pull|compare|files makes that one call exit 1.

const fs = require("node:fs");
const path = require("node:path");

const API_PREFIX = "repos/{owner}/{repo}/";
const FIRST_PAGE = 30;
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

// files.jsonl holds GitHub's records; only the caller's --jq decides which keys come back.
function project(args, line) {
  const filter = args.includes("--jq") ? args[args.indexOf("--jq") + 1] : "";
  const keys = /^\.\[\] \| \{([\w, ]+)\}$/.exec(filter || "");
  if (!keys) return die(`unsupported --jq filter for the file list: ${filter}`);
  const record = JSON.parse(line);
  return JSON.stringify(Object.fromEntries(keys[1].split(",").map((k) => [k.trim(), record[k.trim()] ?? null])));
}

function route(args, read) {
  if (args[0] === "pr" && args[1] === "view") return ["view", () => read("view.txt")];
  if (args[0] === "pr" && args[1] === "diff") return ["diff", () => read("diff.txt")];
  const endpoint = args[0] === "api" ? args.find((a) => a.startsWith(API_PREFIX)) : null;
  if (!endpoint) return die(`unknown call: ${args.join(" ")}`);
  assertCwdIsWorktree();
  const rest = endpoint.slice(API_PREFIX.length).replace(/\?.*$/, "");
  const pull = JSON.parse(read("pull.json"));
  if (/^pulls\/\d+$/.test(rest)) return ["pull", () => read("pull.json")];
  if (rest === `compare/${pull.base}...${pull.head}`) return ["compare", () => read("merge-base.txt")];
  if (/^pulls\/\d+\/files$/.test(rest)) {
    const lines = read("files.jsonl").split("\n").filter(Boolean);
    const shown = args.includes("--paginate") ? lines : lines.slice(0, FIRST_PAGE);
    return ["files", () => shown.map((l) => `${project(args, l)}\n`).join("")];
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
