"use strict";
// Cases of tests/hooks/feature-3056-pm-role-name.js: the stale-name notice (S4 (g)). No case markers.
// 5 routes x (mark / fixed / obsolete): the notice reaches the user (respond().notice) only when old's last name
// still carries an active head that its role no longer matches, and then carries the three points of intent (g):
// old's name and full sid, the fix on old's next prompt, and that old may be closed.

const { test } = require("node:test");
const assert = require("node:assert");
const V = require("./world");
const { ROUTES } = require("./routes");

const { F, P, NOTICE, roleOf, show, pm } = V;
const { world, rec, patchPm } = F;

exports.routeNotices = () => {
  for (const [label, go] of Object.entries(ROUTES)) {
    test(`S4 ${label} with the active head still shown: one notice names old's name and sid`, () => world(() => {
      const x = go("mark");
      assert.ok(typeof x.before === "string" && x.before.startsWith("[PML2] "), `fixture: old was shown as PML2: ${x.before}`);
      assert.ok(!x.r.block, `${label} accepted: ${show(x.r)}`);
      assert.strictEqual(typeof x.r.notice, "string", `${label}: a notice: ${show(x.r)}`);
      // intent (g): the three points — old's name and full sid, the name is fixed on that session's next prompt, and
      // the session may be closed if it is not used again. The notice is a fixed English string.
      assert.ok(x.r.notice.includes(x.before), `${label}: the notice names the old name: ${x.r.notice}`);
      assert.ok(x.r.notice.includes(x.old.sid), `${label}: the notice names the old full sid: ${x.r.notice}`);
      assert.match(x.r.notice, /next prompt/i, `${label}: the name is fixed on old's next prompt`);
      assert.match(x.r.notice, /\bclose/i, `${label}: old may be closed when unused`);
    }));
    for (const variant of ["fixed", "obsolete"]) {
      test(`S4 ${label} with a ${variant} name: no stale-name notice`, () => world(() => {
        const x = go(variant);
        assert.ok(!x.r.block, `${label} accepted: ${show(x.r)}`);
        // The route's own notice may name old's sid (inherit does today); the stale-name notice is the one that
        // quotes old's last name, so its absence is that name's absence.
        const text = x.r.notice || "";
        assert.ok(typeof x.before === "string" && x.before.length > 0, `fixture: old had a last name: ${x.before}`);
        assert.ok(!text.includes(x.before), `${label}/${variant}: ${text}`);
        // The stale-name notice itself is absent: no notice line carries its points (g) for old, and the notice
        // module gives none for old's name now.
        const stale = text.split("\n").filter((l) => l.includes(x.old.sid) && /next prompt/i.test(l) && /\bclose/i.test(l));
        assert.deepStrictEqual(stale, [], `${label}/${variant}: a stale-name notice for old: ${text}`);
        assert.strictEqual(P.load(NOTICE).noticeFor({ oldSid: x.old.sid }), null, `${label}/${variant}: noticeFor gives a notice for old`);
        assert.strictEqual(roleOf(x.old.sid).role, x.after.role, `${label}/${variant}: the role still moves`);
      }));
    }
  }
};

// #3056 p3 R3: when old's last name cannot be read, the route still tells the user, whatever old's role is now: old's
// full sid, that the name cannot be read, the fix on old's next prompt, and that old may be closed.
const UNREADABLE = /cannot be read/i;
function unreadablePoints(label, n, sid) {
  assert.strictEqual(typeof n, "string", `${label}: a notice expected`);
  assert.ok(n.includes(sid), `${label}: the notice names the old full sid: ${n}`);
  assert.match(n, UNREADABLE, `${label}: the notice says the name cannot be read: ${n}`);
  assert.match(n, /next prompt/i, `${label}: the name is fixed on old's next prompt: ${n}`);
  assert.match(n, /\bclose/i, `${label}: old may be closed when unused: ${n}`);
}

exports.routeUnreadable = () => {
  for (const [label, go] of Object.entries(ROUTES)) {
    test(`R3 ${label} with old's last name unreadable: one notice says so and names old's sid`, () => world(() => {
      const x = go("unreadable");
      assert.strictEqual(x.before, null, "fixture: old has no readable last name");
      assert.ok(!x.r.block, `${label} accepted: ${show(x.r)}`);
      const lines = String(x.r.notice || "").split("\n").filter((l) => l.includes(x.old.sid) && UNREADABLE.test(l));
      assert.strictEqual(lines.length, 1, `${label}: one unreadable-name notice for old: ${show(x.r)}`);
      unreadablePoints(label, lines[0], x.old.sid);
      assert.strictEqual(roleOf(x.old.sid).role, x.after.role, `${label}: the role still moves`);
    }));
  }
};

exports.noticeForUnreadable = () => {
  test("R3 noticeFor: a state with no transcript_path gives the unreadable-name notice, even for a current PML2", () => world(() => {
    const s = F.seed("PM-u", rec({ "o/x": 1 }));
    const st = P.raw(s.sid);
    if (st.session_start_context) delete st.session_start_context.transcript_path;
    P.writeRaw(s.sid, st);
    assert.ok(!((P.raw(s.sid).session_start_context || {}).transcript_path), "fixture: no transcript_path");
    unreadablePoints("no transcript_path", P.load(NOTICE).noticeFor({ oldSid: s.sid }), s.sid);
  }));
  // Control (passes before R3 too): a readable name without a head and the obsolete name still give no notice.
  test("R3 control: noticeFor stays null for a readable name without a head and for an obsolete name", () => world(() => {
    const N = P.load(NOTICE);
    const a = pm("PM-f", rec({ "o/x": 1 }));
    V.customTitle(a.sid, "my own name");
    assert.strictEqual(N.noticeFor({ oldSid: a.sid }), null, "a fixed name");
    const b = pm("PM-o", rec({ "o/x": 1 }));
    V.customTitle(b.sid, `[PML2]-obsolete PM-o: Fixture title ${V.suffix8(b.sid)}`);
    assert.strictEqual(N.noticeFor({ oldSid: b.sid }), null, "an obsolete name");
  }));
};

exports.noticeFor = () => {
  test("S4 noticeFor: null when the last name agrees with the role, a notice when an active head outlived it", () => world(() => {
    const N = P.load(NOTICE);
    assert.strictEqual(typeof N.noticeFor, "function", "noticeFor is not exported");
    const a = pm("PM-a", rec({ "o/x": 1 }));
    const shownName = V.shown(a.sid);
    assert.strictEqual(N.noticeFor({ oldSid: a.sid, role: V.roleMod().roleOf(a.sid) }), null, "a PML2 shown as [PML2]");
    patchPm(a.sid, { archived_at: "2026-12-01T00:00:00.000Z" });
    const n = N.noticeFor({ oldSid: a.sid, role: V.roleMod().roleOf(a.sid) });
    assert.strictEqual(typeof n, "string", "an archived PM still shown as [PML2]");
    assert.ok(n.includes(shownName) && n.includes(a.sid), n);
    assert.match(n, /next prompt/i, n);
    assert.match(n, /\bclose/i, n);
  }));
};
