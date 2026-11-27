/**
 * HeatCostLab UI layer.
 *
 * Each calculator page renders a <form data-calculator="..."> with inputs
 * tagged data-field="...", and an empty box tagged data-results="...".
 * This file reads the inputs, calls engine.js, and writes the result HTML.
 * No framework, no build step, no network calls except one fetch of the
 * state rate file that every page shares from cache.
 */
import {
  hourlyCost,
  heatingLoad,
  compareHeatingSystems,
  waterHeaterComparison,
  costPerMmbtu,
  breakEvenCop,
  CONST,
  FUEL_PRICES_DEFAULT,
  SYSTEMS,
  WATER_HEATERS,
  clamp,
  fmtMoney,
  fmtNumber,
} from './engine.js';

const ratesUrl = new URL('../data/state-rates.json', import.meta.url);
let ratesDoc = null;
let ratesPromise = null;

function loadRates() {
  if (!ratesPromise) {
    ratesPromise = fetch(ratesUrl)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('rates unavailable'))))
      .then((doc) => {
        ratesDoc = doc;
        return doc;
      })
      .catch(() => null);
  }
  return ratesPromise;
}

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */

const $ = (root, selector) => root.querySelector(selector);

function fieldValue(form, name, fallback = 0) {
  const el = form.querySelector(`[data-field="${name}"]`);
  if (!el) return fallback;
  const raw = String(el.value ?? '').replace(/[$,%\s]/g, '').replace(/,/g, '');
  const num = Number(raw);
  return Number.isFinite(num) ? num : fallback;
}

function fieldText(form, name, fallback = '') {
  const el = form.querySelector(`[data-field="${name}"]`);
  return el ? String(el.value) : fallback;
}

function setField(form, name, value) {
  const el = form.querySelector(`[data-field="${name}"]`);
  if (el && value !== undefined && value !== null) el.value = value;
}

function money(value, digits = 0) {
  return fmtMoney(value, digits);
}

function stat(label, value, hint = '') {
  return `<div class="stat">
    <span class="stat__label">${label}</span>
    <span class="stat__value">${value}</span>
    ${hint ? `<span class="stat__hint">${hint}</span>` : ''}
  </div>`;
}

