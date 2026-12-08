# Jev operations

Enabling and disabling Jev: [`../ops.md` § Jev](../ops.md#jev). Design: [architecture/jev.md](../architecture/jev.md).

## Reading the report

```
node bin/jev-report
node bin/jev-report --point detail-skip --json
node bin/jev-report --log <path> --no-sweep
```

Flags: `--log <path>` (default decision log), `--point <name>` (one judgment point), `--json`, `--no-sweep` (skip the orphan sweep and 7-day state retention that run by default), and with `--point` also `--direction <d>`, `--key <k>`, `--days <n>` (default 14). It reads local files only and never contacts Jev.

| Section | What to look at |
|---|---|
| Adoption | **LLM call rate**: how often a subagent dispatch was requested — the cost Jev is meant to remove. `adopted` and `by_mode` show whose answers decided. |
| Adoption | Short-circuit rate (skip points): how often one confident "run" answer decided the point. Watch its trend; it is the everyday view of the run direction. |
| Adoption | `answer_missing`, `finalize_absent`: dispatches whose answer never arrived, and tickets nobody finalized. Persistent non-zero values mean a caller is not completing the procedure. |
| Adoption | `input_insufficient`: tickets where Jev was not asked because a required section was not whole. At `write-tests` / `write-code` the required section is the issue body, plus at least one plan section (detail, outline or intent) that is whole or truncated with its copy intact. Read its breakdown (issue body, detail, `copy-failed`, `over-cap`). It happens when the required sections do not fit the Jev input budget (`MAX_JEV_INPUT_CHARS`), or when every plan section is absent or its copy failed. |
| Adoption | `superseded_count`: non-zero means two callers advanced the same step in parallel. The newer judgment is the valid one; the older caller stopped without writing. |
| Retune | Per-key agreement and, per candidate threshold, whether lowering is supported (below). |
| Step x key (with `--point`) | Per step and key, `judged` and `intervened` over the last `--days`, unjudged records per direction, and each intervened record (ts, session, step). Every two weeks run `--point continuation --direction question-on-stop`, open each intervened record's transcript (kept about 14 days), and file one issue per causing prompt or hook; after those fixes, rerun it and let the user decide whether the guard stays. |
| Legacy | Version 1 records from the shadow period, with their original metrics. Never mixed into the sections above. |

`duplicate_ticket_records`, `unknown_version` and unreadable log generations are data-quality counters; each should be zero.

## Lowering a skip threshold

The skip points shipped with 0.7 for the run direction, 0.9 for the skip
direction, and short-circuit on "run". Those values come from a threshold sweep
that traded precision against the share of judgments Jev decides alone. They
are estimates: the sweep measured earlier questions with different wording, and
`so_c2` has no measurement at all — it borrows `so_c1`'s value.

The only retune this procedure covers is lowering the skip-direction threshold.

1. Run `node bin/jev-report --point <outline-skip|detail-skip>` and read the retune section.
2. A candidate is supported when it shows `retune_ready=true`. The conditions (candidate values, minimum answer count, minimum agreement) are `RETUNE_POLICY` in `bin/lib/jev-report-aggregate/retune.js`; the report prints them.
3. Decide. `retune_ready` is evidence, not an instruction — a person makes the change, in `hooks/lib/jev/registry.js`.

Each candidate `t` is judged only on answers in the band `[t, current)`: the
answers that would newly be adopted. Answers at or above the current threshold
are not counted — lowering the threshold does not change them, and a ticket Jev
decided alone has no subagent answer, so counting them would skew the figure
toward tickets that happened to need a subagent.

To measure run-direction agreement, set the point's `mode` to `"shadow"` for a
while, let `run_direction` fill, then set it back to `"production"`.

## Replaying past judgments

`bin/jev-replay` re-sends recorded Jev inputs to measure a change before it ships.

```
node bin/jev-replay rubric --rubric-root <checkout> --stage <outline|complexity> --labels <file> --out <jsonl> [--runs <n>]
node bin/jev-replay complexity --rubric-root <checkout> --stage complexity --labels <file> --out <jsonl> [--runs <n>]
node bin/jev-replay header --out <jsonl> [--runs <n>]
node bin/jev-replay <mode> ... --summary
```

- `rubric`: detail-skip inputs with a fixed correct label, judged by Jev and, for delegated keys, by `claude -p` (no tools), using the registry, adapter and rubric of `--rubric-root`. Run it once on a before checkout and once on an after checkout to compare.
- `complexity`: complexity-judge inputs labelled `s2-needed`, `s2-not-needed` or `undecidable`, judged the same way against the S2-architecture criterion of `--rubric-root`. `--summary` prints `misses` (the `s2-needed` inputs that missed S2 in any run) and `s2_rate` (over all runs).
- Labels file: either plain `ticket | session | stage | label | reason` lines, or a markdown table whose header starts `ticket | session | stage | label`; other tables and prose in the file are skipped, and extra columns after the reason are ignored.
- `header`: earlier inputs sent to Jev without and with the judgment header lines; it calls no LLM.
- `--runs` defaults to 3. Results append to `--out`, so a rerun resumes. Exit 1 means some call failed: rerun the same command. `--summary` prints the metrics from `--out` without sending anything.
- It sends to Jev like a live judgment (see [jev.md](../architecture/jev.md#what-is-sent-to-jev)) and writes only hashes, ids and answers to `--out`.
- To add a mode, give it its flags in `VALUE_FLAGS` and `REQUIRED` in `bin/lib/jev-replay/cli.js`, and route it in `main` (also `USAGE` there) to its own `<mode>-mode.js`, as `rubric`, `complexity` and `header` are. A mode's label set is a list in `bin/lib/jev-replay/labels.js` (`LABELS`, `COMPLEXITY_LABELS`) passed to `parseLabels`; both label file forms keep the five-field row.

## Rolling back

A registry change takes effect from the next ticket queried; a ticket already
queried finishes under the policy it started with (at most its one-hour lifetime).

- **Jev's adoption** — by data, no revert: set the point's `mode` to `"shadow"` in `hooks/lib/jev/registry.js` (the subagent judges every key, Jev is logged only), raise a threshold there, or set `JEV=off`.
- **Everything else that shipped with the switch** — `git revert` only: the retired complexity signals, the end of the zero-signal automatic skip, the retired skip verifier and its scripts, the replaced detail-skip criteria. Changing `mode` does not restore them.

## Where things live

- State: `$AGENTS_STATE_DIR/jev` (default `~/.agents/jev`), one directory per session.
- Decision log: `jev-decisions.jsonl`, rotated by size. Deleting it loses only the evidence collected so far.
- Retention: session state idle for more than 7 days is removed by a sweep that runs at most once a day.
