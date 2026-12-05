"use strict";
// Tests: hooks/workflow-mark/dispatch-abandon-handler.js
// Tags: TL2, hooks, run-tests, sentinel, workflow-mark, dispatch-outcome, scope:issue-specific
// WORKFLOW_RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED, handler called in process: it settles unsettled
// stems whose owner is not alive, refuses the whole sentinel when any stem fails a condition, and
// never completes run_tests. ctx.startTimeOf is injected so an alive owner needs no real probe.

const fs = require("fs");
const path = require("path");
const F = require("../../lib/run-tests-outcome-fixture");
const D = require("../feature-2688-run-parts/drive");
const X = require("../fix-3119-dispatch-abandon/kit");
const { check, eq } = F;
const { A } = D;

const NAME = "WORKFLOW_RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED";
const REASON = "owner session was closed";
const sentinel = (stems, reason) => `echo "<<${NAME}: ${stems.join(" ")} ${reason === undefined ? REASON : reason}>>"`;
const handler = () => F.mod("hooks/workflow-mark/dispatch-abandon-handler.js");

// handle(sid, cmd, startTimeOf) -> { handled, info, unapplied } of one in-process handler call.
function handle(sid, cmd, startTimeOf) {
  const info = [];
  const unapplied = [];
  const handled = handler().handle({
    cmd, sessionId: sid, pushMessage: (m) => info.push(m), pushUnapplied: (m) => unapplied.push(m),
    signalFatal: (m) => unapplied.push(m), startTimeOf,
  });
  return { handled, info: info.join("\n"), unapplied: unapplied.join("\n") };
}
const ingestedFile = (sid, stem) => fs.existsSync(path.join(F.controlDir(sid), `${stem}.ingested`));
const notComplete = (sid) => () => (F.runTests(sid).status !== "complete" ? null : "run_tests is complete");
const markerOwner = (sid, stem) => JSON.parse(fs.readFileSync(X.marker(sid, stem), "utf8"));
const matching = (sid, stem) => (pid, opts) => ({ ok: true, ms: markerOwner(sid, stem).start_ms });

// setup(tag, specs) -> { sid, cwd, stems } with each spec placed in order (seq 1..n).
function setup(tag, specs) {
  const cwd = D.repo();
  const sid = X.K.session(tag);
  const stems = specs.map((o, i) => X.place(sid, Object.assign({ seq: i + 1, cwd, testArgs: [A] }, o)));
  return { sid, cwd, stems };
}

function acceptsSeveralStems() {
  const { sid, stems } = setup("3119-s-multi", [{ absent: true }, { absent: true }, { absent: true }]);
  const r = { handled: false, info: "", unapplied: null };
  check("several stems: the handler claims the sentinel", () => { Object.assign(r, handle(sid, sentinel(stems.slice(0, 2)))); eq(r.handled, true, "handled"); });
  check("several stems: nothing is refused", () => eq(r.unapplied, "", "unapplied"));
  check("several stems: each named stem gets .abandoned by the user", () => {
    eq(stems.slice(0, 2).map((s) => X.abandoned(sid, s) && X.readAbandoned(sid, s).by), ["user", "user"], "by");
  });
  check("several stems: an unnamed stem is left alone", () => eq(X.abandoned(sid, stems[2]), false, "third abandoned"));
  check("several stems: run_tests is not completed by the approval", notComplete(sid));
  check("several stems: the message says settled, not complete, and to re-run /run-tests", () => {
    return ["RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED", stems[0], stems[1], "run_tests is not complete", "/run-tests"].every((t) => r.info.includes(t)) ? null : `info=${F.show(r.info)}`;
  });
}

function acceptsTheLatestStem() {
  const { sid, stems } = setup("3119-s-latest", [{ absent: true }, { absent: true }]);
  check("latest stem: accepted with no newer dispatch", () => eq(handle(sid, sentinel([stems[1]])).unapplied, "", "unapplied"));
  check("latest stem: .abandoned is written", () => eq(X.abandoned(sid, stems[1]), true, "abandoned"));
}

function refusesAliveOwnerAndWritesNone() {
  const { sid, stems } = setup("3119-s-alive", [{ absent: true }, { absent: true, owner: "alive" }]);
  const r = { unapplied: "" };
  check("alive owner: the sentinel is refused aloud", () => {
    Object.assign(r, handle(sid, sentinel(stems), matching(sid, stems[1])));
    return r.unapplied !== "" ? null : "nothing refused";
  });
  check("alive owner: no named stem is written, the unknown one included", () => {
    eq(stems.map((s) => X.abandoned(sid, s)), [false, false], "abandoned");
  });
  check("alive owner: the refusal names the live stem", () => (r.unapplied.includes(stems[1]) ? null : `unapplied=${F.show(r.unapplied)}`));
}

