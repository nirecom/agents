---
name: pm-demote
description: Stop this PM session being the PML2 of repos, leaving them with no PML2, and report the result. Usage — /pm-demote [--repo <repo>]… | --all
user-invocable: true
disable-model-invocation: true
---

Never write the PM state.
The UserPromptSubmit hook is its only writer.

## Procedure

### PMD-1 — Read the hook result

Read the `[pm-session] op=demote` context in this prompt: `pml2_repos=` lists the repos still held, `no_pml2_now=` those given up.
When it is absent, tell the user nothing was demoted and stop.

### PMD-2 — Report

Report the PM name, the repos given up and the repos still held, in CONV_LANG.
State that the repos given up have no PML2 until the user types `/pm-promote` in a PM session.
