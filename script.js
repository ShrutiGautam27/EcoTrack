/**
 * EcoTrack — India edition · v3 "Grove"
 * Private, client-side carbon footprint tracker.
 *
 * Modules
 *  - utils         small DOM / date / format helpers
 *  - Calc          India-calibrated emission factors + pure calculator
 *  - Store         localStorage persistence (same keys as v2 → existing data carries over)
 *  - Missions      daily challenges, XP, levels, streaks, badges
 *  - Sim           what-if scenario engine
 *  - Charts        Chart.js wrappers (theme-aware)
 *  - UI            views, modal, command palette, toasts, confetti, shortcuts
 */
'use strict';

/* ==========================================================================
   Utils
   ========================================================================== */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function parseISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function addDays(iso, n) {
  const d = parseISO(iso);
  d.setDate(d.getDate() + n);
  return localDate(d);
}
const today = () => localDate();

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function kg(v, digits) {
  v = Number(v) || 0;
  const d = digits ?? (Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2);
  return v.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
}
function mass(v) {
  // Friendly mass with automatic tonnes
  v = Number(v) || 0;
  if (Math.abs(v) >= 1000) return { n: (v / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 }), u: 't' };
  return { n: kg(v), u: 'kg' };
}
function fmtQty(q) {
  return Number(q).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}
function unitLabel(q, unit) {
  return Number(q) === 1 && unit === 'meals' ? 'meal' : unit;
}
function icon(id, cls = '') {
  return `<svg class="ic ${cls}" aria-hidden="true"><use href="#${id}"/></svg>`;
}
function prettyDate(iso, opts = { weekday: 'short', day: 'numeric', month: 'short' }) {
  return parseISO(iso).toLocaleDateString('en-IN', opts);
}
function relDay(iso) {
  const t = today();
  if (iso === t) return 'Today';
  if (iso === addDays(t, -1)) return 'Yesterday';
  return prettyDate(iso);
}
function uid(prefix = 'act') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}
function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ==========================================================================
   Calc — emission factors (India)
   ========================================================================== */
const Calc = (() => {
  const BENCHMARKS = {
    INDIA_NATIONAL_DAILY: 5.3,
    INDIA_HOUSEHOLD_DAILY: 3.0,
    GLOBAL_DAILY: 12.8
  };

  const SECTORS = {
    transport:   { label: 'Transport',   icon: 'i-car',   chips: [2, 5, 10, 20, 50] },
    electricity: { label: 'Electricity', icon: 'i-bolt',  chips: [1, 3, 5, 8, 12] },
    water:       { label: 'Water',       icon: 'i-drop',  chips: [10, 20, 50, 100, 200] },
    food:        { label: 'Food',        icon: 'i-food',  chips: [1, 2, 3] },
    waste:       { label: 'Waste',       icon: 'i-waste', chips: [0.25, 0.5, 1, 2] }
  };
  const SECTOR_KEYS = Object.keys(SECTORS);

  const F = {};
  function def(subType, category, short, label, unit, factor, factorUnit, scope, status, source, assumptions) {
    F[subType] = {
      subType, category, short, label, unit, factor, factorUnit, scope, status, source, assumptions,
      formula: `Quantity (${unit}) × ${factor} ${factorUnit.replace(/\s/g, '')}`
    };
  }

  // Electricity
  def('elec_grid_national', 'electricity', 'Grid electricity', 'National Grid Mix (CEA Average)', 'kWh', 0.6751, 'kg CO2 / kWh', 'Scope 2 (Indirect Grid)', 'Verified Government Source',
    'Central Electricity Authority (CEA), Ministry of Power, GoI: CO2 Baseline Database for the Indian Power Sector, Version 22.0 (2024).',
    'National weighted average operating grid emission factor reflecting thermal, hydro, nuclear and renewable generation.');
  def('elec_solar_rooftop', 'electricity', 'Rooftop solar', 'Rooftop Solar / Clean Power Offset', 'kWh', 0, 'kg CO2 / kWh', 'Scope 2 (Indirect Grid)', 'Verified Operational Zero',
    'GHG Protocol Scope 2 Guidance for onsite solar generation.',
    'Zero operational emissions during generation. Embodied panel manufacturing emissions are Scope 3.');

  // Transport
  def('trans_petrol_2w', 'transport', 'Petrol scooter / bike', 'Petrol 2-Wheeler (Motorcycle / Scooter)', 'km', 0.0412, 'kg CO2 / km', 'Scope 1 (Direct Tailpipe)', 'Verified Empirical Baseline',
    'ARAI / ICCT India / India GHG Program technical reports.',
    'Average 100–125cc commuter two-wheeler, ~48–52 km/L real-world fuel economy.');
  def('trans_ev_2w', 'transport', 'Electric scooter', 'Electric 2-Wheeler (EV Scooter)', 'km', 0.0203, 'kg CO2 / km', 'Scope 2 (Indirect Grid)', 'Verified Grid Lifecycle Model',
    'ARAI EV energy consumption ratings + CEA Grid Factor v22.0.',
    '~0.030 kWh/km at the wall × 0.6751 kg CO2/kWh national grid intensity.');
  def('trans_petrol_car', 'transport', 'Petrol car', 'Petrol Car (Compact Hatchback)', 'km', 0.13, 'kg CO2 / km', 'Scope 1 (Direct Tailpipe)', 'Verified Empirical Baseline',
    'ARAI AIS-137 / BEE Star Labeling / India GHG Program.',
    'Average sub-4m petrol hatchback (1.0–1.2L engine, real-world ~16–18 km/L).');
  def('trans_diesel_car', 'transport', 'Diesel car / SUV', 'Diesel Car (Sedan / Compact SUV)', 'km', 0.155, 'kg CO2 / km', 'Scope 1 (Direct Tailpipe)', 'Verified Empirical Baseline',
    'ARAI AIS-137 / BEE Star Labeling / India GHG Program.',
    'Average Indian diesel passenger vehicle (~1.5L engine, ~16–17 km/L real-world).');
  def('trans_ev_car', 'transport', 'Electric car', 'Electric Car (EV Passenger Car)', 'km', 0.0945, 'kg CO2 / km', 'Scope 2 (Indirect Grid)', 'Verified Grid Lifecycle Model',
    'BEE EV Rating + CEA Grid Factor v22.0.',
    '~0.140 kWh/km average consumption charged on the national grid mix.');
  def('trans_auto_cng', 'transport', 'CNG auto-rickshaw', 'Auto-Rickshaw (CNG Shared / Solo)', 'km', 0.035, 'kg CO2 / pass-km', 'Scope 1 (Direct Tailpipe)', 'Illustrative Model Estimate',
    'ARAI / MoPNG / TERI Urban Mobility Studies.',
    'CNG 3-wheeler (~0.070 kg CO2/vehicle-km) allocated per passenger under typical urban occupancy.');
  def('trans_city_bus', 'transport', 'City bus', 'City Bus (Transit Diesel / CNG)', 'km', 0.018, 'kg CO2 / pass-km', 'Scope 1 (Direct Tailpipe)', 'Illustrative Model Estimate',
    'BEE / Shakti Sustainable Energy Foundation / India GHG Program.',
    'Average urban bus emissions per passenger-km at ~35–40 passengers occupancy.');
  def('trans_metro_train', 'transport', 'Metro / local train', 'Metro Rail / Electric Suburban Train', 'km', 0.015, 'kg CO2 / pass-km', 'Scope 2 (Indirect Grid)', 'Verified Transit Report',
    'Delhi Metro Rail Corporation (DMRC) Sustainability Disclosures / Indian Railways Electric Traction.',
    'Electric traction mass-transit per passenger-km including regenerative braking recovery.');
  def('trans_active_walk_cycle', 'transport', 'Walk / cycle', 'Walking / Bicycle (Active Mobility)', 'km', 0, 'kg CO2 / km', 'Direct Operational Zero', 'Verified Operational Zero',
    'UNEP / IPCC Guidelines for National Greenhouse Gas Inventories.',
    'Zero direct operational greenhouse gas emissions.');

  // Water
  def('water_municipal_cold', 'water', 'Tap water', 'Municipal Tap Water (Pumping & Supply)', 'litres', 0.00024, 'kg CO2 / litre', 'Scope 2 (Indirect Grid)', 'Illustrative Model Estimate',
    'CPHEEO / Jal Jeevan Mission Urban Water Pumping Benchmarks.',
    'Extraction, treatment and distribution pumping at ~0.35 kWh per 1,000 L × 0.6751 CEA grid factor.');
  def('water_geyser_hot', 'water', 'Geyser hot water', 'Heated Water (Electric Geyser Shower/Bath)', 'litres', 0.0236, 'kg CO2 / litre', 'Scope 2 (Indirect Grid)', 'Illustrative Model Estimate',
    'Thermodynamic specific heat calculation + BEE 4-star geyser efficiency + CEA Grid Factor.',
    'Heating water 20°C → 50°C needs ~0.035 kWh/L × 0.6751 kg CO2/kWh.');

  // Food
  def('food_veg_thali', 'food', 'Veg thali', 'Traditional Vegetarian Meal (Dal / Roti / Rice / Sabzi)', 'meals', 0.7, 'kg CO2e / meal', 'Scope 3 (Supply Chain / Agriculture)', 'Illustrative Literature Benchmark',
    'ICAR Nutritional Footprint Studies / Poore & Nemecek (Science 2018) adapted for Indian vegetarian diet.',
    'Pulses, local grains and seasonal vegetables with minimal processed ingredients.');
  def('food_lacto_veg', 'food', 'Paneer / dairy meal', 'Lacto-Vegetarian Meal (Dairy / Paneer / Ghee Rich)', 'meals', 1.3, 'kg CO2e / meal', 'Scope 3 (Supply Chain / Agriculture)', 'Illustrative Literature Benchmark',
    'Poore & Nemecek (Science 2018) / CSTEP agricultural emission models.',
    'Includes paneer, milk, curd or ghee with associated bovine enteric fermentation emissions.');
  def('food_nonveg_chicken', 'food', 'Chicken / egg / fish', 'Non-Vegetarian Meal (Chicken / Egg / Fish Thali)', 'meals', 2.1, 'kg CO2e / meal', 'Scope 3 (Supply Chain / Agriculture)', 'Illustrative Literature Benchmark',
    'Our World in Data / Poore & Nemecek (2018) poultry footprint.',
    'Moderate portions of poultry, farmed egg or freshwater fish with standard sides.');
  def('food_redmeat_mutton', 'food', 'Mutton / red meat', 'Red Meat Meal (Mutton / Goat / Lamb)', 'meals', 4.5, 'kg CO2e / meal', 'Scope 3 (Supply Chain / Agriculture)', 'Illustrative Literature Benchmark',
    'IPCC / Poore & Nemecek (2018) small ruminant meat metrics.',
    'High feed-conversion ratio and enteric methane output of ruminant meat.');

  // Waste
  def('waste_mixed_dumpsite', 'waste', 'Mixed waste to landfill', 'Mixed Municipal Waste (Sent to Dumpsite / Landfill)', 'kg', 0.52, 'kg CO2e / kg', 'Scope 3 (Waste Lifecycle)', 'Illustrative Municipal Benchmark',
    'CPCB / MoEFCC Swachh Bharat Municipal Solid Waste Studies.',
    'Unsegregated waste decomposing anaerobically at open dumpsites, producing methane.');
  def('waste_recycled_dry', 'waste', 'Recycled dry waste', 'Segregated Recycled Dry Waste (Paper / Plastic / Metal)', 'kg', 0.05, 'kg CO2e / kg', 'Scope 3 (Waste Lifecycle)', 'Illustrative Municipal Benchmark',
    'CPCB / TERI Waste Recycling Material Balance.',
    'Dry recyclables via formal/informal recyclers (kabadiwala), incl. transit and baling.');
  def('waste_compost_wet', 'waste', 'Composted wet waste', 'Home Composted Organic Wet Waste', 'kg', 0.08, 'kg CO2e / kg', 'Scope 3 (Waste Lifecycle)', 'Illustrative Municipal Benchmark',
    'IPCC Waste Guidelines for Biological Treatment.',
    'Aerobic home composting with turning, minimal biogenic emissions.');

  function calculate(subType, rawQty) {
    const f = F[subType];
    if (!f) throw new Error(`Unknown activity type "${subType}"`);
    const quantity = Number(rawQty);
    if (!isFinite(quantity) || quantity <= 0) throw new Error('Enter an amount greater than zero.');
    const emissionsKg = Math.round(quantity * f.factor * 10000) / 10000;
    return {
      ...f, quantity, emissionsKg,
      formulaText: `${fmtQty(quantity)} ${f.unit} × ${f.factor} ${f.factorUnit} = ${emissionsKg.toFixed(3)} kg CO2e`
    };
  }

  const byCategory = cat => Object.values(F).filter(f => f.category === cat);
  const shortLabel = rec => (F[rec.subType] && F[rec.subType].short) || rec.subTypeLabel || rec.subType;
  const isVerified = status => /verified/i.test(status || '');

  return { BENCHMARKS, SECTORS, SECTOR_KEYS, FACTORS: F, calculate, byCategory, shortLabel, isVerified };
})();
window.EcoCalculators = Calc;

/* ==========================================================================
   Store — localStorage
   ========================================================================== */
