"use strict";
// Cases of tests/hooks/feature-3056-pm-role-name.js: the role from state only (S3 roleOf, `bin/pm-state role`) and the
// display-only head parser of hooks/lib/session-name.js. No case markers: the dispatcher wraps each export.

const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const V = require("./world");

const { F, W, P, SN, roleOf, roleName, show, customTitle, pm, workflow, suffix8 } = V;
const { rec, world, promote, ok, patchPm } = F;

// fourRoles() -> {label: [sid, expected {role, level}]} over one fresh world: every value roleOf can give.
function fourRoles() {
  const wf = workflow();
  const p1 = pm("PM-a");
  const p2 = pm("PM-b", rec({ "o/x": 1 }));
  const arch2 = pm("PM-c", rec({ "o/y": 2 }));
  patchPm(arch2.sid, { archived_at: "2026-12-01T00:00:00.000Z" });
  const arch1 = pm("PM-d");
  patchPm(arch1.sid, { archived_at: "2026-12-01T00:00:00.000Z" });
  const old = pm("PM-e", rec({ "o/z": 3 }));
  patchPm(old.sid, { successor_session_id: W.nextSid() });
  return {
    workflow: [wf, { role: "workflow", level: null }],
    pml1: [p1.sid, { role: "pml1", level: null }],
    pml2: [p2.sid, { role: "pml2", level: null }],
    "retired (archived, last level pml2)": [arch2.sid, { role: "retired", level: "pml2" }],
    "retired (archived, no pml2 record)": [arch1.sid, { role: "retired", level: "pml1" }],
    "retired (old generation, successor_session_id)": [old.sid, { role: "retired", level: "pml2" }],
  };
}

exports.roleOfFromState = () => {
  test("S3 roleOf: pml2 / pml1 / retired{level} / workflow from the PM state alone", () => world(() => {
    for (const [label, [sid, want]] of Object.entries(fourRoles())) {
      assert.deepStrictEqual(roleOf(sid), want, `${label}: ${show(P.readPm(sid))}`);
    }
  }));
  test("S3 roleOf: the removed side of a promote is pml1 on the next read", () => world(() => {
    const a = pm("PM-a", rec({ "o/x": 1 }));
    const c = pm("PM-c");
    assert.deepStrictEqual(roleOf(a.sid).role, "pml2");
    ok(promote(c.sid, "--repo x"));
    assert.deepStrictEqual([roleOf(a.sid).role, roleOf(c.sid).role], ["pml1", "pml2"]);
  }));
  test("S3 roleOf reads no name: a stale or foreign head in the shown name changes nothing", () => world(() => {
    const roles = fourRoles();
    for (const [label, [sid, want]] of Object.entries(roles)) {
      customTitle(sid, `${want.role === "pml2" ? "[PM]" : "[PML2]"} PM-z: Fixture title ${suffix8(sid)}`);
      assert.deepStrictEqual(roleOf(sid), want, `${label} with a contrary shown name`);
    }
  }));
};

// cli(args) -> {code, out, err}: an in-process `bin/pm-state …` (home o/r).
function cli(args) {
  const m = require(path.join(P.ROOT, "bin", "lib", "pm-state", "cli.js"));
  let out = "";
  let err = "";
  const code = m.main(args, { out: (s) => { out += s; }, err: (s) => { err += s; }, resolveOwnerRepoFromOrigin: () => ({ ok: true, ownerRepo: "o/r" }) });
  return { code, out, err };
}

exports.pmStateRole = () => {
  test("S3 `bin/pm-state role --session <sid>` prints ROLE= with roleOf's value", () => world(() => {
    for (const [label, [sid, want]] of Object.entries(fourRoles())) {
      const r = cli(["role", "--session", sid]);
      assert.strictEqual(r.code, 0, `${label}: ${r.out}${r.err}`);
      const m = r.out.match(/^ROLE=([a-z0-9]+)/m);
      assert.ok(m, `${label}: a ROLE= line: ${JSON.stringify(r.out)}`);
      assert.strictEqual(m[1], want.role, `${label}: ${r.out}`);
      assert.deepStrictEqual(roleName(V.roleMod().roleOf(sid)), want, `${label}: the CLI and roleOf agree`);
    }
  }));
  test("S3 `bin/pm-state role` refuses a malformed session id", () => world(() => {
    const r = cli(["role", "--session", "../not-a-sid"]);
    assert.notStrictEqual(r.code, 0, `${r.out}${r.err}`);
    assert.doesNotMatch(r.out, /^ROLE=/m);
  }));
};

exports.headParser = () => {
  test("S3 session-name: PM_NAME_PREFIX_RE is gone; RETIRED_POSTFIX sits beside LEVEL_HEAD", () => {
    const sn = SN();
    assert.strictEqual(sn.PM_NAME_PREFIX_RE, undefined, "PM_NAME_PREFIX_RE is still exported");
    assert.deepStrictEqual(Object.assign({}, sn.LEVEL_HEAD), { pml1: "[PM]", pml2: "[PML2]" });
    assert.strictEqual(sn.RETIRED_POSTFIX, "-retired");
  });
  test("S3 parseHead: active / retired / obsolete heads per level; anything else is null", () => {
    const sn = SN();
    assert.strictEqual(typeof sn.parseHead, "function", "parseHead is not exported");
    const tail = " PM-a: #9 Fixture title sid-0123abcd";
    const table = [
      ["[PM]", { level: "pml1", state: "active" }], ["[PML2]", { level: "pml2", state: "active" }],
      ["[PM-retired]", { level: "pml1", state: "retired" }], ["[PML2-retired]", { level: "pml2", state: "retired" }],
      ["[PM]-obsolete", { level: "pml1", state: "obsolete" }], ["[PML2]-obsolete", { level: "pml2", state: "obsolete" }],
    ];
    for (const [h, want] of table) assert.deepStrictEqual(Object.assign({}, sn.parseHead(h + tail)), want, h);
    for (const n of ["r sid-0123abcd", "[PMX] PM-a: t", "[PM2] PM-a: t", "PM-a: [PM] t", "", null]) assert.strictEqual(sn.parseHead(n), null, String(n));
  });
  test("S3 HEAD_DISPLAY_SOURCE matches each of the 6 heads whole and no near miss", () => {
    const sn = SN();
    assert.strictEqual(typeof sn.HEAD_DISPLAY_SOURCE, "string", "HEAD_DISPLAY_SOURCE is not exported");
    const re = new RegExp(`^(?:${sn.HEAD_DISPLAY_SOURCE})(?=\\s|$)`);
    for (const h of ["[PM]", "[PML2]", "[PM-retired]", "[PML2-retired]", "[PM]-obsolete", "[PML2]-obsolete"]) assert.match(`${h} PM-a: t`, re, h);
    for (const n of ["[PMX] a", "[PM2] a", "[PM-old] a", "[PML2]x a"]) assert.doesNotMatch(n, re, n);
  });
};
