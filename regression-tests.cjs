/* Run with Node.js: node regression-tests.cjs (no browser or dependencies needed).
   Loads app.js and sw.js in isolated VMs to verify data integrity, analytics,
   weekly auto-flush, calories summary, and offline service-worker caching. */

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const root = __dirname;
const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
const catalog = JSON.parse(fs.readFileSync(path.join(root, "exercises.json"), "utf8")).exercises;

// Helper: boots app.js in a sandboxed VM and exposes internal functions for testing
function appHarness(initial = {}, ui = null) {
  const store = new Map(Object.entries(initial));
  const status = { textContent: "", dataset: {} };
  const context = vm.createContext({
    Date,
    Intl,
    console,
    Set,
    Map,
    Math,
    document: ui || { querySelector: () => status },
    window: { crypto: { randomUUID: () => "test-" + Math.random().toString(36).slice(2) } },
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v))
    }
  });

  const instrumented = source.replace(
    /\n  start\(\);\s*\n\}\)\(\);\s*$/,
    `
  globalThis.testApi = {
    loadStore, saveStore, normalizeExercise, normalizeDay, validateExercise, calculateExercise,
    calculateRecords, allWorkoutRecords, validWorkoutDate, resizeSets, blankExercise, blankDay,
    dayHasData, weekRecords, weekDates, summaryGroups, rankCandidate, matchesFor, searchText,
    varying, summaryModel, canonicalName, exactCandidate, applyExerciseChoice, chartSeries,
    canonicalEquipment, chartPoints, chartPanels, removeExercise, restoreExercises, rememberNames,
    numeric, renderChart, oldWeekDates, flushOldWeeks,
    setCatalogue: value => { catalogue = value; },
    setDays: value => { days = value; recordsCache = null; weeklyCache = null; },
    getDays: () => days,
    todayKey, shiftDate, isLocked: () => storageLocked, editDistanceAtMostOne
  };
})();
`
  );

  assert.notEqual(instrumented, source, "test hooks added");
  vm.runInContext(instrumented, context, { filename: "app.js" });
  return { api: context.testApi, store, status };
}

const n = value => JSON.parse(JSON.stringify(value)); // Cross-realm plain objects
const fresh = appHarness();
const { api } = fresh;
const today = api.todayKey();
const old = api.shiftDate(today, -21);
const fixture = (name, reps, kg, equipment = "Dumbbell") => ({ name, reps, equip: equipment, kg: String(kg) });

/* --------------------------------------------------------------------------
   1. Legacy v2 -> v3 Migration & History Totals
   -------------------------------------------------------------------------- */
const legacy = {
  [today]: {
    exercises: [
      fixture("Shoulder press", "8-2", 17.5),
      fixture("Shrugs", "8-2", 15),
      fixture("Dumbbell curl", "12-2", 10),
      fixture("Hammer curl", "10-2", 10)
    ],
    duration: "36",
    calories: "35",
    hr: "85"
  },
  [old]: { exercises: [fixture("Bench press", "8-2", 15, "Barbell")] }
};
const before = JSON.stringify(legacy);
const migrated = appHarness({ "gymlog:v2": before });
migrated.api.loadStore();
assert.equal(migrated.store.get("gymlog:v2"), before);
assert.equal(migrated.store.get("gymlog:v2:backup"), before);
assert.equal(Object.keys(migrated.api.getDays()).length, 2);

let records = migrated.api.allWorkoutRecords().filter(r => r.date === today);
let totals = migrated.api.calculateRecords(records);
assert.equal(records.length, 4);
assert.equal(totals.totalSets, 8);
assert.equal(totals.totalReps, 76);
assert.equal(records.find(x => x.exercise.name === "Shoulder press").metrics.totalVolume, 280);
assert.equal(migrated.api.weekRecords().length, 4);
assert.equal(migrated.api.allWorkoutRecords().length, 5);
assert.equal(migrated.api.calculateRecords(migrated.api.allWorkoutRecords()).totalReps, 92);

// Verify Calories, Duration, and Avg BPM appear in Weekly Summary
const summaryStats = migrated.api.summaryModel().stats;
assert.deepEqual(n(summaryStats.find(s => s[0] === "Avg. min")), ["Avg. min", 36]);
assert.deepEqual(n(summaryStats.find(s => s[0] === "Avg. kcal")), ["Avg. kcal", 35]);
assert.deepEqual(n(summaryStats.find(s => s[0] === "Avg. BPM")), ["Avg. BPM", 85]);

