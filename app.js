(function () {
  "use strict";
  var DATA_KEY = "gymlog:v3";
  var LEGACY_KEY = "gymlog:v2";
  var BACKUP_KEY = "gymlog:v2:backup";
  var THEME_KEY = "gymlog:theme";
  var NAMES_KEY = "gymlog:exercise-names";
  var MAX_SETS = 100;
  var $ = function (selector, root) { return (root || document).querySelector(selector); };
  var $$ = function (selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); };
  var days = Object.create(null);
  var storageLocked = false;
  var storageProblem = "";
  var lastSavedRaw = null;
  var recordsCache = null;
  var weeklyCache = null;
  var exerciseNames = [];
  var catalogue = [];
  var selectedDate = dateKey(new Date());
  var selectedExercise = "";

  function pad(n) { return String(n).padStart(2, "0"); }
  function dateKey(date) { return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate()); }
  function parseDate(key) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key || "");
    if (!match) return null;
    var date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return dateKey(date) === key ? date : null;
  }
  function shiftDate(key, amount) {
    var date = parseDate(key);
    if (!date) return key;
    date.setDate(date.getDate() + amount);
    return dateKey(date);
  }
  function mondayOf(key) {
    var date = parseDate(key);
    date.setDate(date.getDate() - (date.getDay() + 6) % 7);
    return dateKey(date);
  }
  function todayKey() { return dateKey(new Date()); }
  function normalizeText(value) { return text(value).trim().replace(/\s+/g, " "); }
  function text(value) { return value === undefined || value === null ? "" : String(value); }
  function nameKey(value) { return normalizeText(value).toLocaleLowerCase(); }
  function equipmentKey(value) {
    var key = normalizeText(value).toLocaleLowerCase();
    return ({ dumbbells: "dumbbell", barbells: "barbell", machines: "machine", cables: "cable", kettlebells: "kettlebell", "body weight": "bodyweight", "resistance bands": "resistance band" })[key] || key;
  }
  function canonicalEquipment(value) {
    var key = equipmentKey(value);
    return ["Bodyweight", "Dumbbell", "Barbell", "Machine", "Cable", "Kettlebell", "Resistance Band", "Other"].find(function (x) { return equipmentKey(x) === key; }) || normalizeText(value);
  }
  function isBodyweight(equipment) { return equipmentKey(equipment) === "bodyweight"; }
  function numeric(value, allowDecimal) {
    var raw = text(value).trim();
    if (allowDecimal) raw = raw.replace(",", ".");
    var pattern = allowDecimal ? /^(?:\d+(?:\.\d*)?|\.\d+)$/ : /^\d+$/;
    if (!pattern.test(raw)) return null;
    var number = Number(raw);
    return Number.isFinite(number) && (allowDecimal || Number.isSafeInteger(number)) ? number : null;
  }
  function integerCount(value) {
    var number = numeric(value, false);
    return number !== null && number >= 1 ? number : null;
  }
  function formatNumber(value) {
    if (!Number.isFinite(value)) return "—";
    return Number.isInteger(value) ? String(value) : String(Math.round(value * 1000) / 1000);
  }
  const dateFormatters = new Map();
  function formatDate(key, options) {
    const date = parseDate(key);
    if (!date) return key || "";
    const config = options || { day: "numeric", month: "short", year: "numeric" };
    const cacheKey = JSON.stringify(config);
    if (!dateFormatters.has(cacheKey)) {
      dateFormatters.set(cacheKey, new Intl.DateTimeFormat(undefined, config));
    }
    return dateFormatters.get(cacheKey).format(date);
  }
  function id() {
    return window.crypto && window.crypto.randomUUID
      ? window.crypto.randomUUID()
      : "ex-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  }
  function blankSet() { return { reps: "", kg: "" }; }
  function blankExercise() {
    return { id: id(), name: "", equipment: "Bodyweight", setCount: "", sets: [], perSet: false, repsDraft: "", kgDraft: "" };
  }
  function blankDay() {
    return { exercises: [blankExercise()], session: { duration: "", heartRate: "", legacyCalories: "", effort: "" } };
  }
  function resizeSets(exercise, count) {
    var wanted = integerCount(count);
    exercise.setCount = text(count);
    if (wanted === null || wanted > MAX_SETS) {
      return;
    }
    while (exercise.sets.length > wanted) exercise.sets.pop();
    while (exercise.sets.length < wanted) {
      var previous = exercise.sets[exercise.sets.length - 1];
      exercise.sets.push(exercise.perSet ? blankSet() : (previous ? { reps: previous.reps, kg: previous.kg } : { reps: text(exercise.repsDraft), kg: text(exercise.kgDraft) }));
    }
  }
  function parseLegacyReps(value) {
    var match = /^\s*(\d+)\s*(?:[-x×*]\s*(\d+))?\s*$/i.exec(text(value));
    if (!match) return null;
    return { reps: match[1], sets: match[2] || "1" };
  }
  function normalizeExercise(raw, date, index, legacy) {
    raw = raw && typeof raw === "object" ? raw : {};
    var equipment = canonicalEquipment(raw.equipment || raw.equip || "Bodyweight") || "Bodyweight";
    var result = {
      id: text(raw.id) || "legacy-" + date + "-" + index,
      name: normalizeText(raw.name),
      equipment: equipment,
      setCount: "",
      sets: [],
      perSet: !!raw.perSet,
      repsDraft: text(raw.repsDraft),
      kgDraft: text(raw.kgDraft)
    };
    if (legacy) {
      var old = parseLegacyReps(raw.reps);
      if (old) {
        var oldCount = integerCount(old.sets);
        result.setCount = old.sets;
        result.repsDraft = old.reps;
        result.kgDraft = text(raw.kg);
        if (oldCount !== null && oldCount <= MAX_SETS) {
          for (var i = 0; i < oldCount; i++) {
            result.sets.push({ reps: old.reps, kg: text(raw.kg) });
          }
        }
      } else {
        result.setCount = text(raw.setCount);
      }
      return result;
    }
    var storedSets = Array.isArray(raw.sets) ? raw.sets : [];
    var count = integerCount(raw.setCount);
    if (count === null && storedSets.length && raw.setCount === undefined) count = storedSets.length;
    if (count !== null && count <= MAX_SETS && (!storedSets.length || storedSets.length === count)) {
      for (var j = 0; j < count; j++) {
        var set = storedSets[j] && typeof storedSets[j] === "object" ? storedSets[j] : {};
        result.sets.push({ reps: text(set.reps), kg: text(set.kg) });
      }
      result.setCount = String(count);
    } else {
      result.setCount = text(raw.setCount);
      result.sets = storedSets.slice(0, MAX_SETS).map(function (set) { return { reps: text(set && set.reps), kg: text(set && set.kg) }; });
    }
    return result;
  }
  function normalizeDay(raw, date, legacy) {
    raw = raw && typeof raw === "object" ? raw : {};
    var exercises = Array.isArray(raw.exercises) ? raw.exercises : [];
    var session = raw.session && typeof raw.session === "object" ? raw.session : {};
    return {
      exercises: exercises.map(function (entry, index) { return normalizeExercise(entry, date, index, legacy); }),
      session: {
        duration: text(session.duration !== undefined ? session.duration : raw.duration),
        heartRate: text(session.heartRate !== undefined ? session.heartRate : raw.hr),
        legacyCalories: text(session.legacyCalories !== undefined ? session.legacyCalories : raw.calories),
        effort: normalizeEffort(session.effort)
      }
    };
  }
  function setStatus(message, kind) {
    var status = $("#save-status");
    status.textContent = message;
    status.dataset.kind = kind || "info";
  }
  function lockStorage(message) {
    storageLocked = true;
    storageProblem = message;
    setStatus(message, "error");
  }
  function loadStore() {
    var rawV3 = null;
    try { rawV3 = localStorage.getItem(DATA_KEY); }
    catch (error) {
      lockStorage("Storage is unavailable. Changes will not persist.");
      return;
    }
    if (rawV3) {
      try {
        var parsed = JSON.parse(rawV3);
        if (parsed && parsed.version === 3 && parsed.days && typeof parsed.days === "object" && !Array.isArray(parsed.days) && Object.keys(parsed.days).every(function (key) { return parseDate(key) && parsed.days[key] && Array.isArray(parsed.days[key].exercises); })) {
          Object.keys(parsed.days).forEach(function (key) { days[key] = normalizeDay(parsed.days[key], key, false); });
          lastSavedRaw = rawV3;
          setStatus("Saved on this device", "saved");
          return;
        }
        lockStorage("Saved workout data could not be read. The original data was left untouched.");
        return;
      } catch (error) {
        lockStorage("Saved workout data is damaged. The original data was left untouched.");
        return;
      }
    }
    migrateLegacy();
  }
  function migrateLegacy() {
    var raw;
    try { raw = localStorage.getItem(LEGACY_KEY); }
    catch (error) {
      lockStorage("Storage is unavailable. Legacy workouts were not changed.");
      return;
    }
    if (!raw) {
      setStatus("Saved on this device", "saved");
      return;
    }
    try {
      if (!localStorage.getItem(BACKUP_KEY)) {
        localStorage.setItem(BACKUP_KEY, raw);
        if (localStorage.getItem(BACKUP_KEY) !== raw) throw new Error("Backup could not be verified");
      }
    } catch (error) {
      lockStorage("Migration paused: the existing workout backup could not be saved. Free device storage and reload.");
      return;
    }
    var legacy;
    try { legacy = JSON.parse(raw); }
    catch (error) {
      lockStorage("The original workout data is backed up, but its format could not be read.");
      return;
    }
    if (!legacy || typeof legacy !== "object" || Array.isArray(legacy)) {
      lockStorage("The original workout data is backed up, but its format is not recognized.");
      return;
    }
    Object.keys(legacy).forEach(function (key) {
      if (parseDate(key)) days[key] = normalizeDay(legacy[key], key, true);
    });
    if (saveStore()) setStatus("Saved on this device", "saved");
    else lockStorage("Migration could not be saved. Your original backup is preserved; reload when storage is available.");
  }
  function dayHasData(day) {
    return !!(day.session.duration || day.session.heartRate || day.session.legacyCalories || normalizeEffort(day.session.effort) ||
      day.exercises.some(function (ex) {
        return normalizeText(ex.name) || ex.setCount || (ex.equipment && !isBodyweight(ex.equipment)) || ex.repsDraft || ex.kgDraft || ex.sets.some(function (set) { return set.reps || set.kg; });
      }));
  }
  function saveStore() {
    if (storageLocked) { setStatus(storageProblem, "error"); return false; }
    try {
      var storedDays = Object.create(null);
      Object.keys(days).forEach(function (key) { if (dayHasData(days[key])) storedDays[key] = days[key]; });
      var raw = JSON.stringify({ version: 3, days: storedDays });
      // Do not rewrite the entire history when the date is merely viewed or the data did not change.
      if (raw !== lastSavedRaw) {
        var existing = localStorage.getItem(DATA_KEY);
        if (existing !== lastSavedRaw) {
          lockStorage("Another view changed the saved log. Reload to avoid overwriting existing records.");
          return false;
        }
        localStorage.setItem(DATA_KEY, raw); lastSavedRaw = raw;
      }
      setStatus("Saved on this device", "saved");
      return true;
    } catch (error) {
      setStatus("Could not save changes. Device storage may be full.", "error");
      return false;
    }
  }
  function getDay(key) {
    if (!days[key]) days[key] = blankDay();
    return days[key];
  }
  function rememberNames(exercises, promote) {
    var previous = exerciseNames.slice(), known = new Map(exerciseNames.map(function (name) { return [nameKey(name), name]; }));
    exercises.forEach(function (exercise) {
      var name = normalizeText(exercise.name), key = nameKey(name);
      if (!name) return;
      if (promote !== false) { known.delete(key); known.set(key, name); }
      else if (!known.has(key)) known.set(key, name);
    });
    exerciseNames = Array.from(known.values());
    if (JSON.stringify(previous) !== JSON.stringify(exerciseNames)) {
      try { localStorage.setItem(NAMES_KEY, JSON.stringify(exerciseNames)); }
      catch (error) { setStatus("Workout saved, but exercise suggestions could not be saved.", "error"); }
    }
  }
  function loadNames() {
    try {
      var saved = JSON.parse(localStorage.getItem(NAMES_KEY) || "[]");
      if (!Array.isArray(saved)) return;
      saved.forEach(function (value) {
        var name = normalizeText(value);
        if (name && !exerciseNames.some(function (known) { return nameKey(known) === nameKey(name); })) exerciseNames.push(name);
      });
    } catch (error) {
      setStatus("Exercise suggestions could not be loaded. Existing workouts are safe.", "error");
    }
  }
  const searchCache = new Map();
  function searchText(value) {
    var key = text(value);
    if (searchCache.has(key)) return searchCache.get(key);
    var result = normalizeSearchText(value);
    if (searchCache.size >= 1024) searchCache.clear();
    searchCache.set(key, result); return result;
  }
  function normalizeSearchText(value) {
    return normalizeText(value).toLocaleLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  }
  function editDistanceAtMostOne(a, b) {
    if (Math.abs(a.length - b.length) > 1) return false;
    var i = 0, j = 0, edits = 0;
    while (i < a.length && j < b.length) {
      if (a.charAt(i) === b.charAt(j)) { i++; j++; continue; }
      if (++edits > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else if (a.charAt(i) === b.charAt(j + 1) && a.charAt(i + 1) === b.charAt(j)) { i += 2; j += 2; }
      else { i++; j++; }
    }
    return edits + (i < a.length || j < b.length ? 1 : 0) <= 1;
  }
  function rankCandidate(candidate, query) {
    var terms = [candidate.name].concat(candidate.aliases || []).map(searchText).filter(Boolean);
    var queryWords = query.split(" ");
    var best = Infinity;
    terms.forEach(function (term) {
      var words = term.split(" ");
      if (term === query) best = Math.min(best, 0);
      else if (term.indexOf(query) === 0) best = Math.min(best, 1);
      else if (words.some(function (word) { return word.indexOf(query) === 0; })) best = Math.min(best, 2);
      else if (term.indexOf(query) !== -1) best = Math.min(best, 3);
      else if (queryWords.length && queryWords.every(function (queryWord) {
        return words.some(function (word) {
          return word.indexOf(queryWord) === 0 || (queryWord.length >= 5 && editDistanceAtMostOne(queryWord, word));
        });
      })) best = Math.min(best, 4);
    });
    return best;
  }
  function completedSets(exercise) {
    var bodyweight = isBodyweight(exercise.equipment);
    return (exercise.sets || []).map(function (set) {
      var reps = numeric(set.reps, false);
      var kg = bodyweight || set.kg === "" ? null : numeric(set.kg, true);
      var weightInvalid = !bodyweight && set.kg !== "" && (kg === null || kg < 0);
      return { reps: reps !== null && reps > 0 ? reps : null, kg: kg !== null && kg >= 0 ? kg : null, weightRecorded: !bodyweight && set.kg !== "" && kg !== null && kg >= 0, invalid: weightInvalid };
    }).filter(function (set) { return set.reps !== null && !set.invalid; });
  }
  function calculateExercise(exercise) {
    var sets = completedSets(exercise);
    var bodyweight = isBodyweight(exercise.equipment);
    var weights = bodyweight ? [] : sets.filter(function (set) { return set.weightRecorded; }).map(function (set) { return set.kg; });
    var volume = null;
    if (!bodyweight && sets.length && weights.length === sets.length) {
      volume = sets.reduce(function (sum, set) { return sum + set.kg * set.reps; }, 0);
    }
    return {
      totalSets: sets.length,
      totalReps: sets.reduce(function (sum, set) { return sum + set.reps; }, 0),
      highestWeight: weights.length ? Math.max.apply(null, weights) : null,
      averageWeight: weights.length ? weights.reduce(function (sum, kg) { return sum + kg; }, 0) / weights.length : null,
      totalVolume: volume,
      bodyweight: bodyweight,
      sets: sets
    };
  }
  function calculateRecords(records) {
    var sets = [];
    records.forEach(function (record) {
      record.metrics.sets.forEach(function (set) {
        sets.push({ reps: set.reps, kg: set.kg, weightRecorded: set.weightRecorded, equipment: record.exercise.equipment });
      });
    });
    var bw = records.length > 0 && records.every(function (record) { return isBodyweight(record.exercise.equipment); });
    var allExternal = records.length > 0 && records.every(function (record) { return !isBodyweight(record.exercise.equipment); });
    var variations = new Set(records.map(function (record) { return equipmentKey(record.exercise.equipment); }));
    var weights = variations.size > 1 ? [] : sets.filter(function (set) { return set.weightRecorded && !isBodyweight(set.equipment); }).map(function (set) { return set.kg; });
    var volume = null;
    if (allExternal && variations.size === 1 && sets.length && sets.every(function (set) { return set.weightRecorded; })) {
      volume = sets.reduce(function (sum, set) { return sum + set.kg * set.reps; }, 0);
    }
    return {
      totalSets: sets.length,
      totalReps: sets.reduce(function (sum, set) { return sum + set.reps; }, 0),
      highestWeight: weights.length ? Math.max.apply(null, weights) : null,
      averageWeight: weights.length ? weights.reduce(function (sum, kg) { return sum + kg; }, 0) / weights.length : null,
      totalVolume: volume,
      bodyweight: bw,
      mixedEquipment: variations.size > 1
    };
  }
  function allWorkoutRecords() {
    if (recordsCache) return recordsCache;
    var records = [];
    Object.keys(days).sort().forEach(function (date) {
      if (!parseDate(date) || date > todayKey()) return;
      (days[date].exercises || []).forEach(function (exercise) {
        if (validateExercise(exercise)) return;
        var metrics = calculateExercise(exercise);
        if (!metrics.totalSets) return;
        records.push({ date: date, exercise: exercise, metrics: metrics });
      });
    });
    recordsCache = records;
    return records;
  }
  function validWorkoutDate(key) {
    return key <= todayKey() && (key >= mondayOf(todayKey()) ? weekRecords() : allWorkoutRecords()).some(function (record) { return record.date === key; });
  }
  function validateExercise(exercise) {
    if (!normalizeText(exercise.name)) return "Add an exercise name.";
    if (!normalizeText(exercise.equipment)) return "Choose the equipment used.";
    var count = integerCount(exercise.setCount);
    if (count === null || count > MAX_SETS || count !== exercise.sets.length) return "Enter 1–" + MAX_SETS + " sets.";
    var hasInvalidWeight = false;
    for (var i = 0; i < count; i++) {
      var reps = numeric(exercise.sets[i].reps, false);
      if (reps === null || reps < 1) return "Enter whole-number reps (at least 1) for every set.";
      if (!isBodyweight(exercise.equipment)) {
        var kg = numeric(exercise.sets[i].kg, true);
        if (kg === null || kg < 0) hasInvalidWeight = true;
      }
    }
    return hasInvalidWeight ? "Enter weight (0 or more)." : "";
  }
  function summaryGroups(records) {
    var groups = {};
    records.forEach(function (record) {
      var canonical = canonicalName(record.exercise.name);
      var key = JSON.stringify([nameKey(canonical), equipmentKey(record.exercise.equipment)]);
      if (!groups[key]) groups[key] = { name: canonical, equipment: record.exercise.equipment, entries: [] };
      groups[key].entries.push(record);
    });
    return Object.keys(groups).map(function (key) {
      var group = groups[key];
      group.metrics = calculateRecords(group.entries);
      return group;
    }).sort(function (a, b) { return a.name.localeCompare(b.name); });
  }

  function element(tag, className, content) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  }
  function weekDates() {
    var monday = mondayOf(todayKey());
    return Array.from({ length: 7 }, function (_, i) { return shiftDate(monday, i); });
  }
  function weekRecords() {
    var today = todayKey();
    if (weeklyCache && weeklyCache.today === today) return weeklyCache.records;
    var records = [];
    weekDates().forEach(function (date) {
      if (date > today || !days[date]) return;
      days[date].exercises.forEach(function (exercise) {
        if (validateExercise(exercise)) return;
        var metrics = calculateExercise(exercise);
        if (metrics.totalSets) records.push({ date: date, exercise: exercise, metrics: metrics });
      });
    });
    weeklyCache = { today: today, records: records }; return records;
  }
  function icon(name) {
    var paths = {
      share: '<path d="M12 15V3m-4 4 4-4 4 4M6 11H4v10h16V11h-2"/>',
      sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',
      moon: '<path d="M21 13a9 9 0 1 1-10-10 7 7 0 0 0 10 10Z"/>'
    };
    return '<svg aria-hidden="true" viewBox="0 0 24 24">' + paths[name] + '</svg>';
  }
  function updateTheme() {
    var saved = document.documentElement.dataset.theme;
    var dark = saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    var btn = $("#theme-toggle");
    btn.innerHTML = icon(dark ? "sun" : "moon");
    btn.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
    return dark;
  }
  function qualifiedExercise(value) {
    var q = searchText(value);
    var qualifiers = [["resistance band", "Resistance Band"], ["resistance bands", "Resistance Band"], ["bodyweight", "Bodyweight"], ["body weight", "Bodyweight"], ["dumbbell", "Dumbbell"], ["dumbbells", "Dumbbell"], ["db", "Dumbbell"], ["barbell", "Barbell"], ["barbells", "Barbell"], ["machine", "Machine"], ["cable", "Cable"], ["kettlebell", "Kettlebell"], ["kb", "Kettlebell"]];
    for (var i = 0; i < qualifiers.length; i++) {
      var term = qualifiers[i][0], base = "";
      if (q.indexOf(term + " ") === 0) base = q.slice(term.length + 1);
      else if (q.endsWith(" " + term)) base = q.slice(0, -term.length - 1);
      if (!base) continue;
      var candidates = catalogue.filter(function (c) { return searchText(c.canonicalName || c.name) === base || searchText(c.name) === base || c.aliases.some(function (alias) { return searchText(alias) === base; }); });
      var names = Array.from(new Set(candidates.map(function (c) { return c.canonicalName || c.name; })));
      if (names.length === 1) return { name: names[0], equipmentTypes: [qualifiers[i][1]] };
    }
    return null;
  }
  const canonicalCache = new Map();
  let indexedCatalogue = null;
  function canonicalName(value) {
    if (indexedCatalogue !== catalogue) {
      canonicalCache.clear();
      indexedCatalogue = catalogue;
    }
    const key = normalizeText(value);
    if (canonicalCache.has(key)) return canonicalCache.get(key);
    const name = resolveCanonicalName(value);
    if (canonicalCache.size >= 1024) canonicalCache.clear();
    canonicalCache.set(key, name);
    return name;
  }
  function resolveCanonicalName(value) {
    var name = normalizeText(value), key = searchText(name);
    if (!key) return name;
    var exact = catalogue.find(function (c) { return searchText(c.name) === key; });
    if (exact) return exact.canonicalName || exact.name;
    var canonical = catalogue.find(function (c) { return searchText(c.canonicalName || c.name) === key; });
    if (canonical) return canonical.canonicalName || canonical.name;
    var aliases = catalogue.filter(function (c) { return c.aliases.some(function (a) { return searchText(a) === key; }); });
    var names = Array.from(new Set(aliases.map(function (c) { return c.canonicalName || c.name; })));
    var qualified = qualifiedExercise(name);
    return names.length === 1 ? names[0] : qualified ? qualified.name : name;
  }
  function catalogueMatches(query) {
    var q = searchText(query);
    if (!q) return [];
    return catalogue.map(function (c, i) {
      var score = rankCandidate(c, q);
      // Prefer a specific equipment-qualified alias over a generic canonical label.
      var canonicalScore = rankCandidate({ name: c.canonicalName || c.name }, q);
      return { candidate: { name: c.canonicalName || c.name, equipmentTypes: c.equipmentTypes, sourceName: c.name }, score: Math.min(score, canonicalScore + .25), index: i };
    }).filter(function (x) { return Number.isFinite(x.score); }).sort(function (a, b) { return a.score - b.score || a.index - b.index; });
  }
  function exactCandidate(query) {
    var matches = catalogueMatches(query);
    if (matches.length && matches[0].score === 0) return matches[0].candidate;
    return qualifiedExercise(query) || (matches.length && matches[0].score <= .25 ? matches[0].candidate : null);
  }
  function matchesFor(query) {
    var q = searchText(query);
    if (!q) return [];
    var ranked = catalogueMatches(query), seen = new Set();
    var qualified = qualifiedExercise(query); if (qualified && !ranked.some(function (x) { return x.score === 0 && nameKey(x.candidate.name) === nameKey(qualified.name); })) ranked.unshift({ candidate: qualified, score: -1, index: -1 });
    exerciseNames.forEach(function (name) {
      if (canonicalName(name) !== normalizeText(name) || catalogue.some(function (c) { return nameKey(c.canonicalName || c.name) === nameKey(name); })) return;
      var score = rankCandidate({ name: name }, q);
      if (Number.isFinite(score)) ranked.push({ candidate: { name: name, equipmentTypes: [] }, score: score, index: catalogue.length });
    });
    var recency = new Map();
    exerciseNames.forEach(function (name, i) { recency.set(nameKey(canonicalName(name)), i + 1); });
    function recent(item) { return recency.get(nameKey(item.candidate.name)) || 0; }
    // Exact/qualified matches always win; relevant recent names break remaining ties.
    return ranked.sort(function (a, b) {
      var exactA = a.score <= .25, exactB = b.score <= .25;
      if (exactA || exactB) return a.score - b.score || a.index - b.index;
      return Number(recent(b) > 0) - Number(recent(a) > 0) || a.score - b.score || recent(b) - recent(a) || a.index - b.index;
    }).filter(function (x) {
      var key = nameKey(x.candidate.name); if (seen.has(key)) return false; seen.add(key); return true;
    }).slice(0, 5).map(function (x) { return x.candidate; });
  }
  function applyExerciseChoice(exercise, candidate) {
    exercise.name = candidate.name;
    // A deliberate new selection replaces the stale, previously selected equipment.
    exercise.equipment = canonicalEquipment(candidate.equipmentTypes[0] || "Bodyweight");
  }
  function loadCatalogue() {
    fetch("./exercises.json").then(function (r) { if (!r.ok) throw Error(); return r.json(); })
      .then(function (data) {
        if (!Array.isArray(data.exercises)) throw Error();
        catalogue = data.exercises.filter(function (x) { return x && typeof x.name === "string" && Array.isArray(x.aliases) && Array.isArray(x.equipmentTypes); });
        var active = document.activeElement;
        if (active && active.classList.contains("exercise-name")) {
          active.dispatchEvent(new Event("refresh-suggestions"));
          refreshAnalytics();
        } else if (!active || !active.closest || !active.closest("#exercise-list")) {
          renderDay();
        } else {
          refreshAnalytics();
        }
      }).catch(function () { setStatus("Exercise suggestions unavailable. You can still type a name.", "error"); });
  }
  function field(title, control, spoken) {
    var label = element("label", "field");
    label.append(element("span", "field-label", title), control);
    if (spoken) control.setAttribute("aria-label", spoken);
    return label;
  }
  function input(value, mode, placeholder) {
    var node = element("input"); node.type = "text"; node.inputMode = mode; node.enterKeyHint = "next"; node.value = value; node.placeholder = placeholder || "—"; return node;
  }
  function options(select, values, selected) {
    if (Array.from(select.options).map(function (o) { return o.value; }).join("\u0000") === values.join("\u0000")) { select.value = selected; return; }
    select.replaceChildren();
    values.forEach(function (value) {
      var option = element("option", null, value); option.value = value; select.append(option);
    });
    select.value = selected;
  }
  var equipmentTypes = ["Bodyweight", "Dumbbell", "Barbell", "Machine", "Cable", "Kettlebell", "Resistance Band", "Other"];
  function equipmentOptions(exercise, select) {
    var values = equipmentTypes.concat(exercise.equipment ? [exercise.equipment] : []);
    values = values.filter(function (x, i, a) { return a.indexOf(x) === i; });
    options(select, values, exercise.equipment);
  }
  let analyticsTimer = 0;
  function refreshAnalytics() {
    clearTimeout(analyticsTimer);
    analyticsTimer = 0;
    renderWeek();
    renderChart();
    if ($("#summary-dialog").open) renderSummary();
  }
  function commit() {
    recordsCache = null; weeklyCache = null;
    saveStore();
    clearTimeout(analyticsTimer);
    analyticsTimer = setTimeout(refreshAnalytics, 150);
  }
  function commonValue(exercise, key) {
    var values = exercise.sets.map(function (s) { return text(s[key]); });
    if (values.length && values.every(function (x) { return x === values[0]; })) return values[0];
    return key === "reps" ? exercise.repsDraft : exercise.kgDraft;
  }
  function varying(exercise) {
    return exercise.sets.some(function (s) { return s.reps !== exercise.sets[0].reps || s.kg !== exercise.sets[0].kg; });
  }
  function attachSuggestions(control, menu, exercise, equipment, kg) {
    var candidates = [], active = -1, edited = false;
    function close() { menu.hidden = true; control.setAttribute("aria-expanded", "false"); control.removeAttribute("aria-activedescendant"); active = -1; }
    function highlight(i) {
      active = i; Array.from(menu.children).forEach(function (n, j) { n.setAttribute("aria-selected", String(j === i)); });
      if (i >= 0) { control.setAttribute("aria-activedescendant", menu.children[i].id); var item = menu.children[i]; if (item.offsetTop < menu.scrollTop) menu.scrollTop = item.offsetTop; else if (item.offsetTop + item.offsetHeight > menu.scrollTop + menu.clientHeight) menu.scrollTop = item.offsetTop + item.offsetHeight - menu.clientHeight; }
      else control.removeAttribute("aria-activedescendant");
    }
    function choose(candidate) {
      applyExerciseChoice(exercise, candidate);
      control.value = exercise.name; edited = false;
      equipmentOptions(exercise, equipment); kg.disabled = isBodyweight(exercise.equipment);
      rememberNames([exercise]); close(); commit(); control.dispatchEvent(new Event("exercise-selected"));
    }
    function show() {
      candidates = matchesFor(control.value).slice(0, matchMedia("(pointer:coarse) and (max-width:760px)").matches ? 3 : 5);
      menu.replaceChildren();
      candidates.forEach(function (c, i) {
        var li = element("li", null, c.name);
        if (c.equipmentTypes.length) li.append(element("small", "suggestion-equipment", c.equipmentTypes[0]));
        li.id = menu.id + "-" + i; li.setAttribute("role", "option"); li.setAttribute("aria-selected", "false");
        // A mobile tap can blur the input and hide this fixed strip before click.
        // Apply the choice during the initial touch gesture, not a delayed click.
        var selected = false;
        function selectOption(e) {
          if (e.cancelable) e.preventDefault();
          if (selected) return;
          selected = true;
          choose(c);
          // Keep the keyboard open. Focus must remain in this user gesture.
          if (document.activeElement !== control) {
            control.focus({ preventScroll: true });
            close();
          }
        }
        li.addEventListener("pointerdown", function (e) {
          if (e.button !== 0 || e.isPrimary === false) return;
          if (e.cancelable) e.preventDefault();
          if (e.pointerType === "touch" && matchMedia("(pointer:coarse) and (max-width:760px)").matches) selectOption(e);
        });
        // Older mobile browsers may send touch events without Pointer Events.
        li.addEventListener("touchstart", function (e) {
          if (e.touches.length === 1 && matchMedia("(pointer:coarse) and (max-width:760px)").matches) selectOption(e);
        }, { passive: false });
        li.addEventListener("mousedown", function (e) { if (e.button === 0 && e.cancelable) e.preventDefault(); });
        // Desktop mouse clicks and assistive-technology activation remain supported.
        li.addEventListener("click", selectOption);
        menu.append(li);
      });
      active = -1; menu.hidden = !candidates.length; control.setAttribute("aria-expanded", String(!menu.hidden)); control.removeAttribute("aria-activedescendant");
    }
    control.addEventListener("input", function () {
      edited = true; exercise.name = control.value;
      if (!normalizeText(control.value)) { exercise.equipment = "Bodyweight"; equipmentOptions(exercise, equipment); kg.disabled = true; }
      commit(); show();
    });
    control.addEventListener("refresh-suggestions", function () { if (document.activeElement === control) show(); });
    control.addEventListener("focus", show);
    control.addEventListener("blur", function () {
      close();
      if (!edited) return;
      var candidate = exactCandidate(control.value);
      if (candidate) { choose(candidate); return; }
      exercise.name = normalizeText(control.value); control.value = exercise.name;
      edited = false; rememberNames([exercise]); commit();
    });
    control.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { close(); return; }
      if (!candidates.length || menu.hidden) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); highlight(e.key === "ArrowDown" ? (active + 1) % candidates.length : (active <= 0 ? candidates.length - 1 : active - 1)); }
      else if (e.key === "Enter" && active >= 0) { e.preventDefault(); choose(candidates[active]); }
    });
  }
  var pendingDeletes = [], undoTimer = 0, undoRemaining = 5000, undoStarted = 0, undoPauses = new Set();
  function isBlankExercise(exercise) {
    return !normalizeText(exercise.name) && !exercise.setCount && !exercise.repsDraft && !exercise.kgDraft && isBodyweight(exercise.equipment) && !exercise.sets.some(function (set) { return set.reps || set.kg; });
  }
  function removeExercise(date, index) {
    var day = getDay(date), entry = day.exercises[index];
    if (!entry) return null;
    var record = { date: date, entry: entry, index: index, placeholderId: null };
    day.exercises.splice(index, 1);
    if (!day.exercises.length) { var placeholder = blankExercise(); day.exercises.push(placeholder); record.placeholderId = placeholder.id; }
    return record;
  }
  function restoreExercises(records) {
    records.slice().reverse().forEach(function (record) {
      var day = getDay(record.date);
      if (record.placeholderId) day.exercises = day.exercises.filter(function (ex) { return ex.id !== record.placeholderId || !isBlankExercise(ex); });
      if (!day.exercises.some(function (ex) { return ex.id === record.entry.id; })) day.exercises.splice(Math.min(record.index, day.exercises.length), 0, record.entry);
    });
  }
  function dismissUndo() {
    clearTimeout(undoTimer); undoTimer = 0; pendingDeletes = []; undoPauses.clear(); $("#undo-toast").hidden = true;
  }
  function resumeUndo() {
    if (!pendingDeletes.length || undoPauses.size) return;
    undoStarted = performance.now();
    $("#undo-progress").style.animationPlayState = "running";
    undoTimer = setTimeout(dismissUndo, Math.max(0, undoRemaining));
  }
  function pauseUndo(reason) {
    if (!pendingDeletes.length) return;
    if (!undoPauses.size && undoTimer) { clearTimeout(undoTimer); undoTimer = 0; undoRemaining = Math.max(0, undoRemaining - (performance.now() - undoStarted)); }
    undoPauses.add(reason); $("#undo-progress").style.animationPlayState = "paused";
  }
  function unpauseUndo(reason) { if (!undoPauses.delete(reason)) return; if (!undoPauses.size) resumeUndo(); }
  function showUndo(record) {
    clearTimeout(undoTimer); undoTimer = 0; pendingDeletes.push(record); undoRemaining = 5000;
    var toast = $("#undo-toast"), bar = $("#undo-progress"), message = pendingDeletes.length === 1 ? (record.entry.name || "Exercise") + " deleted" : pendingDeletes.length + " exercises deleted";
    $("#undo-message").textContent = message; $("#undo-announcement").textContent = message + ". Undo available.";
    toast.hidden = false;
    bar.style.animation = "none"; void bar.offsetWidth; bar.style.animation = ""; bar.style.animationPlayState = undoPauses.size ? "paused" : "running";
    resumeUndo();
  }
  function undoDelete() {
    if (!pendingDeletes.length) return;
    var restored = pendingDeletes.length; restoreExercises(pendingDeletes); dismissUndo(); commit(); renderDay();
    $("#undo-announcement").textContent = restored === 1 ? "Exercise restored." : restored + " exercises restored.";
    $("#add-exercise").focus({ preventScroll: true });
  }
  function updateKeyboardInset() {
    var vv = window.visualViewport;
    var bottom = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
    document.documentElement.style.setProperty("--keyboard-offset", Math.round(bottom) + "px");
  }
  function renderRow(exercise, index, day) {
    var row = element("section", "exercise-row"); row.setAttribute("aria-label", "Exercise " + (index + 1));
    var nameRow = element("div", "exercise-name-row"), nameWrap = element("div", "exercise-name-field");
    var name = input(canonicalName(exercise.name), "text", "Exercise name"); name.className = "exercise-name"; name.autocomplete = "off"; name.setAttribute("aria-label", "Exercise " + (index + 1) + " name");
    name.setAttribute("role", "combobox"); name.setAttribute("aria-autocomplete", "list"); name.setAttribute("aria-expanded", "false");
    var menu = element("ul", "suggestions"); menu.id = "exercise-suggestions-" + index; menu.hidden = true; menu.setAttribute("role", "listbox"); menu.setAttribute("aria-label", "Exercise suggestions"); name.setAttribute("aria-controls", menu.id);
    nameWrap.append(name, menu);
    var remove = element("button", "icon-button", "✕"); remove.type = "button"; remove.setAttribute("aria-label", "Remove exercise " + (index + 1));
    remove.addEventListener("click", function () {
      if (day.exercises.length === 1 && isBlankExercise(exercise)) return;
      var record = removeExercise(selectedDate, index);
      if (!record) return;
      commit(); renderDay(); showUndo(record);
      $("#add-exercise").focus({ preventScroll: true });
    });
    nameRow.append(nameWrap, remove); row.append(nameRow);
    var fields = element("div", "exercise-fields");
    var mixed = varying(exercise);
    var reps = input(mixed ? "Varies" : commonValue(exercise, "reps"), "numeric");
    var sets = input(exercise.setCount, "numeric");
    var equipment = element("select"); equipmentOptions(exercise, equipment);
    var kg = input(mixed ? "Varies" : commonValue(exercise, "kg"), "decimal");
    kg.disabled = isBodyweight(exercise.equipment);
    if (mixed) { reps.readOnly = true; sets.readOnly = true; kg.readOnly = true; equipment.disabled = true; name.readOnly = true; name.setAttribute("aria-label", "Exercise " + (index + 1) + " name, saved set values vary"); }
    else {
      exercise.perSet = false;
      attachSuggestions(name, menu, exercise, equipment, kg);
      reps.addEventListener("input", function () { exercise.repsDraft = reps.value; exercise.sets.forEach(function (s) { s.reps = reps.value; }); commit(); });
      sets.addEventListener("input", function () { exercise.repsDraft = reps.value; exercise.kgDraft = kg.value; resizeSets(exercise, sets.value); commit(); });
      kg.addEventListener("input", function () { exercise.kgDraft = kg.value; exercise.sets.forEach(function (s) { s.kg = kg.value; }); commit(); });
      equipment.addEventListener("change", function () { exercise.equipment = equipment.value; kg.disabled = isBodyweight(equipment.value); commit(); });
    }
    fields.append(field("Reps", reps, "Reps per set, exercise " + (index + 1)), field("Sets", sets, "Sets, exercise " + (index + 1)), field("Equipment", equipment, "Equipment, exercise " + (index + 1)), field("kg", kg, "Weight in kilograms, exercise " + (index + 1))); row.append(fields);
    if (!mixed) {
      var error = element("p", "row-error"); error.id = "exercise-error-" + index; error.hidden = true; error.setAttribute("aria-live", "polite"); row.append(error);
      var touched = new Set(), controls = [name, reps, sets, equipment, kg];
      function checkFields() {
        var messages = [
          normalizeText(name.value) ? "" : "Enter exercise name.",
          integerCount(reps.value) === null ? "Enter whole-number reps." : "",
          integerCount(sets.value) === null || integerCount(sets.value) > MAX_SETS ? "Enter 1–" + MAX_SETS + " sets." : "",
          equipment.value ? "" : "Select equipment.",
          !kg.disabled && numeric(kg.value, true) === null ? "Enter weight (0 or more)." : ""
        ];
        var visible = [];
        controls.forEach(function (control, i) {
          var bad = !!messages[i] && !control.disabled && (touched.has(control) || control.value.trim() !== "");
          control.setAttribute("aria-invalid", String(bad));
          if (bad) { control.setAttribute("aria-describedby", error.id); visible.push(messages[i]); }
          else control.removeAttribute("aria-describedby");
        });
        error.textContent = visible.join(" "); error.hidden = !visible.length;
      }
      controls.forEach(function (control) {
        control.addEventListener("blur", function () { if (!isBlankExercise(exercise)) touched.add(control); checkFields(); });
        control.addEventListener("input", checkFields); control.addEventListener("change", checkFields);
      });
      name.addEventListener("exercise-selected", checkFields);
      checkFields();
    }
    return row;
  }
  function renderWeek() {
    var strip = $("#week-days"); var dates = weekDates();
    if (strip.dataset.week !== dates[0]) { strip.replaceChildren(); strip.dataset.week = dates[0]; }
    dates.forEach(function (date, i) {
      var logged = validWorkoutDate(date), selected = date === selectedDate;
      var button = strip.children[i];
      if (!button) { button = element("button", "week-day", formatDate(date, { weekday: "narrow" })); button.type = "button"; button.addEventListener("click", function () { selectedDate = date; renderDay(); }); strip.append(button); }
      button.disabled = date > todayKey(); button.classList.toggle("is-logged", logged); button.classList.toggle("is-selected", selected); button.setAttribute("aria-pressed", String(selected));
      button.setAttribute("aria-label", formatDate(date, { weekday: "long", day: "numeric", month: "long" }) + (logged ? ", workout logged" : date > todayKey() ? ", upcoming" : ", no workout logged"));

    });
  }
  var effortLabels = ["Very easy", "Easy", "Moderate", "Hard", "Very hard"];
  function normalizeEffort(value) {
    var v = text(value).trim(); return /^[1-5]$/.test(v) ? v : "";
  }
  function effortLabel(value) { var v = normalizeEffort(value); return v ? effortLabels[Number(v) - 1] : "Not recorded"; }
  function renderEffort() {
    var value = normalizeEffort(getDay(selectedDate).session.effort), slider = $("#session-effort");
    slider.value = value || "3"; slider.dataset.empty = String(!value);
    slider.setAttribute("aria-valuetext", value ? effortLabel(value) : "Not recorded; adjust to record");
    $("#session-effort-value").textContent = effortLabel(value); $("#session-effort-clear").hidden = !value;
  }
  function saveEffort(value) {
    var day = getDay(selectedDate), next = normalizeEffort(value);
    if (normalizeEffort(day.session.effort) === next) return;
    day.session.effort = next; renderEffort(); commit();
  }
  function selectNumericValue(control) {
    if (!control || control.disabled || control.readOnly || !control.value || !control.matches('input[inputmode="numeric"],input[inputmode="decimal"]')) return;
    var value = control.value;
    try { control.select(); } catch (_) { }
    // Some mobile browsers finish caret placement after focusin.
    requestAnimationFrame(function () {
      if (document.activeElement === control && control.value === value) { try { control.setSelectionRange(0, value.length); } catch (_) { } }
    });
  }
  function preferPortrait() {
    // Browsers may deny a runtime lock; do not request fullscreen or block landscape.
    var installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
    if (!installed || !window.screen || !screen.orientation || typeof screen.orientation.lock !== "function") return;
    try { Promise.resolve(screen.orientation.lock("portrait-primary")).catch(function () { }); } catch (_) { }
  }
  function renderDay() {
    if (!weekDates().includes(selectedDate) || selectedDate > todayKey()) selectedDate = todayKey();
    $("#workout-date").textContent = formatDate(selectedDate, { weekday: "short", day: "numeric", month: "long" });
    var day = getDay(selectedDate);
    if (!day.exercises.length) day.exercises.push(blankExercise());
    var list = $("#exercise-list"); list.replaceChildren();
    day.exercises.forEach(function (ex, i) { list.append(renderRow(ex, i, day)); });
    $("#duration").value = day.session.duration; $("#heart-rate").value = day.session.heartRate;["#duration", "#heart-rate"].forEach(function (id) { var c = $(id); c.setAttribute("aria-invalid", String(c.value !== "" && numeric(c.value, false) === null)); });
    renderEffort(); refreshAnalytics();
  }
  // One exercise identity; only weight observations are separated by equipment.
  function chartSeries(records, metric, dates) {
    var labels = metric === "weight" ? Array.from(new Set(records.filter(function (r) { return r.metrics.highestWeight !== null; }).map(function (r) { return canonicalEquipment(r.exercise.equipment); }))).sort() : ["Total"];
    return labels.map(function (label) {
      var filtered = metric === "weight" ? records.filter(function (r) { return equipmentKey(r.exercise.equipment) === equipmentKey(label); }) : records;
      return {
        label: label, points: dates.map(function (date) {
          var group = filtered.filter(function (r) { return r.date === date; });
          if (!group.length) return { date: date, value: null };
          var m = calculateRecords(group);
          return { date: date, value: metric === "weight" ? m.highestWeight : metric === "sets" ? m.totalSets : m.totalReps };
        })
      };
    });
  }
  function chartPanels(records, dates) {
    return [{ metric: "weight", label: "Highest weight (kg)", series: chartSeries(records, "weight", dates) },
    { metric: "reps", label: "Total reps", series: chartSeries(records, "reps", dates) },
    { metric: "sets", label: "Total sets", series: chartSeries(records, "sets", dates) }];
  }
  function chartModel() {
    var records = weekRecords(), names = [];
    records.forEach(function (r) { var name = canonicalName(r.exercise.name); if (!names.some(function (n) { return nameKey(n) === nameKey(name); })) names.push(name); });
    if (!names.includes(selectedExercise)) selectedExercise = names.find(function (n) { return nameKey(n) === nameKey(canonicalName(selectedExercise)); }) || names[0] || "";
    var select = $("#chart-exercise"); options(select, names.length ? names : ["No exercises logged"], selectedExercise || "No exercises logged"); select.disabled = !names.length;
    var filtered = records.filter(function (r) { return nameKey(canonicalName(r.exercise.name)) === nameKey(selectedExercise); }), dates = weekDates();
    return { name: selectedExercise, dates: dates, panels: chartPanels(filtered, dates) };
  }
  function panelPoints(panel) { return panel.series.flatMap(function (series) { return series.points.filter(function (p) { return p.value !== null; }); }); }
  function chartPoints(model) { return model.panels.flatMap(panelPoints); }
  function panelScale(panel) { var values = panelPoints(panel).map(function (p) { return p.value; }); return Math.max(1, Math.ceil(Math.max(0, ...values) / 2)) * 2; }
  function seriesColor(index) { return ["--accent", "--chart-2", "--chart-3", "--chart-4", "--chart-5"][index % 5]; }
  function seriesDash(index) { return ["", "7 3", "3 3", "10 3 2 3", "2 4"][index % 5]; }
  function panelColor(panel, index) { return panel.metric === "reps" ? "--chart-2" : panel.metric === "sets" ? "--chart-3" : seriesColor(index); }
  function svgElement(tag, attrs, content) {
    var node = document.createElementNS("http://www.w3.org/2000/svg", tag); Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); }); if (content !== undefined) node.textContent = content; return node;
  }
  function chartDayDetails(model, date) {
    var index = model.dates.indexOf(date); if (index < 0) return "";
    var parts = [];
    model.panels.forEach(function (panel) {
      panel.series.forEach(function (series) {
        var point = series.points[index]; if (!point || point.value === null) return;
        var value = formatNumber(point.value);
        parts.push(panel.metric === "weight" ? series.label + " " + value + " kg" : value + (panel.metric === "reps" ? " reps" : " sets"));
      });
    });
    return parts.length ? formatDate(date, { weekday: "short", day: "numeric", month: "short" }) + " · " + parts.join(" · ") : "";
  }
  let lastChartKey = "";
  function renderChart() {
    var model = chartModel(), key = JSON.stringify(model);
    if (key === lastChartKey) return; lastChartKey = key;
    var area = $("#chart-area"), note = $("#chart-note"), legend = $("#chart-legend"); area.replaceChildren(); legend.replaceChildren(); note.textContent = ""; note.dataset.selected = "false";
    if (!chartPoints(model).length) { area.append(element("p", "empty", "Log an exercise to see progress.")); return; }
    var width = 320, panelHeight = 90, left = 35, right = 306;
    var svg = svgElement("svg", { viewBox: "0 0 " + width + " " + (panelHeight * 3 + 24), class: "chart", role: "group", "aria-label": "Weekly progress for " + model.name + ". Select a recorded day to show exact values." });
    function x(i) { return left + (right - left) * i / 6; }
    model.panels.forEach(function (panel, k) {
      var offset = k * panelHeight, yTop = offset + 35, yBottom = offset + 77, max = panelScale(panel), points = panelPoints(panel);
      function y(v) { return yBottom - (yBottom - yTop) * v / max; }
      svg.append(svgElement("text", { x: 3, y: offset + 13, class: "panel-title" }, panel.label));
      if (!points.length) { svg.append(svgElement("text", { x: 170, y: offset + 49, "text-anchor": "middle" }, "Not recorded")); return; }
      for (var j = 0; j <= 2; j++) { var value = max * j / 2, yy = y(value); svg.append(svgElement("line", { x1: left, x2: right, y1: yy, y2: yy, class: "grid" }), svgElement("text", { x: left - 5, y: yy + 3, "text-anchor": "end" }, formatNumber(value))); }
      model.dates.forEach(function (_, i) { svg.append(svgElement("line", { x1: x(i), x2: x(i), y1: yTop, y2: yBottom, class: "day-guide" })); });
      panel.series.forEach(function (series, index) {
        var color = "var(" + panelColor(panel, index) + ")", dash = panel.metric === "weight" ? seriesDash(index) : "";
        var coords = series.points.map(function (p, i) { return p.value === null ? null : { x: x(i), y: y(p.value), value: p.value, date: p.date }; }).filter(Boolean);
        if (coords.length > 1) svg.append(svgElement("polyline", { points: coords.map(function (p) { return p.x + "," + p.y; }).join(" "), class: "series", stroke: color, "stroke-dasharray": dash }));
        coords.forEach(function (point) {
          var circle = svgElement("circle", { cx: point.x, cy: point.y, r: 3.4, class: "point", fill: color }); circle.append(svgElement("title", {}, formatDate(point.date, { weekday: "short" }) + " " + formatNumber(point.value))); svg.append(circle);
          if (panel.series.length === 1) svg.append(svgElement("text", { x: point.x, y: point.y - 7, "text-anchor": "middle", class: "point-value" }, formatNumber(point.value)));
        });
        if (panel.metric === "weight") {
          var item = element("span", "legend-item"), sample = svgElement("svg", { viewBox: "0 0 22 10", "aria-hidden": "true" });
          sample.append(svgElement("line", { x1: 0, x2: 22, y1: 5, y2: 5, stroke: color, "stroke-width": 2.5, "stroke-dasharray": dash })); item.append(sample, element("span", null, series.label)); legend.append(item);
        }
      });
    });
    model.dates.forEach(function (date, i) { svg.append(svgElement("text", { x: x(i), y: panelHeight * 3 + 9, "text-anchor": "middle" }, formatDate(date, { weekday: "short" }).slice(0, 3))); });
    var hits = [];
    model.dates.forEach(function (date, i) {
      var details = chartDayDetails(model, date); if (!details) return;
      var column = (right - left) / 6;
      var hit = svgElement("rect", { x: Math.max(0, x(i) - column / 2), y: 19, width: Math.min(width, x(i) + column / 2) - Math.max(0, x(i) - column / 2), height: panelHeight * 3 - 6, rx: 4, class: "day-hit", tabindex: 0, role: "button", "aria-label": details, "aria-pressed": "false" });
      function activate() {
        var selected = hit.getAttribute("aria-pressed") === "true";
        hits.forEach(function (item) { item.setAttribute("aria-pressed", "false"); });
        if (selected) { note.textContent = ""; note.dataset.selected = "false"; return; }
        hit.setAttribute("aria-pressed", "true"); note.textContent = details; note.dataset.selected = "true";
      }
      hit.addEventListener("click", activate);
      hit.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(); } });
      hits.push(hit); svg.append(hit);
    });
    area.append(svg);
    var loggedDates = new Set(chartPoints(model).map(function (point) { return point.date; })); if (loggedDates.size === 1) note.textContent = "1 logged day";
    var table = element("table", "sr-only"); table.append(element("caption", null, "Weekly progress for " + model.name));
    var headings = element("tr"); headings.append(element("th", null, "Day"));
    model.panels.forEach(function (panel) { panel.series.forEach(function (series) { var th = element("th", null, panel.label + (panel.metric === "weight" ? " · " + series.label : "")); th.scope = "col"; headings.append(th); }); }); table.append(headings);
    model.dates.forEach(function (date, i) { var tr = element("tr"), th = element("th", null, formatDate(date, { weekday: "long", day: "numeric", month: "long" })); th.scope = "row"; tr.append(th); model.panels.forEach(function (panel) { panel.series.forEach(function (series) { var v = series.points[i].value; tr.append(element("td", null, v === null ? "Not recorded" : formatNumber(v))); }); }); table.append(tr); }); area.append(table);
  }
  function summaryModel() {
    var records = weekRecords(), groups = summaryGroups(records), metrics = calculateRecords(records);
    var stats = [["Workout days", new Set(records.map(function (r) { return r.date; })).size], ["Exercises", new Set(records.map(function (r) { return nameKey(canonicalName(r.exercise.name)); })).size], ["Sets", metrics.totalSets], ["Reps", metrics.totalReps]];
    var sessions = weekDates().filter(function (d) { return d <= todayKey() && days[d]; }).map(function (d) { return days[d].session; });
    var durations = sessions.map(function (s) { return numeric(s.duration, false); }).filter(function (v) { return v !== null; });
    var rates = sessions.map(function (s) { return numeric(s.heartRate, false); }).filter(function (v) { return v !== null && v > 0; });
    if (durations.length) stats.push(["Minutes", durations.reduce(function (a, b) { return a + b; }, 0)]);
    if (rates.length) stats.push(["Avg. BPM", Math.round(rates.reduce(function (a, b) { return a + b; }, 0) / rates.length)]);
    return { period: formatDate(mondayOf(todayKey()), { day: "numeric", month: "short" }) + " – " + formatDate(todayKey(), { day: "numeric", month: "short" }), stats: stats, groups: groups };
  }
  function renderSummary() {
    var m = summaryModel(); $("#summary-period").textContent = m.period;
    var stats = $("#summary-stats"); stats.replaceChildren();
    m.stats.forEach(function (stat) { var box = element("div", "stat"); box.append(element("strong", null, formatNumber(stat[1])), element("span", null, stat[0])); stats.append(box); });
    var list = $("#summary-exercises"); list.replaceChildren();
    if (!m.groups.length) list.append(element("p", "empty", "No exercises logged."));
    m.groups.forEach(function (g) { var row = element("div", "summary-row"); row.append(element("strong", null, g.name), element("small", null, g.equipment + " · " + new Set(g.entries.map(function (r) { return r.date; })).size + " logged day" + (new Set(g.entries.map(function (r) { return r.date; })).size === 1 ? "" : "s"))); var v = element("div", "summary-values");[["Sets", g.metrics.totalSets], ["Reps", g.metrics.totalReps], ["Max kg", g.metrics.highestWeight === null ? "—" : formatNumber(g.metrics.highestWeight)]].forEach(function (pair) { var item = element("div", "summary-value"); item.append(element("strong", null, String(pair[1])), element("span", null, pair[0])); v.append(item); }); row.append(v); list.append(row); });
  }
  function shareImage(title, lines, filename, chart) {
    var canvas = document.createElement("canvas"); canvas.width = 900; canvas.height = 160 + lines.length * 50 + (chart ? 720 + Math.max(0, chart.panels[0].series.length - 1) * 28 : 0);
    var ctx = canvas.getContext("2d"); var css = getComputedStyle(document.documentElement);
    ctx.fillStyle = css.getPropertyValue("--card"); ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.fillStyle = css.getPropertyValue("--ink"); ctx.font = "bold 40px system-ui"; ctx.fillText(title, 35, 65, 830);
    ctx.font = "26px system-ui"; lines.forEach(function (line, i) { ctx.fillStyle = css.getPropertyValue("--ink"); ctx.fillText(line, 35, 125 + i * 50, 830); });
    if (chart) {
      var y0 = 145 + lines.length * 50, panelH = 210;
      function x(i) { return 95 + i * 120; }
      chart.panels.forEach(function (panel, k) {
        var offset = y0 + k * panelH, top = offset + 46, bottom = offset + 178, max = panelScale(panel);
        function y(v) { return bottom - v / max * (bottom - top); }
        ctx.fillStyle = css.getPropertyValue("--ink"); ctx.font = "bold 25px system-ui"; ctx.fillText(panel.label, 35, offset + 25, 830); ctx.font = "20px system-ui";
        if (!panelPoints(panel).length) { ctx.fillText("Not recorded", 95, offset + 100); return; }
        for (var j = 0; j <= 2; j++) { ctx.strokeStyle = css.getPropertyValue("--line-strong"); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(95, y(max * j / 2)); ctx.lineTo(815, y(max * j / 2)); ctx.stroke(); ctx.fillText(formatNumber(max * j / 2), 20, y(max * j / 2) + 7, 65); }
        panel.series.forEach(function (series, index) {
          var color = css.getPropertyValue(panelColor(panel, index)).trim(), dash = panel.metric === "weight" ? seriesDash(index) : "";
          ctx.strokeStyle = color; ctx.lineWidth = 5; ctx.setLineDash(dash ? dash.split(" ").map(function (n) { return Number(n) * 2; }) : []); ctx.beginPath(); var first = true;
          series.points.forEach(function (p, i) { if (p.value !== null) { if (first) ctx.moveTo(x(i), y(p.value)); else ctx.lineTo(x(i), y(p.value)); first = false; } }); ctx.stroke(); ctx.setLineDash([]);
          series.points.forEach(function (p, i) { if (p.value !== null) { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x(i), y(p.value), 7, 0, Math.PI * 2); ctx.fill(); if (panel.series.length === 1) { ctx.fillStyle = css.getPropertyValue("--ink"); ctx.fillText(formatNumber(p.value), x(i) - 14, y(p.value) - 15); } } });
        });
      });
      chart.dates.forEach(function (date, i) { ctx.fillStyle = css.getPropertyValue("--ink"); ctx.fillText(formatDate(date, { weekday: "short" }), x(i) - 25, y0 + panelH * 3 + 10, 85); });
      var lx = 35, ly = y0 + panelH * 3 + 51; chart.panels[0].series.forEach(function (series, i) { var label = series.label; if (lx + ctx.measureText(label).width + 54 > 865) { lx = 35; ly += 28; } ctx.strokeStyle = css.getPropertyValue(seriesColor(i)); ctx.lineWidth = 4; var dash = seriesDash(i); ctx.setLineDash(dash ? dash.split(" ").map(Number) : []); ctx.beginPath(); ctx.moveTo(lx, ly - 6); ctx.lineTo(lx + 24, ly - 6); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = css.getPropertyValue("--ink"); ctx.fillText(label, lx + 32, ly); lx += ctx.measureText(label).width + 54; });
    }
    canvas.toBlob(async function (blob) {
      if (!blob) return;
      var file = new File([blob], filename, { type: "image/png" });
      try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return; } } catch (e) { if (e.name === "AbortError") return; }
      var url = URL.createObjectURL(blob), a = element("a"); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }, "image/png");
  }
  function start() {
    try { var theme = localStorage.getItem(THEME_KEY); if (theme === "dark" || theme === "light") document.documentElement.dataset.theme = theme; } catch (_) { }
    updateTheme(); loadNames(); loadStore(); rememberNames(Object.keys(days).flatMap(function (key) { return days[key].exercises; }), false);
    preferPortrait();
    document.addEventListener("focusin", function (e) { selectNumericValue(e.target); });
    var effortSlider = $("#session-effort");
    ["input", "change", "click"].forEach(function (event) { effortSlider.addEventListener(event, function () { saveEffort(effortSlider.value); }); });
    effortSlider.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); saveEffort(effortSlider.value); } });
    $("#session-effort-clear").addEventListener("click", function () { saveEffort(""); effortSlider.focus(); });
    $("#undo-button").addEventListener("click", undoDelete);
    var toast = $("#undo-toast");
    toast.addEventListener("focusin", function () { pauseUndo("focus"); });
    toast.addEventListener("focusout", function (e) { if (!toast.contains(e.relatedTarget)) unpauseUndo("focus"); });
    toast.addEventListener("pointerenter", function (e) { if (e.pointerType === "mouse") pauseUndo("hover"); });
    toast.addEventListener("pointerleave", function (e) { if (e.pointerType === "mouse") unpauseUndo("hover"); });
    window.addEventListener("resize", updateKeyboardInset);
    if (window.visualViewport) { window.visualViewport.addEventListener("resize", updateKeyboardInset); window.visualViewport.addEventListener("scroll", updateKeyboardInset); }
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Enter" || e.defaultPrevented || e.isComposing || !e.target.matches(".workout-card input:not([type=range])") || e.target.readOnly) return;
      var fields = $$(".workout-card input:not([type=range]):not(:disabled):not([readonly]),.exercise-fields select:not(:disabled)");
      var next = fields[fields.indexOf(e.target) + 1]; e.preventDefault();
      if (next) next.focus(); else e.target.blur();
    });
    $$(".share-button").forEach(function (b) { b.innerHTML = icon("share"); });
    $("#theme-toggle").addEventListener("click", function () { document.documentElement.dataset.theme = updateTheme() ? "light" : "dark"; updateTheme(); try { localStorage.setItem(THEME_KEY, document.documentElement.dataset.theme); } catch (_) { } });
    var media = matchMedia("(prefers-color-scheme: dark)"); if (media.addEventListener) media.addEventListener("change", updateTheme);
    $("#add-exercise").addEventListener("click", function () {
      var day = getDay(selectedDate), missing = day.exercises.findIndex(function (ex) { return !normalizeText(ex.name); });
      if (missing !== -1) { $$(".exercise-name")[missing].focus(); return; }
      day.exercises.push(blankExercise()); renderDay(); var inputs = $$(".exercise-name"); inputs[inputs.length - 1].focus();
    });
    [["duration", "duration"], ["heart-rate", "heartRate"]].forEach(function (pair) { $("#" + pair[0]).addEventListener("input", function (e) { getDay(selectedDate).session[pair[1]] = e.target.value; e.target.setAttribute("aria-invalid", String(e.target.value !== "" && numeric(e.target.value, false) === null)); commit(); }); });
    $("#chart-exercise").addEventListener("change", function (e) { selectedExercise = e.target.value; renderChart(); });
    var dialog = $("#summary-dialog"); $("#summary-open").addEventListener("click", function () { renderSummary(); dialog.showModal(); $("#summary-close").focus(); });
    $("#summary-close").addEventListener("click", function () { dialog.close(); }); dialog.addEventListener("close", function () { $("#summary-open").focus(); });
    $("#share-day").addEventListener("click", function () {
      var day = getDay(selectedDate); var lines = day.exercises.filter(function (ex) { return !validateExercise(ex); }).map(function (ex) { var m = calculateExercise(ex); return canonicalName(ex.name) + " · " + ex.equipment + " · " + m.totalSets + " sets · " + m.totalReps + " reps" + (m.highestWeight === null ? "" : " · " + formatNumber(m.highestWeight) + " kg max"); });
      if (day.exercises.some(function (ex) { return normalizeText(ex.name) && validateExercise(ex); })) lines.push("Incomplete entries omitted."); if (numeric(day.session.duration, false) !== null) lines.push(day.session.duration + " min"); if (numeric(day.session.heartRate, false) > 0) lines.push(day.session.heartRate + " bpm"); if (normalizeEffort(day.session.effort)) lines.push("Session effort: " + effortLabel(day.session.effort)); shareImage(formatDate(selectedDate, { weekday: "short", day: "numeric", month: "long" }), lines, "workout-" + selectedDate + ".png");
    });
    $("#share-chart").addEventListener("click", function () { var m = chartModel(); shareImage("Weekly progress", [m.name || "No exercises logged"], "weekly-progress.png", chartPoints(m).length ? m : null); });
    $("#share-summary").addEventListener("click", function () { var m = summaryModel(); var lines = [m.period].concat(m.stats.map(function (s) { return s[0] + ": " + formatNumber(s[1]); }), m.groups.map(function (g) { return g.name + " · " + g.equipment + " · " + g.metrics.totalSets + " sets · " + g.metrics.totalReps + " reps" + (g.metrics.highestWeight === null ? "" : " · " + formatNumber(g.metrics.highestWeight) + " kg max"); })); shareImage("Weekly summary", lines, "weekly-summary.png"); });
    renderDay(); loadCatalogue();
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(function () { });
    document.addEventListener("visibilitychange", function () { if (!document.hidden && !weekDates().includes(selectedDate)) { selectedDate = todayKey(); renderDay(); } });
  }
  start();
})();
