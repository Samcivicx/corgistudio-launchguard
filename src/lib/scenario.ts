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

export const SELL_THROUGHS = ["25", "50", "75", "100"] as const;
export const PRICE_SHOCKS = ["-60", "-40", "-20", "0", "20"] as const;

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

export function calculateScenario(inputs: LaunchInputs, shock: string, sellThrough = inputs.sellThrough): Scenario {
  if (Object.keys(validateInputs({ ...inputs, sellThrough })).length > 0) {
    throw new Error("Cannot calculate a scenario with invalid inputs.");
  }
  if (!/^-?\d{1,4}(?:\.\d{1,9})?$/.test(shock) || new D(shock).lt(-100) || new D(shock).gt(1000)) {
    throw new Error("Price shock must be between -100% and 1000%.");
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

export function formatNumber(value: Decimal, places = 2): string {
  const fixed = value.toFixed(places);
  const [whole, fraction] = fixed.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

export function formatRequiredPercent(value: Decimal): string {
  return `${formatNumber(value.toDecimalPlaces(2, Decimal.ROUND_UP))}%`;
}
