"use strict";
// pm-scan phase (#2942 S13): runs between wip-check and route-decision. Asks owner for the selected issues in
// one batched lookup (10 s bound), keeps the answer as the issue's first owner record, records an
// undecidable issue as an undelivered start notification, and blocks with multi-pm when two or more PMs own
// the issues (one notification per PM). Fail-open: any error lets the init continue.

const path = require("path");
const C = require(path.join(__dirname, "..", "..", "..", "..", "lib", "pm-notify", "common"));
const W = require(path.join(__dirname, "..", "..", "..", "..", "..", "hooks", "pm-session", "writer-common"));

const { keep, keepFor } = require(path.join(__dirname, "..", "..", "..", "..", "lib", "pm-notify", "record"));

const SCAN_BUDGET_MS = 10000;

// refsOf(state, unresolved?) -> the normalized refs; an issue whose repo cannot be resolved is pushed onto
// `unresolved` (as "#N") instead of vanishing.
function refsOf(state, unresolved) {
  const issues = Array.isArray(state && state.issues) ? state.issues : [];
  const map = (state && state.repo_map) || {};
  const refs = [];
  issues.forEach((n, i) => {
    try { refs.push(W.normalizeRef({ number: n, repo: map[i] || C.homeRepo() || undefined }, C.homeRepo())); } catch (_) {
      if (Array.isArray(unresolved)) unresolved.push(`#${n}`);
    }
  });
  return refs;
}

// ask(refs) -> [{ref, r}] from one batched owner lookup; a whole failure gives every ref its reason.
function ask(refs) {
  if (refs.length === 0) return [];
  const b = C.decidedOwnersOf(refs, SCAN_BUDGET_MS, C.scan.listPmFilesReport());
  return refs.map((ref, i) => ({ ref, r: b.ok ? b.answers[i] : { ok: false, reason: b.reason } }));
}

const severalOf = (r) => (r && r.ok === false && Array.isArray(r.several) && r.several.length > 0 ? r.several : null);

function pmScan(state, sid) {
  try {
    const unresolved = [];
    const refs = refsOf(state, unresolved);
    if ((refs.length === 0 && unresolved.length === 0) || !sid) return { done: false };
    const answers = ask(refs);
    const owners = [];
    // One entry per PM: by PM id, else (a PM with no PM id yet) by its session.
    const addOwner = (ow, ref) => {
      const key = ow && (ow.id || ow.session_id);
      if (key && !owners.some((o) => o.key === key)) owners.push({ key, id: ow.id, name: ow.name, ref });
    };
    for (const a of answers) {
      if (a.r.ok && a.r.owner) addOwner(a.r.owner, a.ref);
      for (const ow of severalOf(a.r) || []) addOwner(ow, a.ref);
    }
    const at = new Date().toISOString();
    try {
      C.updateNotes(sid, (notes, records) => {
        for (const issue of unresolved) keep(notes, "start", issue, sid, { result: "undelivered", reason: "repo-unresolved" });
        for (const a of answers) {
          if (severalOf(a.r)) continue;
          if (!a.r.ok) {
            keep(notes, "start", C.issueOf(a.ref), sid, { result: "undelivered", reason: a.r.reason });
            continue;
          }
          // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
          // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
          if (C.unmigratedOwner(a.r.owner)) {
            keep(notes, "start", C.issueOf(a.ref), sid, { result: "undelivered", reason: C.MIGRATION_PENDING });
            continue;
          }
          // --- END temporary: pm.tag → pm.id migration ---
          records[C.keyOf(a.ref)] = { pm_id: a.r.owner ? a.r.owner.id : null, at };
        }
        if (owners.length > 1) {
          for (const o of owners) {
            if (o.id) keepFor(notes, "multi-pm", C.issueOf(o.ref), sid, o.id);
            else keep(notes, "multi-pm", C.issueOf(o.ref), sid);
          }
        }
      });
    } catch (_) { /* fail-open: a lost notes write must not drop the multi-pm block */ }
    if (owners.length < 2) return { done: false };
    const names = owners.map((o) => o.name || o.id).join(", ");
    return {
      blocked: true,
      reason: "multi-pm",
      hint: `the selected issues are owned by more than one PM (${names}); ask the user to type /pm-remove and /pm-add in those PM sessions so one PM owns them all, then rerun /workflow-init`,
    };
  } catch (_) {
    return { done: false };
  }
}

// recordStart(state, sid): the start notification (write-context) for each issue whose owner record names a
// PM or is missing (pm-scan did not answer); an issue pm-scan found ownerless is skipped. Fail-open.
function recordStart(state, sid) {
  try {
    const refs = refsOf(state);
    if (refs.length === 0 || !sid) return;
    const { records } = C.readNotes(sid);
    const want = refs.filter((ref) => { const r = records[C.keyOf(ref)]; return !r || r.pm_id; });
    if (want.length === 0) return;
    C.updateNotes(sid, (notes) => {
      for (const ref of want) {
        const r = records[C.keyOf(ref)];
        if (r && r.pm_id) keepFor(notes, "start", C.issueOf(ref), sid, r.pm_id);
        else keep(notes, "start", C.issueOf(ref), sid);
      }
    });
  } catch (_) { /* fail-open: the init goes on without the notification */ }
}

module.exports = { pmScan, recordStart, refsOf };
