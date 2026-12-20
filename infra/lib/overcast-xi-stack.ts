import { resolve } from "node:path";
import * as cdk from "aws-cdk-lib";
import * as apigwv2 from "aws-cdk-lib/aws-apigatewayv2";
import * as integrations from "aws-cdk-lib/aws-apigatewayv2-integrations";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cognito from "aws-cdk-lib/aws-cognito";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as events from "aws-cdk-lib/aws-events";
import * as targets from "aws-cdk-lib/aws-events-targets";
import * as iam from "aws-cdk-lib/aws-iam";
import * as kms from "aws-cdk-lib/aws-kms";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import * as sfn from "aws-cdk-lib/aws-stepfunctions";
import * as tasks from "aws-cdk-lib/aws-stepfunctions-tasks";
import * as sns from "aws-cdk-lib/aws-sns";
import * as sqs from "aws-cdk-lib/aws-sqs";
import * as ssm from "aws-cdk-lib/aws-ssm";
import * as verifiedpermissions from "aws-cdk-lib/aws-verifiedpermissions";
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
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // 2. Separate private versioned S3 bucket for replay snapshots, eval, and sealed outcomes
    const dataBucket = new s3.Bucket(this, "DataArtifactsBucket", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // 3. DynamoDB CAS City Pointer table (PAY_PER_REQUEST, monotonic issueEpoch conditional writes)
    const cityPointerTable = new dynamodb.Table(this, "CityPointerTable", {
      partitionKey: { name: "cityId", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // 3b. Shared L2 Explore Cache & Chaos Override table with native DynamoDB TTL
    const exploreCacheTable = new dynamodb.Table(this, "ExploreCacheTable", {
      partitionKey: { name: "cacheKey", type: dynamodb.AttributeType.STRING },
      timeToLiveAttribute: "expiresAt",
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // 4. SQS Dead Letter Queue for failed hourly ingestion cycles
    const ingestDlq = new sqs.Queue(this, "IngestDeadLetterQueue", {
      retentionPeriod: cdk.Duration.days(14),
      encryption: sqs.QueueEncryption.SQS_MANAGED,
    });

    // 5. Optional CloudFront with OAC (enabled via -c enableCloudFront=true after AWS Support verification)
    const enableCloudFront = this.node.tryGetContext("enableCloudFront") === "true";
    let distribution: cloudfront.Distribution | undefined;
    if (enableCloudFront) {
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

      distribution = new cloudfront.Distribution(this, "WebDistribution", {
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
    }

    const backendBundlePath = resolve(process.cwd(), "../backend/dist-lambda");

    // 6. Isolated Compare Lambda (snapshots/* and eval/* ONLY; explicit Deny on outcomes/*)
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
      tracing: lambda.Tracing.ACTIVE,
      logGroup: compareLogGroup,
      environment: {
        DATA_BUCKET_NAME: dataBucket.bucketName,
        SNAPSHOT_PREFIX: "snapshots/",
        EVAL_PREFIX: "eval/",
        ALLOWED_ORIGINS: allowedOriginParam.valueAsString,
      },
    });

    // 7. Isolated Reveal Lambda (outcomes/* ONLY; explicit Deny on snapshots/* and eval/*)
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
      tracing: lambda.Tracing.ACTIVE,
      logGroup: revealLogGroup,
      environment: {
        DATA_BUCKET_NAME: dataBucket.bucketName,
        OUTCOME_PREFIX: "outcomes/",
        ALLOWED_ORIGINS: allowedOriginParam.valueAsString,
      },
    });

    // 8. Scheduled Ingest Lambda (disabled by default in replay mode; CAS pointer + DLQ)
    const ingestLogGroup = new logs.LogGroup(this, "IngestLogGroup", {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const ingestRole = new iam.Role(this, "IngestLambdaRole", {
      assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
      description: "Hourly collector role: writes snapshots/* and CAS pointer only; no outcomes/*.",
    });
    ingestRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["logs:CreateLogStream", "logs:PutLogEvents"],
        resources: [ingestLogGroup.logGroupArn, `${ingestLogGroup.logGroupArn}:*`],
      })
    );
    ingestRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["s3:PutObject"],
        resources: [`${dataBucket.bucketArn}/snapshots/*`],
      })
    );
    ingestRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"],
        resources: [cityPointerTable.tableArn],
      })
    );
    ingestRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["sqs:SendMessage"],
        resources: [ingestDlq.queueArn],
      })
    );
    ingestRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.DENY,
        actions: ["s3:GetObject", "s3:ListBucket", "s3:PutObject"],
        resources: [`${dataBucket.bucketArn}/outcomes/*`],
      })
    );

    const ingestFn = new lambda.Function(this, "IngestLambda", {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "ingestHandler.handler",
      code: lambda.Code.fromAsset(backendBundlePath),
      role: ingestRole,
      memorySize: 256,
      timeout: cdk.Duration.seconds(30),
      tracing: lambda.Tracing.ACTIVE,
      deadLetterQueue: ingestDlq,
      logGroup: ingestLogGroup,
      environment: {
        DATA_BUCKET_NAME: dataBucket.bucketName,
        CITY_POINTER_TABLE: cityPointerTable.tableName,
        ENABLE_LIVE_INGEST: "true",
      },
    });

    // 8b. Autonomous Live Proxy Lambda (Open-Meteo CAMS + OSRM routing; zero S3 outcomes/ access)
    const liveLogGroup = new logs.LogGroup(this, "LiveProxyLogGroup", {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    const liveRole = new iam.Role(this, "LiveProxyLambdaRole", {
      assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
      description: "Read-only public upstream proxy for /api/live and /api/route; zero S3 bucket access.",
    });
    liveRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["logs:CreateLogStream", "logs:PutLogEvents"],
        resources: [liveLogGroup.logGroupArn, `${liveLogGroup.logGroupArn}:*`],
      })
    );
    liveRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"],
        resources: [exploreCacheTable.tableArn],
      })
    );
    liveRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.DENY,
        actions: ["s3:*"],
        resources: [dataBucket.bucketArn, `${dataBucket.bucketArn}/*`],
      })
    );

    const liveFn = new lambda.Function(this, "LiveProxyLambda", {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "liveHandler.handler",
      code: lambda.Code.fromAsset(backendBundlePath),
      role: liveRole,
      memorySize: 256,
      timeout: cdk.Duration.seconds(15),
      tracing: lambda.Tracing.ACTIVE,
      logGroup: liveLogGroup,
      environment: {
        EXPLORE_CACHE_TABLE: exploreCacheTable.tableName,
        ALLOWED_ORIGINS: allowedOriginParam.valueAsString,
      },
    });

    const hourlySchedule = new events.Rule(this, "HourlyIngestSchedule", {
      schedule: events.Schedule.rate(cdk.Duration.hours(1)),
      enabled: true, // Live Open-Meteo CAMS batched snapshot collector
      targets: [new targets.LambdaFunction(ingestFn)],
    });

    // 8c. Captain Auth, Team Profile & Saved Dispatches (Cognito UserPool + DynamoDB CaptainStateTable)
    const captainUserPool = new cognito.UserPool(this, "CaptainUserPool", {
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      passwordPolicy: { minLength: 8, requireLowercase: true, requireDigits: true },
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    const captainUserPoolClient = captainUserPool.addClient("CaptainWebClient", {
      authFlows: { userPassword: true, userSrp: true },
    });

    const captainStateTable = new dynamodb.Table(this, "CaptainStateTable", {
      partitionKey: { name: "pk", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "sk", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const captainLogGroup = new logs.LogGroup(this, "CaptainLogGroup", {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    const captainRole = new iam.Role(this, "CaptainLambdaRole", {
      assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
      description: "Captain auth/profile/decision persistence; zero access to S3 air-quality buckets.",
    });
    captainRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["logs:CreateLogStream", "logs:PutLogEvents"],
        resources: [captainLogGroup.logGroupArn, `${captainLogGroup.logGroupArn}:*`],
      })
    );
    captainRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query", "dynamodb:DeleteItem"],
        resources: [captainStateTable.tableArn],
      })
    );
    captainRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.DENY,
        actions: ["s3:*"],
        resources: [dataBucket.bucketArn, `${dataBucket.bucketArn}/*`],
      })
    );

    const captainFn = new lambda.Function(this, "CaptainLambda", {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "captainHandler.handler",
      code: lambda.Code.fromAsset(backendBundlePath),
      role: captainRole,
      memorySize: 256,
      timeout: cdk.Duration.seconds(10),
      tracing: lambda.Tracing.ACTIVE,
      logGroup: captainLogGroup,
      environment: {
        CAPTAIN_TABLE_NAME: captainStateTable.tableName,
        CAPTAIN_USER_POOL_ID: captainUserPool.userPoolId,
        ALLOWED_ORIGINS: allowedOriginParam.valueAsString,
      },
    });

    // 8d. Grounded AI Captain Coach (Amazon Bedrock Converse API; zero S3 outcomes access)
    const coachLogGroup = new logs.LogGroup(this, "CoachLogGroup", {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    const coachRole = new iam.Role(this, "CoachLambdaRole", {
      assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
      description: "Grounded captain coach via Bedrock Converse API; zero S3 bucket access.",
    });
    coachRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["logs:CreateLogStream", "logs:PutLogEvents"],
        resources: [coachLogGroup.logGroupArn, `${coachLogGroup.logGroupArn}:*`],
      })
    );
    coachRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["bedrock:InvokeModel"],
        resources: [
          "arn:aws:bedrock:*::foundation-model/*",
          "arn:aws:bedrock:*:*:inference-profile/*",
        ],
      })
    );
    coachRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.DENY,
        actions: ["s3:*"],
        resources: [dataBucket.bucketArn, `${dataBucket.bucketArn}/*`],
      })
    );

    const coachFn = new lambda.Function(this, "CoachLambda", {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "coachHandler.handler",
      code: lambda.Code.fromAsset(backendBundlePath),
      role: coachRole,
      memorySize: 256,
      timeout: cdk.Duration.seconds(15),
      tracing: lambda.Tracing.ACTIVE,
      logGroup: coachLogGroup,
      environment: {
        ENABLE_BEDROCK_COACH: "true",
        BEDROCK_REGION: this.region,
        BEDROCK_MODEL_ID: "apac.amazon.nova-lite-v1:0",
        ALLOWED_ORIGINS: allowedOriginParam.valueAsString,
      },
    });

    // 9. HTTP API Gateway with explicit CORS & bounded throttling
    const httpApi = new apigwv2.HttpApi(this, "OvercastXiHttpApi", {
      corsPreflight: {
        allowHeaders: ["content-type", "authorization", "x-captain-token"],
        allowMethods: [
          apigwv2.CorsHttpMethod.GET,
          apigwv2.CorsHttpMethod.POST,
          apigwv2.CorsHttpMethod.PUT,
          apigwv2.CorsHttpMethod.DELETE,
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
    const liveIntegration = new integrations.HttpLambdaIntegration(
      "LiveIntegration",
      liveFn
    );
    const captainIntegration = new integrations.HttpLambdaIntegration(
      "CaptainIntegration",
      captainFn
    );
    const coachIntegration = new integrations.HttpLambdaIntegration(
      "CoachIntegration",
      coachFn
    );

    for (const path of [
      "/api/snapshots",
      "/api/snapshots/{id}",
      "/api/evaluation",
      "/api/spatial",
      "/api/system",
      "/api/system/probe-iam-deny",
    ]) {
      httpApi.addRoutes({
        path,
        methods: [apigwv2.HttpMethod.GET],
        integration: compareIntegration,
      });
    }
    for (const path of [
      "/api/live",
      "/api/route",
      "/api/geocode",
      "/api/explore",
      "/api/engineering/status",
    ]) {
      httpApi.addRoutes({
        path,
        methods: [apigwv2.HttpMethod.GET],
        integration: liveIntegration,
      });
    }
    for (const path of ["/api/engineering/chaos", "/api/engineering/stampede"]) {
      httpApi.addRoutes({
        path,
        methods: [apigwv2.HttpMethod.POST],
        integration: liveIntegration,
      });
    }
    httpApi.addRoutes({
      path: "/api/compare",
      methods: [apigwv2.HttpMethod.POST],
      integration: compareIntegration,
    });
    httpApi.addRoutes({
      path: "/api/coach",
      methods: [apigwv2.HttpMethod.POST],
      integration: coachIntegration,
    });
    httpApi.addRoutes({
      path: "/api/captain/auth",
      methods: [apigwv2.HttpMethod.POST],
      integration: captainIntegration,
    });
    httpApi.addRoutes({
      path: "/api/captain/profile",
      methods: [apigwv2.HttpMethod.GET, apigwv2.HttpMethod.PUT],
      integration: captainIntegration,
    });
    httpApi.addRoutes({
      path: "/api/captain/decisions",
      methods: [apigwv2.HttpMethod.GET, apigwv2.HttpMethod.POST],
      integration: captainIntegration,
    });
    httpApi.addRoutes({
      path: "/api/captain/decisions/{decisionId}",
      methods: [apigwv2.HttpMethod.DELETE],
      integration: captainIntegration,
    });
    httpApi.addRoutes({
      path: "/api/captain/decisions/{decisionId}/rsvp",
      methods: [apigwv2.HttpMethod.POST],
      integration: captainIntegration,
    });
    httpApi.addRoutes({
      path: "/api/reveal/{snapshotId}",
      methods: [apigwv2.HttpMethod.GET],
      integration: revealIntegration,
    });

    // 8e. Least-privilege WebShellLambda serving private S3 frontend assets over same-origin HTTP API v2 HTTPS
    const webShellLogGroup = new logs.LogGroup(this, "WebShellLogGroup", {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    const webShellRole = new iam.Role(this, "WebShellLambdaRole", {
      assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
      description: "Read-only web shell server from WebAssetsBucket; explicit Deny on DataArtifactsBucket.",
    });
    webShellRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["logs:CreateLogStream", "logs:PutLogEvents"],
        resources: [webShellLogGroup.logGroupArn, `${webShellLogGroup.logGroupArn}:*`],
      })
    );
    webShellRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["s3:GetObject"],
        resources: [`${webBucket.bucketArn}/*`],
      })
    );
    webShellRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.DENY,
        actions: ["s3:*"],
        resources: [dataBucket.bucketArn, `${dataBucket.bucketArn}/*`],
      })
    );

    const webShellFn = new lambda.Function(this, "WebShellLambda", {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "webShellHandler.handler",
      code: lambda.Code.fromAsset(backendBundlePath),
      role: webShellRole,
      memorySize: 256,
      timeout: cdk.Duration.seconds(10),
      logGroup: webShellLogGroup,
      environment: {
        WEB_BUCKET_NAME: webBucket.bucketName,
      },
    });

    const webShellIntegration = new integrations.HttpLambdaIntegration(
      "WebShellIntegration",
      webShellFn
    );
    for (const path of ["/", "/{proxy+}"]) {
      httpApi.addRoutes({
        path,
        methods: [apigwv2.HttpMethod.GET, apigwv2.HttpMethod.HEAD],
        integration: webShellIntegration,
      });
    }

    // 8f. Amazon SNS Squad Alerts + AWS Step Functions Express + VoiceAgentLambda + AgentOrchestratorLambda
    const squadAlertsTopic = new sns.Topic(this, "OvercastSquadAlertsTopic", {
      displayName: "Overcast XI Squad Alerts",
    });

    const sfnLogGroup = new logs.LogGroup(this, "AgentWorkflowLogGroup", {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const sensorScoutPass = new sfn.Pass(this, "SensorScoutPass", {
      comment: "Verify 60m causal cutoff and NW Delhi CPCB/CAMS station freshness",
    });
    const ossModelJudgePass = new sfn.Pass(this, "OpenSourceModelJudgePass", {
      comment: "Evaluate open-source XGBoost q10/q50/q90 + Ridge L2 + Conformal T+5 safety bar",
    });
    const logisticsDispatchPass = new sfn.Pass(this, "LogisticsDispatchPass", {
      comment: "Persist mission audit record and optional squad alert in DynamoDB CaptainStateTable",
    });
    const voicePhonePass = new sfn.Pass(this, "VoicePhoneBriefPass", {
      comment: "Prepare spoken captain call brief for Amazon Polly Generative en-IN TTS",
    });

    const agentStateMachine = new sfn.StateMachine(this, "OvercastAgentWorkflow", {
      stateMachineType: sfn.StateMachineType.EXPRESS,
      tracingEnabled: true,
      definitionBody: sfn.DefinitionBody.fromChainable(
        sensorScoutPass
          .next(ossModelJudgePass)
          .next(logisticsDispatchPass)
          .next(voicePhonePass)
      ),
      timeout: cdk.Duration.seconds(15),
      logs: {
        destination: sfnLogGroup,
        level: sfn.LogLevel.ALL,
        includeExecutionData: true,
      },
    });

    const voiceLogGroup = new logs.LogGroup(this, "VoiceAgentLogGroup", {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    const voiceRole = new iam.Role(this, "VoiceLambdaRole", {
      assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
      description: "Amazon Polly Generative/Neural voice synthesizer; explicit Deny on DataArtifactsBucket.",
    });
    voiceRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["logs:CreateLogStream", "logs:PutLogEvents"],
        resources: [voiceLogGroup.logGroupArn, `${voiceLogGroup.logGroupArn}:*`],
      })
    );
    voiceRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["polly:SynthesizeSpeech"],
        resources: ["*"],
      })
    );
    voiceRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.DENY,
        actions: ["s3:*"],
        resources: [dataBucket.bucketArn, `${dataBucket.bucketArn}/*`],
      })
    );

    const voiceFn = new lambda.Function(this, "VoiceAgentLambda", {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "voiceHandler.handler",
      code: lambda.Code.fromAsset(backendBundlePath),
      role: voiceRole,
      memorySize: 256,
      timeout: cdk.Duration.seconds(15),
      tracing: lambda.Tracing.ACTIVE,
      logGroup: voiceLogGroup,
      environment: {
        ALLOWED_ORIGINS: allowedOriginParam.valueAsString,
      },
    });

    const agentLogGroup = new logs.LogGroup(this, "AgentOrchestratorLogGroup", {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    const agentRole = new iam.Role(this, "AgentLambdaRole", {
      assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
      description: "4-agent orchestrator reading snapshots/eval only, writing DynamoDB audit, executing SFN + Polly.",
    });
    agentRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["logs:CreateLogStream", "logs:PutLogEvents"],
        resources: [agentLogGroup.logGroupArn, `${agentLogGroup.logGroupArn}:*`],
      })
    );
    agentRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["s3:GetObject"],
        resources: [`${dataBucket.bucketArn}/snapshots/*`, `${dataBucket.bucketArn}/eval/*`],
      })
    );
    agentRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.DENY,
        actions: ["s3:GetObject", "s3:ListBucket", "s3:PutObject"],
        resources: [`${dataBucket.bucketArn}/outcomes/*`],
      })
    );
    agentRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query"],
        resources: [captainStateTable.tableArn],
      })
    );
    agentRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["polly:SynthesizeSpeech"],
        resources: ["*"],
      })
    );
    agentRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["states:StartSyncExecution"],
        resources: [agentStateMachine.stateMachineArn],
      })
    );
    agentRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["sns:Publish", "sns:Subscribe"],
        resources: [squadAlertsTopic.topicArn],
      })
    );

    const agentFn = new lambda.Function(this, "AgentOrchestratorLambda", {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "agentHandler.handler",
      code: lambda.Code.fromAsset(backendBundlePath),
      role: agentRole,
      memorySize: 512,
      timeout: cdk.Duration.seconds(25),
      tracing: lambda.Tracing.ACTIVE,
      logGroup: agentLogGroup,
      environment: {
        DATA_BUCKET_NAME: dataBucket.bucketName,
        SNAPSHOT_PREFIX: "snapshots/",
        EVAL_PREFIX: "eval/",
        CAPTAIN_TABLE_NAME: captainStateTable.tableName,
        AGENT_STATE_MACHINE_ARN: agentStateMachine.stateMachineArn,
        SNS_TOPIC_ARN: squadAlertsTopic.topicArn,
        ALLOWED_ORIGINS: allowedOriginParam.valueAsString,
      },
    });

    const voiceIntegration = new integrations.HttpLambdaIntegration("VoiceIntegration", voiceFn);
    const agentIntegration = new integrations.HttpLambdaIntegration("AgentIntegration", agentFn);

    httpApi.addRoutes({
      path: "/api/voice",
      methods: [apigwv2.HttpMethod.POST],
      integration: voiceIntegration,
    });
    httpApi.addRoutes({
      path: "/api/agent/run",
      methods: [apigwv2.HttpMethod.POST],
      integration: agentIntegration,
    });
    httpApi.addRoutes({
      path: "/api/agent/runs",
      methods: [apigwv2.HttpMethod.GET],
      integration: agentIntegration,
    });
    httpApi.addRoutes({
      path: "/api/agent/subscribe",
      methods: [apigwv2.HttpMethod.POST],
      integration: agentIntegration,
    });

    // 8g. Multi-User Swarm & Crypto Control Plane (KMS CMK + Secrets Manager + SSM + SQS + DynamoDB + X-Ray)
    const ledgerKmsKey = new kms.Key(this, "OvercastLedgerKmsKey", {
      alias: "alias/overcast-xi-ledger",
      description: "Customer-managed KMS key encrypting Overcast XI swarm audit state, queue, and HMAC secret.",
      enableKeyRotation: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const auditSigningSecret = new secretsmanager.Secret(this, "OvercastAuditSigningSecret", {
      description: "HMAC-SHA256 signing secret for Overcast XI swarm wave audit digests.",
      encryptionKey: ledgerKmsKey,
      generateSecretString: {
        passwordLength: 32,
        excludePunctuation: true,
      },
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const ssmConformalParam = new ssm.StringParameter(this, "ConformalThresholdParam", {
      parameterName: "/overcast-xi/config/conformal-threshold-ugm3",
      stringValue: "127.79",
      description: "Live conformal PM2.5 threshold (µg/m3) read by SwarmHubLambda.",
    });

    const ssmFanoutParam = new ssm.StringParameter(this, "SwarmFanoutLimitParam", {
      parameterName: "/overcast-xi/config/swarm-fanout-limit",
      stringValue: "6",
      description: "Maximum user cohorts dispatched per Swarm Wave.",
    });

    const swarmActivityTable = new dynamodb.Table(this, "SwarmActivityTable", {
      partitionKey: { name: "pk", type: dynamodb.AttributeType.STRING },
      timeToLiveAttribute: "expiresAt",
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.CUSTOMER_MANAGED,
      encryptionKey: ledgerKmsKey,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const swarmDispatchQueue = new sqs.Queue(this, "SwarmDispatchQueue", {
      retentionPeriod: cdk.Duration.days(4),
      encryption: sqs.QueueEncryption.KMS,
      encryptionMasterKey: ledgerKmsKey,
    });

    // 8h. Amazon Verified Permissions (AWS Cedar) — Fail-closed policy store & 10 static policies (5 permit + 5 forbid)
    const cedarPolicyStore = new verifiedpermissions.CfnPolicyStore(this, "OvercastCedarPolicyStore", {
      description: "Fail-closed Cedar authorization store for Overcast XI swarm dispatch & cohort guardrails",
      validationSettings: { mode: "OFF" },
    });

    const pPermitSwarmDispatch = new verifiedpermissions.CfnPolicy(this, "CedarPermitSwarmDispatch", {
      policyStoreId: cedarPolicyStore.attrPolicyStoreId,
      definition: {
        static: {
          description: "PermitSwarmDispatch: allow bounded swarm wave within live SSM fanoutLimit",
          statement: `permit (principal, action == OvercastXI::Action::"DispatchSwarmWave", resource) when { context.cohortCount > 0 && context.cohortCount <= context.fanoutLimit && context.conformalGateUgM3 > 0 };`,
        },
      },
    });

    const pForbidExcessiveFanout = new verifiedpermissions.CfnPolicy(this, "CedarForbidExcessiveFanout", {
      policyStoreId: cedarPolicyStore.attrPolicyStoreId,
      definition: {
        static: {
          description: "ForbidExcessiveFanout: block swarm wave exceeding SSM fanoutLimit",
          statement: `forbid (principal, action == OvercastXI::Action::"DispatchSwarmWave", resource) when { context.cohortCount > context.fanoutLimit };`,
        },
      },
    });

    const pForbidUnverifiedSns = new verifiedpermissions.CfnPolicy(this, "CedarForbidUnverifiedSnsEmergency", {
      policyStoreId: cedarPolicyStore.attrPolicyStoreId,
      definition: {
        static: {
          description: "ForbidUnverifiedSnsEmergency: block emergency SNS broadcast below conformal gate without override",
          statement: `forbid (principal, action == OvercastXI::Action::"DispatchSwarmWave", resource) when { context.publishSns == true && context.pm25Now < context.conformalGateUgM3 && context.overrideAuthorized == false };`,
        },
      },
    });

    const pPermitCohortCheckin = new verifiedpermissions.CfnPolicy(this, "CedarPermitCohortCheckin", {
      policyStoreId: cedarPolicyStore.attrPolicyStoreId,
      definition: {
        static: {
          description: "PermitCohortCheckin: permit individual clean-window cohort check-ins",
          statement: `permit (principal, action == OvercastXI::Action::"RecordCheckin", resource);`,
        },
      },
    });

    const pPermitDisplayPlan = new verifiedpermissions.CfnPolicy(this, "CedarPermitDisplayPracticePlan", {
      policyStoreId: cedarPolicyStore.attrPolicyStoreId,
      definition: {
        static: {
          description:
            "PermitDisplayPracticePlan: allow player card when open, future, fresh, and forecastDeciUgM3 < teamLimitDeciUgM3",
          statement: `permit (principal == OvercastXI::User::"public-player", action == OvercastXI::Action::"DisplayPracticePlan", resource) when { context.planOpen == true && context.slotInFuture == true && context.forecastPresent == true && context.forecastFresh == true && context.teamLimitDeciUgM3 > 0 && context.forecastDeciUgM3 >= 0 && context.forecastDeciUgM3 < context.teamLimitDeciUgM3 };`,
        },
      },
    });

    const pForbidCancelledPlan = new verifiedpermissions.CfnPolicy(this, "CedarForbidDisplayCancelledPlan", {
      policyStoreId: cedarPolicyStore.attrPolicyStoreId,
      definition: {
        static: {
          description: "ForbidDisplayCancelledPlan: block provisional instruction after captain called off practice",
          statement: `forbid (principal == OvercastXI::User::"public-player", action == OvercastXI::Action::"DisplayPracticePlan", resource) when { context.planOpen == false };`,
        },
      },
    });

    const pForbidStaleForecast = new verifiedpermissions.CfnPolicy(this, "CedarForbidDisplayStaleForecast", {
      policyStoreId: cedarPolicyStore.attrPolicyStoreId,
      definition: {
        static: {
          description: "ForbidDisplayStaleForecast: block provisional instruction when forecast is stale or missing",
          statement: `forbid (principal == OvercastXI::User::"public-player", action == OvercastXI::Action::"DisplayPracticePlan", resource) when { context.forecastFresh == false || context.forecastPresent == false };`,
        },
      },
    });

    const pForbidAboveLimit = new verifiedpermissions.CfnPolicy(this, "CedarForbidDisplayAboveTeamLimit", {
      policyStoreId: cedarPolicyStore.attrPolicyStoreId,
      definition: {
        static: {
          description: "ForbidDisplayAboveTeamLimit: block provisional instruction when forecastDeciUgM3 >= teamLimitDeciUgM3",
          statement: `forbid (principal == OvercastXI::User::"public-player", action == OvercastXI::Action::"DisplayPracticePlan", resource) when { context.forecastDeciUgM3 >= context.teamLimitDeciUgM3 };`,
        },
      },
    });

    const pForbidElapsedSlot = new verifiedpermissions.CfnPolicy(this, "CedarForbidDisplayElapsedSlot", {
      policyStoreId: cedarPolicyStore.attrPolicyStoreId,
      definition: {
        static: {
          description: "ForbidDisplayElapsedSlot: block provisional instruction once practice hour has started or passed",
          statement: `forbid (principal == OvercastXI::User::"public-player", action == OvercastXI::Action::"DisplayPracticePlan", resource) when { context.slotInFuture == false };`,
        },
      },
    });

    const pPermitCancelPlan = new verifiedpermissions.CfnPolicy(this, "CedarPermitCancelPracticePlan", {
      policyStoreId: cedarPolicyStore.attrPolicyStoreId,
      definition: {
        static: {
          description: "PermitCancelPracticePlan: allow captain cancel only when HMAC token is verified and plan is open",
          statement: `permit (principal == OvercastXI::User::"captain", action == OvercastXI::Action::"CancelPracticePlan", resource) when { context.tokenVerified == true && context.planOpen == true };`,
        },
      },
    });

    const avpPolicyIdMapJson = cdk.Fn.toJsonString({
      [pPermitSwarmDispatch.attrPolicyId]: "PermitSwarmDispatch",
      [pForbidExcessiveFanout.attrPolicyId]: "ForbidExcessiveFanout",
      [pForbidUnverifiedSns.attrPolicyId]: "ForbidUnverifiedSnsEmergency",
      [pPermitCohortCheckin.attrPolicyId]: "PermitCohortCheckin",
      [pPermitDisplayPlan.attrPolicyId]: "PermitDisplayPracticePlan",
      [pForbidCancelledPlan.attrPolicyId]: "ForbidDisplayCancelledPlan",
      [pForbidStaleForecast.attrPolicyId]: "ForbidDisplayStaleForecast",
      [pForbidAboveLimit.attrPolicyId]: "ForbidDisplayAboveTeamLimit",
      [pForbidElapsedSlot.attrPolicyId]: "ForbidDisplayElapsedSlot",
      [pPermitCancelPlan.attrPolicyId]: "PermitCancelPracticePlan",
    });

    const practiceGuardSfnName = "OvercastPracticeGuardWorkflow";
    const practiceGuardSfnArn = `arn:aws:states:${this.region}:${this.account}:stateMachine:${practiceGuardSfnName}`;
    const practiceGuardExecArnWildcard = `arn:aws:states:${this.region}:${this.account}:execution:${practiceGuardSfnName}:*`;

    // Execution role assumed by Amazon EventBridge Scheduler (with confused-deputy protection)
    const netsSchedulerRole = new iam.Role(this, "NetsSchedulerInvokeRole", {
      assumedBy: new iam.ServicePrincipal("scheduler.amazonaws.com", {
        conditions: {
          StringEquals: {
            "aws:SourceAccount": this.account,
            "aws:SourceArn": `arn:aws:scheduler:${this.region}:${this.account}:schedule-group/default`,
          },
        },
      }),
      description: "Confused-deputy-safe role allowing EventBridge Scheduler to re-check live practice cards.",
    });
    netsSchedulerRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["lambda:InvokeFunction"],
        resources: [`arn:aws:lambda:${this.region}:${this.account}:function:OvercastXiStack-SwarmHubLambda*`],
      })
    );

    const swarmLogGroup = new logs.LogGroup(this, "SwarmHubLogGroup", {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const swarmRole = new iam.Role(this, "SwarmHubLambdaRole", {
      assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
      description: "Least-privilege multi-user swarm hub using DynamoDB, SQS, SSM, Secrets Manager, KMS, SFN, SNS, X-Ray.",
    });
    swarmRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["logs:CreateLogStream", "logs:PutLogEvents"],
        resources: [swarmLogGroup.logGroupArn, `${swarmLogGroup.logGroupArn}:*`],
      })
    );
    swarmRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"],
        resources: [swarmActivityTable.tableArn],
      })
    );
    swarmRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["sqs:SendMessage", "sqs:GetQueueAttributes"],
        resources: [swarmDispatchQueue.queueArn],
      })
    );
    swarmRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["secretsmanager:GetSecretValue"],
        resources: [auditSigningSecret.secretArn],
      })
    );
    swarmRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["ssm:GetParameters", "ssm:GetParameter"],
        resources: [ssmConformalParam.parameterArn, ssmFanoutParam.parameterArn],
      })
    );
    swarmRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["kms:Decrypt", "kms:Encrypt", "kms:GenerateDataKey"],
        resources: [ledgerKmsKey.keyArn],
      })
    );
    swarmRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["states:StartSyncExecution"],
        resources: [agentStateMachine.stateMachineArn],
      })
    );
    swarmRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["sns:Publish"],
        resources: [squadAlertsTopic.topicArn],
      })
    );
    swarmRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["verifiedpermissions:IsAuthorized"],
        resources: [
          `arn:aws:verifiedpermissions::${this.account}:policy-store/${cedarPolicyStore.attrPolicyStoreId}`,
        ],
      })
    );
    // Amazon Bedrock Mantle (OpenAI-compatible SigV4 LLM endpoint in ap-southeast-2)
    swarmRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: [
          "bedrock-mantle:CreateInference",
          "bedrock-mantle:Get*",
          "bedrock-mantle:List*",
        ],
        resources: ["*"],
      })
    );
    // Amazon Location Service (Places v2 + Routes v2 commute exposure calculator)
    swarmRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["geo-places:SearchText", "geo-routes:CalculateRoutes"],
        resources: ["*"],
      })
    );
    // Amazon EventBridge Scheduler (per-card pre-practice auto-guard)
    swarmRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: [
          "scheduler:CreateSchedule",
          "scheduler:DeleteSchedule",
          "scheduler:GetSchedule",
        ],
        resources: [
          `arn:aws:scheduler:${this.region}:${this.account}:schedule/default/overcast-nets-*`,
        ],
      })
    );
    swarmRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ["iam:PassRole"],
        resources: [netsSchedulerRole.roleArn],
        conditions: {
          StringEquals: { "iam:PassedToService": "scheduler.amazonaws.com" },
        },
      })
    );

    const swarmFn = new lambda.Function(this, "SwarmHubLambda", {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: "swarmHandler.handler",
      code: lambda.Code.fromAsset(backendBundlePath),
      role: swarmRole,
      memorySize: 256,
      timeout: cdk.Duration.seconds(15),
      tracing: lambda.Tracing.ACTIVE,
      logGroup: swarmLogGroup,
      environment: {
        SWARM_ACTIVITY_TABLE: swarmActivityTable.tableName,
        SWARM_QUEUE_URL: swarmDispatchQueue.queueUrl,
        AUDIT_SIGNING_SECRET_ARN: auditSigningSecret.secretArn,
        LEDGER_KMS_ALIAS: "alias/overcast-xi-ledger",
        SSM_CONFORMAL_PARAM: ssmConformalParam.parameterName,
        SSM_FANOUT_PARAM: ssmFanoutParam.parameterName,
        AGENT_STATE_MACHINE_ARN: agentStateMachine.stateMachineArn,
        PRACTICE_GUARD_SFN_ARN: practiceGuardSfnArn,
        SNS_TOPIC_ARN: squadAlertsTopic.topicArn,
        AVP_POLICY_STORE_ID: cedarPolicyStore.attrPolicyStoreId,
        AVP_POLICY_ID_MAP: avpPolicyIdMapJson,
        BEDROCK_MANTLE_MODEL: "mistral.ministral-3-14b-instruct",
        NETS_SCHEDULER_ROLE_ARN: netsSchedulerRole.roleArn,
        ALLOWED_ORIGINS: allowedOriginParam.valueAsString,
      },
    });

    swarmRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: [
          "states:StartExecution",
          "states:SendTaskSuccess",
          "states:DescribeExecution",
          "states:GetExecutionHistory",
        ],
        resources: [practiceGuardSfnArn, practiceGuardExecArnWildcard],
      })
    );

    // 8i. AWS Step Functions STANDARD Workflow (Real waitForTaskToken human-in-the-loop gate)
    const practiceGuardLogGroup = new logs.LogGroup(this, "PracticeGuardWorkflowLogGroup", {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const evalInitialCedar = new tasks.LambdaInvoke(this, "EvaluateInitialCedar", {
      lambdaFunction: swarmFn,
      payload: sfn.TaskInput.fromObject({
        kind: "SFN_EVALUATE_NETS_CEDAR",
        planId: sfn.JsonPath.stringAt("$.planId"),
        phase: "OPEN",
      }),
      resultPath: "$.initialCedar",
    });

    const awaitCaptainCallOff = new tasks.LambdaInvoke(this, "AwaitCaptainCallOff", {
      lambdaFunction: swarmFn,
      integrationPattern: sfn.IntegrationPattern.WAIT_FOR_TASK_TOKEN,
      taskTimeout: sfn.Timeout.duration(cdk.Duration.hours(24)),
      payload: sfn.TaskInput.fromObject({
        kind: "SFN_REGISTER_TASK_TOKEN",
        planId: sfn.JsonPath.stringAt("$.planId"),
        taskToken: sfn.JsonPath.taskToken,
        executionArn: sfn.JsonPath.executionId,
      }),
      resultPath: "$.captainAction",
    });

    const verifyPostCancelCedar = new tasks.LambdaInvoke(this, "VerifyPostCancelCedarDeny", {
      lambdaFunction: swarmFn,
      payload: sfn.TaskInput.fromObject({
        kind: "SFN_EVALUATE_NETS_CEDAR",
        planId: sfn.JsonPath.stringAt("$.planId"),
        phase: "POST_CANCEL",
      }),
      resultPath: "$.postCancelCedar",
    });

    const sealCallOffAudit = new tasks.LambdaInvoke(this, "SealCallOffAudit", {
      lambdaFunction: swarmFn,
      payload: sfn.TaskInput.fromObject({
        kind: "SFN_SEAL_AUDIT",
        planId: sfn.JsonPath.stringAt("$.planId"),
        outcome: "CALLED_OFF_SEALED",
        executionArn: sfn.JsonPath.executionId,
      }),
      resultPath: "$.auditSeal",
    });

    const sealHoldAudit = new tasks.LambdaInvoke(this, "SealHoldAudit", {
      lambdaFunction: swarmFn,
      payload: sfn.TaskInput.fromObject({
        kind: "SFN_SEAL_AUDIT",
        planId: sfn.JsonPath.stringAt("$.planId"),
        outcome: "HELD_BY_CEDAR",
        executionArn: sfn.JsonPath.executionId,
      }),
      resultPath: "$.auditSeal",
    });

    const sealTimeoutAudit = new tasks.LambdaInvoke(this, "SealTimeoutAudit", {
      lambdaFunction: swarmFn,
      payload: sfn.TaskInput.fromObject({
        kind: "SFN_SEAL_AUDIT",
        planId: sfn.JsonPath.stringAt("$.planId"),
        outcome: "TIMEOUT_EXPIRED_SEALED",
        executionArn: sfn.JsonPath.executionId,
      }),
      resultPath: "$.auditSeal",
    });

    awaitCaptainCallOff.addCatch(
      sealTimeoutAudit.next(new sfn.Succeed(this, "PracticeTimeoutSealed")),
      {
        errors: ["States.Timeout"],
        resultPath: "$.timeoutError",
      }
    );

    const practiceGuardSm = new sfn.StateMachine(this, "OvercastPracticeGuardWorkflow", {
      stateMachineName: practiceGuardSfnName,
      stateMachineType: sfn.StateMachineType.STANDARD,
      tracingEnabled: true,
      timeout: cdk.Duration.hours(25),
      definitionBody: sfn.DefinitionBody.fromChainable(
        evalInitialCedar.next(
          new sfn.Choice(this, "CheckInitialCedarAllow")
            .when(
              sfn.Condition.stringEquals("$.initialCedar.Payload.decision", "ALLOW"),
              awaitCaptainCallOff
                .next(verifyPostCancelCedar)
                .next(sealCallOffAudit)
                .next(new sfn.Succeed(this, "PracticeCallOffSealed"))
            )
            .otherwise(
              sealHoldAudit.next(new sfn.Succeed(this, "PracticeHeldSealed"))
            )
        )
      ),
      logs: {
        destination: practiceGuardLogGroup,
        level: sfn.LogLevel.ERROR,
        includeExecutionData: false,
      },
    });

    const swarmIntegration = new integrations.HttpLambdaIntegration("SwarmIntegration", swarmFn);
    hourlySchedule.addTarget(
      new targets.LambdaFunction(swarmFn, {
        event: events.RuleTargetInput.fromObject({
          kind: "REFRESH_NETS_FORECAST",
          city: "delhi-nw",
        }),
      })
    );
    httpApi.addRoutes({
      path: "/api/nets/forecast",
      methods: [apigwv2.HttpMethod.GET],
      integration: swarmIntegration,
    });
    httpApi.addRoutes({
      path: "/api/nets/audit",
      methods: [apigwv2.HttpMethod.GET],
      integration: swarmIntegration,
    });
    httpApi.addRoutes({
      path: "/api/nets/commute",
      methods: [apigwv2.HttpMethod.GET],
      integration: swarmIntegration,
    });
    httpApi.addRoutes({
      path: "/api/nets",
      methods: [apigwv2.HttpMethod.POST],
      integration: swarmIntegration,
    });
    httpApi.addRoutes({
      path: "/api/nets/{id}",
      methods: [apigwv2.HttpMethod.GET],
      integration: swarmIntegration,
    });
    httpApi.addRoutes({
      path: "/api/nets/{id}/brief",
      methods: [apigwv2.HttpMethod.POST],
      integration: swarmIntegration,
    });
    httpApi.addRoutes({
      path: "/api/nets/{id}/workflow",
      methods: [apigwv2.HttpMethod.GET],
      integration: swarmIntegration,
    });
    httpApi.addRoutes({
      path: "/api/nets/{id}/cancel",
      methods: [apigwv2.HttpMethod.POST],
      integration: swarmIntegration,
    });
    httpApi.addRoutes({
      path: "/api/swarm/state",
      methods: [apigwv2.HttpMethod.GET],
      integration: swarmIntegration,
    });
    httpApi.addRoutes({
      path: "/api/swarm/wave",
      methods: [apigwv2.HttpMethod.POST],
      integration: swarmIntegration,
    });
    httpApi.addRoutes({
      path: "/api/swarm/checkin",
      methods: [apigwv2.HttpMethod.POST],
      integration: swarmIntegration,
    });
    httpApi.addRoutes({
      path: "/api/swarm/policy-check",
      methods: [apigwv2.HttpMethod.POST],
      integration: swarmIntegration,
    });

    const defaultStage = httpApi.defaultStage?.node.defaultChild as apigwv2.CfnStage | undefined;
    if (defaultStage) {
      defaultStage.defaultRouteSettings = {
        throttlingBurstLimit: 50,
        throttlingRateLimit: 25,
      };
    }

    if (distribution) {
      distribution.addBehavior(
        "/api/*",
        new origins.HttpOrigin(`${httpApi.httpApiId}.execute-api.${this.region}.amazonaws.com`),
        {
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        }
      );
    }

    // 10. CloudWatch alarms on errors, DLQ depth & Composite SLO
    const compareErrorsAlarm = new cloudwatch.Alarm(this, "CompareErrorsAlarm", {
      metric: compareFn.metricErrors({ period: cdk.Duration.minutes(5) }),
      threshold: 1,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    const revealErrorsAlarm = new cloudwatch.Alarm(this, "RevealErrorsAlarm", {
      metric: revealFn.metricErrors({ period: cdk.Duration.minutes(5) }),
      threshold: 1,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    const ingestDlqAlarm = new cloudwatch.Alarm(this, "IngestDlqAlarm", {
      metric: ingestDlq.metricApproximateNumberOfMessagesVisible({
        period: cdk.Duration.minutes(5),
      }),
      threshold: 1,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    const sloCompositeAlarm = new cloudwatch.CompositeAlarm(this, "OvercastSloCompositeAlarm", {
      compositeAlarmName: "OvercastXiSloCompositeAlarm",
      alarmDescription: "Composite SLO alarm combining CompareLambda, RevealLambda, and IngestDLQ health.",
      alarmRule: cloudwatch.AlarmRule.anyOf(compareErrorsAlarm, revealErrorsAlarm, ingestDlqAlarm),
    });

    // 10b. Live AWS CloudWatch Operations Dashboard
    const opsDashboard = new cloudwatch.Dashboard(this, "OvercastXiOpsDashboard", {
      dashboardName: "OvercastXiOpsDashboard",
    });
    opsDashboard.addWidgets(
      new cloudwatch.GraphWidget({
        title: "Lambda Invocations (Decisions, Agents, Polly Voice, Ingest)",
        width: 12,
        left: [
          compareFn.metricInvocations(),
          agentFn.metricInvocations(),
          voiceFn.metricInvocations(),
          liveFn.metricInvocations(),
          captainFn.metricInvocations(),
          ingestFn.metricInvocations(),
        ],
      }),
      new cloudwatch.GraphWidget({
        title: "Lambda Latency p95 & Errors",
        width: 12,
        left: [
          compareFn.metricDuration({ statistic: "p95" }),
          agentFn.metricDuration({ statistic: "p95" }),
          voiceFn.metricDuration({ statistic: "p95" }),
        ],
        right: [
          compareFn.metricErrors(),
          agentFn.metricErrors(),
          voiceFn.metricErrors(),
        ],
      })
    );
    opsDashboard.addWidgets(
      new cloudwatch.GraphWidget({
        title: "AWS Step Functions & Amazon SNS Alerts",
        width: 12,
        left: [
          agentStateMachine.metricSucceeded(),
          agentStateMachine.metricTime({ statistic: "Average" }),
        ],
        right: [squadAlertsTopic.metricNumberOfMessagesPublished()],
      }),
      new cloudwatch.GraphWidget({
        title: "DynamoDB Activity & Ingest DLQ Health",
        width: 12,
        left: [
          captainStateTable.metricConsumedReadCapacityUnits(),
          captainStateTable.metricConsumedWriteCapacityUnits(),
          cityPointerTable.metricConsumedWriteCapacityUnits(),
          exploreCacheTable.metricConsumedReadCapacityUnits(),
          exploreCacheTable.metricConsumedWriteCapacityUnits(),
        ],
        right: [ingestDlq.metricApproximateNumberOfMessagesVisible()],
      })
    );
    opsDashboard.addWidgets(
      new cloudwatch.GraphWidget({
        title: "SwarmHubLambda Invocations & SQS SwarmDispatchQueue",
        width: 12,
        left: [swarmFn.metricInvocations(), swarmFn.metricErrors()],
        right: [swarmDispatchQueue.metricNumberOfMessagesSent()],
      }),
      new cloudwatch.GraphWidget({
        title: "SwarmActivityTable (KMS-Encrypted DynamoDB) & Trace Latency",
        width: 12,
        left: [
          swarmActivityTable.metricConsumedReadCapacityUnits(),
          swarmActivityTable.metricConsumedWriteCapacityUnits(),
        ],
        right: [swarmFn.metricDuration({ statistic: "p95" })],
      })
    );

    new cdk.CfnOutput(this, "AppUrl", {
      value: distribution
        ? `https://${distribution.distributionDomainName}`
        : httpApi.apiEndpoint,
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
    new cdk.CfnOutput(this, "CityPointerTableName", {
      value: cityPointerTable.tableName,
    });
    new cdk.CfnOutput(this, "CaptainStateTableName", {
      value: captainStateTable.tableName,
    });
    new cdk.CfnOutput(this, "ExploreCacheTableName", {
      value: exploreCacheTable.tableName,
    });
    new cdk.CfnOutput(this, "SwarmActivityTableName", {
      value: swarmActivityTable.tableName,
    });
    new cdk.CfnOutput(this, "SwarmDispatchQueueUrl", {
      value: swarmDispatchQueue.queueUrl,
    });
    new cdk.CfnOutput(this, "LedgerKmsKeyArn", {
      value: ledgerKmsKey.keyArn,
    });
    new cdk.CfnOutput(this, "AuditSigningSecretArn", {
      value: auditSigningSecret.secretArn,
    });
    new cdk.CfnOutput(this, "SloCompositeAlarmArn", {
      value: sloCompositeAlarm.alarmArn,
    });
    new cdk.CfnOutput(this, "CedarPolicyStoreId", {
      value: cedarPolicyStore.attrPolicyStoreId,
    });
    new cdk.CfnOutput(this, "CaptainUserPoolId", {
      value: captainUserPool.userPoolId,
    });
    new cdk.CfnOutput(this, "CaptainUserPoolClientId", {
      value: captainUserPoolClient.userPoolClientId,
    });
    new cdk.CfnOutput(this, "CompareRoleArn", {
      value: compareRole.roleArn,
    });
    new cdk.CfnOutput(this, "RevealRoleArn", {
      value: revealRole.roleArn,
    });
    new cdk.CfnOutput(this, "AgentStateMachineArn", {
      value: agentStateMachine.stateMachineArn,
    });
    new cdk.CfnOutput(this, "PracticeGuardStateMachineArn", {
      value: practiceGuardSm.stateMachineArn,
    });
    new cdk.CfnOutput(this, "SquadAlertsTopicArn", {
      value: squadAlertsTopic.topicArn,
    });
    new cdk.CfnOutput(this, "OpsDashboardUrl", {
      value: `https://${this.region}.console.aws.amazon.com/cloudwatch/home?region=${this.region}#dashboards:name=OvercastXiOpsDashboard`,
    });
  }
}
