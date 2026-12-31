"use strict";
// Shared #2944 fixture of the PM dashboard tests: a PM session with an issue sequence table, the live sessions of a
// host, a repository on a github.com origin, a gh that answers from a model, and a reader of the printed tables.
// Not a test on its own. The caller runs harness isolate() first.

const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const V = require("./verbatim-display-fixture");
const P = require("./pm-state-fixture");
const { makeRepo } = require("./pr-forge-fixture");
const { BOARD, SELF } = require("./pm-dashboard-fixture/fake-gh");

const CLI = "bin/pm-dashboard";
const KIND = "pm-dashboard";
const HOME_REPO = "example/demo"; // the origin makeRepo gives a repository
const DEAD_PID = 0x7ffffffc;
const fwd = (p) => p.replace(/\\/g, "/");
const root = () => path.join(path.dirname(process.env.WORKFLOW_STATE_DIR), "dashboard");

// --- the sequence payload ---------------------------------------------------------------------------
const refOf = (r) => {
  if (typeof r === "number") return { number: r };
  const [repo, n] = r.split("#");
  return { number: Number(n), repo };
};
// row(ref, ...blockers) — refs are a number (the home repository) or "owner/repo#N".
const row = (ref, ...blockers) => ({ ...refOf(ref), reason: `stored reason of ${ref}`, blocked_by: blockers.map(refOf), conflicts: [] });
const table = (title, meta, ...waves) => ({ title, ...(meta === undefined ? {} : { meta }), waves: waves.map((issues) => ({ issues })) });

// --- the gh stand-in --------------------------------------------------------------------------------
function ghBin() {
  const bin = path.join(root(), "bin");
  if (fs.existsSync(path.join(bin, "gh"))) return bin;
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, "gh"), `#!/usr/bin/env bash\nexec node ${JSON.stringify(fwd(SELF))} run "$@"\n`, { mode: 0o755 });
  if (process.platform === "win32") {
    const exe = path.join(bin, "gh.exe");
    try { fs.linkSync(process.execPath, exe); } catch (_) { fs.copyFileSync(process.execPath, exe); }
  }
  return bin;
}
const repoDir = () => {
  const dir = path.join(root(), "repo");
  return fs.existsSync(dir) ? dir : makeRepo(dir);
};
const byKey = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [(k.includes("#") ? k : `${HOME_REPO}#${k}`).toLowerCase(), v]));

