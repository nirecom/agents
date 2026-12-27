# Subagent Concurrency — Shared Protocol

Consumers point here in one line.
Never restate the rule.
Worker call mechanics: `skills/_shared/worker-dispatch.md`.

## SC-P — Parallel dispatch (default)

- Dispatches are independent when they share no read/write dependency and never write the same target.
- Shared targets: same file/dir, artifact/state path, git index/tree/refs, or external resource (issue, PR, branch, mutating endpoint).
- Unsure whether a target is shared → use SC-S.
- Issue all independent dispatches in a single assistant message, with `run_in_background: false`.
- Pass paths as literal strings.
  - Subagents cannot expand `$VAR`.

## SC-S — Serial dispatch (state the reason)

- Go serial only when a later pass consumes an earlier pass's output, or two passes write the same target.
- Annotate with exactly this line: `Serial by dependency (SC-S): <shared state/target, and which pass owns it first>.`
- Serial without the annotation is a defect: parallelize per SC-P or annotate.

## SC-W — While waiting

- While one long-running subagent runs, add at most one line of filler work, using only frozen inputs (config probes, path resolution, upstream plan artifacts).
- Never touch state that subagent owns.
