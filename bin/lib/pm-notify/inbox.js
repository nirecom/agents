"use strict";
// `bin/pm-notify inbox --pm` (#2942, #3205): the PM side of the notification layer, run under the PM lock after
// every PM command and at PM session start. Advisory and fail-open within one budget (default 2000 ms):
//   1. the own mailbox <PM id>.jsonl: ids already in seen_notifications are dropped, the rest is shown, remembered
//      (last SEEN_NOTIFICATIONS_MAX) and removed;
//   2. unassigned.jsonl: own entries are taken and shown, ownerless ones dropped, the rest left and counted;
//   3. meta_children: a child gone from its meta parent's sub-issues is shown as a detach once per issue.
// runInbox(sid, {budgetMs?, origin?, spawnSync?, notices?, fullSummary?}) -> the text to show ("" when there is
// nothing); notices false leaves pm.pml2_notices unread; summaries are shortened, for the byte limit of a hook,
// unless fullSummary (the CLI). Steps 2-3 read the forge only when the home origin (opts.origin when given, else
// the cwd's) is GitHub; otherwise unassigned.jsonl is left as is and no gh call is made.

const C = require("./common");
const box = require("./mailbox");
const { batchedGraphql, refKey } = require("../forge-issue-links");
const { forgeKindOf } = require("../forge-kind");
const { withPmLock, PmLockBusy, PM_LOCK_WAIT_MS } = require("../../../hooks/pm-session/pm-lock");

const DEFAULT_BUDGET_MS = 2000;
const P = "[pm-inbox]";
const CHILDREN = "number subIssues(first:50){nodes{number repository{nameWithOwner}} pageInfo{hasNextPage}}";

const { isPml2Entry, lineOfPml2 } = require("./pml2-notices");

const ENTRY_SUMMARY_BYTES = 400;
const INBOX_SUMMARY_BYTES = 1200;

// linesOf(e) -> the output lines of an entry: the message a direct send carries, its first line after who sent it.
function linesOf(e) {
  if (isPml2Entry(e)) return [lineOfPml2(e, C.homeRepo)];
  const [first, ...rest] = C.messageLines(e);
  return [`${P} from=${e.from_session || "-"} at=${e.at || "-"}${e.reason ? ` (${e.reason})` : ""} ${first}`, ...rest.map((l) => `${P} ${l}`)];
}

// summaryShortener() -> fn(e): e with its summary cut to what is left of the per-entry and whole-inbox bytes, and a
// line that names the command for the rest.
function summaryShortener() {
  let left = INBOX_SUMMARY_BYTES;
  return (e) => {
    if (isPml2Entry(e) || typeof e.summary !== "string") return e;
    const max = Math.min(ENTRY_SUMMARY_BYTES, left);
    const lines = [];
    let used = 0;
    for (const line of e.summary.split("\n").filter(Boolean)) {
      let cut = "";
      used += Buffer.byteLength(`${P} \n`);
      for (const ch of line) {
        if (used + Buffer.byteLength(ch) > max) break;
        cut += ch;
        used += Buffer.byteLength(ch);
      }
      if (cut) lines.push(cut);
      if (cut !== line) {
        const pr = C.prOf(e);
        // lang-check: ignore -- the Japanese below is notification text.
        lines.push(`… 続きは pm-notify next-tasks --session ${e.from_session || "-"}${pr ? ` --pr ${C.prText(pr)}` : ""}`);
        break;
      }
    }
    left -= Math.min(used, left);
    return Object.assign({}, e, { summary: lines.join("\n") });
  };
}

const lc = (s) => String(s).toLowerCase();

// takeOwn and takeUnassigned only collect: they push a mailbox rewrite onto `after`, run once seen_notifications
// is saved, so a crash in between shows a note twice (dropped by id) and never loses one.
function takeOwn(id, seen, shown, lines, after, fit) {
  const entries = box.readBox(id);
  if (entries.length === 0) return;
  for (const e of entries) {
    if (!e || typeof e.id !== "string" || seen.has(e.id)) continue;
    seen.add(e.id);
    shown.add(lc(e.issue));
    lines.push(...linesOf(fit(e)));
  }
  // A PM level entry stays in the box, already seen, as the PML2's log of other PMs' changes; it leaves with its id
  // from the seen window, so it is never shown twice.
  after.push(() => {
    const window = new Set([...seen].slice(-C.S.SEEN_NOTIFICATIONS_MAX));
    box.writeBox(id, entries.filter((e) => isPml2Entry(e) && window.has(e.id)));
  });
}