function acceptsUnknownAndExpiredOwners() {
  const { sid, stems } = setup("3119-s-unknown", [{ absent: true }, { absent: true }, { absent: true, owner: "alive" }]);
  const foreign = Object.assign(X.owner("alive"), { host: "another-host.invalid" });
  X.setOwner(sid, stems[1], foreign);
  const expired = Object.assign(X.owner("alive"), { deadline_at: new Date(Date.now() - 60000).toISOString() });
  X.setOwner(sid, stems[2], expired);
  check("unknown owners (legacy marker, another host, past deadline): accepted", () => {
    eq(handle(sid, sentinel(stems), matching(sid, stems[2])).unapplied, "", "unapplied");
  });
  check("unknown owners: each stem gets .abandoned", () => eq(stems.map((s) => X.abandoned(sid, s)), [true, true, true], "abandoned"));
}

// A stem with no .dispatched at all: refused alone, and refused with a valid stem beside it.
function refusesNonexistentStem() {
  const { sid, stems } = setup("3119-s-ghost", [{ absent: true }]);
  const ghost = "worker-test-runner-99";
  const files = () => fs.readdirSync(F.controlDir(sid)).sort();
  const listing = files();
  const records = () => F.runTests(sid).dispatch_abandon_accepts || null;
  for (const [label, named] of [["alone", [ghost]], ["beside a valid stem", [stems[0], ghost]]]) {
    check(`non-existent stem (${label}): refused, naming the stem`, () => {
      const r = handle(sid, sentinel(named));
      return r.handled === true && r.unapplied.includes(ghost) ? null : `handled=${r.handled} unapplied=${F.show(r.unapplied)}`;
    });
    check(`non-existent stem (${label}): no file is written`, () => eq(files(), listing, "control dir"));
    check(`non-existent stem (${label}): no acceptance is recorded`, () => eq(records(), null, "dispatch_abandon_accepts"));
  }
}

// A dead owner (exited pid) is accepted with no start-time probe.
function acceptsDeadOwner() {
  const { sid, stems } = setup("3119-s-dead", [{ absent: true, owner: "dead" }]);
  let probes = 0;
  const r = { unapplied: null };
  check("dead owner: accepted", () => {
    Object.assign(r, handle(sid, sentinel(stems), () => { probes += 1; return { ok: false }; }));
    eq(r.unapplied, "", "unapplied");
  });
  check("dead owner: the stem gets .abandoned by the user", () => eq(X.abandoned(sid, stems[0]) && X.readAbandoned(sid, stems[0]).by, "user", "by"));
  check("dead owner: no start time is read", () => eq(probes, 0, "startTimeOf calls"));
  check("dead owner: run_tests is not completed by the approval", notComplete(sid));
}

function refusesTrustedOutcomeAndSettledStems() {
  const { sid, stems } = setup("3119-s-trusted", [{ absent: true }, { contract: { pass: 1 } }]);
  check("trusted outcome: the sentinel is refused", () => (handle(sid, sentinel(stems)).unapplied !== "" ? null : "nothing refused"));
  check("trusted outcome: no stem is written", () => eq(stems.map((s) => X.abandoned(sid, s)), [false, false], "abandoned"));
  const g = setup("3119-s-ingested", [{ contract: { pass: 1 } }]);
  X.K.poke(g.sid);
  if (!F.isIngested(g.sid, g.stems[0])) throw new Error("fixture: the trusted stem was not ingested");
  check("an ingested (not unsettled) stem is refused", () => (handle(g.sid, sentinel(g.stems)).unapplied !== "" ? null : "nothing refused"));
  check("an ingested stem gets no .abandoned", () => eq(X.abandoned(g.sid, g.stems[0]), false, "abandoned"));
}

function untrustedOutcomeIsConsumed() {
  const { sid, stems } = setup("3119-s-untrusted", [{ contract: { pass: 1 }, untrusted: true }]);
  check("untrusted outcome: accepted", () => eq(handle(sid, sentinel(stems)).unapplied, "", "unapplied"));
  check("untrusted outcome: the stem gets both .abandoned and .ingested", () => {
    eq([X.abandoned(sid, stems[0]), ingestedFile(sid, stems[0])], [true, true], "[abandoned, ingested]");
  });
  check("untrusted outcome: the stem is no longer unsettled", () => eq(X.unsettledStems(sid), [], "unsettled"));
}

