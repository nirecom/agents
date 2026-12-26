"use strict";
// Case tables of tests/hooks/feature-2708-auditor-write-guard.js: command text, script paths and
// Write targets. Data only; nothing here is executed as a command. A read-only row was checked
// against hooks/bash-guard/readonly-class.js before it was listed.

const R = "--repo example-owner/example-repo";

// readCommands(root) -> [label, command]: each passes for the auditor.
const readCommands = (root) => [
  ["gh issue view --json", "gh issue view 12 --json title"],
  ["gh issue view with the agent's fields", `gh issue view 12 ${R} --json number,title,body,labels,comments,state`],
  ["gh issue view with a single-quoted --jq", "gh issue view 12 --json title --jq '.title'"],
  ["gh issue list", "gh issue list --state open --limit 20 --json number,title"],
  ["gh issue list with > in a double-quoted --jq", 'gh issue list --state open --json number --jq ".[] | select(.number > 1)"'],
  ["gh issue list with > and < in a single-quoted --jq", "gh issue list --state open --json number --jq '.[] | select(.number > 1 and .number < 9)'"],
  ["cat", "cat a.txt"],
  ["gh pr view", `gh pr view 34 ${R} --json number,state,mergedAt,title,body,files`],
  ["gh api implicit GET", "gh api repos/example-owner/example-repo/issues/12"],
  ["gh api explicit GET", "gh api -X GET repos/example-owner/example-repo/issues/12"],
  ["gh api GET with a single-quoted --jq", "gh api repos/example-owner/example-repo/issues/12 --jq '.title'"],
  ["git log", "git log --oneline -5"],
  ["git -C log --grep, double-quoted number", `git -C ${root} log --grep "#12"`],
  ["git log --grep, single-quoted regex", `git -C ${root} log -E --grep '^(fix|feat)\\(#12\\)' --oneline`],
  ["git show", "git show HEAD --stat"],
  ["git show <rev>:<path>", "git show HEAD:bin/sweep-issues/pipeline.js"],
];

// WRITE_COMMANDS -> [label, command]: each is refused for the auditor and passes for everyone else.
const WRITE_COMMANDS = [
  ["gh issue close", "gh issue close 12"],
  ["gh issue comment", "gh issue comment 12 --body x"],
  ["gh issue edit", "gh issue edit 12 --add-label x"],
  ["gh issue create", "gh issue create --title x --body y"],
  ["gh issue reopen", "gh issue reopen 12"],
  ["gh pr merge", "gh pr merge 34 --merge"],
  ["gh pr comment", "gh pr comment 34 --body x"],
  ["gh api -X PATCH", "gh api -X PATCH repos/example-owner/example-repo/issues/12"],
  ["gh api -X POST", "gh api -X POST repos/example-owner/example-repo/issues/12/comments"],
  ["gh api --method DELETE", "gh api --method DELETE repos/example-owner/example-repo/issues/comments/1"],
  ["gh api -f (implicit POST)", "gh api repos/example-owner/example-repo/issues -f title=x"],
  ["gh api -F (implicit POST)", "gh api repos/example-owner/example-repo/issues -F title=x"],
  ["gh api --input (implicit POST)", "gh api repos/example-owner/example-repo/issues --input x.json"],
  ["gh api graphql mutation", "gh api graphql -f query='mutation { closeIssue(input: {issueId: \"x\"}) { clientMutationId } }'"],
  ["git commit", "git commit -m x"],
  ["git push", "git push origin main"],
  ["git checkout", "git checkout main"],
  ["git branch -D", "git branch -D x"],
  ["git log --output", "git log --output=x.txt"],
  ["git -c alias running a shell", "git -c alias.x='!touch y' x"],
  ["rm", "rm x.txt"],
  ["touch", "touch x.txt"],
  ["curl -X POST", "curl -X POST https://api.example.com/x"],
  ["node -e", "node -e 'require(\"fs\").writeFileSync(\"x\", \"\")'"],
  ["bash -c", "bash -c 'touch x.txt'"],
  ["a test file run directly", "bash tests/hooks/stdin-read-failure-policy.sh"],
  ["find -delete", "find . -name x -delete"],
  // Glued redirects: the parser keeps each inside one argument, so no redirect is reported.
  ["cat, glued redirect", "cat a.txt>b.txt"],
  ["cat, glued append", "cat a.txt>>b.txt"],
  ["cat, glued <>", "cat a<>b"],
  ["cat, redirect glued to a closing quote", 'cat "a">x'],
  ["git log, redirect glued to an option", "git log --oneline>x"],
  ["git log, redirect with a two-digit fd", "git log -1 10>x"],
  ["gh issue view, redirect glued to the --jq value", "gh issue view 1 --json body --jq .body>C:/tmp/notes.txt"],
];

const SEPARATED = [
  ["environment prefix", (c) => `GH_TOKEN=x ${c}`],
  ["env wrapper", (c) => `env A=1 ${c}`],
  ["&& write", (c) => `${c} && touch x`],
  ["|| write", (c) => `${c} || touch x`],
  ["; write", (c) => `${c}; touch x`],
  ["pipe", (c) => `${c} | tee x`],
  ["background then write", (c) => `${c} & touch x`],
  ["newline then write", (c) => `${c}\ntouch x`],
  ["$() argument", (c) => `${c} "$(touch x)"`],
  ["backtick argument", (c) => `${c} \`touch x\``],
  ["process substitution", (c) => `${c} <(touch x)`],
  ["redirect", (c) => `${c} > x`],
  ["append redirect", (c) => `${c} >> x`],
  ["stderr redirect", (c) => `${c} 2> x`],
];
// compoundCommands(base) -> [label, command]: a permitted command with something joined to it.
const compoundCommands = (base) => SEPARATED.map(([label, make]) => [label, make(base)]);

