"use strict";
// #2962 the glossary-only staleness at evaluate time: a record is stale over a glossary-only change
// only when the rescan finds a different finding set, or a matching field (`Identifier` /
// `Short forms` / heading) of a found term moved. A current record that holds a finding evaluates
// as glossary-findings-unresolved, never as stale.

const path = require("node:path");
const { spawnSync } = require("node:child_process");

const RECORD = "hooks/workflow-state/glossary-check/record.js";
const SCAN = "bin/lib/glossary-drift/scan.js";
const STEP = "review_security";
const SRC = "src/a.js";
// #3169: a whole lower-case kebab token is excluded, so the scanned variant carries a capital.
const VARIANT = "Glossary-Drift";
const BODY = `"use strict";\n// a mid-line ${VARIANT} comment\nmodule.exports = 1;\n`;
const INTERNAL = "docs/glossary/internal.md";

// A review_security step recorded over `body`, with the TERM finding open.
function recorded(F, tag, body) {
  const repo = F.mkRepo(tag);
  const sid = F.newSid(tag);
  F.writeIntent(sid);
  F.stageFile(repo, SRC, body || BODY);
  F.seedAt(sid, STEP, repo);
  const r = F.drift(sid, STEP, repo, true);
  F.check(`${tag} precondition: --record exits 1 with a finding`, F.reached(r) && r.code === 1, `code=${r.code} ${r.all}`);
  const s = { repo, sid, rec: F.recordOf(sid, STEP) };
  const v = evaluate(F, s);
  F.check(`${tag} precondition: the fresh record is current with its finding open`, open(v), JSON.stringify(v));
  return s;
}

function evaluate(F, s) {
  const R = F.mod(RECORD);
  return R ? R.evaluateGlossaryCheck(s.sid, STEP, F.readState(s.sid), { repoDir: s.repo }) : null;
}
const passes = (v) => !!v && v.ok === true;
const open = (v) => !!v && v.ok === false && v.code === "glossary-findings-unresolved";
const staleWith = (v, term) => !!v && v.ok === false && v.code === "glossary-check-stale" &&
  (!term || (Array.isArray(v.detail && v.detail.terms) && v.detail.terms.includes(term)));
const addEntry = (F, repo, term) =>
  F.writeFile(repo, INTERNAL, `${F.GLOSSARY_FILES[INTERNAL]}\n${F.entry(term, "A fixture entry.")}`);

function recordsTermFields(F) {
  const s = recorded(F, "fields-rec");
  F.check("--record writes term_fields with the finding's norm (#2962)",
    !!s.rec && !!s.rec.term_fields && typeof s.rec.term_fields[F.TERM] === "string", JSON.stringify(s.rec));
}

function definitionOnly(F) {
  const s = recorded(F, "fields-def");
  F.touchDefinition(s.repo);
  const v = evaluate(F, s);
  F.check("a glossary Definition-only change: the record stays current (#2962)", open(v), JSON.stringify(v));
}

function matchingField(F) {
  const s = recorded(F, "fields-match");
  F.touchMatch(s.repo);
  const v = evaluate(F, s);
  F.check("a glossary matching-field change: the record is stale and detail.terms names the term", staleWith(v, F.TERM), JSON.stringify(v));
  const rec = String(v && v.detail && v.detail.recovery);
  F.check("a glossary matching-field change: the recovery text names the term", rec.includes(F.TERM), rec);
  F.check("a glossary matching-field change: the recovery text holds no single quote", !rec.includes("'"), rec);
}

// (a) an added entry the artifact never spells.
function unrelatedEntry(F) {
  const s = recorded(F, "fields-unrel");
  addEntry(F, s.repo, "zebra crossing");
  const v = evaluate(F, s);
  F.check("(a) an added unrelated glossary entry: the record stays current", open(v), JSON.stringify(v));
}

// (b) an added entry the artifact spells apart: a new finding on rescan.
function driftingEntry(F) {
  const s = recorded(F, "fields-new", `"use strict";\n// ${VARIANT} and Release-Gate\nmodule.exports = 1;\n`);
  addEntry(F, s.repo, "release gate");
  const v = evaluate(F, s);
  F.check("(b) an added entry the artifact spells apart: the record is stale and detail.terms names it",
    staleWith(v, "release gate"), JSON.stringify(v));
}

// (c) artifact and glossary change together: stale at evaluate; the re-record is current again.
function withArtifact(F) {
  const s = recorded(F, "fields-both");
  F.touchDefinition(s.repo);
  F.stageFile(s.repo, SRC, `${BODY}module.exports.b = 2;\n`);
  const v = evaluate(F, s);
  F.check("(c) artifact and glossary both change: the record is stale",
    !!v && v.ok === false && v.code === "glossary-check-stale" &&
    v.detail.changed.includes("artifact") && v.detail.changed.includes("glossary"), JSON.stringify(v));
  const r = F.drift(s.sid, STEP, s.repo, true);
  const after = evaluate(F, s);
  F.check("(c) artifact and glossary both change: the re-record exits 1 and is current with the finding open",
    r.code === 1 && open(after), `${r.code} ${JSON.stringify(after)}`);
}

