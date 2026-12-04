"use strict";
// show / list / owner cases of tests/bin/feature-2941-pm-state-cli.js (#2941). No case markers.
const assert = require("node:assert");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { nums, P } = require("./fixture");
const { SID, NAME, ID } = require("./world");

const brief = (r) => `code=${r.code} out=${r.out} err=${r.err}`;
const ok = (r) => assert.strictEqual(r.code, 0, brief(r));
const failed = (r) => assert.ok(r.code !== 0 && r.code !== null && r.code !== 127 && r.err.trim().length > 0, brief(r));

function show(F) {
  test("C1 show of the current active PM: PM id, name, issues, not archived, current", () => {
    const r = F.run(["show", "--session", SID.A]);
    ok(r);
    assert.deepStrictEqual([r.json.id, r.json.name], [ID.A, NAME.A], brief(r));
    assert.deepStrictEqual(nums(r.json.issues), [100, 300]);
    assert.strictEqual(r.json.archived, false);
    assert.strictEqual(r.json.current, true);
  });
  test("C1 show also prints the sequence, its unverified mark and reason included", () => {
    const sid = P.uuid(0x29416101);
    const seq = { updated_at: "2026-11-07T00:00:00.000Z", tables: [{ title: "t", waves: [] }], unverified: { reason: "timeout", at: "2026-11-07T00:00:00.000Z" } };
    P.seedPm(sid, P.pm({ id: "pm-clishowzz", name: "PM-cliShow", issues: [9101], sequence: seq, archived_at: "2026-11-08T00:00:00.000Z" }));
    const r = F.run(["show", "--session", sid]);
    ok(r);
    assert.deepStrictEqual(r.json.sequence, seq, brief(r));
    assert.deepStrictEqual(Object.keys(r.json).sort(), ["archived", "current", "id", "issues", "name", "sequence"], brief(r));
  });
  test("C2 show of an old generation says current=false", () => {
    const r = F.run(["show", "--session", SID.Aold]);
    ok(r);
    assert.strictEqual(r.json.current, false, brief(r));
  });
  test("C3 show of an archived PM says archived=true", () => {
    const r = F.run(["show", "--session", SID.C]);
    ok(r);
    assert.strictEqual(r.json.archived, true, brief(r));
  });
  test("C4 show of a session without a PM prints {pm:null}", () => {
    const r = F.run(["show", "--session", SID.D]);
    ok(r);
    assert.deepStrictEqual(r.json, { pm: null }, brief(r));
  });
  test("C5 list prints every PM with its PM id and name, archived included", () => {
    const r = F.run(["list"]);
    ok(r);
    const pms = (r.json && r.json.pms) || [];
    for (const k of ["A", "B", "C"]) assert.ok(pms.some((p) => p.id === ID[k] && p.name === NAME[k]), `${NAME[k]} missing: ${brief(r)}`);
    assert.strictEqual(pms.find((p) => p.id === ID.C).archived, true, brief(r));
  });
}

const own = (r, k) => {
  ok(r);
  assert.deepStrictEqual(r.json, { id: ID[k], name: NAME[k], session_id: SID[k] }, brief(r));
};
const none = (r) => { ok(r); assert.deepStrictEqual(r.json, { pm: null }, brief(r)); };
// several(r, ks) -> asserts exit 1 naming every holder, no owner printed.
const several = (r, ks) => {
  assert.strictEqual(r.code, 1, brief(r));
  assert.match(r.err, /several PMs/, brief(r));
  for (const k of ks) assert.ok(r.err.includes(NAME[k]), `${NAME[k]} not named: ${brief(r)}`);
  assert.strictEqual(r.json, undefined, brief(r));
};

