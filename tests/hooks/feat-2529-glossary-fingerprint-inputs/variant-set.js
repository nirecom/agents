"use strict";
// #3169: a check grant carries its approved variant set. runCli drives the set through the
// check-glossary-drift CLI and the GLOSSARY_ACCEPTED handler; runHandler checks how the handler
// fills the set and how a legacy grant (no `variants`) gets one. Step review_docs (docs/guide.md).

const F = require("../../lib/glossary-check-fixture");

const STEP = "review_docs";
const REL = F.TARGET[STEP];
const V1 = F.VARIANT;
// A capitalised hyphen token is still a variant (only a whole lower-case kebab token is excluded).
const V2 = "Workflow-Step";
const OTHER = "reviewscope";
const HANDLER_ORIGIN = "workflow-mark-glossary-accept";

const restage = (s, lines) => F.stageFile(s.repo, REL, `# Guide\n\n${lines.join("\n")}\n`);
const hitless = (s) => restage(s, ["Each workflow step is checked."]);
const rec = (s) => F.recordOf(s.sid, STEP);
const record = (s) => F.drift(s.sid, STEP, s.repo, true);
const accept = (s) => F.mark(s.sid, `echo "<<WORKFLOW_GLOSSARY_ACCEPTED: term=${F.TERM} step=${STEP} — user accepted this spelling>>"`, s.repo);
const grantOf = (r) => (r && Array.isArray(r.grants) ? r.grants : []).find((g) => g && g.norm === F.TERM && g.fingerprint === r.fingerprint);
const lapsedOf = (r) => (r && Array.isArray(r.expired_grants) ? r.expired_grants : [])
  .filter((e) => e && e.norm === F.TERM && e.fingerprint === r.fingerprint);
const variantsOf = (r) => (r && Array.isArray(r.findings) ? r.findings : []).filter((f) => f.norm === F.TERM).map((f) => f.variant);
const show = (s, d) => `exit=${d ? d.code : "-"} ${JSON.stringify(rec(s))}`;
const carried = (r) => !!grantOf(r) && lapsedOf(r).length === 0;
const lapsedWith = (r, cause) => !grantOf(r) && lapsedOf(r).some((e) => e.cause === cause);
const sorted = (a) => (Array.isArray(a) ? a.slice().sort() : a);

// A recorded review_docs session over `lines`; `grant` "handler" accepts through the sentinel.
function session(tag, lines, grant) {
  const s = F.setupStep(`vs-${tag}`, STEP, V1);
  restage(s, lines);
  const d = record(s);
  F.check(`${tag} precondition: --record wrote the finding(s)`, variantsOf(rec(s)).length > 0, show(s, d));
  if (grant === "handler") {
    const m = accept(s);
    F.check(`${tag} precondition: the handler granted the finding`, !!grantOf(rec(s)), `${m.out}${m.err} ${show(s)}`);
  }
  return s;
}
const step = (s, label, lines, extra) => {
  if (lines) restage(s, lines);
  if (extra) extra(s.repo);
  const d = record(s);
  return { d, r: rec(s), label };
};

// G5: CLI + handler flows.
function reappears() {
  const s = session("reappear", [`Each ${V1} is checked.`], "handler");
  const h = step(s, "hit-less", ["Each workflow step is checked."]);
  F.check("#3169 CLI precondition: a hit-less re-record carries the grant", carried(h.r) && variantsOf(h.r).length === 0, show(s, h.d));
  const back = step(s, "back", [`Each ${V1} is checked again.`]);
  F.check("#3169 CLI: the approved variant reappears after a hit-less record: still granted", carried(back.r), show(s, back.d));
  const again = step(s, "again");
  F.check("#3169 CLI: re-running --record is idempotent (grants and expired_grants unchanged)",
    !!again.r && !!back.r && again.r.fingerprint === back.r.fingerprint &&
    JSON.stringify(again.r.grants) === JSON.stringify(back.r.grants) &&
    JSON.stringify(again.r.expired_grants || []) === JSON.stringify(back.r.expired_grants || []), show(s, again.d));
}

function newVariant() {
  const s = session("new-variant", [`Each ${V1} is checked.`], "handler");
  const n = step(s, "new", [`Each ${V1} is checked.`, `A ${V2} appears.`]);
  F.check("#3169 CLI: a variant outside the approved set lapses the grant with cause variants", lapsedWith(n.r, "variants"), show(s, n.d));
}