// takeNotices(pm, seen, lines) -> the ids of the state notices shown now; they go before the mailbox, which holds
// a copy of each under the same id, so a notice whose copy failed to deliver still shows.
function takeNotices(pm, seen, lines) {
  const drained = new Set();
  for (const n of Array.isArray(pm.pml2_notices) ? pm.pml2_notices : []) {
    if (!n || typeof n.id !== "string") continue;
    drained.add(n.id);
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    lines.push(...linesOf(n));
  }
  return drained;
}

function takeUnassigned(id, seen, shown, lines, left, after, forge, spawnSync, fit) {
  const entries = box.readBox("unassigned");
  if (entries.length === 0) return;
  const fresh = entries.filter((e) => !seen.has(e.id)).map((e) => ({ e, ref: C.refOfIssue(e.issue) }));
  const refs = fresh.filter((x) => x.ref).map((x) => x.ref);
  const b = forge && refs.length > 0 && left() > 0 ? C.decidedOwnersOf(refs, left(), undefined, { spawnSync }) : { ok: false };
  const keep = [];
  for (const { e, ref } of fresh) {
    const r = b.ok && ref ? b.answers[refs.indexOf(ref)] : { ok: false };
    if (r.ok && r.owner && r.owner.id === id) { seen.add(e.id); shown.add(lc(e.issue)); lines.push(...linesOf(fit(e))); continue; }
    if (r.ok && !r.owner) continue;
    keep.push(e);
  }
  after.push(() => box.writeBox("unassigned", keep));
  if (keep.length > 0) lines.push(`${P} unassigned.jsonl still holds ${keep.length} notification(s) whose PM is not decided`);
}

// checkMeta(meta, assigned, shown, lines, deadlineAt) -> the updated meta_children, or null when unchanged/unread.
// An assigned issue not in meta yet is read once: its children (when it has any) become the baseline, so no
// detach is reported on the first sight; later reads compare against it.
function checkMeta(meta, assigned, shown, lines, deadlineAt, spawnSync) {
  const known = Object.keys(meta);
  const keys = known.concat(assigned.filter((a) => !known.some((k) => lc(k) === lc(a))));
  const refs = keys.map(C.refOfIssue).filter(Boolean);
  if (refs.length === 0) return null;
  const read = (node) => {
    const s = node.subIssues;
    if (!s || !Array.isArray(s.nodes) || (s.pageInfo && s.pageInfo.hasNextPage)) return { ok: false, reason: "sub-issues-unread" };
    return { ok: true, kids: s.nodes.filter((c) => c && c.repository).map((c) => `${c.repository.nameWithOwner}#${c.number}`) };
  };
  const r = batchedGraphql(refs, { fields: CHILDREN, readNode: read }, { deadlineAt, spawnSync });
  if (!r.ok) {
    if (known.length > 0) lines.push(`${P} meta detach check skipped (${r.reason}); it runs at the next PM command`);
    return null;
  }
  const out = Object.assign({}, meta);
  let changed = false;
  for (const key of keys) {
    const ref = C.refOfIssue(key);
    const got = ref ? r.results[refKey(ref.repo, ref.number)] : null;
    if (!got || !got.ok) continue;
    if (!known.includes(key)) {
      if (got.kids.length > 0) { out[key] = got.kids; changed = true; }
      continue;
    }
    const now = new Set(got.kids.map(lc));
    const old = Array.isArray(meta[key]) ? meta[key] : [];
    for (const c of old.filter((x) => !now.has(lc(x)))) {
      if (!shown.has(lc(c))) lines.push(`${P} detach: ${c} is no longer a sub-issue of ${key}`);
      shown.add(lc(c));
    }
    const kept = old.filter((x) => now.has(lc(x)));
    const added = got.kids.filter((k) => !old.some((x) => lc(x) === lc(k)));
    const next = kept.concat(added);
    if (next.length !== old.length || added.length > 0) { out[key] = next; changed = true; }
  }
  return changed ? out : null;
}

