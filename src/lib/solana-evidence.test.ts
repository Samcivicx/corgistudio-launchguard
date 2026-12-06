import { address } from "@solana/kit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchDevnetBalance, InvalidBalanceResponseError, parseDevnetBalanceResponse } from "./solana-evidence";

afterEach(() => vi.unstubAllGlobals());

describe("Solana devnet balance response", () => {
  it("sends RPC requests only to the official devnet endpoint", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(
      JSON.stringify({ jsonrpc: "2.0", id: 1, result: { context: { slot: 1 }, value: 0 } }),
      { status: 200, headers: { "content-type": "application/json" } },
    ));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchDevnetBalance(address("11111111111111111111111111111111"), new AbortController().signal))
      .resolves.toBe(BigInt(0));
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://api.devnet.solana.com");
  });

  it("accepts a zero balance", () => {
    expect(parseDevnetBalanceResponse({ context: { slot: 1 }, value: BigInt(0) })).toBe(BigInt(0));
  });

  it.each([
    null,
    {},
    { value: "500000000" },
    { value: Number.NaN },
    { value: BigInt(-1) },
  ])("rejects malformed or negative RPC balance values", (response) => {
    expect(() => parseDevnetBalanceResponse(response)).toThrow(InvalidBalanceResponseError);
  });
});
