# Complexity Evaluation + Outline-Skip Judgment — Shared Procedure

Substitute `<SESSION_ID>` with its literal value before issuing any command.

## COS-1 — Complexity

Follow `skills/_shared/jev-two-stage-judge.md` with point=`complexity-judge` stage=`complexity`.

## COS-2 — Outline skip

Follow `skills/_shared/jev-two-stage-judge.md` with point=`outline-skip` stage=`complexity`.

## COS-3 — Branch on `SKIP=`

- `SKIP=true` → outline is already settled.
  - Follow `skills/_shared/jev-two-stage-judge.md` with point=`detail-skip` stage=`complexity`, then the caller's next step.
- `SKIP=false` → outline runs; continue with the caller's next step.
