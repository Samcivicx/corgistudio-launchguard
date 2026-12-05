// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import LaunchGuard from "./LaunchGuard";

const liveEvidence = (age = 60_000) => ({
  status: "live", priceUsd: "123.45", priceUpdatedAt: new Date(Date.now() - age).toISOString(),
  retrievedAt: new Date().toISOString(), observationStart: "2025-11-01T00:00:00.000Z",
  observationEnd: "2026-12-04T00:00:00.000Z", dailyPoints: 400, observationCount: 370,
  scenarios: [
    { id: "p05", label: "Lower tail · P05", shock: "-50" },
    { id: "p25", label: "Lower tail · P25", shock: "-20" },
    { id: "baseline", label: "Baseline", shock: "0" },
    { id: "p75", label: "Upper tail · P75", shock: "10" },
    { id: "p95", label: "Upper tail · P95", shock: "30" },
  ],
});

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => ({
    ok: false,
    json: async () => ({ status: "unavailable", code: "MISSING_KEY" }),
  })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("LaunchGuard form", () => {
  it("shows field errors and removes stale results until corrected", async () => {
    render(<LaunchGuard />);
    await screen.findByText("Set COINGECKO_API_KEY on the server to enable live evidence.");
    const supply = screen.getByLabelText("Collection supply");
    expect(screen.getByText("Projected surplus")).toBeTruthy();
    fireEvent.change(supply, { target: { value: "0" } });
    expect(supply.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Supply must be between 1 and 1,000,000,000.")).toBeTruthy();
    expect(screen.getByText("Check your inputs")).toBeTruthy();
    expect(screen.queryByText("Projected surplus")).toBeNull();
    fireEvent.change(supply, { target: { value: "10000" } });
    expect(screen.getByText("Projected surplus")).toBeTruthy();
  });

  it("selects a stress matrix scenario and updates the result", async () => {
    render(<LaunchGuard />);
    await screen.findByText("Set COINGECKO_API_KEY on the server to enable live evidence.");
    fireEvent.click(screen.getByRole("button", { name: "Select 25% sell-through and -60% SOL price: shortfall" }));
    expect((screen.getByLabelText("Expected sell-through") as HTMLInputElement).value).toBe("25");
    expect(screen.getByText("Projected shortfall")).toBeTruthy();
    expect(screen.getByText("25% SOLD / -60% SOL · Fixture")).toBeTruthy();
  });

  it("visibly falls back to fixtures when live data is unavailable", async () => {
    render(<LaunchGuard />);
    await screen.findByText("Set COINGECKO_API_KEY on the server to enable live evidence.");
    expect(screen.getAllByText(/Live evidence unavailable — illustrative fixture/).length).toBeGreaterThan(0);
    expect(screen.getByText("Using editable fixture price and fixed illustrative shocks, not CoinGecko data.")).toBeTruthy();
    expect(screen.queryByText("LIVE COINGECKO")).toBeNull();
  });

  it("uses live evidence for the price and historical scenarios", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => liveEvidence(),
    })));
    render(<LaunchGuard />);
    await screen.findByLabelText("Live SOL / USD price");
    const price = screen.getByLabelText("Live SOL / USD price") as HTMLInputElement;
    expect(price.value).toBe("123.45");
    expect(price.readOnly).toBe(true);
    expect(screen.getByRole("button", { name: "Lower tail · P05: -50%" })).toBeTruthy();
    expect(screen.queryByText("FIXTURE / LIVE UNAVAILABLE")).toBeNull();
  });

  it("degrades on malformed live responses instead of showing live data", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ status: "live" }) })));
    render(<LaunchGuard />);
    await screen.findByText("CoinGecko returned invalid data. Try again later.");
    expect(screen.queryByText("LIVE COINGECKO")).toBeNull();
  });

  it("degrades rather than displaying stale evidence as live", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => liveEvidence(700_000) })));
    render(<LaunchGuard />);
    await screen.findByText("CoinGecko data is stale. Try again later.");
    expect(screen.queryByLabelText("Live SOL / USD price")).toBeNull();
  });

  it.each([
    ["UNAUTHORIZED", "CoinGecko rejected the server credential. Check the key and Pro plan."],
    ["RATE_LIMITED", "CoinGecko rate limit reached. Try again later."],
    ["TIMEOUT", "CoinGecko timed out. Check connectivity and try again."],
  ])("shows an actionable fixture state for %s", async (code, message) => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ status: "unavailable", code }) })));
    render(<LaunchGuard />);
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.getAllByText(/Live evidence unavailable — illustrative fixture/).length).toBeGreaterThan(0);
  });

  it("does not render a network exception message", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("sensitive-upstream-message"); }));
    render(<LaunchGuard />);
    await screen.findByText("Live evidence is unavailable. Check server connectivity and try again.");
    expect(screen.queryByText(/sensitive-upstream-message/)).toBeNull();
  });
});
