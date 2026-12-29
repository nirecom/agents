"use strict";
// tests/bin/feature-3314-exits/concern.js
// #3314 S4: a [glossary-drift] concern of review_security closes only when the re-scan no longer finds
// the spelling: refused while it is there, accepted after the text is fixed or the spelling is approved.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const X = require("./scene");
const RE = require("./reapprove");
const { runExits, returnsToOrigin } = require("./run-cells");

const FORMAT = "review-security-shared";
const SRC = "src/lane.js";
const source = (word) => `"use strict";\n// each ${word} is checked\nmodule.exports = 1;\n`;
const ledgerOf = (s) => X.A.PS.controlPath(s.sid, `${FORMAT}-concern-ledger.txt`);
const carrierOf = (s) => X.A.PS.controlPath(s.sid, `${FORMAT}-concern-carrier.md`);
const REASON = "the re-scan finds nothing";
const accept = (s) => X.cli(s, "bin/concern-ledger", ["accept", "--session-id", s.sid, "--format", FORMAT, "--id", "C1",
  "--reason", REASON]);

async function refusedConcern(situation) {
  const s = await X.open({ situation, origin: situation === "in-progress" ? "review_docs" : "review_security" });
  X.stage(s, SRC, source(X.VARIANT));
  fs.mkdirSync(path.dirname(ledgerOf(s)), { recursive: true });
  fs.writeFileSync(ledgerOf(s), `#concern-ledger-v2|${FORMAT}|${s.sid}|cycle=1\nC1|HIGH|open|1|1|${SRC}#s1:correctness|d1|` +
    `review-plan-codex|review-plan-codex|-|[glossary-drift term=${X.TERM}] text\n`);
  const r = await accept(s);
  assert.strictEqual(r.code, 4, `accept while the spelling is still there; ${X.show(r)}`);
  return s;
}
async function closed(s) {
  const r = await accept(s);
  assert.strictEqual(r.code, 0, `accept after the exit; ${X.show(r)}`);
  assert.match(fs.readFileSync(ledgerOf(s), "utf8"), /^C1\|HIGH\|rejected\|/m, "the ledger row is not closed");
  const line = fs.readFileSync(carrierOf(s), "utf8").split("\n").find((l) => l.includes(`[glossary-drift term=${X.TERM}] text`)) || "";
  assert.ok(line.includes(`accepted(glossary-drift) ${REASON}`), `the carrier line does not carry the accept label and the reason: ${line}`);
  await returnsToOrigin(s);
}

runExits({
  "concern fix the text": async (situation) => {
    const s = await refusedConcern(situation);
    X.stage(s, SRC, source(X.TERM));
    await closed(s);
  },
  "concern write into intent": async (situation) => {
    const s = await refusedConcern(situation);
    RE.revise(s, [X.row("add", X.VARIANT, "The name of a field in the fixture.", "session")]);
    const early = await accept(s);
    assert.strictEqual(early.code, 4, `accept on a row nobody approved; ${X.show(early)}`);
    await RE.reapprove(s);
    await closed(s);
  },
});
