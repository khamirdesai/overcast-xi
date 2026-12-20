# Overcast XI — AWS Deployment, Rollback & Teardown Guide

> **Region alignment note:** Commands below originally referenced `ap-south-1`. Live deployment uses the project's selected Region `ap-southeast-2` via `infra/lib/overcast-xi-stack.ts` (set `CDK_DEFAULT_REGION=ap-southeast-2` and `--region ap-southeast-2`).

## Prerequisites
- Authenticated temporary AWS sandbox profile (`aws sts get-caller-identity`) targeting `ap-south-1` (Mumbai).
- Built backend Lambda bundle (`npm run build:lambda --workspace=backend`).

## 1. Bundle Lambdas
```bash
npm run build --workspace=shared
npm run build --workspace=backend
npm run bundle:lambda --workspace=backend
```

## 2. Deploy via CDK v2 (preferred when bootstrap exists)
```bash
export CDK_DEFAULT_REGION=ap-south-1
npm run synth --workspace=infra
npx --workspace=infra cdk deploy --require-approval never
```

### Alternative: Scoped CloudFormation (if CDK bootstrap is unavailable)
```bash
aws cloudformation deploy \
  --stack-name OvercastXiStack \
  --template-file infra/template.yaml \
  --capabilities CAPABILITY_IAM \
  --region ap-south-1 \
  --parameter-overrides LambdaCodeBucket=<YOUR_ARTEFACT_BUCKET>
```

## 3. Upload Private Data Prefixes & Verify IAM Isolation
```bash
DATA_BUCKET=$(aws cloudformation describe-stacks --stack-name OvercastXiStack --region ap-south-1 \
  --query "Stacks[0].Outputs[?OutputKey=='DataBucketName'].OutputValue" --output text)

aws s3 sync data/snapshots/ "s3://${DATA_BUCKET}/snapshots/" --delete
aws s3 sync data/eval/ "s3://${DATA_BUCKET}/eval/" --delete
aws s3 sync data/outcomes/ "s3://${DATA_BUCKET}/outcomes/" --delete

bash infra/scripts/verify_iam_isolation.sh OvercastXiStack
```

## 4. Rollback
Both `WebAssetsBucket` and `DataArtifactsBucket` enable S3 versioning. Restore any prior manifest or snapshot object version by copying its prior `VersionId` to current key and creating a CloudFront invalidation (`/*`).

## 5. Teardown
```bash
npx --workspace=infra cdk destroy
# Or: aws cloudformation delete-stack --stack-name OvercastXiStack --region ap-south-1
```
