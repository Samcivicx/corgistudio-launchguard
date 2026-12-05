import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { deriveHistoricalScenarios, getCachedCoinGeckoEvidence, getCoinGeckoEvidence } from "./coingecko";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 4, 12);
const TODAY = Date.UTC(2026, 11, 4);
const fakeKey = "test-only-credential";
const history = () => ({
  prices: Array.from({ length: 400 }, (_, i) => [TODAY - (399 - i) * DAY, 100 + i % 30]),
});
const current = () => ({ solana: { usd: 123.45, last_updated_at: Math.floor((NOW - 60_000) / 1000) } });
const successFetcher = vi.fn(async (url: string | URL | Request) =>
  Response.json(String(url).includes("/simple/price") ? current() : history()),
) as unknown as typeof fetch;
const run = (fetcher: typeof fetch) => getCoinGeckoEvidence(fakeKey, { fetcher, now: () => NOW, timeoutMs: 20 });

describe("CoinGecko service", () => {
  it("requests documented fields and returns validated evidence without the key", async () => {
    const fetcher = vi.mocked(successFetcher);
    fetcher.mockClear();
    const result = await run(fetcher);
    expect(result.status).toBe("live");
    if (result.status !== "live") throw new Error("Expected live evidence");
    expect(result.priceUsd).toBe("123.45");
    expect(result.dailyPoints).toBe(400);
    expect(result.observationCount).toBe(370);
    expect(result.observationStart).toBe(new Date(TODAY - 399 * DAY).toISOString());
    expect(result.observationEnd).toBe(new Date(TODAY).toISOString());
    expect(result.scenarios.map((scenario) => scenario.id)).toEqual(["p05", "p25", "baseline", "p75", "p95"]);
    expect(JSON.stringify(result)).not.toContain(fakeKey);
    const urls = fetcher.mock.calls.map(([url]) => String(url));
    expect(urls).toContain("https://pro-api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd&include_last_updated_at=true&precision=9");
    expect(urls).toContain("https://pro-api.coingecko.com/api/v3/coins/solana/market_chart?vs_currency=usd&days=400&interval=daily&precision=9");
    for (const [url, options] of fetcher.mock.calls) {
      expect(String(url)).not.toContain(fakeKey);
      expect(new Headers(options?.headers).get("x-cg-pro-api-key")).toBe(fakeKey);
      expect(options?.redirect).toBe("error");
    }
  });

  it("uses nearest-rank percentiles of rolling 30-day changes", () => {
    const points = [...Array(30).fill("100"), "80", "90", "100", "110"].map((price, i) => ({ timestamp: i * DAY, price }));
    expect(deriveHistoricalScenarios(points).map((scenario) => scenario.shock)).toEqual(["-20", "-20", "0", "0", "10"]);
  });

  it("preserves upstream decimal digits instead of parsing prices as floats", async () => {
    const fetcher = vi.fn(async (url) => String(url).includes("/simple/price")
      ? new Response(`{"solana":{"usd":123456789012.123456789,"last_updated_at":${Math.floor((NOW - 60_000) / 1000)}}}`)
      : Response.json(history())) as unknown as typeof fetch;
    const result = await run(fetcher);
    expect(result.status).toBe("live");
    if (result.status === "live") expect(result.priceUsd).toBe("123456789012.123456789");
  });

  it("does not fetch when the key is missing", async () => {
    const fetcher = vi.fn();
    expect(await getCoinGeckoEvidence(undefined, { fetcher })).toEqual({ status: "unavailable", code: "MISSING_KEY" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([[401, "UNAUTHORIZED"], [429, "RATE_LIMITED"]] as const)("safely maps HTTP %i", async (status, code) => {
    const fetcher = vi.fn(async () => new Response(`upstream ${fakeKey}`, { status })) as unknown as typeof fetch;
    const result = await run(fetcher);
    expect(result).toEqual({ status: "unavailable", code });
    expect(JSON.stringify(result)).not.toContain(fakeKey);
  });

  it("times out without exposing upstream errors", async () => {
    const fetcher = vi.fn((_url, options: RequestInit) => new Promise((_resolve, reject) => {
      options.signal?.addEventListener("abort", () => reject(new Error(fakeKey)));
    })) as unknown as typeof fetch;
    expect(await run(fetcher)).toEqual({ status: "unavailable", code: "TIMEOUT" });
  });

  it("rejects malformed responses without returning their contents", async () => {
    const fetcher = vi.fn(async () => Response.json({ error: fakeKey })) as unknown as typeof fetch;
    const result = await run(fetcher);
    expect(result).toEqual({ status: "unavailable", code: "MALFORMED_DATA" });
    expect(JSON.stringify(result)).not.toContain(fakeKey);
  });

  it("rejects insufficient or discontinuous history", async () => {
    const fetcher = vi.fn(async (url) => Response.json(String(url).includes("/simple/price") ? current() : { prices: history().prices.slice(0, 40) })) as unknown as typeof fetch;
    expect(await run(fetcher)).toEqual({ status: "unavailable", code: "INSUFFICIENT_HISTORY" });
    const gapped = history();
    gapped.prices.splice(100, 1);
    const gapFetcher = vi.fn(async (url) => Response.json(String(url).includes("/simple/price") ? current() : gapped)) as unknown as typeof fetch;
    expect(await run(gapFetcher)).toEqual({ status: "unavailable", code: "INSUFFICIENT_HISTORY" });
  });

  it("does not label stale price data as live", async () => {
    const fetcher = vi.fn(async (url) => Response.json(String(url).includes("/simple/price") ? { solana: { usd: 100, last_updated_at: Math.floor((NOW - 700_000) / 1000) } } : history())) as unknown as typeof fetch;
    expect(await run(fetcher)).toEqual({ status: "unavailable", code: "STALE_DATA" });
  });

  it("coalesces concurrent requests and briefly caches live evidence", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const fetcher = vi.mocked(successFetcher);
    fetcher.mockClear();
    vi.stubGlobal("fetch", fetcher);
    try {
      const [first, second] = await Promise.all([getCachedCoinGeckoEvidence(fakeKey), getCachedCoinGeckoEvidence(fakeKey)]);
      expect(first.status).toBe("live");
      expect(second).toEqual(first);
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(await getCachedCoinGeckoEvidence(fakeKey)).toEqual(first);
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});
