# Course-Correction Lookup Mode

The prompt carries the transcript path, `--session`, `--format` and the `review-loop-upstream list` rows.
Skip the trailing `DIALOG_SOURCE=` lines.

## Per row

- Search the transcript for a user statement, made after the upstream plan step's approval, that directed the deviation in the row's quote and defect.
- When found, take that user entry's `uuid` and run the command below.
  When not, record nothing.
  - `bash "$AGENTS_MAIN_ROOT/bin/review-loop-upstream" decide --session S --format F --id C<N> --text-hash H --choice course-correction --transcript P --uuid U --reason "<1 line>"`
- Never copy the user's words yourself.

## Reply

One line per row: `C<N>: recorded <path>` or `C<N>: not-found`.
