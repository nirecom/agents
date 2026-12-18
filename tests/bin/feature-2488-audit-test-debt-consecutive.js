#!/usr/bin/env node
"use strict";
// Tests: bin/audit-test-debt
// Tags: TL2, scope:issue-specific, test-debt, audit, ledger, batch, rotation, full-generation
// #2488 reopen — three bin/audit-test-debt runs on the same HEAD against a local bare origin. Run 1 ends
// partial (its second batch exits 3), run 2 runs the not-run paths first and completes, run 3 skips. The
// run-all stub logs each batch's arguments to a control dir. Split from
// ./feature-2488-audit-test-debt-batch-publish.js (time-hard-limit: real git took that file past 150 s).
// TL3 gap: a 20 h run on a real test compute node is not observed here.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const S = require("./feature-2488-audit-test-debt/_shared");
const { cli, paths } = require("./feature-2488-audit-test-debt/_cli");

const restore = isolate();
after(() => { S.cleanup(); restore(); });

const BRANCH = "audit-test-debt/local";
const PASSING = "#!/usr/bin/env bash\nexit 0\n";

// The plan size comes from BATCH_FILES so the suite always spans two batches: BATCH_FILES paths, then one.
function fixture() {
  const n = S.lib("batch").BATCH_FILES;
  const ctl = S.tmpDir("consecutive-ctl").replace(/\\/g, "/");
  const names = Array.from({ length: n + 1 }, (_, i) => `tests/t${String(i).padStart(4, "0")}.sh`);
  const last = names[n];
  const stub = "#!/usr/bin/env bash\n" +
    "for a in \"$@\"; do if [ \"$a\" = \"--print-plan\" ]; then\n" +
    `  i=0; while [ $i -le ${n} ]; do printf 'plan\\t%d\\t1\\ttests/t%04d.sh\\tTL2\\n' $((i+1)) $i; i=$((i+1)); done; exit 0\n` +
    "fi; done\n" +
    `printf '%s\\n' "$*" >>'${ctl}/calls.log'\n` +
    `if [ -f '${ctl}/partial' ]; then for a in "$@"; do case "$a" in *${path.basename(last)}) echo "TIMEOUT: $a"; exit 3;; esac; done; fi\n` +
    "c=0; for a in \"$@\"; do case \"$a\" in *.sh) echo \"PASS: $a\"; c=$((c+1));; esac; done\n" +
    "echo \"Results: $c passed, 0 failed\"\nexit 0\n";
  const files = { "tests/run-all.sh": stub };
  for (const p of names) files[p] = PASSING;
  const f = S.auditedRepo(files);
  return Object.assign(f, { ctl, names, last });
}
const calls = (f) => (fs.existsSync(`${f.ctl}/calls.log`) ? fs.readFileSync(`${f.ctl}/calls.log`, "utf8").split(/\r?\n/).filter(Boolean) : []);
const firstPath = (line) => (line.split(/\s+/).find((a) => /\.sh$/.test(a)) || "").replace(/\\/g, "/");
const trailer = (f, key) => S.sh(f.bare, "log", "-1", `--format=%(trailers:key=${key},valueonly)`, BRANCH).trim();
const observed = (f) => fs.readFileSync(paths(f).observed, "utf8").split(/\r?\n/).filter(Boolean).map((l) => l.split("\t"));

caseBegin("consecutive-partial-complete-skip", "bin/audit-test-debt");
test("consecutive: partial run, then the not-run paths first and complete, then skip — all on one HEAD", () => {
  const f = fixture();
  const head = S.sh(f.repo, "rev-parse", "HEAD").trim();
  fs.writeFileSync(`${f.ctl}/partial`, "");

  const r1 = cli(f, ["--node", "local"]);
  assert.equal(r1.status, 0, `run 1: ${r1.out}`);
  assert.equal(trailer(f, "Audit-Head"), head, "run 1 marks HEAD");
  assert.equal(trailer(f, "Audit-Complete"), "no", "run 1 is partial");
  assert.equal(trailer(f, "Audit-Not-Run"), "1", "run 1 left one path not run");
  // #3291 D4/D9: no record -> a new full generation; it stays running while a plan path is unobserved.
  assert.deepEqual(["Audit-Mode", "Audit-Full-Start-Head", "Audit-Full-State", "Audit-Full-Done-Head"].map((k) => trailer(f, k)),
    ["full", head, "running", "none"], "run 1 starts a running full generation");
  const started = trailer(f, "Audit-Full-Started");
  assert.match(started, /^\d+$/, "run 1 records the generation start epoch");
  assert.ok(fs.existsSync(paths(f).observed), `run 1 wrote observed.tsv after its publish: ${r1.out}`);
  const seen1 = observed(f).map((x) => x[0]);
  assert.equal(seen1.length, f.names.length - 1, "run 1 observed every path but the not-run one");
  assert.ok(!seen1.includes(f.last), "the not-run path is not observed");
  const before = calls(f).length;

  fs.unlinkSync(`${f.ctl}/partial`);
  const r2 = cli(f, ["--node", "local"]);
  assert.equal(r2.status, 0, `run 2: ${r2.out}`);
  const run2 = calls(f).slice(before);
  assert.ok(run2.length > 0, "run 2 ran batches");
  assert.ok(firstPath(run2[0]).endsWith(f.last), `run 2 starts with the path run 1 did not run: ${firstPath(run2[0])}`);
  assert.equal(trailer(f, "Audit-Head"), head, "run 2 marks the same HEAD");
  assert.equal(trailer(f, "Audit-Complete"), "yes", "run 2 completes the audit");
  // #3291 D4 rule 3 / D5 (i)+(iv): the running generation continues and runs only the path run 1 did not observe.
  const ran2 = run2.flatMap((l) => l.split(/\s+/).filter((a) => /\.sh$/.test(a)).map((a) => a.replace(/\\/g, "/")));
  assert.equal(ran2.length, 1, `run 2 runs one path: ${ran2.join(" ")}`);
  assert.deepEqual(["Audit-Mode", "Audit-Full-Started", "Audit-Full-State", "Audit-Full-Done-Head"].map((k) => trailer(f, k)),
    ["full", started, "done", head], "run 2 finishes the same generation at HEAD");
  const rows = observed(f);
  assert.deepEqual(rows.map((x) => x[0]).sort(), [...f.names].sort(), "every path is observed after run 2");
  for (const x of rows) assert.equal(x[1], head, `${x[0]} observed at HEAD`);
  const tip = S.sh(f.bare, "rev-parse", BRANCH).trim();
  const after2 = calls(f).length;

  const r3 = cli(f, ["--node", "local"]);
  assert.equal(r3.status, 0, `run 3: ${r3.out}`);
  assert.ok(r3.out.includes(`already audited ${S.short(head)}; nothing to do`), `run 3 skips: ${r3.out}`);
  assert.equal(calls(f).length, after2, "run 3 runs no batch");
  assert.equal(S.sh(f.bare, "rev-parse", BRANCH).trim(), tip, "run 3 pushes nothing");
});
caseEnd();
