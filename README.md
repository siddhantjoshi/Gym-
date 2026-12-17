# Gym Log

A lightweight, mobile-first Progressive Web App
for recording and reviewing workout history.

Gym Log runs entirely in the browser without
requiring a backend, user account or external API.

## Features

- Independent sets, repetitions, equipment and
  weight input fields.
- Individual set-by-set recording.
- Static catalogue of 132 exercises.
- Intelligent exercise autocomplete and aliases.
- Favourite and custom exercises.
- Equipment autofill.
- Historical workout records.
- Exercise-specific analytics.
- Compact workout summaries.
- JSON backup and restore.
- PNG image exports.
- Light and dark themes.
- Offline operation and PWA installation.
- Accessible controls and keyboard navigation.

## Architecture

- index.html: Interface and styling.
- app.js: Application logic and calculations.
- exercises.json: Static exercise catalogue.
- manifest.json: PWA metadata.
- sw.js: Offline caching and cache versioning.

## Data and privacy

Workout records are stored locally on the device.

Storage keys:

- gymlog:v3
- gymlog:v2:backup
- gymlog:exercise-names
- gymlog:exercise-favorites
- gymlog:theme

Historical records are retained across weeks.
Incomplete entries remain editable but are
excluded from workout analytics.

No personal workout information is transmitted
to an application server.

Users can export a JSON backup to preserve or
transfer their records.

## Deployment

The application is deployed as a static website
using GitHub Pages.

Deploy index.html, app.js, exercises.json and
sw.js together.

Increment the service-worker cache version
whenever cached application files are updated.

## Testing

Run the included regression tests:

node regression-tests.cjs

## Licence

See LICENSE for licensing information.