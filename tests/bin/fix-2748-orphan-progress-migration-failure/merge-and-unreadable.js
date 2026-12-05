"use strict";
// Private cases of tests/bin/fix-2748-orphan-progress-migration-failure.js: M34-M40 (loose-list blocks,
// a created Plan files section, unreadable states, a bare <path> link).

const { caseBegin, caseEnd } = require("../../lib/harness");
const { test } = require("node:test");
const { noNewFailures } = require("../../lib/case-verdict");
const fs = require("fs");
const path = require("path");
const { M, planLines, writeOrphan, failureCount } = require("../fix-2748-orphan-progress-migration/shared");
const { PLANS, check, show, cli, why, progressOf, planOf, read, pinnedSid } = M;
const { count, setup, age, HOUR } = M;

// M34: in a loose list an indented child after a blank line stays in its item, so a child shared with
// a base fact under another parent is not deduped away; the whole new item is added and the orphan deleted.
caseBegin("facts-loose-list-child-kept-under-other-parent", "hooks/lib/temporary-migrations/orphan-progress-file/merge.js");
test("facts-loose-list-child-kept-under-other-parent", () => noNewFailures(failureCount, () => {
  const firstBody = M.firstText("m34-first").replace("- shared bullet\n", "- shared bullet\n- m34 parent A\n\n  - m34 shared child\n");
  const sids = setup("m34", { firstBody });
  writeOrphan(sids, M.downstreamText(sids.downstreamSid).replace("- downstream decision\n", "- downstream decision\n- m34 parent B\n\n  - m34 shared child\n"));
  const r = cli(["--apply"]);
  const out = read(progressOf(sids.firstSid));
  check("M34: --apply exits 0", () => (r.status === 0 ? undefined : why(r)));
  check("M34: the parent B item lands whole, its blank line and child included, beside the base parent A item", () => (count(out, "- m34 parent A\n\n  - m34 shared child\n") === 1
    && count(out, "- m34 parent B\n\n  - m34 shared child\n") === 1 && count(out, "  - m34 shared child\n") === 2 ? undefined : `User decisions=${show(String(out).split("### User decisions")[1])}`));
  check("M34: the orphan progress file is deleted", () => (!fs.existsSync(progressOf(sids.downstreamSid)) ? undefined : why(r)));
}));
caseEnd();

// M35: an identical whole loose item (blank lines and indented fenced code with an inner blank line) is deduped.
caseBegin("facts-identical-loose-block-not-duplicated", "hooks/lib/temporary-migrations/orphan-progress-file/merge.js");
test("facts-identical-loose-block-not-duplicated", () => noNewFailures(failureCount, () => {
  const loose = "- m35 parent\n\n  - m35 child\n\n  ```text\n  m35 code\n\n  m35 code after blank\n  ```\n";
  const sids = setup("m35", { firstBody: M.firstText("m35-first").replace("- shared bullet\n", () => `- shared bullet\n${loose}`) });
  writeOrphan(sids, M.downstreamText(sids.downstreamSid).replace("- downstream decision\n", () => `- downstream decision\n${loose}`));
  const r = cli(["--apply"]);
  const out = read(progressOf(sids.firstSid));
  check("M35: --apply exits 0", () => (r.status === 0 ? undefined : why(r)));
  check("M35: the identical loose item appears once and none of its lines is repeated", () => (count(out, loose) === 1 && count(out, "m35 child") === 1
    && count(out, "m35 code after blank") === 1 && count(out, "- downstream decision\n") === 1 ? undefined : `User decisions=${show(String(out).split("### User decisions")[1])}`));
  check("M35: the orphan progress file is deleted", () => (!fs.existsSync(progressOf(sids.downstreamSid)) ? undefined : why(r)));
}));
caseEnd();

// M36: a first_session_id progress file without a Plan files section gets one just before Facts to carry over.
caseBegin("plan-files-section-created-before-facts", "hooks/lib/temporary-migrations/orphan-progress-file/merge.js");
test("plan-files-section-created-before-facts", () => noNewFailures(failureCount, () => {
  const firstBody = M.firstText("m36-first").replace(`## Plan files\n\n- intent: ${planOf("m36-first", "intent")}\n\n`, "");
  const sids = setup("m36", { firstBody, downstreamPlans: { intent: "m36 downstream intent\n" } });
  const r = cli(["--apply"]);
  const out = read(progressOf(sids.firstSid));
  const lines = String(out).split(/\r?\n/);
  check("M36: the fixture base has no Plan files section", () => (!firstBody.includes("## Plan files") ? undefined : `base=${show(firstBody)}`));
  check("M36: --apply exits 0", () => (r.status === 0 ? undefined : why(r)));
  check("M36: exactly one Plan files section is created, before Facts to carry over", () => {
    const at = lines.indexOf("## Plan files");
    const facts = lines.indexOf("## Facts to carry over");
    return count(out, "## Plan files") === 1 && at >= 0 && facts > at ? undefined : `plan=${at} facts=${facts} first=${show(out)}`;
  });
  check("M36: the section carries the existing plan as - intent: <first_session_id plan path>", () => {
    const pl = planLines(out);
    return pl.length === 1 && pl[0] === `- intent: ${planOf(sids.firstSid, "intent")}` && read(planOf(sids.firstSid, "intent")) === "m36 downstream intent\n"
      ? undefined : `Plan files=${show(pl)}`;
  });
}));
caseEnd();

