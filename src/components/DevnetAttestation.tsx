"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import {
  hashPolicy,
  policyApprovalMessage,
  signPolicyApproval,
  supportsPolicyApproval,
  type AttestationWallet,
} from "../lib/devnet-attestation";
import type { SolvencyAgentRun, TokenSolvencyAgentRun } from "../lib/solvency-agent";
import styles from "./LaunchGuard.module.css";

type CompleteRun = Extract<SolvencyAgentRun | TokenSolvencyAgentRun, { status: "complete" }>;
type Result = { wallet: string; signature: string; hash: string; timestamp: string };

function wasCancelled(error: unknown): boolean {
  if (typeof error === "object" && error !== null && "code" in error &&
      (error.code === 4001 || error.code === "ACTION_REJECTED")) return true;
  const message = error instanceof Error ? `${error.name} ${error.message}`
    : typeof error === "object" && error !== null && "message" in error && typeof error.message === "string"
      ? error.message
      : typeof error === "string" ? error : "";
  return /reject|declin|cancel|denied/i.test(message);
}

export default function DevnetAttestation({ run, connection, operationRef }: {
  run: CompleteRun;
  connection: AttestationWallet | null;
  operationRef: RefObject<AbortController | null>;
}) {
  const [preview, setPreview] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState<"preparing" | "signing" | null>(null);
  const lock = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const nonce = useRef<Uint8Array | null>(null);
  const supported = connection !== null && supportsPolicyApproval(connection);

  useEffect(() => () => {
    const operation = controller.current;
    operation?.abort();
    nonce.current = null;
    if (operationRef.current === operation) operationRef.current = null;
  }, [operationRef]);

  const cancel = () => {
    controller.current?.abort();
    if (operationRef.current === controller.current) operationRef.current = null;
    controller.current = null;
    lock.current = false;
    setBusy(null);
    if (busy !== "signing") setPreview(null);
    setStatus(busy === "signing"
      ? "Approval cancelled locally. Close the wallet prompt if it is still open; no receipt will be saved."
      : "Approval cancelled. No transaction was sent.");
  };

  const prepare = async () => {
    if (!connection || !supported || lock.current) return;
    lock.current = true;
    const operation = new AbortController();
    controller.current = operation;
    operationRef.current = operation;
    setBusy("preparing");
    setStatus("");
    setResult(null);
    setPreview(null);
    try {
      nonce.current ??= crypto.getRandomValues(new Uint8Array(32));
      const hash = await hashPolicy(run, nonce.current);
      if (operation.signal.aborted) return;
      setPreview(hash);
      setStatus("Review the approval before signing.");
    } catch {
      if (!operation.signal.aborted) setStatus("Could not prepare the policy approval. Please try again.");
    } finally {
      if (!operation.signal.aborted) {
        lock.current = false;
        setBusy(null);
      }
    }
  };

  const approve = async () => {
    if (!connection || !supported || !preview || lock.current) return;
    lock.current = true;
    const operation = new AbortController();
    controller.current = operation;
    operationRef.current = operation;
    setBusy("signing");
    setStatus("Waiting for wallet approval.");
    const wallet = connection.account.address;
    try {
      const signature = await signPolicyApproval(connection, preview);
      if (operation.signal.aborted) return;
      setResult({ wallet, signature, hash: preview, timestamp: new Date().toISOString() });
      setPreview(null);
      setStatus("Wallet signature verified locally.");
    } catch (error) {
      if (operation.signal.aborted) return;
      setStatus(wasCancelled(error)
        ? "Wallet approval cancelled. No transaction was sent."
        : "Wallet approval or signature verification failed. Check wallet compatibility and try again.");
    } finally {
      if (!operation.signal.aborted) {
        lock.current = false;
        setBusy(null);
      }
    }
  };

  return (
    <div className={styles.attestation} aria-label="Wallet-signed policy approval">
      <div className={styles.walletActions}><strong>WALLET-SIGNED POLICY APPROVAL</strong><span className={styles.devnetBadge}>DEVNET WALLET</span></div>
      <p><strong>Wallet-signed policy approval — no transaction or funds moved.</strong> This approval is local and is not recorded on-chain.</p>
      {!connection ? <p>Connect a compatible Devnet wallet to prepare an approval.</p>
        : !supported ? <p>This wallet account does not support message signing.</p>
          : <p>The wallet signs a privacy-protected policy commitment only after your approval.</p>}
      {connection && supported && !preview && !result && (
        <button type="button" className={styles.walletButton} disabled={busy !== null} onClick={prepare}>Prepare approval preview</button>
      )}
      {preview && (
        <>
          <p>Mode: {"mode" in run ? "Token Launch" : "NFT Collection"} · Verdict: {run.verdict}</p>
          <p>Policy commitment: <code>{preview}</code></p>
          <p>Wallet: <code>{connection?.account.address}</code></p>
          <p>Message to sign: <code style={{ whiteSpace: "pre-wrap" }}>{policyApprovalMessage(preview)}</code></p>
          <div className={styles.walletActions}>
            <span className={styles.devnetBadge}>DEVNET WALLET</span>
            <button type="button" className={styles.walletButton} disabled={busy !== null} onClick={approve}>Approve and sign policy</button>
          </div>
        </>
      )}
      {(busy === "preparing" || busy === "signing" || (preview && !busy)) && (
        <button type="button" className={styles.walletSecondaryButton} onClick={cancel}>Cancel approval</button>
      )}
      {status && <p role="status" aria-live="polite">{status}</p>}
      {result && (
        <>
          <strong>Local approval receipt</strong>
          <p>Public wallet: <code>{result.wallet}</code></p>
          <p>Policy commitment: <code>{result.hash}</code></p>
          <p>Signature (base58): <code>{result.signature}</code></p>
          <p>Signed: {result.timestamp}</p>
        </>
      )}
    </div>
  );
}
