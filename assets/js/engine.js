/**
 * HeatCostLab calculation engine.
 *
 * Every calculator on this site uses the functions in this file. They are pure
 * functions: inputs in, numbers out, no DOM access. The same formulas are
 * documented on /methodology/ so anyone can check a result by hand.
 *
 * Units used throughout:
 *   energy   - MMBtu (1,000,000 Btu) for heating loads
 *   fuel     - kWh (electricity), therms (gas), gallons (propane, heating oil)
 *   money    - U.S. dollars
 */

export const CONST = {
  BTU_PER_KWH: 3412,
  BTU_PER_THERM: 100000,
  BTU_PER_MCF: 1036000, // EIA heat content of natural gas: 1,036 Btu per cubic foot
  BTU_PER_GAL_PROPANE: 91500,
  BTU_PER_GAL_OIL: 138500,
  LB_CO2_PER_KWH: 0.85, // U.S. average generation mix, lb CO2 per kWh
  LB_CO2_PER_THERM_GAS: 11.7,
  LB_CO2_PER_GAL_PROPANE: 12.7,
  LB_CO2_PER_GAL_OIL: 22.3,
};

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const safe = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);

/* ------------------------------------------------------------------ *
 * Loads
 * ------------------------------------------------------------------ */

/**
 * Annual delivered heating energy from heating degree days.
 *
 *   UA            = conditioned floor area x envelope factor (Btu/h per °F)
 *   raw demand    = HDD x 24 h x UA
 *   delivered     = raw demand x gain factor
 *
 * The gain factor (default 0.6) stands for internal gains, solar gains and
 * setback: heat the furnace does not have to supply. It is the single biggest
 * assumption in the model and is editable in the advanced panel.
 */
export function heatingLoad({ sqft, envelope, hdd, gainFactor = 0.6, designDeltaT = 60 }) {
  const area = Math.max(0, safe(sqft));
  const uaTotal = area * Math.max(0, safe(envelope)); // Btu/h per °F
  const deliveredMbtu = (Math.max(0, safe(hdd)) * 24 * uaTotal * clamp(gainFactor, 0, 1.5)) / 1e6;
  return {
    uaTotal,
    deliveredMbtu,
    designBtuh: uaTotal * safe(designDeltaT, 60),
  };
}

/* ------------------------------------------------------------------ *
 * Hourly appliance / space heater running cost
 * ------------------------------------------------------------------ */

/**
 * @param watts      nameplate power draw, W
 * @param hoursPerDay running hours per day
 * @param daysPerMonth days the appliance runs in a month
 * @param centsPerKwh your all-in electricity price, cents per kWh
 * @param dutyCyclePct share of the time the heating element / compressor runs
 * @param quantity   number of identical units
 */
export function hourlyCost({
  watts,
  hoursPerDay,
  daysPerMonth = 30,
  centsPerKwh,
  dutyCyclePct = 100,
  quantity = 1,
}) {
  const power = Math.max(0, safe(watts));
  const duty = clamp(safe(dutyCyclePct, 100), 0, 100) / 100;
  const count = Math.max(0, safe(quantity, 1));
  const rate = Math.max(0, safe(centsPerKwh)) / 100;

  const kwhPerHour = (power / 1000) * duty * count;
  const costPerHour = kwhPerHour * rate;
  const hours = Math.max(0, safe(hoursPerDay));
  const days = Math.max(0, safe(daysPerMonth, 30));

  return {
    kwhPerHour,
    costPerHour,
    costPerDay: costPerHour * hours,
    kwhPerDay: kwhPerHour * hours,
    costPerMonth: costPerHour * hours * days,
    kwhPerMonth: kwhPerHour * hours * days,
    costPerYear: costPerHour * hours * days * 12,
    btuPerHour: (power * duty * count) * 3.412,
  };
}

/* ------------------------------------------------------------------ *
 * Heating systems
 * ------------------------------------------------------------------ */

