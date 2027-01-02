"use strict";
// release-part deliver — records the PR that released the current release part (#2581).

const fs = require("node:fs");
const S = require("./session");

const ENV_FILE = "final-report-env.json";

function readEnv(sid) {
  const { controlPath } = S.fromRoot("hooks/workflow-state/state-io/control-dir.js");
  const file = controlPath(sid, ENV_FILE);
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    return S.refuse(`${file} cannot be read (${e.code || "not JSON"}); run capture-env.sh again, then this command`);
  }
}

// historyNotes(file) -> the body of `## History Notes`; "" when the release left no notes.
function historyNotes(file) {
  if (!file) return "";
  let text;
  try {
    text = fs.readFileSync(S.gitLib.toWindowsPath(file), "utf8");
  } catch (e) {
    return S.refuse(`the notes backup ${file} cannot be read (${e.code}); restore it, then run the command again`);
  }
  return sectionOf(text, "History Notes");
}

// sectionOf(text, title) -> the body under `## <title>`; "" when there is none.
function sectionOf(text, title) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === `## ${title}`);
  if (start === -1) return "";
  const length = lines.slice(start + 1).findIndex((l) => /^##\s/.test(l));
  return lines.slice(start + 1, length === -1 ? undefined : start + 1 + length).join("\n").trim();
}

function envFromCheckout(o) {
  const env = readEnv(o.envSession || o.session);
  const branch = S.branchOf(process.cwd());
  if (!env.PR_NUMBER || !env.MERGE_SHA) S.refuse("the final report env names no merged PR (PR_NUMBER or MERGE_SHA is empty); run capture-env.sh again after the merge");
  if (env.BRANCH !== branch) S.refuse(`the final report env is of branch ${env.BRANCH}, and this worktree is on ${branch || "no branch"}; run the command from the worktree that was merged`);
  return env;
}

function run(o) {
  const { view } = S.declared(o.session);
  const env = o.pr ? S.mergedPr(process.cwd(), o.pr) : envFromCheckout(o);
  const part = view.current;
  const own = view.delivered.find((d) => d.part === part);
  const number = String(env.PR_NUMBER);
  const taken = view.delivered.find((d) => d.part !== part && String(d.env.PR_NUMBER) === number);
  if (taken) S.refuse(`PR ${number} is already recorded as release part ${taken.part}`);
  if (own && String(own.env.PR_NUMBER) !== number) S.refuse(`release part ${part} is already recorded with PR ${own.env.PR_NUMBER}, not ${number}`);
  const done = [`DELIVERED=${part}`, `PR=${number}`];
  if (own) return done;
  const event = { kind: "release_part_delivered", part, env, history_notes: historyNotes(env.NOTES_BACKUP_PATH), ...S.ORIGIN };
  S.io.appendEvents(o.session, [event]);
  return done;
}

module.exports = { run, sectionOf, ENV_FILE };