function table(headers, rows, className = '') {
  const head = headers.map((h) => `<th scope="col">${h}</th>`).join('');
  const body = rows
    .map((row) => `<tr${row.className ? ` class="${row.className}"` : ''}>${row.cells
      .map((cell, i) => (i === 0 ? `<th scope="row">${cell}</th>` : `<td>${cell}</td>`))
      .join('')}</tr>`)
    .join('');
  return `<div class="table-wrap"><table class="data-table ${className}"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function bar(value, max, className = '') {
  const pct = max > 0 ? clamp((value / max) * 100, 2, 100) : 0;
  return `<span class="bar ${className}" role="presentation"><span class="bar__fill" style="width:${pct.toFixed(1)}%"></span></span>`;
}

/* ------------------------------------------------------------------ *
 * State rate picker (shared by every calculator)
 * ------------------------------------------------------------------ */

function applyStateRates(form, code) {
  if (!ratesDoc) return;
  const national = ratesDoc.national || {};
  const state =
    code === 'US'
      ? {
          code: 'US', name: 'U.S. average',
          elecCentsKwhYtd: national.elecCentsKwhYtd,
          gasPerTherm: national.gasPerTherm,
          propanePerGal: national.propanePerGal,
          heatingOilPerGal: national.heatingOilPerGal,
          hddNormal: 4500,
          gasYear: national.gasYear,
          propaneIsNational: true, heatingOilIsNational: true, hddEstimated: true,
        }
      : ratesDoc.states.find((s) => s.code === code);
  if (!state) return;

  const round2 = (value) => (Number.isFinite(value) ? Math.round(value * 100) / 100 : value);
  const fills = {
    'electricity-cents': round2(state.elecCentsKwhYtd),
    'gas-therm': round2(state.gasPerTherm),
    'propane-gal': round2(state.propanePerGal),
    'oil-gal': round2(state.heatingOilPerGal),
    hdd: Math.round(state.hddNormal),
  };
  Object.entries(fills).forEach(([key, value]) => setField(form, key, value));

  const note = form.querySelector('[data-role="state-note"]');
  if (note) {
    const meta = ratesDoc.meta;
    const parts = [`EIA residential average, ${meta.electricity.period} (released ${meta.electricity.released}).`];
    if (code === 'US') {
      parts.push('Natural gas is the U.S. 2025 annual average; propane and heating oil are EIA weekly U.S. averages.');
      parts.push('Heating degree days set to 4,500, a typical U.S. mix — pick a state or type your own for a better match.');
    } else {
      parts.push(`Natural gas ${state.gasYear}.`);
      if (state.propaneIsNational) parts.push('No state propane survey — U.S. average shown.');
      if (state.heatingOilIsNational) parts.push('No state heating oil survey — U.S. average shown.');
      parts.push(`Heating degree days ${state.hddEstimated ? 'estimated' : 'NOAA 1991–2020 normal'}: ${fmtNumber(state.hddNormal)}.`);
    }
    note.textContent = parts.join(' ');
  }

  const label = form.querySelector('[data-role="state-label"]');
  if (label) label.textContent = state.name;
}

function wireStateSelect(form) {
  const select = form.querySelector('[data-role="state"]');
  if (!select) return;
  const requested = new URLSearchParams(window.location.search).get('state');
  select.addEventListener('change', () => {
    applyStateRates(form, select.value);
    form.dispatchEvent(new Event('recalc'));
  });
  loadRates().then(() => {
    const preset = requested || select.dataset.defaultState || '';
    if (preset) {
      select.value = preset;
      applyStateRates(form, preset);
      form.dispatchEvent(new Event('recalc'));
    }
  });
}

/* ------------------------------------------------------------------ *
 * Calculator: space heater
 * ------------------------------------------------------------------ */

function renderSpaceHeater(form) {
  const out = document.querySelector('[data-results="space-heater"]');
  if (!out) return;

  const input = {
    watts: fieldValue(form, 'watts', 1500),
    hoursPerDay: fieldValue(form, 'hours', 8),
    daysPerMonth: fieldValue(form, 'days', 30),
    centsPerKwh: fieldValue(form, 'electricity-cents', 18.19),
    dutyCyclePct: fieldValue(form, 'duty', 100),
    quantity: fieldValue(form, 'quantity', 1),
  };
  const months = clamp(fieldValue(form, 'months', 5), 1, 12);
  const r = hourlyCost(input);
  const seasonCost = r.costPerMonth * months;
  const seasonKwh = r.kwhPerMonth * months;

  // Same delivered heat from a heat pump at COP 2.6 (HSPF2 ~8.9).
  const hpCop = 2.6;
  const heatPumpCost = (r.kwhPerMonth * hpCop === 0 ? 0 : (r.kwhPerMonth / hpCop) * (input.centsPerKwh / 100));

  out.innerHTML = `
    <div class="result-hero">
      <span class="result-hero__label">Cost to run ${fmtNumber(input.quantity, 0)} heater${input.quantity === 1 ? '' : 's'} per month</span>
      <span class="result-hero__value">${money(r.costPerMonth, 2)}</span>
      <span class="result-hero__hint">${fmtNumber(r.kwhPerMonth, 0)} kWh at ${fmtNumber(input.centsPerKwh, 2)}¢/kWh, ${fmtNumber(input.hoursPerDay, 1)} h/day for ${fmtNumber(input.daysPerMonth, 0)} days</span>
    </div>
    <div class="stats">
      ${stat('Per hour', money(r.costPerHour, 3), `${fmtNumber(r.kwhPerHour, 2)} kWh`)}
      ${stat('Per day', money(r.costPerDay, 2), `${fmtNumber(r.kwhPerDay, 1)} kWh`)}
      ${stat(`Per ${months}-month season`, money(seasonCost, 0), `${fmtNumber(seasonKwh, 0)} kWh`)}
      ${stat('Heat output', `${fmtNumber(r.btuPerHour, 0)} Btu/h`, `about a ${fmtNumber(45000 / Math.max(r.btuPerHour, 1), 0)}th of a 45,000 Btu/h furnace`)}
    </div>
    <div class="callout">
      <h3>The same heat from a heat pump</h3>
      <p>An air-source heat pump at a seasonal COP of ${hpCop} would use about ${fmtNumber(r.kwhPerMonth / hpCop, 0)} kWh for that heat — <strong>${money(heatPumpCost, 2)} a month</strong>, or ${money(r.costPerMonth - heatPumpCost, 2)} less. A space heater turns every kWh into heat; a heat pump moves heat instead of making it.</p>
      <p><a href="../heat-pump-vs-furnace/">Compare your whole heating system &rarr;</a></p>
    </div>`;
}

/* ------------------------------------------------------------------ *
 * Calculator: heat pump vs furnace
 * ------------------------------------------------------------------ */

const ENVELOPE_LABEL = {
  0.3: 'tight (new build, well sealed)',
  0.4: 'average (most homes)',
  0.55: 'leaky (old windows, little insulation)',
};

function readSystems(form) {
  return SYSTEMS.map((sys) => {
    const efficiency = form.querySelector(`[data-sys="${sys.id}"][data-attr="efficiency"]`);
    const install = form.querySelector(`[data-sys="${sys.id}"][data-attr="install"]`);
    const rebate = form.querySelector(`[data-sys="${sys.id}"][data-attr="rebate"]`);
    const row = { id: sys.id };
    if (efficiency) row.efficiency = Number(efficiency.value);
    if (install) row.install = Number(install.value);
    if (rebate) row.rebate = Number(rebate.value);
    return row;
  });
}

function renderHeatPump(form) {
  const out = document.querySelector('[data-results="heat-pump"]');
  if (!out) return;

  const prices = {
    electricity: fieldValue(form, 'electricity-cents', 18.19) / 100,
    gas: fieldValue(form, 'gas-therm', 1.4807),
    propane: fieldValue(form, 'propane-gal', 2.813),
    oil: fieldValue(form, 'oil-gal', 5.468),
  };
  const baselineId = (form.querySelector('[data-field="baseline"]:checked') || {}).value || 'gas';
  const home = {
    sqft: fieldValue(form, 'sqft', 2000),
    envelope: Number(fieldText(form, 'envelope', '0.4')),
    hdd: fieldValue(form, 'hdd', 4500),
    gainFactor: fieldValue(form, 'gain', 60) / 100,
  };
  const years = clamp(fieldValue(form, 'years', 10), 1, 30);
  const escalation = fieldValue(form, 'escalation', 3) / 100;
  const backupShare = fieldValue(form, 'backup', 10) / 100;

  const result = compareHeatingSystems({
    ...home,
    prices,
    systems: readSystems(form),
    backupShare,
    escalation,
    years,
    baselineId,
  });

  const rows = result.rows;
  const baseline = rows.find((r) => r.id === result.baselineId);
  const hp = rows.find((r) => r.id === 'heatpump');
  const maxTen = Math.max(...rows.map((r) => r.tenYear));

  const tableRows = rows.map((row) => ({
    className: row.id === result.cheapestId ? 'is-best' : '',
    cells: [
      `${row.label}${row.id === result.baselineId ? ' <span class="tag">baseline</span>' : ''}<span class="cell-sub">${fmtNumber(row.efficiency, row.id === 'heatpump' ? 1 : 0)}${row.id === 'heatpump' ? ' HSPF2 · COP ' + fmtNumber(row.cop, 2) : '% AFUE'}</span>`,
      `${fmtNumber(row.units)} ${row.unit}`,
      money(row.annualFuel, 0),
      `<strong>${money(row.tenYear, 0)}</strong><span class="cell-bar cell-bar--wide">${bar(row.tenYear, maxTen, row.id === result.cheapestId ? 'bar--best' : '')}</span>`,
      row.deltaAnnual === 0 ? '—' : `${row.deltaAnnual > 0 ? '+' : '−'}${money(Math.abs(row.deltaAnnual), 0)}`,
    ],
  }));

  const beCop = baseline.id === 'heatpump' ? null : breakEvenCop({
    electricity: prices.electricity,
    referenceCostPerMmbtu: baseline.annualFuel / (result.deliveredMbtu || 1),
  });
  const hpCop = hp.cop;

  const payback = hp.id === baseline.id ? null : hp.payback;

  out.innerHTML = `
    <div class="result-hero">
      <span class="result-hero__label">Cheapest to run in ${fmtNumber(home.sqft, 0)} ft² at ${fmtNumber(home.hdd, 0)} HDD</span>
      <span class="result-hero__value">${rows.find((r) => r.id === result.cheapestId).label}</span>
      <span class="result-hero__hint">${money(rows.find((r) => r.id === result.cheapestId).annualTotal, 0)} a year · ${fmtNumber(result.deliveredMbtu, 0)} MMBtu of heat delivered</span>
    </div>

    <div class="stats">
      ${stat('Heating load', `${fmtNumber(result.load.designBtuh, 0)} Btu/h`, 'estimated peak, 60°F outdoor design')}
      ${stat('Heat pump seasonal COP', fmtNumber(hpCop, 2), `HSPF2 ${fmtNumber(hp.efficiency, 1)} ÷ 3.412`)}
      ${stat('10-year gap vs baseline', `${hp.deltaTenYear > 0 ? '+' : '−'}${money(Math.abs(hp.deltaTenYear), 0)}`, `heat pump vs ${baseline.label.toLowerCase()}`)}
      ${stat('Payback on heat pump', payback === null ? '—' : payback === 0 ? 'immediate' : `${fmtNumber(payback, 1)} yr`, payback === null ? 'no running-cost saving' : 'extra upfront ÷ yearly saving')}
    </div>

    ${table(
      ['System', 'Fuel used', 'Fuel cost/yr', `${years}-yr total`, 'vs baseline'],
      tableRows,
      'data-table--heat'
    )}
    <p class="table-note">Total per year includes estimated maintenance. ${years}-year total adds equipment cost, minus any rebate you enter, with fuel prices rising ${fmtNumber(escalation * 100, 1)}% a year.</p>

    ${beCop
      ? `<div class="callout callout--accent">
          <h3>Break-even COP: ${fmtNumber(beCop, 2)}</h3>
          <p>At your prices, a heat pump has to average a seasonal COP of <strong>${fmtNumber(beCop, 2)}</strong> to cost the same as ${baseline.label.toLowerCase()} at ${baseline.effUnit === '% AFUE' ? `${fmtNumber(baseline.efficiency, 0)}% AFUE` : 'its rated efficiency'}. Your inputs assume ${fmtNumber(hpCop, 2)} (HSPF2 ${fmtNumber(hp.efficiency, 1)}, ${fmtNumber(backupShare * 100, 0)}% resistance backup). ${hpCop > beCop ? 'That is above the break-even point, so the heat pump wins here.' : 'That is below the break-even point, so the furnace wins on running cost here.'}</p>
          <p><a href="../../guides/heat-pump-break-even-cop/">How to read a break-even COP &rarr;</a></p>
        </div>`
      : ''}
    <p class="fine">Estimates only. Your bill includes fixed charges and taxes that do not scale with use, and your heat pump's real COP depends on outdoor temperature. <a href="../../methodology/">Method and assumptions</a>.</p>`;
}

