// Overcast XI — Fail-Closed AWS Cedar Policy Set (Amazon Verified Permissions)
// 10 static policies: 4 permit + 6 explicit forbid (forbid-overrides-permit semantics).
// All numeric context fields are 64-bit Cedar Long integers (tenths of ug/m3 for /nets/{id}).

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

// 5. Permit displaying a tentative Delhi winter practice instruction ONLY when
//    the plan is open, the scheduled hour is in the future, city-scale forecast
//    evidence is present & fresh, and forecast PM2.5 (deci-ug/m3) is strictly
//    below the team's chosen threshold (deci-ug/m3).
permit (
    principal == OvercastXI::User::"public-player",
    action == OvercastXI::Action::"DisplayPracticePlan",
    resource
)
when {
    context.planOpen == true &&
    context.slotInFuture == true &&
    context.forecastPresent == true &&
    context.forecastFresh == true &&
    context.teamLimitDeciUgM3 > 0 &&
    context.forecastDeciUgM3 >= 0 &&
    context.forecastDeciUgM3 < context.teamLimitDeciUgM3
};

// 6. Explicitly forbid displaying a provisional practice instruction once captain called it off.
forbid (
    principal == OvercastXI::User::"public-player",
    action == OvercastXI::Action::"DisplayPracticePlan",
    resource
)
when {
    context.planOpen == false
};

// 7. Explicitly forbid displaying a provisional instruction when forecast is stale or missing.
forbid (
    principal == OvercastXI::User::"public-player",
    action == OvercastXI::Action::"DisplayPracticePlan",
    resource
)
when {
    context.forecastFresh == false ||
    context.forecastPresent == false
};

// 8. Explicitly forbid displaying a provisional instruction when forecast PM2.5 >= team limit.
forbid (
    principal == OvercastXI::User::"public-player",
    action == OvercastXI::Action::"DisplayPracticePlan",
    resource
)
when {
    context.forecastDeciUgM3 >= context.teamLimitDeciUgM3
};

// 9. Explicitly forbid displaying a provisional instruction once the scheduled hour has elapsed.
forbid (
    principal == OvercastXI::User::"public-player",
    action == OvercastXI::Action::"DisplayPracticePlan",
    resource
)
when {
    context.slotInFuture == false
};

// 10. Permit captain cancellation ONLY when HMAC capability token is verified and plan is open.
permit (
    principal == OvercastXI::User::"captain",
    action == OvercastXI::Action::"CancelPracticePlan",
    resource
)
when {
    context.tokenVerified == true &&
    context.planOpen == true
};
