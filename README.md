# EcoTrack 🌱 — Grow a lighter footprint (India edition)

EcoTrack is a private, client-side carbon footprint tracker calibrated with **verified Indian emission factors** (CEA, ARAI, BEE, CPCB and peer-reviewed literature). Log everyday choices — your commute, meals, geyser, waste — see their honest carbon cost, and grow a living grove as you build greener habits.

No sign-up, no server, no build step. Your data never leaves your browser.

---

## Quick start

```bash
cd EcoTrack
python -m http.server 8080
```

Open <http://localhost:8080>. You can also open `index.html` directly in any modern browser.

Want to explore first? Click **Explore with sample data** on the welcome card (or *Settings → Sample data → Load*) to load three weeks of realistic entries. Remove them with one click later — your own entries are never touched.

---

## What's inside

| Page | What it does |
|---|---|
| **Today** (`#today`) | Daily **carbon budget ring** split by sector, your **living grove**, **one-tap logging** for common activities, *Repeat yesterday*, weekly stats, auto-generated insights, today's mission and a tip for your biggest sector. |
| **Insights** (`#insights`) | 7 / 30 / 90-day / all-time ranges, daily emissions **stacked by sector** with your target line, sector donut, comparison against India & global averages, a 20-week **footprint calendar** heatmap, and your biggest contributors. *Copy summary* puts a shareable one-liner on your clipboard. |
| **History** (`#history`) | Entries grouped by day with day totals coloured against your target. Search, filter by sector, sort, expand any entry to audit its formula/scope/source, and repeat, edit or delete (with **Undo**). |
| **Missions** (`#missions`) | 10 India-specific daily challenges, XP, 6 grove levels (Seedling → Forest Guardian), a 7-day activity strip and 10 progress-tracked badges. |
| **Simulator** (`#simulator`) | 8 one-click swaps (car → metro, petrol → EV scooter, rooftop solar, mutton → veg thali, compost…) plus a custom A-vs-B builder over a day, month, year or 5 years, with real-world equivalents. |
| **Methodology** (`#learn`) | The single formula behind every number, GHG Protocol scopes, Indian baselines and a searchable, expandable emission factor library. |
| **Settings** (`#settings`) | Your name and **adjustable daily target**, Light / System / Dark theme, CSV export, **JSON backup & restore**, sample data, storage info and reset. |

Old links (`#overview`, `#analytics`, `#activity-log`, `#methodology`) still work.

### Logging made easy
- **Sector tiles and activity cards** instead of dropdowns, with each option's emission factor shown.
- **Quick amount chips** and **+/− steppers**.
- **Appliance estimator** for electricity: pick an appliance and hours (e.g. 1.5-ton AC × 2 h) and it adds the kWh for you.
- **Today / Yesterday** date chips, and a **live preview** showing the kg CO₂e, the formula, a petrol-car equivalent and how much of the day's budget it uses.
- **Save & add another** for logging several things in a row.

### Your grove
A procedurally drawn plant that **grows with your XP level** (more leaves, then flowers) and whose **health reflects your 7-day average versus your target** — sunny when you're under it, wilting under a cloud when you're well over.

### Keyboard shortcuts
| Key | Action |
|---|---|
| `N` | Log an activity |
| `Ctrl/⌘ + K` | Command palette (jump anywhere, log any activity, toggle theme, export…) |
| `/` | Search history |
| `1`–`7` | Switch pages |
| `T` | Toggle dark / light |
| `Esc` | Close dialogs |

---

## Data model & storage

Everything lives in `localStorage` under the same keys as v2, so **existing data carries over automatically**:

- `ecotrack_india_activities_v1` — activity records
- `ecotrack_india_missions_v1` — mission history and XP
- `ecotrack_india_settings_v1` — theme, name and daily target

```ts
interface ActivityRecord {
  id: string;            // "act_…" or "demo_…"
  category: 'transport' | 'electricity' | 'water' | 'food' | 'waste';
  subType: string;       // e.g. "trans_metro_train"
  subTypeLabel: string;  // full descriptive label
  quantity: number;      // > 0
  unit: string;          // km | kWh | litres | meals | kg
  date: string;          // YYYY-MM-DD (no future dates)
  emissionFactor: number;
  factorUnit: string;
  emissionsKg: number;   // quantity × emissionFactor (4 dp)
  scope: string;
  status: string;        // verification status
  source: string;
  assumptions: string;
  formula: string;       // human-readable equation
  notes?: string;
  isDemo?: boolean;      // sample data, removable in one click
  createdAt: string;
  updatedAt?: string;
}
```

**Backups** (`Settings → Backup`) are JSON files containing activities, missions and settings. **Restore** merges records by ID, so it never creates duplicates.

---

## Methodology

```
Estimated emissions (kg CO₂e) = Quantity × Emission factor
```

| Activity | Factor | Source |
|---|---|---|
| Grid electricity | 0.6751 kg CO₂/kWh | CEA CO₂ Baseline Database v22.0 (2024) |
| Petrol 2-wheeler | 0.0412 kg/km | ARAI / ICCT India |
| Electric 2-wheeler | 0.0203 kg/km | ~0.030 kWh/km × CEA grid |
| Petrol car | 0.130 kg/km | ARAI AIS-137 / BEE |
| Diesel car / SUV | 0.155 kg/km | ARAI AIS-137 / BEE |
| Electric car | 0.0945 kg/km | ~0.140 kWh/km × CEA grid |
| CNG auto-rickshaw | 0.035 kg/p-km | ARAI / MoPNG / TERI |
| City bus | 0.018 kg/p-km | BEE / Shakti Foundation |
| Metro / electric train | 0.015 kg/p-km | DMRC sustainability disclosures |
| Walk / cycle, rooftop solar | 0 | Operational zero |
| Tap water | 0.00024 kg/L | CPHEEO pumping benchmarks |
| Geyser hot water | 0.0236 kg/L | 20→50 °C × CEA grid |
| Veg thali | 0.70 kg/meal | ICAR / Poore & Nemecek 2018 |
| Paneer / dairy meal | 1.30 kg/meal | Poore & Nemecek 2018 |
| Chicken / egg / fish | 2.10 kg/meal | Our World in Data |
| Mutton / red meat | 4.50 kg/meal | IPCC / Poore & Nemecek 2018 |
| Mixed waste to landfill | 0.52 kg/kg | CPCB / MoEFCC |
| Recycled dry waste | 0.05 kg/kg | CPCB / TERI |
| Composted wet waste | 0.08 kg/kg | IPCC waste guidelines |

**Reference baselines:** India national per-capita ≈ 5.3 kg CO₂e/day (1.95 t/yr, World Bank / MoEFCC / EDGAR 2022); household lifestyle target ≈ 3.0 kg/day (educational benchmark — adjustable in Settings).

---

## Tech

Plain HTML, CSS and JavaScript plus [Chart.js 4.4.1](https://www.chartjs.org/) from a CDN. Fonts: Fraunces and Plus Jakarta Sans. Fully responsive (sidebar on desktop, bottom tab bar with a floating log button on mobile), keyboard accessible, and respects `prefers-reduced-motion` and `prefers-color-scheme`.

The previous v2 files are kept in `backup-v2/` for reference.
