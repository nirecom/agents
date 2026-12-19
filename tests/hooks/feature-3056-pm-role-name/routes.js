"use strict";
// The 5 routes that move a role away from a session (S4), shared by the name and notice cases. No case markers.
// route(variant, prep?) -> {old, actor, r, after}: old is the session that loses (or lowers) its role; r the actor's
// title.respond result; after {role, head} the role and the name head old must show once the route ran.
// variant: "mark" (old's last name carries the active head), "fixed" (a name without a head), "obsolete"
// (a hand-made "[PML2]-obsolete" name), "unreadable" (no last name can be read). Assumed: /clear writes successor_session_id on the old sid, as --from does.

const fs = require("node:fs");
const V = require("./world");

const { F, W, P, pm, shown, customTitle, typed, respond, transcriptOf, suffix8 } = V;
const { rec } = F;

// lastName(old, variant) -> the name old shows before the route; null for "unreadable" (#3056 p3 R3: old's transcript
// is removed, so its last name cannot be read; a later hook input for old may recreate it empty, still nameless).
function lastName(old, variant) {
  if (variant === "mark") return shown(old.sid);
  if (variant === "unreadable") { fs.rmSync(transcriptOf(old.sid), { force: true }); return null; }
  const n = variant === "obsolete" ? `[PML2]-obsolete PM-a: Fixture title ${suffix8(old.sid)}` : "my own name";
  customTitle(old.sid, n);
  return n;
}

// setup(old, variant, prep) -> lastName(old, variant), then prep(old) when given: a caller's own state set on old just
// before the route runs (tests/hooks/feature-3056-pm-level-queue-role.js queues old's PM duties there).
function setup(old, variant, prep) {
  const before = lastName(old, variant);
  if (typeof prep === "function") prep(old);
  return before;
}

// clearTo(oldSid) -> {nu, r}: /clear from oldSid: the new session armed at SessionStart(clear), its transcript opening
// with the real-machine derived-from row, then its first prompt.
function clearTo(oldSid) {
  const nu = W.nextSid();
  P.seedState(nu);
  V.root(nu);
  fs.appendFileSync(transcriptOf(nu), JSON.stringify({ type: "derived-from", v: 1, sessionId: nu, sessions: [{ type: "claude_code_session", id: oldSid, via: "clear" }] }) + "\n");
  P.load("hooks/pm-session/clear-handover.js").arm(nu);
  return { nu, r: respond(nu, "hello") };
}

const RETIRED2 = { role: "retired", head: "[PML2-retired]" };
const PML1 = { role: "pml1", head: "[PM]" };
const ROUTES = {
  "--from": (variant, prep) => {
    const old = pm("PM-a", rec({ "o/x": 1 }));
    const before = setup(old, variant, prep);
    const nu = W.nextSid();
    P.seedState(nu);
    V.root(nu);
    return { old, before, actor: nu, r: typed(nu, "resume-session", `--from ${old.sid}`), after: RETIRED2, retires: true };
  },
  "/clear": (variant, prep) => {
    const old = pm("PM-a", rec({ "o/x": 1 }));
    const before = setup(old, variant, prep);
    const c = clearTo(old.sid);
    return { old, before, actor: c.nu, r: c.r, after: RETIRED2, retires: true };
  },
  "promote loser": (variant, prep) => {
    const old = pm("PM-a", rec({ "o/x": 1 }));
    const before = setup(old, variant, prep);
    const c = pm("PM-c");
    return { old, before, actor: c.sid, r: typed(c.sid, "pm-promote", "--repo x"), after: PML1, retires: false };
  },
  demote: (variant, prep) => {
    const old = pm("PM-a", rec({ "o/x": 1 }));
    const before = setup(old, variant, prep);
    return { old, before, actor: old.sid, r: typed(old.sid, "pm-demote", "--repo x"), after: PML1, retires: false };
  },
  remove: (variant, prep) => {
    const old = pm("PM-a", rec({ "o/x": 1 }));
    const before = setup(old, variant, prep);
    const n = P.readPm(old.sid).issues[0].number;
    return { old, before, actor: old.sid, r: typed(old.sid, "pm-remove", `#${n} done`), after: RETIRED2, retires: true };
  },
};

module.exports = { ROUTES, RETIRED2, PML1, lastName, clearTo };
