"use strict";
// What close-batch.sh asks for while it carries out the approved candidates one at a time, and the
// ways out of a run that stopped halfway (#2708).
// lang-check: ignore (user-facing text)

const fs = require("node:fs");
const path = require("node:path");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");
const candidateStore = require("../candidate-store");
const { checkCheckout } = require("../checkout-state");
const { loadExclusions } = require("../exclusions");
const { fetchIssues, fingerprintIssue, hashTitleBody } = require("../issue-snapshot");
const { UsageError, Failure, slashed, oneLine, print, warn, must, openStore, recheck } = require("./context");

// Operations that write to a parent or a merge target come late: such a write changes the
// fingerprint of that issue, which may be a candidate of the same run.
const RUN_ORDER = ["migrated", "cancelled", "scope-reduce", "rewrite-paths", "completed", "tier-1"];
const runRank = ({ category, operation }) => RUN_ORDER.indexOf(category === "tier-1" ? category : operation);

const required = (options, name) => {
  if (!options[name]) throw new UsageError(`--${name} is required`);
  return options[name];
};

function approved(ctx) {
  const dryRun = Boolean(ctx.options["dry-run"]);
  const store = openStore(ctx, { dryRun });
  if (!dryRun) must(store.expire());
  const mine = store.candidates().filter((c) => c.state === "approved" && c.owner.session === ctx.session);
  for (const { number } of mine.sort((a, b) => runRank(a) - runRank(b) || a.number - b.number)) print(String(number));
}

// The only parent a run may write to is the approved one, whatever the parent is by now.
const parentToUpdate = ({ operation, approved_parent: shown }) => (operation === "completed" && shown?.update ? shown.number : null);

// null when no parent is to be updated or it cannot be read.
function parentHash(candidate, { repo, io }) {
  const parent = parentToUpdate(candidate);
  if (parent === null) return null;
  const { ok, issue } = fetchIssues([parent], { repo }, io).get(parent);
  return ok ? hashTitleBody(issue) : null;
}

function printClaim(verdict, reason, fields = []) {
  for (const [key, value] of [["CLAIM", verdict], ["REASON", reason], ...fields]) print(`${key}=${value ?? (value === 0 ? 0 : "-")}`);
}

function writePost(dir, number, post) {
  fs.mkdirSync(dir, { recursive: true });
  const put = (name, text) => {
    if (text === null) return null;
    const file = path.join(dir, `${number}-${name}`);
    fs.writeFileSync(file, text);
    return slashed(file);
  };
  return { comment: put("comment.md", post.comment), title: put("title.txt", post.title), body: put("body.md", post.body) };
}

// The user approved a write to the parent on the screen, not to any other parent.
const isApprovedParent = ({ operation, approved_parent: shown }, parent) =>
  operation !== "completed" || (shown?.number === parent.parent && shown.update === parent.update);

function claim(ctx) {
  const { repo, repoRoot, session, number, io } = ctx;
  const outDir = toWindowsPath(required(ctx.options, "out-dir"));
  const store = openStore(ctx);
  must(store.expire());
  const revision = store.revision(number);
  const candidate = store.candidate(number);
  if (candidate?.state !== "approved") return printClaim("refused", "not-approved");
  if (candidate.owner.session !== session) return printClaim("refused", "other-session");

  const giveBack = (why) => {
    must(store.settle(number, revision, { to: "pending", reason: why }));
    return printClaim("refused", why);
  };
  let checked;
  let parentBefore = null;
  // No store call belongs in this try: a failure of the store must end the run.
  try {
    const checkout = checkCheckout({ repoRoot, repo }, io);
    checked = recheck(ctx, candidate, { phase: "execute", checkout, exclusions: loadExclusions({ repo, repoRoot }, io) });
    if (checked.result === "ok") parentBefore = parentHash(candidate, ctx);
  } catch (e) {
    warn(`WARNING: issue=${number} could not be checked again: ${e.message}`);
    return giveBack("recheck-failed");
  }
  const { result, reason, parent, post } = checked;
  if (result === "not-current-main") return printClaim("keep", reason);
  if (result === "stale") {
    must(store.markStale(number, revision, reason));
    return printClaim("stale", reason);
  }
  if (result === "display-only") return giveBack(reason);
  if (!isApprovedParent(candidate, parent)) return giveBack("parent-changed");

  let files;
  try {
    files = writePost(outDir, number, post);
  } catch (e) {
    warn(`WARNING: issue=${number} the text to post could not be written to ${slashed(outDir)}: ${e.message}`);
    return giveBack("post-file-failed");
  }
  const claimed = must(store.claim(number, revision, { issue: candidate.fingerprint, parent: parentBefore }));
  if (!claimed.ok) return printClaim(claimed.reason === "revision-changed" ? "stale" : "refused", claimed.reason);
  return printClaim("ok", null, [
    ["REVISION", claimed.revision], ["CATEGORY", candidate.category], ["OPERATION", candidate.operation],
    ["INTO", candidate.merge_into?.number], ["PARENT", parent.parent], ["PARENT_UPDATE", parent.update ? "yes" : "no"], ["PARENT_REASON", parent.reason || null],
    ["COMMENT_FILE", files.comment], ["TITLE_FILE", files.title], ["BODY_FILE", files.body], ["REMAINING", post.remaining.length],
  ]);
}

