# PM Supervisor Duties: PML2 delta
<!-- CONTRACT with hooks/lib/pm-instructions/sections.js: never rename a heading here.
Never repeat one in skills/_shared/pm-supervisor-duties.md. -->

## PML2 delta

### Session start

- Register the daily report: `skills/qcd-kpi-report/SKILL.md` `## Register`.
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
- After 7 days a broken WARN shows as HARD and takes the HARD duties.
- Follow the user's word over any QCD-KPI duty.
- To accept a line for good, have the user move it in `.env` (`QCD_<ID>_WARN_*` / `QCD_<ID>_HARD_*`, `-` in the id as `_`).
- On the `spike:` line, have the owning PM find the cause of each worse part (listed first) and act on it.
- For a better part, have the owning PM name the change behind it and record it in the retrospective.
- On a broken HARD line, order its owning PM (`owner=`; name via `bin/pm-state list`) by one `bin/peer-msg` to give the fix top priority, unless the user says otherwise.
- Never send a HARD order by `bin/pm-notify`; an offline owner sees it at its next start.
- Assign every HARD fix, even a single one, to owning PMs in KPI priority order, at most `qcd_max_fixer_sessions`.
- Assign no fix when `qcd_max_fixer_sessions` is 0 or unknown, or when `bin/qcd-kpi` `reserve-fixer --issue <ref>`, run before each assignment, exits non-zero.
- Have the owning PM rerun `reserve-fixer` just before starting, not start if refused, and run `release-fixer` if it drops the fix.
- If the next measurement still breaks it, review the fix with its owner.
- A reference HARD line triggers none of the HARD duties.