const Store = (() => {
  const K = {
    acts: 'ecotrack_india_activities_v1',
    settings: 'ecotrack_india_settings_v1',
    missions: 'ecotrack_india_missions_v1'
  };
  const DEFAULT_SETTINGS = { theme: 'system', name: '', target: 3 };

  function read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { console.error('EcoTrack: storage write failed', e); return false; }
  }

  function valid(a) {
    return a && typeof a.id === 'string' && a.id &&
      typeof a.category === 'string' && typeof a.subType === 'string' &&
      typeof a.quantity === 'number' && isFinite(a.quantity) && a.quantity > 0 &&
      typeof a.unit === 'string' &&
      typeof a.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.date) &&
      typeof a.emissionsKg === 'number' && isFinite(a.emissionsKg) && a.emissionsKg >= 0;
  }

  let cache = null;
  function all() {
    if (cache) return cache;
    const list = read(K.acts, []);
    cache = Array.isArray(list) ? list.filter(valid) : [];
    return cache;
  }
  function save(list) {
    cache = list.filter(valid);
    return write(K.acts, cache);
  }

  function build(subType, qty, date, notes = '', extra = {}) {
    const c = Calc.calculate(subType, qty);
    return {
      id: uid(extra.isDemo ? 'demo' : 'act'),
      category: c.category,
      subType: c.subType,
      subTypeLabel: c.label,
      quantity: c.quantity,
      unit: c.unit,
      date,
      emissionFactor: c.factor,
      factorUnit: c.factorUnit,
      emissionsKg: c.emissionsKg,
      scope: c.scope,
      status: c.status,
      source: c.source,
      assumptions: c.assumptions,
      formula: c.formulaText,
      notes: notes || '',
      createdAt: new Date().toISOString(),
      ...extra
    };
  }

  function add(rec) {
    const list = all().slice();
    list.unshift(rec);
    save(list);
    Missions.touch();
    return rec;
  }
  function update(id, rec) {
    const list = all().slice();
    const i = list.findIndex(a => a.id === id);
    if (i < 0) return null;
    list[i] = { ...rec, id, createdAt: list[i].createdAt, isDemo: list[i].isDemo, updatedAt: new Date().toISOString() };
    save(list);
    return list[i];
  }
  function remove(id) {
    const list = all();
    const rec = list.find(a => a.id === id);
    if (!rec) return null;
    save(list.filter(a => a.id !== id));
    return rec;
  }
  function restore(rec) {
    const list = all().slice();
    if (!list.some(a => a.id === rec.id)) list.push(rec);
    save(list);
  }
  function removeDemo() {
    const list = all();
    const kept = list.filter(a => !a.isDemo);
    save(kept);
    return list.length - kept.length;
  }
  function clear() {
    cache = [];
    try { localStorage.removeItem(K.acts); } catch (e) {}
  }

  /* Deterministic-ish demo generator: 21 days of realistic urban Indian life */
  function seedDemo() {
    removeDemo();
    let seed = 42;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const pick = arr => arr[Math.floor(rnd() * arr.length)];
    const list = all().slice();
    const t = today();
    let count = 0;
    const push = (subType, qty, date, notes) => {
      list.push(build(subType, Math.round(qty * 10) / 10, date, `[Demo] ${notes}`, { isDemo: true }));
      count++;
    };
    for (let i = 20; i >= 0; i--) {
      const date = addDays(t, -i);
      const dow = parseISO(date).getDay();
      const weekend = dow === 0 || dow === 6;
      if (!weekend) {
        const mode = pick(['trans_metro_train', 'trans_metro_train', 'trans_petrol_2w', 'trans_city_bus', 'trans_auto_cng']);
        push(mode, 14 + rnd() * 10, date, 'Office commute');
      } else if (rnd() > .4) {
        push(pick(['trans_petrol_car', 'trans_petrol_2w', 'trans_active_walk_cycle']), 6 + rnd() * 18, date, 'Weekend errands');
      }
      // per-person share of household power; slowly improving over the 3 weeks
      push('elec_grid_national', ((weekend ? 1.3 : 0.9) + rnd() * 0.9) * (1 + i / 24), date, 'My share of household power');
      const meal = pick(['food_veg_thali', 'food_veg_thali', 'food_veg_thali', 'food_lacto_veg']);
      push(meal, rnd() > .5 ? 2 : 1, date, meal === 'food_veg_thali' ? 'Dal-roti-sabzi thali' : 'Paneer & curd meal');
      if (rnd() > (i > 7 ? .7 : .9)) push(pick(['food_nonveg_chicken', 'food_nonveg_chicken', 'food_redmeat_mutton']), 1, date, 'Dinner out');
      if (rnd() > .45) push('water_geyser_hot', 12 + rnd() * 16, date, 'Morning hot water');
      if (rnd() > .55) push(pick(['waste_recycled_dry', 'waste_mixed_dumpsite', 'waste_compost_wet']), .4 + rnd() * 1.2, date, 'Household waste');
    }
    save(list);
    return count;
  }

  function settings() { return { ...DEFAULT_SETTINGS, ...read(K.settings, {}) }; }
  function saveSettings(patch) {
    const next = { ...settings(), ...patch };
    write(K.settings, next);
    return next;
  }

  function stats() {
    const raw = (() => { try { return localStorage.getItem(K.acts) || ''; } catch (e) { return ''; } })();
    const list = all();
    return { total: list.length, demo: list.filter(a => a.isDemo).length, bytes: new Blob([raw]).size };
  }

  function exportBackup() {
    return {
      app: 'EcoTrack', version: 3, exportedAt: new Date().toISOString(),
      activities: all(), missions: read(K.missions, null), settings: settings()
    };
  }
  function importBackup(data) {
    if (!data || !Array.isArray(data.activities)) throw new Error('This file is not an EcoTrack backup.');
    const list = all().slice();
    const ids = new Set(list.map(a => a.id));
    let added = 0;
    data.activities.forEach(a => {
      if (valid(a) && !ids.has(a.id)) { list.push(a); ids.add(a.id); added++; }
    });
    save(list);
    if (data.missions && typeof data.missions === 'object') {
      const cur = Missions.state();
      if ((data.missions.totalPoints || 0) > (cur.totalPoints || 0)) write(K.missions, data.missions);
    }
    if (data.settings && typeof data.settings === 'object') {
      const { name, target } = data.settings;
      const patch = {};
      if (typeof name === 'string') patch.name = name.slice(0, 30);
      if (typeof target === 'number' && target >= 1 && target <= 10) patch.target = target;
      saveSettings(patch);
    }
    return added;
  }

  return { K, read, write, all, add, build, update, remove, restore, removeDemo, clear, seedDemo, settings, saveSettings, stats, exportBackup, importBackup };
})();
window.EcoStorage = Store;

/* ==========================================================================
   Missions — XP, levels, streaks, badges
   ========================================================================== */
const Missions = (() => {
  const CATALOG = [
    { id: 'm_metro_commute',  title: 'Transit Pioneer',       desc: 'Take the metro, local train or bus instead of a car or cab.',             category: 'transport',   points: 30, icon: '🚇' },
    { id: 'm_active_mobility', title: 'Walk the Last Mile',   desc: 'Walk or cycle for an errand under 3 km instead of using a vehicle.',      category: 'transport',   points: 30, icon: '🚲' },
    { id: 'm_unplug_phantom', title: 'Phantom Power Purge',   desc: 'Unplug standby electronics and chargers; switch off unused lights.',      category: 'electricity', points: 25, icon: '🔌' },
    { id: 'm_ac_24',          title: 'Cool at 24°C',          desc: 'Set the AC to 24°C or higher (BEE default) — or use a fan instead.',      category: 'electricity', points: 25, icon: '❄️' },
    { id: 'm_plant_thali',    title: 'Plant-Forward Day',     desc: 'Keep every meal fully vegetarian — dal, sabzi, roti, rice.',              category: 'food',        points: 35, icon: '🌱' },
    { id: 'm_local_produce',  title: 'Mandi Fresh',           desc: 'Buy local, seasonal produce from a sabzi mandi or neighbourhood vendor.', category: 'food',        points: 20, icon: '🥕' },
    { id: 'm_geyser_saver',   title: 'Geyser Saver',          desc: 'Keep hot water under 15 litres, or switch the geyser off once heated.',   category: 'water',       points: 20, icon: '💧' },
    { id: 'm_bucket_bath',    title: 'Bucket over Shower',    desc: 'Choose a bucket bath — it typically uses less than half the water.',      category: 'water',       points: 15, icon: '🪣' },
    { id: 'm_zero_disposable', title: 'Refuse Single-Use',    desc: 'Skip plastic chai cups, carry bags and disposable cutlery today.',         category: 'waste',       points: 25, icon: '🛍️' },
    { id: 'm_segregate',      title: 'Segregate at Source',   desc: 'Separate wet, dry and reject waste before handing it over.',              category: 'waste',       points: 20, icon: '♻️' }
  ];

  const LEVELS = [
    { min: 0,   title: 'Seedling' },
    { min: 60,  title: 'Sprout' },
    { min: 150, title: 'Sapling' },
    { min: 300, title: 'Young Tree' },
    { min: 500, title: 'Grove Keeper' },
    { min: 800, title: 'Forest Guardian' }
  ];

  function state() {
    const s = Store.read(Store.K.missions, null);
    const base = { history: {}, totalPoints: 0, streakDays: 0, lastActiveDate: null };
    return s && typeof s === 'object' ? { ...base, ...s, history: s.history || {} } : base;
  }
  const save = s => Store.write(Store.K.missions, s);

  function bumpStreak(s, day) {
    if (s.lastActiveDate === day) return;
    s.streakDays = s.lastActiveDate === addDays(day, -1) ? (s.streakDays || 0) + 1 : 1;
    s.lastActiveDate = day;
  }
  function touch() {
    const s = state();
    bumpStreak(s, today());
    save(s);
  }
  /* Consecutive active days (logged an activity or completed a mission), ending today or yesterday */
  function streak(s = state()) {
    const active = new Set(Store.all().map(a => a.date));
    Object.entries(s.history).forEach(([d, l]) => { if (Array.isArray(l) && l.length) active.add(d); });
    let d = today();
    if (!active.has(d)) d = addDays(d, -1);
    let n = 0;
    while (active.has(d)) { n++; d = addDays(d, -1); }
    return n;
  }
  const isDone = (id, day = today(), s = state()) => Array.isArray(s.history[day]) && s.history[day].includes(id);
  const doneToday = (s = state()) => (s.history[today()] || []).length;

  function level(points) {
    let idx = 0;
    LEVELS.forEach((l, i) => { if (points >= l.min) idx = i; });
    const cur = LEVELS[idx];
    const next = LEVELS[idx + 1] || null;
    const progress = next ? Math.round(((points - cur.min) / (next.min - cur.min)) * 100) : 100;
    return { index: idx, title: cur.title, min: cur.min, next, progress };
  }

  function toggle(id) {
    const s = state();
    const m = CATALOG.find(x => x.id === id);
    if (!m) return null;
    const day = today();
    s.history[day] = s.history[day] || [];
    const before = level(s.totalPoints).index;
    let completed;
    if (s.history[day].includes(id)) {
      s.history[day] = s.history[day].filter(x => x !== id);
      s.totalPoints = Math.max(0, s.totalPoints - m.points);
      completed = false;
    } else {
      s.history[day].push(id);
      s.totalPoints += m.points;
      bumpStreak(s, day);
      completed = true;
    }
    save(s);
    const after = level(s.totalPoints);
    return { completed, mission: m, points: s.totalPoints, leveledUp: after.index > before, level: after };
  }

  /* Order missions so the "featured" one rotates daily */
  function featuredOrder() {
    const n = parseISO(today()).getTime() / 86400000;
    const off = Math.floor(n) % CATALOG.length;
    return CATALOG.slice(off).concat(CATALOG.slice(0, off));
  }

  function badges(acts, s = state()) {
    const sum = (filter, field = 'quantity') => acts.filter(filter).reduce((t, a) => t + a[field], 0);
    const greenKm = sum(a => ['trans_metro_train', 'trans_city_bus', 'trans_active_walk_cycle', 'trans_ev_2w'].includes(a.subType));
    const vegMeals = sum(a => a.subType === 'food_veg_thali');
    const target = Store.settings().target;
    const byDay = {};
    acts.forEach(a => { byDay[a.date] = byDay[a.date] || { kg: 0, n: 0 }; byDay[a.date].kg += a.emissionsKg; byDay[a.date].n++; });
    const underDays = Object.values(byDay).filter(d => d.n >= 3 && d.kg <= target).length;
    const st = Math.max(streak(s), s.streakDays || 0);
    const missionsDone = Object.values(s.history).reduce((t, d) => t + (d ? d.length : 0), 0);

    const list = [
      { id: 'first_steps', icon: '👣', title: 'First Steps',    desc: 'Log your first activity',             cur: acts.length,     goal: 1 },
      { id: 'first_light', icon: '✨', title: 'First Light',    desc: 'Complete your first mission',          cur: missionsDone,    goal: 1 },
      { id: 'under_budget', icon: '🎯', title: 'Under Budget',  desc: 'Finish 3 full days under your target', cur: underDays,       goal: 3 },
      { id: 'transit_titan', icon: '🚇', title: 'Transit Titan', desc: 'Travel 100 km by low-carbon modes',   cur: greenKm,         goal: 100 },
      { id: 'plant_power', icon: '🥗', title: 'Plant Power',    desc: 'Log 20 vegetarian thalis',             cur: vegMeals,        goal: 20 },
      { id: 'streak_3',    icon: '🔥', title: 'On a Roll',      desc: 'Keep a 3-day streak',                  cur: st,              goal: 3 },
      { id: 'streak_7',    icon: '🌟', title: 'Week Warrior',   desc: 'Keep a 7-day streak',                  cur: st,              goal: 7 },
      { id: 'century',     icon: '🏆', title: 'Century Club',   desc: 'Earn 100 XP',                          cur: s.totalPoints,   goal: 100 },
      { id: 'devotee',     icon: '📒', title: 'Data Devotee',   desc: 'Log 50 activities',                    cur: acts.length,     goal: 50 },
      { id: 'netzero',     icon: '🌍', title: 'Net-Zero Pioneer', desc: 'Earn 500 XP',                        cur: s.totalPoints,   goal: 500 }
    ];
    return list.map(b => ({ ...b, unlocked: b.cur >= b.goal, pct: Math.min(100, Math.round((b.cur / b.goal) * 100)) }));
  }

  return { CATALOG, LEVELS, state, touch, streak, isDone, doneToday, level, toggle, featuredOrder, badges };
})();
window.EcoMissions = Missions;

/* ==========================================================================
   Sim — scenario engine
   ========================================================================== */
