---
name: aws-scan
description: Orchestrate a full AWS infrastructure scan across resources, security, cost, and applications.
model: opus
context: fork
---

When only one phase is needed, invoke that sub-skill directly.
Exit early on QNAP ($OSDIST = "qnap").

## Procedure

AS-1. Verify `aws --version`, AWS_PROFILE, and AWS_STATE_DIR (default ~/.aws-state).
   - Create the dir if absent.
AS-2. Invoke in order: /aws-scan-resources, /aws-scan-security, /aws-scan-cost, /aws-scan-apps.
AS-3. Write a consolidated summary to $AWS_STATE_DIR/scan-<YYYYMMDD>.md.

## Rules

- Use only read-only API calls.
- Never mutate resources.
- Write only under $AWS_STATE_DIR, never to public repo paths.
- Never show account IDs, ARNs, or IP addresses in conversation.
- Never hardcode AWS_STATE_DIR or AWS_WORK_DIR.
