// Overcast XI — Fail-Closed AWS Cedar Policy Set (Amazon Verified Permissions)
// Evaluated live on every Swarm Wave dispatch via VerifiedPermissions::IsAuthorized.
// All numeric context fields are 64-bit Cedar Long integers (rounded before evaluation).

// 1. Permit bounded swarm dispatch within live SSM fanout limit & positive conformal gate.
permit (
    principal,
    action == OvercastXI::Action::"DispatchSwarmWave",
    resource
)
when {
    context.cohortCount > 0 &&
    context.cohortCount <= context.fanoutLimit &&
    context.conformalGateUgM3 > 0
};

// 2. Forbid excessive fanout exceeding SSM Parameter Store swarm-fanout-limit.
forbid (
    principal,
    action == OvercastXI::Action::"DispatchSwarmWave",
    resource
)
when {
    context.cohortCount > context.fanoutLimit
};

// 3. Forbid unverified emergency SNS broadcast when PM2.5 is below the conformal gate
//    unless an explicit override authorization is present.
forbid (
    principal,
    action == OvercastXI::Action::"DispatchSwarmWave",
    resource
)
when {
    context.publishSns == true &&
    context.pm25Now < context.conformalGateUgM3 &&
    context.overrideAuthorized == false
};

// 4. Permit individual cohort check-ins into clean-air windows.
permit (
    principal,
    action == OvercastXI::Action::"RecordCheckin",
    resource
);
