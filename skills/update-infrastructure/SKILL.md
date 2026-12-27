---
name: update-infrastructure
description: Update infrastructure.md to reflect infrastructure changes across all stacks and hosts
model: sonnet
context: fork
---

## Target files

- `infrastructure.md`: read its path from the project's `CLAUDE.local.md` first.
  - Never write the path in this public repo.
- Source repos: `../langchain-stack/`, `../open-webui-stack/`, `../portable-llm-server/` (remotes `git@github.com:nirecom/<name>.git`).
- Design docs, under infrastructure.md's directory: `langchain/architecture.md`, `langchain/ops.md`.

## Procedure

UI-1. Run `git log --oneline -20` in each source repo, and read the design docs for recent changes.
UI-2. Read `infrastructure.md`.
UI-3. Find changes it lacks:
   - Host services (Windows host services, Mac services, QNAP docker-stacks)
   - Stacks added or removed
   - Port allocation
   - Connection topology
   - Docker networks
   - Hardware or network equipment
UI-4. Present the proposed additions and modifications to the user, with the sections affected and why.
UI-5. Edit the file only after user approval.

## Rules

- Mix Japanese and English, matching each section's existing style.
- Keep the file to ~200 lines.
- Show structure only.
  - Operational procedures belong in `langchain/ops.md`.
- Reference `langchain/architecture.md` for design details and `langchain/progress.md` for phase progress.
  - Never copy them.
- Never modify the "Coding Guidelines" and "Agent Context File Conventions" sections unless explicitly requested.
