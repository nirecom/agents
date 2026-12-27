---
name: aws-scan-cost
description: Query current AWS billing data and identify top cost drivers using Cost Explorer.
model: sonnet
context: fork
---

Skip if `$AWS_STATE_DIR/cost-<YYYYMMDD>.json` is less than 4 hours old.

## Procedure

ASC-1. Verify prerequisites, including ce:GetCostAndUsage.
ASC-2. Query (pass `--profile $AWS_PROFILE`):
   - Current month: `aws ce get-cost-and-usage --time-period Start=<YYYY-MM-01>,End=<today> --granularity MONTHLY --metrics BlendedCost --group-by Type=DIMENSION,Key=SERVICE`
   - Previous month: same with prior month range
ASC-3. Identify top 5 cost drivers.
   Calculate MoM delta.
ASC-4. Write raw data to `$AWS_STATE_DIR/cost-<YYYYMMDD>.json`.
ASC-5. Write a summary to `$AWS_STATE_DIR/cost-<YYYYMMDD>.md`, without dollar amounts:
   - Top 5 services by cost (relative % or rank)
   - MoM trend per service (up/down/flat)
ASC-6. Print only ranks 1–5.

## Rules

- Use only read-only calls.
- Never show dollar amounts in conversation.
- Skip gracefully if Cost Explorer is disabled or access is denied.
- Give time ranges in UTC YYYY-MM-DD.