// corruptState(prefix) — setup(prefix) plus a state file that exists but is not JSON, with its own progress file.
function corruptState(prefix) {
  const sids = setup(prefix);
  const badSid = `${prefix}-corrupt`;
  fs.writeFileSync(M.F.statePath(badSid), "{ m37 not json");
  fs.writeFileSync(progressOf(badSid), M.downstreamText(badSid));
  age(progressOf(badSid), 2 * HOUR);
  return Object.assign({ badSid, line: `migrate-orphan-progress-files: ${badSid}: cannot read the state; its session chain was not migrated` }, sids);
}

// M37: in a full run an unreadable state is reported on stderr and makes the run exit 1; it is not listed as unknown.
caseBegin("unreadable-state-full-run-exits-1", "hooks/lib/temporary-migrations/orphan-progress-file/discover.js");
test("unreadable-state-full-run-exits-1", () => noNewFailures(failureCount, () => {
  const { firstSid, downstreamSid, badSid, line } = corruptState("m37");
  for (const args of [[], ["--apply"]]) {
    const label = args.length ? "--apply" : "the dry-run";
    const r = cli(args);
    const stderrLines = String(r.stderr).split(/\r?\n/);
    check(`M37 ${label}: exits 1 and reports the unreadable state on stderr`, () => (r.status === 1 && stderrLines.includes(line) ? undefined : `exit=${r.status} stderr=${show(r.stderr)}`));
    check(`M37 ${label}: the unreadable sid is not listed as (unknown)`, () => (!String(r.stdout).split("\n").some((l) => l.includes(badSid) && l.includes("(unknown)")) ? undefined : `stdout=${show(r.stdout)}`));
    if (!args.length) check("M37 the dry-run: the valid session chain is still reported", () => (String(r.stdout).includes(`${firstSid} <- ${downstreamSid}`) ? undefined : why(r)));
  }
  check("M37: --apply still migrates the valid session chain", () => (!fs.existsSync(progressOf(downstreamSid)) && pinnedSid(downstreamSid) === firstSid
    ? undefined : `orphan present=${fs.existsSync(progressOf(downstreamSid))} root_sid=${show(pinnedSid(downstreamSid))}`));
  check("M37: the unreadable state's progress file is kept", () => (read(progressOf(badSid)) === M.downstreamText(badSid) ? undefined : "changed or removed"));
}));
caseEnd();

// M38: a --session run of another, valid session chain does not report the unreadable state and exits 0.
caseBegin("unreadable-state-not-reported-with-session", "hooks/lib/temporary-migrations/orphan-progress-file/discover.js");
test("unreadable-state-not-reported-with-session", () => noNewFailures(failureCount, () => {
  const { firstSid, downstreamSid, badSid } = corruptState("m38");
  for (const args of [["--session", downstreamSid], ["--apply", "--session", downstreamSid]]) {
    const r = cli(args);
    check(`M38 ${args.join(" ")}: exits 0 with no unreadable-state report`, () => (r.status === 0 && !String(r.stderr).includes("cannot read the state")
      && !String(r.stdout).includes(badSid) ? undefined : `exit=${r.status} stdout=${show(r.stdout)} stderr=${show(r.stderr)}`));
  }
  check("M38: the own session chain is migrated", () => (!fs.existsSync(progressOf(downstreamSid)) && pinnedSid(downstreamSid) === firstSid ? undefined : "not migrated"));
}));
caseEnd();

// M39: a --session run whose own sid has the unreadable state reports it on stderr and exits 1.
caseBegin("unreadable-state-reported-for-own-session", "hooks/lib/temporary-migrations/orphan-progress-file/discover.js");
test("unreadable-state-reported-for-own-session", () => noNewFailures(failureCount, () => {
  const { badSid, line } = corruptState("m39");
  for (const args of [["--session", badSid], ["--apply", "--session", badSid]]) {
    const r = cli(args);
    check(`M39 ${args.join(" ")}: exits 1 and reports the unreadable state on stderr`, () => (r.status === 1 && String(r.stderr).split(/\r?\n/).includes(line)
      ? undefined : `exit=${r.status} stdout=${show(r.stdout)} stderr=${show(r.stderr)}`));
  }
  check("M39: the unreadable state's progress file is kept", () => (read(progressOf(badSid)) === M.downstreamText(badSid) ? undefined : "changed or removed"));
}));
caseEnd();

// M40: a bare angle-bracket Plan files value <path> counts as existing only when <path> is an existing plan.
caseBegin("plan-files-line-bare-angle-bracket", "hooks/lib/temporary-migrations/orphan-progress-file/merge.js");
test("plan-files-line-bare-angle-bracket", () => noNewFailures(failureCount, () => {
  for (const { name, want } of [{ name: "existing", want: true }, { name: "nonexistent", want: false }]) {
    const prefix = `m40-${name}`;
    const sids = setup(prefix, { downstreamPlans: { detail: `${name} detail\n` } });
    const target = want ? planOf(sids.downstreamSid, "detail") : path.join(PLANS, `${prefix}-missing.md`);
    const line = `- detail: <${target}>`;
    writeOrphan(sids, M.downstreamText(sids.downstreamSid).replace(/- intent: .*\n- outline: .*\n- detail: .*\n/, () => `${line}\n`));
    const r = cli(["--apply"]);
    const lines = planLines(read(progressOf(sids.firstSid))).filter((l) => l.startsWith("- detail:"));
    const carried = lines.length === 1 && lines[0].includes(`${sids.firstSid}-detail.md`);
    check(`M40 ${name}: ${show(line)} is ${want ? "carried as <first>-detail.md" : "dropped"}`, () => (r.status === 0 && (want ? carried : lines.length === 0)
      ? undefined : `${why(r)} detail lines=${show(lines)}`));
  }
}));
caseEnd();
