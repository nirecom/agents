"use strict";
// --at dispatch and record of issue-create-driver.js: what the filing command answered, and the records after it.
// A finding may be recorded as filed only when its own issue exists, so an exit 1 or 3 of one filing records nothing.

const fs = require("node:fs");
const F = require("../../../../bin/lib/skill-driver/frame");
const { SCRIPTS, load, keyArgs, planFile, end } = require("./common");

const { step, line, cont, quoted, raw, tool, linesOf, isObject } = F;
const NOTIFIED = new Set(["reopen", "make-parent", "bulk-sub-of"]);

// The path of a reopened issue in this workflow; nothing when its labels cannot be read.
function reopenPath(s) {
  const r = F.exec("gh", ["issue", "view", s.target, "--repo", s.repo, "--json", "labels"]);
  let labels;
  try {
    ({ labels } = JSON.parse(r.out));
  } catch (_e) {
    labels = undefined;
  }
  if (r.code !== 0 || !Array.isArray(labels)) return [step(`The labels of #${s.target} cannot be read: look them up, then go on by the "After a reopen" section of the skill.`)];
  const clarified = labels.some((l) => isObject(l) && l.name === "intent:clarified");
  return [line("PATH_DECISION", clarified ? "A" : "B"), step(`Go on with #${s.target} by that path ("After a reopen" section of the skill).`)];
}

function notFiled(c, s, code, urls) {
  const body = quoted(c.input, "OUTPUT");
  if (code === 0) return end(c, s, "the filing exited 0 without an issue URL; look at the tracker before any retry", body);
  if (code === 3) return end(c, s, `#${s.target} is reopened but the finding comment failed; report it and leave the notes entry unmarked`, body);
  if (urls.length > 0) return end(c, s, `the filing exited ${code} after it created the issue shown; report that issue and never file this finding again`, body);
  if (/^https:\/\/\S+\/issues\/\d+/m.test(c.input) || /https:\/\/\S+\/issues\/\d+/.test(c.input)) {
    return end(c, s, `the filing exited ${code}, and its output names an issue; report it and never file this finding again`, body);
  }
  return end(c, s, code === 2 ? "the filing refused its arguments or its parent issue (exit 2); nothing was created"
    : `the filing failed (exit ${code}); nothing was created as far as its output says, so check the tracker before a retry`, body);
}

function dispatch(c) {
  const s = load(c, "dispatch");
  const code = Number(c.result);
  const urls = linesOf(c.input).map((l) => l.trim()).filter((l) => /^https:\/\/\S+\/issues\/\d+$/.test(l));
  const filed = code === 0 ? urls.length > 0 : (s.verdict === "bulk-sub-of" && urls.length > 0) || (s.verdict === "make-parent" && urls.length > 1);
  if (!filed) return notFiled(c, s, code, urls);

  const out = planFile(c, "issue-create-dispatch.txt");
  fs.writeFileSync(out, c.input);
  c.save({ ...s, phase: "record" });
  const isBulk = s.verdict === "bulk-sub-of";
  return c.answer("run", [
    code === 0 ? [] : [quoted(c.input, "OUTPUT"), step(`The filing exited ${code} after creating the issues shown: report them and what failed, and never file them again${isBulk ? "; the manifest is kept for the other rows" : ""}.`)],
    cont(tool(`${SCRIPTS}/run-phase5-record.sh`, s.verdict, "auto", s.title, s.manifest, { "--input-file": out, "--remove-manifest": isBulk && code === 0 }, ...keyArgs(s))),
    code === 0 && NOTIFIED.has(s.verdict) ? [cont(tool("bin/pm-notify", "next")), step("When it printed a SEND line, go on with skills/_shared/pm-notify.md.")] : [],
    c.then("record", "--input <file with the stdout of run-phase5-record.sh, unchanged>"),
    code === 0 && s.verdict === "reopen" ? reopenPath(s) : []]);
}

function record(c) {
  const s = load(c, "record");
  const unsettled = linesOf(c.input).filter((l) => l.startsWith("finding-key unsettled:"));
  c.save({ ...s, phase: "done" });
  return c.answer("stop", unsettled.map(raw), { reason: "the issue is filed and recorded; this skill is finished",
    hint: unsettled.length > 0 ? "Relay each finding-key unsettled line to the user unchanged." : "Return to the caller." });
}

module.exports = { dispatch, record };