function acceptsAccumulate() {
  const { sid, stems } = setup("3119-s-accum", [{ absent: true }, { absent: true }]);
  check("two acceptances in a row are both applied", () => {
    const u = [handle(sid, sentinel([stems[0]], "first owner was closed")), handle(sid, sentinel([stems[1]], "second owner was closed"))];
    eq(u.map((x) => x.unapplied), ["", ""], "unapplied");
  });
  check("records accumulate in run_tests.dispatch_abandon_accepts as {stem, reason, at}", () => {
    const acc = F.runTests(sid).dispatch_abandon_accepts;
    if (!Array.isArray(acc)) return `dispatch_abandon_accepts=${F.show(acc)}`;
    eq(acc.map((e) => [e.stem, e.reason, typeof e.at]), [[stems[0], "first owner was closed", "string"], [stems[1], "second owner was closed", "string"]], "records");
  });
  check("the annotation key is registered", () => {
    const keys = F.mod("hooks/workflow-state/state-io/events.js").STEP_ANNOTATION_KEYS;
    eq(keys.includes("dispatch_abandon_accepts"), true, "in STEP_ANNOTATION_KEYS");
  });
}

// The same stem and reason echoed twice (a retry): the second call adds no record and leaves
// the first .abandoned as it was; whether it is refused or a no-op is not pinned here.
function resendAddsNothing() {
  const { sid, stems } = setup("3119-s-resend", [{ absent: true }]);
  const abPath = path.join(F.controlDir(sid), `${stems[0]}.abandoned`);
  const first = { unapplied: null, body: null, mtime: null };
  check("resend: the first echo is accepted and writes .abandoned", () => {
    first.unapplied = handle(sid, sentinel(stems)).unapplied;
    eq([first.unapplied, fs.existsSync(abPath)], ["", true], "[unapplied, abandoned]");
    first.body = fs.readFileSync(abPath, "utf8");
    first.mtime = fs.statSync(abPath).mtimeMs;
  });
  const count = () => (F.runTests(sid).dispatch_abandon_accepts || []).length;
  check("resend: the first echo records one acceptance", () => eq(count(), 1, "records"));
  check("resend: the same echo again adds no record", () => {
    if (first.body === null) return "the first echo was not applied";
    handle(sid, sentinel(stems));
    return eq(count(), 1, "records");
  });
  check("resend: .abandoned is neither rewritten nor duplicated", () => {
    if (first.body === null) return "the first echo was not applied";
    const others = fs.readdirSync(F.controlDir(sid)).filter((f) => f.endsWith(".abandoned"));
    eq([fs.readFileSync(abPath, "utf8") === first.body, fs.statSync(abPath).mtimeMs === first.mtime, others], [true, true, [`${stems[0]}.abandoned`]], "[same body, same mtime, .abandoned files]");
  });
  check("resend: run_tests is still not complete", notComplete(sid));
}

function refusesShortReasonAndMalformed() {
  const { sid, stems } = setup("3119-s-short", [{ absent: true }]);
  check("a reason under 3 characters is refused", () => {
    const r = handle(sid, sentinel(stems, "ab"));
    return /too short/i.test(r.unapplied) ? null : `unapplied=${F.show(r.unapplied)}`;
  });
  check("a refused short reason writes nothing", () => eq(X.abandoned(sid, stems[0]), false, "abandoned"));
  const bad = [
    ["no-stem", `echo "<<${NAME}: ${REASON}>>"`],
    ["semicolon", `echo "<<${NAME}: ${stems[0]} owner; closed>>"`],
    ["no-reason", `echo "<<${NAME}>>"`],
  ];
  for (const [name, cmd] of bad) {
    check(`malformed (${name}): claimed and refused as malformed`, () => {
      const m = handle(sid, cmd);
      eq([m.handled, new RegExp(`malformed ${NAME}`).test(m.unapplied)], [true, true], "[handled, malformed]");
    });
  }
  check("malformed sentinels write nothing", () => eq(X.abandoned(sid, stems[0]), false, "abandoned"));
  check("another sentinel is left to its own handler", () => {
    eq(handle(sid, 'echo "<<WORKFLOW_RUN_TESTS_UNRUNNABLE_ACCEPTED: pwsh missing>>"').handled, false, "handled");
  });
}

// crashOn(suffix, fn) — fn runs with fs.writeFileSync throwing for the first path ending in suffix,
// the way a handler stopped between two of its writes. Returns how many writes were refused.
function crashOn(suffix, fn) {
  const real = fs.writeFileSync;
  let refused = 0;
  fs.writeFileSync = (p, ...rest) => {
    if (refused === 0 && String(p).endsWith(suffix)) { refused += 1; throw Object.assign(new Error("injected crash"), { code: "EIO" }); }
    return real.call(fs, p, ...rest);
  };
  try { fn(); } finally { fs.writeFileSync = real; }
  return refused;
}
const accepts = (sid, stem) => (F.runTests(sid).dispatch_abandon_accepts || []).filter((r) => r && r.stem === stem);

