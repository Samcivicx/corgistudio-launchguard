// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getWallets } from "@wallet-standard/app";
import {
  StandardConnect,
  StandardDisconnect,
  StandardEvents,
  type StandardEventsOnMethod,
  type StandardEventsChangeProperties,
} from "@wallet-standard/features";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import DevnetEvidencePanel from "./DevnetEvidencePanel";

const { fetchBalanceMock } = vi.hoisted(() => ({
  fetchBalanceMock: vi.fn(),
}));

vi.mock("../lib/solana-evidence", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/solana-evidence")>();
  return { ...actual, fetchDevnetBalance: fetchBalanceMock };
});

const address = "11111111111111111111111111111111";
let unregisterWallet: (() => void) | null = null;
let walletChange: ((properties: StandardEventsChangeProperties) => void) | null = null;
let connectWallet: ReturnType<typeof vi.fn>;
let disconnectWallet: ReturnType<typeof vi.fn>;
let originalClipboard: PropertyDescriptor | undefined;

function registerWallet(): Wallet {
  const account: WalletAccount = {
    address,
    publicKey: new Uint8Array(32),
    chains: ["solana:devnet"],
    features: [StandardConnect, StandardDisconnect, StandardEvents],
  };
  connectWallet = vi.fn(async () => ({ accounts: [account] }));
  disconnectWallet = vi.fn(async () => undefined);
  const eventsOn: StandardEventsOnMethod = (_event, listener) => {
    walletChange = listener;
    return () => { walletChange = null; };
  };
  const wallet: Wallet = {
    version: "1.0.0",
    name: "Test Wallet",
    icon: "data:image/svg+xml;base64,PHN2Zy8+",
    chains: ["solana:devnet"],
    accounts: [account],
    features: {
      [StandardConnect]: { version: "1.0.0", connect: connectWallet },
      [StandardDisconnect]: { version: "1.0.0", disconnect: disconnectWallet },
      [StandardEvents]: { version: "1.0.0", on: eventsOn },
    },
  };
  unregisterWallet = getWallets().register(wallet);
  return wallet;
}

function renderPanel() {
  return render(<DevnetEvidencePanel onWalletEvidenceChange={vi.fn()} />);
}

async function startConnect() {
  fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
  fireEvent.click(screen.getByRole("button", { name: "Connect Test Wallet" }));
}

beforeEach(() => {
  fetchBalanceMock.mockReset();
  fetchBalanceMock.mockResolvedValue(BigInt(1_250_000_000));
  walletChange = null;
});

afterEach(() => {
  cleanup();
  unregisterWallet?.();
  unregisterWallet = null;
  if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
  else Reflect.deleteProperty(navigator, "clipboard");
  originalClipboard = undefined;
  vi.useRealTimers();
});

