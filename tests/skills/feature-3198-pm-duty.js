"use strict";
// tests/skills/feature-3198-pm-duty.js
// Tests: skills/_shared/pm-supervisor-duties.md
// Tags: TL1, scope:issue-specific, pm-session, pm-instructions, follow-up-consultation, prompt-contract, static, issue-3198, dup-group-keep:time-hard-limit, qcd-kpi, issue-3228, issue-3225
// #3198 Step K: the SSOT md gains one `### Follow-up consultation` duty under `## PM session` (a 1..3-line
// body pointing at severity.md and still answered after session-close), the file stays at or under 95
// lines, and sections.js names no new heading (the duty rides the existing PM session-start bundle).
// Kept apart from tests/hooks/feature-3019-pm-instructions.js, which is at the time HARD limit.
// TL1: static reads of the worktree copy; no hook or CLI runs.
// TL3 gap: whether a live PM session really answers a follow-up consultation with this duty.
// lang-check: ignore -- the Japanese reference label is user-facing output pinned by tests (functional data).

const { caseBegin, caseEnd } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const SSOT_MD = path.join(ROOT, "skills", "_shared", "pm-supervisor-duties.md");
const SECTIONS = path.join(ROOT, "hooks", "lib", "pm-instructions", "sections.js");
const H3 = "### Follow-up consultation";
// lines(text) -> the file's lines; a trailing newline adds no empty last line (as `grep -c ''` counts).
function lines(text) {
  const out = String(text).split(/\r?\n/);
  if (out.length && out[out.length - 1] === "") out.pop();
  return out;
}
// split(all) -> { inside, outside }: the lines under `## PM session` up to the next H2, and every other
// line except the `## PM session` heading itself.
function split(all) {
  const inside = [];
  const outside = [];
  let on = false;
  for (const l of all) {
    if (l === "## PM session") {
      on = true;
      continue;
    }
    if (/^## /.test(l)) on = false;
    (on ? inside : outside).push(l);
  }
  return { inside, outside };
}
// body(section) -> the non-blank lines under the H3 up to the next H3.
function body(section) {
  const out = [];
  let on = false;
  for (const l of section) {
    if (l === H3) {
      on = true;
      continue;
    }
    if (/^### /.test(l)) on = false;
    if (on && l.trim() !== "") out.push(l);
  }
  return out;
}

const all = lines(fs.readFileSync(SSOT_MD, "utf8"));
const { inside, outside } = split(all);
const duty = body(inside);
const text = duty.join("\n");

caseBegin("pm-duty-follow-up-consultation-under-pm-session", "skills/_shared/pm-supervisor-duties.md");
test("3198 K: one ### Follow-up consultation under ## PM session", () => {
  const n = inside.filter((l) => l === H3).length;
  assert.strictEqual(n, 1, `count=${n}`);
});
test("3198 K: the heading is nowhere else", () => {
  assert.ok(!outside.includes(H3), "### Follow-up consultation outside ## PM session");
});
test("3198 K: the heading comes after ### Session start under ## PM session", () => {
  const start = inside.indexOf("### Session start");
  const follow = inside.indexOf(H3);
  assert.ok(start >= 0, "### Session start is under ## PM session");
  assert.ok(follow > start, `### Session start at ${start} must precede ${H3} at ${follow}`);
});
test("3198 K: duty body is 1..3 lines", () => {
  assert.ok(duty.length >= 1 && duty.length <= 3, `lines=${duty.length}`);
});
test("3198 K: duty criteria point at severity.md", () => {
  assert.ok(/skills\/_shared\/severity\.md/.test(text), `no skills/_shared/severity.md in: ${text}`);
});
test("3198 K: a consultation after session-close is still answered", () => {
  assert.ok(/session-close/.test(text), `no session-close in: ${text}`);
});
test("3198 K: duties file stays at or under 95 lines", () => {
  assert.ok(all.length <= 95, `lines=${all.length}`);
});
test("3198 K: sections.js CONTRACT is unchanged", () => {
  assert.ok(!fs.readFileSync(SECTIONS, "utf8").includes("Follow-up consultation"), "sections.js names the new H3");
});
caseEnd();

// #3228 S9: the HARD procedure sits at the end of `## PM session` / `### Session start`, one directive
// per line, with no interim marker since #3056 merged, plus one line saying a reference row does not trigger it.
// The PM session-start body (header room included) must still fit the 8192-byte pm-instructions cap.
caseBegin("pm-duty-qcd-kpi-hard-procedure", "skills/_shared/pm-supervisor-duties.md");
const start = (() => {
  const i = inside.indexOf("### Session start");
  const j = inside.findIndex((l, k) => k > i && /^### /.test(l));
  return inside.slice(i + 1, j < 0 ? inside.length : j);
})();
// The HARD procedure lines; the :23 / :26 exception lines also say HARD but are not part of it.
const hard = start.filter((l) => /\bHARD\b/.test(l) && !/instruct another PM|another PM owns/i.test(l));
test("3228 S9: ### Session start under ## PM session carries HARD procedure lines", () => {
  assert.ok(hard.length >= 1, "no HARD line under ## PM session / ### Session start");
});
test("3228 S9: no HARD line carries [interim: #3056] (#3056 merged)", () => {
  const tagged = hard.filter((l) => l.includes("[interim: #3056]"));
  assert.deepStrictEqual(tagged, []);
});
test("3228 S9: one HARD line says a reference row does not trigger the procedure", () => {
  assert.ok(hard.some((l) => /reference|参考値/.test(l)), hard.join("\n"));
});
test("3228 S9: no new H3 under ## PM session", () => {
  assert.deepStrictEqual(inside.filter((l) => /^### /.test(l)), ["### Session start", "### Follow-up consultation"]);
});
test("3228 S9: the PM session-start body fits the 8192-byte cap with header room", () => {
  const bytes = Buffer.byteLength(start.join("\n"), "utf8");
  assert.ok(bytes <= 8192 - 128, `bytes=${bytes}`);
});
test("3228 S9 (Change 6): PML2 assigns the owning PM top priority and spreads QCD_MAX_SESSIONS by KPI priority", () => {
  assert.ok(hard.some((l) => /PML2/.test(l) && /\bPM\b/.test(l) && /priorit/i.test(l)), hard.join("\n"));
  assert.ok(hard.some((l) => l.includes("QCD_MAX_SESSIONS") && /priorit/i.test(l)), hard.join("\n"));
});
test("3228 S9 (Change 6): the user's explicit instruction is the exit from the HARD procedure", () => {
  assert.ok(hard.some((l) => /PML2/.test(l) && /\buser\b/i.test(l) && /(unless|except|otherwise)/i.test(l)), hard.join("\n"));
});
// bin/pm-notify carries only issue-keyed workflow-session points; a PM-to-PM order goes as a [peer-msg v1] message.
test("3228 S9: PML2 sends the HARD order as a peer-msg to the owning PM, resolved from its PM id", () => {
  assert.ok(hard.some((l) => /PML2/.test(l) && l.includes("bin/peer-msg") && l.includes("bin/pm-state list")), hard.join("\n"));
});
test("3228 S9: bin/pm-notify is named only as the channel the HARD order never uses", () => {
  const notify = hard.filter((l) => l.includes("pm-notify"));
  assert.ok(notify.length >= 1 && notify.every((l) => /^- Never\b/.test(l)), notify.join("\n"));
});
caseEnd();

// #3228 Change 7 / 8 and the :23 / :26 exceptions (intent ## Scope and ## Constraints, #3228 body, detail S9).
// Checked by core words and their order, so wording may vary.
caseBegin("pm-duty-qcd-kpi-roles", "skills/_shared/pm-supervisor-duties.md");
const issueStart = (() => {
  const i = all.indexOf("### Issue start");
  const j = all.findIndex((l, k) => k > i && /^#{2,3} /.test(l));
  return all.slice(i + 1, j < 0 ? all.length : j);
})();
// ordered(l, res) -> every regex matches l, each first match after the previous one's.
const ordered = (l, res) => res.every((re, i) => l.search(re) >= 0 && (i === 0 || l.search(re) > l.search(res[i - 1])));
test("3228 Change 7: the PM side says a workflow question goes to the PM, then PML2, then the user", () => {
  assert.ok(inside.some((l) => /question/i.test(l) && ordered(l, [/\bPM\b/, /\bPML2\b/, /\buser\b/])), "no PM-side answer-order line");
});
test("3228 Change 7: the workflow side says the same order (assigned PM, PML2, user)", () => {
  assert.ok(issueStart.some((l) => /question/i.test(l) && ordered(l, [/assigned PM\b/, /\bPML2\b/, /\buser\b/])), "no workflow-side answer-order line");
});
const filing = (lines) => lines.filter((l) => l.includes("/issue-create"));
test("3228 Change 8: the PM side ranks who runs /issue-create: the session, PML1, PML2, existing issues first", () => {
  assert.ok(filing(start).some((l) => ordered(l, [/session/, /\bPML1\b/, /\bPML2\b/]) && /existing issue/i.test(l)), filing(start).join("\n"));
});
test("3228 Change 8: the workflow side (:77) ranks /issue-create in the same order", () => {
  assert.ok(filing(issueStart).some((l) => ordered(l, [/session/, /\bPML1\b/, /\bPML2\b/])), filing(issueStart).join("\n"));
});
test("3228 Change 8: `never ask the user whether to file` stays and `Never file an issue yourself` is gone", () => {
  assert.ok(start.some((l) => /ask the user whether to file/i.test(l)), "the never-ask part was dropped");
  assert.ok(!all.some((l) => /Never file an issue yourself/i.test(l)), "the old :18 wording is still there");
});
test("3228 :23: `never instruct another PM` names the PML2 HARD exception", () => {
  const l = start.filter((x) => /instruct another PM/i.test(x));
  assert.ok(l.length >= 1 && l.every((x) => /PML2/.test(x) && /\bHARD\b/.test(x)), l.join("\n"));
});
test("3228 :26: `another PM owns` names the PML2 HARD exception", () => {
  const l = start.filter((x) => /another PM owns/i.test(x));
  assert.ok(l.length >= 1 && l.every((x) => /PML2/.test(x) && /\bHARD\b/.test(x)), l.join("\n"));
});
caseEnd();

// #3225 decision 13: the before-user-verification duty says the gate also passes a same-content HEAD.
caseBegin("pm-duty-3225-same-content-head", "skills/_shared/pm-supervisor-duties.md");
test("3225: the before-user-verification PM review line names a same-content HEAD", () => {
  const l = all.filter((x) => /review the PR at its current HEAD/i.test(x));
  assert.ok(l.length === 1, `one PM review line: ${l.join("\n")}`);
  assert.match(l[0], /same-content HEAD/, l[0]);
});
caseEnd();
