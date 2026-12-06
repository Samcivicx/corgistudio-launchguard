# CorgiStudio LaunchGuard

**[Live demo](https://corgistudio-launchguard.vercel.app/)** · [CoinGecko](https://www.coingecko.com/)

LaunchGuard is a solvency planning workspace for Solana creators. It stress-tests NFT collections or token sales against SOL price changes and launch obligations, then proposes a reserve policy. A sell-out does not necessarily mean a launch can fund its commitments.

LaunchGuard is a new standalone project built from December 5, 2026 onward.

## Product overview

- **NFT Collection:** model supply, mint price, sell-through, fees and operating obligations.
- **Token Launch:** model a public-sale allocation, sale price, fees and planned liquidity reserve separately from NFT economics.
- **Stress matrix:** compare 25%, 50%, 75% and 100% sale completion across historical SOL price shocks or clearly labeled illustrative fixtures.
- **Solvency agent:** a deterministic collect, stress, diagnose, plan and verify workflow produces findings, a verdict and a proposed reserve. It is not an LLM and does not execute the policy.
- **Optional wallet evidence:** connect a compatible Solana Devnet wallet to view its current balance separately from projected launch proceeds. A wallet is not required for analysis.
- **Optional policy approval:** explicitly sign a privacy-protected policy commitment and receive a locally verified receipt. No transaction or funds move.

### Screenshots

**NFT workspace with live CoinGecko evidence**

![NFT workspace with live CoinGecko evidence](docs/screenshots/nft-live-evidence.png)

**Autonomous agent verdict and proposed reserve policy**

![Solvency agent verdict and reserve policy](docs/screenshots/agent-policy.png)

**Token Launch mode and stress matrix**

![Token Launch inputs and sale-completion stress matrix](docs/screenshots/token-stress-matrix.png)

## Local setup

Node.js 20.9 or later is required; the project was developed with Node 24.

```powershell
npm ci
npm run dev
```

Open `http://localhost:3000`. Fixture mode works without an API key.

For live evidence, copy `.env.example` to `.env.local`, configure `COINGECKO_API_KEY` and/or `COINGECKO_DEMO_API_KEY` privately, and restart the server. Pro is preferred when both are configured; Demo is the fallback. The example contains placeholders only. Keep keys server-side, never use a `NEXT_PUBLIC_` variable for them, and do not commit `.env.local`.

## How CoinGecko API is used

The server requests the SOL/USD spot price and daily SOL price history from the CoinGecko Pro API, falling back to the Demo API when configured and Pro is unavailable. It derives historical 30-day price changes and their P05, P25, P75 and P95 stress scenarios; these are historical observations, **not predictions or probabilities**. The UI shows the successful source and timestamps.

If live data is unavailable, stale or insufficient, LaunchGuard clearly labels an editable local price fixture and illustrative shocks. Successful evidence is cached briefly and can be manually refreshed. Cache limits are per process; provider-level rate limiting should be configured for public use.

Market data provided by [CoinGecko](https://www.coingecko.com/). See the [CoinGecko API documentation](https://docs.coingecko.com/).

## How Solana is used

Wallet connection is optional and user-initiated. LaunchGuard uses Wallet Standard and the official Solana Devnet RPC to show a connected public address, read-only SOL balance, retrieval time and Devnet Explorer link. The observed balance is evidence, not future mint or token-sale revenue, and does not change the solvency calculations.

After a current agent report, a compatible connected wallet may explicitly sign a policy commitment. LaunchGuard verifies the signature against the connected public address and shows a local receipt. Message signing is not cluster-specific; wallet balance evidence remains Devnet-only. Approval is not on-chain proof and the receipt timestamp is local and unsigned.

## Architecture

- **Next.js / React UI:** launch inputs, scenarios, agent results and optional wallet interactions.
- **Server-side evidence route:** CoinGecko requests, validation, caching and fixture fallback.
- **Deterministic calculation and agent modules:** decimal-based scenario calculations, findings and reserve policy.
- **Wallet Standard and `@solana/kit`:** optional Devnet balance evidence and local message-signature verification.

For NFTs, minted supply is floored to whole mints; net proceeds reflect fees. Token-sale proceeds also account for the planned liquidity reserve. In both modes, required obligations are upfront costs plus monthly operating cost multiplied by reserve months. Status uses unrounded values, and the UI presents the full methodology.

## Testing

```powershell
npm test
npm run lint -- --max-warnings=0
npx tsc --noEmit
npm run build
npm audit --omit=dev --audit-level=high
git diff --check
```

## Security and privacy

- API keys stay on the server. `.env.local` and Vercel metadata are ignored by Git; `.env.example` is tracked with placeholders only.
- LaunchGuard does not request or retain seed phrases, private keys or wallet keypairs, and does not auto-connect or auto-sign.
- The policy commitment uses a private, per-preview random nonce to resist guessing. The nonce and policy details are not part of the signed message or receipt.
- Input, evidence, wallet, mode or report changes invalidate the preview and receipt. A wallet prompt already open cannot be closed by LaunchGuard; its stale result is ignored.
- The receipt exists only in the current page and disappears on reload or invalidation. It is not a transaction, and no SOL or tokens are transferred.

LaunchGuard is a scenario-planning tool, not financial advice.
