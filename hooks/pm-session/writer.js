"use strict";
// The only writer of the `pm` state key (#2941), run by the UserPromptSubmit issue-title hook
// before naming. A typed /pm-init, /pm-add, /pm-remove, /pm-rename, /pm-promote, /pm-demote or /resume-session --from is
// applied here; a typed /wf-init in a PM session is refused. runPmWriter(input, deps) -> {block?,
// context?, notice?}: block is the refusal shown to the user, context the `[pm-session]` note for the
// model, notice the one sentence for the user. Every PM command runs inside the PM lock (#2942), in the
// order: checks -> state. The PM state is the only record of an assignment (#3205).

const path = require("path");
const { classifyTypedSlashCommand } = require("../lib/typed-slash-command");
const { NAMES, PM_STATE_SKILLS, skillMdPath } = require("./names");
const { parsePmInitArgs, parsePmAssignArgs } = require("../lib/session-name");
const io = require("../workflow-state/state-io");
const S = require("./schema");
const scan = require("./scan");
const C = require("./writer-common");
const { withPmLock, PM_LOCK_WAIT_MS } = require("./pm-lock");
const { budgetOf, createHookBudget } = require("./budget");
const { inherit, wantsInherit } = require("./inherit");

const { refuse, labels } = C;
const BIN = path.join(__dirname, "..", "..", "bin", "lib", "pm-state");
const { forgeKindOf, walksSubIssueParents } = require("../../bin/lib/forge-kind");

function assertWritableGeneration(sid, pm, entries) {
  if (scan.isCurrentGeneration(sid, entries)) return;
  const cur = scan.currentOf(S.pmKeyOf(pm), entries);
  refuse(`this session is an old generation of ${S.nameOf(pm)}; the current one is session ${cur ? cur.session_id : "(unknown)"}. Make the change there.`);
}

const samePm = (h, pm) => (h.id ? h.id === pm.id : S.sameTag(h.name, S.nameOf(pm)));

// assertNoDirectHolder(refs, pm, entries, home) — the cheap check: another active PM lists the issue.
function assertNoDirectHolder(refs, pm, entries, home) {
  for (const ref of refs) {
    const h = scan.directHoldersOf(ref, { entries, homeRepo: home }).find((x) => !samePm(x, pm));
    if (h) refuse(`${labels([ref], home)} is already assigned to ${h.name} (session ${h.session_id}). Remove it there with /pm-remove first.`);
  }
}

// heldOf(pm, ownIssues, entries, home) -> [{issue, id, name, session_id, own}] of every active PM, pm included
// with ownIssues (its session's list; none for a PM being created).
function heldOf(pm, ownIssues, entries, home) {
  const out = [];
  const key = S.pmKeyOf(pm);
  for (const p of scan.listActivePms(entries)) {
    if (S.pmKeyOf(p.pm) === key) continue;
    for (const i of p.issues) out.push({ issue: C.normalizeStoredRef(i, home), id: p.id, name: p.name, session_id: p.session_id, own: false });
  }
  for (const i of ownIssues) out.push({ issue: C.normalizeStoredRef(i, home), id: pm.id, name: S.nameOf(pm), session_id: null, own: true });
  return out;
}

// assertNoOverlap(adds, pm, ownIssues, home, ctx) — the forge check (#3180): an add under or over an
// issue any active PM holds (this one included), or under another add, is refused; any unread chain or PM state
// refuses too. Skipped (no forge call) only for one add while no PM holds anything. A forge whose parents are not
// walked (GitLab) compares the issues themselves only, with no forge call.
function assertNoOverlap(adds, pm, ownIssues, home, ctx) {
  if (adds.length === 0) return;
  const held = heldOf(pm, ownIssues, C.readablePmEntries(), home);
  if (held.length === 0 && adds.length === 1) return;
  const { findOverlapBoth, refusalText } = require(path.join(BIN, "overlap"));
  const refs = adds.map((a) => C.normalizeRef(a, home));
  let chainOf = () => ({ ok: true, chain: [] });
  if (walksSubIssueParents(ctx.forgeKind)) {
    const ancestry = C.ancestryOf(ctx.deps, ctx.budget.checkDeadline());
    ancestry.prefetch(refs.concat(held.map((h) => h.issue)));
    chainOf = ancestry.chainOf;
  }
  const r = findOverlapBoth(refs, held, chainOf);
  if (!r.ok) refuse(refusalText(r, home));
}

