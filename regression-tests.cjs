/* Zero-dependency Node.js regression suite: node regression-tests.cjs */

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");

const root = __dirname;
const catalog = JSON.parse(fs.readFileSync(path.join(root, "exercises.json"), "utf8")).exercises;

const store = new Map();
globalThis.localStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k),
  clear: () => store.clear()
};

function resetStore(initial = {}) {
  store.clear();
  Object.entries(initial).forEach(([k, v]) => store.set(k, String(v)));
}

(async () => {
  const utils = await import(pathToFileURL(path.join(root, "js/utils.js")).href);
  const storage = await import(pathToFileURL(path.join(root, "js/storage.js")).href);
  const catalogue = await import(pathToFileURL(path.join(root, "js/catalogue.js")).href);
  const metrics = await import(pathToFileURL(path.join(root, "js/metrics.js")).href);
  const charts = await import(pathToFileURL(path.join(root, "js/charts.js")).href);

  const today = utils.todayKey();
  const old = utils.shiftDate(today, -21);
  const fixture = (name, reps, kg, equipment = "Dumbbell") => ({ name, reps, equip: equipment, kg: String(kg) });

  /* 1. Legacy v2 -> v3 Migration, Weekly Averages & Muscle Split */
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
  resetStore({ "gymlog:v2": before });
  catalogue.setCatalogue(catalog);
  storage.loadStore();

  assert.equal(store.get("gymlog:v2"), before);
  assert.equal(store.get("gymlog:v2:backup"), before);
  assert.equal(Object.keys(storage.state.days).length, 2);

  const todayRecords = metrics.allWorkoutRecords().filter(r => r.date === today);
  const totals = metrics.calculateRecords(todayRecords);
  assert.equal(todayRecords.length, 4);
  assert.equal(totals.totalSets, 8);
  assert.equal(totals.totalReps, 76);

  const summary = metrics.summaryModel();
  assert.deepEqual(summary.stats.find(s => s[0] === "Avg. min"), ["Avg. min", 36]);
  assert.deepEqual(summary.stats.find(s => s[0] === "Avg. kcal"), ["Avg. kcal", 35]);
  assert.deepEqual(summary.stats.find(s => s[0] === "Avg. BPM"), ["Avg. BPM", 85]);
  assert.ok(summary.muscleSplit.length >= 2);
  console.log("PASS migration, weekly averages, muscle split, totals");

  /* 2. Last-Lift Memory, PR Delta & Weekly Auto-Flush */
  const benchRecord = metrics.allWorkoutRecords().find(r => r.date === old);
  storage.recordLastLift("Bench Press", "Barbell", benchRecord.metrics, old);
  assert.deepEqual(storage.oldWeekDates(), [old]);
  assert.equal(storage.flushOldWeeks(), true);
  assert.deepEqual(storage.oldWeekDates(), []);

  storage.loadLastLifts();
  const remembered = storage.getLastLift("Bench Press", "Barbell");
  assert.equal(remembered.maxKg, 15);
  assert.equal(remembered.repsSummary, "2×8");

  const prLift = storage.normalizeExercise(
    { name: "Bench Press", equipment: "Barbell", sets: [{ reps: "8", kg: "17.5" }] },
    today,
    0,
    false
  );
  assert.equal(prLift.barWeight, 15, "Barbell defaults to 15 kg");
  assert.equal(metrics.prDeltaFor(prLift, today), 2.5);
  console.log("PASS weekly auto-flush, last-lift memory, PR delta");

  /* 3. Barbell Stepper Clamping, Plate Breakdown & Numeric Sanitizer */
  assert.equal(utils.DEFAULT_BAR_WEIGHT, 15);
  assert.equal(utils.clampBarWeight(14), 14);
  assert.equal(utils.clampBarWeight(2), 5);
  assert.equal(utils.clampBarWeight(50), 30);
  assert.equal(utils.plateBreakdown(15, 15), "");
  assert.equal(utils.plateBreakdown(50, 15), "Bar 15 kg + 17.5 kg/side → 15 + 2.5");
  assert.equal(utils.plateBreakdown(50, 20), "Bar 20 kg + 15 kg/side → 15");
  assert.equal(utils.sanitizeNumeric("12abc3", false), "123");
  assert.equal(utils.sanitizeNumeric("17.5.2kg", true), "17.52");
  console.log("PASS Barbell 15 kg default, ±1 clamping, plate breakdown, numeric sanitizer");

  /* 4. Corrupt & Concurrent-Write Protection */
  resetStore({ "gymlog:v3": "{invalid" });
  storage.loadStore();
  assert.equal(storage.state.storageLocked, true);
  assert.equal(storage.saveStore(), false);

  resetStore();
  storage.loadStore();
  storage.state.days[today] = storage.blankDay();
  assert.equal(storage.saveStore(), true);
  store.set("gymlog:v3", '{"version":3,"days":{"external":"change"}}');
  storage.state.days[today].exercises[0].name = "Draft";
  assert.equal(storage.saveStore(), false);
  console.log("PASS corrupt storage and concurrent-write protection");

  /* 5. Catalogue, Explicit Muscle Tags, 8-Week History & Streak */
  assert.equal(catalog.length, 132);
  assert.equal(new Set(catalog.map(x => x.id)).size, 132);
  assert.ok(catalog.every(x => typeof x.muscle === "string" && x.muscle.length > 0), "all exercises have explicit muscle tags");
  assert.equal(catalogue.matchesFor("db shoulder press")[0].name, "Overhead Press");
  assert.ok(catalogue.matchesFor("shouldr").some(x => x.name === "Overhead Press"));

  resetStore();
  storage.loadHistory();
  const currentMonday = utils.mondayOf(today);
  for (let w = 10; w >= 1; w--) {
    storage.saveWeekSnapshot(utils.shiftDate(currentMonday, -7 * w), {
      "Bench Press": { maxKg: 10 + w, totalReps: 24, totalSets: 3, byEquip: { Barbell: 10 + w } }
    });
  }
  storage.loadHistory();
  assert.equal(storage.getHistory().length, 8, "history capped at 8 weeks");
  assert.equal(metrics.weeklyStreak(true), 9, "8 archived weeks + active week = 9w streak");

  const histModel = charts.buildChartModel("Bench Press", "history");
  assert.equal(histModel.mode, "history");
  assert.equal(histModel.dates.length, 8);
  console.log("PASS 132-exercise catalogue, 8-week history cap, streak, chart model");

  /* 6. Service Worker (sw.js gym-log-v22) */
  const maps = new Map([["gym-log-v22", new Map()], ["unrelated-cache", new Map()]]);
  const handlers = {};
  const asKey = k => (typeof k === "string" ? k : k.url);
  const cache = name => {
    if (!maps.has(name)) maps.set(name, new Map());
    const entries = maps.get(name);
    return {
      addAll: async reqs => { for (const r of reqs) entries.set(asKey(r), new Response("precached:" + asKey(r))); },
      match: async k => entries.get(asKey(k))?.clone(),
      put: async (k, res) => entries.set(asKey(k), res.clone())
    };
  };

  let offline = false, claimed = false, skipped = false;
  const swContext = vm.createContext({
    URL, Request, Response, Set, Promise, console,
    self: {
      registration: { scope: "https://example.test/Gym-/" },
      clients: { claim: async () => { claimed = true; } },
      skipWaiting: () => { skipped = true; },
      addEventListener: (name, fn) => { handlers[name] = fn; }
    },
    caches: {
      open: async name => cache(name),
      keys: async () => Array.from(maps.keys()),
      delete: async name => maps.delete(name)
    },
    fetch: async req => { if (offline) throw new Error("offline"); return new Response("network:" + req.url); }
  });

  vm.runInContext(fs.readFileSync(path.join(root, "sw.js"), "utf8"), swContext, { filename: "sw.js" });
  async function lifecycle(name) {
    let pending;
    handlers[name]({ waitUntil: v => { pending = v; } });
    await pending;
  }

  await lifecycle("install");
  const entries = maps.get("gym-log-v22");
  assert.ok(entries, "gym-log-v22 cache created");
  assert.equal(entries.size, 14);

  handlers.message({ data: { type: "SKIP_WAITING" } });
  assert.equal(skipped, true);

  await lifecycle("activate");
  assert.ok(claimed);
  assert.ok(!maps.has("gym-log-v21"));
  assert.ok(maps.has("unrelated-cache"));

  offline = true;
  let pending;
  handlers.fetch({ request: { url: "https://example.test/Gym-/", mode: "navigate", method: "GET" }, respondWith: v => { pending = v; } });
  assert.match(await (await pending).text(), /index.html/);
  console.log("PASS service-worker v21 (14 local assets), SKIP_WAITING, offline fallback");
  console.log("All regression checks passed.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
