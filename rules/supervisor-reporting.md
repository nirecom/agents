# EM Supervisor Reporting

## When to Report

Run `/supervisor-report` when you observe any of these during skill or agent execution:

- Trouble signs: something looks off but no failure yet — "I'm not sure this is right" counts
- Incidents: a confirmed failure, violation, or unexpected outcome
- Neutral observations worth recording for cross-session pattern detection
- A `WORKFLOW_OFF`/`WORKTREE_OFF` sentinel used
- A hook-blocked sanctioned command that required a workaround
- A fallback path taken instead of the primary
- A step that needed a retry or manual intervention

When in doubt, report.