function artifactAndGlossary() {
  const R = F.mod("hooks/workflow-state/glossary-check/record.js");
  if (!R) return;
  const outlook = (s) => R.evaluateGlossaryCheck(s.sid, STEP, F.readState(s.sid), { repoDir: s.repo });
  const a = session("ag-same", [`Each ${V1} is checked.`], "handler");
  restage(a, [`Each ${V1} is checked twice.`]);
  F.touchGlossary(a.repo);
  const va = outlook(a);
  F.check("#3169 CLI: artifact + glossary (same term fields): the stale outlook says carry possible",
    !!va && va.code === "glossary-check-stale" && !!va.detail && va.detail.carry === "possible", JSON.stringify(va));
  const ra = step(a, "ag-same");
  F.check("#3169 CLI: artifact + glossary with the same term fields: the grant carries", carried(ra.r), show(a, ra.d));
  const b = session("ag-moved", [`Each ${V1} is checked.`], "handler");
  restage(b, [`Each ${V1} is checked twice.`]);
  F.touchGlossaryMatch(b.repo);
  const vb = outlook(b);
  F.check("#3169 CLI: artifact + glossary (moved term fields): the stale outlook says carry none",
    !!vb && vb.code === "glossary-check-stale" && !!vb.detail && vb.detail.carry === "none", JSON.stringify(vb));
  const rb = step(b, "ag-moved");
  F.check("#3169 CLI: artifact + glossary with moved term fields: the grant lapses with cause fields", lapsedWith(rb.r, "fields"), show(b, rb.d));
  const c = session("ag-new-variant", [`Each ${V1} is checked.`], "handler");
  restage(c, [`Each ${V1} is checked.`, `A ${V2} appears.`]);
  F.touchGlossary(c.repo);
  const rc = step(c, "ag-new-variant");
  // `changed` names both inputs, so the lapse comes from the guarded (glossary + artifact) path.
  const both = lapsedOf(rc.r).some((e) => e.cause === "variants" &&
    Array.isArray(e.changed) && e.changed.includes("artifact") && e.changed.includes("glossary"));
  F.check("#3169 CLI: artifact + glossary (same term fields) with a variant outside the approved set: the grant lapses with cause variants",
    lapsedWith(rc.r, "variants") && both, show(c, rc.d));
}

// G6: what the handler writes, and the legacy restore.
function handlerSet() {
  const lines = [`Each ${V1} is checked.`, `Again ${V1} here.`, `A ${V2} line.`, `The ${OTHER} differs.`];
  const a = session("set-a", lines, "handler");
  const b = session("set-b", lines.slice().reverse(), "handler");
  const ga = grantOf(rec(a));
  const gb = grantOf(rec(b));
  F.check("#3169 handler: the grant records its norm's open variants only, without duplicates",
    !!ga && Array.isArray(ga.variants) && JSON.stringify(sorted(ga.variants)) === JSON.stringify([V2, V1].sort()), show(a));
  F.check("#3169 handler: the recorded set does not depend on the finding order",
    !!ga && !!gb && Array.isArray(ga.variants) && Array.isArray(gb.variants) &&
    JSON.stringify(sorted(ga.variants)) === JSON.stringify(sorted(gb.variants)), `${show(a)} vs ${show(b)}`);
}

// A legacy grant (no variants) on the current record, written as `origin`.
function legacyGrant(s, origin) {
  const r = rec(s);
  const value = Object.assign({}, r, { grants: [{ norm: F.TERM, fingerprint: r.fingerprint, reason: "legacy grant" }] });
  F.appendRaw(s.sid, [{ kind: "step_annotation", step: STEP, key: "glossary_check", value, provenance: "declared", origin }]);
}

