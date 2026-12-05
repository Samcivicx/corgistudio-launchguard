"use client";

import { useEffect, useState } from "react";
import {
  calculateScenario, DEFAULT_INPUTS, formatNumber, formatRequiredPercent,
  SELL_THROUGHS, validateInputs, type LaunchInputs,
} from "../lib/scenario";
import {
  ERROR_MESSAGES, FIXTURE_SCENARIOS, isEvidenceResult, type EvidenceResult,
} from "../lib/market-evidence";
import styles from "./LaunchGuard.module.css";

const fields: { key: keyof LaunchInputs; label: string; unit: string; hint?: string }[] = [
  { key: "supply", label: "Collection supply", unit: "NFTs" },
  { key: "mintPrice", label: "Mint price", unit: "SOL" },
  { key: "sellThrough", label: "Expected sell-through", unit: "%" },
  { key: "feeBps", label: "Platform fee", unit: "bps", hint: "250 bps = 2.5%" },
  { key: "upfront", label: "Upfront obligations", unit: "USD" },
  { key: "monthly", label: "Monthly operating cost", unit: "USD" },
  { key: "reserveMonths", label: "Desired reserve", unit: "months" },
  { key: "solPrice", label: "SOL / USD fixture price", unit: "USD" },
];

function shockLabel(shock: string) {
  return `${!shock.startsWith("-") && shock !== "0" ? "+" : ""}${shock}%`;
}