export const SYSTEMS = [
  {
    id: 'heatpump',
    label: 'Air-source heat pump',
    fuel: 'electric',
    effort: 'HSPF2',
    defaultEff: 9,
    effUnit: 'HSPF2',
    install: 13000,
    maintenance: 200,
    lifespan: 15,
    note: 'Heats and cools. Efficiency shown as HSPF2; seasonal COP = HSPF2 / 3.412.',
  },
  {
    id: 'gas',
    label: 'Natural gas furnace',
    fuel: 'gas',
    effort: 'AFUE',
    defaultEff: 95,
    effUnit: '% AFUE',
    install: 7500,
    maintenance: 150,
    lifespan: 15,
    note: 'Heating only. 80% is a standard unit, 95–98.5% is condensing.',
  },
  {
    id: 'propane',
    label: 'Propane furnace',
    fuel: 'propane',
    effort: 'AFUE',
    defaultEff: 90,
    effUnit: '% AFUE',
    install: 7500,
    maintenance: 180,
    lifespan: 15,
    note: 'Heating only. Propane prices vary more than any other fuel.',
  },
  {
    id: 'oil',
    label: 'Oil furnace or boiler',
    fuel: 'oil',
    effort: 'AFUE',
    defaultEff: 85,
    effUnit: '% AFUE',
    install: 8500,
    maintenance: 250,
    lifespan: 20,
    note: 'Heating only. Modern condensing oil units reach 90–95% AFUE.',
  },
  {
    id: 'resist',
    label: 'Electric resistance (baseboard)',
    fuel: 'electric',
    effort: 'COP',
    defaultEff: 100,
    effUnit: '% (COP 1.0)',
    install: 1500,
    maintenance: 50,
    lifespan: 20,
    note: 'Every kWh becomes heat. Cheap to install, expensive to run.',
  },
];

export const FUEL_PRICES_DEFAULT = {
  electricity: 0.1819, // $/kWh, U.S. residential year-to-date average, EIA Sept 2026
  gas: 1.4807, // $/therm, from $15.34/Mcf
  propane: 2.813, // $/gal, EIA weekly residential, 11/23/2026
  oil: 5.468, // $/gal, EIA weekly residential, 11/23/2026
};

/** Fuel burned (or electricity used) to deliver `deliveredMbtu` with one system. */
export function systemEnergy(system, deliveredMbtu, { backupShare = 0.1 } = {}) {
  const eff = Math.max(0.01, safe(system.efficiency, system.defaultEff));
  const deliveredBtu = Math.max(0, safe(deliveredMbtu)) * 1e6;

  if (system.fuel === 'electric') {
    if (system.id === 'heatpump') {
      const cop = eff / 3.412;
      const backup = clamp(safe(backupShare, 0.1), 0, 1);
      const kwhHeatPump = (deliveredBtu * (1 - backup)) / (CONST.BTU_PER_KWH * cop);
      const kwhResistance = (deliveredBtu * backup) / CONST.BTU_PER_KWH;
      const kwh = kwhHeatPump + kwhResistance;
      return {
        units: kwh,
        unit: 'kWh',
        cop,
        co2: kwh * CONST.LB_CO2_PER_KWH,
      };
    }
    const kwh = deliveredBtu / CONST.BTU_PER_KWH;
    return { units: kwh, unit: 'kWh', cop: 1, co2: kwh * CONST.LB_CO2_PER_KWH };
  }

  if (system.fuel === 'gas') {
    const therms = deliveredBtu / CONST.BTU_PER_THERM / (eff / 100);
    return { units: therms, unit: 'therms', co2: therms * CONST.LB_CO2_PER_THERM_GAS };
  }

  if (system.fuel === 'propane') {
    const gallons = deliveredBtu / CONST.BTU_PER_GAL_PROPANE / (eff / 100);
    return { units: gallons, unit: 'gal', co2: gallons * CONST.LB_CO2_PER_GAL_PROPANE };
  }

  if (system.fuel === 'oil') {
    const gallons = deliveredBtu / CONST.BTU_PER_GAL_OIL / (eff / 100);
    return { units: gallons, unit: 'gal', co2: gallons * CONST.LB_CO2_PER_GAL_OIL };
  }

  return { units: 0, unit: '', co2: 0 };
}

export function fuelPriceFor(system, prices) {
  if (system.fuel === 'electric') return safe(prices.electricity);
  if (system.fuel === 'gas') return safe(prices.gas);
  if (system.fuel === 'propane') return safe(prices.propane);
  if (system.fuel === 'oil') return safe(prices.oil);
  return 0;
}

