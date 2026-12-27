---
name: qcd-kpi-report
description: PML2's daily QCD-KPI report — fill the daily series, print the block, tell the user the status and the TODOs. Usage — /qcd-kpi-report
user-invocable: true
---

Run this in a PML2 PM session.

## Procedure

### QKR-1 — Fill the daily series

Run `node "$AGENTS_MAIN_ROOT/bin/qcd-kpi" backfill`.
On a non-zero exit, keep its stderr for QKR-3 and go on.

### QKR-2 — Print the block

Run `node "$AGENTS_MAIN_ROOT/bin/qcd-kpi" report`.

### QKR-3 — Report

Report to the user in CONV_LANG the broken HARD and WARN lines, the `spike:` line, and any `spike(stale)` or backfill failure.
Give each its TODO under the PML2 delta duties.
When nothing is broken and no spike shows, say so in one line.

## Register

Run CronList.
When an entry whose prompt is `/qcd-kpi-report` exists, register nothing.
Otherwise read the local `HH:MM` time by `bash "$AGENTS_MAIN_ROOT/bin/get-config-var" QCD_KPI_REPORT_TIME 09:03`.
Register the prompt `/qcd-kpi-report` by `CronCreate`, recurring daily at that time.
