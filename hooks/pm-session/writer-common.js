"use strict";
// Shared parts of the pm key writer (#2941): the refusal type, the state reads, the home repo, the
// forge context, the `[pm-session]` note, and the only writers of the assignment log and the PM level
// (logAssignment, writePml2), each taking the route (./routes.js) that decides the duties delivery (#3056 p3).
// Used by the pm-session writer modules only.

const path = require("path");
const io = require("../workflow-state/state-io");
const S = require("./schema");
const { GH_MIN_CALL_MS } = require("./budget");
const { isRoute } = require("./routes");

const BIN = path.join(__dirname, "..", "..", "bin", "lib");
const { ORIGIN_TIMEOUT_MS } = require(path.join(BIN, "forge-kind"));
const WRITE_TIMEOUT_MS = 500;

class Refusal extends Error {}
const refuse = (msg) => { throw new Refusal(msg); };
// A level write stopped before it ran (time budget spent, or the PM changed under it).
class WriteStop extends Error {}

const assertRoute = (o, who) => {
  if (!o || !isRoute(o.route)) throw new Error(`${who}: unknown route ${o && o.route}`);
};

// logAssignment(pm, {route, at, op, issues, reason, onto?}) -> pm with the entry appended to its assignment log, or
// to onto's log (the PM record pm continues, for an inherit). pm is the caller's own new object, which the caller
// writes to the state.
function logAssignment(pm, o) {
  assertRoute(o, "logAssignment");
  const base = o.onto || pm;
  const log = Array.isArray(base.assignment_log) ? base.assignment_log : [];
  pm.assignment_log = log.concat([{ at: o.at, op: o.op, issues: o.issues, reason: o.reason }]);
  return pm;
}

// writePml2(sid, id, pml2, ctx, {route, notice?}) — one state write of a PM's pml2 key (null removes it), bounded
// by the budget's check deadline; a spent deadline is a WriteStop before any write. notice joins pml2_notices once.
function writePml2(sid, id, pml2, ctx, o) {
  assertRoute(o, "writePml2");
  const left = ctx.budget.checkDeadline() - Date.now();
  if (left <= 0) throw new WriteStop("the time budget of this hook run is spent");
  const update = (ctx.deps && ctx.deps.updateTopLevel) || io.updateTopLevel;
  update(sid, (rec) => {
    if (!S.isActivePm(rec) || rec.pm.id !== id) throw new WriteStop(`the PM ${id} changed while this command ran`);
    const pm = Object.assign({}, rec.pm);
    if (pml2) pm.pml2 = pml2;
    else delete pm.pml2;
    const notice = o.notice;
    if (notice) {
      const ns = Array.isArray(pm.pml2_notices) ? pm.pml2_notices : [];
      if (!ns.some((n) => n && n.id === notice.id)) pm.pml2_notices = ns.concat([notice]);
    }
    rec.pm = pm;
  }, { timeoutMs: Math.min(WRITE_TIMEOUT_MS, left) });
}

// withoutPml2(pm) -> a copy of pm with no pml2 key (a PML1 view, never written by itself).
const withoutPml2 = (pm) => Object.fromEntries(Object.entries(pm || {}).filter(([k]) => k !== "pml2"));

function rawOf(sid) {
  try { return io.readRawState(sid); } catch (_) { return refuse("the session's state file cannot be read"); }
}

function workflowBegun(sid) {
  const { readWorkflowBegun } = require("../lib/workflow-begun");
  return readWorkflowBegun(sid).verdict === "begun";
}

// homeOriginOf(input, deps) -> the cwd's origin URL (a local git read, no forge), or null; read once per run.
// input.__originFailed (non-enumerable) tells the title hook a failed read from "no origin" (#3283).
function homeOriginOf(input, deps) {
  if (input && Object.prototype.hasOwnProperty.call(input, "__origin")) return input.__origin;
  let r;
  try {
    const { toWindowsPath } = require("../lib/branch-diff");
    const { readOriginUrl } = require("../workflow-gate/gh-detect");
    const cwd = toWindowsPath(typeof input.cwd === "string" && input.cwd ? input.cwd : process.cwd());
    r = readOriginUrl(cwd, { timeoutMs: ORIGIN_TIMEOUT_MS, spawnSync: deps && deps.spawnSync });
  } catch (_) {
    r = { url: null, failed: true };
  }
  const url = r.url || null;
  if (input && typeof input === "object") {
    Object.defineProperty(input, "__origin", { value: url, enumerable: false });
    Object.defineProperty(input, "__originFailed", { value: r.failed === true, enumerable: false });
  }
  return url;
}

// homeRepoOf(input, deps) -> the home repo of the cwd's origin (owner/repo or a nested project path), or null.
function homeRepoOf(input, deps) {
  try {
    const { homeRepoFromOrigin } = require("../lib/home-repo");
    return homeRepoFromOrigin(homeOriginOf(input, deps));
  } catch (_) {
    return null;
  }
}

// normalizeRef(ref, home) -> {number, repo:"owner/repo"}, the one ref normalizer of the writer and
// bin/pm-state (#2942); idempotent. A ref whose repo cannot be resolved is Refusal("repo-unresolved").
function normalizeRef(ref, home) {
  const repo = S.resolveRepo(ref, home);
  if (!repo.includes("/")) {
    refuse(`repo-unresolved: the repo of #${ref && ref.number} cannot be resolved (repo-unknown), and retrying will not fix it; run from a checkout whose origin is the issue's repo, or write owner/repo#N.`);
  }
  return { number: Number(ref.number), repo };
}

