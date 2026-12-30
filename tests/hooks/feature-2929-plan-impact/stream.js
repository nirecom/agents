"use strict";
// Event-stream builder for the #2929 tests. Not a test on its own.
// Every batch shares one `at`, as composeAppendedState stamps a batch, so a reader can tell the
// completes a reset rewrote from the completes of real work.

const crypto = require("node:crypto");
const F = require("../feature-2852-reset-allowance/fixture");

const PLANS = ["clarify_intent", "outline", "detail"];
const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");
const ORIGIN = "fixture-2929";

const confirmed = (step, hash) => ({
  kind: "plan_confirmed", step, artifact_sha256: hash, provenance: "observed", origin: ORIGIN,
});

// verdict(by, returnStep, extra) — a plan_impact_verdict; returnStep null means result=none.
const verdict = (by, returnStep, extra) => Object.assign({
  kind: "plan_impact_verdict", key: "0a1b2c3d", versions: { clarify_intent: null, outline: null, detail: null },
  by, result: returnStep ? "return" : "none", return_step: returnStep || null,
  reason: `fixture ${by} verdict`,
  fixes: returnStep ? [{ step: returnStep, path: "-", what: "fixture fix" }] : [],
  provenance: "declared", origin: ORIGIN,
}, extra || {});

class Stream {
  constructor() {
    this.events = [];
    this.n = 0;
  }

  batch(...list) {
    const at = F.isoAt(this.n);
    this.n += 1;
    for (const e of list) this.events.push(Object.assign({}, e, { at, seq: this.events.length + 1 }));
    return this;
  }

  // confirm(step, text) — the batch a plan completion writes: approval, complete, confirmation.
  confirm(step, text) {
    return this.batch(F.approval(step), F.st(step, "complete"), confirmed(step, sha(text)));
  }

  complete(...steps) {
    for (const s of steps) this.batch(F.st(s, "complete"));
    return this;
  }

  skip(step) { return this.batch(F.st(step, "skipped")); }

  // reset(target, prior) — the whole reset batch, which rewrites the steps before the target.
  reset(target, prior) { return this.batch(...F.resetEvents(target, `fixture reset to ${target}`, prior)); }

  verdict(by, returnStep, extra) { return this.batch(verdict(by, returnStep, extra)); }

  clone() {
    const s = new Stream();
    s.events = this.events.map((e) => Object.assign({}, e));
    s.n = this.n;
    return s;
  }
}

module.exports = { PLANS, sha, confirmed, verdict, Stream };
