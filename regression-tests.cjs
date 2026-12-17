/* Run with Node.js: node regression-tests.cjs. No browser or dependencies needed.
   The tests load the delivered app source in a VM and exercise its internal pure/data functions. */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const root = __dirname;
const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
const catalog = JSON.parse(fs.readFileSync(path.join(root, "exercises.json"), "utf8")).exercises;
function appHarness(initial = {}) {
    const store = new Map(Object.entries(initial));
    const status = { textContent: "", dataset: {} };
    const context = vm.createContext({
        Date, Intl, console, Set, Map, Math,
        document: { querySelector: () => status },
        window: { crypto: { randomUUID: () => "test-" + Math.random().toString(36).slice(2) } },
        localStorage: {
            getItem: k => store.has(k) ? store.get(k) : null,
            setItem: (k, v) => store.set(k, String(v))
        },
    });
    const instrumented = source.replace(/\n  start\(\);\s*\n\}\)\(\);\s*$/, `
  globalThis.testApi = {
    loadStore,saveStore,normalizeExercise,normalizeDay,validateExercise,calculateExercise,
    calculateRecords,allWorkoutRecords,validWorkoutDate,resizeSets,blankExercise,blankDay,dayHasData,
    weekRecords,weekDates,summaryGroups,rankCandidate,matchesFor,searchText,varying,summaryModel,canonicalName,exactCandidate,applyExerciseChoice,chartSeries,canonicalEquipment,chartPoints,
    setCatalogue: value => { catalogue=value; }, 
    setDays: value => { days=value; recordsCache=null; },
    getDays: () => days,
    todayKey,shiftDate,isLocked: () => storageLocked, editDistanceAtMostOne
  };
})();
`);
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
const legacy = {
    [today]: {
        exercises: [
            fixture("Shoulder press", "8-2", 17.5),
            fixture("Shrugs", "8-2", 15),
            fixture("Dumbbell curl", "12-2", 10),
            fixture("Hammer curl", "10-2", 10)
        ], duration: "", calories: "", hr: ""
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
const migratedRaw = migrated.store.get("gymlog:v3");
const reopened = appHarness({ "gymlog:v3": migratedRaw, "gymlog:v2": before });
reopened.api.loadStore();
assert.equal(reopened.api.allWorkoutRecords().length, 5);
console.log("PASS migration, history, 4 exercises / 8 sets / 76 reps, reload idempotence");

const corrupt = appHarness({ "gymlog:v3": "{invalid" });
corrupt.api.loadStore();
assert.equal(corrupt.api.isLocked(), true);
assert.equal(corrupt.api.saveStore(), false);
assert.equal(corrupt.store.get("gymlog:v3"), "{invalid");
const malformed = appHarness({ "gymlog:v3": JSON.stringify({ version: 3, days: [] }) });
malformed.api.loadStore(); assert.equal(malformed.api.saveStore(), false);
console.log("PASS corrupt and invalid stored records protected from overwrite");

const draft = api.blankExercise();
draft.name = "Test entry"; draft.equipment = "Dumbbell"; draft.repsDraft = "8"; draft.kgDraft = "17.5";
api.resizeSets(draft, "2"); assert.deepEqual(n(draft.sets), [{ reps: "8", kg: "17.5" }, { reps: "8", kg: "17.5" }]);
draft.perSet = true; api.resizeSets(draft, "3"); assert.equal(draft.sets.length, 3); assert.equal(draft.sets[2].reps, "");
api.setDays({ [today]: { exercises: [draft], session: { duration: "", heartRate: "", legacyCalories: "" } } });
assert.equal(api.allWorkoutRecords().length, 0, "incomplete draft excluded entirely");
draft.sets[2] = { reps: "6", kg: "15" }; api.setDays(api.getDays()); totals = api.calculateRecords(api.allWorkoutRecords());
assert.equal(totals.totalSets, 3); assert.equal(totals.totalReps, 22); assert.equal(totals.totalVolume, 370);
const oldSets = n(draft.sets); api.resizeSets(draft, ""); assert.deepEqual(n(draft.sets), oldSets);
assert.equal(api.varying(draft), true);
const normalized = api.normalizeExercise(draft, today, 0, false); assert.deepEqual(n(normalized.sets), oldSets);
console.log("PASS input order, per-set resize, draft exclusion, missing-count data preservation");

const bw = api.normalizeExercise({ name: "Example BW", equipment: "Bodyweight", setCount: "1", sets: [{ reps: "5", kg: "bad" }] }, today, 0, false);
assert.equal(api.validateExercise(bw), ""); const bm = api.calculateExercise(bw);
assert.equal(bm.totalReps, 5); assert.equal(bm.totalVolume, null); assert.equal(bm.sets[0].weightRecorded, false);
const ext = api.normalizeExercise({ name: "Example BW", equipment: "Dumbbell", setCount: "1", sets: [{ reps: "5", kg: "10" }] }, today, 1, false);
api.setDays({ [today]: { exercises: [bw, ext], session: { duration: "", heartRate: "", legacyCalories: "" } }, [api.shiftDate(today, 2)]: { exercises: [ext], session: { duration: "", heartRate: "", legacyCalories: "" } } });
records = api.allWorkoutRecords(); assert.equal(records.length, 2);
totals = api.calculateRecords(records); assert.equal(totals.totalReps, 10); assert.equal(totals.totalVolume, null); assert.equal(totals.averageWeight, null); assert.equal(totals.mixedEquipment, true);
console.log("PASS future-date exclusion and equipment-specific load handling");

const clean = appHarness(); clean.api.loadStore();
clean.api.setDays({ [today]: clean.api.blankDay() }); assert.equal(clean.api.saveStore(), true);
assert.deepEqual(JSON.parse(clean.store.get("gymlog:v3")).days, {});
clean.store.set("gymlog:v3", '{"version":3,"days":{"external":"change"}}');
const next = clean.api.blankDay(); next.exercises[0].name = "Draft"; clean.api.setDays({ [today]: next });
assert.equal(clean.api.saveStore(), false); assert.match(clean.store.get("gymlog:v3"), /external/);
console.log("PASS empty date not persisted, concurrent-write protection");

assert.equal(catalog.length, 132); assert.equal(new Set(catalog.map(x => x.id)).size, 132);
assert.equal(new Set(catalog.map(x => x.name.toLowerCase())).size, 132);
api.setCatalogue(catalog);
assert.equal(api.matchesFor("db shoulder press")[0].name, "Overhead Press");
assert.equal(api.matchesFor("db shoulder press")[0].equipmentTypes[0], "Dumbbell");
assert.ok(api.matchesFor("shouldr").some(x => x.name === "Overhead Press"));
assert.ok(api.matchesFor("press").length <= 5);
console.log("PASS 132 unique catalogue records, alias and typo matching, five-result cap");

// The reported equipment-switch bug, exact typed names and legacy aliases.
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
assert.equal(api.matchesFor("machine back extension").filter(x => x.name === "Back Extension").length, 1);
assert.equal(api.matchesFor("machine back extension")[0].equipmentTypes[0], "Machine");
assert.equal(api.matchesFor("back extension").filter(x => x.name === "Back Extension").length, 1);
assert.equal(api.canonicalName("Machine Back Extension"), "Back Extension");
assert.equal(api.canonicalName("Back Extension Dumbbell"), "Back Extension");
assert.equal(api.matchesFor("Dumbbell Back Extension")[0].name, "Back Extension");
assert.equal(api.matchesFor("Dumbbell Back Extension")[0].equipmentTypes[0], "Dumbbell");
assert.equal(api.canonicalName("Incline Dumbbell Press"), "Incline Bench Press");
assert.equal(api.canonicalName("Incline Barbell Bench Press"), "Incline Bench Press");
assert.equal(api.canonicalName("Custom Back Exercise"), "Custom Back Exercise");
assert.equal(api.canonicalEquipment("Dumbbells"), "Dumbbell");
assert.equal(api.canonicalEquipment("Body Weight"), "Bodyweight");
assert.notEqual(api.canonicalName("Incline Barbell Bench Press"), api.canonicalName("Bench Press"));
console.log("PASS equipment switch Dumbbell → Bodyweight → Machine, canonical aliases, custom names");

const dates = api.weekDates();
const record = (date, name, equipment, reps, kg) => {
    const ex = api.normalizeExercise({ name, equipment, setCount: "1", sets: [{ reps: String(reps), kg: String(kg) }] }, date, 0, false);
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
assert.deepEqual(n(weightSeries.find(x => x.label === "Dumbbell").points.map(p => p.value)), [null, 6, null, null, null, null, null]);
assert.deepEqual(n(api.chartSeries(mixedRecords, "reps", dates)[0].points.map(p => p.value)), [7, 13, 9, null, null, null, null]);
assert.deepEqual(n(api.chartSeries(mixedRecords, "sets", dates)[0].points.map(p => p.value)), [1, 2, 1, null, null, null, null]);
assert.equal(api.chartSeries([mixedRecords[3]], "weight", dates).length, 0);
assert.equal(api.summaryGroups(mixedRecords).filter(x => x.name === "Back Extension").length, 3);
assert.equal(api.summaryGroups(mixedRecords).find(x => x.equipment === "Machine").metrics.totalReps, 15);
console.log("PASS canonical summary, chart series across days, equipment-specific weight and missing data");
console.log("All data-model regression checks passed.");

(async () => {
    const maps = new Map([["gym-log-v10", new Map()], ["unrelated-cache", new Map()]]);
    const handlers = {};
    const asKey = key => typeof key === "string" ? key : key.url;
    const cache = name => {
        if (!maps.has(name)) maps.set(name, new Map());
        const entries = maps.get(name);
        return {
            addAll: async requests => { for (const request of requests) entries.set(asKey(request), new Response("precached:" + asKey(request))); },
            match: async key => entries.get(asKey(key))?.clone(),
            put: async (key, response) => entries.set(asKey(key), response.clone())
        };
    };
    let offline = false, claimed = false;
    const context = vm.createContext({
        URL, Request, Response, Set, Promise, console,
        self: { registration: { scope: "https://example.test/Gym-/" }, clients: { claim: async () => { claimed = true; } }, addEventListener: (name, fn) => handlers[name] = fn },
        caches: { open: async name => cache(name), keys: async () => Array.from(maps.keys()), delete: async name => maps.delete(name) },
        fetch: async request => { if (offline) throw new Error("offline"); return new Response("network:" + request.url); }
    });
    vm.runInContext(fs.readFileSync(path.join(root, "sw.js"), "utf8"), context, { filename: "sw.js" });
    async function lifecycle(name) { let pending; handlers[name]({ waitUntil: v => { pending = v } }); await pending; }
    await lifecycle("install");
    const entries = maps.get("gym-log-v13");
    assert.equal(entries.size, 7);
    assert.ok(entries.has("https://example.test/Gym-/app.js"));
    assert.ok(entries.has("https://example.test/Gym-/exercises.json"));
    await lifecycle("activate");
    assert.ok(claimed); assert.ok(!maps.has("gym-log-v10")); assert.ok(maps.has("unrelated-cache"));
    function intercept(url, mode = "cors", method = "GET") { let pending; handlers.fetch({ request: { url, mode, method }, respondWith: v => { pending = v } }); return pending; }
    offline = true;
    const navigation = await intercept("https://example.test/Gym-/", "navigate");
    assert.match(await navigation.text(), /index.html/);
    const json = await intercept("https://example.test/Gym-/exercises.json");
    assert.match(await json.text(), /exercises.json/);
    // No navigation fallback for unknown JSON or unrelated same-origin projects.
    assert.equal(intercept("https://example.test/Gym-/missing.json"), undefined);
    assert.equal(intercept("https://example.test/another-app/"), undefined);
    assert.equal(intercept("https://example.test/Gym-/", "cors", "POST"), undefined);
    console.log("PASS service-worker shell, offline catalogue, scoped cleanup, no HTML-as-JSON fallback (mock Cache API)");
})().catch(error => { console.error(error); process.exitCode = 1; });
