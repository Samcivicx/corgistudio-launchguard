# CorgiStudio LaunchGuard

A new standalone hackathon feature for Solana creators. A mint can sell out while a launch still lacks enough treasury to meet its commitments. LaunchGuard makes those assumptions visible through deterministic solvency stress tests.

## Launch modes

Choose **NFT Collection** or **Token Launch** above the launch inputs. NFT Collection remains the default and preserves the existing mint, sell-through, fee, obligation and reserve calculations. Token Launch uses a separate set of assumptions; the two launch economics are never combined. Each mode's inputs stay in the current browser session when switching modes, and changing modes invalidates the previous agent report.

Token Launch models the public-sale allocation only. For each existing SOL/USD shock and 25%, 50%, 75% or 100% sale-completion row, it calculates:

- Tokens sold = public-sale allocation × sale completion % ÷ 100.
- Gross SOL = tokens sold × sale price in SOL per token.
- Net SOL = gross SOL × (1 − platform fee bps ÷ 10,000).
- Gross treasury USD = net SOL × scenario SOL/USD price.
- Planned liquidity reserve USD = gross treasury USD × (liquidity reserve % ÷ 100).
- Available treasury USD = gross treasury USD − planned liquidity reserve USD.
- Required obligations USD = upfront obligations + monthly operating cost × desired operating-reserve months.
- Surplus or shortfall = available treasury USD − required obligations USD.
- Coverage = available treasury USD ÷ required obligations USD; N/A when obligations are zero.
- Required sale completion = required obligations ÷ (public-sale allocation × sale price × (1 − platform fee bps ÷ 10,000) × scenario SOL/USD price × (1 − liquidity reserve % ÷ 100)) × 100. It is explicitly unavailable when the full-sale available-proceeds denominator is zero or invalid.

Token quantities and intermediate calculations use decimal arithmetic without flooring fractional tokens. Status and verdicts use unrounded values; token quantities and USD are displayed to two decimal places, SOL quantities to at most four decimal places, and required sale completion is rounded up to two decimal places so the displayed threshold is not understated. Token mode's operating-reserve policy is calculated only after the planned liquidity reserve and does not imply a token deployment or swap.

## Live evidence and fixture mode

In NFT Collection mode, enter supply, SOL mint price, expected sell-through, platform fee, upfront obligations, monthly operating cost and reserve months. The local engine compares 25%, 50%, 75% and 100% sell-through against historical SOL shocks when live evidence is available. Select a matrix cell to inspect it. Default launch inputs are illustrative, not recommendations.