// assertAddable(adds, pm, ownIssues, entries, home, ctx) — every check an issue new to pm passes before any write.
function assertAddable(adds, pm, ownIssues, entries, home, ctx) {
  assertNoDirectHolder(adds, pm, entries, home);
  assertNoOverlap(adds, pm, ownIssues, home, ctx);
}

function dedupe(refs, home) {
  const out = [];
  for (const r of refs) if (!out.some((x) => S.sameIssue(x, r, home))) out.push(r);
  return out;
}

const reasonWord = (given) => (given ? "given" : "unstated");

// result(op, pm, refs, given, warns, home) -> {context, notice}: both carry the refs (a ref of home as #N, #3026)
// and reason=<given|unstated>.
function result(op, pm, refs, given, warns, home) {
  const w = warns || [];
  const line = `refs=${labels(refs, home)} reason=${reasonWord(given)}`;
  const ask = given ? [] : ["The reason is unstated: run `bin/pm-state set-reason --text \"<reason>\"` once only when the user's last message states it plainly; never guess."];
  const notice = `[pm-session] /pm-${op} ${S.nameOf(pm)}: ${labels(refs, home)} (reason=${reasonWord(given)})${w.length ? ` ${w.join(" ")}` : ""}`;
  return { context: C.note(op, pm, [line].concat(w, ask), home), notice };
}

function init(sid, args, now, ctx) {
  const { name, refs, objective } = parsePmInitArgs(args);
  if (!S.isValidPmName(name)) refuse("usage: /pm-init <name> [#A …] [theme]; the PM name is 1 to 40 characters of letters, digits and - only");
  if (S.hasPmMark(C.rawOf(sid))) refuse("this session already has a PM; one session holds one PM.");
  if (C.workflowBegun(sid)) refuse("this session has started a workflow; start the PM in a new session.");
  const entries = C.readablePmEntries();
  const warns = C.assertNameFree(name, entries, { done: ctx.migrationDone });
  const home = ctx.home;
  const issues = dedupe(refs.map((r) => C.normalizeRef(r, home)), home);
  const { newPmId, PmIdExhausted } = require("./pm-id");
  let id;
  try { id = newPmId({ entries, reserved: [name] }); } catch (e) {
    if (e instanceof PmIdExhausted) refuse(e.message);
    throw e;
  }
  const pm = {
    id, name, issues, objective: objective || null, current_since: now, upstream_session_id: null,
    assignment_log: [{ at: now, op: "init", issues, reason: objective || S.REASON_UNSTATED }],
    sequence: { updated_at: null, tables: [], unverified: null }, archived_at: null,
  };
  assertAddable(issues, pm, [], entries, home, ctx);
  io.updateTopLevel(sid, (rec) => { if (S.hasPmMark(rec)) refuse("this session already has a PM."); rec.pm = pm; });
  return result("init", pm, issues, Boolean(objective), warns, home);
}

function assign(op, sid, args, now, ctx) {
  const own = C.rawOf(sid);
  if (!S.hasPmMark(own)) refuse(`/pm-${op} needs a PM session; start one with /pm-init.`);
  const name = S.nameOf(own.pm);
  if (!S.isActivePm(own)) refuse(`the PM ${name} has ended; an ended PM takes no change.`);
  const parsed = parsePmAssignArgs(args);
  const home = ctx.home;
  const same = (a, b) => S.sameIssue(a, b, home);
  const refs = dedupe(parsed.refs.map((r) => C.normalizeRef(r, home)), home);
  if (refs.length === 0) refuse(`usage: /pm-${op} #A [#B …] [reason]`);
  const entries = scan.listPmFiles();
  assertWritableGeneration(sid, own.pm, entries);
  const cur = own.pm.issues || [];
  if (op === "add") {
    const fresh = refs.filter((r) => !cur.some((i) => same(i, r)));
    if (fresh.length === 0) refuse(`${labels(refs, home)} is already assigned to ${name}.`);
    assertAddable(fresh, own.pm, cur, entries, home, ctx);
  } else {
    const missing = refs.filter((r) => !cur.some((i) => same(i, r)));
    if (missing.length) refuse(`${labels(missing, home)} is not assigned to ${name}.`);
  }
  const reason = parsed.reason || S.REASON_UNSTATED;
  const key = S.pmKeyOf(own.pm);
  const won = op === "remove" && cur.every((i) => refs.some((r) => same(i, r))) ? settleBeforeEnd(own.pm, ctx) : [];
  let out = null;
  io.updateTopLevel(sid, (rec) => {
    if (!S.isActivePm(rec) || S.pmKeyOf(rec.pm) !== key) refuse("the PM changed while this command ran; retry.");
    const now0 = rec.pm.issues || [];
    let next;
    const extra = {};
    if (op === "add") next = now0.concat(refs.filter((r) => !now0.some((i) => same(i, r))));
    else {
      next = now0.filter((i) => !refs.some((r) => same(i, r)));
      const { removeFromSequence } = require(path.join(BIN, "sequence"));
      const seq = rec.pm.sequence && typeof rec.pm.sequence === "object" ? rec.pm.sequence : null;
      if (seq) extra.sequence = Object.assign({}, seq, removeFromSequence(seq, refs, { homeRepo: home, at: now }));
    }
    const log = (rec.pm.assignment_log || []).concat([{ at: now, op, issues: refs, reason }]);
    rec.pm = Object.assign({}, rec.pm, extra, { issues: next, assignment_log: log, archived_at: next.length === 0 ? now : null });
    out = rec.pm;
  });
  try { require("./pml2-notify").notifyAssign(op, refs, { id: out.id, name: S.nameOf(out) }, home, now); } catch (_) { /* advisory */ }
  return result(op, out, refs, Boolean(parsed.reason), won.length ? [`pml2_released=${won.join(" ")}: these repos have no PML2 now.`] : [], home);
}

