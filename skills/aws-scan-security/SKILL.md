---
name: aws-scan-security
description: Evaluate IAM posture, public exposure, and security service status of the current AWS account.
model: opus
context: fork
---

Run `node "$AGENTS_MAIN_ROOT/bin/aws-scan" security` with a Bash timeout of 600000 ms, and report what it prints.
On a non-zero exit, report the reason and stop.

## Rules

- Make no other `aws` call.
- Never show identifiers from `$AWS_STATE_DIR/security-<YYYYMMDD>.json` in conversation.
- Report critical findings first.
- Report `unknown` checks as not checked, never as passed.