/* ------------------------------------------------------------------ *
 * Calculator: water heater
 * ------------------------------------------------------------------ */

function renderWaterHeater(form) {
  const out = document.querySelector('[data-results="water-heater"]');
  if (!out) return;

  const prices = {
    electricity: fieldValue(form, 'electricity-cents', 18.19) / 100,
    gas: fieldValue(form, 'gas-therm', 1.4807),
    propane: fieldValue(form, 'propane-gal', 2.813),
    oil: fieldValue(form, 'oil-gal', 5.468),
  };
  const baselineId = (form.querySelector('[data-field="baseline"]:checked') || {}).value || 'electric-tank';
  const gallons = fieldValue(form, 'gallons', 60);
  const years = clamp(fieldValue(form, 'years', 10), 1, 30);
  const result = waterHeaterComparison({
    gallonsPerDay: gallons,
    inletF: fieldValue(form, 'inlet', 55),
    setpointF: fieldValue(form, 'setpoint', 120),
    prices,
    baselineId,
    escalation: fieldValue(form, 'escalation', 3) / 100,
    years,
  });
  const rows = result.rows;
  const baseline = rows.find((r) => r.id === result.baselineId);
  const hp = rows.find((r) => r.id === 'heatpump');
  const maxTen = Math.max(...rows.map((r) => r.tenYear));

  const tableRows = rows.map((row) => ({
    className: row.id === 'heatpump' ? 'is-best' : '',
    cells: [
      `${row.label}${row.id === result.baselineId ? ' <span class="tag">current</span>' : ''}<span class="cell-sub">UEF ${fmtNumber(row.uef, 2)}</span>`,
      `${fmtNumber(row.units)} ${row.unit}`,
      money(row.annual, 0),
      `<strong>${money(row.tenYear, 0)}</strong><span class="cell-bar cell-bar--wide">${bar(row.tenYear, maxTen, row.id === 'heatpump' ? 'bar--best' : '')}</span>`,
      row.payback === null || row.payback === 0
        ? row.deltaAnnual <= 0 ? 'saves nothing' : '—'
        : `${fmtNumber(row.payback, 1)} yr`,
    ],
  }));

  out.innerHTML = `
    <div class="result-hero">
      <span class="result-hero__label">Heat pump water heater vs ${baseline.label.toLowerCase()}</span>
      <span class="result-hero__value">${money(Math.abs(hp.deltaAnnual), 0)}<small> /yr ${hp.deltaAnnual <= 0 ? 'saved' : 'more'}</small></span>
      <span class="result-hero__hint">${fmtNumber(result.load.mbtu, 0)} MMBtu delivered for ${fmtNumber(gallons, 0)} gal/day at a ${fmtNumber(result.load.rise, 0)}°F rise</span>
    </div>
    <div class="stats">
      ${stat('Heating load', `${fmtNumber(result.load.mbtu, 1)} MMBtu/yr`, 'energy into the water')}
      ${stat('HPWH annual cost', money(hp.annual, 0), `${fmtNumber(hp.units, 0)} kWh at UEF ${fmtNumber(hp.uef, 1)}`)}
      ${stat('Payback vs current', hp.payback ? `${fmtNumber(hp.payback, 1)} yr` : '—', 'extra upfront ÷ yearly saving')}
      ${stat('10-year saving', `${money(Math.abs(hp.deltaTenYear), 0)}`, hp.deltaTenYear <= 0 ? 'HPWH ahead' : 'HPWH behind')}
    </div>
    ${table(['Water heater', 'Fuel used', 'Cost/yr', `${years}-yr total`, 'Payback'], tableRows)}
    <p class="table-note">UEF includes standby losses, so dividing the hot-water load by UEF is how the model accounts for a tank sitting idle. Install costs are national averages; your quote is the number that matters.</p>
    <p class="fine">Estimates only. <a href="../../methodology/">Method and assumptions</a>.</p>`;
}