The server prefers `COINGECKO_API_KEY` and requests the current SOL/USD price and 400 days of daily SOL/USD history from the [CoinGecko Pro API](https://docs.coingecko.com/reference/endpoint-overview). If Pro is unavailable or rejects the request and `COINGECKO_DEMO_API_KEY` is configured, the server retries both endpoints through the [CoinGecko Demo API](https://docs.coingecko.com/demo/reference/endpoint-overview). If only the Demo key is configured, it is used directly. Demo history is limited to 365 days by CoinGecko, so its request uses `days=365`. Both keys stay server-side; the application does not send upstream error bodies to the browser. The evidence status endpoint returns HTTP 200 for both valid states; callers must check its `status` and `code`, since `unavailable` is not live data. The UI and agent evidence identify the successful source as “CoinGecko Pro API” or “CoinGecko Demo API” and show retrieval and price-update times, the daily history window and attribution.

The service sorts historical observations by timestamp and keeps the latest observation per UTC calendar date. It requires at least 366 consecutive UTC dates from Pro or 365 from Demo, with the latest date no more than three days old. The current SOL/USD price remains the separate spot price. For each pair 30 UTC dates apart, it calculates `(end / start − 1) × 100` using decimal arithmetic. It sorts these overlapping observations and selects the nearest-rank 5th, 25th, 75th and 95th percentiles, rounding shocks to nine decimal places. A 0% baseline is always included. These are historical stress observations, **not predictions or probabilities**. CoinGecko notes historical values can be revised for up to two days.

If live evidence remains unavailable after trying the configured provider(s), or data is stale or history is insufficient, the interface visibly switches to an editable local price fixture and fixed illustrative shocks of -60%, -40%, -20%, 0% and +20%. Those values are not CoinGecko data. Live price evidence expires after ten minutes from CoinGecko's update timestamp; use **Refresh evidence** to retry. Wallet data is optional, read-only context and is excluded from all launch proceeds and solvency calculations. Scenario analysis, not financial advice.

The server coalesces concurrent requests and caches successful evidence in memory for up to five minutes, or until its price expires; failures are cached for 30 seconds. This is per-process only, not a distributed rate limiter. Configure provider-level rate limiting before any public deployment.

## Autonomous solvency agent

**Run solvency agent** performs a synchronous, deterministic workflow: COLLECT validates inputs and records live-source timestamps or fixture quality; STRESS evaluates every evidence shock and its required sell-through; DIAGNOSE prioritizes threshold findings; PLAN calculates a protected reserve; VERIFY independently recomputes the scenario and policy totals, checks finding/verdict consistency, and rejects non-finite or negative reserve outputs. Fixture-only evidence lowers confidence but does not prevent a verdict. `INSUFFICIENT EVIDENCE` is reserved for invalid inputs or calculations that cannot be completed.

The verdict uses baseline solvency and expected sell-through first: either failure is **NOT READY**. A covered baseline is **FRAGILE** when the meaningful downside fails, baseline coverage is below 1.25×, or proposed reserve use exceeds 80% of baseline proceeds; otherwise it is **RESILIENT**. Meaningful downside is live P25 or the explicitly labeled -40% fixture. A live P05 shortfall is separately diagnosed as a historical lower-tail observation, never a prediction.

The proposed protected target is upfront obligations plus monthly cost multiplied by reserve months. Recommended protected USDC is capped at both that target and available baseline net proceeds; the funding gap and remaining SOL are calculated from the same baseline. USDC is treated as a 1:1 USD policy value for display only. Every policy requires creator approval and is labeled **Proposed policy — no funds moved.** Wallet evidence is never used as projected mint revenue or treasury proceeds.

## Optional devnet wallet evidence

The wallet panel is hard-pinned to Solana devnet and uses the Wallet Standard `standard:connect` flow only after an explicit **Connect wallet** action. It reads the connected public address and SOL balance from the official devnet RPC (`https://api.devnet.solana.com`) and shows the retrieval time and devnet Explorer link. The solvency agent records these as separate verified Solana facts only when available; the core analysis works without a wallet, and the balance never changes its projected proceeds, verdict or reserve calculations.

The integration uses `@solana/kit` 8.6.0 with `@wallet-standard/app` and `@wallet-standard/features` 1.1.1. It does not create or retain wallet keys or request seed phrases, private keys or keypairs. It does not persist wallet connections or auto-connect on reload. No public RPC environment variable is needed; the endpoint is fixed to devnet.

## Optional wallet-signed policy approval

After a current agent report, a connected Devnet wallet supporting Wallet Standard `solana:signMessage` can prepare a preview showing the mode, verdict, commitment, wallet and exact message. The wallet is asked to sign only after **Approve and sign policy** is clicked. The app verifies the Ed25519 signature against the connected public address and displays a local receipt with the address, commitment, base58 signature and local timestamp. No transaction is created or sent, no funds move, and no network fee is charged by this approval. It is not on-chain proof, and the timestamp is not signed or independently verified. Message signing is not cluster-specific; the separate wallet evidence remains Devnet-only. Nothing is signed or retried automatically.

The signed UTF-8 message is `LaunchGuard wallet-signed policy approval`, `Version: 1`, `Policy commitment (SHA-256): <hash>`, and `No transaction or funds moved.`, separated by newlines. Wallets that alter the signed message are rejected. The SHA-256 preimage is the UTF-8 bytes of `LaunchGuard:policy-commitment:v1:`, followed by a private, cryptographically random 32-byte nonce, followed by the UTF-8 canonical policy JSON. The JSON uses fixed field ordering: version, mode, verdict and the named reserve-policy fields in `canonicalPolicy`; decimal values are exact strings and unavailable reserve percentages are `null`. The nonce stays in the current browser session and is not included in the message or receipt. Retries for the same preview use the same commitment; input, evidence, wallet, mode or report changes invalidate the preview and discard it. If a wallet prompt is already open, invalidation cannot close or cancel it; its result is ignored. The private nonce resists offline guessing as long as it remains secret; it is not encryption, and the policy commitment cannot later be independently verified without the nonce. The receipt is only held in the current page and disappears on reload or invalidation.


## Method

Calculations use `decimal.js`, not native floating-point arithmetic. Sell-through and price shocks are percentages:

- Minted = floor(supply × sell-through / 100).
- Gross SOL = minted × mint price; net SOL = gross × (1 − fee bps / 10,000).
- Scenario SOL price = live or fixture SOL/USD × (1 + shock / 100).
- Treasury USD = net SOL × scenario SOL price.
- Obligations USD = upfront + monthly cost × reserve months.
- Surplus or shortfall = treasury − obligations.
- Coverage = treasury / obligations; displayed as N/A when obligations are zero.
- Post-upfront runway = max(0, treasury − upfront) / monthly cost; displayed as N/A when monthly cost is zero, whether or not upfront obligations are covered.
- Required sell-through = ceil(obligations / net USD per mint) / supply × 100. Whole mints account for the minted-supply floor. It can exceed 100%; if obligations are positive and net revenue per mint is zero it is not achievable. With zero obligations it is 0%.

Statuses use unrounded values. USD, ratio and historical shock displays round to two decimal places; SOL quantities display at most four decimal places without trailing zeroes. The editable fixture price displays to two decimal places when unfocused and retains its full entered precision while editing and in calculations. Required sell-through rounds **up** to two decimal places so the displayed threshold is not understated. Inputs allow up to 12 integer digits and 9 fractional digits; supply and fee bps must be whole numbers. Supply is limited to 1–1,000,000,000, sell-through to 0–100%, and fees to 0–10,000 bps.

## Local setup

Node.js 20.9 or later is required by Next.js. The project was developed with Node 24.

```powershell
npm ci
npm run dev
```

Open `http://localhost:3000`. To verify:

```powershell
npm test
npm run lint
npm run build
```

No key is required to use fixture mode. For live evidence, copy `.env.example` to `.env.local`, replace the placeholder values for `COINGECKO_API_KEY` and/or `COINGECKO_DEMO_API_KEY`, then restart the server. Pro is preferred when both are configured; Demo is a fallback. Never put either key in a `NEXT_PUBLIC_` variable. Git ignores `.env.local` and other environment files except `.env.example`, as well as common private-key, wallet and keypair filenames. Ignore rules cannot identify every possible secret filename: never commit credentials or key material.
