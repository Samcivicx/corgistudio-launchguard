import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { deriveHistoricalScenarios, getCachedCoinGeckoEvidence, getCoinGeckoEvidence } from "./coingecko";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 4, 12);
const TODAY = Date.UTC(2026, 11, 4);
const proKey = "test-only-pro-secret";
const demoKey = "test-only-demo-secret";
const bothCredentials = { proApiKey: proKey, demoApiKey: demoKey };
const history = (count = 400) => ({
  prices: Array.from({ length: count }, (_, i) => [TODAY - (count - 1 - i) * DAY, 100 + i % 30]),
});
const current = () => ({ solana: { usd: 123.45, last_updated_at: Math.floor((NOW - 60_000) / 1000) } });
const responseFetcher = (count = 400) => vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
  const headers = new Headers(options?.headers);
  expect(headers.get("x-cg-pro-api-key") === proKey || headers.get("x-cg-demo-api-key") === demoKey).toBe(true);
  const isPrice = String(url).includes("/simple/price");
  return Response.json(isPrice ? current() : history(count));
});
const run = (
  fetcher: typeof fetch,
  credentials: { proApiKey?: string; demoApiKey?: string } = { proApiKey: proKey },
) => getCoinGeckoEvidence(credentials, { fetcher, now: () => NOW, timeoutMs: 20 });

