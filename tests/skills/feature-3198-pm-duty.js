"use strict";
// tests/skills/feature-3198-pm-duty.js
// Tests: skills/_shared/pm-supervisor-duties.md
// Tags: TL1, scope:issue-specific, pm-session, pm-instructions, follow-up-consultation, prompt-contract, static, issue-3198, dup-group-keep:time-hard-limit
// #3198 Step K: the SSOT md gains one `### Follow-up consultation` duty under `## PM session` (a 1..3-line
// body pointing at severity.md and still answered after session-close), the file stays at or under 95
// lines, and sections.js names no new heading (the duty rides the existing PM session-start bundle).
// Kept apart from tests/hooks/feature-3019-pm-instructions.js, which is at the time HARD limit.
// TL1: static reads of the worktree copy; no hook or CLI runs.
// TL3 gap: whether a live PM session really answers a follow-up consultation with this duty.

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
