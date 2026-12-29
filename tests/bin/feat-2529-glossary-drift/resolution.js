"use strict";
// T5-3 part of tests/bin/feat-2529-glossary-drift-findings.js (#2529). Holds no case markers;
// the entrypoint wraps run() in one.
// A finding is resolved by fixing the artifact: an approved glossary or intent row of the correct
// spelling leaves it open, the grants a state written before #3314 may still hold resolve
// nothing, and the record shape has no "resolved" field.

const RECORD_KEYS = ["findings", "fingerprint", "inputs", "step", "term_fields", "v"];
const INPUT_KEYS = ["artifact", "glossary", "intent_rows", "rules"];
const FINDING_KEYS = ["class", "norm", "source", "term", "variant", "where"];
const keys = (o) => Object.keys(o || {}).sort().join(",");
// #3169: a whole lower-case kebab token is excluded, so the scanned variant carries a capital.
const VARIANT = "Glossary-Drift";
const plan = (extra) => `# Outline\n\n## Approach\n\nMid-line the ${VARIANT} appears.\n${extra || ""}`;

function shape(F, rec) {
  F.check("T5-3 record: holds v/step/fingerprint/inputs/findings/term_fields and no resolved field",
    !!rec && RECORD_KEYS.every((k) => k in rec) && !("resolved" in rec), keys(rec));
  if (!rec) return;
  F.check("T5-3 record: v=1, step=outline, fingerprint is a non-empty string",
    rec.v === 1 && rec.step === "outline" && typeof rec.fingerprint === "string" && rec.fingerprint !== "", JSON.stringify(rec));
  F.check("T5-3 record: inputs has exactly artifact/glossary/intent_rows/rules", keys(rec.inputs) === INPUT_KEYS.join(","), keys(rec.inputs));
  const fs = Array.isArray(rec.findings) ? rec.findings : [];
  F.check("T5-3 record: one finding for the variant", fs.length === 1, JSON.stringify(rec.findings));
  F.check("T5-3 record: every finding has exactly source/class/term/norm/variant/where (no resolved field)",
    fs.length > 0 && fs.every((f) => keys(f) === FINDING_KEYS.join(",")), JSON.stringify(fs));
  F.check("T5-3 record: finding is deterministic/spelling for Glossary-Drift -> glossary drift",
    fs.length > 0 && fs[0].source === "deterministic" && fs[0].class === "spelling" &&
    fs[0].variant === VARIANT && fs[0].term === F.TERM, JSON.stringify(fs));
}

function run(F) {
  const repo = F.mkRepo("res");
  const sid = F.newSid("res");
  // The term is in the user glossary file and in the approved intent glossary rows.
  F.writeIntent(sid);
  F.writePlan(sid, "outline", plan());
  F.seedAt(sid, "outline", repo);

  const r1 = F.drift(sid, "outline", repo, false);
  F.check("T5-3 term in both glossaries: the variant is still DRIFT and exit 1",
    F.reached(r1) && r1.code === 1 && F.driftLines(r1.all).length === 1, `code=${r1.code} ${r1.all}`);
  F.check("T5-3 without --record: no glossary_check is written", F.reached(r1) && F.recordOf(sid, "outline") === null,
    JSON.stringify(F.recordOf(sid, "outline")));

  const r2 = F.drift(sid, "outline", repo, true);
  F.check("T5-3 --record with an open finding exits 1", F.reached(r2) && r2.code === 1, `code=${r2.code} ${r2.all}`);
  const rec = F.recordOf(sid, "outline");
  shape(F, rec);
  const norm = rec && rec.findings && rec.findings[0] ? rec.findings[0].norm : F.TERM;
  const fp = rec ? rec.fingerprint : "absent";

  // The grant fields of an older state, bound to the record's own fingerprint: no error, no pass.
  F.inject(sid, "outline", "glossary_check", Object.assign({}, rec, {
    grants: [{ norm, fingerprint: fp, reason: "user accepted" }],
    ledger_grants: [{ norm, discrim: "d9", reason: "user accepted" }],
    expired_grants: [{ norm, cause: "fields", fingerprint: fp }],
  }));
  const R = F.mod("hooks/workflow-state/glossary-check/record.js");
  const v = R && R.evaluateGlossaryCheck(sid, "outline", F.readState(sid), { repoDir: repo });
  F.check("T5-3 an older state's grants: the evaluation still reports the finding unresolved",
    !!v && v.ok === false && v.code === "glossary-findings-unresolved", JSON.stringify(v));
  const r3 = F.drift(sid, "outline", repo, true);
  F.check("T5-3 an older state's grants: --record still exits 1 with DRIFT",
    F.reached(r3) && r3.code === 1 && F.driftLines(r3.all).length === 1, `code=${r3.code} ${r3.all}`);

  // An artifact change that leaves the variant: a new fingerprint, the finding still open.
  F.writePlan(sid, "outline", plan("\nOne more sentence with the Glossary Drift.\n"));
  const r5 = F.drift(sid, "outline", repo, true);
  const rec5 = F.recordOf(sid, "outline");
  F.check("T5-3 artifact changed, variant kept: exit 1 with the same DRIFT again",
    F.reached(r5) && r5.code === 1 && F.driftLines(r5.all).some((d) => d.variant === VARIANT), `code=${r5.code} ${r5.all}`);
  F.check("T5-3 artifact changed, variant kept: new fingerprint, finding open",
    !!rec5 && rec5.fingerprint !== fp && Array.isArray(rec5.findings) && rec5.findings.some((f) => f.norm === norm), JSON.stringify(rec5));

  // Fixing the artifact resolves it.
  F.writePlan(sid, "outline", "# Outline\n\n## Approach\n\nMid-line the glossary drift appears.\n");
  const r6 = F.drift(sid, "outline", repo, true);
  const rec6 = F.recordOf(sid, "outline");
  F.check("T5-3 variant removed: --record exits 0 with no DRIFT and no findings",
    F.reached(r6) && r6.code === 0 && F.driftLines(r6.all).length === 0 && !!rec6 && Array.isArray(rec6.findings) &&
    rec6.findings.length === 0, `code=${r6.code} ${r6.all} ${JSON.stringify(rec6)}`);
}

module.exports = { run };
