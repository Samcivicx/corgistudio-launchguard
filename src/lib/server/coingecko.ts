import "server-only";
import Decimal from "decimal.js";
import { parse } from "lossless-json";
import { minimumDailyPoints, type EvidenceErrorCode, type EvidenceResult, type StressScenario } from "../market-evidence";

const D = Decimal.clone({ precision: 80, rounding: Decimal.ROUND_HALF_UP });
const DAY = 86_400_000;
const PROVIDERS = {
  pro: {
    source: "CoinGecko Pro API",
    baseUrl: "https://pro-api.coingecko.com/api/v3",
    keyHeader: "x-cg-pro-api-key",
    historyDays: 400,
  },
  demo: {
    source: "CoinGecko Demo API",
    baseUrl: "https://api.coingecko.com/api/v3",
    keyHeader: "x-cg-demo-api-key",
    historyDays: 365,
  },
} as const;

type Credentials = { proApiKey?: string; demoApiKey?: string };
type Provider = (typeof PROVIDERS)[keyof typeof PROVIDERS];

class EvidenceError extends Error {
  constructor(readonly code: EvidenceErrorCode) {
    super(code);
  }
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new EvidenceError("MALFORMED_DATA");
  return value as Record<string, unknown>;
}

function positiveDecimal(value: unknown): Decimal {
  if (!Decimal.isDecimal(value) || !value.isFinite() || value.lte(0)) throw new EvidenceError("MALFORMED_DATA");
  return value;
}

function positiveTimestamp(value: unknown): number {
  const timestamp = positiveDecimal(value);
  if (!timestamp.isInteger() || timestamp.gt(Number.MAX_SAFE_INTEGER)) throw new EvidenceError("MALFORMED_DATA");
  return timestamp.toNumber();
}

function priceDecimal(value: unknown): Decimal {
  const price = positiveDecimal(value);
  if (price.gte("1000000000000") || price.lt("0.000000001")) throw new EvidenceError("MALFORMED_DATA");
  return price;
}

function decimalString(value: Decimal): string {
  return value.toFixed(9).replace(/\.?0+$/, "") || "0";
}

export function deriveHistoricalScenarios(prices: { timestamp: number; price: string }[]): StressScenario[] {
  const changes = prices.slice(30).map((point, index) =>
    new D(point.price).div(prices[index].price).minus(1).mul(100),
  ).sort((a, b) => a.cmp(b));
  if (changes.length === 0) throw new EvidenceError("INSUFFICIENT_HISTORY");
  const percentile = (rank: number) => decimalString(changes[Math.ceil(rank * changes.length / 100) - 1]);
  return [
    { id: "p05", label: "Lower tail · P05", shock: percentile(5) },
    { id: "p25", label: "Lower tail · P25", shock: percentile(25) },
    { id: "baseline", label: "Baseline", shock: "0" },
    { id: "p75", label: "Upper tail · P75", shock: percentile(75) },
    { id: "p95", label: "Upper tail · P95", shock: percentile(95) },
  ];
}

async function requestJson(
  url: string,
  key: string,
  keyHeader: string,
  fetcher: typeof fetch,
  timeoutMs: number,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(url, {
      headers: { [keyHeader]: key, accept: "application/json" },
      signal: controller.signal,
      cache: "no-store",
      redirect: "error",
    });
    if (response.status === 401 || response.status === 403) throw new EvidenceError("UNAUTHORIZED");
    if (response.status === 429) throw new EvidenceError("RATE_LIMITED");
    if (!response.ok) throw new EvidenceError("UPSTREAM_UNAVAILABLE");
    try {
      return parse(await response.text(), undefined, { parseNumber: (value) => new D(value) });
    } catch {
      throw new EvidenceError(controller.signal.aborted ? "TIMEOUT" : "MALFORMED_DATA");
    }
  } catch (error) {
    if (error instanceof EvidenceError) throw error;
    throw new EvidenceError(controller.signal.aborted ? "TIMEOUT" : "UPSTREAM_UNAVAILABLE");
  } finally {
    clearTimeout(timer);
  }
}

