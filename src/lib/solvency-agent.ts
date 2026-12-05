import Decimal from "decimal.js";
import {
  calculateScenario,
  formatNumber,
  formatRequiredPercent,
  validateInputs,
  type InputErrors,
  type LaunchInputs,
  type Scenario,
} from "./scenario";
import {
  ERROR_MESSAGES,
  FIXTURE_SCENARIOS,
  isEvidenceResult,
  type EvidenceErrorCode,
  type EvidenceResult,
  type StressScenario,
} from "./market-evidence";
import type { SolanaTreasuryEvidence } from "./solana-evidence";

const D = Decimal.clone({ precision: 80, rounding: Decimal.ROUND_HALF_UP });
const MAX_PRICE_AGE_MS = 10 * 60 * 1000;
const MAX_HISTORY_AGE_MS = 3 * 24 * 60 * 60 * 1000;

export type AgentVerdict = "NOT READY" | "FRAGILE" | "RESILIENT" | "INSUFFICIENT EVIDENCE";
export type AgentEvidenceQuality = "live" | "fixture" | "unavailable";
export type AgentFinding = {
  id: string;
  severity: "critical" | "warning" | "info";
  title: string;
  evidence: string;
  calculation: string;
  kind: "verified fact" | "deterministic inference";
  reference: "agent-stress-table" | "agent-policy" | "agent-evidence";
};
export type AgentScenario = StressScenario & {
  role: "baseline" | "downside" | "upside" | "tail" | "other";
  result: Scenario;
};
export type AgentEvidence = {
  quality: AgentEvidenceQuality;
  confidence: "high" | "limited";
  source: string;
  collectedAt: string;
  code?: EvidenceErrorCode;
  priceUpdatedAt?: string;
  retrievedAt?: string;
  observationStart?: string;
  observationEnd?: string;
  solanaWallet?: SolanaTreasuryEvidence;
};
export type AgentStep = {
  id: "collect" | "stress" | "diagnose" | "plan" | "verify";
  status: "complete" | "blocked" | "not-run";
  detail: string;
};
export type AgentCheck = {
  name: string;
  passed: boolean;
  detail: string;
};
export type ReservePolicy = {
  protectedTargetUsd: Decimal;
  upfrontUsd: Decimal;
  monthlyUsd: Decimal;
  reserveMonths: Decimal;
  baselineNetProceedsUsd: Decimal;
  proposedProtectedUsdcUsd: Decimal;
  fundingGapUsd: Decimal;
  reservePercentage: Decimal | null;
  netSolBeforeProtection: Decimal;
  protectedSol: Decimal;
  remainingSol: Decimal;
  remainingValueUsd: Decimal;
};

type AgentRunBase = {
  verdict: AgentVerdict;
  confidence: "high" | "limited";
  evidence: AgentEvidence;
  workflow: AgentStep[];
  checks: AgentCheck[];
};

export type SolvencyAgentRun = AgentRunBase & ({
  status: "complete";
  verdict: Exclude<AgentVerdict, "INSUFFICIENT EVIDENCE">;
  scenarios: AgentScenario[];
  findings: AgentFinding[];
  policy: ReservePolicy;
  summary: string;
} | {
  status: "insufficient";
  verdict: "INSUFFICIENT EVIDENCE";
  error: string;
  inputErrors?: InputErrors;
});

type RecomputedScenario = {
  minted: Decimal;
  netSol: Decimal;
  scenarioPrice: Decimal;
  treasuryUsd: Decimal;
  obligationsUsd: Decimal;
  surplusUsd: Decimal;
  coverage: Decimal | null;
  runwayMonths: Decimal | null;
  requiredSellThrough: Decimal | null;
  requiredMints: Decimal | null;
};

