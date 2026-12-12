"use strict";
// World of tests/bin/feature-3228-qcd-kpi-sources.js (#3228 S5). No case markers. Pins every root to a temp
// dir, builds sessions (state events, transcripts, intent, concern ledgers), the askuser route log, and a gh
// stub. The gh stub answers JSON by subcommand and honors only --state and --label (any --search is ignored):
// repo view -> example-owner/agents; issue list -> issues; issue view <n> -> that issue; pr list -> PRs; api graphql -> the issues under
// data.repository.issues.nodes, data.search.nodes, data.nodes, plus data.repository.issue for a number= arg.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("./fixture");
const P = require("../../lib/pm-state-fixture");

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "qcd-sources-"));
const ROOTS = {
  stateDir: path.join(TMP, "workflow-state"),
  plansDir: path.join(TMP, "plans"),
  transcriptBase: path.join(TMP, "projects"),
  logDir: path.join(TMP, "agents-state", "logs"),
  auditCacheDir: path.join(TMP, "run-all-cache"),
};
const PROJ = path.join(ROOTS.transcriptBase, "c--fixture-repo");
process.env.RUN_ALL_CACHE_DIR = ROOTS.auditCacheDir;
process.env.WORKFLOW_STATE_DIR = ROOTS.stateDir;
process.env.WORKFLOW_PLANS_DIR = ROOTS.plansDir;
process.env.AGENTS_STATE_DIR = path.dirname(ROOTS.logDir);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = ROOTS.transcriptBase;
delete process.env.CLAUDE_CODE_SESSION_ID;

const NOW = new Date("2026-12-05T03:00:00.000Z");
const H = 3600 * 1000;
const D = 24 * H;
const ago = (ms, from = NOW) => new Date(from.getTime() - ms).toISOString();

function reset() {
  for (const d of Object.values(ROOTS)) fs.rmSync(d, { recursive: true, force: true });
  for (const d of [...Object.values(ROOTS), PROJ]) fs.mkdirSync(d, { recursive: true });
}
const cleanup = () => fs.rmSync(TMP, { recursive: true, force: true });

const v1Row = (id) => JSON.parse(fs.readFileSync(F.V1, "utf8")).kpis.find((k) => k.id === id);

function argValue(args, flag) {
  const i = args.indexOf(flag);
  return i >= 0 ? String(args[i + 1]) : null;
}
const hasLabel = (it, name) => (Array.isArray(it.labels) ? it.labels : (it.labels && it.labels.nodes) || []).some((l) => l.name === name);

// #3228 p3: a graphql PR search (`... on PullRequest`) answers the merged PRs as one page, commits in
// {pageInfo, nodes {commit}}; `pullRequest(number:)` answers that PR's commits. --slurp wraps the page in an array.
const commitConn = (cs) => ({ pageInfo: { hasNextPage: false, endCursor: null },
  nodes: (cs || []).map((c) => ({ commit: { authoredDate: c.authoredDate, committedDate: c.committedDate } })) });
