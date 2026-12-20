#!/usr/bin/env bash
set -euo pipefail

# Negative IAM verification script for Overcast XI deployed stack.
# Proves CompareLambdaRole CANNOT read outcomes/* and RevealLambdaRole CANNOT read snapshots/*.
# Live production Region is ap-southeast-2 (override with AWS_REGION if needed).
STACK_NAME="${1:-OvercastXiStack}"
REGION="${AWS_REGION:-ap-southeast-2}"

COMPARE_ROLE_ARN=$(aws cloudformation describe-stacks --stack-name "$STACK_NAME" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='CompareRoleArn'].OutputValue" --output text)
REVEAL_ROLE_ARN=$(aws cloudformation describe-stacks --stack-name "$STACK_NAME" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='RevealRoleArn'].OutputValue" --output text)
DATA_BUCKET=$(aws cloudformation describe-stacks --stack-name "$STACK_NAME" --region "$REGION" \
  --query "Stacks[0].Outputs[?OutputKey=='DataBucketName'].OutputValue" --output text)

echo "Checking CompareLambdaRole ($COMPARE_ROLE_ARN) ..."
aws iam simulate-principal-policy \
  --policy-source-arn "$COMPARE_ROLE_ARN" \
  --action-names s3:GetObject \
  --resource-arns "arn:aws:s3:::${DATA_BUCKET}/snapshots/index.json" \
                  "arn:aws:s3:::${DATA_BUCKET}/outcomes/delhi-2024-12-01-0900ist.json" \
  --query "EvaluationResults[*].{Resource:EvalResourceName,Decision:EvalDecision}" \
  --output table

echo "Checking RevealLambdaRole ($REVEAL_ROLE_ARN) ..."
aws iam simulate-principal-policy \
  --policy-source-arn "$REVEAL_ROLE_ARN" \
  --action-names s3:GetObject \
  --resource-arns "arn:aws:s3:::${DATA_BUCKET}/outcomes/delhi-2024-12-01-0900ist.json" \
                  "arn:aws:s3:::${DATA_BUCKET}/snapshots/index.json" \
  --query "EvaluationResults[*].{Resource:EvalResourceName,Decision:EvalDecision}" \
  --output table
