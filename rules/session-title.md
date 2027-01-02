# Session Title

Applies when you rename this session on your own judgment; a name a hook note or a skill step hands you is used as given.

- Take the name from `node "$AGENTS_MAIN_ROOT/bin/session-name" --kind <pm|work|none> --session <sid>` and use its output unchanged.
  - For `work`, append `-- <issue refs>`.
- Never replace a name the user gave.

After any rename:

- Never report that the displayed title changed on the rename tool's return value alone.
- If the user says the title did not change, give them `/rename <name>` to type.