// #3205: owner reads the PM states only: the active PMs that list the issue, else the PMs that list its nearest
// held ancestor (meta or not, the forge walks the sub-issue parents); several holders are undecidable.
function owner(F) {
  test("O1 an issue an active PM lists answers that PM without a forge read", () => {
    const r = F.run(["owner", "--issue", "#300"]);
    own(r, "A");
    assert.strictEqual(r.calls.length, 0, JSON.stringify(r.calls));
  });
  test("O2 a child and a grandchild answer through their held ancestor; label overflow above does not matter", () => {
    own(F.run(["owner", "--issue", "#101"]), "A");
    own(F.run(["owner", "--issue", "#102"]), "A"); own(F.run(["owner", "--issue", "#301"]), "A");
  });
  test("O3 under two held ancestors the nearest one's PM wins", () => own(F.run(["owner", "--issue", "#202"]), "B"));
  test("O3 a PM listing the issue beats the PM of its ancestor, without a forge read", () => {
    const r = F.run(["owner", "--issue", "#103"]);
    own(r, "F");
    assert.strictEqual(r.calls.length, 0, JSON.stringify(r.calls));
  });
  test("O3 two active PMs listing one issue: undecidable (exit 1), not the earlier assignedAt", () => several(F.run(["owner", "--issue", "#970"]), ["early", "late"]));
  test("O3 two active PMs listing one issue at the same time: undecidable, not the code-point order", () => several(F.run(["owner", "--issue", "#960"]), ["tieA", "tieB"]));
  test("O4 an issue with no held issue in its chain answers {pm:null}", () => none(F.run(["owner", "--issue", "#500"])));
  test("O4 a child of a held plain issue inherits its PM (nearest ancestor, meta or not)", () => own(F.run(["owner", "--issue", "x/y#951"]), "E"));
  for (const [label, ref] of [["an archived PM", "#400"], ["an old generation only", "#150"]]) {
    test(`O5 an issue held by ${label} answers {pm:null}`, () => none(F.run(["owner", "--issue", ref])));
  }
  for (const [label, ref] of [["a forge failure", "#800"], ["a cycle", "#600"], ["a chain deeper than the cap", "#700"]]) {
    test(`O6 ${label} exits non-zero with the reason on stderr`, () => failed(F.run(["owner", "--issue", ref])));
  }
  test("O7 with no PM state at all: every issue answers {pm:null} without a forge read", () => {
    const empty = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "pm-empty-"));
    for (const d of ["state", "plans"]) fs.mkdirSync(path.join(empty, d));
    try {
      const env = { WORKFLOW_STATE_DIR: path.join(empty, "state"), WORKFLOW_PLANS_DIR: path.join(empty, "plans") };
      for (const issue of ["#500", "#101"]) {
        const r = F.run(["owner", "--issue", issue], { env });
        none(r);
        assert.strictEqual(r.calls.length, 0, `${issue}: ${JSON.stringify(r.calls)}`);
      }
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });
}

// refs(F) — `#N` takes the cwd origin's repo (o/r); `owner/repo#N` names its repo; both compare as
// one issue, and a parent's repo comes from the forge (nameWithOwner), so a chain may cross repos.
function refs(F) {
  test("R1 o/r#300 is the same issue as #300: its PM answers from the listing, no forge read", () => {
    const r = F.run(["owner", "--issue", "o/r#300"]);
    own(r, "A");
    assert.strictEqual(r.calls.length, 0, JSON.stringify(r.calls));
  });
  test("R2 an issue of another repo matches only that repo's listing: x/y#950 answers its PM", () => {
    own(F.run(["owner", "--issue", "x/y#950"]), "E");
  });
  test("R2 a child in another repo is walked in that repo: x/y#951 asks the forge about x/y", () => {
    const r = F.run(["owner", "--issue", "x/y#951"]);
    own(r, "E");
    assert.ok(r.calls.length >= 1 && r.calls.some((a) => /owner: "x", name: "y"/.test(a.join(" "))), JSON.stringify(r.calls));
  });
  test("R3 #950 (o/r) is not x/y#950: no direct hit, and the forge is asked about o/r", () => {
    const r = F.run(["owner", "--issue", "#950"]);
    none(r);
    assert.ok(r.calls.some((a) => /\bowner\s*[:=]\s*\\?"?o\b/.test(a.join(" "))), JSON.stringify(r.calls));
  });
  test("R4 x/y#100 is not the assigned o/r#100: no direct hit, root without an owner", () => none(F.run(["owner", "--issue", "x/y#100"])));
  test("R5 a cross-repo parent (x/y#900 -> meta o/r#100) answers the PM of o/r#100", () => own(F.run(["owner", "--issue", "x/y#900"]), "A"));
}

module.exports = { show, owner, refs };