/* ------------------------------------------------------------------ *
 * Calculator: appliance running cost
 * ------------------------------------------------------------------ */

const APPLIANCE_PRESETS = {
  'space-heater': { watts: 1500, duty: 100, hours: 8, label: 'Space heater (1,500 W)' },
  'window-ac': { watts: 1200, duty: 60, hours: 8, label: 'Window air conditioner (1,200 W)' },
  'central-ac': { watts: 3500, duty: 50, hours: 8, label: 'Central air conditioner (3,500 W)' },
  dehumidifier: { watts: 500, duty: 60, hours: 12, label: 'Dehumidifier (500 W)' },
  dryer: { watts: 5000, duty: 100, hours: 1, label: 'Electric clothes dryer (5,000 W)' },
  'water-heater': { watts: 4500, duty: 20, hours: 24, label: 'Electric water heater element (4,500 W)' },
  'heat-pump-water-heater': { watts: 500, duty: 100, hours: 24, label: 'Heat pump water heater, average (500 W)' },
  'electric-blanket': { watts: 200, duty: 60, hours: 8, label: 'Electric blanket (200 W)' },
  'ev-charger': { watts: 7200, duty: 100, hours: 3, label: 'EV Level 2 charger (7,200 W)' },
  'pool-pump': { watts: 1500, duty: 100, hours: 8, label: 'Pool pump (1,500 W)' },
  refrigerator: { watts: 150, duty: 100, hours: 24, label: 'Refrigerator, average draw (150 W)' },
  'chest-freezer': { watts: 100, duty: 100, hours: 24, label: 'Chest freezer (100 W)' },
  tv: { watts: 100, duty: 100, hours: 5, label: 'Television (100 W)' },
  laptop: { watts: 65, duty: 100, hours: 8, label: 'Laptop (65 W)' },
  led: { watts: 10, duty: 100, hours: 6, label: 'LED bulb (10 W)' },
  'baseboard': { watts: 1000, duty: 50, hours: 8, label: 'Electric baseboard heater (1,000 W)' },
};

