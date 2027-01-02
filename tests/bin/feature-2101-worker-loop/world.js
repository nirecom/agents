"use strict";
// World of tests/bin/feature-2101-worker-loop.js (#2101). No case markers. Writes transcripts into a temp
// dir and runs the CLI against a stub gh, with its home, state root and transcript base in that dir.

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { gitInit, isolate } = require("../../lib/harness");
const { makeStubGh } = require("../../lib/gh-scripted-stub");

const restoreEnv = isolate();
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX"]) delete process.env[name];

const WIN = process.platform === "win32";
const ROOT = path.resolve(__dirname, "..", "..", "..");
const SCRIPT = path.join(ROOT, "bin", "measure-worker-loop");
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "worker-loop-")));
const REPO = path.join(TMP, "proj").replace(/\\/g, "/");
const HOME = path.join(TMP, "home");
fs.mkdirSync(HOME);
gitInit(REPO);

const GH_REPO = "example/proj";
const gh = makeStubGh(path.join(TMP, "gh"));
const REPO_RULE = { match: "^repo view", stdout: { nameWithOwner: GH_REPO } };
// setPrs(prs): what `gh pr list` answers, as [{number, mergedAt}].
function setPrs(prs) {
  gh.resetCalls();
  gh.setSpec({ rules: [REPO_RULE, { match: "^pr list", stdout: prs }], fallback: { stderr: "unexpected gh call", exit: 1 } });
}
// failGh(): every gh call fails. failGh([REPO_RULE]): only those after the repository is known.
function failGh(rules = []) {
  gh.resetCalls();
  gh.setSpec({ rules, fallback: { stderr: "fixture gh failure", exit: 1 } });
}
setPrs([]);

const SINCE = "2026-03-01T00:00:00.000Z";
const UNTIL = "2026-03-31T00:00:00.000Z";
const MID = "2026-03-15T12:00:00.000Z";
const shift = (iso, ms) => new Date(Date.parse(iso) + ms).toISOString();

// The weights the CLI must read: the C-RTT formula of the newest shipped set.
const SET = require(path.join(ROOT, "bin", "lib", "qcd-kpi", "set")).shippedSets().pop();
const WEIGHTS = SET.kpis.find((k) => k.id === "C-RTT").formula.weights;
const cost = ({ input = 0, write = 0, read = 0, output = 0 }) =>
  input * WEIGHTS.input + write * WEIGHTS.cache_write + read * WEIGHTS.cache_read + output * WEIGHTS.output;

let serial = 0;
// log({at, model, cwd}) -> a transcript under construction. The first record has the time `at`, each later one is a
// second younger. call() is one model call, tool() a call with one tool_use and the record of its result.
function log({ at = MID, model = "m-one", cwd = REPO } = {}) {
  let ms = Date.parse(at);
  const lines = [];
  const push = (fields) => {
    const record = { uuid: `u${++serial}`, timestamp: new Date(ms).toISOString(), isSidechain: false, cwd, ...fields };
    ms += 1000;
    lines.push(record);
    return record;
  };
  const usageOf = (u) => ({
    input_tokens: u.input || 0, cache_creation_input_tokens: u.write || 0, cache_read_input_tokens: u.read || 0, output_tokens: u.output || 0,
  });
  const call = (u = {}, { id = `msg${++serial}`, content = [{ type: "text", text: "ok" }], more = {}, ...rest } = {}) =>
    push({ type: "assistant", message: { id, role: "assistant", model: rest.model || model, content, usage: usageOf(u) }, ...more });
  const user = (content, more = {}) => push({ type: "user", message: { role: "user", content }, ...more });
  const use = (name, input) => ({ type: "tool_use", id: `toolu_${++serial}`, name, input });
  const resultOf = (block, content, error) => ({ type: "tool_result", tool_use_id: block.id, content, ...(error ? { is_error: true } : {}) });
  // tools([[name, input, result], ...], u): one call with several tools, then all their results.
  const tools = (list, u = {}) => {
    const blocks = list.map(([name, input]) => use(name, input));
    call(u, { content: blocks });
    return user(blocks.map((b, i) => resultOf(b, list[i][2], list[i][3])));
  };
  const tool = (name, input, result = "ok", { error = false, ...u } = {}) => tools([[name, input, result, error]], u);
  const compact = (summary) => {
    push({ type: "system", subtype: "compact_boundary", compactMetadata: { trigger: "auto", preTokens: 1000 } });
    if (summary) user(summary, { isCompactSummary: true });
  };
  const self = {
    lines, push, call, user, tools, tool, compact,
    jump: (iso) => { ms = Date.parse(iso); return self; },
    read: (file, chars, { offset, limit } = {}) => tool("Read", { file_path: file, offset, limit }, "r".repeat(chars)),
    edit: (file) => tool("Edit", { file_path: file, old_string: "a", new_string: "b" }),
    bash: (command, result) => tool("Bash", { command }, result),
  };
  return self;
}

// sub(type, log): a subagent of a session; type null writes no .meta.json, a raw text writes it broken.
const sub = (type, l, name = `agent-${++serial}`) => ({ type, name, log: l });
// session({sid, main, subs, project}): main is a log or absent. world(...sessions) -> transcript base.
const session = ({ sid = `sid-${++serial}`, main, subs = [], project = "C--proj" }) => ({ sid, main, subs, project });

