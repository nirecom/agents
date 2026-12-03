"use strict";
// Private cases of tests/bin/feature-2488-audit-test-debt-audit.js: audit.js end to end with an injected test
// abstract node — the suite-run failure paths, and one --dry-run audit whose node plants real v3 duration
// segments so heavy.sh / thj_judge judge them (heavy cleared / carried over, long carried over / cleared,
// and the heavy rows of last-ok.tsv).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../../lib/harness");
const S = require("./_shared");
// Assumed interface: audit.audit({repoDir, node, paths, dryRun, fileTimeout, tan, forgeOf, out}) -> exit code;
// tan.runSuite(req, launch) gets req.cwd = the checkout and req.env.RUN_ALL_DUR_DIR = this node's durations dir.

const HARD = () => require(path.join(S.ROOT, "hooks", "lib", "size-limits.js")).LIMITS.code.hard;
const statePaths = (f) => S.lib("state").statePaths({ cacheDir: f.cache, node: "local" });
const NO_FORGE = () => { throw new Error("a dry run reaches no forge"); };
// runAudit(f, tan) -> {code, lines, p}; RUN_ALL_CACHE_DIR points at the fixture cache while it runs.
function runAudit(f, tan) {
  const p = statePaths(f);
  const lines = [];
  const saved = process.env.RUN_ALL_CACHE_DIR;
  process.env.RUN_ALL_CACHE_DIR = f.cache;
  try {
    const code = S.lib("audit").audit({ repoDir: f.repo, node: "local", paths: p, dryRun: true, fileTimeout: 30, tan,
      forgeOf: NO_FORGE, out: (l) => lines.push(l) });
    return { code, lines, p };
  } finally {
    if (saved === undefined) delete process.env.RUN_ALL_CACHE_DIR; else process.env.RUN_ALL_CACHE_DIR = saved;
  }
}
const noState = (p) => [p.lastRun, p.lastOk].filter((x) => fs.existsSync(x));

caseBegin("audit-suite-failure-leaves-state", "bin/lib/audit-test-debt/audit.js");
test("audit: a suite that did not run throws (its error code, or 'no result'); a HIT run returns 1; none writes state", () => {
  const f = S.auditedRepo();
  const tanOf = (answer) => ({ runSuite: () => answer, runFile: () => assert.fail("no re-run after a failed suite") });
  assert.throws(() => runAudit(f, tanOf({ error: { code: "ETIMEDOUT" } })), /the suite did not run: ETIMEDOUT/);
  assert.throws(() => runAudit(f, tanOf(null)), /the suite did not run: no result/);
  const hit = runAudit(f, tanOf({ status: 1, stdout: "FAIL: tests/a.sh (exit 1)\nHIT: tests/a.sh git push\nResults: 0 passed, 1 failed\n" }));
  assert.equal(hit.code, 1, hit.lines.join("\n"));
  assert.match(hit.lines.join("\n"), /run invalid: 1 HIT line/);
  assert.doesNotMatch(hit.lines.join("\n"), /test debt ledger diff/, "no ledger diff after a HIT");
  assert.deepEqual(noState(hit.p), [], "last-run and last-ok.tsv are not written");
});
caseEnd();