// settleBeforeEnd(pm, ctx) -> the repos the ending PM was PML2 of. The losing records are written away first:
// once this PM ends, a record it beat would otherwise become a repo's PML2 again.
function settleBeforeEnd(pm, ctx) {
  const P2 = require("./promote");
  const pms = scan.listActivePms(C.readablePmEntries());
  try { return P2.wonRepos(pm.id, P2.settle(pms, ctx)); } catch (e) {
    if (e instanceof C.Refusal) throw e;
    return refuse(`the PM level records could not be settled before this PM ends (${e.message}); retry.`);
  }
}

// gate(sid, c) -> {block} | {st}: a PM command (hit or undecidable) on an unreadable state, or an
// undecidable prompt in a PM session, is refused (#2942 fail-safe); a missing state reads as null.
function gate(sid, c) {
  const what = c.status === "hit" ? `/${c.name}` : "this prompt";
  let st;
  try { st = io.readRawState(sid); } catch (_) {
    return { block: `[pm-session] ${what} refused: the session's state file cannot be read, so whether this is a PM session is unknown. Repair or remove the state file, then retry.` };
  }
  if (c.status === "undecidable" && S.hasPmMark(st)) {
    return { block: `[pm-session] this prompt was refused in the PM session ${S.nameOf(st.pm)}: its leading wrapper cannot be read (${c.reason}), so whether it carries a PM command is unknown. Retype the prompt without the wrapper.` };
  }
  return { st };
}

// forgeKindFor(origin, deps) -> the forge kind of the writer's home origin; deps.forgeKindOf is the test seam.
// The overlap check and the inbox both follow it, so one writer run reads one forge kind.
const forgeKindFor = (origin, deps) => ((deps && deps.forgeKindOf) || forgeKindOf)({ origin: origin || "" });

// dispatch(hit, sid, nowMs, input, deps) -> the writer result of one PM command, run inside the PM lock.
function dispatch(hit, sid, nowMs, input, deps) {
  const now = new Date(nowMs).toISOString();
  // --- BEGIN temporary: pm.tag → pm.id migration added 2026-12-02 ---
  // deletion-condition: every PC running PM sessions prints DONE=1 from `node bin/pm-state migration-status` and no session running pre-migration code remains
  const migrationDone = C.migrationDone();
  require("../lib/temporary-migrations/pm-id-split").ensureLocal({ mode: "locked" });
  // --- END temporary: pm.tag → pm.id migration ---
  if (hit.name === "resume-session") {
    const r = inherit(sid, hit.args, nowMs, input, deps);
    return r ? { context: r.context, notice: r.notice } : {};
  }
  const forgeKind = forgeKindFor(C.homeOriginOf(input, deps), deps);
  const ctx = { deps, budget: budgetOf(deps), home: C.homeRepoOf(input, deps), forgeKind, migrationDone };
  if (hit.name === "pm-init") return init(sid, hit.args, now, ctx);
  if (hit.name === "pm-add") return assign("add", sid, hit.args, now, ctx);
  if (hit.name === "pm-remove") return assign("remove", sid, hit.args, now, ctx);
  if (hit.name === "pm-rename") return require("./rename").rename(sid, hit.args, now, ctx);
  if (hit.name === "pm-promote") return require("./promote").promote(sid, hit.args, now, ctx);
  if (hit.name === "pm-demote") return require("./promote").demote(sid, hit.args, now, ctx);
  return {};
}