describe("CoinGecko service", () => {
  it("prefers Pro, uses the documented endpoints and returns evidence without either key", async () => {
    const fetcher = responseFetcher();
    const result = await run(fetcher, bothCredentials);
    expect(result.status).toBe("live");
    if (result.status !== "live") throw new Error("Expected live evidence");
    expect(result.source).toBe("CoinGecko Pro API");
    expect(result.priceUsd).toBe("123.45");
    expect(result.dailyPoints).toBe(400);
    expect(result.observationCount).toBe(370);
    expect(result.observationStart).toBe(new Date(TODAY - 399 * DAY).toISOString());
    expect(result.observationEnd).toBe(new Date(TODAY).toISOString());
    expect(result.scenarios.map((scenario) => scenario.id)).toEqual(["p05", "p25", "baseline", "p75", "p95"]);
    expect(JSON.stringify(result)).not.toContain(proKey);
    expect(JSON.stringify(result)).not.toContain(demoKey);
    expect(fetcher).toHaveBeenCalledTimes(2);
    const urls = fetcher.mock.calls.map(([url]) => String(url));
    expect(urls).toContain("https://pro-api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd&include_last_updated_at=true&precision=9");
    expect(urls).toContain("https://pro-api.coingecko.com/api/v3/coins/solana/market_chart?vs_currency=usd&days=400&interval=daily&precision=9");
    for (const [url, options] of fetcher.mock.calls) {
      expect(String(url)).not.toContain(proKey);
      expect(String(url)).not.toContain(demoKey);
      expect(new Headers(options?.headers).get("x-cg-pro-api-key")).toBe(proKey);
      expect(new Headers(options?.headers).get("x-cg-demo-api-key")).toBeNull();
      expect(options?.redirect).toBe("error");
    }
  });

  it("falls back to Demo when Pro is unavailable", async () => {
    const fetcher = vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const isPro = String(url).startsWith("https://pro-api.coingecko.com/");
      const headers = new Headers(options?.headers);
      expect(headers.get(isPro ? "x-cg-pro-api-key" : "x-cg-demo-api-key")).toBe(isPro ? proKey : demoKey);
      if (isPro) return new Response("rejected", { status: 401 });
      return Response.json(String(url).includes("/simple/price") ? current() : history(366));
    });
    const result = await run(fetcher, bothCredentials);
    expect(result.status).toBe("live");
    if (result.status !== "live") throw new Error("Expected Demo evidence");
    expect(result.source).toBe("CoinGecko Demo API");
    expect(result.dailyPoints).toBe(366);
    expect(fetcher).toHaveBeenCalledTimes(4);
    const demoCalls = fetcher.mock.calls.filter(([url]) => String(url).startsWith("https://api.coingecko.com/"));
    expect(demoCalls.map(([url]) => String(url))).toContain("https://api.coingecko.com/api/v3/coins/solana/market_chart?vs_currency=usd&days=365&interval=daily&precision=9");
    for (const [url, options] of demoCalls) {
      expect(String(url)).not.toContain(proKey);
      expect(new Headers(options?.headers).get("x-cg-demo-api-key")).toBe(demoKey);
      expect(new Headers(options?.headers).get("x-cg-pro-api-key")).toBeNull();
    }
  });

  it("uses Demo directly when no Pro key is configured", async () => {
    const fetcher = responseFetcher(366);
    const result = await run(fetcher, { demoApiKey: demoKey });
    expect(result.status).toBe("live");
    if (result.status !== "live") throw new Error("Expected Demo evidence");
    expect(result.source).toBe("CoinGecko Demo API");
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const [url, options] of fetcher.mock.calls) {
      expect(String(url)).toContain("https://api.coingecko.com/api/v3/");
      expect(String(url)).not.toContain(proKey);
      expect(new Headers(options?.headers).get("x-cg-demo-api-key")).toBe(demoKey);
      expect(new Headers(options?.headers).get("x-cg-pro-api-key")).toBeNull();
    }
  });

  it("normalizes 366 unordered Demo observations to 365 UTC days, keeping the latest of a duplicate", async () => {
    const daily = history(365).prices.map(([timestamp], index) => [timestamp, index < 17 ? 200 : 100]);
    daily[0] = [daily[0][0] + 8 * 60 * 60 * 1000, 200];
    const duplicate = [TODAY - 364 * DAY + 60 * 60 * 1000, 50];
    const raw = { prices: [...daily, duplicate].reverse() };
    const fetcher = vi.fn(async (url: string | URL | Request) =>
      Response.json(String(url).includes("/simple/price") ? current() : raw),
    );
    const result = await run(fetcher, { demoApiKey: demoKey });
    expect(result.status).toBe("live");
    if (result.status !== "live") throw new Error("Expected Demo evidence");
    expect(result.source).toBe("CoinGecko Demo API");
    expect(result.dailyPoints).toBe(365);
    expect(result.observationCount).toBe(335);
    expect(result.observationStart).toBe(new Date(TODAY - 364 * DAY).toISOString());
    expect(result.observationEnd).toBe(new Date(TODAY).toISOString());
    expect(result.priceUsd).toBe("123.45");
    const normalized = daily.map(([timestamp, price]) => ({
      timestamp: Math.floor(timestamp / DAY) * DAY,
      price: String(price),
    }));
    expect(result.scenarios).toEqual(deriveHistoricalScenarios(normalized));
    expect(result.scenarios[0].shock).toBe("-50");
  });

  it("accepts consecutive UTC dates even when observation times differ", async () => {
    const daily = history(365).prices.map(([timestamp, price], index) =>
      [timestamp + (index % 2 ? 60 * 60 * 1000 : 6 * 60 * 60 * 1000), price],
    );
    const fetcher = vi.fn(async (url: string | URL | Request) =>
      Response.json(String(url).includes("/simple/price") ? current() : { prices: daily }),
    );
    const result = await run(fetcher, { demoApiKey: demoKey });
    expect(result.status).toBe("live");
    if (result.status === "live") expect(result.dailyPoints).toBe(365);
  });

  it("rejects a missing UTC day even when enough unique dates remain", async () => {
    const daily = history(366).prices;
    daily.splice(100, 1);
    const fetcher = vi.fn(async (url: string | URL | Request) =>
      Response.json(String(url).includes("/simple/price") ? current() : { prices: daily.reverse() }),
    );
    expect(await run(fetcher, { demoApiKey: demoKey })).toEqual({ status: "unavailable", code: "INSUFFICIENT_HISTORY" });
  });

  it("rejects fewer than 365 unique Demo dates despite duplicate observations", async () => {
    const daily = history(364).prices;
    daily.push([TODAY + 60 * 60 * 1000, 100], [TODAY + 2 * 60 * 60 * 1000, 100]);
    const fetcher = vi.fn(async (url: string | URL | Request) =>
      Response.json(String(url).includes("/simple/price") ? current() : { prices: daily }),
    );
    expect(await run(fetcher, { demoApiKey: demoKey })).toEqual({ status: "unavailable", code: "INSUFFICIENT_HISTORY" });
  });

  it("retains the existing minimum of 366 unique dates for Pro", async () => {
    expect(await run(responseFetcher(365))).toEqual({ status: "unavailable", code: "INSUFFICIENT_HISTORY" });
  });

  it("returns an unavailable result without exposing credentials when both providers fail", async () => {
    const fetcher = vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
      const isPro = String(url).startsWith("https://pro-api.coingecko.com/");
      const headers = new Headers(options?.headers);
      expect(headers.get(isPro ? "x-cg-pro-api-key" : "x-cg-demo-api-key")).toBe(isPro ? proKey : demoKey);
      return new Response("upstream failure", { status: isPro ? 503 : 401 });
    });
    const result = await run(fetcher, bothCredentials);
    expect(result).toEqual({ status: "unavailable", code: "UNAUTHORIZED" });
    expect(JSON.stringify(result)).not.toContain(proKey);
    expect(JSON.stringify(result)).not.toContain(demoKey);
    expect(fetcher).toHaveBeenCalledTimes(4);
    for (const [url] of fetcher.mock.calls) {
      expect(String(url)).not.toContain(proKey);
      expect(String(url)).not.toContain(demoKey);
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

  it("does not fetch when neither key is configured", async () => {
    const fetcher = vi.fn();
    expect(await getCoinGeckoEvidence({}, { fetcher })).toEqual({ status: "unavailable", code: "MISSING_KEY" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([[401, "UNAUTHORIZED"], [429, "RATE_LIMITED"]] as const)("safely maps HTTP %i", async (status, code) => {
    const fetcher = vi.fn(async () => new Response(`upstream ${proKey}`, { status })) as unknown as typeof fetch;
    const result = await run(fetcher);
    expect(result).toEqual({ status: "unavailable", code });
    expect(JSON.stringify(result)).not.toContain(proKey);
  });

  it("times out without exposing upstream errors", async () => {
    const fetcher = vi.fn((_url, options: RequestInit) => new Promise((_resolve, reject) => {
      options.signal?.addEventListener("abort", () => reject(new Error(proKey)));
    })) as unknown as typeof fetch;
    expect(await run(fetcher)).toEqual({ status: "unavailable", code: "TIMEOUT" });
  });

  it("rejects malformed responses without returning their contents", async () => {
    const fetcher = vi.fn(async () => Response.json({ error: proKey })) as unknown as typeof fetch;
    const result = await run(fetcher);
    expect(result).toEqual({ status: "unavailable", code: "MALFORMED_DATA" });
    expect(JSON.stringify(result)).not.toContain(proKey);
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
    const fetcher = responseFetcher();
    vi.stubGlobal("fetch", fetcher);
    try {
      const [first, second] = await Promise.all([
        getCachedCoinGeckoEvidence({ proApiKey: proKey }),
        getCachedCoinGeckoEvidence({ proApiKey: proKey }),
      ]);
      expect(first.status).toBe("live");
      expect(second).toEqual(first);
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(await getCachedCoinGeckoEvidence({ proApiKey: proKey })).toEqual(first);
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});
