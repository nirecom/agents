"use strict";
// Cases of tests/bin/feature-3228-cron-jobs.js: what real job processes do, print and see.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { ROOT, jobRow, endRows } =require("./runner");
const { TMP, LOG, R, job, run, order } = require("./job-world");

function orderCases() {
  test("3228 S6: jobs run in list order and the ones after a failure still run", () => {
    run([job("first", 0), job("broken", 3), job("last", 0)]);
    assert.deepStrictEqual(order(), ["first", "broken", "last"]);
  });
  test("3228 S6: any failed job -> exit 1", () => {
    assert.strictEqual(run([job("first", 0), job("broken", 3), job("last", 0)]).status, 1);
  });
  test("3228 S6: every job succeeding -> exit 0", () => {
    assert.strictEqual(run([job("first", 0), job("last", 0)]).status, 0);
  });
  test("3228 S6: a job whose bin does not exist counts as failed and the next job still runs", () => {
    const r = run([jobRow("ghost", path.join(TMP, "no-such-job.js")), job("last", 0)]);
    assert.deepStrictEqual([r.status, order()], [1, ["last"]]);
  });
}

function logRowCases() {
  test("3228 S6: one end row per job with its name, exit code and the tail of its stderr", () => {
    run([job("first", 0), job("broken", 3), job("last", 0)]);
    const rows = endRows(LOG);
    assert.deepStrictEqual(rows.map((r) => [r.name, r.exit_code]), [["first", 0], ["broken", 3], ["last", 0]]);
    assert.match(String(rows[1].stderr_tail), /broken-tail/);
  });
  test("3228 S6: a second night appends rows instead of replacing them", () => {
    run([job("first", 0)], { day: 5 });
    run([job("first", 0)], { day: 6 });
    assert.strictEqual(endRows(LOG).length, 2);
  });
  test("3383: a start row that cannot be written -> exit 1, no job runs (its tries could not be counted), the finish still runs", () => {
    fs.mkdirSync(LOG, { recursive: true });
    const r = run([job("first", 0), job("last", 0)]);
    assert.deepStrictEqual([r.status, order()], [1, []], String(r.stderr).slice(0, 300));
    assert.match(String(r.stderr), /cannot append to/);
    assert.strictEqual(R.calls().filter((n) => n === "reconcile").length, 1);
  });
  test("3228 S6: an end row that cannot be appended -> exit 1 even when every job succeeded; the next jobs still run", () => {
    const r = run([job("first", 0), job("last", 0)], { failEnd: true });
    assert.strictEqual(r.status, 1, String(r.stderr).slice(0, 300));
    assert.deepStrictEqual([...new Set(order())].sort(), ["first", "last"]);
  });
}

// #2488 D13: the job's stdout is piped, relayed to the runner's stdout and kept as the row's stdout_tail; both
// tails pass redactSecrets before they reach the jsonl. The token is built at run time (no literal in this file).
const FAKE_TOKEN = ["gh", "p_", require("node:crypto").randomBytes(18).toString("hex")].join("");
function loudJob(name) {
  const file = path.join(TMP, `${name}.js`);
  fs.writeFileSync(file, `process.stdout.write("out first\\n${name}-out-tail leak ${FAKE_TOKEN}\\n");\n`
    + `process.stderr.write("${name}-err-tail leak ${FAKE_TOKEN}\\n");\n`);
  return jobRow(name, file);
}
// printJob(name, text) — a fixture job that writes text to stdout as-is.
function printJob(name, text) {
  const file = path.join(TMP, `${name}.js`);
  fs.writeFileSync(file, `process.stdout.write(${JSON.stringify(text)});\n`);
  return jobRow(name, file);
}
function stdoutCases() {
  test("2488 D13: a job's stdout line is in the row's stdout_tail and relayed to the runner's stdout", () => {
    const r = run([loudJob("loud")]);
    const row = endRows(LOG)[0];
    assert.match(String(row && row.stdout_tail), /loud-out-tail/, JSON.stringify(row));
    assert.match(String(r.stdout), /^loud-out-tail/m);
    // Every line arrives whole and in order: relayed as written, kept in the tail with only the token redacted.
    assert.ok(String(r.stdout).includes(`out first\nloud-out-tail leak ${FAKE_TOKEN}\n`), String(r.stdout).slice(0, 300));
    assert.strictEqual(row.stdout_tail, "out first\nloud-out-tail leak <redacted>");
  });
  test("2488 D13: a job printing 25 lines keeps only the last 20 in stdout_tail", () => {
    const lines = Array.from({ length: 25 }, (_, i) => `L${String(i + 1).padStart(2, "0")}`);
    run([printJob("many", lines.join("\n") + "\n")]);
    const row = endRows(LOG)[0];
    assert.strictEqual(row && row.stdout_tail, lines.slice(-20).join("\n"), JSON.stringify(row));
  });
  test("2488 D13: a job printing over 4000 chars keeps only the last 4000 in stdout_tail", () => {
    run([printJob("wide", "a".repeat(4500) + "END\n")]);
    const row = endRows(LOG)[0];
    assert.strictEqual(row && row.stdout_tail, "a".repeat(3997) + "END", String(JSON.stringify(row)).slice(0, 300));
  });
  test("2488 D13: a ghp_-shaped token becomes <redacted> in both stdout_tail and stderr_tail", () => {
    run([loudJob("loud")]);
    const row = endRows(LOG)[0];
    assert.ok(row, "no end row");
    for (const k of ["stdout_tail", "stderr_tail"]) {
      assert.strictEqual(typeof row[k], "string", `${k} missing: ${JSON.stringify(Object.keys(row))}`);
      assert.ok(!row[k].includes(FAKE_TOKEN), `${k} keeps the token`);
      assert.match(row[k], /loud-(out|err)-tail leak <redacted>/, k);
    }
  });
  test("2488 D13: the log file itself never holds the token", () => {
    run([loudJob("loud")]);
    assert.ok(!fs.readFileSync(LOG, "utf8").includes(FAKE_TOKEN));
  });
}