function legacyRestore() {
  const s = session("legacy-event", [`Each ${V1} is checked.`]);
  legacyGrant(s, HANDLER_ORIGIN);
  const h = step(s, "hit-less", ["Each workflow step is checked."]);
  F.check("#3169 legacy precondition: the hit-less re-record carries the legacy grant", carried(h.r), show(s, h.d));
  const back = step(s, "back", [`Each ${V1} is checked again.`]);
  F.check("#3169 legacy: the set restored from the handler event keeps the grant when the variant reappears", carried(back.r), show(s, back.d));
  const g = session("legacy-event-grown", [`Each ${V1} is checked.`]);
  legacyGrant(g, HANDLER_ORIGIN);
  step(g, "hit-less", ["Each workflow step is checked."]);
  const grown = step(g, "grown", [`A ${V2} appears.`]);
  F.check("#3169 legacy: a variant outside the restored set lapses with cause variants", lapsedWith(grown.r, "variants"), show(g, grown.d));
}

// Two legacy handler events with disjoint findings ({V1}, then {V2}), then a hit-less record.
function twoLegacyEvents(tag) {
  const s = session(tag, [`Each ${V1} is checked.`]);
  legacyGrant(s, HANDLER_ORIGIN);
  const moved = step(s, "moved", [`A ${V2} appears.`]);
  F.check(`${tag} precondition: V2 outside the first event's set lapses the first legacy grant`,
    lapsedWith(moved.r, "variants") && JSON.stringify(variantsOf(moved.r)) === JSON.stringify([V2]), show(s, moved.d));
  legacyGrant(s, HANDLER_ORIGIN);
  F.check(`${tag} precondition: the second legacy grant is on the record`, !!grantOf(rec(s)), show(s));
  const h = step(s, "hit-less", ["Each workflow step is checked."]);
  F.check(`${tag} precondition: the hit-less re-record carries the second legacy grant`,
    carried(h.r) && variantsOf(h.r).length === 0, show(s, h.d));
  return s;
}

// The set comes from the latest handler event only: neither the first event nor the union of both.
function legacyLatestEvent() {
  const a = twoLegacyEvents("legacy-latest-v2");
  const v2 = step(a, "v2-back", [`A ${V2} appears again.`]);
  F.check("#3169 legacy: the latest handler event's variant reappears: still granted (not the first event's set)", carried(v2.r), show(a, v2.d));
  const b = twoLegacyEvents("legacy-latest-v1");
  const v1 = step(b, "v1-back", [`Each ${V1} is checked again.`]);
  F.check("#3169 legacy: only the first event's variant reappears: lapses with cause variants (not the union)",
    lapsedWith(v1.r, "variants"), show(b, v1.d));
}

function legacyFallback() {
  const s = session("legacy-prev", [`Each ${V1} is checked.`]);
  F.grantFindings(s.sid, STEP);
  const kept = step(s, "kept", [`Each ${V1} is checked twice.`]);
  F.check("#3169 fallback: with no handler event the previous findings are the set (same variant carries)", carried(kept.r), show(s, kept.d));
  const grown = step(s, "grown", [`Each ${V1} is checked twice.`, `A ${V2} appears.`]);
  F.check("#3169 fallback: a variant outside the previous findings lapses with cause variants", lapsedWith(grown.r, "variants"), show(s, grown.d));
  const e = session("legacy-empty", [`Each ${V1} is checked.`]);
  hitless(e);
  record(e);
  legacyGrant(e, "test-fixture");
  const r = step(e, "empty", [`Each ${V1} is checked.`]);
  F.check("#3169 fallback: no handler event and empty previous findings: the grant lapses with cause variants",
    lapsedWith(r.r, "variants"), show(e, r.d));
}

function legacyOutlook() {
  const R = F.mod("hooks/workflow-state/glossary-check/record.js");
  if (!R) return;
  const s = session("legacy-outlook", [`Each ${V1} is checked.`]);
  legacyGrant(s, HANDLER_ORIGIN);
  restage(s, [`Each ${V1} is checked twice.`]);
  F.touchGlossary(s.repo);
  const v = R.evaluateGlossaryCheck(s.sid, STEP, F.readState(s.sid), { repoDir: s.repo });
  const r = step(s, "outlook");
  F.check("#3169 legacy: the stale outlook and the re-record agree (carry possible, grant carried)",
    !!v && !!v.detail && v.detail.carry === "possible" && carried(r.r), `${JSON.stringify(v && v.detail)} ${show(s, r.d)}`);
}

function runCli() {
  reappears();
  newVariant();
  artifactAndGlossary();
}
function runHandler() {
  handlerSet();
  legacyRestore();
  legacyLatestEvent();
  legacyFallback();
  legacyOutlook();
}

module.exports = { runCli, runHandler };
