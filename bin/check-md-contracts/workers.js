"use strict";

// Worker contracts: the statuses a skill branches on and the payload keys it builds, against the
// worker modules and hooks/lib/worker-dispatch-registry.js.

const md = require("./md");

const WORKERS = "bin/worker-dispatch/workers";
const DISPATCH = "skills/_shared/commit-push-dispatch.md";
const HANDOFF = "skills/_shared/handoff-record.md";
const BACKUP_SKILL = "skills/worktree-end/SKILL.md";
const COPY_SKILL = "skills/worktree-start/SKILL.md";
const STAGE_SKILL = "skills/issue-close-stage/SKILL.md";
const FINALIZE_SKILL = "skills/issue-close-finalize/SKILL.md";

// The quoted values a worker module assigns to `status`, including both arms of a ternary.
const STATUS_RE = /status\s*[:=]\s*(?:[^?\n"`]*\?\s*"(\w+)"\s*:\s*)?"(\w+)"/g;
const ON_RE = /^On `(\w+)`(?: or `(\w+)`)?/gm;

function commitPushStatuses(tree) {
  const files = tree.files.filter((rel) => rel === `${WORKERS}/commit-push.js` || rel.startsWith(`${WORKERS}/commit-push/`));
  const text = files.map((rel) => tree.need(rel)).join("\n");
  const found = [STATUS_RE, /finish\(\s*"(\w+)"/g, /const STATUS = "(\w+)"/g].flatMap((re) => md.captured(text, re));
  // "ok" is the internal success of one step, never a worker result.
  return [...new Set(found)].filter((s) => s !== "ok");
}

function commitPushOutcomes(tree) {
  const outcomes = (md.section(tree.need(DISPATCH), "Outcomes") || []).join("\n");
  const out = md.setDiff(DISPATCH, "commit-push outcomes", md.captured(outcomes, ON_RE), commitPushStatuses(tree));
  const blocked = outcomes.split("\n").filter((l) => /record blocked/i.test(l)).flatMap((l) => md.captured(l, /^On `(\w+)`(?: or `(\w+)`)?/g));
  const row = md.lines(tree.need(HANDOFF)).find((l) => l.includes("commit-push-dispatch.md` outcome is")) || "";
  const listed = md.captured(row.split("outcome is")[1]?.split("|")[0] || "", /`(\w+)`/g);
  return out.concat(md.setDiff(HANDOFF, `commit-push:blocked outcomes (blocked in ${DISPATCH})`, listed, blocked));
}

function worktreeStatuses(tree) {
  const copy = md.captured(tree.need(`${WORKERS}/worktree-copy.js`), STATUS_RE);
  const out = md.setDiff(COPY_SKILL, "worktree-copy statuses", md.captured(tree.need(COPY_SKILL), /`status: (\w+)`/g), copy);
  const backup = md.captured(tree.need(`${WORKERS}/worktree-backup.js`), STATUS_RE);
  const we5 = (md.section(tree.need(BACKUP_SKILL), "WE-5*") || []).join("\n");
  const used = md.captured(we5, /`status: (\w+)`/g);
  if (used.length === 0) out.push({ file: BACKUP_SKILL, message: "WE-5 branches on no `status: X`" });
  for (const s of used.filter((v) => !backup.includes(v))) out.push({ file: BACKUP_SKILL, message: `branches on status ${s}, worktree-backup never returns it` });
  const modes = enumOf(tree, "worktree-backup", "mode");
  return out.concat(md.setDiff(BACKUP_SKILL, "worktree-backup modes", md.captured(we5, /`mode: "(\w+)"`/g), modes));
}

function closeStatuses(tree) {
  const out = [];
  // Any worker's reply can also carry the dispatcher's own refusal status.
  const refusal = md.captured(tree.need("bin/worker-dispatch/emit.js"), STATUS_RE);
  for (const [file, worker] of [[STAGE_SKILL, "issue-close-stage"], [FINALIZE_SKILL, "issue-close-finalize"]]) {
    const vocabulary = tree.module(`${WORKERS}/${worker}.js`).STATUS_VOCABULARY;
    const got = md.lines(tree.need(file)).flatMap((l) => {
      if (l.startsWith("Status mapping:")) return md.captured(l, /(?:: |; )`(\w+)` →/g);
      return /^On .*(status|`failed`:)/.test(l) ? md.captured(l, /On `(\w+)`(?: or `(\w+)`)?/g) : [];
    });
    out.push(...md.setDiff(file, `${worker} statuses`, [...new Set(got)], [...new Set([...vocabulary, ...refusal])]));
  }
  return out;
}

const spec = (tree, worker) => tree.module("hooks/lib/worker-dispatch-registry.js").workers[worker].payloadSpec;
const enumOf = (tree, worker, key) => String(spec(tree, worker)[key]?.type || "").replace(/^enum:/, "").split("|");

const PAYLOAD_LINE = /(?:Payload keys[^:]*:|carries:|with payload|Payload:)(.*)$/;
const PAYLOADS = [
  [DISPATCH, "commit-push"],
  [STAGE_SKILL, "issue-close-stage"],
  [FINALIZE_SKILL, "issue-close-finalize"],
  [BACKUP_SKILL, "worktree-backup"],
  [COPY_SKILL, "worktree-copy"],
];

// payloadKeys(line) → the keys one payload sentence names (parenthetical notes dropped).
function payloadKeys(line) {
  let bare = line;
  for (let prev = null; prev !== bare; ) {
    prev = bare;
    bare = bare.replace(/\([^()]*\)/g, "");
  }
  const m = PAYLOAD_LINE.exec(bare);
  if (!m) return [];
  return md.backticks(m[1].split(/\.\s/)[0]).map((t) => /^([a-z][a-z0-9_]*)(?::.*)?$/.exec(t)?.[1]).filter(Boolean);
}

function workerPayloads(tree) {
  const out = [];
  for (const [file, worker] of PAYLOADS) {
    const known = spec(tree, worker);
    const lineList = md.lines(tree.need(file)).filter((l) => payloadKeys(l).length > 0);
    if (lineList.length === 0) out.push({ file, message: `has no ${worker} payload key sentence` });
    const byPhase = worker === "issue-close-finalize" ? tree.module(`${WORKERS}/${worker}.js`).REQUIRED_BY_PHASE : null;
    for (const line of lineList) {
      const keys = payloadKeys(line);
      for (const k of keys.filter((k) => !Object.hasOwn(known, k))) out.push({ file, message: `payload key ${k} is not in the ${worker} payloadSpec` });
      const phase = /`phase: "(\w+)"`/.exec(line)?.[1];
      if (byPhase && !byPhase[phase]) out.push({ file, message: `payload sentence names no known phase: ${phase}` });
      const required = Object.keys(known).filter((k) => known[k].required).concat((byPhase && byPhase[phase]) || []);
      // The dispatcher derives the derived-* keys itself; a skill never passes them.
      for (const k of required.filter((k) => !keys.includes(k) && !String(known[k]?.type).startsWith("derived"))) out.push({ file, message: `${worker} payload lacks the required key ${k}` });
    }
  }
  const finalize = tree.need(FINALIZE_SKILL);
  for (const key of ["phase", "g5_decision"]) {
    const values = enumOf(tree, "issue-close-finalize", key);
    for (const v of md.captured(finalize, new RegExp(`\\b${key}(?:=|: ")(\\w+)`, "g"))) {
      if (!values.includes(v)) out.push({ file: FINALIZE_SKILL, message: `${key} ${v} is not one of ${md.fmt(values)}` });
    }
  }
  return out;
}

module.exports = {
  checks: {
    "commit-push-outcomes": commitPushOutcomes,
    "worktree-worker-status": worktreeStatuses,
    "close-worker-status": closeStatuses,
    "worker-payload": workerPayloads,
  },
};