function isFiniteScenario(result: Scenario): boolean {
  return [
    result.minted, result.grossSol, result.netSol, result.scenarioPrice,
    result.treasuryUsd, result.obligationsUsd, result.surplusUsd,
    result.coverage, result.runwayMonths, result.requiredSellThrough, result.requiredMints,
  ].every((value) => value === null || value.isFinite());
}

function recomputeScenario(inputs: LaunchInputs, shock: string, sellThrough: string): RecomputedScenario {
  const supply = new D(inputs.supply);
  const minted = supply.mul(sellThrough).div(100).floor();
  const netPerMint = new D(inputs.mintPrice).mul(new D(1).minus(new D(inputs.feeBps).div(10000)));
  const netSol = minted.mul(netPerMint);
  const scenarioPrice = new D(inputs.solPrice).mul(new D(1).plus(new D(shock).div(100)));
  const treasuryUsd = netSol.mul(scenarioPrice);
  const obligationsUsd = new D(inputs.upfront).plus(new D(inputs.monthly).mul(inputs.reserveMonths));
  const surplusUsd = treasuryUsd.minus(obligationsUsd);
  const coverage = obligationsUsd.isZero() ? null : treasuryUsd.div(obligationsUsd);
  const monthly = new D(inputs.monthly);
  const runwayMonths = monthly.isZero() ? null : D.max(0, treasuryUsd.minus(inputs.upfront)).div(monthly);
  const revenuePerMint = netPerMint.mul(scenarioPrice);
  const requiredMints = obligationsUsd.isZero()
    ? new D(0)
    : revenuePerMint.isZero() ? null : obligationsUsd.div(revenuePerMint).ceil();
  const requiredSellThrough = requiredMints === null ? null : requiredMints.div(supply).mul(100);

  return {
    minted, netSol, scenarioPrice, treasuryUsd, obligationsUsd, surplusUsd,
    coverage, runwayMonths, requiredSellThrough, requiredMints,
  };
}

function sameDecimal(actual: Decimal | null, expected: Decimal | null): boolean {
  return actual === null ? expected === null : expected !== null && actual.eq(expected);
}

function scenarioMatches(result: Scenario, expected: RecomputedScenario): boolean {
  return result.minted.eq(expected.minted) &&
    result.netSol.eq(expected.netSol) &&
    result.scenarioPrice.eq(expected.scenarioPrice) &&
    result.treasuryUsd.eq(expected.treasuryUsd) &&
    result.obligationsUsd.eq(expected.obligationsUsd) &&
    result.surplusUsd.eq(expected.surplusUsd) &&
    sameDecimal(result.coverage, expected.coverage) &&
    sameDecimal(result.runwayMonths, expected.runwayMonths) &&
    sameDecimal(result.requiredMints, expected.requiredMints) &&
    sameDecimal(result.requiredSellThrough, expected.requiredSellThrough);
}

function invalidEvidenceCode(evidence: EvidenceResult | null, now: number): EvidenceErrorCode | undefined {
  if (evidence === null) return undefined;
  if (!isEvidenceResult(evidence)) return "MALFORMED_DATA";
  if (evidence.status === "unavailable") return evidence.code;
  const priceAge = now - Date.parse(evidence.priceUpdatedAt);
  const historyAge = now - Date.parse(evidence.observationEnd);
  if (priceAge < -60_000 || priceAge > MAX_PRICE_AGE_MS || historyAge < -60_000 || historyAge > MAX_HISTORY_AGE_MS) {
    return "STALE_DATA";
  }
  return undefined;
}

