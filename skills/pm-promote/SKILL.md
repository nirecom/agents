---
name: pm-promote
description: Make this PM session the PML2 of repos, stripping them from the PM that held them, and report the result. Usage — /pm-promote [--repo <repo>]… | --all
user-invocable: true
disable-model-invocation: true
---

Never write the PM state.
The UserPromptSubmit hook is its only writer.

## Procedure

Follow the PML2 duties in `skills/_shared/pm-supervisor-duties/pml2-delta.md` `## PML2 delta`.

### PMP-1 — Read the hook result

Read the `[pm-session] op=promote` context in this prompt: `pml2_repos=` is this PM's PML2 record, `stripped=` names each PM that lost a repo.
When no `[pm-session]` context is present, tell the user nothing was promoted and stop.

### PMP-2 — Report

Report to the user in CONV_LANG the PM name, the repos it is PML2 of now, and each stripped PM by PM name and PM id.
State that each stripped PM shows its notice at its next PM command or session start.
