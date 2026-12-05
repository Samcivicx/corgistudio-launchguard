import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: vi.fn(async () => {}) }));
vi.mock("../../../lib/server/coingecko", () => ({
  getCachedCoinGeckoEvidence: vi.fn(async () => ({ status: "unavailable", code: "MISSING_KEY" })),
}));
import { GET } from "./route";

afterEach(() => vi.unstubAllEnvs());

describe("evidence status route", () => {
  it("returns an explicit unavailable state without caching", async () => {
    vi.stubEnv("COINGECKO_API_KEY", "");
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "unavailable", code: "MISSING_KEY" });
  });
});
