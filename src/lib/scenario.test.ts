import { describe, expect, it } from "vitest";
import Decimal from "decimal.js";
import {
  calculateScenario, calculateTokenScenario, DEFAULT_INPUTS, DEFAULT_TOKEN_INPUTS,
  formatNumber, formatRequiredPercent, formatShock, formatSignedUsd, formatSol, validateInputs, validateTokenInputs,
  type LaunchInputs, type TokenLaunchInputs,
} from "./scenario";

const withInputs = (changes: Partial<LaunchInputs>) => ({ ...DEFAULT_INPUTS, ...changes });
const withTokenInputs = (changes: Partial<TokenLaunchInputs>) => ({ ...DEFAULT_TOKEN_INPUTS, ...changes });

describe("launch scenario engine", () => {
  it("formats prices, shocks and SOL without negative zero or altering Decimal values", () => {
    const price = new Decimal("123.456789123");
    const sol = new Decimal("1234.567849");
    expect(formatNumber(price)).toBe("123.46");
    expect(price.toString()).toBe("123.456789123");
    expect(formatShock("-34.567891234")).toBe("-34.57%");
    expect(formatShock("34.567891234")).toBe("+34.57%");
    expect(formatShock("-0.001")).toBe("0.00%");
    expect(formatSol(sol)).toBe("1,234.5678");
    expect(sol.toString()).toBe("1234.567849");
    expect(formatSol("1000")).toBe("1,000");
    expect(formatSol("0.00001")).toBe("0");
    expect(formatSol("-0.00001")).toBe("0");
    expect(formatNumber(new Decimal("-0.001"))).toBe("0.00");
    expect(formatSignedUsd(new Decimal("-0.001"))).toBe("$0.00");
    expect(formatSignedUsd(new Decimal("-0.01"))).toBe("−$0.01");
  });

  it("calculates every formula and the whole-mint break-even threshold", () => {
    const result = calculateScenario(DEFAULT_INPUTS, "0");
    expect(result.minted.toString()).toBe("5000");
    expect(result.grossSol.toString()).toBe("1000");
    expect(result.netSol.toString()).toBe("975");
    expect(result.scenarioPrice.toString()).toBe("100");
    expect(result.treasuryUsd.toString()).toBe("97500");
    expect(result.obligationsUsd.toString()).toBe("70000");
    expect(result.surplusUsd.toString()).toBe("27500");
    expect(result.coverage?.toDecimalPlaces(4).toString()).toBe("1.3929");
    expect(result.runwayMonths?.toString()).toBe("11.5");
    expect(result.requiredMints?.toString()).toBe("3590");
    expect(result.requiredSellThrough?.toString()).toBe("35.9");
  });

  it("floors fractional mints and rounds displayed break-even upward", () => {
    const inputs = withInputs({ supply: "3", mintPrice: "1", sellThrough: "33.33", feeBps: "0", upfront: "1", monthly: "0", reserveMonths: "0", solPrice: "100" });
    const result = calculateScenario(inputs, "0");
    expect(result.minted.toString()).toBe("0");
    expect(result.requiredMints?.toString()).toBe("1");
    expect(formatRequiredPercent(result.requiredSellThrough!)).toBe("33.34%");
    expect(calculateScenario({ ...inputs, sellThrough: "33.34" }, "0").minted.toString()).toBe("1");
    expect(formatNumber(result.treasuryUsd)).toBe("0.00");
  });

  it("uses decimal arithmetic and rounds for display without changing status", () => {
    const result = calculateScenario(withInputs({ supply: "1", sellThrough: "100", mintPrice: "0.1", solPrice: "0.1", feeBps: "0", upfront: "0.010000001", monthly: "0" }), "0");
    expect(result.treasuryUsd.toString()).toBe("0.01");
    expect(result.surplusUsd.toString()).toBe("-1e-9");
    expect(result.surplusUsd.isNegative()).toBe(true);
    expect(formatNumber(result.surplusUsd.abs())).toBe("0.00");
  });

  it("marks runway as not applicable with no monthly cost", () => {
    const result = calculateScenario(withInputs({ monthly: "0", upfront: "100" }), "0");
    expect(result.runwayMonths).toBeNull();
    expect(result.obligationsUsd.toString()).toBe("100");
  });

  it("handles zero obligations without an infinite ratio", () => {
    const result = calculateScenario(withInputs({ upfront: "0", monthly: "0", mintPrice: "0" }), "0");
    expect(result.coverage).toBeNull();
    expect(result.runwayMonths).toBeNull();
    expect(result.requiredSellThrough?.toString()).toBe("0");
    expect(result.surplusUsd.toString()).toBe("0");
  });

  it("applies a severe price decline to treasury and threshold", () => {
    const result = calculateScenario(DEFAULT_INPUTS, "-60");
    expect(result.scenarioPrice.toString()).toBe("40");
    expect(result.treasuryUsd.toString()).toBe("39000");
    expect(result.surplusUsd.toString()).toBe("-31000");
    expect(result.requiredMints?.toString()).toBe("8975");
    expect(result.requiredSellThrough?.toString()).toBe("89.75");
  });

  it("can remain in shortfall at 100% and reports a threshold above supply", () => {
    const result = calculateScenario(withInputs({ sellThrough: "100", upfront: "200000" }), "0");
    expect(result.surplusUsd.isNegative()).toBe(true);
    expect(result.requiredSellThrough?.gt(100)).toBe(true);
  });

  it("reports an unreachable threshold when proceeds per mint are zero", () => {
    const result = calculateScenario(withInputs({ feeBps: "10000" }), "0");
    expect(result.requiredMints).toBeNull();
    expect(result.requiredSellThrough).toBeNull();
    expect(result.surplusUsd.isNegative()).toBe(true);
    expect(calculateScenario(DEFAULT_INPUTS, "-100").requiredSellThrough).toBeNull();
  });

  it("validates fields and rejects invalid calculations", () => {
    const invalid = withInputs({ supply: "0", sellThrough: "100.01", feeBps: "10001", monthly: "-1", solPrice: "NaN" });
    const errors = validateInputs(invalid);
    expect(Object.keys(errors).sort()).toEqual(["feeBps", "monthly", "sellThrough", "solPrice", "supply"]);
    expect(() => calculateScenario(invalid, "0")).toThrow("invalid inputs");
    expect(() => calculateScenario(DEFAULT_INPUTS, "-101")).toThrow("Price shock");
  });

  it("calculates token proceeds, liquidity reserve and required sale completion", () => {
    const result = calculateTokenScenario(DEFAULT_TOKEN_INPUTS, "0");

    expect(result.tokensSold.toString()).toBe("5000");
    expect(result.grossSol.toString()).toBe("1000");
    expect(result.netSol.toString()).toBe("975");
    expect(result.grossTreasuryUsd.toString()).toBe("97500");
    expect(result.liquidityReserveUsd.toString()).toBe("19500");
    expect(result.availableTreasuryUsd.toString()).toBe("78000");
    expect(result.obligationsUsd.toString()).toBe("70000");
    expect(result.surplusUsd.toString()).toBe("8000");
    expect(result.coverage?.toDecimalPlaces(4).toString()).toBe("1.1143");
    expect(result.requiredSaleCompletion.status).toBe("available");
    if (result.requiredSaleCompletion.status === "available") {
      expect(result.requiredSaleCompletion.percentage.toDecimalPlaces(5).toString()).toBe("44.87179");
    }
  });

  it("reuses sale-completion stress rows and the selected SOL shock", () => {
    const result = calculateTokenScenario(DEFAULT_TOKEN_INPUTS, "-60", "25");

    expect(result.saleCompletion.toString()).toBe("25");
    expect(result.tokensSold.toString()).toBe("2500");
    expect(result.scenarioPrice.toString()).toBe("40");
    expect(result.availableTreasuryUsd.toString()).toBe("15600");
    expect(result.surplusUsd.toString()).toBe("-54400");
  });

  it.each([
    ["zero allocation", { publicSaleAllocation: "0" }],
    ["zero sale price", { salePrice: "0" }],
    ["full platform fee", { platformFeeBps: "10000" }],
    ["zero SOL price", { solPrice: "0" }],
    ["full liquidity reserve", { liquidityReservePercent: "100" }],
  ])("returns an explicit unavailable break-even for %s", (_label, changes) => {
    const result = calculateTokenScenario(withTokenInputs(changes), "0");
    expect(result.requiredSaleCompletion).toEqual({
      status: "unavailable",
      reason: "zero-denominator",
    });
  });

  it("validates token percentages and fees independently of NFT inputs", () => {
    const invalid = withTokenInputs({
      expectedSoldPercent: "100.01",
      platformFeeBps: "10001",
      liquidityReservePercent: "101",
    });

    expect(Object.keys(validateTokenInputs(invalid)).sort()).toEqual([
      "expectedSoldPercent",
      "liquidityReservePercent",
      "platformFeeBps",
    ]);
    expect(() => calculateTokenScenario(invalid, "0")).toThrow("invalid inputs");
  });
});
