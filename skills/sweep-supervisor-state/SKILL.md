---
name: sweep-supervisor-state
description: Remove test-contamination records from supervisor state files
user-invocable: true
model: sonnet
context: fork
---

Use after a test suite wrote into the live plans dir, or when `bin/check-plans-dir-isolation.sh` reports W-candidates that already ran.

- Run `bin/sweep-supervisor-state.sh` with the user's arguments (flags: `--help`).
  - It writes nothing without `--apply`.
- Before any `--apply` run, preview without it and confirm the reported records are test fixtures.
- Sessions still in flight are always skipped.
  - No flag overrides this.
