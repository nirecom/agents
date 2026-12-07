"use strict";
// Tests: hooks/lib/jev/two-stage/jev-input.js, hooks/lib/jev/two-stage/query.js
// Tags: TL2, hooks, jev, two-stage, jev-input, judgment-header, answer-file, finalize, mock-server, budget, scope:issue-specific
// #2985 D1: the Jev input header names its judgment target. Right after `stage: <S>` it carries
// `point: <P>`, and a skip point adds `target: <outline|detail>`. judgmentHeaderLines(point,
// target) builds those lines, and query passes the point and the entry's target to buildJevInput.
// The answer-unparseable of ticket 14060103a3801e1e (outline-skip at stage complexity answered
// with the sd_* checklist) is pinned here as the finalize contract: the ticket's target decides.
// TL3 gap (what this test does NOT catch):
// - whether a real plan-skip-judge reads the header and picks the right checklist
// Closest-to-action mitigation: tests/agents/TL3-agent-plan-skip-judge-target.js (RUN_TL3).
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");
const J = require("./feature-2677-jev/jj-fixture");

const JEV_INPUT_JS = path.join(J.REPO, "hooks", "lib", "jev", "two-stage", "jev-input.js");

const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f2985-hdr-"));
const mock = J.startMock(path.join(ROOT, "mock"));
after(() => {
  mock.stop();
  restore();
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

// Legacy workflow state at outline: research done, outline and detail pending.
const STATE_AT_OUTLINE = (() => {
  const s = JSON.parse(J.STATE_AT_DETAIL);
  s.steps.outline.status = "pending";
  return JSON.stringify(s);
})();

// query(name, point, stage, files): one module-API query with every key held (p=0.5).
function query(name, point, stage, files) {
  const fx = J.newFx(ROOT, name, files);
  mock.probs(0.5);
  const o = { sid: J.SID, point, stage, entry: { mode: "production" } };
  const q = J.probe(fx, mock, ["query", JSON.stringify(o)]);
  assert.strictEqual(q.status, 0, `${name}: query exit 0 (stdout: ${q.stdout} stderr: ${q.stderr})`);
  const file = q.kv("JEV_INPUT_FILE");
  assert.ok(file !== "<none>" && fs.existsSync(file), `${name}: JEV_INPUT_FILE exists (stdout: ${q.stdout})`);
  return { fx, q, file, text: fs.readFileSync(file, "utf8"), ticket: q.kv("TICKET") };
}

// The header lines: everything before the first blank line of the Jev input.
const headerLines = (text) => text.replace(/\r/g, "").split("\n\n")[0].split("\n");

// The persisted pending ticket of <ticket> under the fixture's state dir (null when none).
function pendingTicket(fx, ticket) {
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { const r = walk(p); if (r) return r; }
      else if (p.includes("pending") && e.name.includes(ticket)) return p;
    }
    return null;
  };
  const f = walk(fx.pins.AGENTS_STATE_DIR);
  return f ? JSON.parse(fs.readFileSync(f, "utf8")) : null;
}

caseBegin("judgment-header-lines-shape", "hooks/lib/jev/two-stage/jev-input.js");
const SHAPES = [
  ["outline-skip", "outline", ["point: outline-skip", "target: outline"]],
  ["detail-skip", "detail", ["point: detail-skip", "target: detail"]],
  ["complexity-judge", undefined, ["point: complexity-judge"]],
  ["complexity-judge", null, ["point: complexity-judge"]],
];
for (const [point, target, want] of SHAPES) {
  test(`judgmentHeaderLines(${point}, ${target}) -> ${JSON.stringify(want)}`, () => {
    const { judgmentHeaderLines } = require(JEV_INPUT_JS);
    assert.strictEqual(typeof judgmentHeaderLines, "function", "jev-input.js exports judgmentHeaderLines");
    assert.deepStrictEqual(judgmentHeaderLines(point, target), want);
  });
}
caseEnd();