function prSearch(a, prs) {
  const q = a.join(" ");
  let page;
  if (/pullRequest\s*\(/.test(q)) {
    const m = q.match(/number[:=]\s*(\d+)/);
    const p = m ? prs.find((x) => x.number === Number(m[1])) : null;
    page = { data: { repository: { pullRequest: p ? { number: p.number, commits: commitConn(p.commits) } : null } } };
  } else {
    page = { data: { search: { pageInfo: { hasNextPage: false, endCursor: null },
      nodes: prs.filter((p) => p.mergedAt).map((p) => ({ number: p.number, mergedAt: p.mergedAt, commits: commitConn(p.commits) })) } } };
  }
  return JSON.stringify(a.includes("--slurp") ? [page] : page);
}

// gh({issues, prs, fail}) -> fn(args) returning stdout; fn.calls keeps every args array.
function gh(data = {}) {
  const issues = data.issues || [];
  const prs = data.prs || [];
  const fn = (args) => {
    const a = args.map(String);
    fn.calls.push(a);
    if (data.fail) throw new Error("gh: HTTP 502 (fixture)");
    const state = argValue(a, "--state");
    const label = argValue(a, "--label");
    if (a[0] === "repo" && a[1] === "view") return JSON.stringify({ nameWithOwner: "example-owner/agents" });
    if (a[0] === "issue" && a[1] === "view") return JSON.stringify(issues.find((i) => String(i.number) === a[2].replace("#", "")) || {});
    if (a[0] === "issue" && a[1] === "list") {
      const want = state || "open";
      return JSON.stringify(issues.filter((i) => (want === "all" || i.state.toLowerCase() === want) && (!label || hasLabel(i, label))));
    }
    if (a[0] === "pr" && a[1] === "list") {
      const want = state || "open";
      return JSON.stringify(prs.filter((p) => want === "all" || (want === "merged" ? !!p.mergedAt : !p.mergedAt)));
    }
    if (a[0] === "api" && a[1] === "graphql" && /on\s+PullRequest|pullRequest\s*\(/.test(a.join(" "))) return prSearch(a, prs);
    if (a[0] === "api" && a[1] === "graphql") {
      const m = a.join(" ").match(/number[:=]\s*(\d+)/);
      const one = m ? issues.find((i) => i.number === Number(m[1])) : null;
      return JSON.stringify({ data: { repository: { issues: { nodes: issues }, issue: one }, search: { nodes: issues }, nodes: issues } });
    }
    throw new Error(`gh fixture: unhandled ${a.join(" ")}`);
  };
  fn.calls = [];
  return fn;
}

// issue(n, over) — one issue in both the gh list shape and the GraphQL shape; reopenedAt adds a ReopenedEvent.
function issue(n, over = {}) {
  const labels = (over.labelNames || []).map((name) => ({ name }));
  const events = (over.reopenedAt || []).map((createdAt) => ({ __typename: "ReopenedEvent", createdAt }));
  return Object.assign({ number: n, state: "OPEN", createdAt: ago(20 * D), closedAt: null, labels,
    stateReason: events.length ? "REOPENED" : null, timelineItems: { nodes: events },
    closedByPullRequestsReferences: [] }, over);
}

function pr(n, over = {}) {
  const closes = (over.closes || []).map((number) => ({ number }));
  return Object.assign({ number: n, state: over.mergedAt ? "MERGED" : "OPEN", createdAt: ago(40 * D), mergedAt: null,
    closingIssuesReferences: closes, commits: [] }, over);
}

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";

// session(n, {issues, events, records, subagent, ledgers}) -> sid; every session gets a state file so the
// step-durations readers see it. An issues item holding "#" ("other-owner/tools#101") is written as is.
function session(n, o = {}) {
  const sid = P.uuid(n);
  const at = o.at || ago(D);
  const events = o.events || [{ kind: "step_status", step: "research", status: "complete", at, seq: 1 }];
  write(path.join(ROOTS.stateDir, `${sid}.json`), JSON.stringify({ session_id: sid, created_at: at, events }));
  if (o.issues) write(path.join(ROOTS.plansDir, `${sid}-intent.md`), `# fixture\n\n## Issues\n\n${o.issues.map((i) => (String(i).includes("#") ? `- ${i}` : `- #${i}`)).join("\n")}\n`);
  write(path.join(PROJ, `${sid}.jsonl`), jsonl(o.records || [user(at, "start")]));
  if (o.subagent) write(path.join(PROJ, sid, "subagents", "agent-fixture.jsonl"), jsonl(o.subagent));
  for (const [format, rows] of Object.entries(o.ledgers || {})) {
    const lines = [`#concern-ledger-v2|${format}|${sid}|cycle=1`];
    rows.forEach(([sev, st], i) => lines.push(`C${i + 1}|${sev}|${st}|1|1|0000000${i}|0000000${i}|codex|codex|-|fixture concern ${i}`));
    write(path.join(ROOTS.stateDir, `${sid}.control`, `${format}-concern-ledger.txt`), lines.join("\n") + "\n");
  }
  return sid;
}

const user = (timestamp, text) => ({ type: "user", timestamp, message: { role: "user", content: text } });
const assistant = (timestamp, id, usage = {}) => ({ type: "assistant", timestamp,
  message: { id, role: "assistant", content: [{ type: "text", text: "ok" }], usage } });

// prompts(n, start) -> records holding n user waits (n + 1 human prompts with an assistant turn between).
function prompts(n, start) {
  const t0 = Date.parse(start);
  const out = [user(new Date(t0).toISOString(), "first")];
  for (let i = 0; i < n; i++) {
    out.push(assistant(new Date(t0 + (2 * i + 1) * 60000).toISOString(), `m-${start}-${i}`));
    out.push(user(new Date(t0 + (2 * i + 2) * 60000).toISOString(), `prompt ${i}`));
  }
  return out;
}

function routes(rows) {
  write(path.join(ROOTS.logDir, "askuser-routes.jsonl"),
    jsonl(rows.map(([sid, route]) => ({ version: 1, ts: ago(D), session_id: sid, dialog_id: null, route, step: "detail", jev_called: route === "answered" }))));
}

// auditRun(node, ageMs) — audit-test-debt's <cacheDir>/test-debt-audit/<node>/last-run, mtime ageMs before NOW;
// ageMs null leaves the node dir without a last-run.
function auditRun(node, ageMs) {
  const dir = path.join(ROOTS.auditCacheDir, "test-debt-audit", node);
  fs.mkdirSync(dir, { recursive: true });
  if (ageMs == null) return dir;
  const file = path.join(dir, "last-run");
  fs.writeFileSync(file, "");
  const t = new Date(NOW.getTime() - ageMs);
  fs.utimesSync(file, t, t);
  return file;
}

// ctxFor(id, {now, gh, git, formula}) -> the adapter ctx of one v1 row.
function ctxFor(id, o = {}) {
  const row = v1Row(id);
  return { now: o.now || NOW, window: row.window, formula: o.formula || row.formula, gh: o.gh || gh(),
    git: o.git || (() => { throw new Error("git fixture: not configured"); }), roots: Object.assign({}, ROOTS) };
}

// measure(id, opts) — the v1 row's source from the real registry, called with ctxFor(id, opts).
async function measure(id, o) {
  const registry = F.load("bin/lib/qcd-kpi/sources/registry.js");
  const src = registry[v1Row(id).source];
  if (!src || typeof src.measure !== "function") throw new Error(`no source ${v1Row(id).source} for ${id}`);
  return src.measure(ctxFor(id, o));
}

// pct(v, frac) — v is frac in percent (v1 unit "%"); a fraction (100x off) fails.
const pct = (v, frac) => typeof v === "number" && Math.abs(v - frac * 100) < 0.01;

module.exports = { TMP, ROOTS, PROJ, NOW, H, D, ago, reset, cleanup, v1Row, gh, issue, pr, session, user, assistant, prompts, routes, auditRun, ctxFor, measure, pct };
