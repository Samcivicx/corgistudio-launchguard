import { describe, expect, it } from "vitest";
import {
  DEFAULT_INPUTS,
  DEFAULT_TOKEN_INPUTS,
  type LaunchInputs,
  type TokenLaunchInputs,
} from "./scenario";
import type { LiveEvidence } from "./market-evidence";
import { runSolvencyAgent, runTokenSolvencyAgent } from "./solvency-agent";
import { parseSolanaAddress, type SolanaTreasuryEvidence } from "./solana-evidence";

const now = Date.now();
const liveEvidence: LiveEvidence = {
  status: "live",
  source: "CoinGecko Pro API",
  priceUsd: "123.45",
  priceUpdatedAt: new Date(now - 60_000).toISOString(),
  retrievedAt: new Date(now).toISOString(),
  observationStart: new Date(now - 399 * 86_400_000).toISOString(),
  observationEnd: new Date(now - 86_400_000).toISOString(),
  dailyPoints: 400,
  observationCount: 370,
  scenarios: [
    { id: "p05", label: "Lower tail · P05", shock: "-50" },
    { id: "p25", label: "Lower tail · P25", shock: "-20" },
    { id: "baseline", label: "Baseline", shock: "0" },
    { id: "p75", label: "Upper tail · P75", shock: "10" },
    { id: "p95", label: "Upper tail · P95", shock: "30" },
  ],
};
const solanaWallet: SolanaTreasuryEvidence = {
  cluster: "devnet",
  address: parseSolanaAddress("11111111111111111111111111111111"),
  balanceLamports: "2500000000",
  balanceSol: "2.5",
  retrievedAt: new Date(now).toISOString(),
  source: "Solana devnet RPC",
};

function run(overrides: Partial<LaunchInputs> = {}, evidence: LiveEvidence | null = null) {
  return runSolvencyAgent(
    { ...DEFAULT_INPUTS, ...overrides },
    evidence,
    { now: () => now },
  );
}

function complete(overrides: Partial<LaunchInputs> = {}, evidence: LiveEvidence | null = null) {
  const result = run(overrides, evidence);
  expect(result.status).toBe("complete");
  if (result.status !== "complete") throw new Error(result.error);
  return result;
}

function completeToken(
  overrides: Partial<TokenLaunchInputs> = {},
  evidence: LiveEvidence | null = null,
) {
  const result = runTokenSolvencyAgent(
    { ...DEFAULT_TOKEN_INPUTS, ...overrides },
    evidence,
    { now: () => now },
  );
  expect(result.status).toBe("complete");
  if (result.status !== "complete") throw new Error(result.error);
  return result;
}

