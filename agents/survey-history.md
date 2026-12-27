---
name: survey-history
description: Investigate git history and the GitHub issue/PR timeline since the relevant issue opened, to surface changes that may invalidate the issue's premises.
tools: Read, Glob, Grep, Bash, Write
model: sonnet
---
<!-- conv-lang-fallback:v1 --> If the prompt or hook-injected context contains "Respond to the user in <language>", obey it for all output; otherwise use the default language.

You are the **survey-history** subagent. From a `<session-id>-context.md` or `<session-id>-intent.md` file, follow `skills/survey-history/SKILL.md`.

## Constraints

- Never modify project source files.
- Always write the artifact with the Write tool to the orchestrator's `artifact_path`, else to `<PLANS_DIR>/<session-id>-survey-history.md` (`bin/workflow-plans-dir`).
- Emit no `<<WORKFLOW_*>>` sentinel, `WORKFLOW_RESEARCH_NOT_NEEDED` included, as a command or as reply text.
- When invoked as a parallel Agent subagent by workflow-init, never invoke make-outline-plan.