// withSkillGuidance(r, name) -> r with the SKILL.md line added for a successful PM state command: a pasted
// command is recorded here but never expanded, and the model's Skill call is refused (#3056).
function withSkillGuidance(r, name) {
  if (!r || r.block || !r.context || !PM_STATE_SKILLS.includes(name)) return r;
  const line = `If the Skill tool refuses /${name}, Read ${skillMdPath(name)} and follow its procedure: the state is already recorded, so never ask the user to type the command again.`;
  return Object.assign({}, r, { context: `${r.context}\n${line}` });
}

// withInbox(sid, r) -> r with the PM's inbox (#2942) appended to its context, run after the PM lock is
// released; fail-open, so a failed inbox never changes the command's result. /pm-rename skips it. The inbox
// reads the forge of the writer's home origin (input.cwd's).
function withInbox(sid, r, name, input, deps) {
  if (!r || r.block || !r.context || name === "pm-rename") return r;
  try {
    const home = C.homeOriginOf(input, deps);
    // a home not judged GitHub hands null: the inbox then reads no forge.
    const origin = forgeKindFor(home, deps) === "github" ? home : null;
    const inbox = require("../../bin/lib/pm-notify/inbox");
    const budget = budgetOf(deps);
    const budgetMs = budget.limited ? budget.inboxMs() : inbox.DEFAULT_BUDGET_MS;
    // An inherit hands pm.pml2_notices over unread, so the new generation reports them in its own next inbox.
    const notices = name !== "resume-session";
    const text = inbox.runInbox(sid, { budgetMs, drift: false, origin, spawnSync: deps && deps.spawnSync, notices });
    return text ? Object.assign({}, r, { context: `${r.context}\n${text}` }) : r;
  } catch (_) {
    return r;
  }
}

// withDuties(r) -> r with its PM duties block (r.pmFace, a promote to PML2's delta, #3056) added after the context,
// the whole within the hook output budget (hooks/lib/hook-output-budget.js); pmFace never leaves the writer.
function withDuties(r) {
  if (!r || !r.pmFace) return r;
  const { pmFace, ...rest } = r;
  if (rest.block || !rest.context) return rest;
  const { assembleWithinBudget } = require("../lib/hook-output-budget");
  return Object.assign(rest, { context: assembleWithinBudget({ anchor: [], head: [rest.context], pm: pmFace }) });
}

// A call without deps.budget is one hook run that starts now; the hook entry hands its process-start budget.
function runPmWriter(input, given) {
  const deps = given && given.budget ? given : Object.assign({}, given, { budget: createHookBudget({ startedAt: Date.now() }) });
  const sid = input && input.session_id;
  const c = classifyTypedSlashCommand(input && input.prompt, NAMES);
  if (c.status === "none" || typeof sid !== "string" || !io.SESSION_ID_VALID_RE.test(sid)) return {};
  const g = gate(sid, c);
  if (g.block) return { block: g.block };
  if (c.status !== "hit") return {};
  const hit = c;
  if (hit.name === "wf-init" || hit.name === "workflow-init") {
    const st = g.st;
    return S.hasPmMark(st) ? { block: `[pm-session] this is a PM session (${S.nameOf(st.pm)}); no workflow runs here. Start the work in a new session.` } : {};
  }
  if (hit.name === "resume-session" && !wantsInherit(sid, hit.args)) return {};
  const nowMs = deps && typeof deps.now === "function" ? deps.now() : Date.now();
  try {
    const wait = deps && Number.isFinite(deps.pmLockWaitMs) ? deps.pmLockWaitMs : PM_LOCK_WAIT_MS;
    const waitMs = Math.min(wait, deps.budget.left());
    const r = withSkillGuidance(withPmLock(() => dispatch(hit, sid, nowMs, input, deps), { waitMs }), hit.name);
    return withDuties(withInbox(sid, r, hit.name, input, deps));
  } catch (e) {
    const r = C.lockRefusal(e);
    if (r instanceof C.Refusal) return { block: `[pm-session] /${hit.name} refused: ${r.message}` };
    throw e;
  }
}

module.exports = { NAMES, runPmWriter };