export default function LaunchGuard() {
  const [inputs, setInputs] = useState<LaunchInputs>(DEFAULT_INPUTS);
  const [evidence, setEvidence] = useState<EvidenceResult | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [shockId, setShockId] = useState("baseline");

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
        if (active) setEvidence({ status: "unavailable", code: timedOut ? "TIMEOUT" : "UPSTREAM_UNAVAILABLE" });
      } finally {
        clearTimeout(timer);
      }
    }
    void loadEvidence();
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [refresh]);

  useEffect(() => {
    if (evidence?.status !== "live") return;
    const delay = Math.max(0, Date.parse(evidence.priceUpdatedAt) + 600_000 - Date.now());
    const timer = setTimeout(() => {
      setInputs((previous) => ({ ...previous, solPrice: DEFAULT_INPUTS.solPrice }));
      setShockId("baseline");
      setEvidence({ status: "unavailable", code: "STALE_DATA" });
    }, delay);
    return () => clearTimeout(timer);
  }, [evidence]);

  const live = evidence?.status === "live";
  const scenarios = live ? evidence.scenarios : FIXTURE_SCENARIOS;
  const selectedScenario = scenarios.find((item) => item.id === shockId) ?? scenarios.find((item) => item.id === "baseline")!;
  const shock = selectedScenario.shock;
  const dataLabel = live ? "Live CoinGecko evidence" : evidence === null
    ? "Checking live evidence — illustrative fixture"
    : "Live evidence unavailable — illustrative fixture";
  const statusLabel = live ? "LIVE COINGECKO" : evidence === null ? "CHECKING LIVE DATA" : "FIXTURE / LIVE UNAVAILABLE";
  const errors = validateInputs(inputs);
  const valid = Object.keys(errors).length === 0;
  const result = valid ? calculateScenario(inputs, shock) : null;

  return (
    <div className={styles.app}>
      <header className={styles.topbar}>
        <div className={styles.brand}>
          <span className={styles.brandMark} aria-hidden="true"><span /></span>
          <div><strong>CORGI<span>STUDIO</span></strong><small>CREATOR SYSTEMS</small></div>
          <span className={styles.brandDivider} />
          <span className={styles.productName}>LAUNCHGUARD</span>
        </div>
        <div className={styles.topRight}><span className={styles.liveDot} /> SCENARIO LAB <span className={styles.version}>BATCH 02</span></div>
      </header>

      <main className={styles.main}>
        <section className={styles.hero}>
          <div>
            <div className={styles.eyebrow}><span /> SOLANA CREATOR TOOLKIT <b>/</b> LAUNCH INTELLIGENCE</div>
            <h1>Launch with <em>clarity.</em><br />Prepare for the unexpected.</h1>
            <p className={styles.tagline}>Your mint can sell out—and you can still go broke.</p>
            <p className={styles.heroCopy}>Stress-test your launch treasury against changing sell-through and SOL prices before you commit.</p>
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
              <p>Live SOL/USD: ${evidence.priceUsd} · Retrieved {evidence.retrievedAt} · Price updated {evidence.priceUpdatedAt}</p>
            ) : (
              <p>{evidence === null ? "Fetching market evidence; the price and stress scenarios below are local fixtures." : ERROR_MESSAGES[evidence.code]}</p>
            )}
            {live && <p>Historical daily window: {evidence.observationStart.slice(0, 10)} to {evidence.observationEnd.slice(0, 10)} UTC · {evidence.dailyPoints} daily prices · {evidence.observationCount} rolling observations</p>}
            {!live && <p>Using editable fixture price and fixed illustrative shocks, not CoinGecko data.</p>}
            <a href="https://www.coingecko.com/en/coins/solana" target="_blank" rel="noreferrer">{live ? "Data provided by CoinGecko API ↗" : "CoinGecko API information ↗"}</a>
          </div>
          <button type="button" onClick={() => {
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
            <form noValidate onSubmit={(event) => event.preventDefault()} className={styles.form}>
              {fields.map((field) => (
                <div className={styles.field} key={field.key}>
                  <label htmlFor={field.key}>{field.key === "solPrice" && live ? "Live SOL / USD price" : field.label} {field.hint && <span>{field.hint}</span>}</label>
                  <div className={`${styles.inputWrap} ${errors[field.key] ? styles.inputInvalid : ""}`}>
                    <input
                      id={field.key}
                      type="text"
                      inputMode={field.key === "supply" || field.key === "feeBps" ? "numeric" : "decimal"}
                      value={inputs[field.key]}
                      readOnly={field.key === "solPrice" && live}
                      aria-invalid={Boolean(errors[field.key])}
                      aria-describedby={errors[field.key] ? `${field.key}-error` : undefined}
                      onChange={(event) => setInputs((previous) => ({ ...previous, [field.key]: event.target.value }))}
                    />
                    <span>{field.unit}</span>
                  </div>
                  {errors[field.key] && <small id={`${field.key}-error`} className={styles.fieldError}>{errors[field.key]}</small>}
                  {field.key === "solPrice" && <small className={styles.fixtureInline}>{dataLabel}{live ? " · read-only" : ""}</small>}
                </div>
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
                <button key={item.id} type="button" aria-label={`${item.label}: ${shockLabel(item.shock)}`} aria-pressed={selectedScenario.id === item.id} className={selectedScenario.id === item.id ? styles.activeShock : ""} onClick={() => setShockId(item.id)}>{live && item.id !== "baseline" ? `${item.label.split(" · ")[1]} ` : ""}{shockLabel(item.shock)}</button>
              ))}</div>
            </div>
            <div className={styles.resultBody} aria-live="polite">
              {result ? (
                <>
                  <div className={styles.resultTopline}>
                    <span className={result.surplusUsd.gte(0) ? styles.solventBadge : styles.shortfallBadge}><span /> {result.surplusUsd.gte(0) ? "OBLIGATIONS COVERED" : "FUNDING SHORTFALL"}</span>
                    <span>{inputs.sellThrough}% SOLD / {shockLabel(shock)} SOL · {selectedScenario.label}</span>
                  </div>
                  <div className={styles.resultLabel}>{result.surplusUsd.gte(0) ? "Projected surplus" : "Projected shortfall"}</div>
                  <div className={`${styles.bigNumber} ${result.surplusUsd.isNegative() ? styles.negative : ""}`}>
                    {result.surplusUsd.isNegative() ? "−" : "+"}${formatNumber(result.surplusUsd.abs())}
                  </div>
                  <p className={styles.resultExplanation}>Treasury value after platform fees, less upfront obligations and your desired operating reserve.</p>
                  <div className={styles.metricGrid}>
                    <div><span>SCENARIO TREASURY</span><strong>${formatNumber(result.treasuryUsd)}</strong><small>Net proceeds valued in USD</small></div>
                    <div><span>REQUIRED OBLIGATIONS</span><strong>${formatNumber(result.obligationsUsd)}</strong><small>Upfront + operating reserve</small></div>
                    <div><span>COVERAGE RATIO</span><strong>{result.coverage ? `${formatNumber(result.coverage)}×` : "N/A"}</strong><small>{result.coverage ? "Treasury / obligations" : "No obligations to cover"}</small></div>
                    <div><span>POST-UPFRONT RUNWAY</span><strong>{result.runwayMonths ? `${formatNumber(result.runwayMonths)} mo` : "N/A"}</strong><small>{result.runwayMonths ? "At stated monthly cost" : "No monthly cost"}</small></div>
                  </div>
                  <div className={styles.resultBottom}>
                    <div><span>REQUIRED SELL-THROUGH</span><strong>{result.requiredSellThrough === null ? "Not achievable" : formatRequiredPercent(result.requiredSellThrough)}</strong></div>
                    <p>{result.requiredMints === null ? "No revenue per mint at this price." : `${formatNumber(result.requiredMints, 0)} whole mints needed${result.requiredMints.gt(inputs.supply) ? " — exceeds supply" : ""}.`}</p>
                  </div>
                  <div className={styles.fixtureStrip}>{dataLabel} <span>•</span> Scenario SOL price: ${formatNumber(result.scenarioPrice)} USD</div>
                </>
              ) : (
                <div className={styles.emptyState}><strong>Check your inputs</strong><p>Enter valid values in every field to calculate the scenario.</p></div>
              )}
            </div>
          </section>
        </div>

        <section className={`${styles.panel} ${styles.matrixPanel}`} aria-labelledby="matrix-heading">
          <div className={styles.matrixHeading}>
            <div><span className={styles.sectionNumber}>02 / STRESS MATRIX</span><h2 id="matrix-heading">Explore the outcomes</h2><p>Each cell compares the scenario treasury with your obligations. Select a cell to inspect it above.</p></div>
            <div className={styles.legend}><span><i className={styles.legendSolvent} /> Covered</span><span><i className={styles.legendShortfall} /> Shortfall</span></div>
          </div>
          <div className={styles.matrixFixture}>{dataLabel} <span> / </span> SOL PRICE CHANGE</div>
          {valid ? (
            <div className={styles.tableScroll}>
              <table className={styles.matrix}>
                <thead><tr><th scope="col">SELL-THROUGH<br /><small>VS. SOL PRICE</small></th>{scenarios.map((item) => {
                  const scenario = calculateScenario(inputs, item.shock);
                  return <th scope="col" key={item.id}><strong>{shockLabel(item.shock)}</strong><small>{item.label}</small><small>${formatNumber(scenario.scenarioPrice)} / SOL</small><small>Required: {scenario.requiredSellThrough === null ? "N/A" : formatRequiredPercent(scenario.requiredSellThrough)}</small></th>;
                })}</tr></thead>
                <tbody>{SELL_THROUGHS.map((sell) => <tr key={sell}>
                  <th scope="row"><strong>{sell}%</strong><small>SELL-THROUGH</small></th>
                  {scenarios.map((item) => {
                    const scenario = calculateScenario(inputs, item.shock, sell);
                    const covered = scenario.surplusUsd.gte(0);
                    const selected = item.id === selectedScenario.id && inputs.sellThrough === sell;
                    return <td key={item.id}><button type="button" aria-label={`Select ${sell}% sell-through and ${shockLabel(item.shock)} SOL price: ${covered ? "covered" : "shortfall"}`} aria-pressed={selected} className={`${styles.matrixCell} ${covered ? styles.matrixCovered : styles.matrixShort} ${selected ? styles.matrixSelected : ""}`} onClick={() => { setInputs((previous) => ({ ...previous, sellThrough: sell })); setShockId(item.id); }}>
                      <span>{covered ? "COVERED" : "SHORTFALL"}</span><strong>{covered ? "+" : "−"}${formatNumber(scenario.surplusUsd.abs(), 0)}</strong>
                    </button></td>;
                  })}
                </tr>)}</tbody>
              </table>
            </div>
          ) : <p className={styles.matrixEmpty}>Complete all launch inputs to see the matrix.</p>}
          <p className={styles.matrixFoot}>Scroll horizontally to see the full matrix on narrower screens. Required sell-through uses whole mints and may exceed 100%. Values shown are rounded for display; status uses unrounded values.</p>
        </section>

        <section className={`${styles.panel} ${styles.evidence}`} aria-labelledby="evidence-heading">
          <div><span className={styles.sectionNumber}>03 / METHODOLOGY</span><h2 id="evidence-heading">The math behind the model</h2><p>Transparent inputs. Deterministic outputs. No probability of failure is estimated.</p><div className={styles.evidenceFixture}>{dataLabel}<small>{live ? "Historical stress observations, not predictions or probabilities. For each pair of daily prices exactly 30 days apart, calculate (end / start − 1) × 100. Sort the changes and select nearest-rank P05, P25, P75 and P95; baseline is 0%. Percentile shocks are rounded to nine decimal places." : "These fixed illustrative shocks and the editable fixture price are not historical CoinGecko data."}</small><ul>{scenarios.map((item) => <li key={item.id}>{item.label}: {shockLabel(item.shock)}{live && item.id !== "baseline" ? " · nearest-rank 30-day change" : item.id === "baseline" ? " · unchanged price" : " · fixed fixture"}</li>)}</ul></div></div>
          <div className={styles.formulas}>
            <div><span>01</span><p><strong>Minted supply</strong> floor(collection supply × sell-through % ÷ 100)</p></div>
            <div><span>02</span><p><strong>Gross / net proceeds</strong> minted × mint price; gross × (1 − fee bps ÷ 10,000)</p></div>
            <div><span>03</span><p><strong>Scenario treasury</strong> net SOL × current or fixture SOL price × (1 + price shock % ÷ 100)</p></div>
            <div><span>04</span><p><strong>Required obligations</strong> upfront USD + monthly USD × reserve months</p></div>
            <div><span>05</span><p><strong>Surplus / shortfall</strong> scenario treasury − required obligations</p></div>
            <div><span>06</span><p><strong>Coverage ratio</strong> scenario treasury ÷ required obligations; N/A when obligations are zero</p></div>
            <div><span>07</span><p><strong>Post-upfront runway</strong> max(0, treasury − upfront) ÷ monthly cost; N/A when monthly cost is zero</p></div>
            <div><span>08</span><p><strong>Required sell-through</strong> ceil(obligations ÷ net USD per mint) ÷ supply × 100; not achievable if revenue per mint is zero and obligations are positive</p></div>
          </div>
        </section>
      </main>
      <footer className={styles.footer}><span>CORGI<span>STUDIO</span> / LAUNCHGUARD</span><span>Scenario analysis, not financial advice.</span><span>{statusLabel}</span></footer>
    </div>
  );
}