// durFacts(checkout) -> {rid, tok, schema, osa}: what run-all would key this checkout's duration rows with.
function durFacts(checkout) {
  const fwd = (x) => x.replace(/\\/g, "/");
  const script = '. "$1/bin/lib/run-all-parallelism.sh"; . "$1/bin/lib/run-all-durations.sh"; '
    + 'run_all_dur_repo_id "$2" >/dev/null; run_all_dur_host_token >/dev/null; '
    + 'printf "%s\\t%s\\t%s\\t%s" "$RUN_ALL_DUR_REPO_ID" "$RUN_ALL_DUR_HOST_TOKEN" "$RUN_ALL_DUR_SCHEMA" "${RUN_ALL_DUR_OS_ATTR:-fixture}"';
  const r = spawnSync("bash", ["-c", script, "_", fwd(S.ROOT), fwd(checkout)], { encoding: "utf8", timeout: 60000 });
  const [rid, tok, schema, osa] = (r.stdout || "").split("\t");
  assert.ok(rid && tok && schema, `duration facts: ${r.stdout} ${r.stderr}`);
  return { rid, tok, schema, osa };
}
// plantingTan(secs) — a node whose suite run writes one v3 segment ({rel: seconds} x3, PASS) and prints PASS lines.
function plantingTan(secs) {
  return { runFile: () => assert.fail("nothing failed, so nothing is re-run"),
    runSuite: (req) => {
      const d = durFacts(req.cwd);
      const dir = req.env.RUN_ALL_DUR_DIR;
      fs.mkdirSync(dir, { recursive: true });
      const rows = Object.entries(secs).flatMap(([rel, s]) => [s, s, s].map((x) => `${d.rid}|${x}|PASS|completed|${rel}`));
      fs.writeFileSync(path.join(dir, `dur.${d.schema}.${d.tok}.20200101T000001-1.log`), [`#os ${d.osa}`].concat(rows).join("\n") + "\n");
      const pass = Object.keys(secs).map((rel) => `PASS: ${req.cwd}/${rel}`);
      return { status: 0, stderr: "", stdout: pass.concat([`Results: ${pass.length} passed, 0 failed`]).join("\n") + "\n" };
    } };
}
const row = (kind, p, range, prs, value) => [kind, "local", p, "(file)", "pinned", range, prs, "-", "0", value].join("\t");

caseBegin("audit-heavy-long-carry-over-and-heavy-last-ok", "bin/lib/audit-test-debt/audit.js");
test("audit: heavy and long rows are dropped when no longer over HARD and keep range/prs when still over; last-ok gets measured heavy files", () => {
  const big = HARD() + 10;
  const ledger = ["# test-debt-ledger v1",
    row("heavy", "tests/b.sh", "1111111..2222222", "#11", "170"), row("heavy", "tests/h.sh", "1111111..2222222", "#11", "170"),
    row("long", "tests/big.sh", "3333333..4444444", "#22", "600"), row("long", "tests/short.sh", "3333333..4444444", "#22", "600")];
  const ok = "#!/usr/bin/env bash\nexit 0\n";
  const f = S.auditedRepo({ "tests/b.sh": ok, "tests/h.sh": ok, "tests/m.sh": ok, "tests/short.sh": S.lines(3),
    "tests/big.sh": S.lines(big), "tests/test-debt-ledger.tsv": ledger.join("\n") + "\n" });
  const head = S.sh(f.repo, "rev-parse", "HEAD");
  const r = runAudit(f, plantingTan({ "tests/b.sh": 1, "tests/h.sh": 200, "tests/m.sh": 2 }));
  const text = r.lines.join("\n");
  assert.equal(r.code, 0, text);
  const diff = r.lines.map((l) => l.trim()).filter((l) => /^[-+] /.test(l));
  const has = (re) => diff.some((l) => re.test(l));
  assert.ok(has(/^- heavy local tests\/b\.sh /) && !has(/^\+ heavy local tests\/b\.sh /), `measured 1 s: heavy row dropped\n${text}`);
  assert.ok(has(/^\+ heavy local tests\/h\.sh \(file\) pinned 1111111\.\.2222222 #11 - 0 200(\.0+)?$/), `still HARD: range/prs kept, value updated\n${text}`);
  assert.ok(!has(/ tests\/m\.sh /), `never heavy, still not heavy\n${text}`);
  assert.ok(has(/^- long local tests\/short\.sh /) && !has(/^\+ long local tests\/short\.sh /), `shrunk below HARD: long row dropped\n${text}`);
  assert.ok(has(new RegExp(`^\\+ long local tests/big\\.sh \\(file\\) pinned 3333333\\.\\.4444444 #22 - 0 ${big}$`)),
    `still over HARD: range/prs kept, value = lines\n${text}`);
  const lastOk = fs.readFileSync(r.p.lastOk, "utf8");
  for (const p of ["tests/b.sh", "tests/m.sh"]) assert.match(lastOk, new RegExp(`^heavy\\t${p.replace(".", "\\.")}\\t${head}$`, "m"), lastOk);
  assert.doesNotMatch(lastOk, /^heavy\ttests\/h\.sh\t/m, "a HARD file is not recorded as heavy-ok");
  assert.match(fs.readFileSync(r.p.lastRun, "utf8"), new RegExp(head));
});
caseEnd();
