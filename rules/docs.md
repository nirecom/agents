---
paths:
  - ".on-demand-only/never-match"
---
<!-- injection: on-demand-only - auto-injection disabled; the owning skill Reads it explicitly. -->

# Documentation Convention

## Standard Files

Put standard docs under each repository's `docs/`, except `README.md`.
Check whether `docs/` is a symlink managed by another repo before editing.

| File | Role | Target size | Created |
|------|------|-------------|---------|
| `README.md` | Project pitch, install, usage, configuration | Compact | Always |
| `CHANGELOG.md` | User-facing release log | Append-only | Public repos |
| `overview.md` | Vision, goals, overall shape; no design decisions | Compact | Large projects only |
| `architecture.md` | What/Why of design decisions | Docs WARN | Always |
| `roadmap.md` | Project-wide goals, milestones, direction | Compact | Optional |
| `todo.md` | Current work, next action at the top | <100 lines | Always |
| `history.md` | Completed work with why | History WARN / HARD | On first completion |
| `ops.md` | How: operations and complex procedures; no initial install steps | Unlimited | On demand |
| `infrastructure.md` | SSOT for machines, network, Docker stacks, ports, cloud resources | Unlimited | Always |

## Content Rules

- Append to `history.md` and `CHANGELOG.md` with `doc-append`; never Edit them.
- When adding or moving a service, update `infrastructure.md` (path: `CLAUDE.local.md`) first, with `/update-infrastructure`.
- Cross-reference between documents; never duplicate content.
- WARN / HARD name rows of [coding/file-split.md](coding/file-split.md#size-limits); never copy its numbers.

## Progressive Disclosure (Cascade)

Give same-named files at each level the same kind of information, scoped to that level.
Keep only a summary and pointers in upper levels.

| Level | Example | Content |
|-------|---------|---------|
| Hub of hubs | `engineering/architecture.md` | One line per project, linking to its `architecture.md` |
| Project hub | `{project}/architecture.md` | Index or flat design doc |
| Detail | `{project}/architecture/design.md` | Full design detail |

When updating a project-level doc in my-specs-repo, also update its parent (`langchain/todo.md` → `engineering/todo.md`).
Repo-local `docs/` has no parent to update.

## Planning Pipeline Artifacts

- Intent: record scope, constraints, and timeline / dependency context, not a delivery plan.
  - When `CONFIRM_OUTLINE=off`, also record its direction.
- Outline: give each approach a **Delivery plan** (triage rationale / execution order / split policy).
  - When `CONFIRM_DETAIL=off`, finalize it here.
- Detail: place **Delivery plan** per `agents/detail-planner.md`.

## Sub-rules (loaded conditionally via the `paths:` frontmatter key)

- [docs/history.md](docs/history.md)
- [docs/todo.md](docs/todo.md)
- [docs/changelog.md](docs/changelog.md)
- [docs/architecture.md](docs/architecture.md)
- [docs/readme.md](docs/readme.md)
- [docs/env-example.md](docs/env-example.md)
- [docs/glossary.md](docs/glossary.md)