function assessEvidence(
  evidence: EvidenceResult | null,
  now: number,
  solanaWallet?: SolanaTreasuryEvidence,
): AgentEvidence {
  const code = invalidEvidenceCode(evidence, now);
  const live = evidence?.status === "live" && code === undefined;
  const liveEvidence = live ? evidence : null;
  return {
    quality: live ? "live" : evidence === null ? "fixture" : code ? "unavailable" : "fixture",
    confidence: live ? "high" : "limited",
    source: live ? "CoinGecko Pro API" : "Illustrative local fixture",
    collectedAt: new Date(now).toISOString(),
    ...(code ? { code } : {}),
    ...(liveEvidence ? {
      priceUpdatedAt: liveEvidence.priceUpdatedAt,
      retrievedAt: liveEvidence.retrievedAt,
      observationStart: liveEvidence.observationStart,
      observationEnd: liveEvidence.observationEnd,
    } : {}),
    ...(solanaWallet ? { solanaWallet } : {}),
  };
}

function workflow(
  collect: AgentStep["status"],
  stress: AgentStep["status"],
  diagnose: AgentStep["status"],
  plan: AgentStep["status"],
  verify: AgentStep["status"],
  details: Record<AgentStep["id"], string>,
): AgentStep[] {
  return [
    { id: "collect", status: collect, detail: details.collect },
    { id: "stress", status: stress, detail: details.stress },
    { id: "diagnose", status: diagnose, detail: details.diagnose },
    { id: "plan", status: plan, detail: details.plan },
    { id: "verify", status: verify, detail: details.verify },
  ];
}

function insufficient(
  evidence: AgentEvidence,
  error: string,
  inputErrors?: InputErrors,
  checks: AgentCheck[] = [],
): SolvencyAgentRun {
  return {
    status: "insufficient",
    verdict: "INSUFFICIENT EVIDENCE",
    confidence: "limited",
    evidence,
    error,
    ...(inputErrors ? { inputErrors } : {}),
    checks,
    workflow: workflow(
      inputErrors ? "blocked" : "complete",
      "not-run", "not-run", "not-run", checks.some((check) => !check.passed) ? "blocked" : "not-run",
      {
        collect: inputErrors ? "Creator inputs failed validation; correct the highlighted fields." : "Evidence collection completed.",
        stress: "Not run because the required calculations are unavailable.",
        diagnose: "Not run because the required calculations are unavailable.",
        plan: "Not run because the required calculations are unavailable.",
        verify: checks.some((check) => !check.passed) ? "Independent verification failed; no verdict or policy is shown." : "Not run.",
      },
    ),
  };
}

function requiredIsBelowExpected(required: Decimal | null, expected: string, obligations: Decimal): boolean {
  return required === null ? !obligations.isZero() : new D(expected).lt(required);
}

function deriveVerdict(
  baseline: Scenario,
  downside: Scenario,
  expectedSellThroughBelow: boolean,
  reservePercentage: Decimal | null,
): Exclude<AgentVerdict, "INSUFFICIENT EVIDENCE"> {
  if (baseline.surplusUsd.isNegative() || expectedSellThroughBelow) return "NOT READY";
  if (
    downside.surplusUsd.isNegative() ||
    (baseline.coverage !== null && baseline.coverage.lt("1.25")) ||
    (reservePercentage !== null && reservePercentage.gt(80))
  ) return "FRAGILE";
  return "RESILIENT";
}

