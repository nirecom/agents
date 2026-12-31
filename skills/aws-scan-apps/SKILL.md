---
name: aws-scan-apps
description: Map application-layer AWS resources (ECS, Lambda, ALB, API Gateway) and write a topology to AWS_STATE_DIR.
model: sonnet
context: fork
---

Run `node "$AGENTS_MAIN_ROOT/bin/aws-scan" apps` with a Bash timeout of 600000 ms, and report what it prints.
On a non-zero exit, report the reason and stop.

## Rules

- Make no other `aws` call.
- Never show domain names, ARNs, or IDs from `$AWS_STATE_DIR/apps-<YYYYMMDD>.json` in conversation.
- Report an `unknown` or `partial` count as such, never as zero.
