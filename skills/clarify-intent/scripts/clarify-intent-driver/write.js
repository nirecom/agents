"use strict";
// --at type and write of clarify-intent-driver.js: the deliverable type, the other repositories, then what intent.md takes.

const F = require("../../../../bin/lib/skill-driver/frame");
const { ISSUE_BODY_SECTION } = require("../../../../bin/workflow/lib/workflow-init/phases/write-context");
const { load, unique, refsIn, split, clean, planText, intentPath, primaryRepo, fullRef } = require("./common");

const { step, run, cont, line, raw, tool, need } = F;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

const isMeta = (s) => s.baseline === "wf-meta" || s.candidates.some((k) => k.decomp_verdict === "wf-meta" && s.picked.includes(k.number));

function closeInterview(c, s) {
  return isMeta(s) ? askType(c, s) : toRefs(c, s);
}

function askType(c, s) {
  c.save({ ...s, phase: "type" });
  return c.ask("clarify-intent.wf-meta-confirm", { question: "Proceed in WF-META mode (planning only, no implementation this session)?",
    options: ["yes: WF-META (planning only)", "no: WF-CODE (implement this session)"] },
  [raw(`SIGNALS: ${clean((s.signals || []).join(", ")) || "none"}`),
    step("Before the dialog: list the sub-deliverables in the main conversation (skills/_shared/judge-decomposition.md) and announce the question."),
    c.then("type", "--result <yes|no>")]);
}

function type(c) {
  if (c.result !== undefined) return toRefs(c, { ...load(c, "type"), meta: c.result === "yes" });
  const s = load(c, "type", "refs", "paths", "write");
  return s.phase === "type" ? askType(c, s) : resume(c, s);
}

// section(text, heading, next): the lines between two headings the context writer sets; a quoted heading ends nothing.
function section(text, heading, next) {
  const lines = text.split(/\r?\n/);
  const from = lines.indexOf(`## ${heading}`);
  if (from < 0) return "";
  const to = lines.indexOf(`## ${next}`, from + 1);
  return lines.slice(from + 1, to < 0 ? undefined : to).join("\n");
}

function contextRefs(c, s) {
  const context = planText(c, "context") || "";
  const text = [["User initial prompt", ISSUE_BODY_SECTION.heading], [ISSUE_BODY_SECTION.heading, ISSUE_BODY_SECTION.next]]
    .map(([heading, next]) => section(context, heading, next)).join("\n");
  const names = new Map();
  const nameOf = (repo) => {
    if (repo.includes("/")) return repo;
    if (!names.has(repo)) {
      const r = F.exec("gh", ["repo", "view", repo, "--json", "owner,name", "--jq", '.owner.login + "/" + .name']);
      names.set(repo, r.code === 0 && REPO_RE.test(r.out.trim()) ? r.out.trim() : "");
    }
    return names.get(repo);
  };
  const full = refsIn(text).map(split).filter((r) => r.repo).map((r) => ({ ...r, repo: nameOf(r.repo) })).filter((r) => r.repo);
  return unique(full.map((r) => fullRef(`${r.repo}#${r.number}`, s.primary))).filter((ref) => split(ref).repo && !s.closes.includes(ref));
}

function toRefs(c, given) {
  const primary = primaryRepo();
  const s = { ...given, primary, closes: unique(given.closes.map((ref) => fullRef(ref, primary))), worktrees: {} };
  return nextRef(c, { ...s, refs: contextRefs(c, s) });
}

function nextRef(c, s) {
  if (s.refs.length === 0) return nextPath(c, s);
  c.save({ ...s, phase: "refs" });
  return c.ask("clarify-intent.closes-issues-add", { question: `A reference to ${s.refs[0]} was found in the context. Add this issue to the issues of this session? The merge closes it.`,
    options: ["add: add it", "skip: leave it out"] }, [c.then("write", "--result <add|skip>")]);
}

const siblings = (s) => unique(s.closes.map((ref) => split(ref).repo).filter(Boolean));

function nextPath(c, s) {
  const repo = siblings(s).find((r) => s.worktrees[r] === undefined);
  if (repo === undefined) return toWrite(c, s);
  c.save({ ...s, phase: "paths" });
  return c.ask("clarify-intent.sibling-worktree-path", { question: `The session contains an issue from ${repo}. What is the absolute path of the linked worktree for that repository?`,
    options: ["There is none", "I type the absolute path (free text)"] }, [c.then("write", "--result answered --input <file with the path, empty when there is none>")]);
}

function toWrite(c, s) {
  const intent = intentPath(c);
  c.save({ ...s, phase: "write" });
  const paths = Object.entries(s.worktrees);
  return c.answer("write", [line("INTENT_PATH", intent), line("CLOSES_ISSUES", s.closes.join(",")),
    paths.map(([repo, dir]) => raw(dir ? `WORKTREE: ${repo} ${dir}` : `CONSTRAINT: ${repo} sibling worktree absent`)),
    s.meta && run(tool("bin/workflow/set-deliverable-type", c.sid, "wf-meta")),
    step(`Write INTENT_PATH with the Write tool, no mkdir, by skills/clarify-intent/reference/intent-md-schema.md: CLOSES_ISSUES in \`## Issues\`, ${
      paths.length > 0 ? "each WORKTREE line in `## worktrees`, each CONSTRAINT line in `## Constraints`, " : ""}the CLASS_MEMBER lines in \`## Class members\`.`),
    cont(tool("bin/issue-snapshot", { "--session": c.sid })),
    step("Review the written intent by the \"Self-review\" section of the skill."),
    c.then("gate")]);
}

const resume = (c, s) => ({ refs: nextRef, paths: nextPath, write: toWrite }[s.phase](c, s));

function write(c) {
  if (c.result === undefined) return resume(c, load(c, "refs", "paths", "write"));
  if (c.result !== "answered") {
    const s = load(c, "refs");
    const [ref, ...refs] = s.refs;
    return nextRef(c, { ...s, refs, closes: c.result === "add" ? [...s.closes, ref] : s.closes });
  }
  const s = load(c, "paths");
  const repo = siblings(s).find((r) => s.worktrees[r] === undefined);
  need(repo !== undefined, "no repository is waiting for its worktree path");
  const dir = clean(c.input.trim().split(/\r?\n/)[0]);
  return nextPath(c, { ...s, worktrees: { ...s.worktrees, [repo]: dir } });
}

module.exports = { closeInterview, type, write };
