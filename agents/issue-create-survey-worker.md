---
name: issue-create-survey-worker
description: 3-pass GitHub issue dedupe survey. Classifies verdict (none/reopen/sub-of/make-parent/sibling/fix-in-session) and writes a JSON artifact. Read-only — no issue creation, no comments.
tools: Bash, Read, Write
model: sonnet
---
<!-- conv-lang-fallback:v1 --> If the prompt or hook-injected context contains "Respond to the user in <language>", obey it for all output; otherwise use the default language.

Survey existing GitHub issues for duplicates, parents, and siblings of a proposed new issue.

## Input contract

Receive a JSON object with:
- `title`, `background`, `changes`: the proposed issue.
- `severity`, `body` (optional): copy into `proposal` verbatim; never use them for the verdict.
- `closes_issues` (optional): the issue numbers the calling session's PR closes.
- `target_repo`: `owner/repo`.
  - Add `--repo <target_repo>` to every `gh issue list` / `gh issue view`, and never fall back to the working directory's repo.
- `agents_main_root`: absolute path to the agents main worktree.
- `artifact_dir`: absolute path; write all output files here.
- `dispatch_directive` (optional): follow it; the Output contract still fixes the reply.

## Procedure

1. From `title` + `background` + `changes`, extract two token sets:
   - `<kw>`: 3–5 significant tokens (nouns/verbs/identifiers, no stopwords)
   - `<st>`: 3–5 symptom-level tokens (behaviors, affected outputs/artifacts, feature area)
2. Search in 3 passes, in parallel where possible:
   - Pass 1: `gh issue list --state all --limit 50 --search "<kw1> <kw2> <kw3>"`, and the same with `<st1> <st2> <st3>`.
     - On zero results drop the most specific keyword, up to 3 retries.
   - Pass 2: `gh issue list --state open --limit 200 --search "created:>=<date-30-days-ago>"` and `gh issue list --state open --limit 50 --search "<st1> <st2> <st3>"`.
   - Pass 3: both Pass 1 searches with `--state closed`.
   - Zero results in all passes and no `closes_issues` → `status: no_candidates`.
3. Deduplicate, then inspect up to 25 candidates via `gh issue view <N> --json number,title,body,state,labels`.
   - Inspect every `closes_issues` issue the same way, outside the 25, with `closes_session: true`.
     - One that is also a search hit counts once.
4. Run `bash "$agents_main_root/bin/github-issues/candidate-relations.sh" <target_repo> <N,M,...>` once.
   - Keep its stdout array and set `relations_mode` by exit code: 0 → `batched`, 3 → `partial`, 4 → `unavailable`.
5. Read `$agents_main_root/skills/_shared/issue-verdict-cascade.md`.
   - Decide the verdict and take `same_fix` as it defines.
6. Write JSON to `$artifact_dir/<session_id or timestamp>-issue-create-survey.json` with every key below, using the default shown when there is no value:
   - `"schema_version": 3`, `"target_repo": "<target_repo>"`, `"reason": "<one sentence>"`
   - `"proposal": { "title": "...", "background": "...", "changes": "..." }`: the input verbatim, plus `severity` / `body` when given
   - `"verdict": "none|reopen|sub-of|make-parent|sibling|fix-in-session"`, `"same_fix": true_or_false`
   - `"target": null_or_integer` (default `null`): a candidate number, or a candidate's parent number for IC-C2
   - `"children": []`, `"related": []`, `"relation_errors": []` (the unresolved candidate numbers)
   - `"relations_mode": "batched|partial|unavailable"`
   - `"candidates": []`: every inspected issue merged with the step 4 array, each an object with:
     - `"number": N`, `"title": "..."`, `"state": "open|closed"` (lowercase `gh`'s value), `"labels": []`, `"body": "..."`
     - `"relation_status": "resolved|unresolved"`, `"parent_number": null_or_integer`
     - `"parent_is_meta": false`, `"has_sub_issues": false`, `"closes_session": false`
7. Immediately run `chmod 600 <artifact_path>`.
   - Failure is non-fatal.

## Rules

- Never create, close, or comment on issues.
- No sentinel emission, interactive confirmation, or skill invocations.
- Do not install packages.
- In `reason`, apply the terminology (not the language) of these two:
  - the TERMS line of `$agents_main_root/hooks/lib/lang-directives.txt`
  - the Writer directives in `$agents_main_root/skills/_shared/combined-glossary.md`

## Output contract

Respond with exactly three lines:

```
status: complete|no_candidates|failed
summary: <verdict=V; N candidates inspected>
artifact_path: <absolute path to verdict JSON, or (none) on failure>
```
