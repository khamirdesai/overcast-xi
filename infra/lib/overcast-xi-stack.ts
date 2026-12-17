import { resolve } from "node:path";
import * as cdk from "aws-cdk-lib";
import * as apigwv2 from "aws-cdk-lib/aws-apigatewayv2";
import * as integrations from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import * as s3 from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";

export class OvercastXiStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const allowedOriginParam = new cdk.CfnParameter(this, "AllowedOrigin", {
      type: "String",
      default: "*",
      description: "Allowed CORS origin for the HTTP API (set CloudFront URL in production).",
    });

    // 1. Private S3 bucket for static frontend + distributable PMTiles map extract
    const webBucket = new s3.Bucket(this, "WebAssetsBucket", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // 2. Separate private versioned S3 bucket for replay snapshots, eval, and sealed outcomes
    const dataBucket = new s3.Bucket(this, "DataArtifactsBucket", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // 3. CloudFront with Origin Access Control (OAC) over private web S3 bucket
    const s3Origin = origins.S3BucketOrigin.withOriginAccessControl(webBucket);

    const tileResponseHeaders = new cloudfront.ResponseHeadersPolicy(
      this,
      "TileRangeCorsHeaders",
      {
        corsBehavior: {
          accessControlAllowCredentials: false,
          accessControlAllowHeaders: ["Range", "If-Range"],
          accessControlAllowMethods: ["GET", "HEAD"],
          accessControlAllowOrigins: ["*"],
          accessControlExposeHeaders: ["Accept-Ranges", "Content-Range", "Content-Length", "ETag"],
          originOverride: true,
        },
      }
    );

    const distribution = new cloudfront.Distribution(this, "WebDistribution", {
      defaultRootObject: "index.html",
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
      defaultBehavior: {
        origin: s3Origin,
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
      },
      additionalBehaviors: {
        "tiles/*": {
          origin: s3Origin,
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
          cachedMethods: cloudfront.CachedMethods.CACHE_GET_HEAD,
          cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
          responseHeadersPolicy: tileResponseHeaders,
        },
      },
      errorResponses: [
        {
          httpStatus: 403,
          responseHttpStatus: 200,
          responsePagePath: "/index.html",
          ttl: cdk.Duration.minutes(5),
        },
      ],
    });

    const backendBundlePath = resolve(process.cwd(), "../backend/dist-lambda");

    // 4. Isolated Compare Lambda (snapshots/* and eval/* ONLY; explicit Deny on outcomes/*)
    const compareLogGroup = new logs.LogGroup(this, "CompareLogGroup", {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const compareRole = new iam.Role(this, "CompareLambdaRole", {
      assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
      description: "Least-privilege role for Overcast XI CompareLambda (no outcomes/ read access).",
    });
    compareRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["logs:CreateLogStream", "logs:PutLogEvents"],
        resources: [compareLogGroup.logGroupArn, `${compareLogGroup.logGroupArn}:*`],
      })
    );
    compareRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["s3:GetObject"],
        resources: [
          `${dataBucket.bucketArn}/snapshots/*`,
          `${dataBucket.bucketArn}/eval/*`,
        ],
      })
    );
    compareRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.DENY,
        actions: ["s3:GetObject", "s3:ListBucket", "s3:PutObject"],
        resources: [`${dataBucket.bucketArn}/outcomes/*`],
      })
    );

    const compareFn = new lambda.Function(this, "CompareLambda", {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "compareHandler.handler",
      code: lambda.Code.fromAsset(backendBundlePath),
      role: compareRole,
      memorySize: 256,
      timeout: cdk.Duration.seconds(10),
      reservedConcurrentExecutions: 10,
      logGroup: compareLogGroup,
      environment: {
        DATA_BUCKET_NAME: dataBucket.bucketName,
        SNAPSHOT_PREFIX: "snapshots/",
        EVAL_PREFIX: "eval/",
        ALLOWED_ORIGINS: allowedOriginParam.valueAsString,
      },
    });

    // 5. Isolated Reveal Lambda (outcomes/* ONLY; explicit Deny on snapshots/* and eval/*)
    const revealLogGroup = new logs.LogGroup(this, "RevealLogGroup", {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const revealRole = new iam.Role(this, "RevealLambdaRole", {
      assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
      description: "Least-privilege role for Overcast XI RevealLambda (outcomes/ read only).",
    });
    revealRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["logs:CreateLogStream", "logs:PutLogEvents"],
        resources: [revealLogGroup.logGroupArn, `${revealLogGroup.logGroupArn}:*`],
      })
    );
    revealRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["s3:GetObject"],
        resources: [`${dataBucket.bucketArn}/outcomes/*`],
      })
    );
    revealRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.DENY,
        actions: ["s3:GetObject", "s3:ListBucket", "s3:PutObject"],
        resources: [
          `${dataBucket.bucketArn}/snapshots/*`,
          `${dataBucket.bucketArn}/eval/*`,
        ],
      })
    );

    const revealFn = new lambda.Function(this, "RevealLambda", {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "revealHandler.handler",
      code: lambda.Code.fromAsset(backendBundlePath),
      role: revealRole,
      memorySize: 256,
      timeout: cdk.Duration.seconds(10),
      reservedConcurrentExecutions: 10,
      logGroup: revealLogGroup,
      environment: {
        DATA_BUCKET_NAME: dataBucket.bucketName,
        OUTCOME_PREFIX: "outcomes/",
        ALLOWED_ORIGINS: allowedOriginParam.valueAsString,
      },
    });

    // 6. HTTP API Gateway with explicit CORS & bounded throttling
    const httpApi = new apigwv2.HttpApi(this, "OvercastXiHttpApi", {
      corsPreflight: {
        allowHeaders: ["content-type"],
        allowMethods: [
          apigwv2.CorsHttpMethod.GET,
          apigwv2.CorsHttpMethod.POST,
          apigwv2.CorsHttpMethod.OPTIONS,
        ],
        allowOrigins: [allowedOriginParam.valueAsString],
      },
    });

    const compareIntegration = new integrations.HttpLambdaIntegration(
      "CompareIntegration",
      compareFn
    );
    const revealIntegration = new integrations.HttpLambdaIntegration(
      "RevealIntegration",
      revealFn
    );

    httpApi.addRoutes({
      path: "/api/snapshots",
      methods: [apigwv2.HttpMethod.GET],
      integration: compareIntegration,
    });
    httpApi.addRoutes({
      path: "/api/snapshots/{id}",
      methods: [apigwv2.HttpMethod.GET],
      integration: compareIntegration,
    });
    httpApi.addRoutes({
      path: "/api/evaluation",
      methods: [apigwv2.HttpMethod.GET],
      integration: compareIntegration,
    });
    httpApi.addRoutes({
      path: "/api/compare",
      methods: [apigwv2.HttpMethod.POST],
      integration: compareIntegration,
    });
    httpApi.addRoutes({
      path: "/api/reveal/{snapshotId}",
      methods: [apigwv2.HttpMethod.GET],
      integration: revealIntegration,
    });

    const defaultStage = httpApi.defaultStage?.node.defaultChild as apigwv2.CfnStage | undefined;
    if (defaultStage) {
      defaultStage.defaultRouteSettings = {
        throttlingBurstLimit: 50,
        throttlingRateLimit: 25,
      };
    }

    // 7. CloudWatch alarms on errors & latency
    new cloudwatch.Alarm(this, "CompareErrorsAlarm", {
      metric: compareFn.metricErrors({ period: cdk.Duration.minutes(5) }),
      threshold: 1,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });

    new cloudwatch.Alarm(this, "RevealErrorsAlarm", {
      metric: revealFn.metricErrors({ period: cdk.Duration.minutes(5) }),
      threshold: 1,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });

    new cdk.CfnOutput(this, "CloudFrontUrl", {
      value: `https://${distribution.distributionDomainName}`,
    });
    new cdk.CfnOutput(this, "HttpApiUrl", {
      value: httpApi.apiEndpoint,
    });
    new cdk.CfnOutput(this, "WebBucketName", {
      value: webBucket.bucketName,
    });
    new cdk.CfnOutput(this, "DataBucketName", {
      value: dataBucket.bucketName,
    });
    new cdk.CfnOutput(this, "CompareRoleArn", {
      value: compareRole.roleArn,
    });
    new cdk.CfnOutput(this, "RevealRoleArn", {
      value: revealRole.roleArn,
    });
  }
}
