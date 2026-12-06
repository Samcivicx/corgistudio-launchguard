"use client";

import dynamic from "next/dynamic";
import type { SolanaTreasuryEvidence } from "../lib/solana-evidence";
import type { AttestationWallet } from "../lib/devnet-attestation";

const DevnetEvidencePanel = dynamic(() => import("./DevnetEvidencePanel"), {
  ssr: false,
  loading: () => <p aria-live="polite">Loading devnet wallet support…</p>,
});

export default function DevnetEvidenceClientOnly({
  onWalletEvidenceChange,
  onWalletConnectionChange,
}: {
  onWalletEvidenceChange: (evidence: SolanaTreasuryEvidence | null) => void;
  onWalletConnectionChange: (connection: AttestationWallet | null) => void;
}) {
  return <DevnetEvidencePanel onWalletEvidenceChange={onWalletEvidenceChange} onWalletConnectionChange={onWalletConnectionChange} />;
}
