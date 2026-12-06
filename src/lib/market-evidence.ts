import Decimal from "decimal.js";

export type StressScenario = {
  id: string;
  label: string;
  shock: string;
};

export type LiveEvidence = {
  status: "live";
  source: "CoinGecko Demo API" | "CoinGecko Pro API";
  priceUsd: string;
  priceUpdatedAt: string;
  retrievedAt: string;
  observationStart: string;
  observationEnd: string;
  dailyPoints: number;
  observationCount: number;
  scenarios: StressScenario[];
};

export type EvidenceErrorCode =
  | "MISSING_KEY"
  | "UNAUTHORIZED"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "MALFORMED_DATA"
  | "INSUFFICIENT_HISTORY"
  | "STALE_DATA"
  | "UPSTREAM_UNAVAILABLE";

export type EvidenceResult = LiveEvidence | { status: "unavailable"; code: EvidenceErrorCode };

export function minimumDailyPoints(source: LiveEvidence["source"]): number {
  return source === "CoinGecko Demo API" ? 365 : 366;
}

export const FIXTURE_SCENARIOS: StressScenario[] = [
  { id: "fixture-60", label: "Fixture", shock: "-60" },
  { id: "fixture-40", label: "Fixture", shock: "-40" },
  { id: "fixture-20", label: "Fixture", shock: "-20" },
  { id: "baseline", label: "Baseline", shock: "0" },
  { id: "fixture-plus20", label: "Fixture", shock: "20" },
];

export const ERROR_MESSAGES: Record<EvidenceErrorCode, string> = {
  MISSING_KEY: "Set COINGECKO_API_KEY or COINGECKO_DEMO_API_KEY on the server to enable live evidence.",
  UNAUTHORIZED: "CoinGecko rejected the server credential. Check the key and account plan.",
  RATE_LIMITED: "CoinGecko rate limit reached. Try again later.",
  TIMEOUT: "CoinGecko timed out. Check connectivity and try again.",
  MALFORMED_DATA: "CoinGecko returned invalid data. Try again later.",
  INSUFFICIENT_HISTORY: "CoinGecko did not provide enough consecutive daily history. Try again later.",
  STALE_DATA: "CoinGecko data is stale. Try again later.",
  UPSTREAM_UNAVAILABLE: "Live evidence is unavailable. Check server connectivity and try again.",
};

const errorCodes = new Set<string>(Object.keys(ERROR_MESSAGES));
const scenarioIds = ["p05", "p25", "baseline", "p75", "p95"];
const scenarioLabels = ["Lower tail · P05", "Lower tail · P25", "Baseline", "Upper tail · P75", "Upper tail · P95"];
const pricePattern = /^\d{1,12}(?:\.\d{1,9})?$/;
const shockPattern = /^-?\d{1,12}(?:\.\d{1,9})?$/;

export function isEvidenceResult(value: unknown): value is EvidenceResult {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (record.status === "unavailable") return typeof record.code === "string" && errorCodes.has(record.code);
  if (record.status !== "live" || typeof record.priceUsd !== "string" || !pricePattern.test(record.priceUsd) || new Decimal(record.priceUsd).lte(0)) return false;
  if (record.source !== "CoinGecko Demo API" && record.source !== "CoinGecko Pro API") return false;
  if (!["priceUpdatedAt", "retrievedAt", "observationStart", "observationEnd"].every(
    (key) => typeof record[key] === "string" && Number.isFinite(Date.parse(record[key] as string)),
  )) return false;
  if (!Number.isInteger(record.dailyPoints) || !Number.isInteger(record.observationCount) ||
      (record.dailyPoints as number) < minimumDailyPoints(record.source) || (record.observationCount as number) !== (record.dailyPoints as number) - 30) return false;
  if (!Array.isArray(record.scenarios) || record.scenarios.length !== scenarioIds.length) return false;
  return record.scenarios.every((scenario: unknown, index: number) => {
    if (!scenario || typeof scenario !== "object") return false;
    const item = scenario as Record<string, unknown>;
    return item.id === scenarioIds[index] && item.label === scenarioLabels[index] &&
      typeof item.shock === "string" && shockPattern.test(item.shock) &&
      new Decimal(item.shock).gte(-100) && (item.id !== "baseline" || item.shock === "0");
  });
}

