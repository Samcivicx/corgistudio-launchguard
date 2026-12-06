// @vitest-environment jsdom
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_INPUTS } from "../lib/scenario";
import { runSolvencyAgent } from "../lib/solvency-agent";

const mocks = vi.hoisted(() => ({ hash: vi.fn(), sign: vi.fn(), supported: vi.fn() }));
vi.mock("../lib/devnet-attestation", () => ({
  hashPolicy: mocks.hash,
  signPolicyApproval: mocks.sign,
  supportsPolicyApproval: mocks.supported,
  policyApprovalMessage: (hash: string) => `Test approval ${hash}`,
}));
import DevnetAttestation from "./DevnetAttestation";

const account: WalletAccount = {
  address: "11111111111111111111111111111111", publicKey: new Uint8Array(32),
  chains: ["solana:devnet"], features: ["solana:signMessage"],
};
const wallet: Wallet = {
  version: "1.0.0", name: "Test", icon: "data:image/svg+xml;base64,PHN2Zy8+",
  chains: ["solana:devnet"], accounts: [account], features: {},
};
const run = runSolvencyAgent(DEFAULT_INPUTS, null);
if (run.status !== "complete") throw new Error("expected valid run");
const operationRef: { current: AbortController | null } = { current: null };
const renderPanel = (connected = true) => render(
  <DevnetAttestation run={run} connection={connected ? { wallet, account } : null} operationRef={operationRef} />,
);
async function preview() {
  fireEvent.click(screen.getByRole("button", { name: "Prepare approval preview" }));
  await screen.findByText("Review the approval before signing.");
}

beforeEach(() => {
  vi.clearAllMocks();
  operationRef.current = null;
  mocks.supported.mockReturnValue(true);
  mocks.hash.mockResolvedValue("a".repeat(64));
  mocks.sign.mockResolvedValue("verified-signature");
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("Wallet policy approval", () => {
  it("does nothing without a connected capable wallet or an explicit action", () => {
    const result = renderPanel(false);
    expect(screen.getByText(/Connect a compatible Devnet wallet/)).toBeTruthy();
    expect(mocks.hash).not.toHaveBeenCalled();
    expect(mocks.sign).not.toHaveBeenCalled();
    result.unmount();
    mocks.supported.mockReturnValue(false);
    renderPanel();
    expect(screen.getByText(/does not support message signing/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Prepare approval preview" })).toBeNull();
  });

  it("requires explicit approval and shows a local verified receipt", async () => {
    renderPanel();
    await preview();
    expect(screen.getByText(/NFT Collection · Verdict:/)).toBeTruthy();
    expect(screen.getByText("Wallet-signed policy approval — no transaction or funds moved.")).toBeTruthy();
    expect(screen.getByText(/not recorded on-chain/)).toBeTruthy();
    expect(mocks.sign).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Approve and sign policy" }));
    await screen.findByText("Wallet signature verified locally.");
    expect(mocks.sign).toHaveBeenCalledOnce();
    expect(mocks.sign).toHaveBeenCalledWith({ wallet, account }, "a".repeat(64));
    expect(screen.getByText("Local approval receipt")).toBeTruthy();
    expect(screen.getByText(account.address)).toBeTruthy();
    expect(screen.getByText("a".repeat(64))).toBeTruthy();
    expect(screen.getByText("verified-signature")).toBeTruthy();
    expect(screen.getByText(/Signed: .*Z/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /transaction/i })).toBeNull();
  });

  it("prevents duplicate approvals and ignores results after local cancellation", async () => {
    let finish!: (value: string) => void;
    mocks.sign.mockReturnValue(new Promise<string>((resolve) => { finish = resolve; }));
    renderPanel();
    await preview();
    const approve = screen.getByRole("button", { name: "Approve and sign policy" });
    fireEvent.click(approve);
    fireEvent.click(approve);
    expect(mocks.sign).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Cancel approval" }));
    await act(async () => finish("verified-signature"));
    expect(screen.queryByText("Local approval receipt")).toBeNull();
    expect(screen.getByText(/Close the wallet prompt/)).toBeTruthy();
  });

  it("treats wallet rejection as cancellation and retains the preview without retrying", async () => {
    mocks.sign.mockRejectedValue({ code: 4001, message: "private provider detail" });
    renderPanel();
    await preview();
    fireEvent.click(screen.getByRole("button", { name: "Approve and sign policy" }));
    await screen.findByText("Wallet approval cancelled. No transaction was sent.");
    expect(screen.queryByText(/private provider detail/)).toBeNull();
    expect(screen.getByRole("button", { name: "Approve and sign policy" })).toBeTruthy();
    expect(mocks.sign).toHaveBeenCalledOnce();
    expect(mocks.hash).toHaveBeenCalledOnce();
  });

  it("reports verification failure without revealing provider details", async () => {
    mocks.sign.mockRejectedValue(new Error("private provider detail"));
    renderPanel();
    await preview();
    fireEvent.click(screen.getByRole("button", { name: "Approve and sign policy" }));
    await screen.findByText(/signature verification failed/);
    expect(screen.queryByText(/private provider detail/)).toBeNull();
    expect(screen.queryByText("Local approval receipt")).toBeNull();
  });

  it("retains the nonce across cancellation and retries without displaying it", async () => {
    const random = vi.spyOn(crypto, "getRandomValues");
    mocks.sign.mockRejectedValue({ code: 4001 });
    renderPanel();
    await preview();
    const nonce = mocks.hash.mock.calls[0][1] as Uint8Array;
    expect(nonce).toHaveLength(32);
    const nonceHex = Array.from(nonce, (byte) => byte.toString(16).padStart(2, "0")).join("");
    expect(document.body.textContent).not.toContain(nonceHex);
    fireEvent.click(screen.getByRole("button", { name: "Approve and sign policy" }));
    await screen.findByText("Wallet approval cancelled. No transaction was sent.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel approval" }));
    await preview();
    expect(mocks.hash.mock.calls[1][1]).toBe(nonce);
    expect(random).toHaveBeenCalledOnce();
  });
});