export function runSolvencyAgent(
  inputs: LaunchInputs,
  evidence: EvidenceResult | null,
  options: { now?: () => number; solanaWallet?: SolanaTreasuryEvidence } = {},
): SolvencyAgentRun {
  const now = (options.now ?? Date.now)();
  const assessment = assessEvidence(evidence, now, options.solanaWallet);
  const liveEvidence = assessment.quality === "live" && evidence?.status === "live" ? evidence : null;
  const effectiveInputs = liveEvidence ? { ...inputs, solPrice: liveEvidence.priceUsd } : inputs;
  const inputErrors = validateInputs(effectiveInputs);
  if (Object.keys(inputErrors).length > 0) {
    return insufficient(assessment, "Correct the highlighted creator inputs before calculations can run.", inputErrors);
  }

  const availableScenarios = liveEvidence?.scenarios ?? FIXTURE_SCENARIOS;
  const downsideId = liveEvidence ? "p25" : "fixture-40";
  const upsideId = liveEvidence ? "p75" : "fixture-plus20";
  const tailId = liveEvidence ? "p05" : "fixture-60";
  const scenarios: AgentScenario[] = availableScenarios.map((scenario) => ({
    ...scenario,
    role: scenario.id === "baseline" ? "baseline"
      : scenario.id === downsideId ? "downside"
        : scenario.id === upsideId ? "upside"
          : scenario.id === tailId ? "tail" : "other",
    result: calculateScenario(effectiveInputs, scenario.shock),
  }));
  const baseline = scenarios.find(({ role }) => role === "baseline");
  const downside = scenarios.find(({ role }) => role === "downside");
  const upside = scenarios.find(({ role }) => role === "upside");
  const tail = scenarios.find(({ role }) => role === "tail");
  const baselineSellOut = calculateScenario(effectiveInputs, "0", "100");
  if (!baseline || !downside || !upside || !tail || !scenarios.every(({ result }) => isFiniteScenario(result)) || !isFiniteScenario(baselineSellOut)) {
    return insufficient(assessment, "Scenario calculations produced invalid or incomplete values.");
  }

  const targetUsd = baseline.result.obligationsUsd;
  const availableUsd = baseline.result.treasuryUsd;
  const proposedUsd = D.min(availableUsd, targetUsd);
  const fundingGapUsd = D.max(0, targetUsd.minus(availableUsd));
  const reservePercentage = availableUsd.isZero()
    ? (proposedUsd.isZero() && targetUsd.isZero() ? new D(0) : null)
    : proposedUsd.div(availableUsd).mul(100);
  const protectedSol = baseline.result.scenarioPrice.isZero()
    ? new D(0)
    : proposedUsd.div(baseline.result.scenarioPrice);
  const remainingSol = D.max(0, baseline.result.netSol.minus(protectedSol));
  const remainingValueUsd = remainingSol.mul(baseline.result.scenarioPrice);
  const policy: ReservePolicy = {
    protectedTargetUsd: targetUsd,
    upfrontUsd: new D(effectiveInputs.upfront),
    monthlyUsd: new D(effectiveInputs.monthly),
    reserveMonths: new D(effectiveInputs.reserveMonths),
    baselineNetProceedsUsd: availableUsd,
    proposedProtectedUsdcUsd: proposedUsd,
    fundingGapUsd,
    reservePercentage,
    netSolBeforeProtection: baseline.result.netSol,
    protectedSol,
    remainingSol,
    remainingValueUsd,
  };

  const expectedBelow = requiredIsBelowExpected(
    baseline.result.requiredSellThrough,
    effectiveInputs.sellThrough,
    baseline.result.obligationsUsd,
  );
  const findings: AgentFinding[] = [];
  const addFinding = (
    id: string,
    severity: AgentFinding["severity"],
    title: string,
    evidenceText: string,
    calculation: string,
    reference: AgentFinding["reference"] = "agent-stress-table",
  ) => findings.push({ id, severity, title, evidence: evidenceText, calculation, reference, kind: "deterministic inference" });

  if (baseline.result.surplusUsd.isNegative()) {
    addFinding(
      "baseline-shortfall", "critical", "Baseline shortfall",
      `At ${effectiveInputs.sellThrough}% sell-through, baseline proceeds are $${formatNumber(availableUsd)} against a $${formatNumber(targetUsd)} protected target.`,
      "Baseline net SOL × baseline SOL/USD − (upfront + monthly cost × reserve months).",
    );
  }
  if (expectedBelow) {
    addFinding(
      "below-required-sell-through", "critical", "Expected sell-through is below break-even",
      baseline.result.requiredSellThrough === null
        ? `Required sell-through is not achievable at the baseline price; expected sell-through is ${effectiveInputs.sellThrough}%.`
        : `Expected ${effectiveInputs.sellThrough}% is below the baseline requirement of ${formatRequiredPercent(baseline.result.requiredSellThrough)}.`,
      "Compare expected sell-through with ceil(protected target ÷ net USD per mint) ÷ supply × 100.",
    );
  }
  if (baselineSellOut.surplusUsd.isNegative()) {
    addFinding(
      "sellout-insolvent", "critical", "Sell-out still leaves a shortfall",
      `At 100% sell-through, baseline proceeds are $${formatNumber(baselineSellOut.treasuryUsd)} against $${formatNumber(baselineSellOut.obligationsUsd)} in obligations.`,
      "Run the baseline scenario again at 100% sell-through.",
    );
  }
  if (downside.result.surplusUsd.isNegative()) {
    addFinding(
      "downside-shortfall", "warning", "Meaningful downside is not covered",
      `${downside.label} (${downside.shock}%) produces $${formatNumber(downside.result.treasuryUsd)} against $${formatNumber(downside.result.obligationsUsd)} in obligations.`,
      "Compare expected-sell-through proceeds under P25 live history or the labeled -40% fixture.",
    );
  }
  if (liveEvidence && tail.result.surplusUsd.isNegative()) {
    addFinding(
      "lower-tail-historical-shortfall", "warning", "Lower-tail historical scenario has a shortfall",
      `${tail.label} (${tail.shock}%) produces $${formatNumber(tail.result.treasuryUsd)} against $${formatNumber(tail.result.obligationsUsd)} in obligations.`,
      "Compare expected-sell-through proceeds under the CoinGecko-derived nearest-rank P05 historical scenario.",
    );
  }
  if (fundingGapUsd.isPositive()) {
    addFinding(
      "reserve-funding-gap", "critical", "Protected reserve target has a funding gap",
      `The proposed reserve is capped at $${formatNumber(proposedUsd)}; $${formatNumber(fundingGapUsd)} remains unfunded.`,
      "max(0, protected target − available baseline net proceeds).",
      "agent-policy",
    );
  }
  if (reservePercentage?.gt(80)) {
    addFinding(
      "excessive-reserve-dependence", "warning", "Reserve uses more than 80% of proceeds",
      `The proposed $${formatNumber(proposedUsd)} reserve uses ${formatNumber(reservePercentage)}% of baseline net proceeds.`,
      "Proposed protected USDC ÷ baseline net proceeds × 100.",
      "agent-policy",
    );
  }
  if (baseline.result.runwayMonths && baseline.result.runwayMonths.lt(effectiveInputs.reserveMonths)) {
    addFinding(
      "insufficient-runway", "warning", "Post-upfront runway is below the requested reserve",
      `${formatNumber(baseline.result.runwayMonths)} months remain after upfront obligations; ${effectiveInputs.reserveMonths} months were requested.`,
      "max(0, baseline proceeds − upfront obligations) ÷ monthly operating cost.",
    );
  }
  if (assessment.quality !== "live") {
    const reason = assessment.code
      ? ERROR_MESSAGES[assessment.code]
      : "Live evidence was not available when the agent ran.";
    findings.push({
      id: "fixture-evidence",
      severity: "info",
      title: assessment.quality === "fixture" ? "Fixture-only evidence" : "Live evidence unavailable",
      evidence: `${reason} The stress calculations use an explicitly labeled local fixture.`,
      calculation: "No CoinGecko-derived price or historical scenario is used in this run.",
      kind: "verified fact",
      reference: "agent-evidence",
    });
  }
  const severityOrder = { critical: 0, warning: 1, info: 2 };
  findings.sort((left, right) => severityOrder[left.severity] - severityOrder[right.severity]);

  const verdict = deriveVerdict(baseline.result, downside.result, expectedBelow, reservePercentage);
  const expectedReservePercentage = availableUsd.isZero()
    ? (proposedUsd.isZero() && targetUsd.isZero() ? new D(0) : null)
    : proposedUsd.div(availableUsd).mul(100);
  const expectedProtectedSol = baseline.result.scenarioPrice.isZero()
    ? new D(0)
    : proposedUsd.div(baseline.result.scenarioPrice);
  const expectedRemainingSol = D.max(0, baseline.result.netSol.minus(expectedProtectedSol));
  const expectedRemainingValueUsd = expectedRemainingSol.mul(baseline.result.scenarioPrice);
  const policyValid = [
    policy.protectedTargetUsd, policy.baselineNetProceedsUsd, policy.proposedProtectedUsdcUsd,
    policy.fundingGapUsd, policy.netSolBeforeProtection, policy.protectedSol,
    policy.remainingSol, policy.remainingValueUsd, policy.reservePercentage,
  ].every((value) => value === null || value.isFinite()) &&
    !policy.protectedTargetUsd.isNegative() &&
    !policy.proposedProtectedUsdcUsd.isNegative() &&
    !policy.fundingGapUsd.isNegative() &&
    !policy.protectedSol.isNegative() &&
    !policy.remainingSol.isNegative() &&
    !policy.remainingValueUsd.isNegative() &&
    policy.protectedTargetUsd.eq(baseline.result.obligationsUsd) &&
    policy.baselineNetProceedsUsd.eq(baseline.result.treasuryUsd) &&
    policy.proposedProtectedUsdcUsd.eq(D.min(targetUsd, availableUsd)) &&
    policy.fundingGapUsd.eq(D.max(0, targetUsd.minus(availableUsd))) &&
    sameDecimal(policy.reservePercentage, expectedReservePercentage) &&
    policy.protectedSol.eq(expectedProtectedSol) &&
    policy.remainingSol.eq(expectedRemainingSol) &&
    policy.remainingValueUsd.eq(expectedRemainingValueUsd) &&
    policy.proposedProtectedUsdcUsd.lte(policy.baselineNetProceedsUsd) &&
    policy.proposedProtectedUsdcUsd.lte(policy.protectedTargetUsd);
  const sellOutAgrees = scenarioMatches(
    baselineSellOut,
    recomputeScenario(effectiveInputs, "0", "100"),
  );
  const independentScenarioChecks = scenarios.map(({ id, shock, result }) => ({
    name: `${id} scenario matches independent recomputation`,
    passed: scenarioMatches(result, recomputeScenario(effectiveInputs, shock, effectiveInputs.sellThrough)),
    detail: "Net proceeds, obligations, coverage, runway and required sell-through agree with direct formula recomputation.",
  }));
  const baselineExpected = recomputeScenario(effectiveInputs, "0", effectiveInputs.sellThrough);
  const baselineSellOutExpected = recomputeScenario(effectiveInputs, "0", "100");
  const expectedFindings = new Map([
    ["baseline-shortfall", baselineExpected.surplusUsd.isNegative()],
    ["below-required-sell-through", requiredIsBelowExpected(baselineExpected.requiredSellThrough, effectiveInputs.sellThrough, baselineExpected.obligationsUsd)],
    ["sellout-insolvent", baselineSellOutExpected.surplusUsd.isNegative()],
    ["downside-shortfall", recomputeScenario(effectiveInputs, downside.shock, effectiveInputs.sellThrough).surplusUsd.isNegative()],
    ["lower-tail-historical-shortfall", Boolean(liveEvidence && recomputeScenario(effectiveInputs, tail.shock, effectiveInputs.sellThrough).surplusUsd.isNegative())],
    ["reserve-funding-gap", policy.fundingGapUsd.isPositive()],
    ["excessive-reserve-dependence", policy.reservePercentage?.gt(80) ?? false],
    ["insufficient-runway", Boolean(baselineExpected.runwayMonths?.lt(effectiveInputs.reserveMonths))],
    ["fixture-evidence", assessment.quality !== "live"],
  ]);
  const findingsAgree = [...expectedFindings].every(([id, expected]) => findings.some(({ id: findingId }) => findingId === id) === expected);
  const verdictAgrees = verdict === deriveVerdict(
    { ...baseline.result, surplusUsd: baselineExpected.surplusUsd, coverage: baselineExpected.coverage },
    { ...downside.result, surplusUsd: recomputeScenario(effectiveInputs, downside.shock, effectiveInputs.sellThrough).surplusUsd },
    requiredIsBelowExpected(baselineExpected.requiredSellThrough, effectiveInputs.sellThrough, baselineExpected.obligationsUsd),
    policy.reservePercentage,
  );
  const checks: AgentCheck[] = [
    { name: "All scenario outputs are finite", passed: scenarios.every(({ result }) => isFiniteScenario(result)) && isFiniteScenario(baselineSellOut), detail: "No NaN or Infinity values are present." },
    { name: "Sell-out diagnostic matches independent recomputation", passed: sellOutAgrees, detail: "The 100% baseline scenario agrees with direct formula recomputation." },
    ...independentScenarioChecks,
    { name: "Reserve policy is conserved and non-negative", passed: policyValid, detail: "Protected USDC is capped by both proceeds and target; remaining SOL and funding gap are non-negative." },
    { name: "Findings agree with deterministic results", passed: findingsAgree, detail: "Each threshold finding is present exactly when its formula condition is true." },
    { name: "Verdict agrees with policy thresholds", passed: verdictAgrees, detail: "Baseline, downside, coverage and reserve dependence determine one consistent verdict." },
  ];
  if (checks.some(({ passed }) => !passed)) {
    return insufficient(assessment, "Independent verification failed; no verdict or reserve policy is available.", undefined, checks);
  }

  const summary = verdict === "NOT READY"
    ? "Baseline obligations are not safely funded at the expected sell-through."
    : verdict === "FRAGILE"
      ? "The baseline is covered, but one or more resilience thresholds are not met."
      : "Baseline and meaningful downside remain covered within the reserve and coverage thresholds.";
  const marketEvidenceDetail = assessment.quality === "live"
    ? `Live CoinGecko evidence collected ${assessment.collectedAt}; price updated ${assessment.priceUpdatedAt}; history ${assessment.observationStart?.slice(0, 10)} to ${assessment.observationEnd?.slice(0, 10)} UTC.`
    : `${assessment.source} collected ${assessment.collectedAt}${assessment.code ? `; ${ERROR_MESSAGES[assessment.code]}` : ""}.`;
  const walletEvidenceDetail = assessment.solanaWallet
    ? ` Verified the connected devnet address ${assessment.solanaWallet.address} and read-only SOL balance ${assessment.solanaWallet.balanceSol} SOL at ${assessment.solanaWallet.retrievedAt}; this is separate from launch proceeds.`
    : "";
  const workflowSteps = workflow(
    "complete", "complete", "complete", "complete", "complete",
    {
      collect: `Validated all creator inputs. ${marketEvidenceDetail}${walletEvidenceDetail}`,
      stress: `Evaluated ${scenarios.length} scenarios, including baseline, meaningful downside and upside; calculated required sell-through for each.`,
      diagnose: `Created ${findings.length} prioritized finding${findings.length === 1 ? "" : "s"} from explicit thresholds.`,
      plan: `Protected target = $${formatNumber(policy.upfrontUsd)} + ($${formatNumber(policy.monthlyUsd)} × ${formatNumber(policy.reserveMonths)} months) = $${formatNumber(policy.protectedTargetUsd)}.`,
      verify: `${checks.length} independent calculation and consistency checks passed.`,
    },
  );
  return {
    status: "complete",
    verdict,
    confidence: assessment.confidence,
    evidence: assessment,
    workflow: workflowSteps,
    checks,
    scenarios,
    findings,
    policy,
    summary,
  };
}
