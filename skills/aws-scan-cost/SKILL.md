---
name: aws-scan-cost
description: Query current AWS billing data and identify top cost drivers using Cost Explorer.
model: sonnet
context: fork
---

Run `node "$AGENTS_MAIN_ROOT/bin/aws-scan" cost` with a Bash timeout of 600000 ms, and report what it prints.
On a non-zero exit, report the reason and stop.

## Rules

- Make no other `aws` call.
- Never show dollar amounts from `$AWS_STATE_DIR/cost-<YYYYMMDD>.json` in conversation.
