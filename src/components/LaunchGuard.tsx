"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Decimal from "decimal.js";
import {
  calculateScenario, calculateTokenScenario, DEFAULT_INPUTS, DEFAULT_TOKEN_INPUTS,
  formatNumber, formatRequiredPercent, formatShock, formatSignedUsd, formatSol, formatSolLamports, SELL_THROUGHS, validateInputs,
  validateTokenInputs, type LaunchInputs, type TokenLaunchInputs,
} from "../lib/scenario";
import {
  ERROR_MESSAGES, FIXTURE_SCENARIOS, isEvidenceResult, type EvidenceResult,
} from "../lib/market-evidence";
import {
  runSolvencyAgent,
  runTokenSolvencyAgent,
  type SolvencyAgentRun,
  type TokenSolvencyAgentRun,
} from "../lib/solvency-agent";
import type { SolanaTreasuryEvidence } from "../lib/solana-evidence";
import type { AttestationWallet } from "../lib/devnet-attestation";
import DevnetEvidenceClientOnly from "./DevnetEvidenceClientOnly";
import DevnetAttestation from "./DevnetAttestation";
import styles from "./LaunchGuard.module.css";

const nftFields: { key: keyof LaunchInputs; label: string; unit: string; hint?: string }[] = [
  { key: "supply", label: "Collection supply", unit: "NFTs" },
  { key: "mintPrice", label: "Mint price", unit: "SOL" },
  { key: "sellThrough", label: "Expected sell-through", unit: "%" },
  { key: "feeBps", label: "Platform fee", unit: "bps", hint: "250 bps = 2.5%" },
  { key: "upfront", label: "Upfront obligations", unit: "USD" },
  { key: "monthly", label: "Monthly operating cost", unit: "USD" },
  { key: "reserveMonths", label: "Desired reserve", unit: "months" },
  { key: "solPrice", label: "SOL / USD fixture price", unit: "USD" },
];

const tokenFields: { key: keyof TokenLaunchInputs; label: string; unit: string; hint?: string }[] = [
  { key: "publicSaleAllocation", label: "Public-sale allocation", unit: "tokens", hint: "Maximum tokens offered for sale" },
  { key: "salePrice", label: "Sale price", unit: "SOL / token" },
  { key: "expectedSoldPercent", label: "Expected tokens sold", unit: "%" },
  { key: "platformFeeBps", label: "Platform fee", unit: "bps", hint: "250 bps = 2.5%" },
  { key: "liquidityReservePercent", label: "Planned liquidity reserve", unit: "%" },
  { key: "upfront", label: "Upfront obligations", unit: "USD" },
  { key: "monthly", label: "Monthly operating cost", unit: "USD" },
  { key: "reserveMonths", label: "Desired operating reserve", unit: "months" },
  { key: "solPrice", label: "SOL / USD fixture price", unit: "USD" },
];

type LaunchAgentRun = SolvencyAgentRun | TokenSolvencyAgentRun;

function requiredSaleLabel(result: ReturnType<typeof calculateTokenScenario>): string {
  return result.requiredSaleCompletion.status === "available"
    ? formatRequiredPercent(result.requiredSaleCompletion.percentage)
    : "Unavailable";
}

function LaunchField({
  id,
  label,
  unit,
  hint,
  value,
  error,
  inputMode,
  readOnly = false,
  evidenceLabel,
  onChange,
}: {
  id: string;
  label: string;
  unit: string;
  hint?: string;
  value: string;
  error?: string;
  inputMode: "numeric" | "decimal";
  readOnly?: boolean;
  evidenceLabel?: string;
  onChange: (value: string) => void;
}) {
  const [focused, setFocused] = useState(false);
  const displayedValue = id === "solPrice" && !error && (readOnly || !focused)
    ? formatNumber(new Decimal(value))
    : value;
  return (
    <div className={styles.field}>
      <label htmlFor={id}>{readOnly ? "Live SOL / USD price" : label} {hint && <span>{hint}</span>}</label>
      <div className={`${styles.inputWrap} ${error ? styles.inputInvalid : ""}`}>
        <input
          id={id}
          type="text"
          inputMode={inputMode}
          value={displayedValue}
          readOnly={readOnly}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : undefined}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(event) => onChange(event.target.value)}
        />
        <span>{unit}</span>
      </div>
      {error && <small id={`${id}-error`} className={styles.fieldError}>{error}</small>}
      {evidenceLabel && <small className={styles.fixtureInline}>{evidenceLabel}{readOnly ? " · read-only" : ""}</small>}
    </div>
  );
}