function renderAppliance(form) {
  const out = document.querySelector('[data-results="appliance"]');
  if (!out) return;

  const input = {
    watts: fieldValue(form, 'watts', 1500),
    hoursPerDay: fieldValue(form, 'hours', 8),
    daysPerMonth: fieldValue(form, 'days', 30),
    centsPerKwh: fieldValue(form, 'electricity-cents', 18.19),
    dutyCyclePct: fieldValue(form, 'duty', 100),
    quantity: fieldValue(form, 'quantity', 1),
  };
  const r = hourlyCost(input);
  const presetKey = fieldText(form, 'preset', '');
  const presetLabel = (APPLIANCE_PRESETS[presetKey] || {}).label || 'This appliance';

  const comparisons = ['space-heater', 'window-ac', 'dryer', 'dehumidifier', 'refrigerator', 'ev-charger']
    .map((key) => {
      const p = APPLIANCE_PRESETS[key];
      const c = hourlyCost({
        watts: p.watts,
        hoursPerDay: p.hours,
        daysPerMonth: 30,
        centsPerKwh: input.centsPerKwh,
        dutyCyclePct: p.duty,
        quantity: 1,
      });
      return { label: p.label, cost: c.costPerMonth };
    })
    .sort((a, b) => b.cost - a.cost);

  const maxCost = Math.max(...comparisons.map((c) => c.cost), r.costPerMonth);
  const rows = comparisons.map((c) => ({
    cells: [c.label, `${money(c.cost, 2)}<span class="cell-bar cell-bar--wide">${bar(c.cost, maxCost, c.label === presetLabel ? 'bar--accent' : '')}</span>`],
  }));

  out.innerHTML = `
    <div class="result-hero">
      <span class="result-hero__label">Running cost per month</span>
      <span class="result-hero__value">${money(r.costPerMonth, 2)}</span>
      <span class="result-hero__hint">${fmtNumber(input.watts, 0)} W at ${fmtNumber(input.dutyCyclePct, 0)}% duty for ${fmtNumber(input.hoursPerDay, 1)} h/day · ${fmtNumber(r.kwhPerMonth, 0)} kWh/month</span>
    </div>
    <div class="stats">
      ${stat('Per hour', money(r.costPerHour, 3), `${fmtNumber(r.kwhPerHour, 2)} kWh`)}
      ${stat('Per day', money(r.costPerDay, 2), `${fmtNumber(r.kwhPerDay, 1)} kWh`)}
      ${stat('Per year', money(r.costPerYear, 0), `${fmtNumber(r.kwhPerMonth * 12, 0)} kWh`)}
      ${stat('Cost per kWh', `${fmtNumber(input.centsPerKwh, 2)}¢`, 'your electricity price')}
    </div>
    <h3 class="subhead">Common appliances at the same price per kWh</h3>
    ${table(['Appliance', 'Cost per month'], rows)}
    <p class="table-note">Assumes each appliance runs the hours and duty cycle shown in its preset. Change the preset above to load a different appliance.</p>`;
}

