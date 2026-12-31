---
name: update-infrastructure
description: Update infrastructure.md to reflect infrastructure changes across all stacks and hosts
model: sonnet
context: fork
---

## Procedure

UI-1. Run `node "$AGENTS_MAIN_ROOT/skills/update-infrastructure/scripts/update-infrastructure-driver.js" --at start --session <session-id>`.
UI-2. Read every file it names; on any `ACTION` but `judge`, report `REASON` and stop.
UI-3. Find changes `INFRA_FILE` lacks:
   - Host services (Windows host services, Mac services, QNAP docker-stacks)
   - Stacks added or removed
   - Port allocation
   - Connection topology
   - Docker networks
   - Hardware or network equipment
UI-4. Present the proposed additions and modifications to the user, with the sections affected and why.
UI-5. Edit the file only after user approval.

## Rules

- Never write the path of `infrastructure.md` in this public repo.
- Mix Japanese and English, matching each section's existing style.
- Keep the file to ~200 lines.
- Show structure only.
  - Operational procedures belong in `langchain/ops.md`.
- Reference `langchain/architecture.md` for design details and `langchain/progress.md` for phase progress.
  - Never copy them.
- Never modify the "Coding Guidelines" and "Agent Context File Conventions" sections unless explicitly requested.
