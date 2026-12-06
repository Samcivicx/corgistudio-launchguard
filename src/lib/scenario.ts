import Decimal from "decimal.js";

const D = Decimal.clone({ precision: 80, rounding: Decimal.ROUND_HALF_UP });

export type LaunchInputs = {
  supply: string;
  mintPrice: string;
  sellThrough: string;
  feeBps: string;
  upfront: string;
  monthly: string;
  reserveMonths: string;
  solPrice: string;
};

export type InputErrors = Partial<Record<keyof LaunchInputs, string>>;

export type TokenLaunchInputs = {
  publicSaleAllocation: string;
  salePrice: string;
  expectedSoldPercent: string;
  platformFeeBps: string;
  liquidityReservePercent: string;
  upfront: string;
  monthly: string;
  reserveMonths: string;
  solPrice: string;
};

export type TokenInputErrors = Partial<Record<keyof TokenLaunchInputs, string>>;

export const DEFAULT_INPUTS: LaunchInputs = {
  supply: "10000",
  mintPrice: "0.2",
  sellThrough: "50",
  feeBps: "250",
  upfront: "40000",
  monthly: "5000",
  reserveMonths: "6",
  solPrice: "100",
};

export const DEFAULT_TOKEN_INPUTS: TokenLaunchInputs = {
  publicSaleAllocation: "10000",
  salePrice: "0.2",
  expectedSoldPercent: "50",
  platformFeeBps: "250",
  liquidityReservePercent: "20",
  upfront: "40000",
  monthly: "5000",
  reserveMonths: "6",
  solPrice: "100",
};

export const SELL_THROUGHS = ["25", "50", "75", "100"] as const;

const decimalPattern = /^\d{1,12}(?:\.\d{1,9})?$/;
const integerPattern = /^\d{1,12}$/;

export function validateInputs(inputs: LaunchInputs): InputErrors {
  const errors: InputErrors = {};
  const fields: (keyof LaunchInputs)[] = [
    "supply", "mintPrice", "sellThrough", "feeBps",
    "upfront", "monthly", "reserveMonths", "solPrice",
  ];

  for (const field of fields) {
    const integer = field === "supply" || field === "feeBps";
    if (!(integer ? integerPattern : decimalPattern).test(inputs[field])) {
      errors[field] = integer
        ? "Enter a non-negative whole number (up to 12 digits)."
        : "Enter a non-negative number (up to 12 digits and 9 decimal places).";
    }
  }
  if (!errors.supply && (new D(inputs.supply).isZero() || new D(inputs.supply).gt("1000000000"))) {
    errors.supply = "Supply must be between 1 and 1,000,000,000.";
  }
  if (!errors.sellThrough && new D(inputs.sellThrough).gt(100)) {
    errors.sellThrough = "Sell-through must be between 0 and 100%.";
  }
  if (!errors.feeBps && new D(inputs.feeBps).gt(10000)) {
    errors.feeBps = "Platform fee must be between 0 and 10,000 bps.";
  }
  return errors;
}

export function validateTokenInputs(inputs: TokenLaunchInputs): TokenInputErrors {
  const errors: TokenInputErrors = {};
  const fields: (keyof TokenLaunchInputs)[] = [
    "publicSaleAllocation", "salePrice", "expectedSoldPercent", "platformFeeBps",
    "liquidityReservePercent", "upfront", "monthly", "reserveMonths", "solPrice",
  ];

  for (const field of fields) {
    const integer = field === "platformFeeBps";
    if (!(integer ? integerPattern : decimalPattern).test(inputs[field])) {
      errors[field] = integer
        ? "Enter a non-negative whole number (up to 12 digits)."
        : "Enter a non-negative number (up to 12 digits and 9 decimal places).";
    }
  }
  if (!errors.expectedSoldPercent && new D(inputs.expectedSoldPercent).gt(100)) {
    errors.expectedSoldPercent = "Expected tokens sold must be between 0 and 100%.";
  }
  if (!errors.platformFeeBps && new D(inputs.platformFeeBps).gt(10000)) {
    errors.platformFeeBps = "Platform fee must be between 0 and 10,000 bps.";
  }
  if (!errors.liquidityReservePercent && new D(inputs.liquidityReservePercent).gt(100)) {
    errors.liquidityReservePercent = "Liquidity reserve must be between 0 and 100%.";
  }
  return errors;
}

