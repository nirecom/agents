"use strict";
// tests/lib/presentation-state-seed.js
// Tests: tests/lib/presentation-state-seed.js
// Tags: test-infrastructure, shared-lib, confirm-checkpoint, confirm-gate, fixture, scope:common
// #2935: an approval echo opens the dialog only when the Stop hook asked for the sentinel on the
// present version. A test whose subject is the dialog itself seeds that state here, in the env the
// hook runs in (state dir, plans dir, publish stub), through the module the Stop hook writes with.
// CLI: node presentation-state-seed.js <sid> <intent|outline|detail>  -> the state path, or NONE.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.resolve(__dirname, "..", "..");
const lib = (name) => require(path.join(ROOT, "hooks/lib", name));

// seedAsked(sid, member, {cwd}?) -> the state path, or null when the member has no version or its plan
// could have a URL but is not published (the Stop hook asks for no sentinel then). Every call is a new
// turn, so a dialog that was already reached is asked for again.
function seedAsked(sid, member, opts) {
  const V = lib("presentation-version");
  const S = lib("presentation-state");
  const version = V.currentVersion(sid, member, opts);
  if (!version) return null;
  if (lib("presentation-members").memberRow(member).kind === "plan") {
    const PL = lib("plan-link");
    if (!PL.receiptLinkOf(PL.resolvePlanLink(sid, member))) return null;
  }
  const turnId = `seeded-${crypto.randomBytes(6).toString("hex")}`;
  const moved = S.advance(sid, member, { version, turnId, stage: S.STAGES.SENTINEL_ASKED });
  if (moved !== "advanced") throw new Error(`seedAsked: ${sid} ${member}: ${moved}`);
  return S.statePath(sid, member);
}

const stageOf = (sid, member) => {
  const s = lib("presentation-state").readState(sid, member);
  return s.state ? s.state.stage : s.kind;
};
const stateBytes = (sid, member) => {
  const p = lib("presentation-state").statePath(sid, member);
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null;
};

module.exports = { seedAsked, stageOf, stateBytes };

if (require.main === module) {
  const [sid, member] = process.argv.slice(2);
  let out = null;
  try { out = seedAsked(sid, member); } catch (e) { process.stderr.write(`${e.message}\n`); }
  process.stdout.write(out || "NONE");
}
