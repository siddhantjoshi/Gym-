# Gym Log

A lightweight, offline-first Progressive Web App (PWA) for logging weekly workouts, tracking 8-week progress, and exporting clean summary cards. Runs entirely in the browser with zero backend or external CDN dependencies.

## Features

- **Fast Daily Logging:** Dynamic per-set rows (`+` / `−`), equipment selection, instant validation, and a 5-second undo toast.
- **Barbell Weight Stepper & Plate Helper:** Selecting `Barbell` reveals a read-only `−` | `15 kg` | `+` bar-weight stepper (±1 kg steps) beside the equipment dropdown and a silent per-side plate breakdown under each set above the bar weight.
- **Automatic PR & Streak Badges:** Automatically flags lifts that beat your previous `Last max` (`PR +2.5 kg`) and displays your consecutive weekly streak (`4w streak`) in the Weekly Summary.
- **Smart Autocomplete & Muscle Split:** 132-exercise static catalogue with explicit muscle tags (`Chest`, `Back`, `Legs`, `Shoulders`, `Arms`, `Core`, `Full Body`), alias/typo matching, and an automatic Muscle Split bar.
- **Weekly Auto-Flush & 8-Week History:** Daily logs stay scoped to Monday–Sunday. On a new week, a prompt lets you share last week's summary before clearing old logs, while archiving a lightweight 8-week snapshot and preserving `Last max` memory.
- **Weekly & 8-Week Charts:** Interactive 3-panel SVG charts (`Highest weight`, `Total reps`, `Total sets`) with a `This week | 8 weeks` toggle and tap-to-inspect progression deltas.
- **Theme-Aware PNG Exports:** Export formatted PNG cards for your daily workout (with effort & `PR` pills), weekly/8-week charts, and weekly summary (with Muscle Split & streak pill).
- **100% Offline PWA:** Locally hosted Bootstrap 5 CSS, Cool Slate & Indigo light mode and Dark mode, and a non-destructive `Update available` refresh banner (`sw.js`).

## Architecture

```text
gym-log/
├── .github/workflows/static.yml  # CI test run + GitHub Pages deploy
├── vendor/bootstrap.min.css      # Local Bootstrap 5 CSS
├── js/
│   ├── utils.js                  # Date/number helpers, haptics, Barbell plate math
│   ├── storage.js                # localStorage (v3), v2 migration, last-lift, 8-week history
│   ├── catalogue.js              # exercises.json loader, fuzzy search, muscle lookup
│   ├── metrics.js                # Validation, PR deltas, weekly streak, muscle split
│   ├── charts.js                 # Weekly & 8-week interactive SVG charts
│   ├── export.js                 # Theme-aware Canvas PNG generators
│   └── app.js                    # DOM rendering, Barbell stepper, PWA update banner
├── index.html                    # Semantic layout & native <dialog> modal
├── style.css                     # Dual-theme tokens & responsive layout
├── exercises.json                # 132 exercises with aliases, equipment, and muscle tags
├── manifest.json                 # PWA metadata
├── sw.js                         # Versioned offline cache (gym-log-v19)
├── package.json                  # ES module config for Node.js testing
└── regression-tests.cjs          # Zero-dependency Node.js test suite
