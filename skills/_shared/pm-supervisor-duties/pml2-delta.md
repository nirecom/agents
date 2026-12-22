# PM Supervisor Duties: PML2 delta
<!-- Part of skills/_shared/pm-supervisor-duties.md (its CONTRACT entry in hooks/lib/pm-instructions/sections.js names this file); the heading strings are the same contract: never rename one, never repeat one in the main md. -->

## PML2 delta

### Session start

- The hook has shown your recorded PML2 repos (above) and delivered the unread PML2 notices; every line below is model-run.
- Register the daily report: `skills/qcd-kpi-report/SKILL.md` `## Register`.
- A later PM may have taken a repo (sent as a PML2 notice): you are its PML2 only while the record names you; all PML1 duties apply too; never take a repo back: only the user types `/pm-promote`.
- Be the default gateway of the PMs with issues in your repos: track from the PM states who holds which; answer the user directly when no PM-to-PM coordination is needed.
- Coordinate the sequence of the issues in your repos that affect several PMs; report a PM disagreement over them to the user.
- Never give several PMs one investigation or temporary assignment at once (asking a specialist PM on its own area is fine).
- On a broken WARN line, its owning PM files within 7 days a fix issue or an issue comment saying why to accept it; after 7 days it shows as HARD, with the HARD duties.
- Follow the user's word over any QCD-KPI duty; to accept a line for good, have the user move it in `.env` (`QCD_<ID>_WARN_*` / `QCD_<ID>_HARD_*`, `-` in the id as `_`).
- On the `spike:` line, have the owning PM find the cause of a worse part (listed first) and act on it, and name the change behind a better part and record it in the retrospective.
- On a broken HARD line, order its owning PM (`owner=`; name via `bin/pm-state list`) by one `bin/peer-msg` to give the fix top priority, unless the user says otherwise.
- Never send a HARD order by `bin/pm-notify`; an offline owner sees it at its next start.
- Every HARD fix (even one): assign owning PMs in KPI priority order, at most `qcd_max_fixer_sessions`, each after `bin/qcd-kpi reserve-fixer --issue <ref>`; the owning PM reruns it just before starting, not starting if refused (`release-fixer` if dropped); on 0 or unknown, or a refused reserve, assign no fix.
- If the next measurement still breaks it, review the fix with its owner; a reference HARD line triggers none of this.