const Sim = (() => {
  const PRESETS = [
    { id: 'car_metro',   icon: '🚇', title: 'Car → Metro',            desc: '15 km daily commute',          a: ['trans_petrol_car', 15],   b: ['trans_metro_train', 15] },
    { id: 'bike_ev',     icon: '🛵', title: 'Petrol scooter → EV',     desc: '20 km a day on two wheels',    a: ['trans_petrol_2w', 20],    b: ['trans_ev_2w', 20] },
    { id: 'diesel_bus',  icon: '🚌', title: 'Diesel SUV → City bus',   desc: '20 km daily trip',             a: ['trans_diesel_car', 20],   b: ['trans_city_bus', 20] },
    { id: 'ac_smart',    icon: '❄️', title: 'Smarter AC use',          desc: '24°C setting, 2 h less a day',  a: ['elec_grid_national', 12], b: ['elec_grid_national', 9] },
    { id: 'grid_solar',  icon: '☀️', title: 'Add 40% rooftop solar',   desc: '10 kWh/day home use',          a: ['elec_grid_national', 10], b: ['elec_grid_national', 6] },
    { id: 'mutton_veg',  icon: '🥗', title: 'Mutton → Veg thali',      desc: 'One meal a day',               a: ['food_redmeat_mutton', 1], b: ['food_veg_thali', 1] },
    { id: 'geyser_less', icon: '🚿', title: 'Shorter hot showers',     desc: '40 L → 15 L geyser water',     a: ['water_geyser_hot', 40],   b: ['water_geyser_hot', 15] },
    { id: 'landfill_compost', icon: '🌿', title: 'Compost kitchen waste', desc: '1 kg wet waste a day',     a: ['waste_mixed_dumpsite', 1], b: ['waste_compost_wet', 1] }
  ];

  function run(subA, qtyA, subB, qtyB, days) {
    const fa = Calc.FACTORS[subA], fb = Calc.FACTORS[subB];
    const ea = (Number(qtyA) || 0) * fa.factor * days;
    const eb = (Number(qtyB) || 0) * fb.factor * days;
    const avoided = ea - eb;
    const pct = ea > 0 ? (avoided / ea) * 100 : 0;
    const pos = Math.max(0, avoided);
    return {
      ea, eb, avoided, pct,
      trees: pos / 20,            // ~20 kg CO2 absorbed per young tree per year
      carKm: pos / 0.13,          // petrol hatchback km
      phones: pos / 0.008,        // smartphone full charges
      indianDays: pos / Calc.BENCHMARKS.INDIA_NATIONAL_DAILY
    };
  }
  const yearly = p => run(p.a[0], p.a[1], p.b[0], p.b[1], 365).avoided;

  return { PRESETS, run, yearly };
})();
window.EcoSimulator = Sim;

/* ==========================================================================
   Data helpers
   ========================================================================== */
const Data = {
  inRange(acts, days) {
    if (days === 'all') return acts;
    const start = addDays(today(), -(days - 1));
    return acts.filter(a => a.date >= start && a.date <= today());
  },
  byDay(acts) {
    const m = {};
    acts.forEach(a => { m[a.date] = (m[a.date] || 0) + a.emissionsKg; });
    return m;
  },
  bySector(acts) {
    const m = Object.fromEntries(Calc.SECTOR_KEYS.map(k => [k, 0]));
    acts.forEach(a => { if (m[a.category] !== undefined) m[a.category] += a.emissionsKg; });
    return m;
  },
  total: acts => acts.reduce((t, a) => t + a.emissionsKg, 0),
  /* average per *logged* day */
  dailyAvg(acts) {
    const days = new Set(acts.map(a => a.date)).size;
    return days ? Data.total(acts) / days : 0;
  },
  rangeStart(acts, range) {
    if (range !== 'all') return addDays(today(), -(range - 1));
    if (!acts.length) return today();
    return acts.reduce((m, a) => (a.date < m ? a.date : m), today());
  }
};

/* ==========================================================================
   Charts
   ========================================================================== */
const Charts = (() => {
  const inst = {};
  const ready = () => typeof window.Chart !== 'undefined';
  function kill(key) { if (inst[key]) { try { inst[key].destroy(); } catch (e) {} delete inst[key]; } }
  const killAll = () => Object.keys(inst).forEach(kill);

  function base() {
    return {
      ink: cssVar('--ink'), muted: cssVar('--muted'), line: cssVar('--line'), surface: cssVar('--surface'),
      font: "'Plus Jakarta Sans', system-ui, sans-serif"
    };
  }
  function tooltip(t) {
    return {
      backgroundColor: t.ink, titleColor: t.surface, bodyColor: t.surface,
      padding: 10, cornerRadius: 10, displayColors: true, boxPadding: 4,
      titleFont: { family: t.font, weight: '700' }, bodyFont: { family: t.font }
    };
  }

  function trend(canvas, acts, range, target) {
    if (!ready()) return;
    kill('trend');
    const t = base();
    const start = Data.rangeStart(acts, range);
    let days = Math.round((parseISO(today()) - parseISO(start)) / 86400000) + 1;
    days = Math.max(days, 7);
    const dates = Array.from({ length: days }, (_, i) => addDays(today(), -(days - 1 - i)));
    const labels = dates.map(d => prettyDate(d, days > 45 ? { day: 'numeric', month: 'short' } : { weekday: days <= 7 ? 'short' : undefined, day: 'numeric', month: 'short' }));
    const map = {};
    acts.forEach(a => { (map[a.date] = map[a.date] || {})[a.category] = ((map[a.date] || {})[a.category] || 0) + a.emissionsKg; });

    const datasets = Calc.SECTOR_KEYS.map(k => ({
      type: 'bar', label: Calc.SECTORS[k].label, stack: 's',
      data: dates.map(d => +(((map[d] || {})[k]) || 0).toFixed(3)),
      backgroundColor: cssVar(`--c-${k}`), borderRadius: 4, borderSkipped: false,
      maxBarThickness: 34
    }));
    datasets.push({
      type: 'line', label: 'Your target', data: dates.map(() => target),
      borderColor: t.ink, borderDash: [5, 5], borderWidth: 1.5, pointRadius: 0, fill: false, order: -1
    });

    inst.trend = new Chart(canvas, {
      data: { labels, datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        animation: { duration: reducedMotion() ? 0 : 600 },
        plugins: {
          legend: { position: 'bottom', labels: { color: t.muted, usePointStyle: true, pointStyle: 'rectRounded', boxWidth: 8, font: { family: t.font, size: 12 } } },
          tooltip: {
            ...tooltip(t),
            filter: item => item.raw > 0 || item.dataset.type === 'line',
            callbacks: {
              label: c => ` ${c.dataset.label}: ${kg(c.raw)} kg`,
              footer: items => {
                const sum = items.filter(i => i.dataset.type !== 'line').reduce((s, i) => s + i.raw, 0);
                return `Total: ${kg(sum)} kg CO₂e`;
              }
            }
          }
        },
        scales: {
          x: { stacked: true, grid: { display: false }, ticks: { color: t.muted, font: { family: t.font, size: 11 }, maxRotation: 0, autoSkip: true, maxTicksLimit: days > 14 ? 10 : 14 } },
          y: { stacked: true, beginAtZero: true, grid: { color: t.line }, border: { display: false }, ticks: { color: t.muted, font: { family: t.font, size: 11 }, callback: v => `${v} kg` } }
        }
      }
    });
  }

  function donut(canvas, sectorTotals) {
    if (!ready()) return;
    kill('donut');
    const t = base();
    const keys = Calc.SECTOR_KEYS;
    const total = keys.reduce((s, k) => s + sectorTotals[k], 0);
    inst.donut = new Chart(canvas, {
      type: 'doughnut',
      data: {
        labels: keys.map(k => Calc.SECTORS[k].label),
        datasets: [{
          data: keys.map(k => +sectorTotals[k].toFixed(3)),
          backgroundColor: keys.map(k => cssVar(`--c-${k}`)),
          borderColor: t.surface, borderWidth: 3, hoverOffset: 6, borderRadius: 6, spacing: 1
        }]
      },
      options: {
        responsive: true, maintainAspectRatio: false, cutout: '70%',
        animation: { duration: reducedMotion() ? 0 : 700 },
        plugins: {
          legend: { display: false },
          tooltip: { ...tooltip(t), callbacks: { label: c => ` ${kg(c.raw)} kg · ${total ? ((c.raw / total) * 100).toFixed(1) : 0}%` } }
        }
      }
    });
  }

  return { trend, donut, kill, killAll };
})();

/* ==========================================================================
   Grove illustration (procedural SVG)
   ========================================================================== */
function groveSVG(stage, health, opts = {}) {
  // stage 0..5, health: thriving | steady | struggling | idle
  const W = 200, baseY = 168;
  const h = 72 + stage * 15;
  const leafCount = 4 + stage * 2;
  const leafColor = health === 'struggling' ? 'var(--leaf-sick)' : 'var(--leaf-1)';
  const leafColor2 = health === 'struggling' ? 'var(--leaf-sick)' : 'var(--leaf-2)';
  const droop = health === 'struggling' ? 18 : 0;
  const stemX = t => 100 + Math.sin(t * Math.PI * 1.2) * (6 + stage);
  let stem = `M100 ${baseY}`;
  for (let i = 1; i <= 12; i++) {
    const t = i / 12;
    stem += ` L${stemX(t).toFixed(1)} ${(baseY - t * h).toFixed(1)}`;
  }
  let leaves = '';
  for (let i = 0; i < leafCount; i++) {
    const t = 0.18 + (i / leafCount) * 0.78;
    const x = stemX(t), y = baseY - t * h;
    const right = i % 2 === 0;
    const size = (1.05 + stage * 0.06) * (1.15 - t * 0.4);
    const ang = right ? -28 + droop : 208 - droop;
    leaves += `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${ang}) scale(${size.toFixed(2)})"><path class="leaf" style="animation-delay:${(i * 60)}ms" d="M0 0 C 9 -11, 26 -11, 34 0 C 26 11, 9 11, 0 0Z" fill="${i % 3 === 0 ? leafColor2 : leafColor}"/><path d="M2 0 L28 0" stroke="rgba(0,0,0,.12)" stroke-width="1"/></g>`;
  }
  // top bud / flowers
  const topX = stemX(1), topY = baseY - h;
  let crown = `<g transform="translate(${topX.toFixed(1)} ${topY.toFixed(1)}) rotate(-90) scale(${(0.6 + stage * 0.06).toFixed(2)})"><path class="leaf" d="M0 0 C 9 -11, 26 -11, 34 0 C 26 11, 9 11, 0 0Z" fill="${leafColor2}"/></g>`;
  if (stage >= 3 && health !== 'struggling') {
    const flowers = stage >= 5 ? [0.9, 0.62, 0.38] : stage >= 4 ? [0.9, 0.55] : [0.92];
    flowers.forEach((t, i) => {
      const fx = stemX(t) + (i % 2 ? -16 : 16), fy = baseY - t * h - 6;
      let petals = '';
      for (let p = 0; p < 5; p++) petals += `<ellipse cx="0" cy="-5" rx="3.4" ry="5" transform="rotate(${p * 72})" fill="${i === 0 ? 'var(--accent)' : 'var(--sun)'}" opacity=".9"/>`;
      crown += `<g transform="translate(${fx.toFixed(1)} ${fy.toFixed(1)})"><g class="leaf bloom" style="animation-delay:${400 + i * 120}ms">${petals}<circle r="2.6" fill="var(--sun)"/></g></g>`;
    });
  }
  const sun = health === 'thriving'
    ? `<g transform="translate(160 34)"><g class="sun-rays">${Array.from({ length: 8 }, (_, i) => `<rect x="-1.5" y="-22" width="3" height="7" rx="1.5" fill="var(--sun)" transform="rotate(${i * 45})" opacity=".7"/>`).join('')}</g><circle r="11" fill="var(--sun)"/></g>`
    : health === 'struggling'
      ? `<g transform="translate(152 36)" fill="var(--muted)" opacity=".45"><circle cx="-10" cy="4" r="9"/><circle cx="2" cy="-2" r="12"/><circle cx="14" cy="5" r="8"/><rect x="-18" y="4" width="40" height="10" rx="5"/></g>`
      : '';
  const ground = `<ellipse cx="100" cy="${baseY + 4}" rx="${54 + stage * 6}" ry="10" fill="var(--soil)" opacity=".25"/><path d="M${70 - stage * 3} ${baseY + 2} Q100 ${baseY - 12} ${130 + stage * 3} ${baseY + 2} Z" fill="var(--soil)" opacity=".75"/>`;
  const small = opts.small ? `viewBox="${100 - (h + 30) / 2} ${baseY - h - 18} ${h + 30} ${h + 30}"` : `viewBox="0 0 ${W} 185"`;
  return `<svg ${small} xmlns="http://www.w3.org/2000/svg">${opts.small ? '' : sun}${ground}<g class="${opts.small ? '' : 'sway'}"><path d="${stem}" stroke="var(--brand)" stroke-width="${3 + stage * 0.5}" fill="none" stroke-linecap="round"/>${leaves}${crown}</g></svg>`;
}

function groveHealth(acts, target) {
  const last7 = Data.inRange(acts, 7);
  if (!last7.length) return { key: 'idle', label: 'Waiting for data', pill: '' };
  const avg = Data.dailyAvg(last7);
  if (avg <= target) return { key: 'thriving', label: 'Thriving', pill: 'good', avg };
  if (avg <= target * 1.4) return { key: 'steady', label: 'Steady', pill: 'warn', avg };
  return { key: 'struggling', label: 'Needs care', pill: 'bad', avg };
}

/* ==========================================================================
   UI
   ========================================================================== */
