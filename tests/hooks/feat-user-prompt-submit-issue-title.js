"use strict";
// tests/hooks/feat-user-prompt-submit-issue-title.js
// Tests: hooks/user-prompt-submit-issue-title.js, hooks/user-prompt-submit-issue-title/target.js, hooks/user-prompt-submit-issue-title/title.js, hooks/user-prompt-submit-issue-title/record.js, hooks/lib/session-name.js, bin/session-name, hooks/session-start.js
// Tags: TL1, TL2, scope:common, user-prompt-submit, session-title, issue-title, pm-session, issue-3152, issue-3203, issue-3026, issue-3258
// #299: a wf-init session gets "#N <issue title>" via hookSpecificOutput.sessionTitle. Assumed API:
// run(input, deps) from the entry; deps = {fetchTitle(ref) -> string|null, now() -> ms, spawnSync};
// without fetchTitle the hook runs originUrl + tracker.issueTitle with deps.spawnSync. Constants
// ORIGIN_TIMEOUT_MS / TRACKER_TIMEOUT_MS / MAX_ATTEMPTS / COOLDOWN_MS: entry first, else title.js.
// Dispatcher only (Pattern A): fixtures and cases live in ./feat-user-prompt-submit-issue-title/.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// TL3 gap: the real VS Code / Claude app rendering of sessionTitle is not observed (the output
// shape rests on the user's own client check), nor real gh / glab against a live forge.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via
// bin/check-verification-gate.sh category: hook-registration.

const restore = isolate();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "issue-title-"));
const DIR = path.join(__dirname, "feat-user-prompt-submit-issue-title");
const { makeFixtures } = require(path.join(DIR, "fixtures.js"));
const target = require(path.join(DIR, "target-cases.js"));
const budget = require(path.join(DIR, "budget-cases.js"));
const record = require(path.join(DIR, "record-cases.js"));
const output = require(path.join(DIR, "output-cases.js"));
const forge = require(path.join(DIR, "forge-cases.js"));
const names = require(path.join(DIR, "name-cases.js"));
const resume = require(path.join(DIR, "resume-cases.js"));
const pmNames = require(path.join(DIR, "pm-name-cases.js"));
const cliCases = require(path.join(DIR, "session-name-cli-cases.js"));
const lengthCases = require(path.join(DIR, "length-cases.js"));
const manualCases = require(path.join(DIR, "manual-title-cases.js"));
const homeCases = require(path.join(DIR, "home-cache-cases.js"));
const F = makeFixtures(tmp);
// #2668 CLI cases share the fake gh / glab and child env of the find-peer tests.
const P = require(path.join(__dirname, "..", "bin", "feature-2668-find-peer", "fixtures.js")).makeFixtures(path.join(tmp, "cli"));
after(() => { F.restoreEnv(); fs.rmSync(tmp, { recursive: true, force: true }); restore(); });

caseBegin("H1 wf-init prompt forms decide the target and the refs", "hooks/user-prompt-submit-issue-title/target.js");
target.promptForms(F);
caseEnd();

caseBegin("H2-H3 later prompts follow the begun mark; cache and non-targets spawn nothing", "hooks/user-prompt-submit-issue-title/target.js");
target.begunMark(F);
target.cacheAndNonTarget(F);
caseEnd();

caseBegin("H4 the real spawn path stays inside the 10 s hook budget", "hooks/user-prompt-submit-issue-title/title.js");
budget.budget(F);
caseEnd();

caseBegin("H4b the title read takes what the hook budget leaves and reuses the writer's origin", "hooks/user-prompt-submit-issue-title/title.js");
budget.hookBudget(F);
caseEnd();

caseBegin("H5 failed fetches cool down and give up after MAX_ATTEMPTS", "hooks/user-prompt-submit-issue-title/title.js");
budget.cooldown(F);
caseEnd();

caseBegin("H6-H8 chain record, unconfirmed roots and the last-emitted comparison", "hooks/user-prompt-submit-issue-title/record.js");
record.chainRecord(F);
record.unconfirmedRoots(F);
record.lastEmitted(F);
caseEnd();

