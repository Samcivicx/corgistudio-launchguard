import { getBase58Decoder } from "@solana/kit";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_INPUTS, DEFAULT_TOKEN_INPUTS } from "./scenario";
import { runSolvencyAgent, runTokenSolvencyAgent } from "./solvency-agent";

const rpc = vi.hoisted(() => ({ sendTransaction: vi.fn(), simulateTransaction: vi.fn(), getLatestBlockhash: vi.fn() }));
vi.mock("./solana-evidence", async (importOriginal) => ({
  ...await importOriginal<typeof import("./solana-evidence")>(),
  solanaDevnetRpc: rpc,
}));
import { canonicalPolicy, hashPolicy, policyApprovalMessage, signPolicyApproval, supportsPolicyApproval } from "./devnet-attestation";

const sign = vi.fn();
const signTransaction = vi.fn();
const signAndSendTransaction = vi.fn();
let keys: CryptoKeyPair;
let account: WalletAccount;
let wallet: Wallet;

beforeEach(async () => {
  vi.clearAllMocks();
  keys = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey));
  account = {
    address: getBase58Decoder().decode(publicKey), publicKey,
    chains: ["solana:devnet"], features: ["solana:signMessage"],
  };
  wallet = {
    version: "1.0.0", name: "Mock wallet", icon: "data:image/svg+xml;base64,PHN2Zy8+",
    chains: ["solana:devnet"], accounts: [account],
    features: {
      "solana:signMessage": { version: "1.1.0", signMessage: sign },
      "solana:signTransaction": { signTransaction },
      "solana:signAndSendTransaction": { signAndSendTransaction },
    },
  };
  sign.mockImplementation(async ({ message }: { message: Uint8Array }) => [{
    signedMessage: message,
    signature: new Uint8Array(await crypto.subtle.sign("Ed25519", keys.privateKey, new Uint8Array(message))),
  }]);
});

describe("Wallet policy approval", () => {
  it("commits deterministically with the same nonce and distinguishes policies and nonces", async () => {
    const nft = runSolvencyAgent(DEFAULT_INPUTS, null);
    const token = runTokenSolvencyAgent(DEFAULT_TOKEN_INPUTS, null);
    if (nft.status !== "complete" || token.status !== "complete") throw new Error("expected valid runs");
    const nonce = new Uint8Array(32).fill(0x5a);
    const hash = await hashPolicy(nft, nonce);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).toBe(await hashPolicy(nft, nonce));
    expect(hash).not.toBe(await hashPolicy(nft, new Uint8Array(32).fill(0xa5)));
    expect(hash).not.toBe(await hashPolicy(token, nonce));
    await expect(hashPolicy(nft, new Uint8Array(16))).rejects.toThrow();
    expect(JSON.parse(canonicalPolicy(nft)).mode).toBe("nft");
    const message = policyApprovalMessage(hash);
    expect(message).not.toContain("5a".repeat(32));
    expect(message).not.toContain(canonicalPolicy(nft));
    expect(message).not.toContain(nft.policy.protectedTargetUsd.toString());
  });

  it("signs exactly the approval message, verifies it and never uses transaction or RPC methods", async () => {
    const hash = "a".repeat(64);
    const signature = await signPolicyApproval({ wallet, account }, hash);
    const message = `LaunchGuard wallet-signed policy approval\nVersion: 1\nPolicy commitment (SHA-256): ${hash}\nNo transaction or funds moved.`;
    expect(sign).toHaveBeenCalledOnce();
    expect(sign.mock.calls[0]).toEqual([{ account, message: new TextEncoder().encode(message) }]);
    expect(signature).toBe(getBase58Decoder().decode((await sign.mock.results[0].value)[0].signature));
    expect(signTransaction).not.toHaveBeenCalled();
    expect(signAndSendTransaction).not.toHaveBeenCalled();
    expect(rpc.sendTransaction).not.toHaveBeenCalled();
    expect(rpc.simulateTransaction).not.toHaveBeenCalled();
    expect(rpc.getLatestBlockhash).not.toHaveBeenCalled();
  });

  it("rejects forged signatures, modified messages and malformed responses", async () => {
    const hash = "a".repeat(64);
    const otherKeys = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
    sign.mockImplementationOnce(async ({ message }: { message: Uint8Array }) => [{
      signedMessage: message,
      signature: new Uint8Array(await crypto.subtle.sign("Ed25519", otherKeys.privateKey, new Uint8Array(message))),
    }]);
    await expect(signPolicyApproval({ wallet, account }, hash)).rejects.toThrow("invalid signature");
    sign.mockImplementationOnce(async ({ message }: { message: Uint8Array }) => {
      const changed = new Uint8Array([...message, 33]);
      return [{ signedMessage: changed, signature: new Uint8Array(await crypto.subtle.sign("Ed25519", keys.privateKey, changed)) }];
    });
    await expect(signPolicyApproval({ wallet, account }, hash)).rejects.toThrow("wallet changed message");
    sign.mockImplementationOnce(async ({ message }: { message: Uint8Array }) => {
      message[0] ^= 1;
      return [{ signedMessage: message, signature: new Uint8Array(await crypto.subtle.sign("Ed25519", keys.privateKey, new Uint8Array(message))) }];
    });
    await expect(signPolicyApproval({ wallet, account }, hash)).rejects.toThrow("wallet changed message");
    sign.mockResolvedValueOnce([{ signedMessage: new Uint8Array(), signature: new Uint8Array(64) }]);
    await expect(signPolicyApproval({ wallet, account }, hash)).rejects.toThrow();
  });

  it("rejects mismatched address, unsupported or disconnected accounts before signing", async () => {
    const invalidKey = { ...account, publicKey: new Uint8Array(32) };
    const badConnection = { account: invalidKey, wallet: { ...wallet, accounts: [invalidKey] } };
    await expect(signPolicyApproval(badConnection, "a".repeat(64))).rejects.toThrow("public key does not match");
    for (const connection of [
      { wallet: { ...wallet, accounts: [] }, account },
      { wallet: { ...wallet, chains: ["solana:mainnet"] }, account },
      { wallet, account: { ...account, features: [] } },
      { wallet: { ...wallet, features: {} }, account },
    ] as const) {
      expect(supportsPolicyApproval(connection)).toBe(false);
      await expect(signPolicyApproval(connection, "a".repeat(64))).rejects.toThrow("unsupported or disconnected");
    }
    expect(sign).not.toHaveBeenCalled();
  });

  it("rejects a signature if the wallet disconnects while approval is pending", async () => {
    const connection = { wallet, account };
    sign.mockImplementationOnce(async ({ message }: { message: Uint8Array }) => {
      const signature = new Uint8Array(await crypto.subtle.sign("Ed25519", keys.privateKey, new Uint8Array(message)));
      Object.defineProperty(connection.wallet, "accounts", { value: [] });
      return [{ signedMessage: message, signature }];
    });
    await expect(signPolicyApproval(connection, "a".repeat(64))).rejects.toThrow("wallet disconnected");
  });
});
