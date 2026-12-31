---
name: aws-scan-resources
description: Enumerate AWS compute, storage, network, and IAM resources and write a structured inventory to AWS_STATE_DIR.
model: sonnet
context: fork
---

Run `node "$AGENTS_MAIN_ROOT/bin/aws-scan" resources` with a Bash timeout of 600000 ms, and report what it prints.
On a non-zero exit, report the reason and stop.

## Rules

- Make no other `aws` call.
- Never show ARNs, IDs, or IP addresses from `$AWS_STATE_DIR/resources-<YYYYMMDD>.json` in conversation.
- Report an `unknown`, `partial`, or `more exist` count as such, never as zero or complete.