/* ------------------------------------------------------------------ *
 * Calculator: fuel cost per MMBtu
 * ------------------------------------------------------------------ */

const FUEL_ROWS = [
  { fuel: 'electric', label: 'Electricity (resistance)', defaultEff: 100, effUnit: '% (COP 1.0)' },
  { fuel: 'electric', label: 'Heat pump (HSPF2 9)', defaultEff: 264, effUnit: '% (COP 2.64)', custom: true },
  { fuel: 'gas', label: 'Natural gas furnace', defaultEff: 95, effUnit: '% AFUE' },
  { fuel: 'propane', label: 'Propane furnace', defaultEff: 90, effUnit: '% AFUE' },
  { fuel: 'oil', label: 'Oil furnace or boiler', defaultEff: 85, effUnit: '% AFUE' },
  { fuel: 'gas', label: 'Gas tankless water heater', defaultEff: 80, effUnit: '% UEF' },
];

function renderMmbtu(form) {
  const out = document.querySelector('[data-results="mmbtu"]');
  if (!out) return;

  const prices = {
    electric: fieldValue(form, 'electricity-cents', 18.19) / 100,
    gas: fieldValue(form, 'gas-therm', 1.4807),
    propane: fieldValue(form, 'propane-gal', 2.813),
    oil: fieldValue(form, 'oil-gal', 5.468),
  };
  const edits = {
    electric: fieldValue(form, 'eff-electric', 100),
    heatpump: fieldValue(form, 'eff-heatpump', 264),
    gas: fieldValue(form, 'eff-gas', 95),
    propane: fieldValue(form, 'eff-propane', 90),
    oil: fieldValue(form, 'eff-oil', 85),
    tankless: fieldValue(form, 'eff-tankless', 80),
  };

  const rows = [
    { key: 'electric', label: 'Electric resistance', fuel: 'electric', eff: edits.electric, unit: '%' },
    { key: 'heatpump', label: 'Heat pump', fuel: 'electric', eff: edits.heatpump, unit: '% (COP)' },
    { key: 'gas', label: 'Natural gas furnace', fuel: 'gas', eff: edits.gas, unit: '% AFUE' },
    { key: 'propane', label: 'Propane furnace', fuel: 'propane', eff: edits.propane, unit: '% AFUE' },
    { key: 'oil', label: 'Oil furnace', fuel: 'oil', eff: edits.oil, unit: '% AFUE' },
    { key: 'tankless', label: 'Gas tankless water heater', fuel: 'gas', eff: edits.tankless, unit: '% UEF' },
  ].map((row) => ({
    ...row,
    value: costPerMmbtu({ fuel: row.fuel, price: prices[row.fuel], efficiencyPct: row.eff }),
  }));
  rows.sort((a, b) => a.value - b.value);
  const max = Math.max(...rows.map((r) => r.value));
  const best = rows[0];

  out.innerHTML = `
    <div class="result-hero">
      <span class="result-hero__label">Cheapest heat per MMBtu</span>
      <span class="result-hero__value">${money(best.value, 2)}</span>
      <span class="result-hero__hint">${best.label} at ${fmtNumber(best.eff, 0)}${best.unit.startsWith('%') ? '%' : ''} efficiency — one million Btu, about 10 therms of gas</span>
    </div>
    ${table(
      ['Fuel and equipment', 'Efficiency', '$ per MMBtu'],
      rows.map((row) => ({
        cells: [
          row.label,
          `${fmtNumber(row.eff, row.key === 'heatpump' ? 0 : 0)}${row.unit === '% (COP)' ? '% (COP ' + fmtNumber(row.eff / 100, 2) + ')' : '%'}`,
          `<strong>${money(row.value, 2)}</strong><span class="cell-bar cell-bar--wide">${bar(row.value, max, row.key === best.key ? 'bar--best' : '')}</span>`,
        ],
      }))
    )}
    <p class="table-note">Delivered heat, not raw fuel: a 95% furnace needs 1.053 MMBtu of gas to put 1 MMBtu into your house. Heat pump efficiency is expressed as COP, where 100% = COP 1.0, so 264% = COP 2.64.</p>`;
}