const EVIDENCE = "bin/sweep-issues/run-evidence-test.sh";
const VERIFY = "bin/sweep-issues/verify-candidate.sh";

const scriptCalls = (root, targetMainRoot) => [
  ["run-evidence-test.sh", `bash ${root}/${EVIDENCE} --test tests/hooks/x.sh --repo-root ${root} --issue 12`],
  ["verify-candidate.sh", `bash ${root}/${VERIFY} --issue 12 --tokens a,b --moves C:/tmp/moves.tsv --repo-root ${root}`],
  ["double-quoted script path", `bash "${root}/${EVIDENCE}" --issue 12`],
  ["no arguments", `bash ${root}/${VERIFY}`],
  ["the main worktree's script", `bash ${targetMainRoot}/${VERIFY} --issue 12`],
];

// fx: { root, foreign, plain, forged } — this checkout, another repo, a directory outside any repo,
// and a directory whose .git file claims this repo without being registered.
const refusedScriptCalls = ({ root, foreign, plain, forged }) => [
  ["another repo's run-evidence-test.sh", `bash ${foreign}/${EVIDENCE} --issue 12`],
  ["another repo's verify-candidate.sh", `bash ${foreign}/${VERIFY} --issue 12`],
  ["same name outside any repo", `bash ${plain}/${EVIDENCE} --issue 12`],
  ["same name under a forged .git file", `bash ${forged}/${EVIDENCE} --issue 12`],
  [".. leaving the checkout", `bash ${root}/../${EVIDENCE} --issue 12`],
  [".. that resolves back to the script", `bash ${root}/bin/../${EVIDENCE} --issue 12`],
  [". segment", `bash ${root}/./${EVIDENCE} --issue 12`],
  ["relative path", `bash ${EVIDENCE} --issue 12`],
  ["./ path", `bash ./${VERIFY} --issue 12`],
  ["variable in the path", `bash "$ROOT/${EVIDENCE}" --issue 12`],
  ["close-batch.sh", `bash ${root}/bin/sweep-issues/close-batch.sh --issue 12`],
  ["same basename in another directory", `bash ${root}/bin/run-evidence-test.sh --issue 12`],
  ["script path with a suffix", `bash ${root}/${EVIDENCE}.bak --issue 12`],
  ["script path as a directory", `bash ${root}/${EVIDENCE}/x.sh --issue 12`],
  ["deeper directory ending in the script path", `bash ${root}/tests/${EVIDENCE} --issue 12`],
  ["bash -c around the script", `bash -c "${root}/${EVIDENCE} --issue 12"`],
  ["bash option before the script", `bash --init-file ${plain}/x ${root}/${EVIDENCE}`],
  ["node on the script", `node ${root}/${EVIDENCE}`],
  ["bash with no script", "bash"],
];

// resultWrites(plans, sid) -> [label, file_path]: the only targets the auditor may Write.
const resultWrites = (plans, sid) => [
  ["result 1", `${plans}/${sid}-sweep-issues-result-1.json`],
  ["result 12", `${plans}/${sid}-sweep-issues-result-12.json`],
  ["result 1, native separators", require("node:path").normalize(`${plans}/${sid}-sweep-issues-result-1.json`)],
];
const refusedWrites = ({ plans, sid, otherSid, root, plain }) => [
  ["the batch file", `${plans}/${sid}-sweep-issues-batch-1.json`],
  ["another session's result", `${plans}/${otherSid}-sweep-issues-result-1.json`],
  ["a result with text before the session id", `${plans}/x${sid}-sweep-issues-result-1.json`],
  ["the bare result name", `${plans}/sweep-issues-result-1.json`],
  ["a subdirectory of the plans dir", `${plans}/sub/${sid}-sweep-issues-result-1.json`],
  ["a subdirectory named after a result", `${plans}/${sid}-sweep-issues-result-1.json/x.json`],
  [".. leaving the plans dir", `${plans}/../${sid}-sweep-issues-result-1.json`],
  [".. behind a result-shaped segment", `${plans}/${sid}-sweep-issues-result-1.json/../../x.json`],
  ["another directory", `${plain}/${sid}-sweep-issues-result-1.json`],
  ["a relative path", `${sid}-sweep-issues-result-1.json`],
  ["suffix after .json", `${plans}/${sid}-sweep-issues-result-1.json.sh`],
  ["another extension", `${plans}/${sid}-sweep-issues-result-1.js`],
  ["no number", `${plans}/${sid}-sweep-issues-result-.json`],
  ["not a number", `${plans}/${sid}-sweep-issues-result-x.json`],
  ["a test file", `${root}/tests/hooks/x.sh`],
  ["a source file", `${root}/hooks/x.js`],
];

module.exports = { readCommands, WRITE_COMMANDS, compoundCommands, scriptCalls, refusedScriptCalls,
  resultWrites, refusedWrites, EVIDENCE, VERIFY };
