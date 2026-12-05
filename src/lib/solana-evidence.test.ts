import { describe, expect, it } from "vitest";
import { InvalidBalanceResponseError, parseDevnetBalanceResponse } from "./solana-evidence";

describe("Solana devnet balance response", () => {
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
