---
name: aws-scan-resources
description: Enumerate AWS compute, storage, network, and IAM resources and write a structured inventory to AWS_STATE_DIR.
model: sonnet
context: fork
---

Skip if `$AWS_STATE_DIR/resources-<YYYYMMDD>.json` is less than 4 hours old.

## Procedure

ASR-1. Verify: aws CLI, AWS_PROFILE, AWS_STATE_DIR.
ASR-2. Enumerate one region (pass `--profile $AWS_PROFILE --region $AWS_DEFAULT_REGION` on every call):
   - EC2: `aws ec2 describe-instances --query 'Reservations[].Instances[].{id:InstanceId,state:State.Name,type:InstanceType}'`
   - ECS: `aws ecs list-clusters` + `aws ecs list-services --cluster <name>`
   - Lambda: `aws lambda list-functions --query 'Functions[].{name:FunctionName,runtime:Runtime}'`
   - S3: `aws s3api list-buckets --query 'Buckets[].Name'`
   - EBS: `aws ec2 describe-volumes --query 'Volumes[].{id:VolumeId,size:Size,state:State}'`
   - RDS: `aws rds describe-db-instances --query 'DBInstances[].{id:DBInstanceIdentifier,engine:Engine}'`
   - VPC/SG: `aws ec2 describe-vpcs`, `aws ec2 describe-security-groups`
   - IAM: `aws iam list-users`, `aws iam list-roles`, `aws iam list-policies --scope Local`
ASR-3. Write raw data to `$AWS_STATE_DIR/resources-<YYYYMMDD>.json`.
ASR-4. Write a summary to `$AWS_STATE_DIR/resources-<YYYYMMDD>.md`, without ARNs, IDs, or IP addresses:
   - Header: profile, region, scan timestamp
   - Table: resource type | count | notes (e.g. running/stopped for EC2)
ASR-5. Print only the count per resource type.

## Rules

- Use only list-*, describe-*, get-* calls.
- Never show identifiers (ARNs, IDs, IPs) in conversation.
- Use --no-paginate; fall back to --max-items 1000 where needed.
- On AccessDeniedException, log to the state file and continue.
