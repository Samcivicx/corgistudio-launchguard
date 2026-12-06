import { address, getAddressEncoder, getBase58Decoder, getPublicKeyFromAddress, signatureBytes, verifySignature } from "@solana/kit";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import type { SolvencyAgentRun, TokenSolvencyAgentRun } from "./solvency-agent";
import { SOLANA_DEVNET_CHAIN } from "./solana-evidence";

type CompleteRun = Extract<SolvencyAgentRun | TokenSolvencyAgentRun, { status: "complete" }>;
export type AttestationWallet = Readonly<{ wallet: Wallet; account: WalletAccount }>;

type SignFeature = {
  version: "1.0.0" | "1.1.0";
  signMessage: (...inputs: readonly {
    account: WalletAccount;
    message: Uint8Array;
  }[]) => Promise<readonly { signedMessage: Uint8Array; signature: Uint8Array; signatureType?: "ed25519" }[]>;
};

function signFeature(connection: AttestationWallet): SignFeature | null {
  const feature: unknown = connection.wallet.features["solana:signMessage"];
  if (!connection.wallet.chains.includes(SOLANA_DEVNET_CHAIN) ||
      !connection.account.chains.includes(SOLANA_DEVNET_CHAIN) ||
      !connection.account.features.includes("solana:signMessage") ||
      typeof feature !== "object" || feature === null ||
      !("version" in feature) || (feature.version !== "1.0.0" && feature.version !== "1.1.0") ||
      !("signMessage" in feature) || typeof feature.signMessage !== "function") return null;
  return feature as SignFeature;
}

function equalBytes(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function supportsPolicyApproval(connection: AttestationWallet): boolean {
  return signFeature(connection) !== null && connection.wallet.accounts.some((account) =>
    account.address === connection.account.address &&
    equalBytes(account.publicKey, connection.account.publicKey) &&
    account.chains.includes(SOLANA_DEVNET_CHAIN) &&
    account.features.includes("solana:signMessage"));
}

export function canonicalPolicy(run: CompleteRun): string {
  const p = run.policy;
  const common = {
    protectedTargetUsd: p.protectedTargetUsd.toString(),
    upfrontUsd: p.upfrontUsd.toString(),
    monthlyUsd: p.monthlyUsd.toString(),
    reserveMonths: p.reserveMonths.toString(),
    fundingGapUsd: p.fundingGapUsd.toString(),
    reservePercentage: p.reservePercentage?.toString() ?? null,
  };
  const policy = "mode" in run
    ? {
        ...common,
        baselineGrossTreasuryUsd: run.policy.baselineGrossTreasuryUsd.toString(),
        plannedLiquidityReserveUsd: run.policy.plannedLiquidityReserveUsd.toString(),
        availableTreasuryUsd: run.policy.availableTreasuryUsd.toString(),
        proposedProtectedReserveUsd: run.policy.proposedProtectedReserveUsd.toString(),
      }
    : {
        ...common,
        baselineNetProceedsUsd: run.policy.baselineNetProceedsUsd.toString(),
        proposedProtectedUsdcUsd: run.policy.proposedProtectedUsdcUsd.toString(),
        netSolBeforeProtection: run.policy.netSolBeforeProtection.toString(),
        protectedSol: run.policy.protectedSol.toString(),
        remainingSol: run.policy.remainingSol.toString(),
        remainingValueUsd: run.policy.remainingValueUsd.toString(),
      };
  return JSON.stringify({ version: 1, mode: "mode" in run ? "token" : "nft", verdict: run.verdict, policy });
}

export async function hashPolicy(run: CompleteRun, nonce: Uint8Array): Promise<string> {
  if (nonce.length !== 32) throw new Error("Invalid commitment nonce");
  const policy = new TextEncoder().encode(canonicalPolicy(run));
  const prefix = new TextEncoder().encode("LaunchGuard:policy-commitment:v1:");
  const preimage = new Uint8Array(prefix.length + nonce.length + policy.length);
  preimage.set(prefix);
  preimage.set(nonce, prefix.length);
  preimage.set(policy, prefix.length + nonce.length);
  const digest = await crypto.subtle.digest("SHA-256", preimage);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function policyApprovalMessage(hash: string): string {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error("invalid hash");
  return `LaunchGuard wallet-signed policy approval\nVersion: 1\nPolicy commitment (SHA-256): ${hash}\nNo transaction or funds moved.`;
}

export async function signPolicyApproval(connection: AttestationWallet, hash: string): Promise<string> {
  const feature = signFeature(connection);
  if (!feature || !supportsPolicyApproval(connection)) throw new Error("unsupported or disconnected");
  const walletAddress = address(connection.account.address);
  const publicKey = new Uint8Array(getAddressEncoder().encode(walletAddress));
  if (!equalBytes(publicKey, connection.account.publicKey)) {
    throw new Error("wallet public key does not match address");
  }
  const isCurrent = () => connection.account.address === walletAddress &&
    equalBytes(connection.account.publicKey, publicKey) && supportsPolicyApproval(connection);
  const expected = new TextEncoder().encode(policyApprovalMessage(hash));
  const result = await feature.signMessage({ account: connection.account, message: expected.slice() });
  if (!isCurrent()) throw new Error("wallet disconnected");
  if (!Array.isArray(result) || result.length !== 1 ||
      !(result[0]?.signedMessage instanceof Uint8Array) || !(result[0]?.signature instanceof Uint8Array) ||
      (result[0].signatureType !== undefined && result[0].signatureType !== "ed25519")) {
    throw new Error("invalid wallet response");
  }
  if (!equalBytes(result[0].signedMessage, expected)) throw new Error("wallet changed message");
  const signature = signatureBytes(new Uint8Array(result[0].signature));
  if (!(await verifySignature(await getPublicKeyFromAddress(walletAddress), signature, expected))) {
    throw new Error("invalid signature");
  }
  if (!isCurrent()) throw new Error("wallet disconnected");
  return getBase58Decoder().decode(signature);
}
