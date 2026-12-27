# Review groups

## Why

One codex run can judge only a limited amount of diff. The review used to send one prompt and cut it at
the line budget, so on a large change the files past the budget were never reviewed. A review of code
or tests now splits the changed files into groups, runs codex once per group, and merges the answers
into one report. The budget limits one group, not the review.

Only `bin/review-code-codex` and `bin/review-plan-codex --format test-review --targets <file>` work this
way. The plan formats still send their draft in one run, and so does a test review started without
`--targets`: it has no list of versions to build diffs from. The review loop always passes `--targets`.

## How the change is split

The launcher fixes the diff of every file before the first run (`bin/lib/review-groups/chunks.sh`). An
edit made while the review runs therefore cannot make two groups see different versions.

- A code review takes the same changed files as before: the exclusions, the withheld files and the
  working-tree rules of [review-baseline.md](review-baseline.md) are unchanged.
- A test review compares the staged version of each target with its base: the version at the merge base
  in a full review, the last reviewed version in a delta. A target without a base is shown as new.

`plan.js` fills the groups in path order, so files of one directory tend to stay together. A group ends
at `CODEX_REVIEW_MAX_DIFF_LINES` diff lines or at the file count limit (`MAX_FILES_PER_GROUP`). A file is
never cut: one whose own diff is over the line budget is `oversize`, belongs to no group, and becomes
Dropped. The plan is checked before use, so a file that is missing or assigned twice stops the review.

## What the reviewer gets

The prompt carries no diff. It names the files of the group, all changed files with their group, and
the plan files, and tells the reviewer how to read them. Two tools of the reviewer's MCP server return
the content ([codex-reviewer-reading.md](codex-reviewer-reading.md) owns the server and its other tools):

| Tool | Returns |
|---|---|
| `read_review_diff` | the fixed diff of one changed file, of any group |
| `read_plan_file` | one plan file of this change (outline, detail, issues; the intent stays in the prompt) |

Both return a limited number of characters per call and end with the offset of the rest, so a long file
is read in several calls and never cut silently. They are offered only while a manifest exists.

The manifest is a JSON file in a temporary directory that the server finds through
`MCP_FS_REVIEW_MANIFEST`. It holds the groups, the diff file and hash of each changed file, and the
paths of the plan files. A tool serves only what the manifest lists. The directory is deleted when the
wrapper ends.

A withheld file (credential-shaped path or untracked symlink) has no content in the manifest. The
prompt gives only the number of such files, and a call that names one gets its path and kind of change.

The plan files come from `build-codex-context --plan-refs`, which writes their names into the context
and their paths into `<output>.plan-files.json` beside it. Every build replaces or removes that file, so
an old list is never used.

## Which files count as reviewed

"Assigned" does not mean "read". After each run `reconcile.js` compares the server's read log with the
manifest. A file counts as returned only when all of these hold:

- the calls together cover every line of its diff;
- the served diff has the hash fixed at the start;
- the answer does not name the file on an `UNREVIEWED:` line.

Any other assigned file is `unserved`. Only returned files enter the recorded version; `oversize` and
`unserved` files become Dropped and are sent again in the next round. The log proves that the text was
sent to the reviewer, not that the reviewer paid attention to it.

For a test review the wrapper passes the returned files on as `diff-returned` lines with the blob that
was shown, and `bin/lib/review-baseline/served.js` matches them with the sent record. In a delta only
these lines count: reading the whole test with `read_file` does not show what changed.

## One report

`merge.js` writes one report in the format a single run has, so the callers need no second parser.

- Code review: the findings of all groups go into one `## Concern Delta`; duplicates become one finding
  with the highest severity.
- Test review: one group with `NEEDS_REVISION` decides the verdict, and the findings are renumbered.
- An open concern of an earlier round is confirmed by the group that holds its file. The concern stays
  open when any group reports it as open.

`GROUPED` in the scope lines gives the number of groups and of returned files when there is more than
one group. `TRUNCATED` with a `Dropped` list appears when a file is `oversize` or `unserved`.

A review with a `TRUNCATED` or `BASE-<STATE>` line is PARTIAL.
[review-baseline.md](review-baseline.md#incomplete-reviews) owns what that means for the verdict.

## When a group fails

The groups run one after another, each with its own timeout. The first failure ends the review: the
other groups are not run, and the report is `FAILED — group <i>/<n>: <reason>`, also for a single
group. The loop answers with exit 3 and the Claude fallback reviews the whole input, because a merge
without one group would look like a complete review.

A group that was assigned files and read none of them is a failure too (`no assigned diff was read`).

When every changed file is `oversize` or withheld, codex still runs once without files, so that open
concerns and deleted tests are judged. The Dropped record then keeps the commit gate closed.

## The fallback input

The Claude fallback has no such tools, so its input carries the diffs in one file, without groups.

- Code review: `--input-out` writes the diffs of all files that are not `oversize`.
- Test review, delta: `bin/review-baseline render-test-targets` puts the diffs into the input.
- Test review, full: the input stays a list of paths, which the fallback reads itself.
