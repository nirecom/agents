# Resolve PLANS_DIR — Shared Protocol

- Before the first plans-dir tool call, run `bash "$AGENTS_MAIN_ROOT/bin/workflow-plans-dir"` once per skill invocation, as one bare command.
  - It prints an absolute path.
- Never assign it to a variable and echo it back.
- Never add a caller-side `||` fallback or restate its fallback chain.
- Replace every `<PLANS_DIR>` with the printed literal path: Read/Write/Edit args, subagent prompts, and Bash args (quoted).