// (d) a record written before #2962 (no term_fields) is stale over any glossary change.
function oldRecord(F) {
  const s = recorded(F, "fields-old");
  const old = Object.assign({}, s.rec);
  delete old.term_fields;
  F.inject(s.sid, STEP, "glossary_check", old);
  F.touchDefinition(s.repo);
  const v = evaluate(F, s);
  F.check("(d) a record without term_fields: a glossary Definition-only change stales it",
    !!v && v.ok === false && v.code === "glossary-check-stale", JSON.stringify(v));
}

// (e) the rescan throws: glossary-fingerprint-unavailable with error rescan-failed. The scan is
// patched in a child process so this process keeps the real module.
function rescanFails(F) {
  const s = recorded(F, "fields-fail");
  F.touchDefinition(s.repo);
  const code = [
    `const S = require(${JSON.stringify(path.join(F.ROOT, SCAN))});`,
    "S.scanStageInputs = () => { throw new Error('fixture rescan failure'); };",
    `const R = require(${JSON.stringify(path.join(F.ROOT, RECORD))});`,
    `const W = require(${JSON.stringify(path.join(F.ROOT, "hooks/workflow-state"))});`,
    `const sid = ${JSON.stringify(s.sid)};`,
    `const v = R.evaluateGlossaryCheck(sid, ${JSON.stringify(STEP)}, W.readState(sid), { repoDir: ${JSON.stringify(s.repo)} });`,
    "process.stdout.write(JSON.stringify(v));",
  ].join("\n");
  const env = Object.assign({}, process.env);
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, ["-e", code], { cwd: s.repo, encoding: "utf8", timeout: 60000, env });
  let v = null;
  try { v = JSON.parse(r.stdout); } catch (e) { v = null; }
  F.check("(e) a failing rescan: glossary-fingerprint-unavailable with error rescan-failed",
    !!v && v.ok === false && v.code === "glossary-fingerprint-unavailable" && v.detail && v.detail.error === "rescan-failed",
    `${r.status} ${r.stdout} ${r.stderr}`);
}

// A review_security step recorded over an artifact with no finding (a clean record).
function clean(F, tag) {
  const repo = F.mkRepo(tag);
  const sid = F.newSid(tag);
  F.writeIntent(sid);
  F.stageFile(repo, SRC, "\"use strict\";\nmodule.exports = 1;\n");
  F.seedAt(sid, STEP, repo);
  const r = F.drift(sid, STEP, repo, true);
  const rec = F.recordOf(sid, STEP);
  F.check(`${tag} precondition: --record exits 0 with no finding`,
    F.reached(r) && r.code === 0 && !!rec && (rec.findings || []).length === 0, `code=${r.code} ${JSON.stringify(rec)} ${r.all}`);
  return { repo, sid, rec };
}

// #2962: a clean record stays current over a glossary-only change that moves no finding.
function cleanRecord(F) {
  const t = clean(F, "fields-clean-tf");
  F.check("a clean record also writes term_fields as an empty map (#2962)",
    !!t.rec && !!t.rec.term_fields && typeof t.rec.term_fields === "object" && Object.keys(t.rec.term_fields).length === 0,
    JSON.stringify(t.rec));
  const d = clean(F, "fields-clean-def");
  F.touchDefinition(d.repo);
  const dv = evaluate(F, d);
  F.check("a clean record, then a glossary Definition-only change: the record stays current (#2962)", passes(dv), JSON.stringify(dv));
  const u = clean(F, "fields-clean-unrel");
  addEntry(F, u.repo, "zebra crossing");
  const uv = evaluate(F, u);
  F.check("a clean record, then an added unrelated glossary entry: the record stays current (#2962)", passes(uv), JSON.stringify(uv));
}

// #2962: a glossary-only change that makes the finding vanish (the variant is declared as the
// term's Identifier): stale at evaluate naming the term, and the re-record holds no finding.
function vanishingFinding(F) {
  const s = recorded(F, "fields-vanish");
  F.writeFile(s.repo, "docs/glossary/user.md", F.GLOSSARY_FILES["docs/glossary/user.md"]
    .replace("the glossary term.\n", `the glossary term.\n- **Identifier**: \`${VARIANT}\`\n`));
  const v = evaluate(F, s);
  F.check("a glossary-only change that removes the finding: the record is stale and detail.terms names the term",
    staleWith(v, F.TERM) && JSON.stringify(v.detail.changed) === "[\"glossary\"]", JSON.stringify(v));
  const r = F.drift(s.sid, STEP, s.repo, true);
  const rec = F.recordOf(s.sid, STEP) || {};
  F.check("a glossary-only change that removes the finding: the re-record exits 0 and holds no finding",
    r.code === 0 && Array.isArray(rec.findings) && rec.findings.length === 0, `${r.code} ${JSON.stringify(rec)} ${r.all}`);
  const after = evaluate(F, s);
  F.check("a glossary-only change that removes the finding: the re-recorded step evaluates current", passes(after), JSON.stringify(after));
}

function run(F) {
  recordsTermFields(F);
  definitionOnly(F);
  matchingField(F);
  unrelatedEntry(F);
  driftingEntry(F);
  withArtifact(F);
  oldRecord(F);
  rescanFails(F);
}

module.exports = { run, cleanRecord, vanishingFinding };