// Verify reload idempotence
const migratedRaw = migrated.store.get("gymlog:v3");
const reopened = appHarness({ "gymlog:v3": migratedRaw, "gymlog:v2": before });
reopened.api.loadStore();
assert.equal(reopened.api.allWorkoutRecords().length, 5);
console.log("PASS migration, calories summary, 4 exercises / 8 sets / 76 reps, reload idempotence");

/* --------------------------------------------------------------------------
   2. Weekly Auto-Flush (Clears Previous Weeks, Keeps Current Week)
   -------------------------------------------------------------------------- */
assert.deepEqual(n(migrated.api.oldWeekDates()), [old]);
assert.equal(migrated.api.flushOldWeeks(), true);
assert.deepEqual(n(migrated.api.oldWeekDates()), []);
assert.equal(migrated.api.weekRecords().length, 4);
assert.equal(migrated.api.allWorkoutRecords().length, 4);
console.log("PASS weekly auto-flush removes old weeks while preserving current week");

/* --------------------------------------------------------------------------
   3. Corrupt & Invalid Storage Protection
   -------------------------------------------------------------------------- */
const corrupt = appHarness({ "gymlog:v3": "{invalid" });
corrupt.api.loadStore();
assert.equal(corrupt.api.isLocked(), true);
assert.equal(corrupt.api.saveStore(), false);
assert.equal(corrupt.store.get("gymlog:v3"), "{invalid");

const malformed = appHarness({ "gymlog:v3": JSON.stringify({ version: 3, days: [] }) });
malformed.api.loadStore();
assert.equal(malformed.api.saveStore(), false);
console.log("PASS corrupt and invalid stored records protected from overwrite");

/* --------------------------------------------------------------------------
   4. Drafts, Per-Set Resizing & Bodyweight Handling
   -------------------------------------------------------------------------- */
const draft = api.blankExercise();
draft.name = "Test entry";
draft.equipment = "Dumbbell";
draft.repsDraft = "8";
draft.kgDraft = "17.5";
api.resizeSets(draft, "2");
assert.deepEqual(n(draft.sets), [{ reps: "8", kg: "17.5" }, { reps: "8", kg: "17.5" }]);

draft.perSet = true;
api.resizeSets(draft, "3");
assert.equal(draft.sets.length, 3);
assert.equal(draft.sets[2].reps, "");

api.setDays({ [today]: { exercises: [draft], session: { duration: "", heartRate: "", legacyCalories: "" } } });
assert.equal(api.allWorkoutRecords().length, 0, "incomplete draft excluded entirely");

draft.sets[2] = { reps: "6", kg: "15" };
api.setDays(api.getDays());
totals = api.calculateRecords(api.allWorkoutRecords());
assert.equal(totals.totalSets, 3);
assert.equal(totals.totalReps, 22);
assert.equal(totals.totalVolume, 370);

const oldSets = n(draft.sets);
api.resizeSets(draft, "");
assert.deepEqual(n(draft.sets), oldSets);
assert.equal(api.varying(draft), true);
assert.deepEqual(n(api.normalizeExercise(draft, today, 0, false).sets), oldSets);
console.log("PASS input order, per-set resize, draft exclusion, missing-count data preservation");

const bw = api.normalizeExercise(
  { name: "Example BW", equipment: "Bodyweight", setCount: "1", sets: [{ reps: "5", kg: "bad" }] },
  today,
  0,
  false
);
assert.equal(api.validateExercise(bw), "");
const bm = api.calculateExercise(bw);
assert.equal(bm.totalReps, 5);
assert.equal(bm.totalVolume, null);
assert.equal(bm.sets[0].weightRecorded, false);

const ext = api.normalizeExercise(
  { name: "Example BW", equipment: "Dumbbell", setCount: "1", sets: [{ reps: "5", kg: "10" }] },
  today,
  1,
  false
);
api.setDays({
  [today]: { exercises: [bw, ext], session: { duration: "", heartRate: "", legacyCalories: "" } },
  [api.shiftDate(today, 2)]: { exercises: [ext], session: { duration: "", heartRate: "", legacyCalories: "" } }
});
records = api.allWorkoutRecords();
assert.equal(records.length, 2);
totals = api.calculateRecords(records);
assert.equal(totals.totalReps, 10);
assert.equal(totals.totalVolume, null);
assert.equal(totals.averageWeight, null);
assert.equal(totals.mixedEquipment, true);
console.log("PASS future-date exclusion and equipment-specific load handling");

/* --------------------------------------------------------------------------
   5. Empty Date Persistence & Concurrent-Write Protection
   -------------------------------------------------------------------------- */
const clean = appHarness();
clean.api.loadStore();
clean.api.setDays({ [today]: clean.api.blankDay() });
assert.equal(clean.api.saveStore(), true);
assert.deepEqual(JSON.parse(clean.store.get("gymlog:v3")).days, {});

