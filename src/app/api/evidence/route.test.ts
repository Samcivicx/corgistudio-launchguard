import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: vi.fn(async () => {}) }));
vi.mock("../../../lib/server/coingecko", () => ({
  getCachedCoinGeckoEvidence: vi.fn(async () => ({ status: "unavailable", code: "MISSING_KEY" })),
}));
import { getCachedCoinGeckoEvidence } from "../../../lib/server/coingecko";
import { GET } from "./route";

const getEvidence = vi.mocked(getCachedCoinGeckoEvidence);

beforeEach(() => getEvidence.mockClear());
afterEach(() => vi.unstubAllEnvs());

describe("evidence status route", () => {
  it("returns an explicit unavailable state without caching", async () => {
    vi.stubEnv("COINGECKO_API_KEY", "");
    vi.stubEnv("COINGECKO_DEMO_API_KEY", "");
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "unavailable", code: "MISSING_KEY" });
    expect(getEvidence).toHaveBeenCalledWith({ proApiKey: "", demoApiKey: "" });
  });

  it("keeps configured credentials server-side", async () => {
    const proKey = "route-test-pro-secret";
    const demoKey = "route-test-demo-secret";
    vi.stubEnv("COINGECKO_API_KEY", proKey);
    vi.stubEnv("COINGECKO_DEMO_API_KEY", demoKey);

    const response = await GET();
    const body = await response.text();
    expect(getEvidence).toHaveBeenCalledWith({ proApiKey: proKey, demoApiKey: demoKey });
    expect(body).not.toContain(proKey);
    expect(body).not.toContain(demoKey);
  });
});