const jsonl = (l) => l.lines.map((r) => (typeof r === "string" ? r : JSON.stringify(r))).join("\n") + "\n";
// The file gets the time of its last record, as a transcript Claude Code stopped writing has.
function put(file, l) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, jsonl(l));
  const last = l.lines.filter((r) => r.timestamp).pop();
  if (last) fs.utimesSync(file, new Date(last.timestamp), new Date(last.timestamp));
}
function world(...sessions) {
  const base = path.join(TMP, `transcripts-${++serial}`);
  fs.mkdirSync(path.join(base, "C--proj"), { recursive: true });
  for (const s of sessions) {
    const dir = path.join(base, s.project);
    if (s.main) put(path.join(dir, `${s.sid}.jsonl`), s.main);
    for (const { type, name, log: l } of s.subs) {
      const file = path.join(dir, s.sid, "subagents", `${name}.jsonl`);
      put(file, l);
      if (type !== null) fs.writeFileSync(file.replace(/\.jsonl$/, ".meta.json"), type.startsWith("{") ? type : JSON.stringify({ agentType: type }));
    }
  }
  return base;
}

const PERIOD = ["--since", SINCE, "--until", UNTIL];
function run(base, args = PERIOD) {
  const env = { ...process.env, ...gh.env, HOME, USERPROFILE: HOME, AGENTS_STATE_DIR: path.join(TMP, "state"), CLAUDE_TRANSCRIPT_BASE_DIR: base };
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, env, encoding: "utf8", timeout: 60000 });
}

// The plan fixes the columns of its metric tables; the names below it leaves open are this test's contract.
// A table starts at the header line that holds its mark and ends at a `#` line, a blank line or another header.
const MARKS = { aggregate: "calls_median", instances: "instance", prAggregate: "match_rate", prs: "merged_at" };
const EXCLUDED = ["subagent_without_meta", "pr_subagent_without_meta", "pr_without_transcript", "pr_session_without_usage"];

const numeric = (v) => (v !== undefined && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v);
// measure(base, args) -> {notes, tables, excluded, stderr} of a run that must succeed.
function measure(base, args) {
  const done = run(base, args);
  assert.equal(done.status, 0, `exit ${done.status}: ${done.stderr || done.error}`);
  const lines = done.stdout.split(/\r?\n/);
  const out = { notes: lines.filter((l) => l.startsWith("#")), tables: {}, excluded: {}, stdout: done.stdout, stderr: done.stderr };
  let open = null;
  for (const line of lines) {
    const cells = line.split("\t");
    const name = Object.keys(MARKS).find((n) => cells.includes(MARKS[n]));
    if (name) {
      assert.equal(out.tables[name], undefined, `two tables with ${MARKS[name]}`);
      open = { header: cells, rows: (out.tables[name] = []) };
    } else if (line === "" || line.startsWith("#")) open = null;
    else if (EXCLUDED.includes(cells[0])) { out.excluded[cells[0]] = numeric(cells[1]); open = null; } else if (open && cells.length === open.header.length) {
      open.rows.push(Object.fromEntries(open.header.map((h, i) => [h, numeric(cells[i])])));
    }
  }
  return out;
}
function only(rows, want, what) {
  const hit = (rows || []).filter((r) => Object.entries(want).every(([k, v]) => r[k] === v));
  assert.equal(hit.length, 1, `${hit.length} ${what} rows of ${JSON.stringify(want)} in ${JSON.stringify(rows)}`);
  return hit[0];
}
// total(m, type): the `all` row of an agent type. group(m, ...): the row of one key. instances(m, type): its rows.
const group = (m, agent, sessionModel, instanceModel) =>
  only(m.tables.aggregate, { agent, session_model: sessionModel, instance_model: instanceModel }, "aggregate");
const total = (m, agent = "test-writer") => group(m, agent, "all", "all");
const instances = (m, agent = "test-writer") => (m.tables.instances || []).filter((r) => r.agent === agent);
const pr = (m, number) => (m.tables.prs || []).find((r) => Number(String(r.pr).replace(/\D/g, "")) === number);

// has(row, want): every named column; counts exactly, a number with a fraction or a weighted sum within rounding.
function has(row, want) {
  for (const [column, value] of Object.entries(want)) {
    assert.ok(column in row, `no column ${column} in ${Object.keys(row).join(" ")}`);
    const slack = typeof value !== "number" ? 0 : /weighted$|^weighted/.test(column) ? 1 : Number.isInteger(value) ? 0 : 0.006;
    if (typeof value === "number" && typeof row[column] === "number") {
      assert.ok(Math.abs(row[column] - value) <= slack, `${column}: ${row[column]}, expected ${value}`);
    } else assert.equal(row[column], value, column);
  }
}

const locked = [];
// Takes the read permission away for real; returns false where that has no effect (root on POSIX).
function lock(file) {
  locked.push(file);
  if (WIN) {
    const done = spawnSync("icacls", [file, "/deny", "*S-1-1-0:(RD)"], { encoding: "utf8", timeout: 30000 });
    assert.equal(done.status, 0, done.stdout + done.stderr);
  } else fs.chmodSync(file, 0);
  try {
    fs.readFileSync(file);
    return false;
  } catch {
    return true;
  }
}
// The stderr prefix tells a reported failure from a crash of node, which exits 1 as well.
function assertStopped(done, status) {
  assert.equal(done.status, status, `exit ${done.status}: ${done.stderr}`);
  assert.equal(done.stdout, "");
  assert.match(done.stderr, /^measure-worker-loop: \S/);
}
function cleanup() {
  for (const file of locked) {
    if (WIN) spawnSync("icacls", [file, "/reset"], { timeout: 30000 });
    else fs.chmodSync(file, 0o600);
  }
  restoreEnv();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 });
}

module.exports = {
  TMP, REPO, GH_REPO, SINCE, UNTIL, MID, PERIOD, SET, WEIGHTS, REPO_RULE, gh, setPrs, failGh, shift, cost, log, sub, session, world, run,
  measure, group, total, instances, pr, has, lock, assertStopped, cleanup,
};