caseBegin("query-header-names-point-and-target", "hooks/lib/jev/two-stage/query.js");
const ROWS = [
  ["outline-skip", "complexity", "outline", {}],
  ["detail-skip", "complexity", "detail", {}],
  ["detail-skip", "outline", "detail", { outline: true, stateJson: J.STATE_AT_DETAIL }],
  ["complexity-judge", "complexity", null, {}],
];
for (const [point, stage, target, files] of ROWS) {
  test(`${point} at stage ${stage}: header has stage, then point${target ? ", then target" : ", no target"}`, () => {
    const r = query(`hd-${point}-${stage}`, point, stage, files);
    const lines = headerLines(r.text);
    assert.strictEqual(lines[0], `stage: ${stage}`, `header: ${lines.join(" / ")}`);
    assert.strictEqual(lines[1], `point: ${point}`, `point line right after stage: ${lines.join(" / ")}`);
    if (target) assert.strictEqual(lines[2], `target: ${target}`, `target line after point: ${lines.join(" / ")}`);
    else assert.ok(!lines.some((l) => l.startsWith("target:")), `no target line: ${lines.join(" / ")}`);
    assert.strictEqual(lines.filter((l) => l.startsWith("point:")).length, 1, "exactly one point line");
  });
}
test("the recorded jev_input_sha256 is the sha256 of the Jev input file", () => {
  const r = query("hd-sha", "outline-skip", "complexity", {});
  const t = pendingTicket(r.fx, r.ticket);
  assert.ok(t, `pending ticket ${r.ticket} found`);
  const sha = crypto.createHash("sha256").update(fs.readFileSync(r.file)).digest("hex");
  assert.strictEqual(t.jev_input_sha256, sha);
  assert.strictEqual(t.target, "outline", "the ticket's target is the header's target");
});
caseEnd();

caseBegin("finalize-reads-the-ticket-target-checklist", "hooks/lib/jev/two-stage/query.js");
// Ticket 14060103a3801e1e shape: outline-skip at stage complexity, intent only.
const ANSWERS = [
  ["sd_* checklist", "SKIP_CONDITIONS: sd_single_approach=false, sd_no_open_decision=false\n", ["answer-unparseable"]],
  ["so_* checklist", "SKIP_CONDITIONS: so_c1=true, so_c2=false\n", []],
];
for (const [name, answer, fallback] of ANSWERS) {
  test(`outline-skip at stage complexity, ${name} answer: FALLBACK ${JSON.stringify(fallback)}`, () => {
    const r = query(`fin-${fallback.length ? "sd" : "so"}`, "outline-skip", "complexity", { stateJson: STATE_AT_OUTLINE });
    assert.strictEqual(r.q.kv("RESULT"), "need-subagent", `premise: delegated (stdout: ${r.q.stdout})`);
    fs.writeFileSync(r.q.kv("ANSWER_FILE"), answer);
    const f = J.finalize(r.fx, mock, r.ticket);
    assert.strictEqual(f.status, 0, `finalize exit 0 (stderr: ${f.stderr})`);
    assert.deepStrictEqual(f.all("FALLBACK"), fallback, `stdout: ${f.stdout}`);
    assert.strictEqual(f.kv("SKIP"), "false", "so_c2=false or a fallback both run the stage");
  });
}
caseEnd();

caseBegin("header-lines-stay-inside-the-budget", "hooks/lib/jev/two-stage/jev-input.js");
test("an intent over the body budget: the input with the header lines stays within MAX_JEV_INPUT_CHARS", () => {
  const { MAX_JEV_INPUT_CHARS } = require(JEV_INPUT_JS);
  const big = `# Intent\n\n${"Add a --json flag to the report command and keep the rest. ".repeat(Math.ceil(MAX_JEV_INPUT_CHARS / 50))}\n`;
  const r = query("budget", "detail-skip", "complexity", {});
  fs.writeFileSync(path.join(r.fx.plans, `${J.SID}-intent.md`), big);
  const o = { sid: J.SID, point: "detail-skip", stage: "complexity", entry: { mode: "production" } };
  const q = J.probe(r.fx, mock, ["query", JSON.stringify(o)]);
  const text = fs.readFileSync(q.kv("JEV_INPUT_FILE"), "utf8");
  assert.ok(text.length <= MAX_JEV_INPUT_CHARS, `length ${text.length} <= ${MAX_JEV_INPUT_CHARS}`);
  assert.ok(/^intent: truncated$/m.test(headerLines(text).join("\n")), `the intent was cut to fit: ${headerLines(text).join(" / ")}`);
  assert.deepStrictEqual(headerLines(text).slice(1, 3), ["point: detail-skip", "target: detail"]);
});
caseEnd();
