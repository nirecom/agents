---
name: aws-scan-apps
description: Map application-layer AWS resources (ECS, Lambda, ALB, API Gateway) and write a topology to AWS_STATE_DIR.
model: sonnet
context: fork
---

Skip if `$AWS_STATE_DIR/apps-<YYYYMMDD>.json` is less than 4 hours old.

## Procedure

ASA-1. Verify prerequisites.
ASA-2. Enumerate (pass `--profile $AWS_PROFILE --region $AWS_DEFAULT_REGION`):
   - ECS: list-clusters, list-services, describe-task-definition
   - Lambda: `aws lambda list-functions`
   - ALB/NLB: `aws elbv2 describe-load-balancers`
   - API GW REST: `aws apigateway get-rest-apis`
   - API GW HTTP: `aws apigatewayv2 get-apis`
   - CloudFront: `aws cloudfront list-distributions`
ASA-3. Build topology: entry points (ALB/API GW/CloudFront) → compute (ECS/Lambda).
ASA-4. Write raw data to `$AWS_STATE_DIR/apps-<YYYYMMDD>.json`, with the region in each entry.
ASA-5. Write a summary to `$AWS_STATE_DIR/apps-<YYYYMMDD>.md`, without ARNs, domain names, or IDs:
   - Table: entry point type | backend type | count
ASA-6. Print only the count per type.

## Rules

- Use only read-only calls.
- Never show domain names, ARNs, or IDs in conversation.
- On AccessDeniedException, log to the state file and continue.