// world(tag, {tables, issues, wip, ...}) -> a PM session and what the forge, the board and the host hold.
// issues and wip are keyed by N (the home repository) or owner/repo#N; tables undefined leaves the sequence empty,
// pm: false leaves the session without a PM state.
function world(tag, { tables, issues, wip, pm = true, sequence, issuesFail = false, wipFail = false } = {}) {
  const dir = path.join(root(), tag);
  fs.mkdirSync(path.join(dir, "claude", "sessions"), { recursive: true });
  const seq = sequence || { updated_at: tables ? "2026-11-01T00:00:00.000Z" : null, tables: tables || [], unverified: null };
  const value = P.pm({ id: `pm-dash${crypto.randomBytes(3).toString("hex")}`, name: "PM-dash", issues: [5000], sequence: seq });
  const sid = V.newSession(tag, { state: pm ? { pm: value } : {} });
  const files = { model: path.join(dir, "model.json"), log: path.join(dir, "gh.jsonl") };
  const model = { issues: byKey(issues), wip: byKey(wip), issuesFail, wipFail };
  const sessions = [];
  const w = {
    sid, model,
    // attend(sid, pid) — a session of the host, as Claude Code lists it.
    attend(other, pid = process.pid) {
      sessions.push(other);
      fs.writeFileSync(path.join(dir, "claude", "sessions", `${sessions.length}.json`),
        JSON.stringify({ sessionId: other, name: `s${sessions.length}`, updatedAt: Date.now(), pid }));
      return other;
    },
    loseSessions: () => fs.rmSync(path.join(dir, "claude"), { recursive: true }),
    calls: () => (fs.existsSync(files.log) ? fs.readFileSync(files.log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []),
    env(extra = {}) {
      fs.writeFileSync(files.model, JSON.stringify(model));
      const preload = `--require "${fwd(SELF)}"`;
      return {
        AGENTS_MAIN_ROOT: V.F.ROOT, CLAUDE_CODE_SESSION_ID: sid, CLAUDE_CONFIG_DIR: path.join(dir, "claude"),
        T2944_GH_MODEL: files.model, T2944_GH_LOG: files.log,
        _ISSUE_CREATE_INTERNAL_OWNER: "example", _ISSUE_CREATE_INTERNAL_PROJECT_NUM: "1", _ISSUE_CREATE_INTERNAL_PROJECT_ID: BOARD.project,
        _ISSUE_CREATE_INTERNAL_STATUS_FIELD_ID: BOARD.status, _ISSUE_CREATE_INTERNAL_SESSION_ID_FIELD_ID: BOARD.sid,
        ...extra, NODE_OPTIONS: [preload, extra.NODE_OPTIONS].filter(Boolean).join(" "),
      };
    },
    run(args = [], extra = {}) {
      const over = w.env(extra);
      const inherited = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH");
      over[inherited] = `${fwd(ghBin())}${path.delimiter}${process.env[inherited]}`;
      const r = V.run(CLI, args, { cwd: repoDir(), env: over });
      return { ...r, ...parseOutput(r.out) };
    },
  };
  w.attend(sid);
  return w;
}

// worker(state) -> a workflow session; owns: refs in its owner records; closes: refs in its intent.
function worker({ owns = [], closes = [], broken = false } = {}) {
  const sid = crypto.randomUUID();
  const st = P.seedState(sid, { wfInit: "complete" });
  if (owns.length > 0) P.writeRaw(sid, { ...st, pm_owner_records: Object.fromEntries(owns.map((k) => [k, { pm_id: null, at: "2026-11-01T00:00:00.000Z" }])) });
  if (closes.length > 0) fs.writeFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-intent.md`), `# Intent\n\n## Issues\n\n${closes.map((c) => `- ${c}: A title`).join("\n")}\n`);
  if (broken) fs.writeFileSync(P.statePath(sid), "{ not json");
  return sid;
}

// --- reading the output -----------------------------------------------------------------------------
// parseOutput(out) -> {display, body}; body is null unless both marker lines stand alone, once each and in order.
function parseOutput(out) {
  const lines = out.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
  const begin = lines.indexOf("DASHBOARD_BEGIN");
  const end = lines.indexOf("DASHBOARD_END");
  const once = (l) => lines.filter((x) => x === l).length === 1;
  const framed = begin >= 0 && end > begin && once("DASHBOARD_BEGIN") && once("DASHBOARD_END") && end === lines.length - 1;
  return { display: lines[0], preface: framed ? lines.slice(1, begin) : null, body: framed ? lines.slice(begin + 1, end).join("\n") : null };
}

const HEADING = /^(?:#+ |\*\*)?wave (\d+)(?:\*\*)?$/i;
const cellsOf = (line) => line.replace(/^\|/, "").replace(/(?<!\\)\|\s*$/, "").split(/(?<!\\)\|/).map((c) => c.trim());

// readBoard(text) -> {lead, waves: [{n, header, rows: [[cell]]}], below: [line]}. A line of a wave that is neither its
// heading nor part of its table fails the case, and so does a row whose cells do not match the header.
function readBoard(text) {
  assert.ok(typeof text === "string" && text.trim() !== "", "a dashboard was printed");
  const lines = text.split("\n");
  const waves = [];
  const before = [];
  let below = [];
  for (const line of lines) {
    const h = HEADING.exec(line.trim());
    const wave = waves[waves.length - 1];
    if (h) {
      assert.deepStrictEqual(below, [], "nothing stands between two waves");
      waves.push({ n: Number(h[1]), table: [] });
    } else if (!line.trim()) continue;
    else if (!wave) before.push(line.trim());
    else if (line.startsWith("|") && below.length === 0) wave.table.push(line);
    else below.push(line.trim());
  }
  if (waves.length === 0) below = before.splice(1);
  assert.strictEqual(before.length, 1, `one line stands before the tables: ${text}`);
  for (const w of waves) {
    assert.ok(w.table.length >= 3 && /^[|\s:-]+$/.test(w.table[1]), `wave ${w.n} is a table: ${text}`);
    w.header = cellsOf(w.table[0]);
    w.rows = w.table.slice(2).map(cellsOf);
    for (const r of w.rows) assert.strictEqual(r.length, w.header.length, `wave ${w.n}: cells of ${JSON.stringify(r)}`);
    delete w.table;
  }
  return { lead: before[0], waves, below };
}
const refsIn = (text) => text.match(/(?:[\w.-]+\/[\w.-]+)?#\d+/g) || [];
// rowOf(board, issue) -> {issue, meta, status, title, waits} of the one row of that issue.
function rowOf(board, issue) {
  const hits = board.waves.flatMap((w) => w.rows).filter((r) => r[0] === issue);
  assert.strictEqual(hits.length, 1, `one row for ${issue}: ${JSON.stringify(board)}`);
  const [name, meta, status, title, waits] = hits[0];
  return { issue: name, meta, status, title, waits };
}

module.exports = { V, P, CLI, KIND, HOME_REPO, DEAD_PID, row, table, world, worker, ghBin, repoDir, parseOutput, readBoard, rowOf, refsIn };
