// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

vi.mock("./DevnetEvidenceClientOnly", () => ({
  default: ({
    onWalletEvidenceChange,
  }: {
    onWalletEvidenceChange: (evidence: {
      cluster: "devnet";
      address: string;
      balanceLamports: string;
      balanceSol: string;
      retrievedAt: string;
      source: "Solana devnet RPC";
    } | null) => void;
  }) => (
    <button
      type="button"
      onClick={() => onWalletEvidenceChange({
        cluster: "devnet",
        address: "11111111111111111111111111111111",
        balanceLamports: "2500000000",
        balanceSol: "2.5",
        retrievedAt: "2026-12-05T00:00:00.000Z",
        source: "Solana devnet RPC",
      })}
    >
      Simulate connected devnet wallet
    </button>
  ),
}));

import LaunchGuard from "./LaunchGuard";

const liveEvidence = (
  age = 60_000,
  source: "CoinGecko Demo API" | "CoinGecko Pro API" = "CoinGecko Pro API",
) => ({
  status: "live", source, priceUsd: "123.45", priceUpdatedAt: new Date(Date.now() - age).toISOString(),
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
  it("preserves the existing NFT default calculation", async () => {
    render(<LaunchGuard />);
    await screen.findByText("Set COINGECKO_API_KEY or COINGECKO_DEMO_API_KEY on the server to enable live evidence.");

    expect((screen.getByRole("radio", { name: "NFT Collection" }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("Collection supply") as HTMLInputElement).value).toBe("10000");
    expect(screen.getByText("+$27,500.00", { selector: "div" })).toBeTruthy();
    expect(screen.getByText(/50% SOLD \/ 0\.00% SOL/)).toBeTruthy();
  });

  it("switches modes with separate inputs and mode-specific language", async () => {
    render(<LaunchGuard />);
    await screen.findByText("Set COINGECKO_API_KEY or COINGECKO_DEMO_API_KEY on the server to enable live evidence.");

    fireEvent.click(screen.getByRole("radio", { name: "Token Launch" }));
    expect(screen.getByLabelText(/Public-sale allocation/)).toBeTruthy();
    expect(screen.getByLabelText("Sale price")).toBeTruthy();
    expect(screen.getByLabelText("Expected tokens sold")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: /SALE COMPLETION/ })).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Public-sale allocation/), { target: { value: "12000" } });

    fireEvent.click(screen.getByRole("radio", { name: "NFT Collection" }));
    expect(screen.getByLabelText("Collection supply").getAttribute("value")).toBe("10000");
    fireEvent.change(screen.getByLabelText("Collection supply"), { target: { value: "15000" } });

    fireEvent.click(screen.getByRole("radio", { name: "Token Launch" }));
    expect((screen.getByLabelText(/Public-sale allocation/) as HTMLInputElement).value).toBe("12000");
    fireEvent.click(screen.getByRole("radio", { name: "NFT Collection" }));
    expect((screen.getByLabelText("Collection supply") as HTMLInputElement).value).toBe("15000");
    expect(screen.getByText(/50% SOLD \/ 0\.00% SOL/)).toBeTruthy();
  });

  it("invalidates agent reports when switching launch modes", async () => {
    render(<LaunchGuard />);
    await screen.findByText("Set COINGECKO_API_KEY or COINGECKO_DEMO_API_KEY on the server to enable live evidence.");
    fireEvent.click(screen.getByRole("button", { name: "Run solvency agent" }));
    expect(await screen.findByRole("region", { name: "Solvency agent verdict" })).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "Token Launch" }));
    expect(screen.queryByRole("region", { name: "Solvency agent verdict" })).toBeNull();
    expect(screen.getByText(/Inputs, launch mode or market evidence changed/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Run solvency agent" }));

    expect(await screen.findByRole("region", { name: "Solvency agent verdict" })).toBeTruthy();
    expect(screen.getByText("Token operating reserve policy")).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Required sale completion" })).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "NFT Collection" }));
    expect(screen.queryByRole("region", { name: "Solvency agent verdict" })).toBeNull();
    expect(screen.getByText(/Inputs, launch mode or market evidence changed/)).toBeTruthy();
  });

  it("shows field errors and removes stale results until corrected", async () => {
    render(<LaunchGuard />);
    await screen.findByText("Set COINGECKO_API_KEY or COINGECKO_DEMO_API_KEY on the server to enable live evidence.");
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
    await screen.findByText("Set COINGECKO_API_KEY or COINGECKO_DEMO_API_KEY on the server to enable live evidence.");
    fireEvent.click(screen.getByRole("button", { name: "Select 25% sell-through and -60.00% SOL price: shortfall" }));
    expect((screen.getByLabelText("Expected sell-through") as HTMLInputElement).value).toBe("25");
    expect(screen.getByText("Projected shortfall")).toBeTruthy();
    expect(screen.getByText("25% SOLD / -60.00% SOL · Fixture")).toBeTruthy();
  });

  it("formats the fixture price when unfocused while retaining full editable precision", async () => {
    render(<LaunchGuard />);
    await screen.findByText("Set COINGECKO_API_KEY or COINGECKO_DEMO_API_KEY on the server to enable live evidence.");
    const price = screen.getByLabelText("SOL / USD fixture price") as HTMLInputElement;
    expect(price.value).toBe("100.00");
    fireEvent.focus(price);
    expect(price.value).toBe("100");
    fireEvent.change(price, { target: { value: "100.123456789" } });
    expect(price.value).toBe("100.123456789");
    fireEvent.blur(price);
    expect(price.value).toBe("100.12");
    expect(screen.getByText("+$27,620.37", { selector: "div" })).toBeTruthy();
    fireEvent.focus(price);
    expect(price.value).toBe("100.123456789");
  });

  it("visibly falls back to fixtures when live data is unavailable", async () => {
    render(<LaunchGuard />);
    await screen.findByText("Set COINGECKO_API_KEY or COINGECKO_DEMO_API_KEY on the server to enable live evidence.");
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
    expect(screen.getByRole("button", { name: "Lower tail · P05: -50.00%" })).toBeTruthy();
    expect(screen.getAllByText("Live CoinGecko Pro API evidence").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Data provided by CoinGecko Pro API ↗" })).toBeTruthy();
    expect(screen.queryByText("FIXTURE / LIVE UNAVAILABLE")).toBeNull();
  });

  it("labels Demo evidence and attribution accurately", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({ ...liveEvidence(60_000, "CoinGecko Demo API"), dailyPoints: 365, observationCount: 335 }),
    })));
    render(<LaunchGuard />);
    expect(await screen.findAllByText("Live CoinGecko Demo API evidence")).not.toHaveLength(0);
    expect(screen.getByRole("link", { name: "Data provided by CoinGecko Demo API ↗" })).toBeTruthy();
  });

  it("formats live evidence across the UI without rounding the scenario calculation", async () => {
    const evidence = liveEvidence();
    evidence.priceUsd = "123.456789123";
    evidence.scenarios[0].shock = "-50.123456789";
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => evidence })));
    render(<LaunchGuard />);

    expect((await screen.findByLabelText("Live SOL / USD price") as HTMLInputElement).value).toBe("123.46");
    expect(screen.getByText(/Live SOL\/USD: \$123\.46/)).toBeTruthy();
    expect(screen.getByText("+$50,370.37", { selector: "div" })).toBeTruthy();
    const selector = screen.getByRole("button", { name: "Lower tail · P05: -50.12%" });
    expect(selector.textContent).toContain("-50.12%");
    expect(screen.getByRole("columnheader", { name: /-50\.12%.*Lower tail · P05/ })).toBeTruthy();
    expect(screen.getByText(/Lower tail · P05: -50\.12% · nearest-rank/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Run solvency agent" }));
    const audit = screen.getAllByRole("table")[0];
    expect(within(audit).getByText(/tail · -50\.12%/i)).toBeTruthy();
    expect(screen.getByText(/Lower tail · P05 \(-50\.12%\) produces/)).toBeTruthy();
    expect(evidence.priceUsd).toBe("123.456789123");
    expect(evidence.scenarios[0].shock).toBe("-50.123456789");
  });

  it("formats token-mode historical findings and SOL proceeds", async () => {
    const evidence = liveEvidence();
    evidence.scenarios[0].shock = "-50.123456789";
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => evidence })));
    render(<LaunchGuard />);
    await screen.findByLabelText("Live SOL / USD price");
    fireEvent.click(screen.getByRole("radio", { name: "Token Launch" }));
    fireEvent.change(screen.getByLabelText("Sale price"), { target: { value: "0.123456789" } });
    expect(screen.getByText("617.2839 / 601.8518")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Run solvency agent" }));
    expect(within(screen.getAllByRole("table")[0]).getByText(/tail · -50\.12%/i)).toBeTruthy();
    const showMore = screen.queryByRole("button", { name: /Show \d+ more findings/ });
    if (showMore) fireEvent.click(showMore);
    expect(screen.getByText(/Lower tail · P05 \(-50\.12%\) leaves/)).toBeTruthy();
  });

  it("does not display negative zero for a genuine sub-cent shortfall", async () => {
    render(<LaunchGuard />);
    await screen.findByText("Set COINGECKO_API_KEY or COINGECKO_DEMO_API_KEY on the server to enable live evidence.");
    fireEvent.change(screen.getByLabelText("Upfront obligations"), { target: { value: "97500.000000001" } });
    fireEvent.change(screen.getByLabelText("Monthly operating cost"), { target: { value: "0" } });
    expect(screen.getByText("Projected shortfall")).toBeTruthy();
    expect(screen.getByText("$0.00", { selector: "div" })).toBeTruthy();
    expect(screen.queryByText("−$0.00")).toBeNull();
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
    ["UNAUTHORIZED", "CoinGecko rejected the server credential. Check the key and account plan."],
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

  it("runs the agent workflow and presents a proposed reserve without moving funds", async () => {
    render(<LaunchGuard />);
    await screen.findByText("Set COINGECKO_API_KEY or COINGECKO_DEMO_API_KEY on the server to enable live evidence.");
    fireEvent.click(screen.getByRole("button", { name: "Run solvency agent" }));
    expect(await screen.findByRole("region", { name: "Solvency agent verdict" })).toBeTruthy();
    expect(screen.getByText("COLLECT", { selector: "strong" })).toBeTruthy();
    expect(screen.getByText("STRESS", { selector: "strong" })).toBeTruthy();
    expect(screen.getByText("DIAGNOSE", { selector: "strong" })).toBeTruthy();
    expect(screen.getByText("PLAN", { selector: "strong" })).toBeTruthy();
    expect(screen.getByText("VERIFY", { selector: "strong" })).toBeTruthy();
    expect(screen.getByText("Proposed policy — no funds moved.")).toBeTruthy();
    expect(screen.getByText("LIMITED · FIXTURE OR UNAVAILABLE EVIDENCE")).toBeTruthy();
  });

  it("adds optional wallet facts to agent evidence without requiring a wallet", async () => {
    render(<LaunchGuard />);
    await screen.findByText("Set COINGECKO_API_KEY or COINGECKO_DEMO_API_KEY on the server to enable live evidence.");
    fireEvent.click(screen.getByRole("button", { name: "Run solvency agent" }));
    expect(await screen.findByRole("region", { name: "Solvency agent verdict" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Simulate connected devnet wallet" }));
    fireEvent.click(screen.getByRole("button", { name: "Run solvency agent" }));

    expect(await screen.findByText(/Verified Solana devnet facts/)).toBeTruthy();
    expect(screen.getByText(/Read-only observed balance: 2\.5 SOL \(2500000000 lamports\)/)).toBeTruthy();
    expect(screen.getByText("Balance source: Solana devnet RPC.")).toBeTruthy();
    expect(screen.getByText(/separate from projected launch proceeds/)).toBeTruthy();
  });

  it("invalidates the previous agent report when a creator input changes", async () => {
    render(<LaunchGuard />);
    await screen.findByText("Set COINGECKO_API_KEY or COINGECKO_DEMO_API_KEY on the server to enable live evidence.");
    fireEvent.click(screen.getByRole("button", { name: "Run solvency agent" }));
    await screen.findByRole("region", { name: "Solvency agent verdict" });
    expect(screen.getByText("Creator reserve policy")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Collection supply"), { target: { value: "12000" } });
    expect(screen.queryByRole("region", { name: "Solvency agent verdict" })).toBeNull();
    expect(screen.queryByText("Creator reserve policy")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("market evidence changed");
  });

  it("limits initial findings to three and exposes more with an accessible toggle", async () => {
    render(<LaunchGuard />);
    await screen.findByText("Set COINGECKO_API_KEY or COINGECKO_DEMO_API_KEY on the server to enable live evidence.");
    fireEvent.change(screen.getByLabelText("Mint price"), { target: { value: "0.05" } });
    const runButton = screen.getByRole("button", { name: "Run solvency agent" });
    expect(runButton.tabIndex).toBe(0);
    fireEvent.click(runButton);
    await screen.findByRole("region", { name: "Solvency agent verdict" });
    const findings = document.getElementById("agent-findings-list");
    expect(findings?.querySelectorAll("li")).toHaveLength(3);
    const toggle = screen.getByRole("button", { name: /Show \d+ more findings/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(findings?.querySelectorAll("li").length).toBeGreaterThan(3);
  });

  it("blocks agent calculations when inputs are invalid", async () => {
    render(<LaunchGuard />);
    await screen.findByText("Set COINGECKO_API_KEY or COINGECKO_DEMO_API_KEY on the server to enable live evidence.");
    fireEvent.change(screen.getByLabelText("Collection supply"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Run solvency agent" }));
    expect(await screen.findByText("INSUFFICIENT EVIDENCE")).toBeTruthy();
    expect(screen.getByText("Blocked", { selector: "span" })).toBeTruthy();
    expect(screen.queryByText("Creator reserve policy")).toBeNull();
  });
});
