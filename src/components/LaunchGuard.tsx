"use client";

import { useState } from "react";
import {
  calculateScenario, DEFAULT_INPUTS, formatNumber, formatRequiredPercent,
  PRICE_SHOCKS, SELL_THROUGHS, validateInputs, type LaunchInputs,
} from "../lib/scenario";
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

const fixtureLabel = "Data integration pending — illustrative fixture";

function shockLabel(shock: string) {
  return `${Number(shock) > 0 ? "+" : ""}${shock}%`;
}

export default function LaunchGuard() {
  const [inputs, setInputs] = useState<LaunchInputs>(DEFAULT_INPUTS);
  const [shock, setShock] = useState<string>("0");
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
        <div className={styles.topRight}><span className={styles.liveDot} /> LOCAL SCENARIO LAB <span className={styles.version}>BATCH 01</span></div>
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
          <span className={styles.localBadge}><span /> LOCAL FIXTURE MODE</span>
        </div>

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
                  <label htmlFor={field.key}>{field.label} {field.hint && <span>{field.hint}</span>}</label>
                  <div className={`${styles.inputWrap} ${errors[field.key] ? styles.inputInvalid : ""}`}>
                    <input
                      id={field.key}
                      type="text"
                      inputMode={field.key === "supply" || field.key === "feeBps" ? "numeric" : "decimal"}
                      value={inputs[field.key]}
                      aria-invalid={Boolean(errors[field.key])}
                      aria-describedby={errors[field.key] ? `${field.key}-error` : undefined}
                      onChange={(event) => setInputs((previous) => ({ ...previous, [field.key]: event.target.value }))}
                    />
                    <span>{field.unit}</span>
                  </div>
                  {errors[field.key] && <small id={`${field.key}-error`} className={styles.fieldError}>{errors[field.key]}</small>}
                  {field.key === "solPrice" && <small className={styles.fixtureInline}>{fixtureLabel}</small>}
                </div>
              ))}
            </form>
            <div className={styles.inputFooter}><span>◇</span> Assumptions stay in this browser session.</div>
          </section>

          <section className={`${styles.panel} ${styles.resultPanel}`} aria-labelledby="result-heading">
            <div className={styles.panelHeading}>
              <div><span className={styles.panelIndex}>02</span><h3 id="result-heading">Selected scenario</h3></div>
              <span className={styles.panelNote}>LIVE CALCULATION</span>
            </div>
            <p className={styles.muted}>Your launch picture under the selected assumptions.</p>
            <div className={styles.shockSelector} role="group" aria-label="SOL price shock">
              <span>SOL PRICE CHANGE</span>
              <div>{PRICE_SHOCKS.map((item) => (
                <button key={item} type="button" aria-pressed={shock === item} className={shock === item ? styles.activeShock : ""} onClick={() => setShock(item)}>{shockLabel(item)}</button>
              ))}</div>
            </div>
            <div className={styles.resultBody} aria-live="polite">
              {result ? (
                <>
                  <div className={styles.resultTopline}>
                    <span className={result.surplusUsd.gte(0) ? styles.solventBadge : styles.shortfallBadge}><span /> {result.surplusUsd.gte(0) ? "OBLIGATIONS COVERED" : "FUNDING SHORTFALL"}</span>
                    <span>{inputs.sellThrough}% SOLD / {shockLabel(shock)} SOL</span>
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
                  <div className={styles.fixtureStrip}>{fixtureLabel} <span>•</span> Scenario SOL price: ${formatNumber(result.scenarioPrice)} USD</div>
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
          <div className={styles.matrixFixture}>{fixtureLabel} <span> / </span> SOL PRICE CHANGE</div>
          {valid ? (
            <div className={styles.tableScroll}>
              <table className={styles.matrix}>
                <thead><tr><th scope="col">SELL-THROUGH<br /><small>VS. SOL PRICE</small></th>{PRICE_SHOCKS.map((item) => {
                  const scenario = calculateScenario(inputs, item);
                  return <th scope="col" key={item}><strong>{shockLabel(item)}</strong><small>${formatNumber(scenario.scenarioPrice)} / SOL</small><small>Required: {scenario.requiredSellThrough === null ? "N/A" : formatRequiredPercent(scenario.requiredSellThrough)}</small></th>;
                })}</tr></thead>
                <tbody>{SELL_THROUGHS.map((sell) => <tr key={sell}>
                  <th scope="row"><strong>{sell}%</strong><small>SELL-THROUGH</small></th>
                  {PRICE_SHOCKS.map((item) => {
                    const scenario = calculateScenario(inputs, item, sell);
                    const covered = scenario.surplusUsd.gte(0);
                    const selected = item === shock && inputs.sellThrough === sell;
                    return <td key={item}><button type="button" aria-label={`Select ${sell}% sell-through and ${shockLabel(item)} SOL price: ${covered ? "covered" : "shortfall"}`} aria-pressed={selected} className={`${styles.matrixCell} ${covered ? styles.matrixCovered : styles.matrixShort} ${selected ? styles.matrixSelected : ""}`} onClick={() => { setInputs((previous) => ({ ...previous, sellThrough: sell })); setShock(item); }}>
                      <span>{covered ? "COVERED" : "SHORTFALL"}</span><strong>{covered ? "+" : "−"}${formatNumber(scenario.surplusUsd.abs(), 0)}</strong>
                    </button></td>;
                  })}
                </tr>)}</tbody>
              </table>
            </div>
          ) : <p className={styles.matrixEmpty}>Complete all launch inputs to see the matrix.</p>}
          <p className={styles.matrixFoot}>Required sell-through uses whole mints and may exceed 100%. Values shown are rounded for display; status uses unrounded values.</p>
        </section>

        <section className={`${styles.panel} ${styles.evidence}`} aria-labelledby="evidence-heading">
          <div><span className={styles.sectionNumber}>03 / METHODOLOGY</span><h2 id="evidence-heading">The math behind the model</h2><p>Transparent inputs. Deterministic outputs. No probability of failure is estimated.</p><div className={styles.evidenceFixture}>{fixtureLabel}<small>All SOL prices and resulting USD valuations are local illustrations, not live CoinGecko data.</small></div></div>
          <div className={styles.formulas}>
            <div><span>01</span><p><strong>Minted supply</strong> floor(collection supply × sell-through % ÷ 100)</p></div>
            <div><span>02</span><p><strong>Gross / net proceeds</strong> minted × mint price; gross × (1 − fee bps ÷ 10,000)</p></div>
            <div><span>03</span><p><strong>Scenario treasury</strong> net SOL × fixture SOL price × (1 + price shock % ÷ 100)</p></div>
            <div><span>04</span><p><strong>Required obligations</strong> upfront USD + monthly USD × reserve months</p></div>
            <div><span>05</span><p><strong>Surplus / shortfall</strong> scenario treasury − required obligations</p></div>
            <div><span>06</span><p><strong>Coverage ratio</strong> scenario treasury ÷ required obligations; N/A when obligations are zero</p></div>
            <div><span>07</span><p><strong>Post-upfront runway</strong> max(0, treasury − upfront) ÷ monthly cost; N/A when monthly cost is zero</p></div>
            <div><span>08</span><p><strong>Required sell-through</strong> ceil(obligations ÷ net USD per mint) ÷ supply × 100; not achievable if revenue per mint is zero and obligations are positive</p></div>
          </div>
        </section>
      </main>
      <footer className={styles.footer}><span>CORGI<span>STUDIO</span> / LAUNCHGUARD</span><span>Scenario analysis, not financial advice.</span><span>LOCAL FIXTURE MODE</span></footer>
    </div>
  );
}
