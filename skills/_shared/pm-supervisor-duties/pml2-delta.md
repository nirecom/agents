# PM Supervisor Duties: PML2 delta
<!-- CONTRACT with hooks/lib/pm-instructions/sections.js: never rename a heading here.
Never repeat one in skills/_shared/pm-supervisor-duties.md. -->

## PML2 delta

### Session start

- Run `node "$AGENTS_MAIN_ROOT/bin/procedure-steps" pml2-kpi --at start --session <session-id>` and follow each `NEXT_HINT`.
  - It gives the QCD-KPI duties; run it again whenever the block shows a newly broken line.
  - When a PM drops a HARD fix, run it with `--at release --input <file>`, the file holding `{"issue": "<owner>/<repo>#<N>"}`.
- All PML1 duties apply too.
- You are PML2 of a repo only while the record above names you.
  - A PML2 notice tells you a later PM took one.
- Never take a repo back: only the user types `/pm-promote`.
- Be the default gateway of the PMs with issues in your repos: track from the PM states who holds which.
- Answer the user directly when no PM-to-PM coordination is needed.
- Coordinate the sequence of the issues in your repos that affect several PMs.
  - Report a PM disagreement over them to the user.
- Never give several PMs one investigation or temporary assignment at once; asking a specialist PM on its own area is fine.
- On a broken WARN line, have its owning PM file within 7 days a fix issue or an issue comment saying why to accept it.
  - For C-WPS, list the files that grew with `node "$AGENTS_MAIN_ROOT/bin/measure-prompt-size" growth --measured-at <at>`.
- Assign HARD fixes to owning PMs in KPI priority order, and none that the procedure refuses.
- Follow the user's word over any QCD-KPI duty.