// normalizeStoredRef(ref, home) -> normalizeRef's answer, or the stored ref {number, repo?} when its repo
// cannot be resolved: for refs already in a state file (another PM's issues, an inherited assignment),
// which the caller reads but never takes from the user. ancestry.holdersOf answers repo-unknown for it.
function normalizeStoredRef(ref, home) {
  try { return normalizeRef(ref, home); } catch (e) {
    if (e instanceof Refusal) return S.toRef(ref);
    throw e;
  }
}

// ancestryOf(deps, deadlineAt?) -> a range checker over the forge, bounded by deadlineAt (the budget's check
// deadline; not finite: no deadline). The default fetch runs gh through deps.spawnSync.
function ancestryOf(deps, deadlineAt) {
  const { createAncestry } = require(path.join(BIN, "pm-state", "ancestry"));
  let fetch = deps && deps.fetchAncestorChains;
  if (!fetch) {
    const base = require(path.join(BIN, "forge-issue-links")).fetchAncestorChains;
    const spawnSync = deps && typeof deps.spawnSync === "function" ? deps.spawnSync : undefined;
    fetch = (refs, opts) => base(refs, Object.assign({}, opts, { spawnSync, minCallMs: GH_MIN_CALL_MS }));
  }
  return createAncestry({ fetchAncestorChains: fetch, deadlineAt: Number.isFinite(deadlineAt) ? deadlineAt : undefined });
}

// lockRefusal(e) -> the Refusal of a busy PM lock, or e itself; the writer shows it like any refusal.
function lockRefusal(e) {
  const { PmLockBusy } = require("./pm-lock");
  return e instanceof PmLockBusy ? new Refusal(e.message) : e;
}

// labels(refs, home) -> the refs for people: a ref of home as #N, another repo's in full (#3026).
const labels = (refs, home) => {
  const { refDisplay } = require("../lib/issue-identity");
  return refs.map((r) => refDisplay(r, home)).join(" ") || "(none)";
};

// --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
// deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
const oldNamesOf = (pm) => [S.nameOf(pm), pm.tag].concat(Array.isArray(pm.legacy_tags) ? pm.legacy_tags : [], Array.isArray(pm.retired_tags) ? pm.retired_tags : []);

// migrationDone() -> whether the PM id migration has recorded done_at (read before the writer runs it).
function migrationDone() {
  try { return Boolean(require("../lib/temporary-migrations/pm-id-split/record").status().done_at); } catch (_) { return false; }
}

// assertNotReused(name, entries, exceptKey) — before done_at, a name that any PM state (ended and old generations
// included) carries as its name or an old tag is refused: old notes may still name it.
function assertNotReused(name, entries, exceptKey) {
  const hit = entries.find((e) => S.pmKeyOf(e.pm) !== exceptKey && oldNamesOf(e.pm).some((t) => S.sameTag(t, name)));
  if (hit) refuse(`the name ${name} was used by PM ${S.nameOf(hit.pm)} and cannot be reused until the PM id migration is done. Run \`node bin/pm-state migrate-ids\` and retry, or choose another name.`);
}
// --- END temporary: pm.tag → pm.id migration ---

// readablePmEntries() -> every PM state entry; refuses while a state file cannot be read, since the PM name and
// the assignment it may hold are unknown.
function readablePmEntries() {
  const rep = require("./scan").listPmFilesReport();
  if (rep.unreadable.length > 0) {
    refuse(`the PM state ${rep.unreadable.map((f) => path.basename(f)).join(", ")} cannot be read, so its PM name and assignment are unknown. Fix the file, or delete the file when it is no longer needed, then retry.`);
  }
  return rep.entries;
}

// assertNameFree(name, entries, {exceptKey, done}) -> the warning lines: a live PM's name (case-insensitive) is
// refused; a name equal to a PM id is accepted with a warning, since that PM is then named by pm:<id> only.
function assertNameFree(name, entries, opts) {
  const o = opts || {};
  const scan = require("./scan");
  const live = scan.nameInUse(name, entries, o.exceptKey === undefined ? {} : { exceptId: o.exceptKey });
  if (live) refuse(`the name ${name} is already used by the live PM ${live.name} (names compare without case); choose another name.`);
  // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
  // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
  if (!o.done) assertNotReused(name, entries, o.exceptKey);
  // --- END temporary: pm.tag → pm.id migration ---
  const clash = entries.find((e) => typeof e.pm.id === "string" && e.pm.id !== o.exceptKey && S.sameTag(e.pm.id, name));
  return clash ? [`warning: the name ${name} equals the PM id of PM ${S.nameOf(clash.pm)}; a reference to ${name} reaches that PM first, so name this PM by its PM id.`] : [];
}

// note(op, pm, extra, home) -> the `[pm-session]` note; its first line keeps the `tag=<PM name>` form readers parse.
function note(op, pm, extra, home) {
  // pm_archived is the PM's own state (pm.archived_at), not a workflow or session lifecycle: false right after /pm-init.
  const archived = Boolean(pm.archived_at);
  const name = S.nameOf(pm);
  return [
    `[pm-session] op=${op} tag=${name}`,
    `pm_id=${pm.id || "(unmigrated)"} issues=${labels(pm.issues, home)} pm_archived=${archived}`,
  ].concat(extra || []).concat([
    archived
      ? `This PM is archived: it owns no issue and takes no new one, and its PM id ${pm.id || name} is never reused. Tell the user and do not run a workflow here.`
      : "This is a PM session: no workflow runs here. Order the work with bin/pm-state set-sequence; the assignment changes only when the user types /pm-add or /pm-remove.",
  ]).join("\n");
}

module.exports = {
  Refusal, refuse, WriteStop, logAssignment, writePml2, withoutPml2, rawOf, workflowBegun, homeOriginOf, homeRepoOf,
  normalizeRef, normalizeStoredRef, ancestryOf, lockRefusal, labels, note, migrationDone, assertNameFree, readablePmEntries,
};