async function requestEvidence(
  provider: Provider,
  key: string,
  options: { fetcher?: typeof fetch; now?: () => number; timeoutMs?: number },
): Promise<EvidenceResult> {
  const now = options.now ?? Date.now;
  const fetcher = options.fetcher ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const base = provider.baseUrl;
  const priceUrl = `${base}/simple/price?ids=solana&vs_currencies=usd&include_last_updated_at=true&precision=9`;
  const historyUrl = `${base}/coins/solana/market_chart?vs_currency=usd&days=${provider.historyDays}&interval=daily&precision=9`;
  try {
    const [priceBody, historyBody] = await Promise.all([
      requestJson(priceUrl, key, provider.keyHeader, fetcher, timeoutMs),
      requestJson(historyUrl, key, provider.keyHeader, fetcher, timeoutMs),
    ]);
    const fetchedAt = now();
    const priceData = object(object(priceBody).solana);
    const price = priceDecimal(priceData.usd);
    const updatedSeconds = positiveTimestamp(priceData.last_updated_at);
    const updatedAt = updatedSeconds * 1000;
    if (updatedAt > fetchedAt + 60_000 || fetchedAt - updatedAt > 600_000) throw new EvidenceError("STALE_DATA");
    const priceUsd = decimalString(price);
    if (!/^\d{1,12}(?:\.\d{1,9})?$/.test(priceUsd) || new D(priceUsd).isZero()) throw new EvidenceError("MALFORMED_DATA");

    const raw = object(historyBody).prices;
    if (!Array.isArray(raw) || raw.length > 1000) throw new EvidenceError("MALFORMED_DATA");
    const observations: { timestamp: number; price: string }[] = [];
    for (const entry of raw) {
      if (!Array.isArray(entry) || entry.length !== 2) throw new EvidenceError("MALFORMED_DATA");
      const timestamp = positiveTimestamp(entry[0]);
      const value = priceDecimal(entry[1]);
      if (timestamp > fetchedAt) throw new EvidenceError("MALFORMED_DATA");
      observations.push({ timestamp, price: value.toString() });
    }
    observations.sort((a, b) => a.timestamp - b.timestamp);
    const points: { timestamp: number; price: string }[] = [];
    for (const observation of observations) {
      const timestamp = Math.floor(observation.timestamp / DAY) * DAY;
      const point = { timestamp, price: observation.price };
      if (points.length && timestamp === points[points.length - 1].timestamp) {
        points[points.length - 1] = point;
      } else {
        if (points.length && timestamp - points[points.length - 1].timestamp !== DAY) throw new EvidenceError("INSUFFICIENT_HISTORY");
        points.push(point);
      }
    }
    if (points.length < minimumDailyPoints(provider.source)) {
      throw new EvidenceError("INSUFFICIENT_HISTORY");
    }
    if (fetchedAt - points[points.length - 1].timestamp > 3 * DAY) throw new EvidenceError("STALE_DATA");
    const scenarios = deriveHistoricalScenarios(points);
    if (scenarios.some(({ shock }) => !/^-?\d{1,12}(?:\.\d{1,9})?$/.test(shock) || new D(shock).lt(-100))) {
      throw new EvidenceError("MALFORMED_DATA");
    }
    return {
      status: "live",
      source: provider.source,
      priceUsd,
      priceUpdatedAt: new Date(updatedAt).toISOString(),
      retrievedAt: new Date(fetchedAt).toISOString(),
      observationStart: new Date(points[0].timestamp).toISOString(),
      observationEnd: new Date(points[points.length - 1].timestamp).toISOString(),
      dailyPoints: points.length,
      observationCount: points.length - 30,
      scenarios,
    };
  } catch (error) {
    return { status: "unavailable", code: error instanceof EvidenceError ? error.code : "UPSTREAM_UNAVAILABLE" };
  }
}

export async function getCoinGeckoEvidence(
  credentials: Credentials,
  options: { fetcher?: typeof fetch; now?: () => number; timeoutMs?: number } = {},
): Promise<EvidenceResult> {
  const proKey = credentials.proApiKey?.trim();
  const demoKey = credentials.demoApiKey?.trim();
  if (!proKey && !demoKey) return { status: "unavailable", code: "MISSING_KEY" };

  if (proKey) {
    const proResult = await requestEvidence(PROVIDERS.pro, proKey, options);
    if (proResult.status === "live" || !demoKey) return proResult;
  }
  if (demoKey) return requestEvidence(PROVIDERS.demo, demoKey, options);
  return { status: "unavailable", code: "MISSING_KEY" };
}

let cached: { result: EvidenceResult; expiresAt: number } | undefined;
let pending: Promise<EvidenceResult> | undefined;

export function getCachedCoinGeckoEvidence(credentials: Credentials): Promise<EvidenceResult> {
  if (!credentials.proApiKey?.trim() && !credentials.demoApiKey?.trim()) {
    return Promise.resolve({ status: "unavailable", code: "MISSING_KEY" });
  }
  if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.result);
  if (pending) return pending;

  pending = getCoinGeckoEvidence(credentials).then((result) => {
    const expiresAt = result.status === "live"
      ? Math.min(Date.now() + 300_000, Date.parse(result.priceUpdatedAt) + 600_000)
      : Date.now() + 30_000;
    cached = { result, expiresAt };
    return result;
  }).finally(() => { pending = undefined; });
  return pending;
}