/* ------------------------------------------------------------------ *
 * Wiring
 * ------------------------------------------------------------------ */

const RENDERERS = {
  'space-heater': renderSpaceHeater,
  'heat-pump': renderHeatPump,
  'water-heater': renderWaterHeater,
  appliance: renderAppliance,
  mmbtu: renderMmbtu,
};

function initCalculator(form) {
  const kind = form.dataset.calculator;
  const render = RENDERERS[kind];
  if (!render) return;

  let frame = null;
  const run = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      frame = null;
      try {
        render(form);
      } catch (err) {
        // Never leave a calculator blank without saying so.
        const out = document.querySelector(`[data-results="${form.dataset.calculator}"]`);
        if (out) {
          out.innerHTML = '<p class="field-error">That combination of inputs could not be calculated. Check for an empty or zero field.</p>';
        }
        // eslint-disable-next-line no-console
        console.error(err);
      }
    });
  };

  form.addEventListener('input', run);
  form.addEventListener('change', run);
  form.addEventListener('recalc', run);
  form.addEventListener('reset', () => {
    setTimeout(() => {
      const select = form.querySelector('[data-role="state"]');
      if (select && ratesDoc) applyStateRates(form, select.value);
      run();
    }, 0);
  });

  wireStateSelect(form);
  run();
}

