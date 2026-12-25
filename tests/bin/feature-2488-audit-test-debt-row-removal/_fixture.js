"use strict";
// Private helpers of ../feature-2488-audit-test-debt-row-removal.js: the one audited repo its cases share, the
// consecutive-PASS record they plant and read back, and one CLI audit with the days it may have started on.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const S = require("../feature-2488-audit-test-debt/_shared");
const { cli, paths } = require("../feature-2488-audit-test-debt/_cli");

const LEDGER_REL = "tests/test-debt-ledger.tsv";
const BRANCH = "audit-test-debt/local";
const PAST = "2000-01-01";
const PASSING = "#!/usr/bin/env bash\nexit 0\n";
const PLAN = ["tests/due.sh", "tests/young.sh", "tests/branch-only.sh", "tests/bad.sh"];
const ledgerLib = require(path.join(S.ROOT, "bin", "lib", "test-debt-ledger.js"));
const flakyRow = (p) => S.entry({ path: p, state: "flaky", flaky: "1" });
const xfailRow = (p, node = "local") => S.entry({ path: p, node, flaky: "0" });
const heavyRow = (p, node = "local") => S.entry({ kind: "heavy", path: p, node, flaky: "0", value: "170" });
const longRow = (p) => S.entry({ kind: "long", path: p, node: "worker-1", flaky: "0", value: "600" });

const GONE = [xfailRow("tests/gone.sh"), heavyRow("tests/gone.sh"), xfailRow("tests/gone-worker.sh", "worker-1"),
  heavyRow("tests/gone-worker.sh", "worker-1")];
const STAYING = [xfailRow("tests/kept.sh"), heavyRow("tests/kept.sh"), xfailRow("tests/kept.sh", "worker-1"), longRow("tests/kept.sh"),
  longRow("tests/gone-long.sh")];
const LATER = xfailRow("tests/later.sh", "worker-1");
const MAIN = [flakyRow("tests/due.sh"), flakyRow("tests/young.sh"), flakyRow("tests/bad.sh"), LATER].concat(GONE, STAYING);

// The run-all stub reports PASS for each path, FAIL for the names in <ctl>/fail, a HIT line while <ctl>/hit
// exists, and moves origin's main to the sha in <ctl>/advance while the suite runs.
function stubOf(ctl, bare) {
  const plan = PLAN.map((p, i) => `printf 'plan\\t${i + 1}\\t1\\t${p}\\tTL2\\n'`).join("; ");
  return "#!/usr/bin/env bash\n" +
    `for a in "$@"; do if [ "$a" = "--print-plan" ]; then ${plan}; exit 0; fi; done\n` +
    `if [ -f '${ctl}/advance' ]; then git -C '${bare}' update-ref refs/heads/main "$(cat '${ctl}/advance')" || exit 1; fi\n` +
    "rc=0\nfor a in \"$@\"; do case \"$a\" in *.sh)\n" +
    `  if grep -qxF "$(basename "$a")" '${ctl}/fail' 2>/dev/null; then echo "FAIL: $a (exit 1)"; rc=1; else echo "PASS: $a"; fi;;\n` +
    "esac; done\n" +
    `if [ -f '${ctl}/hit' ]; then echo "HIT: tests/due.sh git push"; fi\n` +
    "echo \"Results: done\"\nexit $rc\n";
}

let shared = null;
// fixture() -> {repo, bare, cache, home, ctl, later, p}: main holds MAIN; the unmerged audit branch adds the
// branch-only row; later is a commit adding LATER's file, already on origin but not on its main.
function fixture() {
  if (shared) return shared;
  const ctl = S.tmpDir("removal-ctl").replace(/\\/g, "/");
  const files = { [LEDGER_REL]: ledgerLib.serialize(MAIN), "tests/kept.sh": PASSING };
  for (const p of PLAN) files[p] = PASSING;
  const f = S.auditedRepo(files);
  S.commit(f.repo, { "tests/run-all.sh": stubOf(ctl, f.bare.replace(/\\/g, "/")) }, "stub");
  S.sh(f.repo, "push", "-q", "origin", "main");
  S.sh(f.repo, "checkout", "-q", "-b", BRANCH);
  S.commit(f.repo, { [LEDGER_REL]: ledgerLib.serialize(MAIN.concat([flakyRow("tests/branch-only.sh")])) }, "earlier audit");
  S.sh(f.repo, "push", "-q", "origin", BRANCH);
  S.sh(f.repo, "checkout", "-q", "-b", "next", "main");
  const later = S.commit(f.repo, { "tests/later.sh": PASSING }, "add later.sh");
  S.sh(f.repo, "push", "-q", "origin", "next");
  S.sh(f.repo, "checkout", "-q", "main");
  shared = Object.assign(f, { ctl, later, p: paths(f) });
  return shared;
}

const streakFile = (f) => path.join(f.p.root, "flaky-streak.tsv");
function plantStreaks(f, rows) {
  fs.mkdirSync(f.p.root, { recursive: true });
  fs.writeFileSync(streakFile(f), rows.map((r) => r.join("\t") + "\n").join(""));
}
const streaks = (f) => new Map(fs.readFileSync(streakFile(f), "utf8").split(/\r?\n/).filter(Boolean).map((l) => {
  const [p, count, date] = l.split("\t");
  return [p, [Number(count), date]];
}));
const today = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
};
// run(f, args) — one audit; days holds the calendar days it may have started on (two only around midnight).
function run(f, args) {
  const before = today();
  const r = cli(f, args);
  return Object.assign(r, { days: [before, today()] });
}
const setCtl = (f, name, body) => (body === null ? fs.rmSync(`${f.ctl}/${name}`, { force: true }) : fs.writeFileSync(`${f.ctl}/${name}`, body));
const says = (r, line) => assert.ok(r.out.split(/\r?\n/).some((l) => l.trim() === line), `prints "${line}": ${r.out}`);
// recorded(f, p, count, r) — p's record is count, dated on the run's day.
function recorded(f, p, count, r) {
  const rec = streaks(f).get(p);
  assert.ok(rec && rec[0] === count && r.days.includes(rec[1]), `${p}: ${JSON.stringify(rec)}, want ${count} on ${r.days[0]}\n${r.out}`);
}
const PLANTED = [["tests/due.sh", 6, PAST], ["tests/bad.sh", 6, PAST]];

module.exports = { LEDGER_REL, BRANCH, PAST, PLAN, PLANTED, GONE, STAYING, LATER, ledgerLib, flakyRow, fixture, streakFile,
  plantStreaks, streaks, today, run, setCtl, says, recorded };