// The handler appended the acceptance but stopped before <stem>.abandoned; the user re-emits.
function resendAfterCrashBeforeMarker() {
  const { sid, stems } = setup("3119-s-crash-marker", [{ absent: true }]);
  const first = {};
  check("crash before the marker: the first echo appends the record, then fails at .abandoned", () => {
    const n = crashOn(".abandoned", () => { first.r = handle(sid, sentinel(stems, "first try reason")); });
    first.at = (accepts(sid, stems[0])[0] || {}).at;
    eq([n, /failed to settle/.test(first.r.unapplied), X.abandoned(sid, stems[0]), accepts(sid, stems[0]).length], [1, true, false, 1], "[refused, failed, abandoned, records]");
  });
  check("crash before the marker: the re-emit is accepted and writes .abandoned", () => {
    eq([handle(sid, sentinel(stems, "second try reason")).unapplied, X.abandoned(sid, stems[0])], ["", true], "[unapplied, abandoned]");
  });
  check("crash before the marker: one record for the stem, with the last reason and at", () => {
    const recs = accepts(sid, stems[0]);
    eq(recs.map((r) => r.reason), ["second try reason"], "reasons");
    return typeof recs[0].at === "string" && recs[0].at >= first.at ? null : `at=${F.show(recs[0].at)} first=${F.show(first.at)}`;
  });
}

function resendAfterCrashKeepsOtherStems() {
  const { sid, stems } = setup("3119-s-crash-other", [{ absent: true }, { absent: true }]);
  check("other stem: the first stem is accepted normally", () => eq(handle(sid, sentinel([stems[0]], "first owner was closed")).unapplied, "", "unapplied"));
  const before = JSON.stringify(accepts(sid, stems[0]));
  check("other stem: the second stem crashes before its marker, then its re-emit is accepted", () => {
    crashOn(".abandoned", () => handle(sid, sentinel([stems[1]], "second owner was closed")));
    eq(handle(sid, sentinel([stems[1]], "second owner retry")).unapplied, "", "unapplied");
  });
  check("other stem: the first stem's record is kept as it was", () => eq(JSON.stringify(accepts(sid, stems[0])), before, "first stem records"));
  check("other stem: the records are one per stem, in order", () => {
    eq(F.runTests(sid).dispatch_abandon_accepts.map((r) => [r.stem, r.reason]), [[stems[0], "first owner was closed"], [stems[1], "second owner retry"]], "records");
  });
}

// Untrusted outcome: .abandoned is written, then the handler stops before markIngested.
function resendAfterCrashBeforeIngested() {
  const { sid, stems } = setup("3119-s-crash-ingest", [{ contract: { pass: 1 }, untrusted: true }]);
  check("crash before .ingested: the first echo leaves .abandoned without .ingested, still unsettled", () => {
    const n = crashOn(".ingested", () => handle(sid, sentinel(stems, "first try reason")));
    eq([n, X.abandoned(sid, stems[0]), ingestedFile(sid, stems[0]), X.unsettledStems(sid)], [1, true, false, stems], "[refused, abandoned, ingested, unsettled]");
  });
  check("crash before .ingested: the re-emit is accepted and writes .ingested", () => {
    eq([handle(sid, sentinel(stems, "second try reason")).unapplied, ingestedFile(sid, stems[0])], ["", true], "[unapplied, ingested]");
  });
  check("crash before .ingested: one record for the stem, with the last reason", () => eq(accepts(sid, stems[0]).map((r) => r.reason), ["second try reason"], "reasons"));
  check("crash before .ingested: the stem is no longer unsettled", () => eq(X.unsettledStems(sid), [], "unsettled"));
}

module.exports = {
  NAME, REASON, handle, sentinel, setup,acceptsSeveralStems, acceptsTheLatestStem, refusesAliveOwnerAndWritesNone,
  acceptsUnknownAndExpiredOwners, refusesNonexistentStem, acceptsDeadOwner, refusesTrustedOutcomeAndSettledStems, untrustedOutcomeIsConsumed,
  acceptsAccumulate, resendAddsNothing, refusesShortReasonAndMalformed,
  resendAfterCrashBeforeMarker, resendAfterCrashKeepsOtherStems, resendAfterCrashBeforeIngested,
};
