# C-WPS: weighted prompt size

Every character of a prompt file costs tokens each time the file is loaded, and nobody notices when the files grow back after a cut.
C-WPS weighs the prompt files of `origin/main` once a day and warns when they grew (#3331).
[../qcd-kpi.md](../qcd-kpi.md) owns the set, the judge and the ledger; this document owns what C-WPS adds.

## Value

The value is the sum over the prompt files of characters × weight, in points.
The weight stands for how often a file is loaded in the 7-day window:

| Tier | A file is in it when |
|---|---|
| always | Claude Code loads it at every session start: `CLAUDE.md`, and a rule with no `paths:` in its frontmatter |
| high | the transcripts of the week load it at least the threshold number of times (reads, skill starts and agent starts) |
| low | anything else |

`bin/lib/prompt-size/tiers.js` holds the weights and the threshold; the row's `formula` in the set file states them as its meaning.
`bin/measure-prompt-size` and C-WPS share the parts in `bin/lib/prompt-size/`, so a figure in a PR body and one in the ledger mean the same.

A file that was absent or always loaded a week ago has no full week of loads to be judged by, so it counts as high until it has one.
A renamed file adds the loads of its old path.
A deleted file is always when its base content is always loaded; otherwise it keeps the high or low tier of the previous row, and with none this week's loads decide.

## Growth, not the value, is judged

The value alone moves when a file is merely used more often.
`components.growth` therefore weighs two commits with the same loads of this week and gives the change in %: a change of the loads alone is no growth, but once the text differs, the size of the growth moves with the loads of that week.
Whether a file is always loaded is read from the content of each commit, so removing `paths:` from a rule is growth and adding it is a fall.
The WARN term reads it with `on: "growth"`. There is no HARD line; a WARN that stays broken for more than 7 days is promoted like any other.

The buffer of the WARN line must hold one large PR and the daily movement of the tiers, so that it speaks of an accumulation, not of a single useful addition.

## The base commit

- It starts at the first-parent commit of `origin/main` that brought C-WPS into `bin/lib/qcd-kpi/sets`; before that merge C-WPS is unmeasured.
- It moves to the measured commit only when that commit weighs less than the base, so slow growth adds up instead of being forgiven every day.
- The row records the total of the base under this week's loads as `baseline`, which is why the source returns it: a stored number of another week would carry other tiers.

`track` on the row holds `commit`, `compared_base`, `next_base`, `weights`, `threshold`, the tier of each file (`tiers`) and the tier of its base version where that differs (`base_tiers`).
The next run reads `next_base` from the newest measured row, so an unmeasured day loses nothing.
`bin/measure-prompt-size growth [--measured-at <ISO>]` reads the same row and lists the files that changed in size or tier.

## When it is unmeasured

A failed fetch, transcripts that cannot be read, a missing transcript directory and a passed deadline each give an unmeasured row with the reason: a partial count would put files in too low a tier.
The transcripts of a week take longer to read than the default time limit safely allows, so the row sets its own `timeout_ms`.
