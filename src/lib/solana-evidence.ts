import {
  address,
  createSolanaRpc,
  formatDecimalFixedPoint,
  lamports,
  lamportsToSol,
  type Address,
} from "@solana/kit";

export const SOLANA_DEVNET_CHAIN = "solana:devnet";
export const SOLANA_DEVNET_RPC_URL = "https://api.devnet.solana.com";
export const solanaDevnetRpc = createSolanaRpc(SOLANA_DEVNET_RPC_URL);

export type SolanaTreasuryEvidence = Readonly<{
  cluster: "devnet";
  address: Address;
  balanceLamports: string;
  balanceSol: string;
  retrievedAt: string;
  source: "Solana devnet RPC";
}>;

export class InvalidBalanceResponseError extends Error {
  constructor() {
    super("Solana devnet returned an invalid balance response.");
    this.name = "InvalidBalanceResponseError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function parseDevnetBalanceResponse(response: unknown): bigint {
  if (!isRecord(response) || typeof response.value !== "bigint" || response.value < BigInt(0)) {
    throw new InvalidBalanceResponseError();
  }
  return response.value;
}

export async function fetchDevnetBalance(
  accountAddress: Address,
  signal: AbortSignal,
): Promise<bigint> {
  const response: unknown = await solanaDevnetRpc
    .getBalance(accountAddress, { commitment: "confirmed" })
    .send({ abortSignal: signal });
  return parseDevnetBalanceResponse(response);
}

export function parseSolanaAddress(value: string): Address {
  return address(value);
}

export function formatSolBalance(value: bigint): string {
  const formatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 5 });
  return formatDecimalFixedPoint(formatter, lamportsToSol(lamports(value)));
}
