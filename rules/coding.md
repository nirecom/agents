---
paths:
  - ".on-demand-only/never-match"
---
<!-- injection: on-demand-only - auto-injection disabled; the owning skill Reads it explicitly. -->

# Coding Guidelines

## Public GitHub Rules

- Never commit private information.
  - Use generic placeholders. Detected patterns: `docs/scan-outbound.md`.
- Use the `example.com` domain for fictional email addresses in tests.
- Before writing machine-specific information to a public file, check `.private-info-blocklist` in the repo root.
  - Skip silently if absent.
- Add `.env` to `.gitignore`.
- Never add `Co-Authored-By` trailers to commit messages.
- Choose the simplest implementation.

## Comments

- Before the first comment, run `bash "$AGENTS_MAIN_ROOT/bin/get-config-var" COMMENT_BLOCK_MAX_LINES 10`.
  - No comment block may exceed the printed line count.
- Write no comment by default.
  Only these are allowed:
  - File header: what a reader needs before reading the file.
  - Mid-file: 1–2 lines, only when the intent is undecipherable without them.

## Migration Code Blocks

Wrap temporary migration code in these three lines, the second immediately after the first:

- `# --- BEGIN temporary: <old> → <new> migration added YYYY-MM-DD ---`
- `# deletion-condition: <machine-checkable or human-verifiable condition>`
- `# --- END temporary: <old> → <new> migration ---`

In JavaScript, use `//` instead of `#`.
` -> ` may replace ` → `.
Add missing fields to an older block only when next editing its file.

For installer and system configuration work, Read `rules/installer.md`.

## bin/ Script Execute Bit

After adding a script (`.sh`, or extensionless with a shebang) under `bin/`, immediately run `git update-index --chmod=+x <path>`.

## Shell Variable Names

- Never name a script variable after an identifier the OS or shell exports by default.
  - The list is `RESERVED` in `tests/bin/feature-shell-reserved-identifiers.sh`.
- Use a tool-specific prefix instead (`CODEX_PROMPT`, not `PROMPT`).
- Sole exception: appending or prepending to the existing `PATH`.

To name or derive a repository root in code, see `docs/architecture/claude-code/root-names.md`.

## File Naming Conventions

- Backup files: `.bak`, overwriting the previous one.
  - `.bak.YYYYMMDD_HHMMSS` only when history must be preserved.

## Sub-rules (loaded by their own `paths:`)

- [coding/python.md](coding/python.md)
- [coding/nodejs.md](coding/nodejs.md)
- [coding/file-split.md](coding/file-split.md)
