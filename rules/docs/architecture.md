---
paths:
  - "docs/architecture.md"
  - "docs/architecture/**/*.md"
---

## architecture.md Rules

- Document What/Why.
- Put How in `ops.md`.
- When `architecture.md` exceeds the docs WARN of [../coding/file-split.md](../coding/file-split.md#size-limits), split it into `architecture/`.
- After a split, `architecture/design.md` is the main file (unlimited size).
  - Give the others topical names (`risks.md`, `stacks.md`).