/** Nominal total over `years`, escalating fuel cost by `Escalation` each year. */
export function multiYearTotal({ upfront, annualFuel, annualMaintenance = 0, escalation = 0.03, years = 10 }) {
  let total = safe(upfront);
  for (let y = 0; y < years; y += 1) {
    total += safe(annualFuel) * Math.pow(1 + safe(escalation), y) + safe(annualMaintenance);
  }
  return total;
}

export function paybackYears({ extraUpfront, annualSavings }) {
  if (!(annualSavings > 0) || !(extraUpfront > 0)) return extraUpfront <= 0 ? 0 : null;
  return extraUpfront / annualSavings;
}

/**
 * Full five-system comparison.
 *
 * @param input.systems  [{id, efficiency, install, rebate}] (missing fields fall back to defaults)
 * @param input.prices   {electricity $/kWh, gas $/therm, propane $/gal, oil $/gal}
 */
export function compareHeatingSystems({
  sqft = 2000,
  envelope = 0.4,
  hdd = 4500,
  gainFactor = 0.6,
  prices = FUEL_PRICES_DEFAULT,
  systems = [],
  backupShare = 0.1,
  escalation = 0.03,
  years = 10,
  baselineId = 'gas',
}) {
  const load = heatingLoad({ sqft, envelope, hdd, gainFactor });
  const merged = SYSTEMS.map((base) => {
    const override = systems.find((s) => s.id === base.id) || {};
    return {
      ...base,
      efficiency: safe(override.efficiency, base.defaultEff),
      install: safe(override.install, base.install),
      rebate: safe(override.rebate, 0),
    };
  });

  const rows = merged.map((system) => {
    const energy = systemEnergy(system, load.deliveredMbtu, { backupShare });
    const price = fuelPriceFor(system, prices);
    const annualFuel = energy.units * price;
    const annualTotal = annualFuel + system.maintenance;
    const upfront = Math.max(0, system.install - system.rebate);
    return {
      id: system.id,
      label: system.label,
      fuel: system.fuel,
      efficiency: system.efficiency,
      effUnit: system.effUnit,
      units: energy.units,
      unit: energy.unit,
      price,
      cop: energy.cop,
      annualFuel,
      annualMaintenance: system.maintenance,
      annualTotal,
      upfront,
      tenYear: multiYearTotal({
        upfront,
        annualFuel,
        annualMaintenance: system.maintenance,
        escalation,
        years,
      }),
      co2: energy.co2,
      lifespan: system.lifespan,
      note: system.note,
      isBaseline: system.id === baselineId,
    };
  });

  const baseline = rows.find((r) => r.isBaseline) || rows[0];

  rows.forEach((row) => {
    row.deltaAnnual = row.annualTotal - baseline.annualTotal;
    row.deltaTenYear = row.tenYear - baseline.tenYear;
    row.payback = paybackYears({
      extraUpfront: row.upfront - baseline.upfront,
      annualSavings: baseline.annualTotal - row.annualTotal,
    });
  });

  const cheapest = rows.reduce((a, b) => (a.annualTotal <= b.annualTotal ? a : b));

  return {
    load,
    rows,
    baselineId: baseline.id,
    cheapestId: cheapest.id,
    deliveredMbtu: load.deliveredMbtu,
  };
}

/**
 * Seasonal COP a heat pump needs to match a reference system's annual fuel cost.
 * With identical delivered heat:
 *   heat pump  $ = 293.07 / COP  x electricity $
 *   reference  $ = (10 / AFUE) x gas $ per therm   (etc.)
 * so  breakEvenCOP = 293.07 x electricity / reference $ per MMBtu
 */
export function breakEvenCop({ electricity, referenceCostPerMmbtu }) {
  if (!(referenceCostPerMmbtu > 0)) return null;
  return ((1e6 / CONST.BTU_PER_KWH) * Math.max(0, safe(electricity))) / referenceCostPerMmbtu;
}

