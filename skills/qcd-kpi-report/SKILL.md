---
name: qcd-kpi-report
description: PML2's daily QCD-KPI report — fill the daily series, print the QCD-KPI block, and tell the user the status and the TODOs. Usage — /qcd-kpi-report
user-invocable: true
---

Run this in a PML2 PM session; the daily `CronCreate` entry of `## Register` types it, and the user may type it at any time.

## Procedure

### QKR-1 — Fill the daily series

Run `node "$AGENTS_MAIN_ROOT/bin/qcd-kpi" backfill`; on a non-zero exit, keep its stderr lines for QKR-3 and go on.

### QKR-2 — Print the block

Run `node "$AGENTS_MAIN_ROOT/bin/qcd-kpi" report` and read its stdout as the current QCD-KPI block.

### QKR-3 — Report

Tell the user in CONV_LANG the broken HARD and WARN lines, the `spike:` line and any `spike(stale)` or backfill failure, each with its TODO under the PML2 delta duties.
When nothing is broken and no spike shows, say so in one line.

## Register

Run CronList; when an entry whose prompt is `/qcd-kpi-report` exists, register nothing.
Otherwise read the time by `bash "$AGENTS_MAIN_ROOT/bin/get-config-var" QCD_KPI_REPORT_TIME 09:03` (`HH:MM`, local).
Register it by `CronCreate` with the prompt `/qcd-kpi-report`, recurring daily at that minute and hour.