const UI = (() => {
  const S = {
    route: 'today',
    range: 7,
    histFilter: 'all',
    histSearch: '',
    histSort: 'newest',
    histLimit: 120,
    form: { category: 'transport', subType: 'trans_petrol_2w', editingId: null },
    sim: { category: 'transport', a: 'trans_petrol_car', b: 'trans_metro_train', qa: 15, qb: 15, days: 365, preset: 'car_metro' },
    lastFocus: null
  };

  const ROUTES = {
    today:     { title: 'Today' },
    insights:  { title: 'Insights',       eyebrow: 'Patterns & trends' },
    history:   { title: 'History',        eyebrow: 'Everything you have logged' },
    missions:  { title: 'Eco missions',   eyebrow: 'Grow your grove' },
    simulator: { title: 'Impact simulator', eyebrow: 'What if you switched?' },
    learn:     { title: 'Methodology',    eyebrow: 'How every number is calculated' },
    settings:  { title: 'Settings',       eyebrow: 'Profile, appearance & data' }
  };
  const ALIASES = { overview: 'today', analytics: 'insights', 'activity-log': 'history', methodology: 'learn' };
  const ORDER = ['today', 'insights', 'history', 'missions', 'simulator', 'learn', 'settings'];

  const QUICK = [
    { subType: 'trans_metro_train', qty: 10, label: 'Metro ride' },
    { subType: 'trans_petrol_2w', qty: 10, label: 'Scooter trip' },
    { subType: 'trans_petrol_car', qty: 15, label: 'Car drive' },
    { subType: 'trans_auto_cng', qty: 5, label: 'Auto ride' },
    { subType: 'trans_active_walk_cycle', qty: 3, label: 'Walk / cycle' },
    { subType: 'elec_grid_national', qty: 5, label: 'Home power' },
    { subType: 'water_geyser_hot', qty: 20, label: 'Hot shower' },
    { subType: 'food_veg_thali', qty: 1, label: 'Veg thali' },
    { subType: 'food_nonveg_chicken', qty: 1, label: 'Chicken meal' },
    { subType: 'waste_recycled_dry', qty: 0.5, label: 'Recycled' }
  ];

  const APPLIANCES = [
    { label: 'Split AC (1.5 ton)', kw: 1.5 },
    { label: 'Ceiling fan', kw: 0.075 },
    { label: 'Refrigerator (avg draw)', kw: 0.15 },
    { label: 'LED TV', kw: 0.1 },
    { label: 'Laptop', kw: 0.05 },
    { label: 'Desktop PC', kw: 0.2 },
    { label: 'Electric geyser', kw: 2.0 },
    { label: 'Washing machine', kw: 0.5 },
    { label: 'Induction cooktop', kw: 1.8 },
    { label: 'Water purifier (RO)', kw: 0.04 },
    { label: '5 LED bulbs', kw: 0.045 }
  ];

  const TIPS = {
    transport: { title: 'Ride the metro, save ~88%', text: 'Metro emits 0.015 kg per passenger-km versus 0.130 kg/km for a petrol car. Even two metro days a week make a dent.', link: '#simulator', cta: 'Simulate the switch' },
    electricity: { title: 'Your grid is coal-heavy', text: "India's grid averages 0.675 kg CO₂ per kWh. Set the AC to 24°C, kill standby power, and consider rooftop solar under PM Surya Ghar.", link: '#simulator', cta: 'Model rooftop solar' },
    food: { title: 'Thali power', text: 'A dal-sabzi-roti thali is ~0.7 kg CO₂e — less than a sixth of a mutton meal. Swapping even a few meals a week adds up fast.', link: '#missions', cta: 'Try Plant-Forward Day' },
    water: { title: 'The geyser is the real cost', text: 'Heating 1 litre of water emits ~24 g CO₂. Switch the geyser off once heated and keep showers short.', link: '#simulator', cta: 'See the savings' },
    waste: { title: 'Segregate & compost', text: 'Mixed waste rots into methane at dumpsites (0.52 kg CO₂e/kg). Composting wet waste cuts that by ~85%.', link: '#simulator', cta: 'Simulate composting' }
  };

  /* ---------------- Boot ---------------- */
  function init() {
    applyTheme();
    bindGlobal();
    buildStatic();
    window.addEventListener('hashchange', route);
    route();
    matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
      if (Store.settings().theme === 'system') { applyTheme(); render(); }
    });
    // Re-render charts once Chart.js (deferred) is ready
    if (typeof window.Chart === 'undefined') {
      window.addEventListener('load', () => { if (S.route === 'insights') renderInsights(); });
    }
  }

  function acts() { return Store.all(); }
  function target() { return Store.settings().target; }

  /* ---------------- Theme ---------------- */
  function applyTheme() {
    const pref = Store.settings().theme;
    const resolved = pref === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : pref;
    document.documentElement.setAttribute('data-theme', resolved);
    $$('[data-theme-set]').forEach(b => {
      b.classList.toggle('active', b.dataset.themeSet === pref);
      b.setAttribute('aria-pressed', b.dataset.themeSet === pref);
    });
  }
  function setTheme(pref) {
    Store.saveSettings({ theme: pref });
    applyTheme();
    Charts.killAll();
    render();
  }
  function cycleTheme() {
    const cur = document.documentElement.getAttribute('data-theme');
    setTheme(cur === 'dark' ? 'light' : 'dark');
    toast(`Switched to ${cur === 'dark' ? 'light' : 'dark'} theme`);
  }

  /* ---------------- Routing ---------------- */
  function route() {
    let r = location.hash.replace(/^#\/?/, '').toLowerCase();
    r = ALIASES[r] || r;
    if (!ROUTES[r]) r = 'today';
    const changed = S.route !== r;
    S.route = r;
    $$('.view').forEach(v => v.classList.toggle('active', v.id === `view-${r}`));
    $$('[data-route]').forEach(a => {
      const on = a.dataset.route === r;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    closeMenu();
    if (changed) window.scrollTo(0, 0);
    render();
  }
  function go(r) {
    if (location.hash === `#${r}`) route(); else location.hash = r;
  }

  function render() {
    const r = S.route;
    renderHeader();
    renderSidebar();
    if (r === 'today') renderToday();
    else if (r === 'insights') renderInsights();
    else if (r === 'history') renderHistory();
    else if (r === 'missions') renderMissions();
    else if (r === 'simulator') renderSim();
    else if (r === 'learn') renderFactors();
    else if (r === 'settings') renderSettings();
  }

  function renderHeader() {
    const r = ROUTES[S.route];
    $('#pageTitle').textContent = r.title;
    let eb = r.eyebrow || '';
    if (S.route === 'today') {
      const h = new Date().getHours();
      const greet = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
      const name = Store.settings().name;
      eb = `${greet}${name ? ', ' + name : ''} · ${prettyDate(today(), { weekday: 'short', day: 'numeric', month: 'short' })}`;
    }
    $('#topEyebrow').textContent = eb;
    document.title = `${r.title} · EcoTrack`;
  }

  function renderSidebar() {
    const s = Missions.state();
    const lv = Missions.level(s.totalPoints);
    const health = groveHealth(acts(), target());
    $('#sidebarLevel').innerHTML = `
      <span class="mini-grove">${groveSVG(lv.index, health.key, { small: true })}</span>
      <span class="mini-info">
        <strong>${esc(lv.title)}</strong>
        <small>${s.totalPoints} XP · ${Missions.streak(s)}-day streak</small>
        <span class="xp-track"><span style="width:${lv.progress}%"></span></span>
      </span>`;
    const left = Missions.CATALOG.length - Missions.doneToday(s);
    const badge = $('#navMissionBadge');
    badge.hidden = left <= 0;
    badge.textContent = left;
  }

  /* ---------------- Static builders ---------------- */
  function buildStatic() {
    // Quick log
    $('#quickRow').innerHTML = QUICK.map((q, i) => {
      const f = Calc.FACTORS[q.subType];
      return `<button type="button" class="quick" data-quick="${i}" data-sector="${f.category}" title="${esc(f.label)}">
        <span class="s-ico sm">${icon(Calc.SECTORS[f.category].icon)}</span>
        <span class="q-text"><strong>${esc(q.label)}</strong><small>${fmtQty(q.qty)} ${f.unit} · ${kg(q.qty * f.factor)} kg</small></span>
      </button>`;
    }).join('');

    // History chips
    $('#historyChips').innerHTML = [`<button type="button" class="chip active" data-hfilter="all">All</button>`]
      .concat(Calc.SECTOR_KEYS.map(k => `<button type="button" class="chip" data-hfilter="${k}" data-sector="${k}">${icon(Calc.SECTORS[k].icon)}${Calc.SECTORS[k].label}<span class="count" data-count="${k}"></span></button>`))
      .join('');

    // Log form sector picker
    $('#sectorPicker').innerHTML = Calc.SECTOR_KEYS.map(k => `
      <button type="button" class="sector-opt" role="radio" aria-checked="false" data-sector="${k}" data-pick-sector="${k}">
        <span class="s-ico">${icon(Calc.SECTORS[k].icon)}</span>${Calc.SECTORS[k].label}
      </button>`).join('');

    $('#applianceSelect').innerHTML = APPLIANCES.map((a, i) => `<option value="${i}">${esc(a.label)} · ${a.kw} kW</option>`).join('');

    // Simulator
    $('#presetGrid').innerHTML = Sim.PRESETS.map(p => {
      const fa = Calc.FACTORS[p.a[0]], fb = Calc.FACTORS[p.b[0]];
      const m = mass(Sim.yearly(p));
      return `<button type="button" class="preset" data-preset="${p.id}">
        <span style="font-size:24px">${p.icon}</span>
        <strong>${esc(p.title)}</strong>
        <span class="preset-swap">${esc(p.desc)}</span>
        <span class="save">Saves ~${m.n} ${m.u} CO₂e / year</span>
      </button>`;
    }).join('');
    $('#simSectorChips').innerHTML = Calc.SECTOR_KEYS.map(k => `<button type="button" class="chip" data-sim-sector="${k}" data-sector="${k}">${icon(Calc.SECTORS[k].icon)}${Calc.SECTORS[k].label}</button>`).join('');
    loadPreset('car_metro', false);

    // Shortcuts
    const sc = [
      ['Log an activity', ['N']],
      ['Command palette', ['Ctrl', 'K']],
      ['Search history', ['/']],
      ['Go to page 1–7', ['1', '…', '7']],
      ['Toggle dark mode', ['T']],
      ['Close dialogs', ['Esc']]
    ];
    $('#shortcutList').innerHTML = sc.map(([l, keys]) => `<li><span>${l}</span><span>${keys.map(k => `<kbd>${k}</kbd>`).join('')}</span></li>`).join('');
  }

  /* ==========================================================================
     TODAY
     ========================================================================== */
  function renderToday() {
    const list = acts();
    const t = today();
    const tgt = target();
    const todays = list.filter(a => a.date === t);
    const todayTotal = Data.total(todays);
    const sectors = Data.bySector(todays);

    // Onboarding
    $('#onboarding').innerHTML = list.length ? '' : `
      <article class="card onboard">
        <div>
          <h2>Grow a lighter footprint.</h2>
          <p>EcoTrack turns everyday choices — your commute, your meals, your geyser — into honest carbon numbers using verified Indian emission factors.</p>
          <div class="steps">
            <div class="step"><b>1</b>Log what you did today — it takes seconds.</div>
            <div class="step"><b>2</b>Stay under your daily budget (${kg(tgt, 1)} kg CO₂e).</div>
            <div class="step"><b>3</b>Complete missions and watch your grove grow.</div>
          </div>
          <div class="btn-group">
            <button type="button" class="btn btn-primary" data-action="log">${icon('i-plus')}Log your first activity</button>
            <button type="button" class="btn btn-ghost" data-action="seed-demo">Explore with sample data</button>
          </div>
        </div>
        <div class="onboard-art">${groveSVG(4, 'thriving')}</div>
      </article>`;

    // Budget ring
    const over = todayTotal > tgt;
    const scale = Math.max(tgt, todayTotal) || tgt;
    const R = 84, C = 2 * Math.PI * R;
    let offset = 0;
    let segs = '';
    Calc.SECTOR_KEYS.forEach(k => {
      const v = sectors[k];
      if (v <= 0) return;
      const len = Math.max((v / scale) * C - 2, 1.5);
      segs += `<circle class="ring-seg" cx="100" cy="100" r="${R}" stroke="var(--c-${k})" stroke-dasharray="${len.toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}"><title>${Calc.SECTORS[k].label}: ${kg(v)} kg</title></circle>`;
      offset += (v / scale) * C;
    });
    $('#budgetRing').innerHTML = `
      <svg viewBox="0 0 200 200" role="img" aria-label="${kg(todayTotal)} of ${kg(tgt, 1)} kg used today">
        <circle class="ring-track" cx="100" cy="100" r="${R}"/>
        ${segs}
        ${over ? `<circle class="ring-over" cx="100" cy="100" r="${R + 12}"/>` : ''}
      </svg>
      <div class="ring-center"><strong>${kg(todayTotal)}</strong><span>of ${kg(tgt, 1)} kg CO₂e</span></div>`;

    const remaining = tgt - todayTotal;
    $('#budgetHeadline').innerHTML = !todays.length
      ? 'Nothing logged yet today'
      : over ? `${kg(-remaining)} kg over budget` : `${kg(remaining)} kg left today`;
    const pill = $('#budgetPill');
    if (!todays.length) { pill.className = 'pill'; pill.innerHTML = `${todays.length} entries`; }
    else if (over) { pill.className = 'pill bad'; pill.innerHTML = '<span class="dot"></span>Over target'; }
    else if (todayTotal > tgt * 0.8) { pill.className = 'pill warn'; pill.innerHTML = '<span class="dot"></span>Close to target'; }
    else { pill.className = 'pill good'; pill.innerHTML = '<span class="dot"></span>On track'; }

    const maxSector = Math.max(...Object.values(sectors), 0.0001);
    $('#budgetBreakdown').innerHTML = Calc.SECTOR_KEYS.map(k => `
      <div class="sbar" data-sector="${k}">
        ${icon(Calc.SECTORS[k].icon)}
        <div><div class="sbar-label"><span>${Calc.SECTORS[k].label}</span></div><div class="sbar-track"><div class="sbar-fill" style="width:${(sectors[k] / maxSector) * 100}%"></div></div></div>
        <span class="sbar-val">${kg(sectors[k])}<small> kg</small></span>
      </div>`).join('');

    // Grove
    const ms = Missions.state();
    const lv = Missions.level(ms.totalPoints);
    const health = groveHealth(list, tgt);
    $('#groveStage').innerHTML = groveSVG(lv.index, health.key);
    $('#groveTitle').textContent = lv.title;
    const gp = $('#grovePill');
    gp.className = `pill ${health.pill}`;
    gp.innerHTML = health.pill ? `<span class="dot"></span>${health.label}` : health.label;
    $('#groveText').textContent = health.key === 'idle'
      ? 'Log activities to give your grove sunlight. Missions earn XP that make it grow.'
      : health.key === 'thriving'
        ? `Your 7-day average is ${kg(health.avg)} kg/day — under your target. Your grove is basking.`
        : health.key === 'steady'
          ? `Your 7-day average is ${kg(health.avg)} kg/day, a little above target. A few greener swaps will help.`
          : `Your 7-day average is ${kg(health.avg)} kg/day — well above target. Your grove could use some care.`;
    $('#groveXpFill').style.width = `${lv.progress}%`;
    $('#groveXpMeta').innerHTML = lv.next
      ? `<span>${ms.totalPoints} XP</span><span>${lv.next.min - ms.totalPoints} XP to ${esc(lv.next.title)}</span>`
      : `<span>${ms.totalPoints} XP</span><span>Max level reached 🌳</span>`;

    // Stats
    const w = Data.inRange(list, 7);
    const prevStart = addDays(t, -13), prevEnd = addDays(t, -7);
    const prev = list.filter(a => a.date >= prevStart && a.date <= prevEnd);
    const wTotal = Data.total(w), pTotal = Data.total(prev);
    const delta = pTotal > 0 ? ((wTotal - pTotal) / pTotal) * 100 : null;
    const avg7 = Data.dailyAvg(w);
    const annual = avg7 * 365 / 1000;
    const streak = Missions.streak(ms);
    $('#todayStats').innerHTML = [
      stat('This week', `${kg(wTotal)}<small>kg</small>`, delta === null ? 'Last 7 days' : `${icon(delta <= 0 ? 'i-trend-down' : 'i-trend-up')}${Math.abs(delta).toFixed(0)}% vs last week`, delta === null ? '' : delta <= 0 ? 'good' : 'bad', 'i-calendar'),
      stat('Daily average', `${kg(avg7)}<small>kg</small>`, w.length ? (avg7 <= tgt ? 'Under your target' : `${kg(avg7 - tgt)} kg above target`) : 'No data yet', w.length ? (avg7 <= tgt ? 'good' : 'bad') : '', 'i-target'),
      stat('Yearly pace', `${annual.toFixed(2)}<small>t/yr</small>`, `India avg ${(Calc.BENCHMARKS.INDIA_NATIONAL_DAILY * 365 / 1000).toFixed(2)} t`, w.length ? (annual <= 1.93 ? 'good' : 'bad') : '', 'i-chart'),
      stat('Streak', `${streak}<small>${streak === 1 ? 'day' : 'days'}</small>`, streak ? 'Keep it going tomorrow' : 'Log or do a mission', '', 'i-flame')
    ].join('');

    // Today's list
    $('#todayList').innerHTML = todays.length
      ? `<div class="entry-list">${todays.slice().sort((a, b) => b.emissionsKg - a.emissionsKg).map(a => entryRow(a)).join('')}</div>`
      : emptyState('i-leaf', 'A blank page', 'Use the one-tap buttons above or log something specific.', `<button type="button" class="btn btn-soft btn-sm" data-action="log">${icon('i-plus')}Log activity</button>`);

    // Insights
    $('#todayInsights').innerHTML = insights(list).slice(0, 3).map(insightRow).join('');

    // Mission preview
    const next = Missions.featuredOrder().find(m => !Missions.isDone(m.id, t, ms));
    $('#todayMission').innerHTML = next ? `
      <span class="m-emoji">${next.icon}</span>
      <div class="m-body">
        <span class="eyebrow">Today's mission · +${next.points} XP</span>
        <h3>${esc(next.title)}</h3>
        <p>${esc(next.desc)}</p>
      </div>
      <button type="button" class="check-btn" data-mission="${next.id}">${icon('i-check')}Done</button>`
      : `<span class="m-emoji">🏅</span><div class="m-body"><span class="eyebrow">All missions complete</span><h3>You cleared every mission today!</h3><p>Come back tomorrow for a fresh set.</p></div>`;

    // Tip
    const top = Object.entries(Data.bySector(w)).sort((a, b) => b[1] - a[1])[0];
    const tipKey = top && top[1] > 0 ? top[0] : 'transport';
    const tip = TIPS[tipKey];
    $('#todayTip').innerHTML = `
      <span class="eyebrow">${top && top[1] > 0 ? `Tip for your top sector · ${Calc.SECTORS[tipKey].label}` : 'Tip of the day'}</span>
      <h3>${tip.title}</h3>
      <p>${tip.text}</p>
      <a class="link" href="${tip.link}">${tip.cta} ${icon('i-arrow')}</a>`;
  }

  function stat(label, val, sub, cls, ico) {
    return `<div class="stat"><div class="stat-top"><span>${label}</span>${icon(ico)}</div><div class="stat-val">${val}</div><div class="stat-sub ${cls}">${sub}</div></div>`;
  }

  function emptyState(ico, title, text, actions = '') {
    return `<div class="empty"><span class="empty-art">${icon(ico)}</span><h4>${title}</h4><p>${text}</p>${actions ? `<div class="btn-group">${actions}</div>` : ''}</div>`;
  }

  function entryRow(a) {
    const sec = Calc.SECTORS[a.category] || Calc.SECTORS.transport;
    const sub = [`${fmtQty(a.quantity)} ${esc(unitLabel(a.quantity, a.unit))}`, a.notes ? esc(a.notes.replace(/^\[Demo\]\s*/, '')) : ''].filter(Boolean).join(' · ');
    return `<div class="entry" data-sector="${a.category}">
      <span class="s-ico sm">${icon(sec.icon)}</span>
      <div class="entry-main">
        <div class="entry-title"><span>${esc(Calc.shortLabel(a))}</span>${a.isDemo ? '<span class="demo-tag">demo</span>' : ''}</div>
        <div class="entry-sub">${sub}</div>
      </div>
      <span class="entry-kg">${kg(a.emissionsKg)}<small> kg</small></span>
      <span class="entry-actions">
        <button type="button" class="icon-btn sm plain" data-repeat="${esc(a.id)}" title="Log again today" aria-label="Log again today">${icon('i-repeat')}</button>
        <button type="button" class="icon-btn sm plain" data-edit="${esc(a.id)}" title="Edit" aria-label="Edit">${icon('i-edit')}</button>
        <button type="button" class="icon-btn sm plain danger" data-del="${esc(a.id)}" title="Delete" aria-label="Delete">${icon('i-trash')}</button>
      </span>
    </div>`;
  }

  /* ---------------- Auto-insights ---------------- */
  function insights(list) {
    const out = [];
    const t = today();
    const tgt = target();
    if (!list.length) {
      return [
        { ico: 'i-sparkle', html: '<strong>Insights appear here</strong> once you have logged a few activities.' },
        { ico: 'i-bolt', html: 'Did you know? An hour of 1.5-ton AC on India\'s grid emits about <strong>1 kg CO₂</strong>.' },
        { ico: 'i-car', html: 'A 15 km petrol-car commute emits <strong>~1.95 kg</strong>; the same trip by metro emits <strong>0.23 kg</strong>.' }
      ];
    }
    const w = list.filter(a => a.date >= addDays(t, -6) && a.date <= t);
    const p = list.filter(a => a.date >= addDays(t, -13) && a.date <= addDays(t, -7));
    const wt = Data.total(w), pt = Data.total(p);
    if (w.length && pt > 0) {
      const d = ((wt - pt) / pt) * 100;
      out.push(d <= 0
        ? { ico: 'i-trend-down', html: `Your emissions are <strong>down ${Math.abs(d).toFixed(0)}%</strong> compared with the previous week. Nice work.` }
        : { ico: 'i-trend-up', cls: 'bad', html: `Your emissions are <strong>up ${d.toFixed(0)}%</strong> on last week (${kg(wt)} vs ${kg(pt)} kg).` });
    }
    const sec = Object.entries(Data.bySector(w.length ? w : list)).sort((a, b) => b[1] - a[1]);
    const tot = sec.reduce((s, x) => s + x[1], 0);
    if (tot > 0) {
      out.push({ ico: Calc.SECTORS[sec[0][0]].icon, cls: 'warn', html: `<strong>${Calc.SECTORS[sec[0][0]].label}</strong> makes up <strong>${((sec[0][1] / tot) * 100).toFixed(0)}%</strong> of your footprint ${w.length ? 'this week' : 'overall'} — your biggest lever.` });
    }
    const days = Data.byDay(list.filter(a => a.date >= addDays(t, -29)));
    const dayEntries = Object.entries(days);
    const under = dayEntries.filter(([, v]) => v <= tgt).length;
    if (dayEntries.length >= 2) {
      out.push({ ico: 'i-target', html: `You stayed under your ${kg(tgt, 1)} kg target on <strong>${under} of ${dayEntries.length}</strong> logged days this month.` });
    }
    const green = w.filter(a => ['trans_metro_train', 'trans_city_bus', 'trans_active_walk_cycle', 'trans_ev_2w'].includes(a.subType));
    if (green.length) {
      const km = green.reduce((s, a) => s + a.quantity, 0);
      const saved = green.reduce((s, a) => s + a.quantity * (0.13 - a.emissionFactor), 0);
      out.push({ ico: 'i-leaf', html: `${fmtQty(km)} km of low-carbon travel this week avoided <strong>~${kg(saved)} kg</strong> versus driving a petrol car.` });
    }
    const big = (w.length ? w : list).slice().sort((a, b) => b.emissionsKg - a.emissionsKg)[0];
    if (big && big.emissionsKg > 0) {
      out.push({ ico: 'i-flame', cls: 'warn', html: `Your heaviest single entry ${w.length ? 'this week' : ''} was <strong>${esc(Calc.shortLabel(big))}</strong> on ${relDay(big.date)} at <strong>${kg(big.emissionsKg)} kg</strong>.` });
    }
    return out;
  }
  function insightRow(i) {
    return `<div class="insight"><span class="i-ico ${i.cls || ''}">${icon(i.ico)}</span><p>${i.html}</p></div>`;
  }

  /* ==========================================================================
     INSIGHTS
     ========================================================================== */
  function renderInsights() {
    $$('#rangeSeg button').forEach(b => b.classList.toggle('active', String(S.range) === b.dataset.range));
    const all = acts();
    const list = Data.inRange(all, S.range);
    const tgt = target();
    const total = Data.total(list);
    const avg = Data.dailyAvg(list);
    const byDay = Object.entries(Data.byDay(list));
    const best = byDay.sort((a, b) => a[1] - b[1])[0];
    const yearly = avg * 365 / 1000;

    $('#insightStats').innerHTML = [
      stat('Total emitted', `${mass(total).n}<small>${mass(total).u}</small>`, `${list.length} entries · ${byDay.length} days`, '', 'i-leaf'),
      stat('Daily average', `${kg(avg)}<small>kg</small>`, list.length ? (avg <= tgt ? 'Under your target' : `${((avg / tgt - 1) * 100).toFixed(0)}% over target`) : 'No data', list.length ? (avg <= tgt ? 'good' : 'bad') : '', 'i-target'),
      stat('Lightest day', best ? `${kg(best[1])}<small>kg</small>` : '—', best ? relDay(best[0]) : 'Log more days', best ? 'good' : '', 'i-trend-down'),
      stat('Yearly pace', `${yearly.toFixed(2)}<small>t/yr</small>`, 'If every day were like this', '', 'i-chart')
    ].join('');

    const has = list.length > 0;
    $('#trendChart').parentElement.hidden = !has;
    $('#trendEmpty').hidden = has;
    $('#trendEmpty').innerHTML = has ? '' : emptyState('i-chart', 'No data in this range', 'Log some activities or load sample data from Settings to see your trend.', `<button type="button" class="btn btn-soft btn-sm" data-action="seed-demo">Load sample data</button>`);
    const sectors = Data.bySector(list);
    $('.donut-wrap').hidden = !has;
    $('#donutEmpty').hidden = has;
    $('#donutEmpty').innerHTML = has ? '' : '<p>No emissions recorded in this range.</p>';

    if (has) {
      Charts.trend($('#trendChart'), list, S.range, tgt);
      Charts.donut($('#donutChart'), sectors);
      $('#donutCenter').innerHTML = `<strong>${mass(total).n}</strong><span>${mass(total).u} CO₂e</span>`;
      $('#donutLegend').innerHTML = Calc.SECTOR_KEYS.slice().sort((a, b) => sectors[b] - sectors[a]).map(k => `
        <div class="legend-item" data-sector="${k}"><i></i><span>${Calc.SECTORS[k].label}</span><b>${kg(sectors[k])} kg</b><span>${total ? ((sectors[k] / total) * 100).toFixed(0) : 0}%</span></div>`).join('');
    } else {
      Charts.kill('trend'); Charts.kill('donut');
    }

    // Compare
    const rows = [
      { label: 'You', v: avg, cls: `you ${avg > tgt ? 'over' : ''}` },
      { label: 'Your target', v: tgt, cls: 'target' },
      { label: 'India household reference', v: Calc.BENCHMARKS.INDIA_HOUSEHOLD_DAILY },
      { label: 'India per-capita (all sectors)', v: Calc.BENCHMARKS.INDIA_NATIONAL_DAILY },
      { label: 'Global per-capita average', v: Calc.BENCHMARKS.GLOBAL_DAILY }
    ];
    const max = Math.max(...rows.map(r => r.v));
    $('#compareBars').innerHTML = rows.map(r => `
      <div class="cbar ${r.cls || ''}">
        <div class="cbar-head"><span>${r.label}</span><b>${kg(r.v)} kg</b></div>
        <div class="cbar-track"><div class="cbar-fill" style="width:${(r.v / max) * 100}%"></div></div>
      </div>`).join('');

    renderHeatmap(all, tgt);

    // Top contributors
    const groups = {};
    list.forEach(a => {
      const g = groups[a.subType] = groups[a.subType] || { a, kg: 0, n: 0, qty: 0 };
      g.kg += a.emissionsKg; g.n++; g.qty += a.quantity;
    });
    const top = Object.values(groups).sort((x, y) => y.kg - x.kg).slice(0, 6);
    const topMax = top[0] ? top[0].kg : 1;
    $('#topActs').innerHTML = top.length ? top.map((g, i) => `
      <div class="top-act" data-sector="${g.a.category}">
        <span class="top-rank">${i + 1}</span>
        <span class="s-ico sm">${icon(Calc.SECTORS[g.a.category].icon)}</span>
        <div class="top-mid"><strong>${esc(Calc.shortLabel(g.a))}</strong><small>${g.n}× · ${fmtQty(g.qty)} ${esc(g.a.unit)}</small><div class="sbar-track"><div class="sbar-fill" style="width:${(g.kg / topMax) * 100}%"></div></div></div>
        <span class="top-kg">${kg(g.kg)} kg<small>${total ? ((g.kg / total) * 100).toFixed(0) : 0}%</small></span>
      </div>`).join('') : '<p class="muted">Nothing to rank yet.</p>';
  }

  function renderHeatmap(all, tgt) {
    const days = Data.byDay(all);
    const t = today();
    const weeks = 20;
    const todayDow = parseISO(t).getDay();
    const start = addDays(t, -(weeks - 1) * 7 - todayDow);
    let html = '';
    for (let i = 0; i < weeks * 7; i++) {
      const d = addDays(start, i);
      if (d > t) { html += '<i class="future"></i>'; continue; }
      const v = days[d];
      let cls = '';
      if (v !== undefined) cls = v <= tgt * 0.5 ? 'h1' : v <= tgt ? 'h2' : v <= tgt * 1.5 ? 'h3' : 'h4';
      const label = `${prettyDate(d)}: ${v !== undefined ? kg(v) + ' kg' : 'no entries'}`;
      html += `<i class="${cls} ${d === t ? 'today' : ''}" title="${label}" aria-label="${label}"></i>`;
    }
    $('#heatmap').innerHTML = html;
  }

  /* ==========================================================================
     HISTORY
     ========================================================================== */
  function renderHistory() {
    const all = acts();
    // chip counts
    Calc.SECTOR_KEYS.forEach(k => {
      const el = $(`[data-count="${k}"]`);
      if (el) el.textContent = all.filter(a => a.category === k).length || '';
    });
    $$('[data-hfilter]').forEach(b => b.classList.toggle('active', b.dataset.hfilter === S.histFilter));

    const q = S.histSearch.trim().toLowerCase();
    let list = all.filter(a =>
      (S.histFilter === 'all' || a.category === S.histFilter) &&
      (!q || [Calc.shortLabel(a), a.subTypeLabel, a.notes, a.category, a.date].join(' ').toLowerCase().includes(q)));

    const sorters = {
      newest: (a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''),
      oldest: (a, b) => a.date.localeCompare(b.date) || (a.createdAt || '').localeCompare(b.createdAt || ''),
      highest: (a, b) => b.emissionsKg - a.emissionsKg,
      lowest: (a, b) => a.emissionsKg - b.emissionsKg
    };
    list.sort(sorters[S.histSort]);

    const total = Data.total(list);
    $('#historySummary').innerHTML = list.length
      ? `<span><b>${list.length}</b> entries</span><span><b>${kg(total)}</b> kg CO₂e</span><span><b>${new Set(list.map(a => a.date)).size}</b> days</span>${all.some(a => a.isDemo) ? `<span>Includes sample data · <button type="button" class="link" style="border:0;background:none;padding:0" data-action="remove-demo">remove</button></span>` : ''}`
      : '';

    if (!all.length) {
      $('#historyList').innerHTML = `<div class="card">${emptyState('i-list', 'No history yet', 'Everything you log shows up here, grouped by day.', `<button type="button" class="btn btn-primary btn-sm" data-action="log">${icon('i-plus')}Log activity</button><button type="button" class="btn btn-ghost btn-sm" data-action="seed-demo">Load sample data</button>`)}</div>`;
      return;
    }
    if (!list.length) {
      $('#historyList').innerHTML = `<div class="card">${emptyState('i-search', 'No matches', 'Try a different search or sector filter.', `<button type="button" class="btn btn-ghost btn-sm" data-action="clear-filters">Clear filters</button>`)}</div>`;
      return;
    }

    const shown = list.slice(0, S.histLimit);
    const tgt = target();
    let html = '';
    if (S.histSort === 'newest' || S.histSort === 'oldest') {
      const groups = [];
      shown.forEach(a => {
        const g = groups[groups.length - 1];
        if (g && g.date === a.date) g.items.push(a); else groups.push({ date: a.date, items: [a] });
      });
      const dayTotals = Data.byDay(all);
      html = groups.map(g => {
        const dt = dayTotals[g.date] || 0;
        const cls = dt <= tgt ? 'good' : dt <= tgt * 1.4 ? 'warn' : 'bad';
        return `<div class="day-group">
          <div class="day-head"><h4>${relDay(g.date)} <small>${g.date === today() || g.date === addDays(today(), -1) ? prettyDate(g.date) : ''}</small></h4>
          <span class="day-total"><span class="pill ${cls}"><span class="dot"></span>${kg(dt)} kg</span></span></div>
          <div class="day-card">${g.items.map(a => detailRow(a)).join('')}</div>
        </div>`;
      }).join('');
    } else {
      html = `<div class="day-card">${shown.map(a => detailRow(a, true)).join('')}</div>`;
    }
    if (list.length > shown.length) {
      html += `<div class="show-more"><button type="button" class="btn btn-ghost" data-action="more-history">Show ${Math.min(120, list.length - shown.length)} more</button></div>`;
    }
    $('#historyList').innerHTML = html;
  }

  function detailRow(a, withDate = false) {
    const row = entryRow(withDate ? { ...a, notes: [relDay(a.date), a.notes && a.notes.replace(/^\[Demo\]\s*/, '')].filter(Boolean).join(' · ') } : a);
    return `<details><summary>${row}</summary>
      <div class="entry-more">
        <code>${esc(a.formula || `${a.quantity} ${a.unit} × ${a.emissionFactor} ${a.factorUnit} = ${a.emissionsKg} kg CO2e`)}</code>
        <div class="tags"><span class="tag">${esc(a.scope || 'Scope n/a')}</span><span class="tag ${Calc.isVerified(a.status) ? 'verified' : 'estimate'}">${esc(a.status || 'Unspecified')}</span></div>
        ${a.source ? `<span>Source: ${esc(a.source)}</span>` : ''}
      </div></details>`;
  }

  /* ==========================================================================
     MISSIONS
     ========================================================================== */
  function renderMissions() {
    const s = Missions.state();
    const lv = Missions.level(s.totalPoints);
    const health = groveHealth(acts(), target());
    const t = today();
    const list = acts();
    const activeDates = new Set(list.map(a => a.date));
    const dots = Array.from({ length: 7 }, (_, i) => {
      const d = addDays(t, i - 6);
      const on = activeDates.has(d) || (s.history[d] || []).length > 0;
      return `<span class="week-dot ${on ? 'on' : ''} ${d === t ? 'today' : ''}"><i>${on ? icon('i-check') : ''}</i>${prettyDate(d, { weekday: 'narrow' })}</span>`;
    }).join('');

    $('#missionsHero').innerHTML = `
      <div class="grove-stage">${groveSVG(lv.index, health.key)}</div>
      <div>
        <span class="eyebrow">Level ${lv.index + 1} of ${Missions.LEVELS.length}</span>
        <h2 class="mh-title">${esc(lv.title)}</h2>
        <div class="xp-track"><span style="width:${lv.progress}%"></span></div>
        <div class="xp-meta"><span>${s.totalPoints} XP</span><span>${lv.next ? `${lv.next.min - s.totalPoints} XP to ${esc(lv.next.title)}` : 'Max level 🌳'}</span></div>
        <div class="mh-stats">
          <div class="mh-stat"><strong>${s.totalPoints}</strong><span>Total XP</span></div>
          <div class="mh-stat"><strong>${Missions.streak(s)}</strong><span>Day streak</span></div>
          <div class="mh-stat"><strong>${Missions.doneToday(s)}/${Missions.CATALOG.length}</strong><span>Done today</span></div>
        </div>
        <span class="eyebrow">Last 7 days</span>
        <div class="week-dots">${dots}</div>
      </div>`;

    $('#missionGrid').innerHTML = Missions.featuredOrder().map(m => {
      const done = Missions.isDone(m.id, t, s);
      return `<div class="mission ${done ? 'done' : ''}" data-sector="${m.category}">
        <div class="mission-top"><span class="mission-emoji">${m.icon}</span><div><h4>${esc(m.title)}</h4><span class="xp-chip">+${m.points} XP</span></div></div>
        <p>${esc(m.desc)}</p>
        <div class="mission-foot"><span class="muted small">${Calc.SECTORS[m.category].label}</span>
          <button type="button" class="check-btn" data-mission="${m.id}" aria-pressed="${done}">${icon('i-check')}${done ? 'Completed' : 'Mark done'}</button></div>
      </div>`;
    }).join('');

    $('#badgeGrid').innerHTML = Missions.badges(list, s).map(b => `
      <div class="badge ${b.unlocked ? '' : 'locked'}">
        <span class="badge-medal">${b.icon}</span>
        <h4>${esc(b.title)}</h4>
        <p>${esc(b.desc)}</p>
        ${b.unlocked ? '<span class="pill good"><span class="dot"></span>Unlocked</span>' : `<div class="badge-prog"><div class="xp-track"><span style="width:${b.pct}%"></span></div><small>${fmtQty(Math.min(b.cur, b.goal))} / ${b.goal}</small></div>`}
      </div>`).join('');
  }

  function toggleMission(id, srcEl) {
    const res = Missions.toggle(id);
    if (!res) return;
    if (res.completed) {
      confetti(srcEl);
      toast(`+${res.mission.points} XP · ${res.mission.title}`, { icon: 'i-sparkle' });
      if (res.leveledUp) setTimeout(() => { confetti(); toast(`Level up! You're now a ${res.level.title} 🌱`, { icon: 'i-trophy' }); }, 600);
    } else {
      toast(`Unmarked ${res.mission.title}`);
    }
    render();
  }

  /* ==========================================================================
     SIMULATOR
     ========================================================================== */
  function loadPreset(id, scroll = true) {
    const p = Sim.PRESETS.find(x => x.id === id);
    if (!p) return;
    Object.assign(S.sim, { preset: id, category: Calc.FACTORS[p.a[0]].category, a: p.a[0], qa: p.a[1], b: p.b[0], qb: p.b[1] });
    syncSimForm();
    if (scroll) $('#simAnchor').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
    renderSimResult();
  }
  function syncSimForm() {
    const opts = Calc.byCategory(S.sim.category).map(f => `<option value="${f.subType}">${esc(f.short)} · ${f.factor} kg/${f.unit === 'litres' ? 'L' : f.unit}</option>`).join('');
    $('#simA').innerHTML = opts; $('#simB').innerHTML = opts;
    $('#simA').value = S.sim.a; $('#simB').value = S.sim.b;
    $('#simQtyA').value = S.sim.qa; $('#simQtyB').value = S.sim.qb;
    $('#simUnitA').textContent = Calc.FACTORS[S.sim.a].unit;
    $('#simUnitB').textContent = Calc.FACTORS[S.sim.b].unit;
    $$('[data-sim-sector]').forEach(b => b.classList.toggle('active', b.dataset.simSector === S.sim.category));
    $$('#simHorizon button').forEach(b => b.classList.toggle('active', Number(b.dataset.days) === S.sim.days));
    $$('[data-preset]').forEach(b => b.classList.toggle('active', b.dataset.preset === S.sim.preset));
  }
  function renderSim() { syncSimForm(); renderSimResult(); }
  function renderSimResult() {
    const { a, b, qa, qb, days } = S.sim;
    const r = Sim.run(a, qa, b, qb, days);
    const horizon = { 1: 'a day', 30: 'a month', 365: 'a year', 1825: 'five years' }[days] || `${days} days`;
    const worse = r.avoided < 0;
    const big = mass(Math.abs(r.avoided));
    const maxE = Math.max(r.ea, r.eb, 0.0001);
    const fa = Calc.FACTORS[a], fb = Calc.FACTORS[b];
    const ma = mass(r.ea), mb = mass(r.eb);
    $('#simResult').innerHTML = `
      <div class="sim-hero ${worse ? 'worse' : ''}">
        <span class="eyebrow">${worse ? 'Option B emits more' : 'You would avoid'}</span>
        <div class="sim-big">${big.n}<small> ${big.u} CO₂e</small></div>
        <p>${worse ? `B adds emissions over ${horizon}. Try swapping A and B.` : `over ${horizon} — a <strong>${r.pct.toFixed(0)}%</strong> reduction.`}</p>
      </div>
      <div class="sim-compare">
        <div class="sim-bar a"><div class="sim-bar-head"><span>A · ${esc(fa.short)} (${fmtQty(qa)} ${fa.unit}/day)</span><b>${ma.n} ${ma.u}</b></div><div class="sim-bar-track"><div class="sim-bar-fill" style="width:${(r.ea / maxE) * 100}%"></div></div></div>
        <div class="sim-bar b"><div class="sim-bar-head"><span>B · ${esc(fb.short)} (${fmtQty(qb)} ${fb.unit}/day)</span><b>${mb.n} ${mb.u}</b></div><div class="sim-bar-track"><div class="sim-bar-fill" style="width:${(r.eb / maxE) * 100}%"></div></div></div>
      </div>
      ${worse ? '' : `<div>
        <span class="eyebrow" style="margin-bottom:10px">That's the same as</span>
        <div class="equiv-grid">
          <div class="equiv"><span class="e-emoji">🌳</span><div><strong>${r.trees.toLocaleString('en-IN', { maximumFractionDigits: 1 })}</strong><span>trees absorbing CO₂ for a year</span></div></div>
          <div class="equiv"><span class="e-emoji">🚗</span><div><strong>${Math.round(r.carKm).toLocaleString('en-IN')} km</strong><span>not driven in a petrol car</span></div></div>
          <div class="equiv"><span class="e-emoji">📱</span><div><strong>${Math.round(r.phones).toLocaleString('en-IN')}</strong><span>smartphone charges</span></div></div>
          <div class="equiv"><span class="e-emoji">🇮🇳</span><div><strong>${r.indianDays.toLocaleString('en-IN', { maximumFractionDigits: 1 })} days</strong><span>of an average Indian's footprint</span></div></div>
        </div>
      </div>`}`;
  }

  /* ==========================================================================
     LEARN
     ========================================================================== */
  function renderFactors() {
    const q = ($('#factorSearch').value || '').trim().toLowerCase();
    const html = Calc.SECTOR_KEYS.map(k => {
      const rows = Calc.byCategory(k).filter(f => !q || [f.short, f.label, f.source, f.assumptions, f.scope, f.status, k].join(' ').toLowerCase().includes(q));
      if (!rows.length) return '';
      return `<div class="factor-group" data-sector="${k}">
        <h4><span class="s-ico sm">${icon(Calc.SECTORS[k].icon)}</span>${Calc.SECTORS[k].label}</h4>
        <div class="factor-table">${rows.map(f => `
          <details class="factor-row">
            <summary>
              <span class="factor-name">${esc(f.short)}<small>${esc(f.label)}</small></span>
              <span class="tag ${Calc.isVerified(f.status) ? 'verified' : 'estimate'}">${Calc.isVerified(f.status) ? 'Verified' : 'Estimate'}</span>
              <span class="factor-val">${f.factor}<small> ${esc(f.factorUnit.replace('kg ', 'kg ').replace(' / ', '/'))}</small></span>
              ${icon('i-chevron')}
            </summary>
            <div class="factor-body">
              <div class="tags"><span class="tag">${esc(f.scope)}</span><span class="tag ${Calc.isVerified(f.status) ? 'verified' : 'estimate'}">${esc(f.status)}</span></div>
              <p><strong>Assumptions:</strong> ${esc(f.assumptions)}</p>
              <p class="muted"><strong>Source:</strong> ${esc(f.source)}</p>
            </div>
          </details>`).join('')}</div>
      </div>`;
    }).join('');
    $('#factorList').innerHTML = html || `<div class="card">${emptyState('i-search', 'No factors match', 'Try "metro", "CEA" or "Scope 3".')}</div>`;
  }

  /* ==========================================================================
     SETTINGS
     ========================================================================== */
  function renderSettings() {
    const s = Store.settings();
    if (document.activeElement !== $('#setName')) $('#setName').value = s.name || '';
    $('#setTarget').value = s.target;
    $('#setTargetVal').textContent = `${kg(s.target, 1)} kg/day`;
    const st = Store.stats();
    $('#storageInfo').textContent = `${st.total} records (${st.demo} sample) · ${(st.bytes / 1024).toFixed(1)} KB in this browser`;
    applyTheme();
  }

  /* ==========================================================================
     LOG MODAL
     ========================================================================== */
  function openLog(opts = {}) {
    const f = S.form;
    f.editingId = opts.editId || null;
    let rec = null;
    if (f.editingId) rec = acts().find(a => a.id === f.editingId);
    if (rec && Calc.FACTORS[rec.subType]) {
      f.category = rec.category; f.subType = rec.subType;
    } else if (opts.subType && Calc.FACTORS[opts.subType]) {
      f.category = Calc.FACTORS[opts.subType].category; f.subType = opts.subType;
    }
    $('#logTitle').textContent = rec ? 'Edit activity' : 'Log an activity';
    $('#btnSave').textContent = rec ? 'Save changes' : 'Save';
    $('#btnSaveAgain').hidden = !!rec;
    $('#qtyInput').value = rec ? rec.quantity : (opts.qty || '');
    $('#dateInput').value = rec ? rec.date : today();
    $('#dateInput').max = today();
    $('#notesInput').value = rec ? (rec.notes || '').replace(/^\[Demo\]\s*/, '') : '';
    $('#applianceHelper').open = false;
    hideFormError();
    pickSector(f.category, f.subType);
    openModal('logModal', rec ? '#qtyInput' : null);
    if (!rec) setTimeout(() => $('#qtyInput').focus(), 60);
  }

  function pickSector(cat, subType) {
    S.form.category = cat;
    const opts = Calc.byCategory(cat);
    S.form.subType = subType && Calc.FACTORS[subType] && Calc.FACTORS[subType].category === cat ? subType : opts[0].subType;
    $$('[data-pick-sector]').forEach(b => b.setAttribute('aria-checked', b.dataset.pickSector === cat));
    $('#typePicker').innerHTML = opts.map(o => `
      <button type="button" class="type-opt" role="radio" aria-checked="${o.subType === S.form.subType}" data-pick-type="${o.subType}">
        <span>${esc(o.short)}</span><small>${o.factor} kg/${o.unit === 'litres' ? 'L' : o.unit === 'meals' ? 'meal' : o.unit}</small>
      </button>`).join('');
    $('#qtyChips').innerHTML = Calc.SECTORS[cat].chips.map(c => `<button type="button" class="chip" data-qty="${c}">${fmtQty(c)} ${Calc.FACTORS[S.form.subType].unit}</button>`).join('');
    $('#applianceHelper').hidden = cat !== 'electricity';
    updateUnit();
    updatePreview();
  }
  function pickType(subType) {
    S.form.subType = subType;
    $$('[data-pick-type]').forEach(b => b.setAttribute('aria-checked', b.dataset.pickType === subType));
    updateUnit();
    updatePreview();
  }
  function updateUnit() {
    const u = Calc.FACTORS[S.form.subType].unit;
    $('#qtyUnit').textContent = u;
    $$('#qtyChips [data-qty]').forEach(c => { c.textContent = `${fmtQty(c.dataset.qty)} ${u}`; });
    $$('#dateChips [data-date-offset]').forEach(c => c.classList.toggle('active', $('#dateInput').value === addDays(today(), Number(c.dataset.dateOffset))));
  }
  function updatePreview() {
    const f = Calc.FACTORS[S.form.subType];
    const q = parseFloat($('#qtyInput').value);
    const val = isFinite(q) && q > 0 ? q * f.factor : 0;
    const date = $('#dateInput').value || today();
    const existing = Data.total(acts().filter(a => a.date === date && a.id !== S.form.editingId));
    const tgt = target();
    const after = existing + val;
    const pct = Math.min(100, (after / tgt) * 100);
    const carKm = val / 0.13;
    $('#logPreview').innerHTML = `
      <div><span class="eyebrow">Estimated impact</span><div class="preview-kg">${kg(val, val && val < 0.1 ? 3 : undefined)}<small> kg CO₂e</small></div></div>
      <span class="tag ${Calc.isVerified(f.status) ? 'verified' : 'estimate'}">${esc(f.scope.replace(/\s*\(.*\)/, ''))}</span>
      <div class="preview-eq">${isFinite(q) && q > 0 ? fmtQty(q) : 0} ${f.unit} × ${f.factor} ${f.factorUnit}${val > 0 && f.subType !== 'trans_petrol_car' ? ` ≈ driving ${carKm < 10 ? carKm.toFixed(1) : Math.round(carKm)} km in a petrol car` : ''}</div>
      <div class="preview-budget ${after > tgt ? 'over' : ''}">
        <div class="xp-track"><span style="width:${pct}%"></span></div>
        <small>${relDay(date)}'s total would be <strong>${kg(after)} kg</strong> of your ${kg(tgt, 1)} kg budget${after > tgt ? ' — over target' : ''}.</small>
      </div>`;
  }
  function showFormError(msg) {
    const el = $('#formError');
    el.textContent = msg; el.hidden = false;
  }
  function hideFormError() {
    $('#formError').hidden = true;
    $('#qtyInput').classList.remove('invalid');
  }

  function submitLog(e) {
    e.preventDefault();
    const again = e.submitter && e.submitter.dataset.submit === 'again';
    const q = parseFloat($('#qtyInput').value);
    const date = $('#dateInput').value;
    if (!isFinite(q) || q <= 0) { showFormError('Enter an amount greater than zero.'); $('#qtyInput').classList.add('invalid'); $('#qtyInput').focus(); return; }
    if (q > 100000) { showFormError('That amount looks too large — please double-check.'); $('#qtyInput').focus(); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { showFormError('Pick a valid date.'); return; }
    if (date > today()) { showFormError("You can't log activities in the future."); return; }
    const notes = $('#notesInput').value.trim().slice(0, 140);
    try {
      const rec = Store.build(S.form.subType, q, date, notes);
      if (S.form.editingId) {
        Store.update(S.form.editingId, rec);
        closeModal('logModal');
        toast('Activity updated');
      } else {
        Store.add(rec);
        toast(`Logged ${Calc.shortLabel(rec)} · ${kg(rec.emissionsKg)} kg`, { action: 'Undo', onAction: () => { Store.remove(rec.id); render(); toast('Removed'); } });
        if (again) {
          $('#qtyInput').value = ''; $('#notesInput').value = '';
          hideFormError(); updatePreview(); $('#qtyInput').focus();
        } else {
          closeModal('logModal');
        }
      }
      render();
    } catch (err) {
      showFormError(err.message);
    }
  }

  function quickLog(subType, qty, label, btn) {
    const rec = Store.add(Store.build(subType, qty, today(), ''));
    if (btn) { btn.classList.remove('pop'); void btn.offsetWidth; btn.classList.add('pop'); }
    toast(`${label || Calc.shortLabel(rec)} · ${kg(rec.emissionsKg)} kg logged`, { action: 'Undo', onAction: () => { Store.remove(rec.id); render(); } });
    render();
  }

  function repeatYesterday() {
    const y = addDays(today(), -1);
    const items = acts().filter(a => a.date === y);
    if (!items.length) { toast('Nothing was logged yesterday', { type: 'error' }); return; }
    const added = items.map(a => Store.add(Store.build(a.subType, a.quantity, today(), (a.notes || '').replace(/^\[Demo\]\s*/, ''))));
    toast(`Copied ${added.length} entries from yesterday`, { action: 'Undo', onAction: () => { added.forEach(r => Store.remove(r.id)); render(); } });
    render();
  }

  async function deleteEntry(id) {
    const rec = Store.remove(id);
    if (!rec) return;
    toast(`Deleted ${Calc.shortLabel(rec)}`, { action: 'Undo', onAction: () => { Store.restore(rec); render(); } });
    render();
  }

  /* ==========================================================================
     Modals, palette, toasts, confetti
     ========================================================================== */
  function openModal(id, focusSel) {
    const m = $(`#${id}`);
    S.lastFocus = document.activeElement;
    m.hidden = false;
    document.body.style.overflow = 'hidden';
    const target = focusSel ? $(focusSel, m) : m.querySelector('input, button:not([data-close]), select');
    if (target) setTimeout(() => target.focus(), 30);
  }
  function closeModal(id) {
    const m = $(`#${id}`);
    if (!m || m.hidden) return;
    m.hidden = true;
    if (!$$('.modal').some(x => !x.hidden)) document.body.style.overflow = '';
    if (S.lastFocus && S.lastFocus.focus) S.lastFocus.focus();
  }
  const openModalEl = () => $$('.modal').find(m => !m.hidden);

  function confirmDialog({ title, text, ok = 'Confirm' }) {
    return new Promise(resolve => {
      $('#confirmTitle').textContent = title;
      $('#confirmText').textContent = text;
      const btn = $('#confirmOk');
      btn.textContent = ok;
      const m = $('#confirmModal');
      const done = v => { m.removeEventListener('modal-close', onClose); btn.onclick = null; closeModal('confirmModal'); resolve(v); };
      const onClose = () => done(false);
      btn.onclick = () => done(true);
      m.addEventListener('modal-close', onClose, { once: true });
      openModal('confirmModal', '#confirmOk');
    });
  }

  /* Command palette */
  let paletteItems = [], paletteIdx = 0;
  function paletteCommands() {
    const nav = ORDER.map((r, i) => ({ group: 'Go to', label: ROUTES[r].title, hint: String(i + 1), ico: { today: 'i-sun-leaf', insights: 'i-chart', history: 'i-list', missions: 'i-trophy', simulator: 'i-flask', learn: 'i-book', settings: 'i-gear' }[r], run: () => go(r) }));
    const actions = [
      { group: 'Actions', label: 'Log an activity', hint: 'N', ico: 'i-plus', run: () => openLog() },
      { group: 'Actions', label: 'Repeat yesterday\'s entries', ico: 'i-repeat', run: repeatYesterday },
      { group: 'Actions', label: 'Toggle dark / light theme', hint: 'T', ico: 'i-moon', run: cycleTheme },
      { group: 'Actions', label: 'Export CSV', ico: 'i-download', run: exportCSV },
      { group: 'Actions', label: 'Backup data (JSON)', ico: 'i-download', run: exportJSON },
      { group: 'Actions', label: 'Load sample data', ico: 'i-sparkle', run: seedDemo }
    ];
    const quick = Object.values(Calc.FACTORS).map(f => ({
      group: 'Log quickly', label: `Log ${f.short}`, hint: Calc.SECTORS[f.category].label, ico: Calc.SECTORS[f.category].icon,
      run: () => openLog({ subType: f.subType })
    }));
    const missions = Missions.CATALOG.map(m => ({ group: 'Missions', label: `${Missions.isDone(m.id) ? 'Undo' : 'Complete'}: ${m.title}`, hint: `+${m.points} XP`, ico: 'i-trophy', run: () => toggleMission(m.id) }));
    return [...actions, ...nav, ...quick, ...missions];
  }
  function openPalette() {
    $('#paletteInput').value = '';
    renderPalette();
    openModal('paletteModal', '#paletteInput');
  }
  function renderPalette() {
    const q = $('#paletteInput').value.trim().toLowerCase();
    const all = paletteCommands();
    paletteItems = q ? all.filter(c => (c.label + ' ' + (c.hint || '') + ' ' + c.group).toLowerCase().includes(q)) : all.filter(c => c.group !== 'Log quickly' && c.group !== 'Missions');
    paletteIdx = 0;
    if (!paletteItems.length) { $('#paletteList').innerHTML = '<li class="palette-empty">No results</li>'; return; }
    let html = '', grp = '';
    paletteItems.forEach((c, i) => {
      if (c.group !== grp) { grp = c.group; html += `<li class="palette-group" role="presentation">${grp}</li>`; }
      html += `<li class="palette-item ${i === 0 ? 'active' : ''}" role="option" data-pi="${i}" aria-selected="${i === 0}"><span class="p-ico">${icon(c.ico)}</span><span>${esc(c.label)}</span>${c.hint ? `<small>${esc(c.hint)}</small>` : ''}</li>`;
    });
    $('#paletteList').innerHTML = html;
  }
  function movePalette(d) {
    if (!paletteItems.length) return;
    paletteIdx = (paletteIdx + d + paletteItems.length) % paletteItems.length;
    $$('.palette-item').forEach(el => {
      const on = Number(el.dataset.pi) === paletteIdx;
      el.classList.toggle('active', on); el.setAttribute('aria-selected', on);
      if (on) el.scrollIntoView({ block: 'nearest' });
    });
  }
  function runPalette(i = paletteIdx) {
    const c = paletteItems[i];
    if (!c) return;
    closeModal('paletteModal');
    setTimeout(c.run, 10);
  }

  /* Toasts */
  function toast(msg, { action, onAction, icon: ico = 'i-check', type = '' } = {}) {
    const stack = $('#toastStack');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.setAttribute('role', 'status');
    el.innerHTML = `<span class="t-ico">${icon(type === 'error' ? 'i-x' : ico)}</span><span class="t-msg">${esc(msg)}</span>${action ? `<button type="button">${esc(action)}</button>` : ''}`;
    const remove = () => { el.classList.add('out'); setTimeout(() => el.remove(), 250); };
    if (action) el.querySelector('button').addEventListener('click', () => { onAction && onAction(); remove(); });
    stack.appendChild(el);
    while (stack.children.length > 3) stack.firstElementChild.remove();
    setTimeout(remove, action ? 6000 : 3200);
  }

  /* Confetti */
  function confetti(fromEl) {
    if (reducedMotion()) return;
    const c = $('#confetti');
    const ctx = c.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    c.width = innerWidth * dpr; c.height = innerHeight * dpr;
    ctx.scale(dpr, dpr);
    const rect = fromEl && fromEl.getBoundingClientRect ? fromEl.getBoundingClientRect() : { left: innerWidth / 2, top: innerHeight / 3, width: 0, height: 0 };
    const ox = rect.left + rect.width / 2, oy = rect.top + rect.height / 2;
    const colors = ['--c-transport', '--c-electricity', '--c-water', '--c-food', '--c-waste', '--brand', '--accent'].map(cssVar);
    const parts = Array.from({ length: 90 }, () => ({
      x: ox, y: oy,
      vx: (Math.random() - .5) * 12, vy: -Math.random() * 11 - 3,
      r: Math.random() * 5 + 3, rot: Math.random() * 6, vr: (Math.random() - .5) * .3,
      color: colors[Math.floor(Math.random() * colors.length)], leaf: Math.random() > .5
    }));
    let frame = 0;
    (function tick() {
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      parts.forEach(p => {
        p.vy += .32; p.vx *= .985; p.x += p.vx; p.y += p.vy; p.rot += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.globalAlpha = Math.max(0, 1 - frame / 90);
        ctx.fillStyle = p.color;
        if (p.leaf) { ctx.beginPath(); ctx.ellipse(0, 0, p.r, p.r / 2.2, 0, 0, Math.PI * 2); ctx.fill(); }
        else ctx.fillRect(-p.r / 2, -p.r / 2, p.r, p.r * .6);
        ctx.restore();
      });
      if (++frame < 90) requestAnimationFrame(tick); else ctx.clearRect(0, 0, innerWidth, innerHeight);
    })();
  }

  /* ==========================================================================
     Data actions
     ========================================================================== */
  function download(name, content, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function exportCSV() {
    const list = acts();
    if (!list.length) { toast('Nothing to export yet', { type: 'error' }); return; }
    const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['Activity ID', 'Date', 'Category', 'Subtype Code', 'Subtype Title', 'Quantity', 'Unit', 'Emission Factor', 'Factor Unit', 'Estimated Emissions (kg CO2e)', 'Scope', 'Verification Status', 'Formula Text', 'Notes', 'Is Demo'];
    const rows = list.map(a => [q(a.id), q(a.date), q(a.category), q(a.subType), q(a.subTypeLabel || a.subType), a.quantity, q(a.unit), a.emissionFactor, q(a.factorUnit), a.emissionsKg, q(a.scope), q(a.status), q(a.formula), q(a.notes), a.isDemo ? 'true' : 'false']);
    download(`ecotrack_activities_${today()}.csv`, '﻿' + [head.join(','), ...rows.map(r => r.join(','))].join('\r\n'), 'text/csv;charset=utf-8');
    toast(`Exported ${list.length} activities`);
  }
  function exportJSON() {
    download(`ecotrack_backup_${today()}.json`, JSON.stringify(Store.exportBackup(), null, 2), 'application/json');
    toast('Backup downloaded');
  }
  function importJSON(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const n = Store.importBackup(JSON.parse(reader.result));
        Missions.touch();
        toast(`Restored ${n} new ${n === 1 ? 'activity' : 'activities'}`);
        applyTheme();
        render();
      } catch (e) {
        toast(e.message || 'Could not read that file', { type: 'error' });
      }
    };
    reader.readAsText(file);
  }
  function seedDemo() {
    const n = Store.seedDemo();
    Missions.touch();
    toast(`Loaded ${n} sample entries (3 weeks)`, { icon: 'i-sparkle', action: 'Remove', onAction: () => { Store.removeDemo(); render(); } });
    render();
  }
  async function removeDemo() {
    const n = Store.removeDemo();
    toast(n ? `Removed ${n} sample entries` : 'No sample data to remove');
    render();
  }
  async function resetAll() {
    const ok = await confirmDialog({ title: 'Delete all activities?', text: `This permanently removes all ${acts().length} activities stored in this browser. Consider downloading a backup first. This can't be undone.`, ok: 'Delete everything' });
    if (!ok) return;
    Store.clear();
    toast('All activities deleted');
    render();
  }
  function copySummary() {
    const list = Data.inRange(acts(), S.range);
    const rangeLabel = S.range === 'all' ? 'all time' : `last ${S.range} days`;
    const sec = Object.entries(Data.bySector(list)).sort((a, b) => b[1] - a[1]);
    const total = Data.total(list);
    const text = list.length
      ? `🌱 My EcoTrack footprint (${rangeLabel}): ${kg(total)} kg CO₂e · ${kg(Data.dailyAvg(list))} kg/day average (target ${kg(target(), 1)}). Biggest source: ${Calc.SECTORS[sec[0][0]].label} (${((sec[0][1] / total) * 100).toFixed(0)}%).`
      : `🌱 I'm tracking my carbon footprint with EcoTrack.`;
    const done = () => toast('Summary copied to clipboard', { icon: 'i-copy' });
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
    else fallbackCopy(text, done);
  }
  function fallbackCopy(text, done) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { toast('Copy failed', { type: 'error' }); }
    ta.remove();
  }

  /* Mobile menu */
  function openMenu() { $('#sidebar').classList.add('open'); $('#scrim').classList.add('open'); }
  function closeMenu() { $('#sidebar').classList.remove('open'); $('#scrim').classList.remove('open'); }

  /* ==========================================================================
     Events
     ========================================================================== */
  function bindGlobal() {
    const actions = {
      log: () => openLog(),
      palette: openPalette,
      menu: openMenu,
      'close-menu': closeMenu,
      'repeat-yesterday': repeatYesterday,
      'export-csv': exportCSV,
      'export-json': exportJSON,
      'import-json': () => $('#importFile').click(),
      'seed-demo': seedDemo,
      'remove-demo': removeDemo,
      'reset-all': resetAll,
      'copy-summary': copySummary,
      'more-history': () => { S.histLimit += 120; renderHistory(); },
      'clear-filters': () => { S.histFilter = 'all'; S.histSearch = ''; $('#historySearch').value = ''; renderHistory(); },
      'sim-swap': () => {
        const s = S.sim;
        [s.a, s.b, s.qa, s.qb] = [s.b, s.a, s.qb, s.qa];
        s.preset = null; syncSimForm(); renderSimResult();
      }
    };

    document.addEventListener('click', e => {
      const t = e.target;
      const act = t.closest('[data-action]');
      if (act && actions[act.dataset.action]) { e.preventDefault(); actions[act.dataset.action](); return; }

      const close = t.closest('[data-close]');
      if (close) { const m = close.closest('.modal'); if (m) { m.dispatchEvent(new Event('modal-close')); closeModal(m.id); } return; }

      const themeBtn = t.closest('[data-theme-set]');
      if (themeBtn) { setTheme(themeBtn.dataset.themeSet); return; }

      const quick = t.closest('[data-quick]');
      if (quick) { const q = QUICK[Number(quick.dataset.quick)]; quickLog(q.subType, q.qty, q.label, quick); return; }

      const rep = t.closest('[data-repeat]');
      if (rep) {
        e.preventDefault(); e.stopPropagation();
        const a = acts().find(x => x.id === rep.dataset.repeat);
        if (a) quickLog(a.subType, a.quantity, Calc.shortLabel(a));
        return;
      }
      const ed = t.closest('[data-edit]');
      if (ed) { e.preventDefault(); e.stopPropagation(); openLog({ editId: ed.dataset.edit }); return; }
      const del = t.closest('[data-del]');
      if (del) { e.preventDefault(); e.stopPropagation(); deleteEntry(del.dataset.del); return; }

      const mis = t.closest('[data-mission]');
      if (mis) { toggleMission(mis.dataset.mission, mis); return; }

      const hf = t.closest('[data-hfilter]');
      if (hf) { S.histFilter = hf.dataset.hfilter; S.histLimit = 120; renderHistory(); return; }

      const rg = t.closest('#rangeSeg [data-range]');
      if (rg) { S.range = rg.dataset.range === 'all' ? 'all' : Number(rg.dataset.range); renderInsights(); return; }

      // Log form pickers
      const ps = t.closest('[data-pick-sector]');
      if (ps) { pickSector(ps.dataset.pickSector); return; }
      const pt = t.closest('[data-pick-type]');
      if (pt) { pickType(pt.dataset.pickType); return; }
      const qc = t.closest('[data-qty]');
      if (qc) { $('#qtyInput').value = qc.dataset.qty; hideFormError(); updatePreview(); return; }
      const st = t.closest('[data-step]');
      if (st) {
        const cur = parseFloat($('#qtyInput').value) || 0;
        const step = cur >= 20 ? 5 : cur >= 5 ? 1 : 0.5;
        $('#qtyInput').value = Math.max(0, +(cur + Number(st.dataset.step) * step).toFixed(2));
        hideFormError(); updatePreview(); return;
      }
      const dc = t.closest('[data-date-offset]');
      if (dc) { $('#dateInput').value = addDays(today(), Number(dc.dataset.dateOffset)); updateUnit(); updatePreview(); return; }

      // Simulator
      const pr = t.closest('[data-preset]');
      if (pr) { loadPreset(pr.dataset.preset); return; }
      const ss = t.closest('[data-sim-sector]');
      if (ss) {
        const opts = Calc.byCategory(ss.dataset.simSector);
        const sorted = opts.slice().sort((x, y) => y.factor - x.factor);
        Object.assign(S.sim, { category: ss.dataset.simSector, a: sorted[0].subType, b: sorted[sorted.length - 1].subType, qa: Calc.SECTORS[ss.dataset.simSector].chips[2] || 1, preset: null });
        S.sim.qb = S.sim.qa;
        syncSimForm(); renderSimResult(); return;
      }
      const hz = t.closest('#simHorizon [data-days]');
      if (hz) { S.sim.days = Number(hz.dataset.days); syncSimForm(); renderSimResult(); return; }

      const pi = t.closest('[data-pi]');
      if (pi) { runPalette(Number(pi.dataset.pi)); return; }

      // close mobile menu when tapping a nav link
      if (t.closest('.sidebar a')) closeMenu();
    });

    // Log form
    $('#logForm').addEventListener('submit', submitLog);
    $('#qtyInput').addEventListener('input', () => { hideFormError(); updatePreview(); });
    $('#dateInput').addEventListener('input', () => { updateUnit(); updatePreview(); });
    $('#applianceAdd').addEventListener('click', () => {
      const a = APPLIANCES[Number($('#applianceSelect').value)];
      const hrs = parseFloat($('#applianceHours').value) || 0;
      if (hrs <= 0) return;
      const kwh = +(a.kw * hrs).toFixed(3);
      const cur = parseFloat($('#qtyInput').value) || 0;
      $('#qtyInput').value = +(cur + kwh).toFixed(3);
      $('#applianceNote').textContent = `Added ${a.label}: ${a.kw} kW × ${hrs} h = ${kwh} kWh`;
      hideFormError(); updatePreview();
    });

    // History controls
    let searchTimer;
    $('#historySearch').addEventListener('input', e => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { S.histSearch = e.target.value; S.histLimit = 120; renderHistory(); }, 120);
    });
    $('#historySort').addEventListener('change', e => { S.histSort = e.target.value; renderHistory(); });

    // Factor search
    $('#factorSearch').addEventListener('input', renderFactors);

    // Simulator inputs
    $('#simA').addEventListener('change', e => { S.sim.a = e.target.value; S.sim.preset = null; syncSimForm(); renderSimResult(); });
    $('#simB').addEventListener('change', e => { S.sim.b = e.target.value; S.sim.preset = null; syncSimForm(); renderSimResult(); });
    $('#simQtyA').addEventListener('input', e => { S.sim.qa = Math.max(0, parseFloat(e.target.value) || 0); S.sim.preset = null; $$('[data-preset]').forEach(b => b.classList.remove('active')); renderSimResult(); });
    $('#simQtyB').addEventListener('input', e => { S.sim.qb = Math.max(0, parseFloat(e.target.value) || 0); S.sim.preset = null; $$('[data-preset]').forEach(b => b.classList.remove('active')); renderSimResult(); });

    // Settings
    $('#setName').addEventListener('input', e => { Store.saveSettings({ name: e.target.value.trim().slice(0, 30) }); renderHeader(); });
    $('#setTarget').addEventListener('input', e => {
      const v = parseFloat(e.target.value);
      Store.saveSettings({ target: v });
      $('#setTargetVal').textContent = `${kg(v, 1)} kg/day`;
    });
    $('#setTarget').addEventListener('change', () => { toast(`Daily target set to ${kg(target(), 1)} kg`); renderSidebar(); });
    $('#importFile').addEventListener('change', e => { const f = e.target.files[0]; if (f) importJSON(f); e.target.value = ''; });

    // Palette
    $('#paletteInput').addEventListener('input', renderPalette);
    $('#paletteInput').addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); movePalette(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); movePalette(-1); }
      else if (e.key === 'Enter') { e.preventDefault(); runPalette(); }
    });

    // Keyboard
    document.addEventListener('keydown', e => {
      const m = openModalEl();
      if (e.key === 'Escape') {
        if (m) { m.dispatchEvent(new Event('modal-close')); closeModal(m.id); }
        else closeMenu();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (m && m.id === 'paletteModal') closeModal('paletteModal'); else if (!m) openPalette(); return; }
      if (m) { if (e.key === 'Tab') trapFocus(e, m); return; }
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) || document.activeElement.isContentEditable;
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'n' || e.key === 'N') { e.preventDefault(); openLog(); }
      else if (e.key === '/') { e.preventDefault(); go('history'); setTimeout(() => $('#historySearch').focus(), 50); }
      else if (e.key === 't' || e.key === 'T') { cycleTheme(); }
      else if (/^[1-7]$/.test(e.key)) { go(ORDER[Number(e.key) - 1]); }
    });

    // Topbar border on scroll
    const tb = $('.topbar');
    window.addEventListener('scroll', () => tb.classList.toggle('scrolled', scrollY > 4), { passive: true });

    // Refresh "today" if the date rolls over while the app is open
    let lastDay = today();
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && today() !== lastDay) { lastDay = today(); render(); }
    });
  }

  function trapFocus(e, modal) {
    const f = $$('button:not([disabled]):not([hidden]), input:not([hidden]), select, [href], summary, [tabindex]:not([tabindex="-1"])', modal)
      .filter(el => el.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  return { init, render, toast, go };
})();

document.addEventListener('DOMContentLoaded', UI.init);