export type Scenario = {
  minted: Decimal;
  grossSol: Decimal;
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

export type RequiredSaleCompletion =
  | { status: "available"; percentage: Decimal }
  | { status: "unavailable"; reason: "zero-denominator" | "invalid-denominator" };

export type TokenScenario = {
  saleCompletion: Decimal;
  tokensSold: Decimal;
  grossSol: Decimal;
  netSol: Decimal;
  scenarioPrice: Decimal;
  grossTreasuryUsd: Decimal;
  liquidityReserveUsd: Decimal;
  availableTreasuryUsd: Decimal;
  obligationsUsd: Decimal;
  surplusUsd: Decimal;
  coverage: Decimal | null;
  runwayMonths: Decimal | null;
  requiredSaleCompletion: RequiredSaleCompletion;
};

export function calculateScenario(inputs: LaunchInputs, shock: string, sellThrough = inputs.sellThrough): Scenario {
  if (Object.keys(validateInputs({ ...inputs, sellThrough })).length > 0) {
    throw new Error("Cannot calculate a scenario with invalid inputs.");
  }
  if (!/^-?\d{1,12}(?:\.\d{1,9})?$/.test(shock) || new D(shock).lt(-100)) {
    throw new Error("Price shock must be at least -100% and fit the supported precision.");
  }

  const supply = new D(inputs.supply);
  const minted = supply.mul(sellThrough).div(100).floor();
  const grossSol = minted.mul(inputs.mintPrice);
  const netPerMint = new D(inputs.mintPrice).mul(new D(1).minus(new D(inputs.feeBps).div(10000)));
  const netSol = grossSol.mul(new D(1).minus(new D(inputs.feeBps).div(10000)));
  const scenarioPrice = new D(inputs.solPrice).mul(new D(1).plus(new D(shock).div(100)));
  const treasuryUsd = netSol.mul(scenarioPrice);
  const obligationsUsd = new D(inputs.upfront).plus(new D(inputs.monthly).mul(inputs.reserveMonths));
  const surplusUsd = treasuryUsd.minus(obligationsUsd);
  const coverage = obligationsUsd.isZero() ? null : treasuryUsd.div(obligationsUsd);
  const runwayMonths = new D(inputs.monthly).isZero()
    ? null
    : D.max(0, treasuryUsd.minus(inputs.upfront)).div(inputs.monthly);
  const revenuePerMint = netPerMint.mul(scenarioPrice);
  const requiredMints = obligationsUsd.isZero()
    ? new D(0)
    : revenuePerMint.isZero() ? null : obligationsUsd.div(revenuePerMint).ceil();
  const requiredSellThrough = requiredMints === null ? null : requiredMints.div(supply).mul(100);

  return {
    minted, grossSol, netSol, scenarioPrice, treasuryUsd, obligationsUsd,
    surplusUsd, coverage, runwayMonths, requiredSellThrough, requiredMints,
  };
}

export function calculateTokenScenario(
  inputs: TokenLaunchInputs,
  shock: string,
  saleCompletion = inputs.expectedSoldPercent,
): TokenScenario {
  if (Object.keys(validateTokenInputs({ ...inputs, expectedSoldPercent: saleCompletion })).length > 0) {
    throw new Error("Cannot calculate a token scenario with invalid inputs.");
  }
  if (!/^-?\d{1,12}(?:\.\d{1,9})?$/.test(shock) || new D(shock).lt(-100)) {
    throw new Error("Price shock must be at least -100% and fit the supported precision.");
  }

  const completion = new D(saleCompletion);
  const allocation = new D(inputs.publicSaleAllocation);
  const tokensSold = allocation.mul(completion).div(100);
  const grossSol = tokensSold.mul(inputs.salePrice);
  const feeMultiplier = new D(1).minus(new D(inputs.platformFeeBps).div(10000));
  const netSol = grossSol.mul(feeMultiplier);
  const scenarioPrice = new D(inputs.solPrice).mul(new D(1).plus(new D(shock).div(100)));
  const grossTreasuryUsd = netSol.mul(scenarioPrice);
  const liquidityReserveUsd = grossTreasuryUsd.mul(inputs.liquidityReservePercent).div(100);
  const availableTreasuryUsd = grossTreasuryUsd.minus(liquidityReserveUsd);
  const obligationsUsd = new D(inputs.upfront).plus(new D(inputs.monthly).mul(inputs.reserveMonths));
  const surplusUsd = availableTreasuryUsd.minus(obligationsUsd);
  const coverage = obligationsUsd.isZero() ? null : availableTreasuryUsd.div(obligationsUsd);
  const monthly = new D(inputs.monthly);
  const runwayMonths = monthly.isZero()
    ? null
    : D.max(0, availableTreasuryUsd.minus(inputs.upfront)).div(monthly);
  const fullSaleAvailableUsd = allocation
    .mul(inputs.salePrice)
    .mul(feeMultiplier)
    .mul(scenarioPrice)
    .mul(new D(1).minus(new D(inputs.liquidityReservePercent).div(100)));
  const requiredSaleCompletion: RequiredSaleCompletion = !fullSaleAvailableUsd.isFinite() ||
    fullSaleAvailableUsd.isNegative()
    ? { status: "unavailable", reason: "invalid-denominator" }
    : fullSaleAvailableUsd.isZero()
      ? { status: "unavailable", reason: "zero-denominator" }
      : { status: "available", percentage: obligationsUsd.div(fullSaleAvailableUsd).mul(100) };

  return {
    saleCompletion: completion,
    tokensSold,
    grossSol,
    netSol,
    scenarioPrice,
    grossTreasuryUsd,
    liquidityReserveUsd,
    availableTreasuryUsd,
    obligationsUsd,
    surplusUsd,
    coverage,
    runwayMonths,
    requiredSaleCompletion,
  };
}

export function formatNumber(value: Decimal, places = 2): string {
  const fixed = value.toFixed(places).replace(/^-0(?=\.0+$|$)/, "0");
  const [whole, fraction] = fixed.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

export function formatSol(value: Decimal | string): string {
  return formatNumber(new D(value), 4).replace(/\.?0+$/, "");
}

export function formatSolLamports(value: bigint | string): string {
  return formatSol(new D(value.toString()).div(1_000_000_000));
}

export function formatShock(shock: string): string {
  const value = new D(shock);
  const rounded = value.toDecimalPlaces(2);
  return `${rounded.gt(0) ? "+" : ""}${formatNumber(rounded)}%`;
}

export function formatSignedUsd(value: Decimal): string {
  const negative = value.isNegative();
  const sign = negative && value.toDecimalPlaces(2).isZero() ? "" : negative ? "−" : "+";
  return `${sign}$${formatNumber(value.abs())}`;
}

export function formatRequiredPercent(value: Decimal): string {
  return `${formatNumber(value.toDecimalPlaces(2, Decimal.ROUND_UP))}%`;
}
