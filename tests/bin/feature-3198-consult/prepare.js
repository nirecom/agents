"use strict";
// prepare cases of tests/bin/feature-3198-consult.js: candidate set, sanitization, PM presence.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const F = require("./fixture");

// A GitHub-token-shaped value (gh + p_ + 36 alphanumerics), built at run time so this source carries
// no secret-shaped literal; Step H's final sanitizeUntrustedField pass must turn it into <redacted>.
const SECRET = ["gh", "p_", "Z9".repeat(18)].join("");

// The canonical mix: three MEDIUM candidates (one with instance, loc, a path and the PM name and id, one
// carrying a secret-shaped token), one HIGH (autoHigh), one LOW and one not-defect.
const MIX = [
  { t: "alpha breaks /home/u/secret.txt and C:/Users/x/a.js", s: "medium", extra: " <!-- instance: rebuild-instance-3198 --> <!-- loc: src/a.js:3 -->" },
  { t: `bravo stale cache under ${F.PM_NAME} aka ${F.PM_ID}`, s: "medium" },
  { t: `foxtrot logs the token ${SECRET} on retry`, s: "medium" },
  { t: "charlie crash", s: "high" },
  { t: "delta wording", s: "low" },
  { t: "echo preference", s: "not-defect" },
];

function messageOf(res) {
  const v = F.kv(res.stdout);
  assert.ok(v.MESSAGE_FILE, `prepare prints MESSAGE_FILE=: ${res.all}`);
  return fs.readFileSync(v.MESSAGE_FILE, "utf8");
}

function sanitizedMessage() {
  const w = F.world(MIX);
  F.setPm({ 12: F.OWNER });
  const res = F.prepare(w, "12");
  assert.strictEqual(res.status, 0, `prepare exit 0: ${res.all}`);
  const msg = messageOf(res);
  for (const bad of ["/home/u/secret.txt", "C:/Users/x/a.js", "rebuild-instance-3198", "src/a.js", F.PM_NAME, F.PM_ID, w.notes, w.dir.replace(/\\/g, "/")]) {
    assert.ok(!msg.includes(bad), `message file carries no ${JSON.stringify(bad)}: ${msg}`);
  }
  assert.ok(msg.includes("<path>"), `a path-like token becomes <path>: ${msg}`);
  assert.ok(msg.includes(w.keys[MIX[0].t]) && msg.includes(w.keys[MIX[1].t]), "both MEDIUM keys are sent");
  assert.ok(msg.includes(w.keys[MIX[2].t]), "the secret-carrying MEDIUM key is sent");
  assert.ok(!msg.includes(SECRET), `the secret-shaped token does not reach the PM message: ${msg}`);
  assert.ok(msg.includes("<redacted>"), `sanitizeUntrustedField replaces the token with <redacted>: ${msg}`);
  for (const t of ["charlie crash", "delta wording", "echo preference"]) {
    assert.ok(!msg.includes(w.keys[t]) && !msg.includes(t), `${t} (autoHigh / LOW / not-defect) is not a candidate`);
  }
  assert.ok(msg.includes("### Follow-up consultation") && msg.includes("skills/_shared/pm-supervisor-duties.md"), "message names the duty heading and file");
  const duty = fs.readFileSync(path.join(F.ROOT, "skills", "_shared", "pm-supervisor-duties.md"), "utf8");
  const pmSection = (duty.split(/^## PM session$/m)[1] || "").split(/^## /m)[0];
  assert.strictEqual((pmSection.match(/^### Follow-up consultation$/gm) || []).length, 1, "the duty doc has the heading once under ## PM session");
}

function outputsAndRecord() {
  const w = F.world(MIX);
  F.setPm({ 12: F.OWNER });
  const res = F.prepare(w, "12");
  const v = F.kv(res.stdout);
  assert.strictEqual(v.PM, "present", `one owner -> PM=present: ${res.all}`);
  assert.strictEqual(v.WAIT_SECONDS, "300", "WAIT_SECONDS=300");
  assert.ok(v.NOTICE && v.NOTICE.includes("300"), `NOTICE= is one line naming the wait: ${v.NOTICE}`);
  assert.ok(v.SELF_FILE && fs.existsSync(v.SELF_FILE) && fs.readFileSync(v.SELF_FILE, "utf8") === "", "SELF_FILE is created empty");
  assert.ok(v.NEXT && /PAUSE/.test(v.NEXT) && /RESUME/.test(v.NEXT), `present NEXT= names the PAUSE / RESUME sentinels: ${v.NEXT}`);
  assert.ok(/send|peer-msg|pm-notify|PN/i.test(v.NEXT), `present NEXT= tells the session to send: ${v.NEXT}`);
  assert.ok(fs.existsSync(F.recordPath(w)), `consult record at ${F.recordPath(w)}`);
  const rec = JSON.stringify(JSON.parse(fs.readFileSync(F.recordPath(w), "utf8")));
  assert.ok(rec.includes(F.PM_SID), "the record keeps the PM session");
  assert.ok(F.readLog("pm-calls.jsonl").some((a) => a[0] === "owner" && a.includes("12")), "pm-state owner asked about #12");
}

function absentCases() {
  const CASES = [
    ["no --closes", "", {}],
    ["no owner", "12", { 12: { pm: null } }],
    ["two owners", "12,13", { 12: { id: "pm-aaaaaaaaaa", name: "PM-a", session_id: F.PM_SID }, 13: { id: "pm-bbbbbbbbbb", name: "PM-b", session_id: "3198bbbb-0000-4000-8000-000000000002" } }],
    ["pm-state fails", "12", { 12: "FAIL" }],
  ];
  for (const [name, closes, map] of CASES) {
    const w = F.world(MIX);
    F.setPm(map);
    const res = F.prepare(w, closes);
    assert.strictEqual(res.status, 0, `${name}: exit 0 (${res.all})`);
    const v = F.kv(res.stdout);
    assert.strictEqual(v.PM, "absent", `${name}: PM=absent`);
    assert.ok(v.NEXT && /SELF_FILE|self/i.test(v.NEXT) && /resolve/.test(v.NEXT), `${name}: NEXT= points at SELF_FILE then resolve: ${v.NEXT}`);
    assert.ok(!/send|peer-msg|pm-notify|PAUSE/i.test(v.NEXT), `${name}: no send instruction: ${v.NEXT}`);
  }
}

module.exports = { MIX, sanitizedMessage, outputsAndRecord, absentCases };