describe("Solana devnet wallet evidence", () => {
  it("requires a user click to connect and retrieves a devnet balance", async () => {
    registerWallet();
    renderPanel();

    expect(connectWallet).not.toHaveBeenCalled();
    expect(screen.getByText("Wallet status: Disconnected")).toBeTruthy();
    expect(screen.getAllByText("DEVNET").length).toBeGreaterThan(0);

    await startConnect();
    expect(await screen.findByText("Wallet status: Connected · Test Wallet")).toBeTruthy();
    expect(connectWallet).toHaveBeenCalledTimes(1);
    expect(connectWallet).toHaveBeenCalledWith();
    expect(await screen.findByText("1.25 SOL")).toBeTruthy();
    expect(screen.getByText(/Retrieved \d{4}-\d\d-\d\dT/)).toBeTruthy();
    expect(screen.getByText("1111…1111")).toBeTruthy();
  });

  it("rounds the displayed SOL balance without changing wallet evidence", async () => {
    fetchBalanceMock.mockResolvedValue(BigInt(1_234_567_890));
    const onWalletEvidenceChange = vi.fn();
    registerWallet();
    render(<DevnetEvidencePanel onWalletEvidenceChange={onWalletEvidenceChange} />);
    await startConnect();
    expect(await screen.findByText("1.2346 SOL")).toBeTruthy();
    await waitFor(() => expect(onWalletEvidenceChange).toHaveBeenCalledWith(
      expect.objectContaining({ balanceSol: "1.23457", balanceLamports: "1234567890" }),
    ));
  });

  it("does not restore a wallet connection after the component reloads", async () => {
    registerWallet();
    const firstRender = renderPanel();
    await startConnect();
    expect(await screen.findByText("Wallet status: Connected · Test Wallet")).toBeTruthy();
    firstRender.unmount();

    renderPanel();
    expect(screen.getByText("Wallet status: Disconnected")).toBeTruthy();
    expect(connectWallet).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Connect wallet" })).toBeTruthy();
  });

  it("shows a no-wallet fallback and leaves the core analysis available", () => {
    renderPanel();
    expect(screen.getByText(/No compatible devnet wallet/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Connect wallet" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Wallet status: Disconnected")).toBeTruthy();
  });

  it("reports a rejected connection without exposing provider details", async () => {
    registerWallet();
    connectWallet.mockRejectedValue(new Error("User rejected the request"));
    renderPanel();
    await startConnect();

    expect((await screen.findByRole("alert")).textContent).toContain("Wallet connection was declined.");
    expect(screen.queryByText("User rejected the request")).toBeNull();
    expect(screen.getByText("Wallet status: Error")).toBeTruthy();
  });

  it("clears wallet evidence after an explicit disconnect", async () => {
    registerWallet();
    renderPanel();
    await startConnect();
    await screen.findByText("1.25 SOL");
    fireEvent.click(screen.getByRole("button", { name: "Disconnect wallet" }));

    expect(await screen.findByText("Wallet status: Disconnected")).toBeTruthy();
    expect(disconnectWallet).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("1.25 SOL")).toBeNull();
  });

  it("clears wallet evidence when the wallet reports an external disconnect", async () => {
    registerWallet();
    renderPanel();
    await startConnect();
    await screen.findByText("1.25 SOL");
    await waitFor(() => expect(walletChange).not.toBeNull());

    act(() => walletChange?.({ accounts: [] }));

    expect(await screen.findByText("Wallet status: Disconnected")).toBeTruthy();
    expect(screen.queryByText("1.25 SOL")).toBeNull();
  });

  it("displays a zero balance as a valid balance", async () => {
    registerWallet();
    fetchBalanceMock.mockResolvedValue(BigInt(0));
    renderPanel();
    await startConnect();

    expect(await screen.findByText("0 SOL")).toBeTruthy();
  });

  it("shows a recoverable status when the devnet RPC fails", async () => {
    registerWallet();
    fetchBalanceMock.mockRejectedValue(new Error("network details are not shown"));
    renderPanel();
    await startConnect();

    expect(await screen.findByText("Could not retrieve the devnet SOL balance. Check connectivity and try again.")).toBeTruthy();
    expect(screen.queryByText("network details are not shown")).toBeNull();
    expect(screen.getByRole("button", { name: "Retry balance" })).toBeTruthy();
  });

  it("shows a timeout status when the devnet RPC does not respond", async () => {
    registerWallet();
    fetchBalanceMock.mockImplementation((_accountAddress: string, signal: AbortSignal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => {
          const error = new Error("aborted");
          error.name = "AbortError";
          reject(error);
        }, { once: true });
      }),
    );
    vi.useFakeTimers();
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Connect Test Wallet" }));
      await Promise.resolve();
    });
    expect(fetchBalanceMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(screen.getByText("Devnet RPC timed out. Try retrieving the balance again.")).toBeTruthy();
  });

  it("rejects malformed RPC values instead of displaying them", async () => {
    registerWallet();
    fetchBalanceMock.mockResolvedValue(BigInt(-1));
    renderPanel();
    await startConnect();

    expect(await screen.findByText("Devnet RPC returned an invalid balance. Try again.")).toBeTruthy();
    expect(screen.getByText("Unavailable")).toBeTruthy();
  });

  it("uses a devnet Explorer link and an accessible full-address copy control", async () => {
    registerWallet();
    const writeText = vi.fn(async () => undefined);
    originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    renderPanel();
    await startConnect();
    await screen.findByText("1.25 SOL");

    expect(screen.getByRole("link", { name: /Solana Explorer \(devnet\)/ }).getAttribute("href"))
      .toBe(`https://explorer.solana.com/address/${address}?cluster=devnet`);
    fireEvent.click(screen.getByRole("button", { name: `Copy full address ${address}` }));
    expect(await screen.findByText("Full address copied.")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(address);

  });

  it("shows an explicit connection error if the wallet returns no devnet account", async () => {
    registerWallet();
    connectWallet.mockResolvedValue({ accounts: [] });
    renderPanel();
    await startConnect();

    expect((await screen.findByRole("alert")).textContent).toContain("Could not connect to this wallet.");
    expect(screen.getByText("Wallet status: Error")).toBeTruthy();
  });
});