describe("solvency policy agent", () => {
  it("classifies a covered baseline and meaningful downside as resilient", () => {
    const result = complete({ mintPrice: "1", sellThrough: "100" });
    expect(result.verdict).toBe("RESILIENT");
    expect(result.scenarios).toHaveLength(5);
    expect(result.scenarios.map(({ result: scenario }) => scenario.requiredSellThrough).every(Boolean)).toBe(true);
    expect(result.checks.every(({ passed }) => passed)).toBe(true);
  });

  it("classifies a covered but low-coverage or downside-failing launch as fragile", () => {
    const result = complete({
      supply: "100",
      mintPrice: "1",
      sellThrough: "100",
      feeBps: "0",
      solPrice: "1",
      upfront: "80",
      monthly: "10",
      reserveMonths: "1",
    });
    expect(result.verdict).toBe("FRAGILE");
    expect(result.findings.some(({ id }) => id === "downside-shortfall")).toBe(true);
  });

  it("marks an insolvent baseline not ready", () => {
    const result = complete({ mintPrice: "0.05" });
    expect(result.verdict).toBe("NOT READY");
    expect(result.findings.some(({ id }) => id === "baseline-shortfall")).toBe(true);
  });

  it("detects a sell-out that still cannot cover obligations", () => {
    const result = complete({ mintPrice: "0.005" });
    expect(result.findings.some(({ id }) => id === "sellout-insolvent")).toBe(true);
  });

  it("flags expected sell-through below the baseline break-even threshold", () => {
    const result = complete({ mintPrice: "0.05", sellThrough: "25" });
    expect(result.verdict).toBe("NOT READY");
    expect(result.findings.some(({ id }) => id === "below-required-sell-through")).toBe(true);
  });

  it("flags insufficient post-upfront runway", () => {
    const result = complete({ mintPrice: "0.04" });
    expect(result.findings.some(({ id }) => id === "insufficient-runway")).toBe(true);
  });

  it("handles zero obligations without inventing a coverage ratio or reserve", () => {
    const result = complete({ upfront: "0", monthly: "0" });
    expect(result.verdict).toBe("RESILIENT");
    expect(result.scenarios[0].result.coverage).toBeNull();
    expect(result.policy.protectedTargetUsd.isZero()).toBe(true);
    expect(result.policy.proposedProtectedUsdcUsd.isZero()).toBe(true);
    expect(result.policy.reservePercentage?.isZero()).toBe(true);
  });

  it("does not report runway findings when monthly cost is zero", () => {
    const result = complete({ monthly: "0" });
    expect(result.scenarios[0].result.runwayMonths).toBeNull();
    expect(result.findings.some(({ id }) => id === "insufficient-runway")).toBe(false);
  });

  it("downgrades confidence when only local fixture evidence is used", () => {
    const result = complete();
    expect(result.confidence).toBe("limited");
    expect(result.evidence.quality).toBe("fixture");
    expect(result.findings.some(({ id }) => id === "fixture-evidence")).toBe(true);
  });

  it("keeps calculations fixture-based and confidence limited when live evidence is unavailable", () => {
    const result = runSolvencyAgent(
      { ...DEFAULT_INPUTS },
      { status: "unavailable", code: "RATE_LIMITED" },
      { now: () => now },
    );
    expect(result.status).toBe("complete");
    if (result.status !== "complete") return;
    expect(result.confidence).toBe("limited");
    expect(result.evidence.quality).toBe("unavailable");
    expect(result.evidence.code).toBe("RATE_LIMITED");
    expect(result.findings.some(({ id, evidence: text }) => id === "fixture-evidence" && text.includes("local fixture"))).toBe(true);
  });

  it("uses live evidence for price and reports high confidence", () => {
    const result = complete({ solPrice: "1" }, liveEvidence);
    expect(result.confidence).toBe("high");
    expect(result.evidence.quality).toBe("live");
    expect(result.evidence.source).toBe("CoinGecko Pro API");
    expect(result.scenarios.find(({ role }) => role === "baseline")?.result.scenarioPrice.toString()).toBe("123.45");
    expect(result.findings.some(({ id }) => id === "fixture-evidence")).toBe(false);
  });

  it("preserves the Demo API source in agent evidence", () => {
    const result = complete({}, { ...liveEvidence, source: "CoinGecko Demo API", dailyPoints: 365, observationCount: 335 });
    expect(result.evidence.source).toBe("CoinGecko Demo API");
    expect(result.confidence).toBe("high");
  });

  it("adds optional verified wallet facts without changing projected proceeds", () => {
    const withoutWallet = complete();
    const withWallet = runSolvencyAgent(
      { ...DEFAULT_INPUTS },
      null,
      { now: () => now, solanaWallet },
    );
    expect(withWallet.status).toBe("complete");
    if (withWallet.status !== "complete") return;

    expect(withWallet.evidence.solanaWallet).toEqual(solanaWallet);
    expect(withWallet.workflow[0].detail).toContain("separate from launch proceeds");
    expect(withWallet.policy.baselineNetProceedsUsd.eq(withoutWallet.policy.baselineNetProceedsUsd)).toBe(true);
    expect(withWallet.policy.proposedProtectedUsdcUsd.eq(withoutWallet.policy.proposedProtectedUsdcUsd)).toBe(true);
    expect(withoutWallet.evidence.solanaWallet).toBeUndefined();
  });

  it("caps protected USDC at available baseline proceeds and reports the gap", () => {
    const result = complete({ mintPrice: "0.05" });
    expect(result.policy.proposedProtectedUsdcUsd.eq(result.policy.baselineNetProceedsUsd)).toBe(true);
    expect(result.policy.fundingGapUsd.isPositive()).toBe(true);
    expect(result.policy.reservePercentage?.eq(100)).toBe(true);
    expect(result.policy.remainingSol.isZero()).toBe(true);
    expect(result.findings.some(({ id }) => id === "reserve-funding-gap")).toBe(true);
  });

  it("reports an unfunded target as a positive funding gap", () => {
    const result = complete({ mintPrice: "0.05" });
    expect(result.policy.fundingGapUsd.eq(
      result.policy.protectedTargetUsd.minus(result.policy.baselineNetProceedsUsd),
    )).toBe(true);
  });

  it("never exposes a contradictory verdict or finding set", () => {
    const result = complete({ mintPrice: "0.05" });
    const baseline = result.scenarios.find(({ role }) => role === "baseline");
    expect(baseline).toBeDefined();
    if (!baseline) return;
    expect(result.findings.some(({ id }) => id === "baseline-shortfall")).toBe(baseline.result.surplusUsd.isNegative());
    if (result.verdict === "NOT READY") {
      expect(baseline.result.surplusUsd.isNegative() ||
        result.findings.some(({ id }) => id === "below-required-sell-through")).toBe(true);
    }
    expect(result.checks.every(({ passed }) => passed)).toBe(true);
  });

  it("prevents NaN, infinity, negative reserve values and unverified swaps", () => {
    const result = complete({ solPrice: "0", mintPrice: "0" });
    const decimals = [
      result.policy.protectedTargetUsd,
      result.policy.proposedProtectedUsdcUsd,
      result.policy.fundingGapUsd,
      result.policy.protectedSol,
      result.policy.remainingSol,
      result.policy.remainingValueUsd,
    ];
    expect(decimals.every((value) => value.isFinite() && !value.isNegative())).toBe(true);
    expect(decimals.map((value) => value.toString()).join(" ")).not.toMatch(/NaN|Infinity/i);
    expect(result.scenarios.every(({ result: scenario }) =>
      [scenario.treasuryUsd, scenario.surplusUsd, scenario.requiredSellThrough]
        .every((value) => value === null || value.isFinite()),
    )).toBe(true);
    expect(result.policy.proposedProtectedUsdcUsd.isZero()).toBe(true);
  });

  it("generates token-sale findings and an operating reserve after liquidity", () => {
    const result = completeToken();
    const withWallet = runTokenSolvencyAgent(
      { ...DEFAULT_TOKEN_INPUTS },
      null,
      { now: () => now, solanaWallet },
    );

    expect(result.mode).toBe("token");
    expect(result.verdict).toBe("FRAGILE");
    expect(result.scenarios).toHaveLength(5);
    expect(result.policy.baselineGrossTreasuryUsd.toString()).toBe("97500");
    expect(result.policy.plannedLiquidityReserveUsd.toString()).toBe("19500");
    expect(result.policy.availableTreasuryUsd.toString()).toBe("78000");
    expect(result.policy.proposedProtectedReserveUsd.toString()).toBe("70000");
    expect(result.findings.some(({ id }) => id === "token-downside-shortfall")).toBe(true);
    expect(result.findings.some(({ id }) => id === "planned-liquidity-reserve")).toBe(true);
    expect(result.workflow[2].detail).toContain("token-launch finding");
    expect(result.checks.every(({ passed }) => passed)).toBe(true);
    expect(withWallet.status).toBe("complete");
    if (withWallet.status !== "complete") return;
    expect(withWallet.evidence.solanaWallet).toEqual(solanaWallet);
    expect(withWallet.policy.availableTreasuryUsd.eq(result.policy.availableTreasuryUsd)).toBe(true);
  });

  it("reports unavailable token break-even and not-ready when the denominator is zero", () => {
    const result = completeToken({ salePrice: "0" });
    const baseline = result.scenarios.find(({ role }) => role === "baseline");

    expect(result.verdict).toBe("NOT READY");
    expect(baseline?.result.requiredSaleCompletion).toEqual({
      status: "unavailable",
      reason: "zero-denominator",
    });
    expect(result.findings.some(({ id }) => id === "token-below-required-completion")).toBe(true);
    expect(result.policy.availableTreasuryUsd.isZero()).toBe(true);
    expect(result.checks.every(({ passed }) => passed)).toBe(true);
  });
});
