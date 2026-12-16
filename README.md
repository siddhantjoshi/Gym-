# Gym Log

A lightweight weekly workout log that runs as a static web app. It stores workout data in the current browser and does not send exercise or health information to a server.

## Features

- **Weekly workout log:** Record exercise name, reps and sets, equipment, weight, duration, calories, and heart rate for each day from Monday through Sunday.
- **Exercise name suggestions:** Names are remembered on the device and offered as autocomplete suggestions in future entries. Exercise names are stored separately from weekly workout data.
- **Fast exercise entry:** Exercise names are capitalized as they are typed. The reps-and-sets field opens a numeric keyboard and has a dash button for entries such as `10-3` (10 reps for 3 sets). Entering only `10` means 10 reps in one set.
- **Add-row validation:** A new exercise row can be added only after every existing exercise name has been filled in.
- **Future-day protection:** Future dates remain visible in the week, but cannot be selected or edited.
- **Weekly progress chart:** The analytics card is limited to the current week and lets you select an exercise. One combined graph shows daily total sets, total reps (reps × sets), and highest recorded weight. Each colored line has its own labeled value scale, so the trends share a graph without implying that sets, reps, and kilograms use the same units.
- **Week-to-date summary:** The summary is available throughout the week and updates as entries change. It covers Monday through the current date and shows exercise entries, average reps and sets per entry, average recorded weight, average heart rate, and workout days. A trophy icon in the header jumps to the summary.
- **Image downloads:** The workout card, analytics, and week-to-date summary can each be downloaded directly as PNG images.
- **Theme and offline support:** Follow the device's light/dark setting or choose a theme with the header button. The app shell is cached for offline use after it has loaded.
- **Installable app:** The web manifest and icons support installation on compatible browsers and devices.

## Data and privacy

All data stays in browser storage on the current device:

- Current-week entries use the `gymlog:v2` local-storage key.
- The exercise-name suggestion list uses `gymlog:exercise-names` and is not reset when a new week begins.
- The theme preference uses `gymlog:theme`.

The week-to-date summary is calculated from the current week's entries and does not have a separate storage key. The app does not have a server database, account system, or cross-device synchronization. Clearing this site's browser data removes the locally stored entries, suggestions, and preferences. Older raw workout weeks are not kept as a long-term history.

## Use

Open the deployed site in a modern browser, choose a day, and fill in the exercise and workout fields. Exercise names are required before adding another row. Use the `-` button in the reps-and-sets field to separate the two numbers. Select an exercise in the analytics card to view its current-week charts.

The download buttons save PNG files directly; they do not open an image preview. The weekly summary starts with Monday's data and includes entries through today.

## Deployment

This repository is a static site deployed to GitHub Pages by `.github/workflows/static.yml`. Pushes to `main` and manual workflow dispatches run the deployment workflow. The service worker caches the app shell; increment the cache name in `sw.js` when changing the shell so existing installations fetch updated files.
