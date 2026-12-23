# Gym Log

A lightweight, mobile-first Progressive Web App (PWA) for logging weekly workouts, tracking progress, and exporting clean summary cards.

Gym Log runs entirely in the browser with zero backend, user accounts, or external APIs.

## Features

- **Fast Daily Logging:** Independent fields for reps, sets, equipment, and weight (`kg`), with instant validation and an undo toast for accidental deletes.
- **Session Metrics:** Track duration (`min`), calories burned (`kcal`), heart rate (`bpm`), and optional session effort.
- **Smart Exercise Autocomplete:** 132-exercise static catalogue with alias and typo matching, automatic equipment selection, and permanent memory for custom exercises.
- **Weekly Auto-Flush:** Daily logs stay scoped to the current week (Monday–Sunday). When a new week begins, a prompt opens last week's summary so you can share or save it before clearing old logs.
- **Dashboard PNG Exports:** Share your daily workout as a formatted PNG card (4-column table, 3 metric cards, and 7-day weekday strip), plus PNG exports for weekly progress charts and the weekly summary.
- **Weekly Analytics:** Interactive SVG progress charts (highest weight, total reps, total sets) and a Weekly Summary modal.
- **Mobile-First PWA + Desktop Fluidity:** Pinch-to-zoom locked for a native mobile feel, with a responsive 2-column dashboard on desktop screens powered by Bootstrap 5 CSS and custom theme tokens.
- **Offline Ready & Themeable:** Full offline caching via Service Worker (`sw.js`) with light and dark modes.

## Architecture

- `index.html` — Semantic layout using Bootstrap 5 CSS and native `<dialog>` modals.
- `style.css` — Light/dark theme tokens, PWA viewport lock, circular weekday strip, and responsive overrides.
- `app.js` — Application state, local storage persistence, autocomplete, analytics, weekly flush, and Canvas PNG exports.
- `exercises.json` — Static catalogue of 132 exercises with aliases and canonical equipment types.
- `manifest.json` — PWA metadata and icons.
- `sw.js` — Versioned offline application shell (`gym-log-v16`) and Bootstrap CSS caching.
- `regression-tests.cjs` — Zero-dependency Node.js test suite for data logic, weekly flush, and service-worker caching.
- `.github/workflows/static.yml` — Automated CI test run and GitHub Pages deployment.
- `.vscode/settings.json` — Format-on-save and 2-space indentation rules.

## Data & Privacy

All workout data stays strictly on your device in `localStorage`. Nothing is sent to any server.

Storage keys:
- `gymlog:v3` — Active weekly workout logs.
- `gymlog:v2:backup` — Preserved backup if migrated from v2.
- `gymlog:exercise-names` — Permanent list of custom and recently used exercise names.
- `gymlog:theme` — Saved light/dark theme preference.

## Testing

Run the regression test suite locally with Node.js (no dependencies required):

```bash
node regression-tests.cjs