caseBegin("H9 fail-open in run and in the hook process", "hooks/user-prompt-submit-issue-title.js");
output.failOpen(F);
caseEnd();

caseBegin("H10 title formatting", "hooks/user-prompt-submit-issue-title/title.js");
output.formatting(F);
caseEnd();

caseBegin("H11 the hook routes through the forge of the origin, never a silent GitHub fallback", "hooks/user-prompt-submit-issue-title/title.js");
forge.forgeRouting(F);
caseEnd();

caseBegin("H12 a traversal session_id or first_session_id writes nothing and emits nothing", "hooks/user-prompt-submit-issue-title/record.js");
record.traversal(F);
caseEnd();

caseBegin("H13 a POSIX drive-letter stdin cwd is normalized before git runs", "hooks/user-prompt-submit-issue-title/title.js");
output.posixCwd(F);
caseEnd();

caseBegin("H14 the record keeps 20 titles / failures and a success clears the failure", "hooks/user-prompt-submit-issue-title/title.js");
output.recordCaps(F);
caseEnd();

caseBegin("H15 a project-local GITLAB_HOSTNAME routes a self-hosted origin to glab --hostname", "hooks/user-prompt-submit-issue-title/title.js");
forge.selfHosted(F);
caseEnd();

caseBegin("H16 a project-local FORGE_TRACKER picks the tracker over the codehost", "hooks/user-prompt-submit-issue-title/title.js");
forge.trackerPin(F);
caseEnd();

caseBegin("N1-N3 session names, the suffix and PM prefix regexes, and the pm-init argument split", "hooks/lib/session-name.js");
names.compose(F);
names.regexes(F);
names.pmArgs(F);
caseEnd();

caseBegin("N4 the hook names a UUID session: work, none once, never over an emitted name", "hooks/user-prompt-submit-issue-title/title.js");
names.hookNames(F);
caseEnd();

caseBegin("N5 bin/session-name pm prints the hook's tagged name; work keeps its tag-less refs", "bin/session-name");
cliCases.cli(F, P);
caseEnd();

caseBegin("P1-P5 a PM session is named by its tag and assignment, by its objective at 0 refs or archived", "hooks/user-prompt-submit-issue-title/target.js");
pmNames.pmNames(F);
caseEnd();

caseBegin("PO1-PO3 the hook process wires the PM writer: block, context with title, fail-open", "hooks/user-prompt-submit-issue-title.js");
pmNames.pmOutput(F);
caseEnd();

caseBegin("L1-L8 every session name stays within NAME_MAX and shows home-repo refs as #N", "hooks/lib/session-name.js");
lengthCases.lengths(F);
lengthCases.homeDisplay(F);
caseEnd();

caseBegin("L9 a PM name is never null: refs stay, the title falls back to the objective", "hooks/user-prompt-submit-issue-title/title.js");
lengthCases.pmNoNull(F);
caseEnd();

caseBegin("L10 bin/session-name pm agrees with the hook and keeps its exit routes", "bin/session-name");
lengthCases.cliAgrees(F, P);
caseEnd();

caseBegin("MT1-MT6 the manual name is read from the anchor, the window and the growth, else in full", "hooks/user-prompt-submit-issue-title/title.js");
manualCases.manualTitle(F);
caseEnd();

caseBegin("MT7-MT8 the hook keeps a manual name and gives the none name once its anchor is gone", "hooks/user-prompt-submit-issue-title/title.js");
manualCases.manualHook(F);
caseEnd();

caseBegin("MT9 readRecord drops a mistyped manual", "hooks/user-prompt-submit-issue-title/record.js");
manualCases.manualRecord(F);
caseEnd();

caseBegin("HC1-HC6 the home repo is cached by the repo config's stat and refreshed when it changes", "hooks/user-prompt-submit-issue-title/title.js");
homeCases.homeCache(F);
caseEnd();

caseBegin("N6 SessionStart new / resume give the name again only while it is still ours", "hooks/session-start.js");
resume.resumeNames(F);
caseEnd();
