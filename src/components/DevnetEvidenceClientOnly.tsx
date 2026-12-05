"use client";

import dynamic from "next/dynamic";
import type { SolanaTreasuryEvidence } from "../lib/solana-evidence";

const DevnetEvidencePanel = dynamic(() => import("./DevnetEvidencePanel"), {
  ssr: false,
  loading: () => <p aria-live="polite">Loading devnet wallet support…</p>,
});

export default function DevnetEvidenceClientOnly({
  onWalletEvidenceChange,
}: {
  onWalletEvidenceChange: (evidence: SolanaTreasuryEvidence | null) => void;
}) {
  return <DevnetEvidencePanel onWalletEvidenceChange={onWalletEvidenceChange} />;
}