clean.store.set("gymlog:v3", '{"version":3,"days":{"external":"change"}}');
const next = clean.api.blankDay();
next.exercises[0].name = "Draft";
clean.api.setDays({ [today]: next });
assert.equal(clean.api.saveStore(), false);
assert.match(clean.store.get("gymlog:v3"), /external/);
console.log("PASS empty date not persisted, concurrent-write protection");

/* --------------------------------------------------------------------------
   6. Exercise Catalogue, Autocomplete & Equipment Switching
   -------------------------------------------------------------------------- */
assert.equal(catalog.length, 132);
assert.equal(new Set(catalog.map(x => x.id)).size, 132);
assert.equal(new Set(catalog.map(x => x.name.toLowerCase())).size, 132);
api.setCatalogue(catalog);
assert.equal(api.matchesFor("db shoulder press")[0].name, "Overhead Press");
assert.equal(api.matchesFor("db shoulder press")[0].equipmentTypes[0], "Dumbbell");
assert.ok(api.matchesFor("shouldr").some(x => x.name === "Overhead Press"));
assert.ok(api.matchesFor("press").length <= 5);
console.log("PASS 132 unique catalogue records, alias and typo matching, five-result cap");

const entry = api.blankExercise();
api.applyExerciseChoice(entry, api.exactCandidate("incline dumbbell bench press"));
assert.equal(entry.name, "Incline Bench Press");
assert.equal(entry.equipment, "Dumbbell");
api.applyExerciseChoice(entry, api.exactCandidate("back extension"));
assert.equal(entry.name, "Back Extension");
assert.equal(entry.equipment, "Bodyweight");
api.applyExerciseChoice(entry, api.exactCandidate("Machine Back Extension"));
assert.equal(entry.name, "Back Extension");
assert.equal(entry.equipment, "Machine");
assert.equal(api.canonicalEquipment("Dumbbells"), "Dumbbell");
assert.equal(api.canonicalEquipment("Body Weight"), "Bodyweight");
console.log("PASS equipment switch Dumbbell -> Bodyweight -> Machine, canonical aliases");

/* --------------------------------------------------------------------------
   7. Chart Series, Undo Restoration & Mock SVG Render
   -------------------------------------------------------------------------- */
const dates = api.weekDates();
const record = (date, name, equipment, reps, kg) => {
  const ex = api.normalizeExercise(
    { name, equipment, setCount: "1", sets: [{ reps: String(reps), kg: String(kg) }] },
    date,
    0,
    false
  );
  return { date, exercise: ex, metrics: api.calculateExercise(ex) };
};
const mixedRecords = [
  record(dates[0], "Machine Back Extension", "Machine", 7, 7),
  record(dates[1], "Back Extension", "Machine", 8, 9),
  record(dates[1], "Back Extension", "Dumbbells", 5, 6),
  record(dates[2], "Back Extension", "Bodyweight", 9, "")
];
const weightSeries = api.chartSeries(mixedRecords, "weight", dates);
assert.equal(weightSeries.length, 2);
assert.deepEqual(n(weightSeries.find(x => x.label === "Machine").points.map(p => p.value)), [7, 9, null, null, null, null, null]);
assert.deepEqual(n(api.chartSeries(mixedRecords, "reps", dates)[0].points.map(p => p.value)), [7, 13, 9, null, null, null, null]);
assert.deepEqual(n(api.chartSeries(mixedRecords, "sets", dates)[0].points.map(p => p.value)), [1, 2, 1, null, null, null, null]);
assert.equal(api.numeric("17,5", true), 17.5);
console.log("PASS chart series across days, equipment-specific weight, decimal separator");

const undoHarness = appHarness();
const undoApi = undoHarness.api;
const day = undoApi.blankDay();
day.exercises = [undoApi.blankExercise(), undoApi.blankExercise(), undoApi.blankExercise()];
day.exercises.forEach((ex, i) => (ex.name = "Saved " + i));
const original = n(day.exercises);
undoApi.setDays({ [today]: day });
const deleted = [undoApi.removeExercise(today, 1), undoApi.removeExercise(today, 0), undoApi.removeExercise(today, 0)];
assert.equal(day.exercises.length, 1);
assert.equal(day.exercises[0].name, "");
undoApi.restoreExercises(deleted);
assert.deepEqual(n(day.exercises), original);
console.log("PASS undo restoration order and edits preserved");