// #3228 reopen D3: the job child gets the runner's env with dirname(process.execPath) prepended to the PATH key,
// found case-insensitively (Windows may spell it `Path`); with no such key a `PATH` is created.
const sameDir = (a, b) => (process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));
const ENV_OUT = path.join(TMP, "env.json");
const FAKE_DIR = path.join(TMP, "fake-path-entry");
function envJob() {
  const file = path.join(TMP, "env-job.js");
  fs.writeFileSync(file, "const e = process.env;\nconst keys = Object.keys(e).filter((k) => k.toLowerCase() === \"path\");\n"
    + `require("fs").writeFileSync(${JSON.stringify(ENV_OUT)}, JSON.stringify({ keys, value: keys.length ? e[keys[0]] : null }));\n`);
  return jobRow("env", file);
}
// runWithPathKey(key, value) -> {keys, value} the job child saw; key null runs the runner with no PATH-like key.
function runWithPathKey(key, value) {
  const env = {};
  for (const [k, v] of Object.entries(R.env())) if (k.toLowerCase() !== "path") env[k] = v;
  if (key) env[key] = value;
  fs.rmSync(ENV_OUT, { force: true });
  const r = run([envJob()], { env });
  assert.strictEqual(r.status, 0, String(r.stderr).slice(0, 300));
  return JSON.parse(fs.readFileSync(ENV_OUT, "utf8"));
}
const entries = (v) => String(v).split(path.delimiter);
const ORIGINAL = `${FAKE_DIR}${path.delimiter}${process.env.PATH || process.env.Path || ""}`;
function childPathCases() {
  test("3228 D3: with a PATH key the job's PATH starts with the runner node's dir and keeps the rest", () => {
    const seen = runWithPathKey("PATH", ORIGINAL);
    assert.deepStrictEqual(seen.keys, ["PATH"]);
    assert.ok(sameDir(entries(seen.value)[0], path.dirname(process.execPath)), seen.value.slice(0, 300));
    assert.strictEqual(entries(seen.value).slice(1).join(path.delimiter), ORIGINAL);
  });
  test("3228 D3: a key spelled `Path` is the one rewritten; no second PATH key appears", () => {
    const seen = runWithPathKey("Path", ORIGINAL);
    assert.deepStrictEqual(seen.keys, ["Path"]);
    assert.ok(sameDir(entries(seen.value)[0], path.dirname(process.execPath)), seen.value.slice(0, 300));
    assert.strictEqual(entries(seen.value).slice(1).join(path.delimiter), ORIGINAL);
  });
  test("3228 D3: no PATH-like key at all -> the job gets a PATH holding the runner node's dir", () => {
    const seen = runWithPathKey(null);
    assert.deepStrictEqual(seen.keys, ["PATH"]);
    assert.ok(sameDir(entries(seen.value)[0], path.dirname(process.execPath)), String(seen.value).slice(0, 300));
  });
}

function jobProcessCases() {
  for (const [label, row, why] of [
    ["whose bin does not exist", jobRow("ghost", path.join(TMP, "no-such-job.js")), /bin not found: .*no-such-job\.js/],
    ["without a command", { ...jobRow("ghost", ""), command: [] }, /job has no command/],
  ]) {
    test(`3383: a job ${label}: its end row has no exit code and says why, the next job runs, exit 1`, () => {
      const r = run([row, job("last", 0)]);
      const end = endRows(LOG).find((x) => x.name === "ghost");
      assert.deepStrictEqual([r.status, order(), end && end.exit_code], [1, ["last"], null], String(r.stderr).slice(0, 300));
      assert.match(end.stderr_tail, why);
    });
  }
  test("3383: a job runs in the checkout root with its own args, and its stderr reaches the runner's stderr", () => {
    const file = path.join(TMP, "where.js");
    fs.writeFileSync(file, "process.stdout.write(JSON.stringify([process.cwd(), process.argv.slice(2)]));\nprocess.stderr.write(\"where-err\\n\");\n");
    const r = run([jobRow("where", file, ["one", "two words"])]);
    const [cwd, args] = JSON.parse(endRows(LOG)[0].stdout_tail);
    assert.ok(sameDir(cwd, ROOT), cwd);
    assert.deepStrictEqual(args, ["one", "two words"]);
    assert.match(String(r.stderr), /^where-err$/m);
  });
  test("3383: without --bash an inherited AGENTS_BASH_PATH does not reach the job", () => {
    const file = path.join(TMP, "bash-env.js");
    fs.writeFileSync(file, "process.stdout.write(`${process.env.FX_OUTER} ${process.env.AGENTS_BASH_PATH}`);\n");
    run([jobRow("bash-env", file)], { env: R.env({ FX_OUTER: "outer", AGENTS_BASH_PATH: "/outer/bash" }) });
    assert.strictEqual(endRows(LOG)[0].stdout_tail, "outer undefined");
  });
}

module.exports = { orderCases, logRowCases, stdoutCases, childPathCases, jobProcessCases };
