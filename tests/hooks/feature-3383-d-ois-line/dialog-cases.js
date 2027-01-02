"use strict";
// The D-OIS line where an issue is about to be filed, for tests/hooks/feature-3383-d-ois-line.js (#3383): every filing
// dialog and `bin/qcd-kpi d-ois-line`, each called from a PM session and from a workflow session.
const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const F = require("./fixture");
const X = require("../../bin/feature-3329-filing-dialog/fixture");

const { dOis, LINE } = F;
const { W } = X;
const CLI = path.join(F.P.ROOT, "bin", "qcd-kpi");
const recent = () => new Date(Date.now() - 3 * 3600000).toISOString();
const TITLES = ["Alpha loses its rows", "Beta prints twice", "Gamma never ends", "Delta reads a stale file", "Epsilon drops the tail"];
const DIALOGS = {
  "confirm-gate": (sid, env) => X.dialog(sid, X.confirmArgs(X.finding(TITLES[0])), env),
  "final-list-item": (sid, env) => X.dialog(sid, X.itemArgs(X.finding(TITLES[1])), env),
  "blocking-file": (sid, env) => X.dialog(sid, X.blockingArgs(TITLES[2]), env),
  "consult dialog": (sid, env) => X.listDialog(X.notes(TITLES), sid, TITLES.map((t) => [t]), env),
};
// The dialogs keep the pinned state dir of this process (the hooks under test read it too); the rest is the host's.
const dialogEnv = (h) => ({ HOME: h.home, USERPROFILE: h.home, CLAUDE_CONFIG_DIR: h.pins.CLAUDE_CONFIG_DIR, AGENTS_STATE_DIR: h.pins.AGENTS_STATE_DIR, AGENTS_MAIN_ROOT: h.root, TZ: "Asia/Tokyo" });
function session(kind) {
  const sid = W.newSid();
  if (kind === "PM") F.P.seedPm(sid, F.P.pm({ id: "pm-oisdialogaa", name: "PM-ois", issues: [101] }));
  else F.P.seedState(sid, { wfInit: "complete" });
  return sid;
}
// passes(sid, {payload, entry}) — the real PreToolUse hook accepts the printed payload against the issued record.
function passes(sid, { payload, entry }) {
  assert.deepStrictEqual(entry.questions, payload.questions, "the record holds the questions as printed");
  const id = W.newToolUseId();
  const r = W.pre(sid, id, { ...entry, questions: payload.questions });
  assert.strictEqual(r.status, 0, r.stderr.slice(0, 400));
  assert.ok(!/"deny"/.test(r.stdout), r.stdout.slice(0, 400));
  assert.ok(W.rows(sid, "pending").some((p) => p.tool_use_id === id), "the dialog is taken as an issued one");
}

function dialogCases() {
  for (const kind of ["PM", "workflow"]) {
    for (const [name, open] of Object.entries(DIALOGS)) {
      test(`${name} from a ${kind} session opens with the D-OIS line and passes the dialog check`, () => {
        const h = F.host({ rows: [dOis({ measured_at: recent(), warn: LINE })] });
        const sid = session(kind);
        const d = open(sid, dialogEnv(h));
        passes(sid, d);
        const holds = d.payload.questions.map((q) => q.question.includes("D-OIS") && q.question.includes("3.7") && q.question.includes("over WARN"));
        assert.deepStrictEqual(holds, d.payload.questions.map((_, i) => i === 0), JSON.stringify(d.payload.questions.map((q) => q.question)));
      });
    }
  }
  test("a dialog is still issued when the ledger cannot be read", () => {
    const h = F.host({ rows: [dOis()] });
    F.unreadable(h);
    const sid = session("workflow");
    const d = DIALOGS["blocking-file"](sid, dialogEnv(h));
    passes(sid, d);
    assert.ok(d.payload.questions[0].question.includes("D-OIS"));
    assert.ok(d.payload.questions[0].question.includes(TITLES[2]), "the question itself stays");
  });
  test("a dialog is still issued when the D-OIS line throws", () => {
    const h = F.host({ rows: [dOis()] });
    const sid = F.seedPm(h, { plain: true });
    const question = { question: "File the fixture finding?", header: "Fixture", multiSelect: false, options: [{ label: "File it", description: "a" }, { label: "Do not file it", description: "b" }] };
    const dialog = { dialogId: W.BLOCKING, questions: [question], approvals: [[{ approve: true, keys: null }, { approve: false, keys: null }]], shown: [], shownKeys: [] };
    const out = F.probe(h, { call: "brokenDialog", sid, dialog });
    assert.ok(out.questions[0].question.includes("D-OIS"), out.questions[0].question);
    assert.ok(out.questions[0].question.includes("File the fixture finding?"));
  });
}

function cliCases() {
  for (const kind of ["PM", "workflow"]) {
    test(`bin/qcd-kpi d-ois-line from a ${kind} session prints the line alone`, () => {
      const h = F.host({ rows: [dOis({ measured_at: recent(), hard: LINE })] });
      const sid = F.seedPm(h, { plain: kind === "workflow" });
      const r = F.child(h, [CLI, "d-ois-line"], { CLAUDE_CODE_SESSION_ID: sid });
      assert.strictEqual(r.code, 0, r.err.slice(0, 400));
      assert.match(r.out, /^[^\r\n]*D-OIS[^\r\n]*\r?\n?$/);
      for (const part of ["3.7", "over HARD"]) assert.ok(r.out.includes(part), r.out);
    });
  }
  for (const [name, make] of [["no ledger", () => F.host({ rows: null })], ["an unreadable ledger", () => { const h = F.host({ rows: [dOis()] }); F.unreadable(h); return h; }]]) {
    test(`bin/qcd-kpi d-ois-line exits 0 with ${name}`, () => {
      const r = F.child(make(), [CLI, "d-ois-line"]);
      assert.strictEqual(r.code, 0, r.err.slice(0, 400));
      assert.match(r.out, /^[^\r\n]*D-OIS[^\r\n]*\r?\n?$/);
    });
  }
}

module.exports = { dialogCases, cliCases, cleanup: W.cleanup };
