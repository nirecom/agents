#!/usr/bin/env node
"use strict";
// /migrate-issues as directives (#3331). Every call takes --session <sid>.
//   --at start --input <json {root, host, from: "migrate", dry_run, resume: "MI-<n>"}>
//   --at target --result yes|no | self --result proceed|abort | gate --result proceed|abort
//   --at stage --result proceed|abort|failed
// It runs the preview itself. Live stages create issue numbers for good, so none is printed ahead of its gate.

const F = require("../../../bin/lib/skill-driver/frame");
const T = require("../../../bin/lib/skill-driver/migrate-target");

const { step, run, tool, need, stop } = F;
const SCRIPTS = "skills/migrate-issues/scripts";
const PREVIEW = `${SCRIPTS}/preview-and-capture.sh`;
const PREVIEW_TIMEOUT_MS = 570000;
const STAGE_GATE = "migrate-issues.stage-gate";
const NUMBER = /^(?:0|[1-9]\d*)$/;
const AGAIN = "begin again at --at start for a fresh preview";

// gate: the user looks at the created issues before the next stage.
const stage = (id, name, from, kind, gate) => ({ id, name, gate, args: ["--from-step", from, ...(kind ? ["--stage", kind] : [])] });
const STAGES = [
  stage("MI-4", "History canary 1", 1, "canary-1", true),
  stage("MI-5", "History canary 2", 2, "canary-2", true),
  stage("MI-6", "History full", 2, "full", false),
  stage("MI-7", "Todo canary 1", 3, "canary-1", true),
  stage("MI-8", "Todo canary 2", 3, "canary-2", true),
  stage("MI-9", "Todo full", 3, "full", false),
  stage("MI-10", "the last steps, which commit and push to origin", 4, "", false),
];

function at(c, phase) {
  const s = c.load();
  need(s.phase === phase, `no answer to ${phase} is awaited; ${AGAIN}`);
  return s;
}

function start(c) {
  const given = c.json("an object with root, host, from and dry_run");
  const first = given.resume === undefined ? 0 : STAGES.findIndex((x) => x.id === given.resume);
  need(first >= 0, "resume is no stage id");
  const s = { root: T.checkoutRoot(given.root), host: given.host, dryRun: given.dry_run === true, next: first };
  if (given.from === "migrate") return check(c, s);
  c.save({ ...s, phase: "target" });
  return c.ask("migrate-issues.target-confirm", {
    question: `Migration target = ${s.root} — correct? (confirm this is NOT the agents repo itself)`,
    options: ["Yes, proceed with this path", "No, re-enter the correct path"],
  }, [c.then("target", "--result <yes|no>")]);
}

function target(c) {
  const s = at(c, "target");
  if (c.result === "yes") return check(c, s);
  c.save({ ...s, phase: "end" });
  return c.answer("judge", [step("Ask the user for the correct path."), c.then("start", "--input <the JSON file with the new root>")]);
}

function check(c, s) {
  c.save({ ...s, phase: "end" });
  if (!T.migrationNeeded(c, `${SCRIPTS}/needs.js`, s.root)) return c.answer("done", [step("Report that the repository is already migrated.")]);
  const host = T.hostOf(c, s.root, s.host);
  if (host === "unknown") stop("the host of the origin is neither GitHub nor a configured GitLab");
  T.requireAccess(host, s.root);
  return preview(c, { ...s, host });
}

