---
paths:
  - "README.md"
---

## README.md Rules

- Put initial install/setup instructions here, not in `ops.md`.
- Keep it concise: link to `architecture.md` for internals and design rationale, `ops.md` for detailed procedures.
- my-specs-repo projects: keep README.md in the source repo root, not in my-specs-repo.

## Section Importance Order

- Order sections as in the block below.
  - A section may be omitted.
- `bin/review-doc-heading-order` parses the block (`<rank> <class>: <aliases>`).
  - Editing it re-defines the `review_docs` heading gate.

<!-- readme-section-order:start -->
<!-- 1 what: what, what it does, about, overview, why -->
<!-- 2 quickstart: quickstart, quick start, install, installation, setup, getting started -->
<!-- 3 usage: usage, how to use, examples -->
<!-- 4 configuration: configuration, config, settings, options -->
<!-- 5 reference: reference, advanced, architecture, details, internals -->
<!-- 6 contributing: contributing, development, license, licence -->
<!-- readme-section-order:end -->
