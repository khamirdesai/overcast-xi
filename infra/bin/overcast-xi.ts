#!/usr/bin/env node
import * as cdk from "aws-cdk-lib";
import { OvercastXiStack } from "../lib/overcast-xi-stack.js";

const app = new cdk.App();
new OvercastXiStack(app, "OvercastXiStack", {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? "ap-southeast-2",
  },
  description:
    "Overcast XI Clear Air Window: CloudFront + OAC private S3 web, isolated Compare/Reveal HTTP API Lambdas",
});