function preview(c, s) {
  const r = c.cli(PREVIEW, [s.root], { timeout: PREVIEW_TIMEOUT_MS });
  if (r.code !== 0) stop(F.whyOf(PREVIEW, r));
  const kv = F.parseKv(r.out.replace(/^export /gm, ""));
  const [upTo, count, self] = ["MIGRATE_ACK_UP_TO_ISSUE_N", "MIGRATE_ACK_SELF_COUNT_AT_ACK", "MIGRATE_SELF_REPO_DETECTED"].map((k) => kv[k] || "");
  if (!NUMBER.test(upTo) || !NUMBER.test(count) || !/^[01]$/.test(self)) stop("the preview printed no complete snapshot");
  const shown = [F.quoted(r.err, "PREVIEW"), step("Show the user the PREVIEW lines.")];
  if (s.dryRun) return c.answer("done", [shown, step("Report that this was a dry run: nothing was migrated.")]);
  const state = { ...s, upTo, count, existing: /WARNING: Target repo already has issues/.test(r.err) };
  if (self === "0") return gateAsk(c, state, shown);
  c.save({ ...state, phase: "self" });
  return c.ask("migrate-issues.self-migration", {
    question: `WARNING: target (${s.root}) is the agents repo itself. Proceed ONLY for an intentional agents-repo Phase 3 self-migration.`,
    options: ["Proceed as agents-repo Phase 3", "Abort and fix the path"],
  }, [shown, c.then("self", "--result <proceed|abort>")]);
}

function gateAsk(c, s, shown = []) {
  c.save({ ...s, phase: "gate" });
  const existing = s.existing ? ' The repository already has issues: migrated issues permanently lose the "early issue numbers = history chronology" invariant.' : "";
  return c.ask("migrate-issues.dry-run-gate", {
    question: `Dry-run reviewed — proceed to ${STAGES[s.next].name}, or abort? Issue numbers it creates can never be taken back.${existing}`,
    options: ["proceed", "abort"],
  }, [shown, c.then("gate", "--result <proceed|abort>")]);
}

function halt(c, s, reason) {
  c.save({ ...s, phase: "end" });
  return stop(reason);
}

function self(c) {
  const s = at(c, "self");
  return c.result === "abort" ? halt(c, s, "the user stopped the migration of the agents repo itself") : gateAsk(c, s);
}

// stages(c, s) -> the next stage, and those after it up to one with a gate.
function stages(c, s) {
  const gated = STAGES.findIndex((x, i) => i >= s.next && x.gate);
  const last = gated < 0 ? STAGES.length - 1 : gated;
  const ack = `env MIGRATE_ACK_EXISTING_ISSUES=1 MIGRATE_ACK_UP_TO_ISSUE_N=${s.upTo} MIGRATE_ACK_SELF_COUNT_AT_ACK=${s.count}`;
  const following = STAGES[last + 1];
  c.save({ ...s, phase: "stage", next: last + 1 });
  return c.answer("run", [
    step(`Run each command as its own call: ${STAGES.slice(s.next, last + 1).map((x) => `${x.id} ${x.name}`).join(", then ")}. When one fails, show its output and pass failed at the last step.`),
    STAGES.slice(s.next, last + 1).map((x) => run(`${ack} ${tool("bin/github-issues/migration/orchestrate.sh", s.root, ...x.args)}`)),
    following && step(`Once the issues appear at the printed URL, ask with AskUserQuestion (metadata.source=${STAGE_GATE}): proceed to ${following.name}, or abort?`),
    c.then("stage", following ? "--result <proceed|abort|failed>" : "--result <proceed|failed>"),
  ]);
}

function gate(c) {
  const s = at(c, "gate");
  return c.result === "abort" ? halt(c, s, "the user stopped after the dry run; nothing was migrated") : stages(c, s);
}

function afterStage(c) {
  const s = at(c, "stage");
  if (c.result === "failed") halt(c, s, `a stage failed; to go on, ${AGAIN} with resume set to the id of that stage`);
  const following = STAGES[s.next];
  if (c.result === "abort") halt(c, s, `the user stopped the migration; to go on, ${AGAIN}${following ? ` with resume set to ${following.id}` : ""}`);
  if (following) return stages(c, s);
  c.save({ ...s, phase: "end" });
  return c.answer("done", [step("Report the migration as finished; the last stage committed and pushed to origin.")]);
}

F.runDriver({
  name: "migrate-issues",
  file: `${SCRIPTS}/migrate-issues-driver.js`,
  points: {
    start: { input: "text", run: start },
    target: { results: ["yes", "no"], run: target },
    self: { results: ["proceed", "abort"], run: self },
    gate: { results: ["proceed", "abort"], run: gate },
    stage: { results: ["proceed", "abort", "failed"], run: afterStage },
  },
}, process.argv.slice(2));
