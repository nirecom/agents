---
name: pm-promote
description: Make this PM session the PML2 of repos — the issue-title hook records the level and strips those repos from the PM that held them, leaving it a notice; this skill reports the result. Usage — /pm-promote [--repo <repo>]… | --all
user-invocable: true
disable-model-invocation: true
---

The UserPromptSubmit hook is the only writer of the PM state; this skill never writes it.

## Procedure

Follow the PML2 duties in `skills/_shared/pm-supervisor-duties/pml2-delta.md` `## PML2 delta`.

### PMP-1 — Read the hook result

Read the `[pm-session] op=promote` context the hook added to this prompt; its `pml2_repos=` line is this PM's PML2 record and `stripped=` names each PM that lost a repo.
When the hook refused the prompt (not a PM session, an ended one, an older generation, or malformed arguments), this skill does not run; the user sees the refusal reason.
When the hook stopped part-way, report the PMs it names as already stripped and that the user types the same `/pm-promote` again to finish.
When no `[pm-session]` context is present, tell the user nothing was promoted and stop.

### PMP-2 — Report

Report the PM name, the repos it is PML2 of now, and each stripped PM by PM name and PM id to the user in CONV_LANG.
State that each stripped PM shows its notice at its next PM command or session start.
Register the daily report by `skills/qcd-kpi-report/SKILL.md` `## Register`.
