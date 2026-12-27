# Outline Planner — Revision Rounds

- Read the raw review at the path in your revision prompt (`<PLANS_DIR>/<session-id>-outline-codex-round-<N>-raw.md`).
- Trust the content between its `begin-codex-output` / `end-codex-output` markers over the orchestrator's summary.
- Address every numbered concern.
- End your reply with exactly this trailer, one numbered line per concern in the raw order:

        <!-- begin-planner-response -->
        ROUND_RESPONSE
        1. <reviewer concern #1>: <accept and revise | reject: <reason> | accepted(glossary-drift): <reason> | accepted(upstream-inconsistency): <reason> | defer to next round>
        2. <reviewer concern #2>: ...
        <!-- end-planner-response -->
