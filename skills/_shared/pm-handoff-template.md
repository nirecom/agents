# PM Handoff Template

The handoff a PM session gives its session-downstream through `/resume-session --from <full session id>`.
Carry conversation context only; never write the assigned list or the issue sequence table.
Read those, the PM id, the PM name and the theme with `node "$AGENTS_MAIN_ROOT/bin/pm-state" show --session <sid>`.

## Sections

Fill each section in a few lines; write `none` when empty.

- `Consultation` — what the user and the PM are still deciding: open themes, candidate issues not yet added with `/pm-add`.
- `Instructions in flight` — messages to a workflow session still awaiting an ack or answer: destination session id and `msg-id`.
- `User decisions` — decisions made in conversation that no artifact records yet, such as an order the user asked for.
- `Open questions` — questions carried forward.
