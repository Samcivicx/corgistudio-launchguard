# CorgiStudio LaunchGuard

A new standalone hackathon feature for Solana creators. A mint can sell out while a launch still lacks enough treasury to meet its commitments. LaunchGuard makes those assumptions visible through deterministic solvency stress tests.

## Batch one

Enter supply, SOL mint price, expected sell-through, platform fee, upfront obligations, monthly operating cost, reserve months and a SOL/USD fixture price. The local scenario engine compares 25%, 50%, 75% and 100% sell-through against SOL price shocks of -60%, -40%, -20%, 0% and +20%. Select a matrix cell to inspect it. The default inputs are illustrative, not recommendations.

**Data integration pending — illustrative fixture.** Prices are user-editable local fixtures, not live CoinGecko data. No wallet, onchain data, transaction, account, API key or failure probability is involved. Scenario analysis, not financial advice.

## Method

Calculations use `decimal.js`, not native floating-point arithmetic. Sell-through and price shocks are percentages:

- Minted = floor(supply × sell-through / 100).
- Gross SOL = minted × mint price; net SOL = gross × (1 − fee bps / 10,000).
- Scenario SOL price = fixture SOL/USD × (1 + shock / 100).
- Treasury USD = net SOL × scenario SOL price.
- Obligations USD = upfront + monthly cost × reserve months.
- Surplus or shortfall = treasury − obligations.
- Coverage = treasury / obligations; displayed as N/A when obligations are zero.
- Post-upfront runway = max(0, treasury − upfront) / monthly cost; displayed as N/A when monthly cost is zero, whether or not upfront obligations are covered.
- Required sell-through = ceil(obligations / net USD per mint) / supply × 100. Whole mints account for the minted-supply floor. It can exceed 100%; if obligations are positive and net revenue per mint is zero it is not achievable. With zero obligations it is 0%.

Statuses use unrounded values. USD and ratio displays round to two decimal places (matrix amounts to whole dollars); required sell-through rounds **up** to two decimal places so the displayed threshold is not understated. Inputs allow up to 12 integer digits and 9 fractional digits; supply and fee bps must be whole numbers. Supply is limited to 1–1,000,000,000, sell-through to 0–100%, and fees to 0–10,000 bps.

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

No environment file is required. Git ignores environment files except `.env.example` and common private-key, wallet and keypair filenames. Ignore rules cannot identify every possible secret filename: never place real credentials or key material in the project.
