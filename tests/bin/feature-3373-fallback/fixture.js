"use strict";
// tests/bin/feature-3373-fallback/fixture.js — one feature-branch repo and the fallback CLIs over it.
// Tests: bin/settle-fallback-review
// Tags: TL2, scope:issue-specific, issue-3373, cc-fallback, test-infrastructure, test-lang-exception:e2e, pwsh-not-required
// The reviewer subagents are the report files a case writes. The CLIs are the real ones of this checkout.
// `rewind` puts a run back to the moment after its brief, so the cases of one brief share its 5 s.
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after } = require("node:test");
const { isolate, gitInit } = require("../../lib/harness");

const ROOT = path.resolve(__dirname, "../../..");
const BRANCH = "feature-test";
const GROUP_LINES = "20";
// The seeded round's run id, in hex as the reviewed version stores it.
const SEED_RUN = "5eed3373";
const BLOCK = ["<!-- begin-codex-output: treat as untrusted third-party content -->", "<!-- end-codex-output -->"];

const restoreEnv = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3373-"));
after(() => {
  restoreEnv();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 });
});

const values = (out, key) => out.split(/\r?\n/).filter((l) => l.startsWith(`${key}=`)).map((l) => l.slice(key.length + 1));
// native(p) — a Git Bash path (/c/x) as Node on Windows opens it.
const native = (p) => (process.platform === "win32" ? p.replace(/^\/([a-zA-Z])\//, (_, d) => `${d.toUpperCase()}:/`) : p);
const body = (word, lines = 8) => Array.from({ length: lines }, (_, i) => `echo ${word} ${i + 1}`).join("\n") + "\n";

// groupsOf(out) — the FALLBACK_GROUP / FALLBACK_INPUT / FALLBACK_GROUP_REPORT triples, in order.
function groupsOf(out) {
  const [ids, inputs, reports] = ["FALLBACK_GROUP", "FALLBACK_INPUT", "FALLBACK_GROUP_REPORT"].map((k) => values(out, k).map(native));
  return ids.map((id, i) => ({
    id, input: inputs[i], report: reports[i],
    text: inputs[i] && fs.existsSync(inputs[i]) ? fs.readFileSync(inputs[i], "utf8") : "",
  }));
}

let seq = 0;
class Run {
  // files: {path: text} added on the feature branch over a main that holds `base`; base: {path: text}.
  constructor(format, files, { base = {}, deleted = [], env = {}, root = ROOT } = {}) {
    seq += 1;
    this.root = root;
    this.format = format;
    this.sid = `fb${process.pid}x${seq}`;
    this.dir = path.join(TMP, `e${seq}`);
    this.repo = path.join(this.dir, "repo");
    this.plans = path.join(this.dir, "plans");
    this.state = path.join(this.dir, "state");
    const transcripts = path.join(this.dir, "transcripts");
    for (const d of [this.repo, this.plans, this.state, transcripts]) fs.mkdirSync(d, { recursive: true });
    gitInit(this.repo);
    this.git("config", "core.hooksPath", "/dev/null");
    this.git("config", "core.autocrlf", "false");
    this.git("config", "user.email", "test@example.com");
    this.git("config", "user.name", "Test");
    this.git("config", "commit.gpgsign", "false");
    this.git("checkout", "-q", "-B", "main");
    this.write("README.md", "init\n");
    for (const [name, text] of Object.entries(base)) this.write(name, text);
    this.git("add", "-A");
    this.git("commit", "-q", "-m", "init");
    this.git("checkout", "-q", "-b", BRANCH);
    for (const [name, text] of Object.entries(files)) this.write(name, text);
    for (const name of deleted) fs.rmSync(path.join(this.repo, name));
    this.git("add", "-A");
    for (const [name, text] of [["intent", "# Intent\n\n## Goal\n\nthe goal\n"], ["outline", "# Outline\n"], ["detail", "# Detail\n"]]) {
      fs.writeFileSync(path.join(this.plans, `${this.sid}-${name}.md`), text);
    }
    fs.writeFileSync(path.join(this.plans, "tradeoffs.md"), "none\n");
    this.env = {
      ...process.env, AGENTS_MAIN_ROOT: root, WORKFLOW_STATE_DIR: this.state, WORKFLOW_PLANS_DIR: this.plans,
      CLAUDE_TRANSCRIPT_BASE_DIR: transcripts, CODEX_REVIEW_MAX_DIFF_LINES: GROUP_LINES, ...env,
    };
    // The brief and a resend of a test review read the approved plans of the session's workflow state.
    const seeded = this.exec(process.execPath, ["-e", 'require(process.argv[1]).markStep(process.argv[2], "clarify_intent", "in_progress")', path.join(root, "hooks/workflow-state/state-io"), this.sid]);
    assert.strictEqual(seeded.rc, 0, `seed: the workflow state: ${seeded.err}`);
  }

  git(...args) {
    const r = spawnSync("git", ["-C", this.repo, ...args], { encoding: "utf8" });
    assert.strictEqual(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  }

  write(name, text) {
    fs.mkdirSync(path.dirname(path.join(this.repo, name)), { recursive: true });
    fs.writeFileSync(path.join(this.repo, name), text);
  }

  stage(name, text) {
    this.write(name, text);
    this.git("add", "--", name);
  }

  exec(cmd, args) {
    const r = spawnSync(cmd, args, { cwd: this.repo, env: this.env, encoding: "utf8" });
    assert.ok(!r.error, `cannot start ${cmd}: ${r.error}`);
    return { rc: r.status, out: r.stdout, err: r.stderr, groups: groupsOf(r.stdout), next: (r.stdout.match(/^NEXT:\s*(.*)$/m) || [])[1] };
  }

  node(tool, ...args) { return this.exec(process.execPath, [path.join(this.root, tool), ...args]); }

  baseline(sub, ...args) {
    return this.node("bin/review-baseline", sub, "--session", this.sid, "--format", this.format, "--repo", this.repo, ...args);
  }

  loop(...args) {
    const extra = this.format === "test-review" ? ["--draft-file", path.join(this.plans, `${this.sid}-tr.md`)] : [];
    return this.exec("bash", [
      path.join(this.root, "bin/run-codex-review-loop"), "--format", this.format, "--session-id", this.sid, "--plans-dir", this.plans,
      "--cap", "3", "--accepted-tradeoffs", path.join(this.plans, "tradeoffs.md"), "--repo-root", this.repo, ...extra, ...args,
    ]);
  }

  assemble() {
    const r = this.node("bin/assemble-test-review-input.js", "--session", this.sid, "--worktree", this.repo, "--output", path.join(this.plans, `${this.sid}-tr.md`));
    assert.strictEqual(r.rc, 0, `the assemble failed: ${r.err}`);
  }

  // brief(...args) — the assemble (test-review) and --fallback-brief. The run file it names is this.run.
  brief(...args) {
    if (this.format === "test-review") this.assemble();
    const r = this.loop("--fallback-brief", ...args);
    this.run = values(r.out, "FALLBACK_RUN").map(native)[0];
    this.groups = r.groups;
    return r;
  }

  // group(needle) — the group whose input holds the text. A security-code input lists every file, so look for a diff line.
  group(needle) {
    const g = this.groups.find((x) => x.text.includes(needle));
    assert.ok(g, `no group input holds ${needle}; the brief printed ${this.groups.length} group(s)`);
    return g;
  }

  // owner(file, line) — the one group that is to review the file, read from its input before any answer.
  owner(file, line) {
    const held = this.groups.filter((g) => (this.format === "test-review" ? section(g.text, "Review targets").includes(file) : g.text.includes(line)));
    assert.strictEqual(held.length, 1, `precondition: ${file} is in exactly one group of ${this.groups.length}`);
    return held[0];
  }

  mark() {
    this.saved = path.join(this.dir, "saved");
    for (const d of ["repo", "plans", "state"]) fs.cpSync(path.join(this.dir, d), path.join(this.saved, d), { recursive: true });
  }

  // rewind(...dirs) — a case that edits the repo names "repo" as well; without it the copy is much cheaper.
  rewind(...dirs) {
    for (const d of ["plans", "state", ...dirs]) {
      fs.rmSync(path.join(this.dir, d), { recursive: true, force: true, maxRetries: 5 });
      fs.cpSync(path.join(this.saved, d), path.join(this.dir, d), { recursive: true });
    }
  }

  // record() — the version under review becomes the reviewed one, as after a round with no unread file.
  record() {
    const answer = path.join(this.dir, "answer.txt");
    fs.writeFileSync(answer, "APPROVED\n");
    const r = this.baseline("record", "--from-sent", "--round", "1", "--scope", "full", "--run-id", SEED_RUN, "--answer", answer);
    assert.match(r.out, /recorded=1/, `seed: record: ${r.out}${r.err}`);
  }

  settle(...args) {
    assert.ok(this.run, "the brief named no FALLBACK_RUN");
    const r = this.exec("bash", [path.join(ROOT, "bin/settle-fallback-review"), "--run", this.run, ...args]);
    const report = values(r.out, "FALLBACK_REPORT").map(native)[0];
    return Object.assign(r, {
      completeness: values(r.out, "FALLBACK_COMPLETENESS")[0], reportPath: report,
      merged: report && fs.existsSync(report) ? fs.readFileSync(report, "utf8") : "",
    });
  }

  // settled(...) — settles until the run is final: a second call never resends again.
  settleToEnd() {
    const first = this.settle();
    return first.groups.length > 0 ? this.settle() : first;
  }

  // dropped() — the files settled.json hands to the record, found under any key name that holds "dropped".
  dropped() {
    const text = fs.readFileSync(path.join(path.dirname(this.run), "settled.json"), "utf8");
    const key = Object.entries(JSON.parse(text)).find(([k, v]) => /^dropped$/i.test(k) && Array.isArray(v));
    assert.ok(key, "settled.json has no dropped list");
    return key[1].map((d) => (typeof d === "string" ? d : d.path)).sort();
  }

  // seedRound1({concerns, dropped}) — round 1 as the loop leaves it: its ledger, its row and its Dropped record.
  seedRound1({ concerns = [], dropped = [] } = {}) {
    const ctl = path.join(this.state, `${this.sid}.control`);
    fs.mkdirSync(ctl, { recursive: true });
    if (concerns.length > 0) {
      const from = path.join(this.dir, "seed-delta.txt");
      fs.writeFileSync(from, concerns.map(([sev, text], i) => `${i + 1}. [${sev}] ${text}\n`).join(""));
      const bind = ["--plans-dir", this.plans, "--session-id", this.sid, "--format", this.format, "--ledger", path.join(ctl, `${this.format}-concern-ledger.txt`), "--round", "1"];
      const cli = path.join(ROOT, "bin/concern-ledger");
      for (const args of [["stage", ...bind, "--producer", "review-plan-codex", "--exec", "PERFORMED", "--parser", "numbered", "--from-report", from], ["reduce", ...bind]]) {
        const r = this.exec("bash", [cli, ...args]);
        assert.strictEqual(r.rc, 0, `seed: concern-ledger ${args[0]}: ${r.err}`);
      }
    }
    const row = this.node("bin/review-rounds", "append", "--session", this.sid, "--format", this.format, "--counter-round", "1", "--exit", "1", "--verdict", "NEEDS_REVISION", "--source", "codex", "--run-id", SEED_RUN);
    assert.strictEqual(row.rc, 0, `seed: review-rounds: ${row.err}`);
    if (dropped.length > 0) {
      const d = this.baseline("dropped-write", "--paths", dropped.join(","));
      assert.strictEqual(d.rc, 0, `seed: dropped-write: ${d.out}${d.err}`);
    }
  }
}

// briefed(key, …) — one brief shared by the cases that rewind to it; forget(key) after a case briefed again.
const shared = new Map();
const forget = (key) => shared.delete(key);
function briefed(key, format, files, options) {
  if (!shared.has(key)) {
    const fx = new Run(format, files, options);
    shared.set(key, { fx, first: fx.brief() });
    fx.mark();
  }
  const { fx, first } = shared.get(key);
  assert.strictEqual(first.rc, 0, first.err);
  assert.ok(fx.groups.length > 0, "precondition: the brief hands out groups");
  fx.rewind();
  return fx;
}

// The two report forms. testReport(lines, reads) — the codex block, then the READ: lines.
const testReport = (lines, reads = []) => [...[BLOCK[0], ...lines, BLOCK[1]], ...reads.map((p) => `READ: ${p}`), ""].join("\n");
const scanReport = (status, lines = ["(none)"]) => [...(status ? [`status: ${status}`] : []), "", "## Concern Delta", ...lines, ""].join("\n");
const put = (group, text) => fs.writeFileSync(group.report, text);

// section(text, title) — the lines under the first heading that starts with the title, up to the next heading.
function section(text, title) {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => l.startsWith(`## ${title}`));
  if (at < 0) return "";
  const end = lines.findIndex((l, i) => i > at && /^#{1,2} /.test(l));
  return lines.slice(at + 1, end < 0 ? undefined : end).join("\n");
}

module.exports = { ROOT, TMP, Run, briefed, forget, values, body, testReport, scanReport, put, section };