function initPresetPickers() {
  document.querySelectorAll('[data-preset-group]').forEach((group) => {
    const form = group.closest('form');
    const watts = form && form.querySelector('[data-field="watts"]');
    const duty = form && form.querySelector('[data-field="duty"]');
    const hours = form && form.querySelector('[data-field="hours"]');
    group.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-preset]');
      if (!btn) return;
      const preset = APPLIANCE_PRESETS[btn.dataset.preset];
      if (!preset) return;
      if (watts) watts.value = preset.watts;
      if (duty) duty.value = preset.duty;
      if (hours) hours.value = preset.hours;
      const select = form.querySelector('[data-field="preset"]');
      if (select) select.value = btn.dataset.preset;
      group.querySelectorAll('[data-preset]').forEach((b) => b.classList.toggle('is-active', b === btn));
      form.dispatchEvent(new Event('recalc'));
    });
  });
}

function initNav() {
  const toggle = document.querySelector('[data-nav-toggle]');
  const nav = document.querySelector('[data-nav]');
  if (!toggle || !nav) return;
  toggle.addEventListener('click', () => {
    const open = nav.classList.toggle('is-open');
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
}

function initSelectPresets() {
  // Preset <select> on the appliance page mirrors the chip row and watts input.
  document.querySelectorAll('[data-field="preset"]').forEach((select) => {
    const form = select.closest('form');
    select.addEventListener('change', () => {
      const preset = APPLIANCE_PRESETS[select.value];
      if (!preset) return;
      setField(form, 'watts', preset.watts);
      setField(form, 'duty', preset.duty);
      setField(form, 'hours', preset.hours);
      form.querySelectorAll('[data-preset]').forEach((b) => b.classList.toggle('is-active', b.dataset.preset === select.value));
      form.dispatchEvent(new Event('recalc'));
    });
  });
}

document.addEventListener('DOMContentLoaded', () => {
  initNav();
  initPresetPickers();
  initSelectPresets();
  document.querySelectorAll('form[data-calculator]').forEach(initCalculator);
  // Warm the rate cache for links that navigate within the site.
  if (document.querySelector('[data-role="state"]')) loadRates();
});

export { loadRates, APPLIANCE_PRESETS };
