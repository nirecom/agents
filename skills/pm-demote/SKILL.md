---
name: pm-demote
description: Stop this PM session being the PML2 of repos — the issue-title hook removes them from its PML2 record, leaving those repos with no PML2; this skill reports the result. Usage — /pm-demote [--repo <repo>]… | --all
user-invocable: true
disable-model-invocation: true
---

The UserPromptSubmit hook is the only writer of the PM state; this skill never writes it.

## Procedure

### PMD-1 — Read the hook result

Read the `[pm-session] op=demote` context the hook added to this prompt; its `pml2_repos=` line is what this PM still holds and `no_pml2_now=` names the repos it gave up.
When the hook refused the prompt (not a PM session, an ended one, an older generation, a repo this PM is not PML2 of, or malformed arguments), this skill does not run; the user sees the refusal reason.
When no `[pm-session]` context is present, tell the user nothing was demoted and stop.

### PMD-2 — Report

Report the PM name, the repos it gave up and the repos it is still PML2 of to the user in CONV_LANG.
State that the repos given up have no PML2 until the user types `/pm-promote` in a PM session.