class MockNode {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.attrs = {};
    this.value = "";
    this.textContent = "";
    this.dataset = {};
  }
  get options() { return this.children; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  addEventListener() { }
}
const uiNodes = new Map(["#chart-exercise", "#chart-area", "#chart-note", "#chart-legend"].map(id => [id, new MockNode(id)]));
const ui = {
  querySelector: id => uiNodes.get(id),
  createElement: tag => new MockNode(tag),
  createElementNS: (_, tag) => new MockNode(tag)
};
const visual = appHarness({}, ui);
visual.api.setCatalogue(catalog);
const visualDays = {};
const vs = visual.api.weekDates().filter(d => d <= today);
vs.slice(0, 2).forEach((d, i) => {
  visualDays[d] = {
    exercises: [
      visual.api.normalizeExercise(
        { name: "Machine Back Extension", equipment: "Machine", setCount: "2", sets: [{ reps: "8", kg: String(15 + i) }, { reps: "8", kg: String(15 + i) }] },
        d,
        0,
        false
      )
    ],
    session: { duration: "", heartRate: "", legacyCalories: "" }
  };
});
visual.api.setDays(visualDays);
visual.api.renderChart();
const svg = uiNodes.get("#chart-area").children.find(node => node.tag === "svg");
assert.ok(svg);
assert.equal(svg.children.filter(node => node.attrs.class === "panel-title").length, 3);
const sameSvg = svg;
visual.api.renderChart();
assert.equal(uiNodes.get("#chart-area").children[0], sameSvg);
console.log("PASS SVG renders all three panels and skips unchanged redraw");

/* --------------------------------------------------------------------------
   8. Service Worker (sw.js) Precaching & Offline Fallback
   -------------------------------------------------------------------------- */
(async () => {
  const maps = new Map([["gym-log-v10", new Map()], ["unrelated-cache", new Map()]]);
  const handlers = {};
  const asKey = key => (typeof key === "string" ? key : key.url);
  const cache = name => {
    if (!maps.has(name)) maps.set(name, new Map());
    const entries = maps.get(name);
    return {
      addAll: async requests => {
        for (const request of requests) entries.set(asKey(request), new Response("precached:" + asKey(request)));
      },
      match: async key => entries.get(asKey(key))?.clone(),
      put: async (key, response) => entries.set(asKey(key), response.clone())
    };
  };

  let offline = false;
  let claimed = false;
  const context = vm.createContext({
    URL,
    Request,
    Response,
    Set,
    Promise,
    console,
    self: {
      registration: { scope: "https://example.test/Gym-/" },
      clients: { claim: async () => { claimed = true; } },
      addEventListener: (name, fn) => { handlers[name] = fn; }
    },
    caches: {
      open: async name => cache(name),
      keys: async () => Array.from(maps.keys()),
      delete: async name => maps.delete(name)
    },
    fetch: async request => {
      if (offline) throw new Error("offline");
      return new Response("network:" + request.url);
    }
  });

  vm.runInContext(fs.readFileSync(path.join(root, "sw.js"), "utf8"), context, { filename: "sw.js" });
  async function lifecycle(name) {
    let pending;
    handlers[name]({ waitUntil: v => { pending = v; } });
    await pending;
  }

  await lifecycle("install");
  const entries = maps.get("gym-log-v16");
  assert.ok(entries, "gym-log-v16 cache created");
  assert.equal(entries.size, 8);
  assert.ok(entries.has("https://example.test/Gym-/style.css"));
  assert.ok(entries.has("https://example.test/Gym-/app.js"));
  assert.ok(entries.has("https://example.test/Gym-/exercises.json"));

  await lifecycle("activate");
  assert.ok(claimed);
  assert.ok(!maps.has("gym-log-v10"));
  assert.ok(maps.has("unrelated-cache"));

  function intercept(url, mode = "cors", method = "GET") {
    let pending;
    handlers.fetch({ request: { url, mode, method }, respondWith: v => { pending = v; } });
    return pending;
  }

  // Verify Bootstrap CSS is cached on first fetch and served offline afterward
  const bsUrl = "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css";
  const bsOnline = await intercept(bsUrl);
  assert.match(await bsOnline.text(), /bootstrap/);

  offline = true;
  const bsOffline = await intercept(bsUrl);
  assert.match(await bsOffline.text(), /bootstrap/);

  const navigation = await intercept("https://example.test/Gym-/", "navigate");
  assert.match(await navigation.text(), /index.html/);
  const json = await intercept("https://example.test/Gym-/exercises.json");
  assert.match(await json.text(), /exercises.json/);

  assert.equal(intercept("https://example.test/Gym-/missing.json"), undefined);
  assert.equal(intercept("https://example.test/another-app/"), undefined);
  assert.equal(intercept("https://example.test/Gym-/", "cors", "POST"), undefined);
  console.log("PASS service-worker v16 shell (8 assets), Bootstrap offline cache, scoped cleanup");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
