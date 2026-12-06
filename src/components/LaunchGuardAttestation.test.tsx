// @vitest-environment jsdom
import { address } from "@solana/kit";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttestationWallet } from "../lib/devnet-attestation";
import type { SolanaTreasuryEvidence } from "../lib/solana-evidence";

const mocks = vi.hoisted(() => ({ hash: vi.fn(), sign: vi.fn() }));
vi.mock("../lib/devnet-attestation", () => ({
  hashPolicy: mocks.hash, signPolicyApproval: mocks.sign,
  supportsPolicyApproval: () => true, policyApprovalMessage: (hash: string) => `Test approval ${hash}`,
}));
vi.mock("./DevnetEvidenceClientOnly", () => ({
  default: ({ onWalletConnectionChange, onWalletEvidenceChange }: {
    onWalletConnectionChange: (value: AttestationWallet | null) => void;
    onWalletEvidenceChange: (value: SolanaTreasuryEvidence | null) => void;
  }) => {
    const account: WalletAccount = {
      address: "11111111111111111111111111111111", publicKey: new Uint8Array(32),
      chains: ["solana:devnet"], features: ["solana:signMessage"],
    };
    const wallet: Wallet = {
      version: "1.0.0", name: "Test", icon: "data:image/svg+xml;base64,PHN2Zy8+",
      chains: ["solana:devnet"], accounts: [account], features: {},
    };
    return (
      <div>
        <button onClick={() => onWalletConnectionChange({ wallet, account })}>Connect test wallet</button>
        <button onClick={() => onWalletConnectionChange(null)}>Disconnect test wallet</button>
        <button onClick={() => onWalletEvidenceChange({
          cluster: "devnet", address: address(account.address), balanceLamports: "0", balanceSol: "0",
          retrievedAt: "2026-01-01T00:00:00.000Z", source: "Solana devnet RPC",
        })}>Change wallet evidence</button>
      </div>
    );
  },
}));
import LaunchGuard from "./LaunchGuard";

async function preview() {
  fireEvent.click(screen.getByRole("button", { name: "Prepare approval preview" }));
  await screen.findByText("Review the approval before signing.");
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn(async () => ({
    ok: false, json: async () => ({ status: "unavailable", code: "MISSING_KEY" }),
  })));
  mocks.hash.mockResolvedValue("a".repeat(64));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("LaunchGuard attestation invalidation", () => {
  it("requires a report and resets preview on report, input, mode, evidence and wallet changes", async () => {
    render(<LaunchGuard />);
    await screen.findByText("Set COINGECKO_API_KEY or COINGECKO_DEMO_API_KEY on the server to enable live evidence.");
    fireEvent.click(screen.getByRole("button", { name: "Connect test wallet" }));
    expect(screen.queryByRole("button", { name: "Prepare approval preview" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Run solvency agent" }));
    await preview();
    fireEvent.click(screen.getByRole("button", { name: "Run solvency agent" }));
    expect(screen.queryByRole("button", { name: "Approve and sign policy" })).toBeNull();
    await preview();
    fireEvent.change(screen.getByLabelText("Collection supply"), { target: { value: "10001" } });
    expect(screen.queryByRole("button", { name: "Approve and sign policy" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Run solvency agent" }));
    await preview();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect test wallet" }));
    expect(screen.queryByRole("button", { name: "Approve and sign policy" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Connect test wallet" }));
    await preview();
    fireEvent.click(screen.getByRole("button", { name: "Change wallet evidence" }));
    expect(screen.queryByRole("button", { name: "Approve and sign policy" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Run solvency agent" }));
    await preview();
    fireEvent.click(screen.getByRole("radio", { name: "Token Launch" }));
    expect(screen.queryByRole("button", { name: "Approve and sign policy" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Run solvency agent" }));
    await preview();
    expect(screen.getByText(/Token Launch · Verdict:/)).toBeTruthy();
  });

  it("ignores a pending wallet approval when an input changes", async () => {
    let finish!: (value: string) => void;
    mocks.sign.mockReturnValue(new Promise<string>((resolve) => { finish = resolve; }));
    render(<LaunchGuard />);
    await screen.findByText("Set COINGECKO_API_KEY or COINGECKO_DEMO_API_KEY on the server to enable live evidence.");
    fireEvent.click(screen.getByRole("button", { name: "Connect test wallet" }));
    fireEvent.click(screen.getByRole("button", { name: "Run solvency agent" }));
    await preview();
    fireEvent.click(screen.getByRole("button", { name: "Approve and sign policy" }));
    fireEvent.change(screen.getByLabelText("Collection supply"), { target: { value: "10001" } });
    await act(async () => finish("verified-signature"));
    expect(screen.queryByText("Local approval receipt")).toBeNull();
    expect(mocks.sign).toHaveBeenCalledOnce();
  });

  it("discards the nonce and commitment when a report is replaced", async () => {
    mocks.hash.mockResolvedValueOnce("a".repeat(64)).mockResolvedValueOnce("b".repeat(64));
    render(<LaunchGuard />);
    await screen.findByText("Set COINGECKO_API_KEY or COINGECKO_DEMO_API_KEY on the server to enable live evidence.");
    fireEvent.click(screen.getByRole("button", { name: "Connect test wallet" }));
    fireEvent.click(screen.getByRole("button", { name: "Run solvency agent" }));
    await preview();
    const firstNonce = mocks.hash.mock.calls[0][1];
    expect(screen.getByText("a".repeat(64))).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Run solvency agent" }));
    expect(screen.queryByText("a".repeat(64))).toBeNull();
    await preview();
    expect(screen.getByText("b".repeat(64))).toBeTruthy();
    expect(mocks.hash.mock.calls[1][1]).not.toBe(firstNonce);
  });

  it("discards a verified receipt when the report changes", async () => {
    mocks.sign.mockResolvedValue("verified-signature");
    render(<LaunchGuard />);
    await screen.findByText("Set COINGECKO_API_KEY or COINGECKO_DEMO_API_KEY on the server to enable live evidence.");
    fireEvent.click(screen.getByRole("button", { name: "Connect test wallet" }));
    fireEvent.click(screen.getByRole("button", { name: "Run solvency agent" }));
    await preview();
    fireEvent.click(screen.getByRole("button", { name: "Approve and sign policy" }));
    await screen.findByText("Local approval receipt");
    fireEvent.click(screen.getByRole("button", { name: "Run solvency agent" }));
    expect(screen.queryByText("Local approval receipt")).toBeNull();
    expect(screen.queryByText("verified-signature")).toBeNull();
  });
});