function step(ctx) {
  const { number, options } = ctx;
  const out = must(openStore(ctx).recordStep(number, required(options, "revision"), required(options, "name")));
  if (out.ok) return print(`REVISION=${out.revision}`);
  print(`STEP-REFUSED: issue=${number} reason=${out.reason}`);
  throw new Failure(`the step was not recorded for issue ${number}: ${out.reason}`);
}

// Did the failed first write change anything? What cannot be read counts as changed.
function isUntouched(candidate, ctx) {
  const { repo, io } = ctx;
  const { number, execution: { before } } = candidate;
  const { ok, issue } = fetchIssues([number], { repo }, io).get(number);
  if (!ok || fingerprintIssue(issue) !== before.issue) return false;
  const now = parentHash(candidate, ctx);
  return now === before.parent && (now !== null || parentToUpdate(candidate) === null);
}

const OUTCOMES = {
  done: () => "deleted",
  refused: () => "pending",
  "prewrite-failed": () => "pending",
  aborted: ({ execution }) => (execution.write_started_at ? "partial" : "pending"),
  "write-failed": (candidate, ctx) => (!candidate.execution.last_step && isUntouched(candidate, ctx) ? "pending" : "partial"),
};

function settle(ctx) {
  const { number, options } = ctx;
  const revision = required(options, "revision");
  const outcome = required(options, "outcome");
  if (!Object.hasOwn(OUTCOMES, outcome)) throw new UsageError(`unknown --outcome: ${outcome}`);
  const store = openStore(ctx);
  const current = store.revision(number);
  const candidate = store.candidate(number);
  const refused = (reason) => print(`SETTLE-REFUSED: issue=${number} reason=${reason}`);
  if (current !== revision) return refused("revision-changed");
  if (candidate?.state !== "executing") return refused("not-approved");

  const to = OUTCOMES[outcome](candidate, ctx);
  const reason = outcome === "done" ? "" : oneLine(options.reason || outcome);
  const out = must(store.settle(number, revision, { to, reason }));
  if (!out.ok) return refused(out.reason);
  return print(`SETTLED: issue=${number} state=${to} last_step=${candidate.execution.last_step || "none"} reason=${reason || "-"}`);
}

function resolve(ctx) {
  const { number, options } = ctx;
  const out = must(openStore(ctx).resolve(number, { reverify: Boolean(options.reverify) }));
  print(out.ok ? `RESOLVED: issue=${number}` : `RESOLVE-REFUSED: issue=${number} reason=${out.reason}`);
}

function reverify(ctx) {
  const { number, session } = ctx;
  const store = openStore(ctx);
  const revision = store.revision(number);
  const candidate = store.candidate(number);
  const refused = (reason) => print(`REVERIFY-REFUSED: issue=${number} reason=${reason}`);
  if (!candidate) return refused("no-candidate");
  if (candidate.state === "approved" && candidate.owner.session !== session) return refused("other-session");
  const out = must(store.markStale(number, revision, "reverify"));
  return out.ok ? print(`REVERIFY: issue=${number}`) : refused(out.reason);
}

function repair({ storeDir, repo, session, io }) {
  const { files } = must(candidateStore.openStore({ storeDir, repo, session }, io).repair());
  if (files.length === 0) return print("壊れた file はありません。何も変えていません。");
  for (const file of files) print(`REPAIRED: file=${file}`);
  if (files.some((file) => file.startsWith("state.json"))) {
    print("全 issue の、最後に deep 検証した日付と至らなかった回数が失われました。次の調査は古い issue から順にやり直します。");
    print("進行中だった調査と承認画面も無効になりました。遅れて届く結果や回答は取り込みません。");
  }
  if (files.some((file) => file.startsWith("candidates/"))) print("別名で残した候補は、承認画面に出ません。その issue は次の調査でもう一度確かめます。");
  return undefined;
}

module.exports = { approved, claim, step, settle, resolve, reverify, repair };
