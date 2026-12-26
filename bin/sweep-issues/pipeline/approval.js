"use strict";
// present and decide (#2708): re-checks the stored candidates, shows them, and takes the user's answer.

const { renderPresentation, buildQuestions } = require("../approval-view");
const { checkCheckout } = require("../checkout-state");
const { loadExclusions } = require("../exclusions");
const { fetchIssues } = require("../issue-snapshot");
const { CATEGORY_OPERATIONS } = require("../verify-evidence");
const { ask, execute, done } = require("./actions");
const { UsageError, print, must, openStore, requireExclusions, recheck } = require("./context");

function recheckAll(ctx, store, { pending, revisionOf, checkout, exclusions }) {
  const approvable = [];
  const displayOnly = [];
  for (const candidate of pending) {
    const { number } = candidate;
    const checked = recheck(ctx, candidate, { phase: "present", checkout, exclusions });
    if (checked.result === "stale") {
      const dropped = must(store.markStale(number, revisionOf(number), checked.reason));
      if (dropped.ok) print(`STALE: issue=${number} reason=${checked.reason}`);
    } else (checked.result === "ok" ? approvable : displayOnly).push({ candidate, recheck: checked });
  }
  return { approvable, displayOnly };
}

// With nothing left to ask: what this session approved, now or before it was interrupted, is carried out.
function executeOrDone(ctx, store) {
  const approved = store.candidates().some((c) => c.state === "approved" && c.owner.session === ctx.session);
  return approved ? execute(ctx) : done("nothing-to-approve");
}

// The revisions are read before the candidates: one that changes in between is then asked again.
function presentCandidates(ctx, store, known = {}) {
  const { repo, repoRoot, io } = ctx;
  const { issues } = store.state();
  const revisionOf = (n) => issues[n]?.revision ?? null;
  const stored = store.candidates();
  const pending = stored.filter((c) => c.state === "pending");
  const partial = stored.filter((c) => c.state === "partial");

  let approvable = [];
  if (pending.length + partial.length > 0) {
    const checkout = known.checkout || checkCheckout({ repoRoot, repo }, io);
    const exclusions = requireExclusions(known.exclusions || loadExclusions({ repo, repoRoot }, io));
    const checked = recheckAll(ctx, store, { pending, revisionOf, checkout, exclusions });
    ({ approvable } = checked);
    const current = fetchIssues(partial.map((c) => c.number), { repo }, io);
    print(renderPresentation({
      checkout, boardAvailable: exclusions.boardAvailable, ...checked,
      partial: partial.map((candidate) => ({ candidate, current: current.get(candidate.number).issue })),
    }));
  }

  const shown = approvable.map(({ candidate: { number, category, fingerprint }, recheck: { parent } }) =>
    ({ number, category, revision: revisionOf(number), fingerprint, parent: { number: parent.parent, update: parent.update } }));
  const { token } = must(store.present(shown));
  if (shown.length === 0) return executeOrDone(ctx, store);
  return ask(ctx, { token, questions: buildQuestions(shown) });
}

function present(ctx) {
  const store = openStore(ctx);
  must(store.expire());
  presentCandidates(ctx, store);
}

function afterAnswer(ctx, store) {
  const screen = store.state().presentations[ctx.session];
  const open = screen ? Object.entries(screen.candidates)
    .map(([key, { category }]) => ({ number: Number(key), category }))
    .filter(({ category }) => !screen.answered.includes(category)) : [];
  if (open.length > 0) return ask(ctx, { token: screen.token, questions: buildQuestions(open) });
  return executeOrDone(ctx, store);
}

// -> {approve, decline} or {reason}. Anything but numbers shown in this category is not an answer.
function readAnswer({ answer, numbers = "" }, shown) {
  if (answer === "all") return { approve: shown, decline: [] };
  if (answer === "decline") return { approve: [], decline: shown };
  const words = numbers.split(/[\s,]+/).filter((word) => word !== "");
  if (words.length === 0 || !words.every((word) => /^#?\d+$/.test(word))) return { reason: "invalid-numbers" };
  const approve = [...new Set(words.map((word) => Number(word.replace("#", ""))))];
  if (!approve.every((n) => shown.includes(n))) return { reason: "unknown-number" };
  return { approve, decline: shown.filter((n) => !approve.includes(n)) };
}

function decide(ctx) {
  const { token, category, answer } = ctx.options;
  if (!token) throw new UsageError("decide requires --token");
  if (!Object.hasOwn(CATEGORY_OPERATIONS, category || "")) throw new UsageError(`unknown --category: ${category}`);
  if (!["all", "some", "decline"].includes(answer)) throw new UsageError("--answer must be all, some or decline");
  const store = openStore(ctx);
  must(store.expire());

  const shown = Object.entries(store.state().presentations[ctx.session]?.candidates || {})
    .filter(([, row]) => row.category === category).map(([key]) => Number(key));
  const { reason, approve = [], decline = [] } = readAnswer(ctx.options, shown);
  // An unusable answer still settles the question of this screen, with nothing approved or declined.
  const out = must(store.decide({ token, category, approve, decline }));
  const rejected = out.ok ? reason : out.reason;
  if (rejected) print(`DECIDE-REJECTED: category=${category} reason=${rejected}`);
  for (const n of out.approved) print(`DECIDED: issue=${n} state=approved`);
  for (const n of out.declined) print(`DECIDED: issue=${n} state=declined`);
  for (const n of out.askAgain) print(`ASK-AGAIN: issue=${n}`);
  afterAnswer(ctx, store);
}

module.exports = { present, presentCandidates, decide };