// isGithubHome(o) -> true only for a GitHub home origin; a given but absent (null) origin is not GitHub.
function isGithubHome(o) {
  if (!Object.prototype.hasOwnProperty.call(o, "origin")) return forgeKindOf({}) === "github";
  return typeof o.origin === "string" && forgeKindOf({ origin: o.origin }) === "github";
}

function runInbox(sid, opts) {
  const o = opts || {};
  const budget = Number.isFinite(o.budgetMs) ? o.budgetMs : DEFAULT_BUDGET_MS;
  const deadlineAt = Date.now() + budget;
  const left = () => deadlineAt - Date.now();
  const sp = typeof o.spawnSync === "function" ? o.spawnSync : undefined;
  let st;
  try { st = C.io.readRawState(sid); } catch (_) { return ""; }
  // A PM not migrated to a PM id yet has no mailbox: the migration moves its old one first.
  if (!C.S.hasPmMark(st) || typeof st.pm.id !== "string") return "";
  const id = st.pm.id;
  const forge = isGithubHome(o);
  const lines = [];
  try {
    withPmLock(() => {
      const pm = (C.io.readRawState(sid) || {}).pm || st.pm;
      const seen = new Set(Array.isArray(pm.seen_notifications) ? pm.seen_notifications : []);
      const before = seen.size;
      const shown = new Set();
      const after = [];
      const drained = o.notices === false ? new Set() : takeNotices(pm, seen, lines);
      const fit = o.fullSummary ? (e) => e : summaryShortener();
      takeOwn(id, seen, shown, lines, after, fit);
      takeUnassigned(id, seen, shown, lines, left, after, forge, sp, fit);
      const assigned = pm.archived_at ? [] : (Array.isArray(pm.issues) ? pm.issues : []).map((i) => `${C.S.resolveRepo(i, C.homeRepo())}#${i.number}`);
      const meta = forge && left() > 0 && (C.isObj(pm.meta_children) || assigned.length > 0)
        ? checkMeta(C.isObj(pm.meta_children) ? pm.meta_children : {}, assigned, shown, lines, deadlineAt, sp) : null;
      if (seen.size !== before || meta || drained.size > 0) {
        C.io.updateTopLevel(sid, (rec) => {
          if (!C.S.hasPmMark(rec)) return;
          const patch = { seen_notifications: [...seen].slice(-C.S.SEEN_NOTIFICATIONS_MAX) };
          if (meta) patch.meta_children = meta;
          if (drained.size > 0) {
            const unread = (Array.isArray(rec.pm.pml2_notices) ? rec.pm.pml2_notices : []).filter((n) => !(n && drained.has(n.id)));
            if (unread.length > 0) patch.pml2_notices = unread;
            else delete rec.pm.pml2_notices;
          }
          rec.pm = Object.assign({}, rec.pm, patch);
        });
      }
      for (const run of after) run();
    }, { waitMs: Math.max(1, Math.min(PM_LOCK_WAIT_MS, left())) });
  } catch (e) {
    const why = e instanceof PmLockBusy ? "the PM lock is busy" : e.message;
    lines.push(`${P} skipped (${why}); it runs at the next PM command`);
  }
  return lines.join("\n");
}

function inbox(argv) {
  const o = C.parseFlags(argv, ["budget-ms"], ["pm"]);
  if (!o.pm) C.fail(2, "usage: inbox --pm [--budget-ms <n>]", ["REASON=usage"]);
  const sid = C.sessionOf();
  const st = C.io.readRawState(sid);
  if (!C.S.hasPmMark(st)) C.fail(1, `session ${sid} is not a PM session`, ["REASON=no-pm-state"]);
  const budgetMs = o["budget-ms"] && /^[1-9][0-9]*$/.test(o["budget-ms"]) ? Number(o["budget-ms"]) : DEFAULT_BUDGET_MS;
  const text = runInbox(sid, { budgetMs, fullSummary: true });
  return text ? text.split("\n") : [];
}

module.exports = { inbox, runInbox, DEFAULT_BUDGET_MS };