export default function LaunchGuard() {
  const [mode, setMode] = useState<"nft" | "token">("nft");
  const [modeRevision, setModeRevision] = useState(0);
  const [inputs, setInputs] = useState<LaunchInputs>(DEFAULT_INPUTS);
  const [tokenInputs, setTokenInputs] = useState<TokenLaunchInputs>(DEFAULT_TOKEN_INPUTS);
  const [evidence, setEvidence] = useState<EvidenceResult | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [shockId, setShockId] = useState("baseline");
  const [storedAgentRun, setStoredAgentRun] = useState<{ signature: string; result: LaunchAgentRun } | null>(null);
  const [showAllFindings, setShowAllFindings] = useState(false);
  const [solanaWalletEvidence, setSolanaWalletEvidence] = useState<SolanaTreasuryEvidence | null>(null);
  const [attestationWallet, setAttestationWallet] = useState<AttestationWallet | null>(null);
  const [walletRevision, setWalletRevision] = useState(0);
  const [runRevision, setRunRevision] = useState(0);
  const [approvalRevision, setApprovalRevision] = useState(0);
  const attestationOperation = useRef<AbortController | null>(null);
  const invalidateAttestation = useCallback(() => {
    attestationOperation.current?.abort();
    setApprovalRevision((revision) => revision + 1);
  }, []);
  const handleWalletConnectionChange = useCallback((value: AttestationWallet | null) => {
    invalidateAttestation();
    setAttestationWallet(value);
    setWalletRevision((revision) => revision + 1);
  }, [invalidateAttestation]);
  const handleWalletEvidenceChange = useCallback((value: SolanaTreasuryEvidence | null) => {
    invalidateAttestation();
    setSolanaWalletEvidence(value);
  }, [invalidateAttestation]);

  const inputSignature = JSON.stringify([
    mode,
    modeRevision,
    mode === "nft" ? inputs : tokenInputs,
    evidence,
    solanaWalletEvidence,
  ]);
  const agentRun = storedAgentRun?.signature === inputSignature ? storedAgentRun.result : null;
  const previousRunInvalidated = storedAgentRun !== null && agentRun === null;

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 12000);
    async function loadEvidence() {
      try {
        const response = await fetch("/api/evidence", { signal: controller.signal, cache: "no-store" });
        const data: unknown = await response.json();
        if (!active) return;
        invalidateAttestation();
        if (!isEvidenceResult(data) || (data.status === "live" && !response.ok)) {
          setEvidence({ status: "unavailable", code: "MALFORMED_DATA" });
          return;
        }
        if (data.status === "live") {
          if (Date.now() - Date.parse(data.priceUpdatedAt) > 600_000 || Date.parse(data.priceUpdatedAt) > Date.now() + 60_000) {
            setEvidence({ status: "unavailable", code: "STALE_DATA" });
            return;
          }
          setInputs((previous) => ({ ...previous, solPrice: data.priceUsd }));
          setShockId("baseline");
        }
        setEvidence(data);
      } catch {
        if (active) {
          invalidateAttestation();
          setEvidence({ status: "unavailable", code: timedOut ? "TIMEOUT" : "UPSTREAM_UNAVAILABLE" });
        }
      } finally {
        clearTimeout(timer);
      }
    }
    void loadEvidence();
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [refresh, invalidateAttestation]);

  useEffect(() => {
    if (evidence?.status !== "live") return;
    const delay = Math.max(0, Date.parse(evidence.priceUpdatedAt) + 600_000 - Date.now());
    const timer = setTimeout(() => {
      invalidateAttestation();
      setInputs((previous) => ({ ...previous, solPrice: DEFAULT_INPUTS.solPrice }));
      setShockId("baseline");
      setEvidence({ status: "unavailable", code: "STALE_DATA" });
    }, delay);
    return () => clearTimeout(timer);
  }, [evidence, invalidateAttestation]);

  const live = evidence?.status === "live";
  const scenarios = live ? evidence.scenarios : FIXTURE_SCENARIOS;
  const selectedScenario = scenarios.find((item) => item.id === shockId) ?? scenarios.find((item) => item.id === "baseline")!;
  const shock = selectedScenario.shock;
  const dataLabel = live ? `Live ${evidence.source} evidence` : evidence === null
    ? "Checking live evidence — illustrative fixture"
    : "Live evidence unavailable — illustrative fixture";
  const statusLabel = live ? "LIVE COINGECKO" : evidence === null ? "CHECKING LIVE DATA" : "FIXTURE / LIVE UNAVAILABLE";
  const nftErrors = validateInputs(inputs);
  const tokenErrors = validateTokenInputs(tokenInputs);
  const errors = mode === "nft" ? nftErrors : tokenErrors;
  const valid = Object.keys(errors).length === 0;
  const effectiveTokenInputs = live ? { ...tokenInputs, solPrice: evidence.priceUsd } : tokenInputs;
  const nftResult = mode === "nft" && valid ? calculateScenario(inputs, shock) : null;
  const tokenResult = mode === "token" && valid
    ? calculateTokenScenario(effectiveTokenInputs, shock)
    : null;
  const selectMode = (nextMode: "nft" | "token") => {
    if (nextMode === mode) return;
    invalidateAttestation();
    setMode(nextMode);
    setModeRevision((revision) => revision + 1);
    setShowAllFindings(false);
  };
  const runAgent = () => {
    invalidateAttestation();
    setRunRevision((revision) => revision + 1);
    setStoredAgentRun({
      signature: inputSignature,
      result: mode === "nft"
        ? runSolvencyAgent(inputs, evidence, { solanaWallet: solanaWalletEvidence ?? undefined })
        : runTokenSolvencyAgent(effectiveTokenInputs, evidence, { solanaWallet: solanaWalletEvidence ?? undefined }),
    });
    setShowAllFindings(false);
  };

  return (
    <div className={styles.app}>
      <header className={styles.topbar}>
        <div className={styles.brand}>
          <span className={styles.brandMark} aria-hidden="true"><span /></span>
          <div><strong>CORGI<span>STUDIO</span></strong><small>CREATOR SYSTEMS</small></div>
          <span className={styles.brandDivider} />
          <span className={styles.productName}>LAUNCHGUARD</span>
        </div>
        <div className={styles.topRight}><span className={styles.liveDot} /> SCENARIO LAB <span className={styles.version}>BATCH 05</span></div>
      </header>

      <main className={styles.main}>
        <section className={styles.hero}>
          <div>
            <div className={styles.eyebrow}><span /> SOLANA CREATOR TOOLKIT <b>/</b> LAUNCH INTELLIGENCE</div>
            <h1>Launch with <em>clarity.</em><br />Prepare for the unexpected.</h1>
            <p className={styles.tagline}>{mode === "nft" ? "Your mint can sell out—and you can still go broke." : "A token sale can succeed—and still leave obligations uncovered."}</p>
            <p className={styles.heroCopy}>{mode === "nft"
              ? "Stress-test your launch treasury against changing sell-through and SOL prices before you commit."
              : "Stress-test token sale completion, fees, liquidity reserves and SOL prices before you commit."}</p>
          </div>
          <div className={styles.heroStamp} aria-hidden="true">
            <div className={styles.stampInner}><span>LG</span><small>SCENARIO<br />INTELLIGENCE</small></div>
          </div>
        </section>

        <div className={styles.workspaceHeading}>
          <div><span className={styles.sectionNumber}>01 / WORKSPACE</span><h2>Model your launch</h2></div>
          <span className={styles.localBadge}><span /> {statusLabel}</span>
        </div>

        <section className={`${styles.panel} ${styles.marketPanel}`} aria-label="Market evidence status" aria-live="polite">
          <div>
            <strong>{dataLabel}</strong>
            {live ? (
              <p>Live SOL/USD: ${formatNumber(new Decimal(evidence.priceUsd))} · Retrieved {evidence.retrievedAt} · Price updated {evidence.priceUpdatedAt}</p>
            ) : (
              <p>{evidence === null ? "Fetching market evidence; the price and stress scenarios below are local fixtures." : ERROR_MESSAGES[evidence.code]}</p>
            )}
            {live && <p>Historical daily window: {evidence.observationStart.slice(0, 10)} to {evidence.observationEnd.slice(0, 10)} UTC · {evidence.dailyPoints} daily prices · {evidence.observationCount} rolling observations</p>}
            {!live && <p>Using editable fixture price and fixed illustrative shocks, not CoinGecko data.</p>}
            <a href="https://www.coingecko.com/en/coins/solana" target="_blank" rel="noreferrer">{live ? `Data provided by ${evidence.source} ↗` : "CoinGecko API information ↗"}</a>
          </div>
          <button type="button" onClick={() => {
            invalidateAttestation();
            setInputs((previous) => ({ ...previous, solPrice: DEFAULT_INPUTS.solPrice }));
            setShockId("baseline");
            setEvidence(null);
            setRefresh((previous) => previous + 1);
          }}>Refresh evidence</button>
        </section>

        <div className={styles.workspace}>
          <section className={`${styles.panel} ${styles.inputPanel}`} aria-labelledby="inputs-heading">
            <div className={styles.panelHeading}>
              <div><span className={styles.panelIndex}>01</span><h3 id="inputs-heading">Launch inputs</h3></div>
              <span className={styles.panelNote}>EDITABLE</span>
            </div>
            <p className={styles.muted}>Set your assumptions. Results update as you edit.</p>
            <fieldset className={styles.modeSelector}>
              <legend>NFT Collection / Token Launch</legend>
              <label>
                <input
                  type="radio"
                  name="launch-mode"
                  value="nft"
                  checked={mode === "nft"}
                  onChange={() => selectMode("nft")}
                />
                <span>NFT Collection</span>
              </label>
              <label>
                <input
                  type="radio"
                  name="launch-mode"
                  value="token"
                  checked={mode === "token"}
                  onChange={() => selectMode("token")}
                />
                <span>Token Launch</span>
              </label>
            </fieldset>
            <form noValidate onSubmit={(event) => event.preventDefault()} className={styles.form}>
              {mode === "nft"
                ? nftFields.map((field) => (
                    <LaunchField
                      key={field.key}
                      id={field.key}
                      label={field.label}
                      unit={field.unit}
                      hint={field.hint}
                      value={inputs[field.key]}
                      error={nftErrors[field.key]}
                      inputMode={field.key === "supply" || field.key === "feeBps" ? "numeric" : "decimal"}
                      readOnly={field.key === "solPrice" && live}
                      evidenceLabel={field.key === "solPrice" ? dataLabel : undefined}
                      onChange={(value) => { invalidateAttestation(); setInputs((previous) => ({ ...previous, [field.key]: value })); }}
                    />
                  ))
                : tokenFields.map((field) => (
                    <LaunchField
                      key={field.key}
                      id={field.key}
                      label={field.label}
                      unit={field.unit}
                      hint={field.hint}
                      value={field.key === "solPrice" && live ? evidence.priceUsd : tokenInputs[field.key]}
                      error={tokenErrors[field.key]}
                      inputMode={field.key === "platformFeeBps" ? "numeric" : "decimal"}
                      readOnly={field.key === "solPrice" && live}
                      evidenceLabel={field.key === "solPrice" ? dataLabel : undefined}
                      onChange={(value) => { invalidateAttestation(); setTokenInputs((previous) => ({ ...previous, [field.key]: value })); }}
                    />
                  ))}
            </form>
            <div className={styles.inputFooter}><span>◇</span> Assumptions stay in this browser session.</div>
          </section>

          <section className={`${styles.panel} ${styles.resultPanel}`} aria-labelledby="result-heading">
            <div className={styles.panelHeading}>
              <div><span className={styles.panelIndex}>02</span><h3 id="result-heading">Selected scenario</h3></div>
              <span className={styles.panelNote}>LOCAL CALCULATION</span>
            </div>
            <p className={styles.muted}>Your launch picture under the selected assumptions.</p>
            <div className={styles.shockSelector} role="group" aria-label="SOL price shock">
              <span>SOL PRICE CHANGE</span>
              <div>{scenarios.map((item) => (
                <button key={item.id} type="button" aria-label={`${item.label}: ${formatShock(item.shock)}`} aria-pressed={selectedScenario.id === item.id} className={selectedScenario.id === item.id ? styles.activeShock : ""} onClick={() => setShockId(item.id)}>{live && item.id !== "baseline" ? `${item.label.split(" · ")[1]} ` : ""}{formatShock(item.shock)}</button>
              ))}</div>
            </div>
            <div className={styles.resultBody} aria-live="polite">
              {nftResult ? (
                <>
                  <div className={styles.resultTopline}>
                    <span className={nftResult.surplusUsd.gte(0) ? styles.solventBadge : styles.shortfallBadge}><span /> {nftResult.surplusUsd.gte(0) ? "OBLIGATIONS COVERED" : "FUNDING SHORTFALL"}</span>
                    <span>{inputs.sellThrough}% SOLD / {formatShock(shock)} SOL · {selectedScenario.label}</span>
                  </div>
                  <div className={styles.resultLabel}>{nftResult.surplusUsd.gte(0) ? "Projected surplus" : "Projected shortfall"}</div>
                  <div className={`${styles.bigNumber} ${nftResult.surplusUsd.isNegative() ? styles.negative : ""}`}>
                    {formatSignedUsd(nftResult.surplusUsd)}
                  </div>
                  <p className={styles.resultExplanation}>Treasury value after platform fees, less upfront obligations and your desired operating reserve.</p>
                  <div className={styles.metricGrid}>
                    <div><span>SCENARIO TREASURY</span><strong>${formatNumber(nftResult.treasuryUsd)}</strong><small>Net proceeds valued in USD</small></div>
                    <div><span>REQUIRED OBLIGATIONS</span><strong>${formatNumber(nftResult.obligationsUsd)}</strong><small>Upfront + operating reserve</small></div>
                    <div><span>COVERAGE RATIO</span><strong>{nftResult.coverage ? `${formatNumber(nftResult.coverage)}×` : "N/A"}</strong><small>{nftResult.coverage ? "Treasury / obligations" : "No obligations to cover"}</small></div>
                    <div><span>POST-UPFRONT RUNWAY</span><strong>{nftResult.runwayMonths ? `${formatNumber(nftResult.runwayMonths)} mo` : "N/A"}</strong><small>{nftResult.runwayMonths ? "At stated monthly cost" : "No monthly cost"}</small></div>
                  </div>
                  <div className={styles.resultBottom}>
                    <div><span>REQUIRED SELL-THROUGH</span><strong>{nftResult.requiredSellThrough === null ? "Not achievable" : formatRequiredPercent(nftResult.requiredSellThrough)}</strong></div>
                    <p>{nftResult.requiredMints === null ? "No revenue per mint at this price." : `${formatNumber(nftResult.requiredMints, 0)} whole mints needed${nftResult.requiredMints.gt(inputs.supply) ? " — exceeds supply" : ""}.`}</p>
                  </div>
                  <div className={styles.fixtureStrip}>{dataLabel} <span>•</span> Scenario SOL price: ${formatNumber(nftResult.scenarioPrice)} USD</div>
                </>
              ) : tokenResult ? (
                <>
                  <div className={styles.resultTopline}>
                    <span className={tokenResult.surplusUsd.gte(0) ? styles.solventBadge : styles.shortfallBadge}><span /> {tokenResult.surplusUsd.gte(0) ? "OBLIGATIONS COVERED" : "FUNDING SHORTFALL"}</span>
                    <span>{tokenInputs.expectedSoldPercent}% SALE COMPLETION / {formatShock(shock)} SOL · {selectedScenario.label}</span>
                  </div>
                  <div className={styles.resultLabel}>{tokenResult.surplusUsd.gte(0) ? "Projected surplus after liquidity reserve" : "Projected shortfall after liquidity reserve"}</div>
                  <div className={`${styles.bigNumber} ${tokenResult.surplusUsd.isNegative() ? styles.negative : ""}`}>
                    {formatSignedUsd(tokenResult.surplusUsd)}
                  </div>
                  <p className={styles.resultExplanation}>Available treasury after platform fees and the planned liquidity reserve, less upfront obligations and the desired operating reserve.</p>
                  <div className={styles.metricGrid}>
                    <div><span>TOKENS SOLD</span><strong>{formatNumber(tokenResult.tokensSold)}</strong><small>Of {tokenInputs.publicSaleAllocation} offered for sale</small></div>
                    <div><span>GROSS / NET SOL</span><strong>{formatSol(tokenResult.grossSol)} / {formatSol(tokenResult.netSol)}</strong><small>After the {tokenInputs.platformFeeBps} bps platform fee</small></div>
                    <div><span>TREASURY BEFORE LIQUIDITY</span><strong>${formatNumber(tokenResult.grossTreasuryUsd)}</strong><small>Net SOL × scenario SOL/USD</small></div>
                    <div><span>PLANNED LIQUIDITY RESERVE</span><strong>${formatNumber(tokenResult.liquidityReserveUsd)}</strong><small>{tokenInputs.liquidityReservePercent}% of treasury before liquidity</small></div>
                    <div><span>AVAILABLE TREASURY</span><strong>${formatNumber(tokenResult.availableTreasuryUsd)}</strong><small>After planned liquidity reserve</small></div>
                    <div><span>REQUIRED OBLIGATIONS</span><strong>${formatNumber(tokenResult.obligationsUsd)}</strong><small>Upfront + operating reserve</small></div>
                    <div><span>COVERAGE RATIO</span><strong>{tokenResult.coverage ? `${formatNumber(tokenResult.coverage)}×` : "N/A"}</strong><small>{tokenResult.coverage ? "Available treasury / obligations" : "No obligations to cover"}</small></div>
                    <div><span>POST-UPFRONT RUNWAY</span><strong>{tokenResult.runwayMonths ? `${formatNumber(tokenResult.runwayMonths)} mo` : "N/A"}</strong><small>{tokenResult.runwayMonths ? "At stated monthly cost" : "No monthly cost"}</small></div>
                  </div>
                  <div className={styles.resultBottom}>
                    <div><span>REQUIRED SALE COMPLETION</span><strong>{requiredSaleLabel(tokenResult)}</strong></div>
                    <p>{tokenResult.requiredSaleCompletion.status === "unavailable"
                      ? `Unavailable: ${tokenResult.requiredSaleCompletion.reason === "zero-denominator" ? "no available proceeds at 100% sale completion." : "the proceeds denominator is invalid."}`
                      : `Tokens needed to meet obligations at this SOL shock, fee and liquidity plan.`}</p>
                  </div>
                  <div className={styles.fixtureStrip}>{dataLabel} <span>•</span> Scenario SOL price: ${formatNumber(tokenResult.scenarioPrice)} USD</div>
                </>
              ) : (
                <div className={styles.emptyState}><strong>Check your inputs</strong><p>Enter valid values in every field to calculate the scenario.</p></div>
              )}
            </div>
          </section>
        </div>

        <DevnetEvidenceClientOnly onWalletEvidenceChange={handleWalletEvidenceChange} onWalletConnectionChange={handleWalletConnectionChange} />

        <section className={`${styles.panel} ${styles.agentPanel}`} aria-labelledby="agent-heading">
          <div className={styles.agentHeader}>
            <div>
              <span className={styles.sectionNumber}>03 / AUTONOMOUS SOLVENCY POLICY</span>
              <h2 id="agent-heading">LaunchGuard solvency agent</h2>
              <p>Deterministic evidence collection, stress testing, diagnosis and reserve planning. No LLM or funds movement.</p>
            </div>
            <button type="button" className={styles.runAgent} onClick={runAgent}>Run solvency agent</button>
          </div>
          {previousRunInvalidated && <p className={styles.invalidatedNotice} role="status">Inputs, launch mode or market evidence changed. Run the agent again to refresh its findings and policy.</p>}
          {agentRun ? (
            <>
              <ol className={styles.workflow} aria-label="Solvency agent workflow">
                {agentRun.workflow.map((step, index) => (
                  <li className={`${styles.workflowStep} ${styles[`workflow${step.status}`]}`} key={step.id}>
                    <span className={styles.workflowIndex}>{String(index + 1).padStart(2, "0")}</span>
                    <strong>{step.id.toUpperCase()}</strong>
                    <span className={styles.workflowStatus}>{step.status === "complete" ? "Complete" : step.status === "blocked" ? "Blocked" : "Not run"}</span>
                    <p>{agentRun.evidence.solanaWallet
                      ? step.detail.replace(`${agentRun.evidence.solanaWallet.balanceSol} SOL`, `${formatSolLamports(agentRun.evidence.solanaWallet.balanceLamports)} SOL`)
                      : step.detail}</p>
                  </li>
                ))}
              </ol>
              <section className={`${styles.verdictCard} ${styles[`verdict${agentRun.verdict.replaceAll(" ", "")}`]}`} aria-label="Solvency agent verdict" aria-live="polite">
                <div>
                  <span className={styles.panelNote}>AGENT VERDICT</span>
                  <h3>{agentRun.verdict}</h3>
                  <p>{agentRun.status === "complete" ? agentRun.summary : agentRun.error}</p>
                </div>
                <div className={styles.confidence}>
                  <span>CONFIDENCE</span>
                  <strong>{agentRun.confidence === "high" ? "HIGH · LIVE EVIDENCE" : "LIMITED · FIXTURE OR UNAVAILABLE EVIDENCE"}</strong>
                </div>
              </section>
              {agentRun.status === "complete" ? (
                <>
                  <div className={styles.agentFindings}>
                    <div className={styles.agentSubheading}>
                      <div><span className={styles.panelNote}>DIAGNOSE · PRIORITIZED FINDINGS</span><h3>Prioritized findings</h3></div>
                      <span>{agentRun.findings.length} total</span>
                    </div>
                    {agentRun.findings.length > 0 ? (
                      <>
                        <ul className={styles.findingList} id="agent-findings-list">
                          {(showAllFindings ? agentRun.findings : agentRun.findings.slice(0, 3)).map((finding) => (
                            <li className={styles.finding} key={finding.id}>
                              <div className={styles.findingHeading}>
                                <span className={`${styles.severity} ${styles[`severity${finding.severity}`]}`}>{finding.severity}</span>
                                <h4>{finding.title}</h4>
                              </div>
                              <span className={styles.findingKind}>{finding.kind}</span>
                              <p>{scenarios.reduce((text, item) => text.replaceAll(`(${item.shock}%)`, `(${formatShock(item.shock)})`), finding.evidence)}</p>
                              <p className={styles.calculationRef}><strong>Calculation:</strong> {finding.calculation}</p>
                              <a href={`#${finding.reference}`}>Inspect evidence or formula</a>
                            </li>
                          ))}
                        </ul>
                        {agentRun.findings.length > 3 && (
                          <button
                            type="button"
                            className={styles.findingsToggle}
                            aria-expanded={showAllFindings}
                            aria-controls="agent-findings-list"
                            onClick={() => setShowAllFindings((visible) => !visible)}
                          >
                            {showAllFindings ? "Show fewer findings" : `Show ${agentRun.findings.length - 3} more findings`}
                          </button>
                        )}
                      </>
                    ) : <p className={styles.noFindings}>No policy threshold findings were triggered.</p>}
                  </div>

                  <div className={styles.agentSubheading} id="agent-stress-table">
                    <div><span className={styles.panelNote}>STRESS · ALL EVIDENCE SCENARIOS</span><h3>Scenario audit</h3></div>
                    <span>{"mode" in agentRun
                      ? `Expected token sale completion: ${tokenInputs.expectedSoldPercent}%`
                      : `Expected sell-through: ${inputs.sellThrough}%`}</span>
                  </div>
                  <div className={styles.tableScroll}>
                    {"mode" in agentRun ? (
                      <table className={styles.agentTable}>
                        <thead><tr><th scope="col">Scenario</th><th scope="col">Role / shock</th><th scope="col">Available treasury</th><th scope="col">Required sale completion</th><th scope="col">Surplus / shortfall</th><th scope="col">Status</th></tr></thead>
                        <tbody>{agentRun.scenarios.map((scenario) => (
                          <tr key={scenario.id}>
                            <th scope="row">{scenario.label}</th>
                            <td>{scenario.role} · {formatShock(scenario.shock)}</td>
                            <td>${formatNumber(scenario.result.availableTreasuryUsd)}</td>
                            <td>{requiredSaleLabel(scenario.result)}</td>
                            <td>{formatSignedUsd(scenario.result.surplusUsd)}</td>
                            <td>{scenario.result.surplusUsd.isNegative() ? "Shortfall" : "Covered"}</td>
                          </tr>
                        ))}</tbody>
                      </table>
                    ) : (
                      <table className={styles.agentTable}>
                        <thead><tr><th scope="col">Scenario</th><th scope="col">Role / shock</th><th scope="col">Net proceeds</th><th scope="col">Required sell-through</th><th scope="col">Surplus / shortfall</th><th scope="col">Status</th></tr></thead>
                        <tbody>{agentRun.scenarios.map((scenario) => (
                          <tr key={scenario.id}>
                            <th scope="row">{scenario.label}</th>
                            <td>{scenario.role} · {formatShock(scenario.shock)}</td>
                            <td>${formatNumber(scenario.result.treasuryUsd)}</td>
                            <td>{scenario.result.requiredSellThrough === null ? "Not achievable" : formatRequiredPercent(scenario.result.requiredSellThrough)}</td>
                            <td>{formatSignedUsd(scenario.result.surplusUsd)}</td>
                            <td>{scenario.result.surplusUsd.isNegative() ? "Shortfall" : "Covered"}</td>
                          </tr>
                        ))}</tbody>
                      </table>
                    )}
                  </div>

                  <section className={styles.policyPanel} id="agent-policy" aria-labelledby="agent-policy-heading">
                    <div className={styles.agentSubheading}>
                      <div><span className={styles.panelNote}>PROPOSED ACTION · CREATOR APPROVAL REQUIRED</span><h3 id="agent-policy-heading">{"mode" in agentRun ? "Token operating reserve policy" : "Creator reserve policy"}</h3></div>
                    </div>
                    <p className={styles.policyPromise}>Proposed policy — no funds moved.</p>
                    <p className={styles.policyFormula}>Protected target = ${formatNumber(agentRun.policy.upfrontUsd)} upfront + (${formatNumber(agentRun.policy.monthlyUsd)} monthly × {formatNumber(agentRun.policy.reserveMonths)} months) = <strong>${formatNumber(agentRun.policy.protectedTargetUsd)}</strong>.</p>
                    {"mode" in agentRun ? (
                      <>
                        <p className={styles.policyFoot}>The planned liquidity reserve is deducted before the operating reserve is assessed. This USD policy is analytical only; no conversion or transaction is assumed.</p>
                        <dl className={styles.policyGrid}>
                          <div><dt>Baseline treasury before liquidity</dt><dd>${formatNumber(agentRun.policy.baselineGrossTreasuryUsd)}</dd></div>
                          <div><dt>Planned liquidity reserve ({tokenInputs.liquidityReservePercent}%)</dt><dd>${formatNumber(agentRun.policy.plannedLiquidityReserveUsd)}</dd></div>
                          <div><dt>Available treasury after liquidity reserve</dt><dd>${formatNumber(agentRun.policy.availableTreasuryUsd)}</dd></div>
                          <div><dt>Recommended operating reserve</dt><dd>${formatNumber(agentRun.policy.proposedProtectedReserveUsd)}</dd></div>
                          <div><dt>Funding gap</dt><dd>${formatNumber(agentRun.policy.fundingGapUsd)}</dd></div>
                          <div><dt>Operating reserve share of available treasury</dt><dd>{agentRun.policy.reservePercentage === null ? "N/A — no available treasury" : `${formatNumber(agentRun.policy.reservePercentage)}%`}</dd></div>
                        </dl>
                        <p className={styles.policyFoot}>The operating reserve is capped at available treasury after the planned liquidity reserve and at the protected target. Creator review is required; the calculation executes no token action, swap or transaction.</p>
                      </>
                    ) : (
                      <>
                        <p className={styles.policyFoot}>USDC is shown at a 1:1 USD policy value; no market conversion or transaction is assumed.</p>
                        <dl className={styles.policyGrid}>
                          <div><dt>Available baseline net proceeds at {inputs.sellThrough}% expected sell-through</dt><dd>${formatNumber(agentRun.policy.baselineNetProceedsUsd)}</dd></div>
                          <div><dt>Recommended protected USDC</dt><dd>${formatNumber(agentRun.policy.proposedProtectedUsdcUsd)}</dd></div>
                          <div><dt>Funding gap</dt><dd>${formatNumber(agentRun.policy.fundingGapUsd)}</dd></div>
                          <div><dt>Reserve share of baseline proceeds</dt><dd>{agentRun.policy.reservePercentage === null ? "N/A — no available proceeds" : `${formatNumber(agentRun.policy.reservePercentage)}%`}</dd></div>
                          <div><dt>Net SOL before protection</dt><dd>{formatSol(agentRun.policy.netSolBeforeProtection)} SOL</dd></div>
                          <div><dt>SOL represented by proposed reserve</dt><dd>{formatSol(agentRun.policy.protectedSol)} SOL</dd></div>
                          <div><dt>Remaining SOL after proposed protection</dt><dd>{formatSol(agentRun.policy.remainingSol)} SOL</dd></div>
                          <div><dt>Remaining value at baseline price</dt><dd>${formatNumber(agentRun.policy.remainingValueUsd)}</dd></div>
                        </dl>
                        <p className={styles.policyFoot}>The proposed USDC protection is capped at available baseline proceeds and the protected target. Creator approval is required; the calculation executes no swap or transaction.</p>
                      </>
                    )}
                    <DevnetAttestation key={`${runRevision}-${walletRevision}-${approvalRevision}`} run={agentRun} connection={attestationWallet} operationRef={attestationOperation} />
                  </section>
                  <details className={styles.whyVerdict}>
                    <summary>Why this verdict?</summary>
                    <p>{"mode" in agentRun
                      ? "Decision rule: baseline shortfall or expected sale completion below break-even → NOT READY; otherwise a failed meaningful downside, baseline coverage below 1.25×, or operating-reserve share above 80% → FRAGILE; otherwise → RESILIENT."
                      : "Decision rule: baseline shortfall or expected sell-through below break-even → NOT READY; otherwise a failed meaningful downside, baseline coverage below 1.25×, or reserve share above 80% → FRAGILE; otherwise → RESILIENT."}</p>
                    <p>Verification: {agentRun.checks.filter(({ passed }) => passed).length} independent checks passed. Findings are tied to the scenario audit or reserve-policy formulas above.</p>
                    <a href="#agent-evidence">Review source quality and timestamps</a>
                  </details>
                </>
              ) : (
                <p className={styles.agentFailure} role="alert">{agentRun.error}</p>
              )}
              <section className={styles.agentEvidence} id="agent-evidence" aria-label="Agent evidence source">
                <span className={styles.panelNote}>COLLECT · EVIDENCE SOURCE</span>
                <p><strong>{agentRun.evidence.quality === "live" ? "Verified live fact" : agentRun.evidence.quality === "fixture" ? "Fixture-only evidence" : "Live evidence unavailable"}</strong> · {agentRun.evidence.source}</p>
                <p>Collected {agentRun.evidence.collectedAt}{agentRun.evidence.priceUpdatedAt ? ` · Price updated ${agentRun.evidence.priceUpdatedAt}` : ""}{agentRun.evidence.retrievedAt ? ` · Retrieved ${agentRun.evidence.retrievedAt}` : ""}</p>
                {agentRun.evidence.observationStart && agentRun.evidence.observationEnd && <p>Historical window: {agentRun.evidence.observationStart.slice(0, 10)} to {agentRun.evidence.observationEnd.slice(0, 10)} UTC.</p>}
                {agentRun.evidence.code && <p>{ERROR_MESSAGES[agentRun.evidence.code]}</p>}
                {agentRun.evidence.solanaWallet && (
                  <>
                    <p><strong>Verified Solana devnet facts</strong> · {agentRun.evidence.solanaWallet.address}</p>
                    <p>Read-only observed balance: {formatSolLamports(agentRun.evidence.solanaWallet.balanceLamports)} SOL ({agentRun.evidence.solanaWallet.balanceLamports} lamports) · Retrieved {agentRun.evidence.solanaWallet.retrievedAt}.</p>
                    <p>Balance source: {agentRun.evidence.solanaWallet.source}.</p>
                    <p>This current devnet wallet balance is separate from projected launch proceeds and is not future mint revenue.</p>
                  </>
                )}
                <p className={styles.evidenceDisclaimer}>Fixture prices and shocks are illustrative, never CoinGecko facts. Live evidence is a provider fact; verdicts and findings are deterministic inferences; the reserve is a proposed action.</p>
              </section>
            </>
          ) : (
            <p className={styles.agentIntro}>{previousRunInvalidated ? "The previous report is invalidated." : "Run the agent to validate inputs, evaluate every evidence scenario, diagnose solvency and verify a proposed reserve policy."}</p>
          )}
        </section>

        <section className={`${styles.panel} ${styles.matrixPanel}`} aria-labelledby="matrix-heading">
          <div className={styles.matrixHeading}>
            <div><span className={styles.sectionNumber}>04 / STRESS MATRIX</span><h2 id="matrix-heading">Explore the outcomes</h2><p>Each cell compares the scenario treasury with your obligations. Select a cell to inspect it above.</p></div>
            <div className={styles.legend}><span><i className={styles.legendSolvent} /> Covered</span><span><i className={styles.legendShortfall} /> Shortfall</span></div>
          </div>
          <div className={styles.matrixFixture}>{dataLabel} <span> / </span> SOL PRICE CHANGE</div>
          {valid ? (
            <div className={styles.tableScroll}>
              {mode === "nft" ? (
                <table className={styles.matrix}>
                  <thead><tr><th scope="col">SELL-THROUGH<br /><small>VS. SOL PRICE</small></th>{scenarios.map((item) => {
                    const scenario = calculateScenario(inputs, item.shock);
                    return <th scope="col" key={item.id}><strong>{formatShock(item.shock)}</strong><small>{item.label}</small><small>${formatNumber(scenario.scenarioPrice)} / SOL</small><small>Required: {scenario.requiredSellThrough === null ? "N/A" : formatRequiredPercent(scenario.requiredSellThrough)}</small></th>;
                  })}</tr></thead>
                  <tbody>{SELL_THROUGHS.map((sell) => <tr key={sell}>
                    <th scope="row"><strong>{sell}%</strong><small>SELL-THROUGH</small></th>
                    {scenarios.map((item) => {
                      const scenario = calculateScenario(inputs, item.shock, sell);
                      const covered = scenario.surplusUsd.gte(0);
                      const selected = item.id === selectedScenario.id && inputs.sellThrough === sell;
                      return <td key={item.id}><button type="button" aria-label={`Select ${sell}% sell-through and ${formatShock(item.shock)} SOL price: ${covered ? "covered" : "shortfall"}`} aria-pressed={selected} className={`${styles.matrixCell} ${covered ? styles.matrixCovered : styles.matrixShort} ${selected ? styles.matrixSelected : ""}`} onClick={() => { invalidateAttestation(); setInputs((previous) => ({ ...previous, sellThrough: sell })); setShockId(item.id); }}>
                        <span>{covered ? "COVERED" : "SHORTFALL"}</span><strong>{formatSignedUsd(scenario.surplusUsd)}</strong>
                      </button></td>;
                    })}
                  </tr>)}</tbody>
                </table>
              ) : (
                <table className={styles.matrix}>
                  <thead><tr><th scope="col">SALE COMPLETION<br /><small>VS. SOL PRICE</small></th>{scenarios.map((item) => {
                    const scenario = calculateTokenScenario(effectiveTokenInputs, item.shock, "100");
                    return <th scope="col" key={item.id}><strong>{formatShock(item.shock)}</strong><small>{item.label}</small><small>${formatNumber(scenario.scenarioPrice)} / SOL</small><small>Required: {requiredSaleLabel(scenario)}</small></th>;
                  })}</tr></thead>
                  <tbody>{SELL_THROUGHS.map((completion) => <tr key={completion}>
                    <th scope="row"><strong>{completion}%</strong><small>SALE COMPLETION</small></th>
                    {scenarios.map((item) => {
                      const scenario = calculateTokenScenario(effectiveTokenInputs, item.shock, completion);
                      const covered = scenario.surplusUsd.gte(0);
                      const selected = item.id === selectedScenario.id && tokenInputs.expectedSoldPercent === completion;
                      return <td key={item.id}><button type="button" aria-label={`Select ${completion}% token sale completion and ${formatShock(item.shock)} SOL price: ${covered ? "covered" : "shortfall"}`} aria-pressed={selected} className={`${styles.matrixCell} ${covered ? styles.matrixCovered : styles.matrixShort} ${selected ? styles.matrixSelected : ""}`} onClick={() => { invalidateAttestation(); setTokenInputs((previous) => ({ ...previous, expectedSoldPercent: completion })); setShockId(item.id); }}>
                        <span>{covered ? "COVERED" : "SHORTFALL"}</span><strong>{formatSignedUsd(scenario.surplusUsd)}</strong>
                      </button></td>;
                    })}
                  </tr>)}</tbody>
                </table>
              )}
            </div>
          ) : <p className={styles.matrixEmpty}>Complete all launch inputs to see the matrix.</p>}
          <p className={styles.matrixFoot}>{mode === "nft"
            ? "Scroll horizontally to see the full matrix on narrower screens. Required sell-through uses whole mints and may exceed 100%. Values shown are rounded for display; status uses unrounded values."
            : "Scroll horizontally to see the full matrix on narrower screens. Required sale completion uses the full public-sale allocation and may exceed 100%; it is unavailable when full-sale available proceeds are zero. Values shown are rounded for display; status uses unrounded values."}</p>
        </section>

        <section className={`${styles.panel} ${styles.evidence}`} aria-labelledby="evidence-heading">
          <div><span className={styles.sectionNumber}>05 / METHODOLOGY</span><h2 id="evidence-heading">The math behind the model</h2><p>Transparent inputs. Deterministic outputs. No probability of failure is estimated.</p><div className={styles.evidenceFixture}>{dataLabel}<small>{live ? "Historical stress observations, not predictions or probabilities. For each pair of daily prices exactly 30 days apart, calculate (end / start − 1) × 100. Sort the changes and select nearest-rank P05, P25, P75 and P95; baseline is 0%. Percentile shocks are calculated to nine decimal places and displayed to two." : "These fixed illustrative shocks and the editable fixture price are not historical CoinGecko data."}</small><ul>{scenarios.map((item) => <li key={item.id}>{item.label}: {formatShock(item.shock)}{live && item.id !== "baseline" ? " · nearest-rank 30-day change" : item.id === "baseline" ? " · unchanged price" : " · fixed fixture"}</li>)}</ul></div></div>
          <div className={styles.formulas}>
            {mode === "nft" ? (
              <>
                <div><span>01</span><p><strong>Minted supply</strong> floor(collection supply × sell-through % ÷ 100)</p></div>
                <div><span>02</span><p><strong>Gross / net proceeds</strong> minted × mint price; gross × (1 − fee bps ÷ 10,000)</p></div>
                <div><span>03</span><p><strong>Scenario treasury</strong> net SOL × current or fixture SOL price × (1 + price shock % ÷ 100)</p></div>
                <div><span>04</span><p><strong>Required obligations</strong> upfront USD + monthly USD × reserve months</p></div>
                <div><span>05</span><p><strong>Surplus / shortfall</strong> scenario treasury − required obligations</p></div>
                <div><span>06</span><p><strong>Coverage ratio</strong> scenario treasury ÷ required obligations; N/A when obligations are zero</p></div>
                <div><span>07</span><p><strong>Post-upfront runway</strong> max(0, treasury − upfront) ÷ monthly cost; N/A when monthly cost is zero</p></div>
                <div><span>08</span><p><strong>Required sell-through</strong> ceil(obligations ÷ net USD per mint) ÷ supply × 100; not achievable if revenue per mint is zero and obligations are positive</p></div>
              </>
            ) : (
              <>
                <div><span>01</span><p><strong>Tokens sold</strong> public-sale allocation × expected sale completion % ÷ 100; fractional tokens are not floored</p></div>
                <div><span>02</span><p><strong>Gross SOL</strong> tokens sold × sale price in SOL per token</p></div>
                <div><span>03</span><p><strong>Net SOL</strong> gross SOL × (1 − platform fee bps ÷ 10,000)</p></div>
                <div><span>04</span><p><strong>Gross treasury USD</strong> net SOL × scenario SOL/USD price</p></div>
                <div><span>05</span><p><strong>Liquidity reserve USD</strong> gross treasury USD × (planned liquidity reserve % ÷ 100)</p></div>
                <div><span>06</span><p><strong>Available treasury USD</strong> gross treasury USD − liquidity reserve USD</p></div>
                <div><span>07</span><p><strong>Required obligations USD</strong> upfront obligations + monthly operating cost × desired reserve months</p></div>
                <div><span>08</span><p><strong>Surplus / shortfall</strong> available treasury USD − required obligations USD</p></div>
                <div><span>09</span><p><strong>Coverage ratio</strong> available treasury USD ÷ required obligations USD; N/A when obligations are zero</p></div>
                <div><span>10</span><p><strong>Required sale completion</strong> obligations ÷ (allocation × sale price × (1 − platform fee bps ÷ 10,000) × scenario SOL/USD × (1 − liquidity reserve % ÷ 100)) × 100; unavailable when the denominator is zero or invalid</p></div>
                <div><span>11</span><p><strong>Post-upfront runway</strong> max(0, available treasury − upfront obligations) ÷ monthly cost; N/A when monthly cost is zero</p></div>
                <div><span>12</span><p><strong>Display rounding</strong> decimal arithmetic is unrounded for status; USD rounds to 2 decimals and required completion rounds up to 2 decimals</p></div>
              </>
            )}
          </div>
        </section>
      </main>
      <footer className={styles.footer}><span>CORGI<span>STUDIO</span> / LAUNCHGUARD</span><span>Scenario analysis, not financial advice.</span><span>{statusLabel}</span></footer>
    </div>
  );
}
