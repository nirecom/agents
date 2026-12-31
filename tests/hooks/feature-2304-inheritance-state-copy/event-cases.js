"use strict";
// The events.js checks (C9, C10) of tests/hooks/feature-2304-inheritance-state-copy.js; the entry owns the case markers.
const fs = require("fs");

function compose({ F, check, eq, throwsIt, writes }) {
  check("C9: composeAppendedState is exported from events.js and the state-io barrel", () => {
    eq(typeof F.mod("hooks/workflow-state/state-io/events").composeAppendedState, "function", "events.js");
    eq(typeof F.S().composeAppendedState, "function", "state-io.js");
  });
  check("C9: it returns {state, appended} with renumbered seq and performs no I/O", () => {
    const base = F.S().createInitialState("compose-pure", F.UP_CTX);
    base.events = [{ kind: "step_status", step: "workflow_init", status: "complete", provenance: "observed", origin: "mark-step", at: "2026-01-01T00:00:00.000Z", seq: 1 }];
    let seen = null;
    writes.length = 0;
    const out = F.S().composeAppendedState("compose-pure", base, (events, projection) => {
      seen = [events.length, projection.steps.workflow_init.status];
      return [{ kind: "step_status", step: "research", status: "skipped", provenance: "observed", origin: "mark-step" }];
    }, { now: "2026-02-02T00:00:00.000Z" });
    eq(seen, [1, "complete"], "builder arguments");
    eq(out.appended.map((e) => [e.seq, e.at, e.step]), [[2, "2026-02-02T00:00:00.000Z", "research"]], "appended");
    eq(out.state.events.map((e) => e.seq), [1, 2], "state seq");
    eq([fs.existsSync(F.statePath("compose-pure")), writes.length], [false, 0], "file written / writeStateLocked calls");
  });
  check("C9: a corrupt base stream or a throwing builder throws without writing", () => {
    eq(typeof F.S().composeAppendedState, "function", "composeAppendedState export");
    const base = F.S().createInitialState("compose-bad", F.UP_CTX);
    base.events = [{ kind: "step_status", step: "workflow_init", status: "complete", provenance: "observed", origin: "mark-step", at: "x", seq: 3 }];
    throwsIt(() => F.S().composeAppendedState("compose-bad", base, []), "corrupt base");
    base.events[0].seq = 1;
    throwsIt(() => F.S().composeAppendedState("compose-bad", base, () => { throw new Error("builder"); }), "builder throw");
    eq(fs.existsSync(F.statePath("compose-bad")), false, "file written");
  });
}

function append({ F, check, eq, throwsIt, writes }) {
  const io = F.S();
  check("C10: appendEvents still stamps at, renumbers seq and returns the full stream", () => {
    io.writeState("append-reg", io.createInitialState("append-reg", F.UP_CTX));
    io.markStep("append-reg", "workflow_init", "complete");
    const out = io.appendEvents("append-reg", (events, cur) => (cur.steps.workflow_init.status === "complete"
      ? [{ kind: "step_status", step: "research", status: "skipped", provenance: "observed", origin: "mark-step" }] : []),
    { now: "2026-03-03T00:00:00.000Z" });
    eq(out.map((e) => e.seq), [1, 2], "seq");
    eq(out[1].at, "2026-03-03T00:00:00.000Z", "at");
    eq(F.raw("append-reg").events.length, 2, "persisted");
  });
  check("C10: an invalid event or a throwing builder leaves the bytes unchanged", () => {
    const before = F.bytes("append-reg");
    throwsIt(() => io.appendEvents("append-reg", [{ kind: "nope", provenance: "observed", origin: "x" }]), "invalid kind");
    throwsIt(() => io.appendEvents("append-reg", () => { throw new Error("builder"); }), "builder throw");
    eq(F.bytes("append-reg"), before, "bytes");
  });
  check("C10: an empty batch writes nothing", () => {
    const before = F.bytes("append-reg");
    writes.length = 0;
    io.appendEvents("append-reg", []);
    eq([F.bytes("append-reg") === before, writes.length], [true, 0], "unchanged / writes");
  });
}

module.exports = { compose, append };
