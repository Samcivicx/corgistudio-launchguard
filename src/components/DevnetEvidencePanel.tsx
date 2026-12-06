"use client";

import { getWallets } from "@wallet-standard/app";
import {
  StandardConnect,
  StandardDisconnect,
  StandardEvents,
  type StandardConnectFeature,
  type StandardDisconnectFeature,
  type StandardEventsFeature,
} from "@wallet-standard/features";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { useCallback, useEffect, useMemo, useState } from "react";
import { formatSolLamports } from "../lib/scenario";
import type { AttestationWallet } from "../lib/devnet-attestation";
import {
  fetchDevnetBalance,
  formatSolBalance,
  parseSolanaAddress,
  SOLANA_DEVNET_CHAIN,
  type SolanaTreasuryEvidence,
} from "../lib/solana-evidence";
import styles from "./LaunchGuard.module.css";

type WalletWithConnect = Wallet & {
  features: Wallet["features"] & StandardConnectFeature;
};
type WalletWithDisconnect = Wallet & {
  features: Wallet["features"] & StandardDisconnectFeature;
};
type WalletWithEvents = Wallet & {
  features: Wallet["features"] & StandardEventsFeature;
};
type ConnectedWallet = {
  wallet: WalletWithConnect;
  account: WalletAccount;
  address: ReturnType<typeof parseSolanaAddress>;
};
type BalanceState =
  | { status: "idle" | "loading" }
  | { status: "loaded"; address: string; lamports: bigint; retrievedAt: string }
  | { status: "error"; address: string; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function hasConnect(wallet: Wallet): wallet is WalletWithConnect {
  const feature: unknown = wallet.features[StandardConnect];
  return isRecord(feature) && typeof feature.connect === "function";
}

function hasDisconnect(wallet: Wallet): wallet is WalletWithDisconnect {
  const feature: unknown = wallet.features[StandardDisconnect];
  return isRecord(feature) && typeof feature.disconnect === "function";
}

function hasEvents(wallet: Wallet): wallet is WalletWithEvents {
  const feature: unknown = wallet.features[StandardEvents];
  return isRecord(feature) && typeof feature.on === "function";
}

function isDevnetWallet(wallet: Wallet): wallet is WalletWithConnect {
  return wallet.chains.includes(SOLANA_DEVNET_CHAIN) && hasConnect(wallet);
}

function connectionErrorMessage(error: unknown): string {
  if (error instanceof Error && /reject|declin|cancel|denied/i.test(`${error.name} ${error.message}`)) {
    return "Wallet connection was declined. You can try again when ready.";
  }
  return "Could not connect to this wallet. Check the wallet and try again.";
}

async function connectWallet(wallet: WalletWithConnect): Promise<ConnectedWallet> {
  const result = await wallet.features[StandardConnect].connect();
  const account = result.accounts.find(({ chains }) => chains.includes(SOLANA_DEVNET_CHAIN));
  if (!account) throw new Error("No devnet account was returned.");
  return { wallet, account, address: parseSolanaAddress(account.address) };
}

export default function DevnetEvidencePanel({
  onWalletEvidenceChange,
  onWalletConnectionChange,
}: {
  onWalletEvidenceChange: (evidence: SolanaTreasuryEvidence | null) => void;
  onWalletConnectionChange?: (connection: AttestationWallet | null) => void;
}) {
  const [wallets, setWallets] = useState<WalletWithConnect[]>(
    () => getWallets().get().filter(isDevnetWallet),
  );
  const [connected, setConnected] = useState<ConnectedWallet | null>(null);
  const [balance, setBalance] = useState<BalanceState>({ status: "idle" });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const [balanceRefresh, setBalanceRefresh] = useState(0);

  const updateConnection = useCallback((value: ConnectedWallet | null) => {
    onWalletConnectionChange?.(value);
    setConnected(value);
  }, [onWalletConnectionChange]);

  useEffect(() => {
    const registry = getWallets();
    const updateWallets = () => {
      setWallets(registry.get().filter(isDevnetWallet));
    };
    const unregister = registry.on("register", updateWallets);
    const unlisten = registry.on("unregister", updateWallets);
    return () => {
      unregister();
      unlisten();
    };
  }, []);

  useEffect(() => {
    if (!connected) {
      return;
    }

    const controller = new AbortController();
    let active = true;
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 10_000);

    void fetchDevnetBalance(connected.address, controller.signal)
      .then((value) => {
        if (!active) return;
        if (typeof value !== "bigint" || value < BigInt(0)) {
          setBalance({ status: "error", address: connected.address, message: "Devnet RPC returned an invalid balance. Try again." });
          return;
        }
        setBalance({ status: "loaded", address: connected.address, lamports: value, retrievedAt: new Date().toISOString() });
      })
      .catch((error: unknown) => {
        if (!active) return;
        setBalance({
          status: "error",
          address: connected.address,
          message: timedOut
            ? "Devnet RPC timed out. Try retrieving the balance again."
            : error instanceof Error && error.name === "InvalidBalanceResponseError"
              ? "Devnet RPC returned an invalid balance. Try again."
              : "Could not retrieve the devnet SOL balance. Check connectivity and try again.",
        });
      })
      .finally(() => clearTimeout(timeout));

    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [connected, balanceRefresh]);

  useEffect(() => {
    if (!connected) return;
    const { wallet, address: connectedAddress } = connected;
    const clearIfDisconnected = (accounts: Wallet["accounts"], changed = false) => {
      const account = accounts.find((item) =>
        item.address === connectedAddress && item.chains.includes(SOLANA_DEVNET_CHAIN));
      if (!account) {
        updateConnection(null);
        setBalance({ status: "idle" });
        setConnectionError(null);
        setCopyStatus("");
      } else if (changed || account !== connected.account) {
        updateConnection({ ...connected, account });
      }
    };

    if (hasEvents(wallet)) {
      return wallet.features[StandardEvents].on("change", ({ accounts, chains, features }) => {
        if (chains && !chains.includes(SOLANA_DEVNET_CHAIN)) {
          updateConnection(null);
          setBalance({ status: "idle" });
          setConnectionError(null);
          setCopyStatus("");
          return;
        }
        if (accounts) clearIfDisconnected(accounts, true);
        else if (chains || features) updateConnection({ ...connected });
      });
    }

    const interval = setInterval(() => clearIfDisconnected(wallet.accounts), 2_000);
    return () => clearInterval(interval);
  }, [connected, updateConnection]);

  const connect = async (wallet: WalletWithConnect) => {
    setConnecting(true);
    setConnectionError(null);
    setCopyStatus("");
    try {
      const nextConnection = await connectWallet(wallet);
      setBalance({ status: "idle" });
      updateConnection(nextConnection);
      setPickerOpen(false);
    } catch (error) {
      setConnectionError(connectionErrorMessage(error));
    } finally {
      setConnecting(false);
    }
  };

  const disconnect = async () => {
    if (!connected) return;
    setDisconnecting(true);
    setConnectionError(null);
    onWalletConnectionChange?.(null);
    try {
      if (hasDisconnect(connected.wallet)) {
        await connected.wallet.features[StandardDisconnect].disconnect();
      }
      updateConnection(null);
      setBalance({ status: "idle" });
      setCopyStatus("");
    } catch {
      onWalletConnectionChange?.(connected);
      setConnectionError("Wallet disconnect failed. The wallet may still be connected.");
    } finally {
      setDisconnecting(false);
    }
  };

  const copyAddress = async () => {
    if (!connected) return;
    try {
      await navigator.clipboard.writeText(connected.address);
      setCopyStatus("Full address copied.");
    } catch {
      setCopyStatus("Could not copy the address. Check browser clipboard permissions.");
    }
  };

  const statusLabel = connectionError
    ? "Error"
    : connected
      ? "Connected"
      : connecting
        ? "Connecting"
        : disconnecting
          ? "Disconnecting"
          : "Disconnected";
  const shortenedAddress = connected
    ? `${connected.address.slice(0, 4)}…${connected.address.slice(-4)}`
    : "";
  const explorerUrl = connected
    ? `https://explorer.solana.com/address/${encodeURIComponent(connected.address)}?cluster=devnet`
    : "";
  const connectedAddress = connected?.address ?? null;
  const activeBalance = connected && "address" in balance && balance.address === connected.address
    ? balance
    : connected
      ? { status: "loading" as const }
      : { status: "idle" as const };
  const balanceLamports = activeBalance.status === "loaded" ? activeBalance.lamports : null;
  const balanceRetrievedAt = activeBalance.status === "loaded" ? activeBalance.retrievedAt : null;
  const walletEvidence = useMemo<SolanaTreasuryEvidence | null>(
    () => connectedAddress !== null && balanceLamports !== null && balanceRetrievedAt !== null
      ? {
          cluster: "devnet",
          address: connectedAddress,
          balanceLamports: balanceLamports.toString(),
          balanceSol: formatSolBalance(balanceLamports),
          retrievedAt: balanceRetrievedAt,
          source: "Solana devnet RPC",
        }
      : null,
    [connectedAddress, balanceLamports, balanceRetrievedAt],
  );

  useEffect(() => {
    onWalletEvidenceChange(walletEvidence);
  }, [onWalletEvidenceChange, walletEvidence]);

  return (
    <section className={`${styles.panel} ${styles.walletPanel}`} aria-labelledby="wallet-heading">
      <div className={styles.walletHeader}>
        <div>
          <span className={styles.sectionNumber}>02 / DEVNET TREASURY EVIDENCE</span>
          <h2 id="wallet-heading">Read-only wallet evidence</h2>
        </div>
        <span className={styles.devnetBadge}>DEVNET ONLY</span>
      </div>
      <p className={styles.walletIntro}>
        Connect a browser wallet to read its devnet SOL balance. This current balance is separate from
        projected launch proceeds and is never treated as future mint revenue.
      </p>
      <p className={styles.walletStatus} role="status" aria-live="polite">
        Wallet status: {statusLabel}{connected ? ` · ${connected.wallet.name}` : ""}
      </p>
      {connectionError && <p className={styles.walletError} role="alert">{connectionError}</p>}

      {!connected ? (
        <>
          {wallets.length === 0 ? (
            <p className={styles.walletMuted}>
              No compatible devnet wallet was detected in this browser. You can still run the solvency analysis without connecting a wallet.
            </p>
          ) : (
            <p className={styles.walletMuted}>{wallets.length} compatible devnet wallet{wallets.length === 1 ? "" : "s"} available.</p>
          )}
          <div className={styles.walletActions}>
            <span className={styles.devnetBadge}>DEVNET</span>
            <button
              type="button"
              className={styles.walletButton}
              disabled={wallets.length === 0 || connecting}
              onClick={() => setPickerOpen((open) => !open)}
            >
              {connecting ? "Connecting…" : pickerOpen ? "Hide wallets" : "Connect wallet"}
            </button>
          </div>
          {pickerOpen && wallets.length > 0 && (
            <div className={styles.walletChoices} role="group" aria-label="Available devnet wallets">
              {wallets.map((wallet) => (
                <div className={styles.walletActions} key={wallet.name}>
                  <span className={styles.devnetBadge}>DEVNET</span>
                  <button
                    type="button"
                    className={styles.walletButton}
                    disabled={connecting}
                    onClick={() => void connect(wallet)}
                  >
                    Connect {wallet.name}
                  </button>
                </div>
              ))}
              <div className={styles.walletActions}>
                <span className={styles.devnetBadge}>DEVNET</span>
                <button type="button" className={styles.walletSecondaryButton} onClick={() => setPickerOpen(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className={styles.walletDetails}>
          <div className={styles.walletFact}>
            <span>PUBLIC ADDRESS</span>
            <strong title={connected.address}>{shortenedAddress}</strong>
          </div>
          <div className={styles.walletFact}>
            <span>DEVNET SOL BALANCE</span>
            <strong>
              {activeBalance.status === "loaded"
                ? `${formatSolLamports(activeBalance.lamports)} SOL`
                : activeBalance.status === "loading"
                  ? "Retrieving…"
                  : activeBalance.status === "error"
                    ? "Unavailable"
                    : "—"}
            </strong>
            {activeBalance.status === "loaded" && <small>Retrieved {activeBalance.retrievedAt}</small>}
            {activeBalance.status === "error" && <small role="alert">{activeBalance.message}</small>}
          </div>
          <div className={styles.walletActions}>
            <span className={styles.devnetBadge}>DEVNET</span>
            <button
              type="button"
              className={styles.walletButton}
              aria-label={`Copy full address ${connected.address}`}
              onClick={() => void copyAddress()}
            >
              Copy full address
            </button>
            {activeBalance.status === "error" && (
              <>
                <span className={styles.devnetBadge}>DEVNET</span>
                <button
                  type="button"
                  className={styles.walletSecondaryButton}
                  onClick={() => {
                    setBalance({ status: "loading" });
                    setBalanceRefresh((value) => value + 1);
                  }}
                >
                  Retry balance
                </button>
              </>
            )}
            <span className={styles.devnetBadge}>DEVNET</span>
            <button
              type="button"
              className={styles.walletSecondaryButton}
              disabled={disconnecting}
              onClick={() => void disconnect()}
            >
              {disconnecting ? "Disconnecting…" : "Disconnect wallet"}
            </button>
          </div>
          {copyStatus && <p className={styles.walletMuted} role="status">{copyStatus}</p>}
          <div className={styles.walletActions}>
            <span className={styles.devnetBadge}>DEVNET</span>
            <a className={styles.walletExplorer} href={explorerUrl} target="_blank" rel="noreferrer">
              View address on Solana Explorer (devnet) ↗
            </a>
          </div>
        </div>
      )}
    </section>
  );
}