/** $ per delivered MMBtu for any fuel at a given efficiency. */
export function costPerMmbtu({ fuel, price, efficiencyPct = 100 }) {
  const eff = Math.max(1, safe(efficiencyPct, 100)) / 100;
  const p = Math.max(0, safe(price));
  switch (fuel) {
    case 'electric':
      return ((1e6 / CONST.BTU_PER_KWH) * p) / eff;
    case 'gas':
      return (p * (1e6 / CONST.BTU_PER_THERM)) / eff;
    case 'propane':
      return (p * (1e6 / CONST.BTU_PER_GAL_PROPANE)) / eff;
    case 'oil':
      return (p * (1e6 / CONST.BTU_PER_GAL_OIL)) / eff;
    default:
      return 0;
  }
}

/* ------------------------------------------------------------------ *
 * Water heating
 * ------------------------------------------------------------------ */

export const WATER_HEATERS = [
  { id: 'electric-tank', label: 'Electric resistance tank', fuel: 'electric', uef: 0.9, install: 1350, lifespan: 12 },
  { id: 'heatpump', label: 'Heat pump water heater', fuel: 'electric', uef: 3.5, install: 4200, lifespan: 14 },
  { id: 'gas-tank', label: 'Natural gas tank', fuel: 'gas', uef: 0.6, install: 2100, lifespan: 11 },
  { id: 'gas-tankless', label: 'Gas tankless', fuel: 'gas', uef: 0.8, install: 3500, lifespan: 20 },
  { id: 'propane-tank', label: 'Propane tank', fuel: 'propane', uef: 0.6, install: 2400, lifespan: 11 },
];

/**
 * Energy delivered to the hot water itself.
 *   Btu/yr = gallons/day x 8.34 lb/gal x temperature rise x 365
 */
export function waterHeatingLoad({ gallonsPerDay = 60, inletF = 55, setpointF = 120 }) {
  const rise = Math.max(0, safe(setpointF, 120) - safe(inletF, 55));
  const btu = Math.max(0, safe(gallonsPerDay)) * 8.34 * rise * 365;
  return { btu, mbtu: btu / 1e6, rise };
}

export function waterHeaterComparison({
  gallonsPerDay = 60,
  inletF = 55,
  setpointF = 120,
  prices = FUEL_PRICES_DEFAULT,
  baselineId = 'electric-tank',
  escalation = 0.03,
  years = 10,
}) {
  const load = waterHeatingLoad({ gallonsPerDay, inletF, setpointF });

  const rows = WATER_HEATERS.map((unit) => {
    const efficiency = Math.max(0.1, unit.uef);
    let units;
    let unitName;
    let price;
    if (unit.fuel === 'electric') {
      units = load.btu / (CONST.BTU_PER_KWH * efficiency);
      unitName = 'kWh';
      price = safe(prices.electricity);
    } else if (unit.fuel === 'gas') {
      units = load.btu / (CONST.BTU_PER_THERM * efficiency);
      unitName = 'therms';
      price = safe(prices.gas);
    } else {
      units = load.btu / (CONST.BTU_PER_GAL_PROPANE * efficiency);
      unitName = 'gal';
      price = safe(prices.propane);
    }
    const annual = units * price;
    return {
      id: unit.id,
      label: unit.label,
      uef: unit.uef,
      fuel: unit.fuel,
      units,
      unit: unitName,
      annual,
      tenYear: multiYearTotal({ upfront: unit.install, annualFuel: annual, escalation, years }),
      install: unit.install,
      lifespan: unit.lifespan,
    };
  });

  const baseline = rows.find((r) => r.id === baselineId) || rows[0];
  rows.forEach((row) => {
    row.deltaAnnual = row.annual - baseline.annual;
    row.deltaTenYear = row.tenYear - baseline.tenYear;
    row.payback = paybackYears({
      extraUpfront: row.install - baseline.install,
      annualSavings: baseline.annual - row.annual,
    });
  });

  return { load, rows, baselineId: baseline.id };
}

/* ------------------------------------------------------------------ *
 * Formatting helpers (also used for pre-rendered tables)
 * ------------------------------------------------------------------ */

export function fmtMoney(value, digits = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function fmtNumber(value, digits = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtMoney2(value) {
  return fmtMoney(value, 2);
}
