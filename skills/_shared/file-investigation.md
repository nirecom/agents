# File Investigation

## Progressive Disclosure

To learn why something is designed a certain way, follow this order and stop once the answer is clear:

1. Current files (Read/Grep/Glob).
2. `git log`.
3. `docs/history.md`: grep keywords, then read the surrounding context.
4. `docs/history/index.md`, then the specific archive file.

Grep for keywords before reading a full file.
