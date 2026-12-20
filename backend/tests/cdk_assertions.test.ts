import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

interface CfnResource {
  Type: string;
  Properties?: Record<string, unknown>;
}
interface CfnTemplate {
  Resources: Record<string, CfnResource>;
  Outputs?: Record<string, unknown>;
}

const templatePath = resolve(process.cwd(), "../infra/cdk.out/OvercastXiStack.template.json");
const template = JSON.parse(readFileSync(templatePath, "utf-8")) as CfnTemplate;
const resources = Object.entries(template.Resources);
const ofType = (type: string) => resources.filter(([, r]) => r.Type === type);

describe("CDK CloudFormation Template Security & Architecture Assertions", () => {
  it("provisions exactly 1 Amazon Verified Permissions PolicyStore", () => {
    expect(ofType("AWS::VerifiedPermissions::PolicyStore")).toHaveLength(1);
  });

  it("provisions exactly 10 static AWS Cedar policies (all descriptions <= 150 chars)", () => {
    const policies = ofType("AWS::VerifiedPermissions::Policy");
    expect(policies).toHaveLength(10);
    for (const [id, res] of policies) {
      const def = res.Properties?.Definition as { Static?: { Description?: string } };
      const desc = def?.Static?.Description ?? "";
      expect(desc.length, `${id} description exceeds 150 chars`).toBeGreaterThan(0);
      expect(desc.length, `${id} description exceeds 150 chars`).toBeLessThanOrEqual(150);
    }
  });

  it("provisions OvercastPracticeGuardWorkflow as STANDARD SFN with waitForTaskToken and X-Ray", () => {
    const sms = ofType("AWS::StepFunctions::StateMachine");
    const guard = sms.find(([, r]) => r.Properties?.StateMachineName === "OvercastPracticeGuardWorkflow");
    expect(guard).toBeDefined();
    expect(guard![1].Properties?.StateMachineType).toBe("STANDARD");
    const defStr = JSON.stringify(guard![1].Properties?.DefinitionString ?? "");
    expect(defStr).toContain("waitForTaskToken");
    const tracing = guard![1].Properties?.TracingConfiguration as { Enabled?: boolean };
    expect(tracing?.Enabled).toBe(true);
  });

  it("configures SwarmActivityTable with customer-managed KMS SSE and expiresAt TTL", () => {
    const table = resources.find(([id]) => id.startsWith("SwarmActivityTable"))?.[1];
    expect(table).toBeDefined();
    const sse = table!.Properties?.SSESpecification as { SSEEnabled?: boolean; SSEType?: string };
    expect(sse?.SSEEnabled).toBe(true);
    expect(sse?.SSEType).toBe("KMS");
    const ttl = table!.Properties?.TimeToLiveSpecification as { AttributeName?: string; Enabled?: boolean };
    expect(ttl?.AttributeName).toBe("expiresAt");
    expect(ttl?.Enabled).toBe(true);
  });

  it("enforces all 4 S3 Public Access Block flags and enforceSSL bucket policies on both buckets", () => {
    const buckets = ofType("AWS::S3::Bucket");
    expect(buckets).toHaveLength(2);
    for (const [id, b] of buckets) {
      const pab = b.Properties?.PublicAccessBlockConfiguration as Record<string, boolean>;
      expect(pab?.BlockPublicAcls, id).toBe(true);
      expect(pab?.BlockPublicPolicy, id).toBe(true);
      expect(pab?.IgnorePublicAcls, id).toBe(true);
      expect(pab?.RestrictPublicBuckets, id).toBe(true);
    }
    const bucketPolicies = ofType("AWS::S3::BucketPolicy");
    expect(bucketPolicies.length).toBeGreaterThanOrEqual(2);
    for (const [, bp] of bucketPolicies) {
      const docStr = JSON.stringify(bp.Properties?.PolicyDocument ?? {});
      expect(docStr).toContain("aws:SecureTransport");
    }
  });

  it("enforces explicit IAM Deny boundaries isolating CompareLambda from outcomes/* and RevealLambda from snapshots/*", () => {
    const policies = ofType("AWS::IAM::Policy");
    const comparePol = policies.find(([id]) => id.includes("CompareLambdaRole"));
    const revealPol = policies.find(([id]) => id.includes("RevealLambdaRole"));
    expect(comparePol).toBeDefined();
    expect(revealPol).toBeDefined();
    const compareStr = JSON.stringify(comparePol![1].Properties?.PolicyDocument ?? {});
    const revealStr = JSON.stringify(revealPol![1].Properties?.PolicyDocument ?? {});
    expect(compareStr).toContain('"Effect":"Deny"');
    expect(compareStr).toContain("/outcomes/*");
    expect(revealStr).toContain('"Effect":"Deny"');
    expect(revealStr).toContain("/snapshots/*");
  });

  it("grants SwarmHubLambdaRole Verified Permissions, DynamoDB UpdateItem, and Step Functions task permissions", () => {
    const swarmPol = ofType("AWS::IAM::Policy").find(([id]) => id.includes("SwarmHubLambdaRole"));
    expect(swarmPol).toBeDefined();
    const str = JSON.stringify(swarmPol![1].Properties?.PolicyDocument ?? {});
    expect(str).toContain("verifiedpermissions:IsAuthorized");
    expect(str).toContain("dynamodb:UpdateItem");
    expect(str).toContain("states:StartExecution");
    expect(str).toContain("states:SendTaskSuccess");
    expect(str).toContain("states:DescribeExecution");
    expect(str).toContain("states:GetExecutionHistory");
  });

  it("enables automatic KMS CMK key rotation", () => {
    const keys = ofType("AWS::KMS::Key");
    expect(keys.length).toBeGreaterThanOrEqual(1);
    expect(keys[0][1].Properties?.EnableKeyRotation).toBe(true);
  });

  it("configures CloudWatch Ops Dashboard and Composite SLO Alarm", () => {
    expect(ofType("AWS::CloudWatch::Dashboard").length).toBeGreaterThanOrEqual(1);
    expect(ofType("AWS::CloudWatch::CompositeAlarm").length).toBeGreaterThanOrEqual(1);
  });

  it("provisions exactly 10 Lambda functions (excluding CDK custom resource handler)", () => {
    const fns = ofType("AWS::Lambda::Function").filter(([id]) => !id.includes("CustomS3AutoDelete"));
    expect(fns).toHaveLength(10);
  });

  it("enables X-Ray Active tracing on SwarmHubLambda and CompareLambda", () => {
    const swarm = resources.find(([id]) => id.startsWith("SwarmHubLambda") && !id.includes("Role"));
    const compare = resources.find(([id]) => id.startsWith("CompareLambda") && !id.includes("Role"));
    expect((swarm?.[1].Properties?.TracingConfig as { Mode?: string })?.Mode).toBe("Active");
    expect((compare?.[1].Properties?.TracingConfig as { Mode?: string })?.Mode).toBe("Active");
  });

  it("exports PracticeGuardStateMachineArn and CedarPolicyStoreId stack outputs", () => {
    expect(template.Outputs?.PracticeGuardStateMachineArn).toBeDefined();
    expect(template.Outputs?.CedarPolicyStoreId).toBeDefined();
  });

  it("provisions EventBridge hourly rule targeting both IngestLambda and SwarmHubLambda", () => {
    const rules = ofType("AWS::Events::Rule");
    expect(rules.length).toBeGreaterThanOrEqual(1);
    const targets = rules[0][1].Properties?.Targets as Array<Record<string, unknown>>;
    expect(targets.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(targets)).toContain("REFRESH_NETS_FORECAST");
  });

  it("registers /api/nets/audit and /api/nets/{id}/workflow HTTP API routes", () => {
    const routes = ofType("AWS::ApiGatewayV2::Route");
    const keys = routes.map(([, r]) => r.Properties?.RouteKey);
    expect(keys).toContain("GET /api/nets/audit");
    expect(keys).toContain("GET /api/nets/{id}/workflow");
    expect(keys).toContain("GET /api/nets/forecast");
    expect(keys).toContain("POST /api/nets");
    expect(keys).toContain("GET /api/nets/{id}");
    expect(keys).toContain("POST /api/nets/{id}/cancel");
  });
});
