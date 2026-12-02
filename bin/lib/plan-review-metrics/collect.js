"use strict";
// bin/lib/plan-review-metrics/collect.js — the per-item counts of bin/plan-review-metrics (#3077 S14).
// Every input is read only; a session whose input is absent counts as no record for that item.

const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..", "..", "..");
const { resolvePlanArtifactOwner } = require(path.join(ROOT, "hooks", "workflow-state", "plan-artifact-owner.js"));
const CD = require(path.join(ROOT, "hooks", "workflow-state", "state-io", "control-dir.js"));
const { getWorkflowPlansDir } = require(path.join(ROOT, "hooks", "lib", "workflow-plans-dir"));
const { decisionLogPath } = require(path.join(ROOT, "hooks", "lib", "jev", "decision-record.js"));
const { detailForm } = require(path.join(ROOT, "hooks", "lib", "jev", "two-stage", "detail-form.js"));
const { CONDITION_SCHEMAS } = require(path.join(ROOT, "hooks", "workflow-state", "skip-signal-resolver", "condition-schemas"));
const { readLog } = require(path.join(ROOT, "bin", "lib", "jev-report-aggregate.js"));

const UPSTREAM_FILES = ["outline-plan-upstream-decisions.tsv", "detail-plan-upstream-decisions.tsv"];
// The intent sections a rejection may cite; the last one is the completion-criteria heading (kanryou jouken).
const KANRYOU_JOUKEN = String.fromCharCode(0x5b8c, 0x4e86, 0x6761, 0x4ef6);
const INTENT_SECTIONS = new RegExp(`Scope|Non-goals|Constraints|Accepted Tradeoffs|${KANRYOU_JOUKEN}`);

function readText(p) {
  try { return fs.readFileSync(p, "utf8"); } catch (_e) { return null; }
}

// The bullets of one `## <heading>` section, or null when the section is absent.
function sectionBullets(text, heading) {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => l.trim() === `## ${heading}`);
  if (at < 0) return null;
  const out = [];
  for (const l of lines.slice(at + 1)) {
    if (/^## /.test(l)) break;
    if (/^\s*[-*] /.test(l)) out.push(l);
  }
  return out;
}

function alternatives(sid) {
  let p;
  try { p = resolvePlanArtifactOwner(sid, "outline", undefined, { plansDir: getWorkflowPlansDir() }).path; } catch (_e) { return null; }
  const text = p ? readText(p) : null;
  const bullets = text === null ? null : sectionBullets(text, "Considered alternatives (rejected)");
  if (!bullets) return null;
  const citing = bullets.filter((b) => /\bintent\b/i.test(b) && INTENT_SECTIONS.test(b)).length;
  return { num: citing, den: bullets.length };
}

// Asked rows (auto-a excluded) and the (cycle, ID) pairs asked twice or more, per file.
function upstream(sid) {
  let dir;
  try { dir = CD.sessionControlDir(sid, { forWrite: false }); } catch (_e) { return null; }
  if (!dir) return null;
  let seen = false;
  let rows = 0;
  let reasks = 0;
  for (const name of UPSTREAM_FILES) {
    const text = readText(path.join(dir, name));
    if (text === null) continue;
    seen = true;
    const pairs = new Map();
    for (const line of text.split(/\r?\n/)) {
      const f = line.split("\t");
      if (f.length < 4 || f.includes("auto-a")) continue;
      rows++;
      const key = `${f[0]}\t${f[1]}`;
      pairs.set(key, (pairs.get(key) || 0) + 1);
    }
    for (const n of pairs.values()) if (n >= 2) reasks++;
  }
  return seen ? { rows, reasks } : null;
}

// The `C<n>. ` concerns between the codex-output markers of the detail stage's round-1 raw:
// its RAW_FILE name has no stage infix, unlike the outline's (skills/_shared/codex-review-loop/exit-codes.md).
function roundOne(sid) {
  const text = readText(path.join(getWorkflowPlansDir(), `${sid}-codex-round-1-raw.md`));
  if (text === null) return null;
  let inside = false;
  const r = { total: 0, copy: 0, tagged: 0, unknown: 0 };
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("<!-- begin-codex-output")) { inside = true; continue; }
    if (line.startsWith("<!-- end-codex-output -->")) { inside = false; continue; }
    if (!inside || !/^C\d+\. /.test(line)) continue;
    r.total++;
    if (line.includes("cat:copy")) r.copy++;
    if (line.includes("[upstream-inconsistency ")) r.tagged++;
    if (!line.includes("cat:")) r.unknown++;
  }
  return r;
}

// The last detail-skip decision record (by ts) of each session in sids.
function lastDetailSkip(sids) {
  const last = new Map();
  for (const rec of readLog(decisionLogPath()).records) {
    if (rec.point !== "detail-skip" || !sids.has(rec.session_id)) continue;
    if (!rec.final || typeof rec.final.conditions !== "object" || rec.final.conditions === null) continue;
    const prev = last.get(rec.session_id);
    if (!prev || String(rec.ts) >= String(prev.ts)) last.set(rec.session_id, rec);
  }
  return last;
}

function median(xs) {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function netStats(xs, missing) {
  return { sum: xs.reduce((a, b) => a + b, 0), median: median(xs), missing };
}

// collect(sessions [{sid, net: {outline, detail}}]) -> the aggregated items.
function collect(sessions) {
  const sum = (a, b) => ({ num: a.num + b.num, den: a.den + b.den });
  const m = {
    sessions: sessions.length,
    alternatives: { num: 0, den: 0, missing: 0 },
    upstream: { rows: 0, reasks: 0, missing: 0 },
    round1: { total: 0, copy: 0, tagged: 0, unknown: 0, missing: 0 },
  };
  for (const s of sessions) {
    const a = alternatives(s.sid);
    if (a) Object.assign(m.alternatives, sum(m.alternatives, a)); else m.alternatives.missing++;
    const u = upstream(s.sid);
    if (u) { m.upstream.rows += u.rows; m.upstream.reasks += u.reasks; } else m.upstream.missing++;
    const r = roundOne(s.sid);
    if (r) for (const k of ["total", "copy", "tagged", "unknown"]) m.round1[k] += r[k]; else m.round1.missing++;
  }
  const net = (label) => {
    const xs = sessions.filter((s) => typeof s.net[label] === "number").map((s) => s.net[label]);
    return netStats(xs, sessions.length - xs.length);
  };
  m.outlineNet = net("outline");
  m.detailNet = net("detail");
  const last = lastDetailSkip(new Set(sessions.map((s) => s.sid)));
  const keys = CONDITION_SCHEMAS.detail;
  m.skip = { falseKeys: Object.fromEntries(keys.map((k) => [k, 0])), forms: { skip: 0, light: 0, full: 0 }, missing: 0 };
  const lightNets = [];
  for (const s of sessions) {
    const rec = last.get(s.sid);
    if (!rec) { m.skip.missing++; continue; }
    for (const k of keys) if (rec.final.conditions[k] === false) m.skip.falseKeys[k]++;
    const form = detailForm(rec.final.conditions);
    m.skip.forms[form]++;
    if (form === "light" && typeof s.net.detail === "number") lightNets.push(s.net.detail);
  }
  m.light = Object.assign({ sessions: m.skip.forms.light }, netStats(lightNets, m.skip.missing));
  return m;
}

module.exports = { collect, median };
