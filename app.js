(function () {
  "use strict";

  /* ==========================================================================
     1. Constants & Application State
     ========================================================================== */
  var DATA_KEY = "gymlog:v3";
  var LEGACY_KEY = "gymlog:v2";
  var BACKUP_KEY = "gymlog:v2:backup";
  var THEME_KEY = "gymlog:theme";
  var NAMES_KEY = "gymlog:exercise-names";
  var MAX_SETS = 100;

  var EQUIPMENT_TYPES = [
    "Bodyweight",
    "Dumbbell",
    "Barbell",
    "Machine",
    "Cable",
    "Kettlebell",
    "Resistance Band",
    "Other"
  ];
  var EFFORT_LABELS = ["Very easy", "Easy", "Moderate", "Hard", "Very hard"];
  var DAY_SHORT = ["M", "T", "W", "Th", "F", "S", "Su"];
  var DAY_MED = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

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
  var summaryMode = "current"; // "current" | "previous"

  /* ==========================================================================
     2. Date, Text & Numeric Helpers
     ========================================================================== */
  function pad(n) {
    return String(n).padStart(2, "0");
  }

  function dateKey(date) {
    return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
  }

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
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    return dateKey(date);
  }

  function todayKey() {
    return dateKey(new Date());
  }

  function weekDates(anchor) {
    var monday = mondayOf(anchor || todayKey());
    return Array.from({ length: 7 }, function (_, i) { return shiftDate(monday, i); });
  }

  function text(value) {
    return value === undefined || value === null ? "" : String(value);
  }

  function normalizeText(value) {
    return text(value).trim().replace(/\s+/g, " ");
  }

  function nameKey(value) {
    return normalizeText(value).toLocaleLowerCase();
  }

  function equipmentKey(value) {
    var key = normalizeText(value).toLocaleLowerCase();
    var aliases = {
      dumbbells: "dumbbell",
      barbells: "barbell",
      machines: "machine",
      cables: "cable",
      kettlebells: "kettlebell",
      "body weight": "bodyweight",
      "resistance bands": "resistance band"
    };
    return aliases[key] || key;
  }

  function canonicalEquipment(value) {
    var key = equipmentKey(value);
    return EQUIPMENT_TYPES.find(function (x) { return equipmentKey(x) === key; }) || normalizeText(value);
  }

  function isBodyweight(equipment) {
    return equipmentKey(equipment) === "bodyweight";
  }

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

  function averageRounded(values) {
    if (!values.length) return null;
    return Math.round(values.reduce(function (a, b) { return a + b; }, 0) / values.length);
  }

  function triggerHaptic(ms) {
    try {
      if (navigator && typeof navigator.vibrate === "function") navigator.vibrate(ms || 10);
    } catch (_) { }
  }

  var dateFormatters = new Map();
  function formatDate(key, options) {
    var date = parseDate(key);
    if (!date) return key || "";
    var config = options || { day: "numeric", month: "short", year: "numeric" };
    var cacheKey = JSON.stringify(config);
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

  function normalizeEffort(value) {
    var v = text(value).trim();
    return /^[1-5]$/.test(v) ? v : "";
  }

  function effortLabel(value) {
    var v = normalizeEffort(value);
    return v ? EFFORT_LABELS[Number(v) - 1] : "Not recorded";
  }

  /* ==========================================================================
     3. Data Models, Normalization & Storage
     ========================================================================== */
  function blankSet() {
    return { reps: "", kg: "" };
  }

  function blankExercise() {
    return {
      id: id(),
      name: "",
      equipment: "Bodyweight",
      setCount: "",
      sets: [],
      perSet: false,
      repsDraft: "",
      kgDraft: ""
    };
  }

  function blankDay() {
    return {
      exercises: [blankExercise()],
      session: { duration: "", heartRate: "", legacyCalories: "", effort: "" }
    };
  }

  function resizeSets(exercise, count) {
    var wanted = integerCount(count);
    exercise.setCount = text(count);
    if (wanted === null || wanted > MAX_SETS) return;

    while (exercise.sets.length > wanted) exercise.sets.pop();
    while (exercise.sets.length < wanted) {
      var previous = exercise.sets[exercise.sets.length - 1];
      exercise.sets.push(
        exercise.perSet
          ? blankSet()
          : (previous
            ? { reps: previous.reps, kg: previous.kg }
            : { reps: text(exercise.repsDraft), kg: text(exercise.kgDraft) })
      );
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
      result.sets = storedSets.slice(0, MAX_SETS).map(function (set) {
        return { reps: text(set && set.reps), kg: text(set && set.kg) };
      });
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
    if (!status) return;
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
    try {
      rawV3 = localStorage.getItem(DATA_KEY);
    } catch (_) {
      lockStorage("Storage is unavailable. Changes will not persist.");
      return;
    }

    if (rawV3) {
      try {
        var parsed = JSON.parse(rawV3);
        var valid =
          parsed &&
          parsed.version === 3 &&
          parsed.days &&
          typeof parsed.days === "object" &&
          !Array.isArray(parsed.days) &&
          Object.keys(parsed.days).every(function (key) {
            return parseDate(key) && parsed.days[key] && Array.isArray(parsed.days[key].exercises);
          });

        if (valid) {
          Object.keys(parsed.days).forEach(function (key) {
            days[key] = normalizeDay(parsed.days[key], key, false);
          });
          lastSavedRaw = rawV3;
          setStatus("Saved on this device", "saved");
          return;
        }
        lockStorage("Saved workout data could not be read. The original data was left untouched.");
        return;
      } catch (_) {
        lockStorage("Saved workout data is damaged. The original data was left untouched.");
        return;
      }
    }
    migrateLegacy();
  }

  function migrateLegacy() {
    var raw;
    try {
      raw = localStorage.getItem(LEGACY_KEY);
    } catch (_) {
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
        if (localStorage.getItem(BACKUP_KEY) !== raw) throw new Error("Backup verification failed");
      }
    } catch (_) {
      lockStorage("Migration paused: backup could not be saved. Free device storage and reload.");
      return;
    }

    var legacy;
    try {
      legacy = JSON.parse(raw);
    } catch (_) {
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
    else lockStorage("Migration could not be saved. Your original backup is preserved.");
  }

  function dayHasData(day) {
    return !!(
      day.session.duration ||
      day.session.heartRate ||
      day.session.legacyCalories ||
      normalizeEffort(day.session.effort) ||
      day.exercises.some(function (ex) {
        return (
          normalizeText(ex.name) ||
          ex.setCount ||
          (ex.equipment && !isBodyweight(ex.equipment)) ||
          ex.repsDraft ||
          ex.kgDraft ||
          ex.sets.some(function (set) { return set.reps || set.kg; })
        );
      })
    );
  }

  function saveStore() {
    if (storageLocked) {
      setStatus(storageProblem, "error");
      return false;
    }
    try {
      var storedDays = Object.create(null);
      Object.keys(days).forEach(function (key) {
        if (dayHasData(days[key])) storedDays[key] = days[key];
      });
      var raw = JSON.stringify({ version: 3, days: storedDays });
      if (raw !== lastSavedRaw) {
        var existing = localStorage.getItem(DATA_KEY);
        if (existing !== lastSavedRaw) {
          lockStorage("Another view changed the saved log. Reload to avoid overwriting existing records.");
          return false;
        }
        localStorage.setItem(DATA_KEY, raw);
        lastSavedRaw = raw;
      }
      setStatus("Saved on this device", "saved");
      return true;
    } catch (_) {
      setStatus("Could not save changes. Device storage may be full.", "error");
      return false;
    }
  }

  function getDay(key) {
    if (!days[key]) days[key] = blankDay();
    return days[key];
  }

  function oldWeekDates() {
    var currentMonday = mondayOf(todayKey());
    return Object.keys(days).sort().filter(function (date) {
      return parseDate(date) && date < currentMonday && dayHasData(days[date]);
    });
  }

  function flushOldWeeks() {
    var oldDates = oldWeekDates();
    if (!oldDates.length) return false;
    oldDates.forEach(function (date) { delete days[date]; });
    recordsCache = null;
    weeklyCache = null;
    return saveStore();
  }

  /* ==========================================================================
     4. Permanent Exercise Memory & Autocomplete Search
     ========================================================================== */
  function rememberNames(exercises, promote) {
    var previous = exerciseNames.slice();
    var known = new Map(exerciseNames.map(function (name) { return [nameKey(name), name]; }));

    exercises.forEach(function (exercise) {
      var name = normalizeText(exercise.name);
      var key = nameKey(name);
      if (!name) return;
      if (promote !== false) {
        known.delete(key);
        known.set(key, name);
      } else if (!known.has(key)) {
        known.set(key, name);
      }
    });

    exerciseNames = Array.from(known.values());
    if (JSON.stringify(previous) !== JSON.stringify(exerciseNames)) {
      try {
        localStorage.setItem(NAMES_KEY, JSON.stringify(exerciseNames));
      } catch (_) {
        setStatus("Workout saved, but exercise suggestions could not be saved.", "error");
      }
    }
  }

  function loadNames() {
    try {
      var saved = JSON.parse(localStorage.getItem(NAMES_KEY) || "[]");
      if (!Array.isArray(saved)) return;
      saved.forEach(function (value) {
        var name = normalizeText(value);
        if (name && !exerciseNames.some(function (known) { return nameKey(known) === nameKey(name); })) {
          exerciseNames.push(name);
        }
      });
    } catch (_) {
      setStatus("Exercise suggestions could not be loaded. Existing workouts are safe.", "error");
    }
  }

  var searchCache = new Map();
  function searchText(value) {
    var key = text(value);
    if (searchCache.has(key)) return searchCache.get(key);
    var result = normalizeText(value)
      .toLocaleLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9 ]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (searchCache.size >= 1024) searchCache.clear();
    searchCache.set(key, result);
    return result;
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
      else if (
        queryWords.length &&
        queryWords.every(function (qw) {
          return words.some(function (w) {
            return w.indexOf(qw) === 0 || (qw.length >= 5 && editDistanceAtMostOne(qw, w));
          });
        })
      ) {
        best = Math.min(best, 4);
      }
    });
    return best;
  }

  function qualifiedExercise(value) {
    var q = searchText(value);
    var qualifiers = [
      ["resistance band", "Resistance Band"],
      ["resistance bands", "Resistance Band"],
      ["bodyweight", "Bodyweight"],
      ["body weight", "Bodyweight"],
      ["dumbbell", "Dumbbell"],
      ["dumbbells", "Dumbbell"],
      ["db", "Dumbbell"],
      ["barbell", "Barbell"],
      ["barbells", "Barbell"],
      ["machine", "Machine"],
      ["cable", "Cable"],
      ["kettlebell", "Kettlebell"],
      ["kb", "Kettlebell"]
    ];

    for (var i = 0; i < qualifiers.length; i++) {
      var term = qualifiers[i][0];
      var base = "";
      if (q.indexOf(term + " ") === 0) base = q.slice(term.length + 1);
      else if (q.endsWith(" " + term)) base = q.slice(0, -term.length - 1);
      if (!base) continue;

      var candidates = catalogue.filter(function (c) {
        return (
          searchText(c.canonicalName || c.name) === base ||
          searchText(c.name) === base ||
          c.aliases.some(function (alias) { return searchText(alias) === base; })
        );
      });
      var names = Array.from(new Set(candidates.map(function (c) { return c.canonicalName || c.name; })));
      if (names.length === 1) return { name: names[0], equipmentTypes: [qualifiers[i][1]] };
    }
    return null;
  }

  var canonicalCache = new Map();
  var indexedCatalogue = null;

  function canonicalName(value) {
    if (indexedCatalogue !== catalogue) {
      canonicalCache.clear();
      indexedCatalogue = catalogue;
    }
    var key = normalizeText(value);
    if (canonicalCache.has(key)) return canonicalCache.get(key);

    var q = searchText(key);
    var name = key;
    if (q) {
      var exact = catalogue.find(function (c) { return searchText(c.name) === q; });
      if (exact) {
        name = exact.canonicalName || exact.name;
      } else {
        var canonical = catalogue.find(function (c) { return searchText(c.canonicalName || c.name) === q; });
        if (canonical) {
          name = canonical.canonicalName || canonical.name;
        } else {
          var aliases = catalogue.filter(function (c) {
            return c.aliases.some(function (a) { return searchText(a) === q; });
          });
          var names = Array.from(new Set(aliases.map(function (c) { return c.canonicalName || c.name; })));
          var qualified = qualifiedExercise(key);
          name = names.length === 1 ? names[0] : qualified ? qualified.name : key;
        }
      }
    }

    if (canonicalCache.size >= 1024) canonicalCache.clear();
    canonicalCache.set(key, name);
    return name;
  }

  function catalogueMatches(query) {
    var q = searchText(query);
    if (!q) return [];
    return catalogue
      .map(function (c, i) {
        var score = rankCandidate(c, q);
        var canonicalScore = rankCandidate({ name: c.canonicalName || c.name }, q);
        return {
          candidate: { name: c.canonicalName || c.name, equipmentTypes: c.equipmentTypes, sourceName: c.name },
          score: Math.min(score, canonicalScore + 0.25),
          index: i
        };
      })
      .filter(function (x) { return Number.isFinite(x.score); })
      .sort(function (a, b) { return a.score - b.score || a.index - b.index; });
  }

  function exactCandidate(query) {
    var matches = catalogueMatches(query);
    if (matches.length && matches[0].score === 0) return matches[0].candidate;
    return qualifiedExercise(query) || (matches.length && matches[0].score <= 0.25 ? matches[0].candidate : null);
  }

  function matchesFor(query) {
    var q = searchText(query);
    if (!q) return [];
    var ranked = catalogueMatches(query);
    var seen = new Set();

    var qualified = qualifiedExercise(query);
    if (qualified && !ranked.some(function (x) { return x.score === 0 && nameKey(x.candidate.name) === nameKey(qualified.name); })) {
      ranked.unshift({ candidate: qualified, score: -1, index: -1 });
    }

    exerciseNames.forEach(function (name) {
      if (
        canonicalName(name) !== normalizeText(name) ||
        catalogue.some(function (c) { return nameKey(c.canonicalName || c.name) === nameKey(name); })
      ) {
        return;
      }
      var score = rankCandidate({ name: name }, q);
      if (Number.isFinite(score)) {
        ranked.push({ candidate: { name: name, equipmentTypes: [] }, score: score, index: catalogue.length });
      }
    });

    var recency = new Map();
    exerciseNames.forEach(function (name, i) { recency.set(nameKey(canonicalName(name)), i + 1); });
    function recent(item) { return recency.get(nameKey(item.candidate.name)) || 0; }

    return ranked
      .sort(function (a, b) {
        var exactA = a.score <= 0.25;
        var exactB = b.score <= 0.25;
        if (exactA || exactB) return a.score - b.score || a.index - b.index;
        return Number(recent(b) > 0) - Number(recent(a) > 0) || a.score - b.score || recent(b) - recent(a) || a.index - b.index;
      })
      .filter(function (x) {
        var key = nameKey(x.candidate.name);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 5)
      .map(function (x) { return x.candidate; });
  }

  function applyExerciseChoice(exercise, candidate) {
    exercise.name = candidate.name;
    exercise.equipment = canonicalEquipment(candidate.equipmentTypes[0] || "Bodyweight");
  }

  /* ==========================================================================
     5. Validation, Metrics & Analytics Calculations
     ========================================================================== */
  function completedSets(exercise) {
    var bodyweight = isBodyweight(exercise.equipment);
    return (exercise.sets || [])
      .map(function (set) {
        var reps = numeric(set.reps, false);
        var kg = bodyweight || set.kg === "" ? null : numeric(set.kg, true);
        var weightInvalid = !bodyweight && set.kg !== "" && (kg === null || kg < 0);
        return {
          reps: reps !== null && reps > 0 ? reps : null,
          kg: kg !== null && kg >= 0 ? kg : null,
          weightRecorded: !bodyweight && set.kg !== "" && kg !== null && kg >= 0,
          invalid: weightInvalid
        };
      })
      .filter(function (set) { return set.reps !== null && !set.invalid; });
  }

  function calculateExercise(exercise) {
    var sets = completedSets(exercise);
    var bodyweight = isBodyweight(exercise.equipment);
    var weights = bodyweight ? [] : sets.filter(function (s) { return s.weightRecorded; }).map(function (s) { return s.kg; });
    var volume = null;

    if (!bodyweight && sets.length && weights.length === sets.length) {
      volume = sets.reduce(function (sum, s) { return sum + s.kg * s.reps; }, 0);
    }

    return {
      totalSets: sets.length,
      totalReps: sets.reduce(function (sum, s) { return sum + s.reps; }, 0),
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
        sets.push({
          reps: set.reps,
          kg: set.kg,
          weightRecorded: set.weightRecorded,
          equipment: record.exercise.equipment
        });
      });
    });

    var bw = records.length > 0 && records.every(function (r) { return isBodyweight(r.exercise.equipment); });
    var allExternal = records.length > 0 && records.every(function (r) { return !isBodyweight(r.exercise.equipment); });
    var variations = new Set(records.map(function (r) { return equipmentKey(r.exercise.equipment); }));
    var weights = variations.size > 1
      ? []
      : sets.filter(function (s) { return s.weightRecorded && !isBodyweight(s.equipment); }).map(function (s) { return s.kg; });

    var volume = null;
    if (allExternal && variations.size === 1 && sets.length && sets.every(function (s) { return s.weightRecorded; })) {
      volume = sets.reduce(function (sum, s) { return sum + s.kg * s.reps; }, 0);
    }

    return {
      totalSets: sets.length,
      totalReps: sets.reduce(function (sum, s) { return sum + s.reps; }, 0),
      highestWeight: weights.length ? Math.max.apply(null, weights) : null,
      averageWeight: weights.length ? weights.reduce(function (sum, kg) { return sum + kg; }, 0) / weights.length : null,
      totalVolume: volume,
      bodyweight: bw,
      mixedEquipment: variations.size > 1
    };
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

  function recordsForDates(dates) {
    var today = todayKey();
    var records = [];
    dates.forEach(function (date) {
      if (date > today || !days[date]) return;
      (days[date].exercises || []).forEach(function (exercise) {
        if (validateExercise(exercise)) return;
        var metrics = calculateExercise(exercise);
        if (metrics.totalSets) records.push({ date: date, exercise: exercise, metrics: metrics });
      });
    });
    return records;
  }

  function allWorkoutRecords() {
    if (recordsCache) return recordsCache;
    recordsCache = recordsForDates(Object.keys(days).sort().filter(parseDate));
    return recordsCache;
  }

  function weekRecords() {
    var today = todayKey();
    if (weeklyCache && weeklyCache.today === today) return weeklyCache.records;
    var records = recordsForDates(weekDates());
    weeklyCache = { today: today, records: records };
    return records;
  }

  function validWorkoutDate(key) {
    if (key > todayKey()) return false;
    var source = key >= mondayOf(todayKey()) ? weekRecords() : allWorkoutRecords();
    return source.some(function (record) { return record.date === key; });
  }

  function summaryGroups(records) {
    var groups = {};
    records.forEach(function (record) {
      var canonical = canonicalName(record.exercise.name);
      var key = JSON.stringify([nameKey(canonical), equipmentKey(record.exercise.equipment)]);
      if (!groups[key]) groups[key] = { name: canonical, equipment: record.exercise.equipment, entries: [] };
      groups[key].entries.push(record);
    });

    return Object.keys(groups)
      .map(function (key) {
        var group = groups[key];
        group.metrics = calculateRecords(group.entries);
        return group;
      })
      .sort(function (a, b) { return a.name.localeCompare(b.name); });
  }

  // Weekly summary uses averages for duration, calories, and heart rate
  function summaryModel(customDates) {
    var dates = customDates || weekDates().filter(function (d) { return d <= todayKey(); });
    var records = customDates ? recordsForDates(dates) : weekRecords();
    var groups = summaryGroups(records);
    var metrics = calculateRecords(records);

    var workoutDays = new Set(records.map(function (r) { return r.date; }));
    var stats = [
      ["Workout days", workoutDays.size],
      ["Exercises", new Set(records.map(function (r) { return nameKey(canonicalName(r.exercise.name)); })).size],
      ["Sets", metrics.totalSets],
      ["Reps", metrics.totalReps]
    ];

    var sessions = dates.filter(function (d) { return days[d]; }).map(function (d) { return days[d].session; });
    var durations = sessions.map(function (s) { return numeric(s.duration, false); }).filter(function (v) { return v !== null; });
    var calories = sessions.map(function (s) { return numeric(s.legacyCalories, false); }).filter(function (v) { return v !== null; });
    var rates = sessions.map(function (s) { return numeric(s.heartRate, false); }).filter(function (v) { return v !== null && v > 0; });

    var avgDuration = averageRounded(durations);
    var avgCalories = averageRounded(calories);
    var avgBpm = averageRounded(rates);

    if (avgDuration !== null) stats.push(["Avg. min", avgDuration]);
    if (avgCalories !== null) stats.push(["Avg. kcal", avgCalories]);
    if (avgBpm !== null) stats.push(["Avg. BPM", avgBpm]);

    var start = dates[0] || mondayOf(todayKey());
    var end = dates[dates.length - 1] || todayKey();
    return {
      period: formatDate(start, { day: "numeric", month: "short" }) + " – " + formatDate(end, { day: "numeric", month: "short" }),
      anchorDate: start,
      loggedDates: workoutDays,
      stats: stats,
      averages: { duration: avgDuration, calories: avgCalories, heartRate: avgBpm },
      groups: groups
    };
  }

  /* ==========================================================================
     6. DOM Helpers, Undo & Daily UI Rendering
     ========================================================================== */
  function element(tag, className, content) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  }

  function icon(name) {
    var paths = {
      share: '<path d="M12 15V3m-4 4 4-4 4 4M6 11H4v10h16V11h-2"/>',
      sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l-2-2"/>',
      moon: '<path d="M21 13a9 9 0 1 1-10-10 7 7 0 0 0 10 10Z"/>'
    };
    return '<svg aria-hidden="true" viewBox="0 0 24 24">' + paths[name] + "</svg>";
  }

  function updateTheme() {
    var saved = document.documentElement.dataset.theme;
    var dark = saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    var btn = $("#theme-toggle");
    if (btn) {
      btn.innerHTML = icon(dark ? "sun" : "moon");
      btn.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
    }
    return dark;
  }

  function field(title, control, spoken) {
    var label = element("label", "field");
    label.append(element("span", "field-label", title), control);
    if (spoken) control.setAttribute("aria-label", spoken);
    return label;
  }

  function input(value, mode, placeholder) {
    var node = element("input");
    node.type = "text";
    node.inputMode = mode;
    node.enterKeyHint = "next";
    node.value = value;
    node.placeholder = placeholder || "—";
    return node;
  }

  function options(select, values, selected) {
    if (Array.from(select.options).map(function (o) { return o.value; }).join("\u0000") === values.join("\u0000")) {
      select.value = selected;
      return;
    }
    select.replaceChildren();
    values.forEach(function (value) {
      var option = element("option", null, value);
      option.value = value;
      select.append(option);
    });
    select.value = selected;
  }

  function equipmentOptions(exercise, select) {
    var values = EQUIPMENT_TYPES.concat(exercise.equipment ? [exercise.equipment] : []);
    values = values.filter(function (x, i, a) { return a.indexOf(x) === i; });
    options(select, values, exercise.equipment);
  }

  var analyticsTimer = 0;
  function refreshAnalytics() {
    clearTimeout(analyticsTimer);
    analyticsTimer = 0;
    renderWeek();
    renderChart();
    if ($("#summary-dialog") && $("#summary-dialog").open) renderSummary(summaryMode);
  }

  function commit() {
    recordsCache = null;
    weeklyCache = null;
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
    return exercise.sets.some(function (s) {
      return s.reps !== exercise.sets[0].reps || s.kg !== exercise.sets[0].kg;
    });
  }

  function isBlankExercise(exercise) {
    return (
      !normalizeText(exercise.name) &&
      !exercise.setCount &&
      !exercise.repsDraft &&
      !exercise.kgDraft &&
      isBodyweight(exercise.equipment) &&
      !exercise.sets.some(function (set) { return set.reps || set.kg; })
    );
  }

  function removeExercise(date, index) {
    var day = getDay(date);
    var entry = day.exercises[index];
    if (!entry) return null;
    var record = { date: date, entry: entry, index: index, placeholderId: null };
    day.exercises.splice(index, 1);
    if (!day.exercises.length) {
      var placeholder = blankExercise();
      day.exercises.push(placeholder);
      record.placeholderId = placeholder.id;
    }
    return record;
  }

  function restoreExercises(records) {
    records.slice().reverse().forEach(function (record) {
      var day = getDay(record.date);
      if (record.placeholderId) {
        day.exercises = day.exercises.filter(function (ex) {
          return ex.id !== record.placeholderId || !isBlankExercise(ex);
        });
      }
      if (!day.exercises.some(function (ex) { return ex.id === record.entry.id; })) {
        day.exercises.splice(Math.min(record.index, day.exercises.length), 0, record.entry);
      }
    });
  }

  var pendingDeletes = [];
  var undoTimer = 0;
  var undoRemaining = 5000;
  var undoStarted = 0;
  var undoPauses = new Set();

  function dismissUndo() {
    clearTimeout(undoTimer);
    undoTimer = 0;
    pendingDeletes = [];
    undoPauses.clear();
    $("#undo-toast").hidden = true;
  }

  function resumeUndo() {
    if (!pendingDeletes.length || undoPauses.size) return;
    undoStarted = performance.now();
    $("#undo-progress").style.animationPlayState = "running";
    undoTimer = setTimeout(dismissUndo, Math.max(0, undoRemaining));
  }

  function pauseUndo(reason) {
    if (!pendingDeletes.length) return;
    if (!undoPauses.size && undoTimer) {
      clearTimeout(undoTimer);
      undoTimer = 0;
      undoRemaining = Math.max(0, undoRemaining - (performance.now() - undoStarted));
    }
    undoPauses.add(reason);
    $("#undo-progress").style.animationPlayState = "paused";
  }

  function unpauseUndo(reason) {
    if (!undoPauses.delete(reason)) return;
    if (!undoPauses.size) resumeUndo();
  }

  function showUndo(record) {
    clearTimeout(undoTimer);
    undoTimer = 0;
    pendingDeletes.push(record);
    undoRemaining = 5000;

    var toast = $("#undo-toast");
    var bar = $("#undo-progress");
    var message = pendingDeletes.length === 1
      ? (record.entry.name || "Exercise") + " deleted"
      : pendingDeletes.length + " exercises deleted";

    $("#undo-message").textContent = message;
    $("#undo-announcement").textContent = message + ". Undo available.";
    toast.hidden = false;

    bar.style.animation = "none";
    void bar.offsetWidth;
    bar.style.animation = "";
    bar.style.animationPlayState = undoPauses.size ? "paused" : "running";
    resumeUndo();
  }

  function undoDelete() {
    if (!pendingDeletes.length) return;
    var restored = pendingDeletes.length;
    restoreExercises(pendingDeletes);
    dismissUndo();
    commit();
    renderDay();
    $("#undo-announcement").textContent = restored === 1 ? "Exercise restored." : restored + " exercises restored.";
    $("#add-exercise").focus({ preventScroll: true });
  }

  function attachSuggestions(control, menu, exercise, equipment, kg) {
    var candidates = [];
    var active = -1;
    var edited = false;

    function close() {
      menu.hidden = true;
      control.setAttribute("aria-expanded", "false");
      control.removeAttribute("aria-activedescendant");
      active = -1;
    }

    function highlight(i) {
      active = i;
      Array.from(menu.children).forEach(function (n, j) { n.setAttribute("aria-selected", String(j === i)); });
      if (i >= 0) {
        control.setAttribute("aria-activedescendant", menu.children[i].id);
        var item = menu.children[i];
        if (item.offsetTop < menu.scrollTop) menu.scrollTop = item.offsetTop;
        else if (item.offsetTop + item.offsetHeight > menu.scrollTop + menu.clientHeight) {
          menu.scrollTop = item.offsetTop + item.offsetHeight - menu.clientHeight;
        }
      } else {
        control.removeAttribute("aria-activedescendant");
      }
    }

    function choose(candidate) {
      applyExerciseChoice(exercise, candidate);
      control.value = exercise.name;
      edited = false;
      equipmentOptions(exercise, equipment);
      kg.disabled = isBodyweight(exercise.equipment);
      rememberNames([exercise]);
      close();
      commit();
      control.dispatchEvent(new Event("exercise-selected"));
    }

    function show() {
      var mobile = matchMedia("(pointer:coarse) and (max-width:760px)").matches;
      candidates = matchesFor(control.value).slice(0, mobile ? 3 : 5);
      menu.replaceChildren();

      candidates.forEach(function (c, i) {
        var li = element("li", null, c.name);
        if (c.equipmentTypes.length) li.append(element("small", "suggestion-equipment", c.equipmentTypes[0]));
        li.id = menu.id + "-" + i;
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", "false");

        var selected = false;
        function selectOption(e) {
          if (e.cancelable) e.preventDefault();
          if (selected) return;
          selected = true;
          choose(c);
          if (document.activeElement !== control) {
            control.focus({ preventScroll: true });
            close();
          }
        }

        li.addEventListener("pointerdown", function (e) {
          if (e.button !== 0 || e.isPrimary === false) return;
          if (e.cancelable) e.preventDefault();
          if (e.pointerType === "touch" && mobile) selectOption(e);
        });
        li.addEventListener("touchstart", function (e) {
          if (e.touches.length === 1 && mobile) selectOption(e);
        }, { passive: false });
        li.addEventListener("mousedown", function (e) {
          if (e.button === 0 && e.cancelable) e.preventDefault();
        });
        li.addEventListener("click", selectOption);
        menu.append(li);
      });

      active = -1;
      menu.hidden = !candidates.length;
      control.setAttribute("aria-expanded", String(!menu.hidden));
      control.removeAttribute("aria-activedescendant");
    }

    control.addEventListener("input", function () {
      edited = true;
      exercise.name = control.value;
      if (!normalizeText(control.value)) {
        exercise.equipment = "Bodyweight";
        equipmentOptions(exercise, equipment);
        kg.disabled = true;
      }
      commit();
      show();
    });
    control.addEventListener("refresh-suggestions", function () { if (document.activeElement === control) show(); });
    control.addEventListener("focus", show);
    control.addEventListener("blur", function () {
      close();
      if (!edited) return;
      var candidate = exactCandidate(control.value);
      if (candidate) { choose(candidate); return; }
      exercise.name = normalizeText(control.value);
      control.value = exercise.name;
      edited = false;
      rememberNames([exercise]);
      commit();
    });
    control.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { close(); return; }
      if (!candidates.length || menu.hidden) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        highlight(e.key === "ArrowDown" ? (active + 1) % candidates.length : (active <= 0 ? candidates.length - 1 : active - 1));
      } else if (e.key === "Enter" && active >= 0) {
        e.preventDefault();
        choose(candidates[active]);
      }
    });
  }

  function renderRow(exercise, index, day) {
    var row = element("section", "exercise-row");
    row.setAttribute("aria-label", "Exercise " + (index + 1));

    var nameRow = element("div", "exercise-name-row");
    var nameWrap = element("div", "exercise-name-field");
    var name = input(canonicalName(exercise.name), "text", "Exercise name");
    name.className = "exercise-name";
    name.autocomplete = "off";
    name.setAttribute("aria-label", "Exercise " + (index + 1) + " name");
    name.setAttribute("role", "combobox");
    name.setAttribute("aria-autocomplete", "list");
    name.setAttribute("aria-expanded", "false");

    var menu = element("ul", "suggestions");
    menu.id = "exercise-suggestions-" + index;
    menu.hidden = true;
    menu.setAttribute("role", "listbox");
    menu.setAttribute("aria-label", "Exercise suggestions");
    name.setAttribute("aria-controls", menu.id);
    nameWrap.append(name, menu);

    var remove = element("button", "icon-button", "✕");
    remove.type = "button";
    remove.setAttribute("aria-label", "Remove exercise " + (index + 1));
    remove.addEventListener("click", function () {
      if (day.exercises.length === 1 && isBlankExercise(exercise)) return;
      var record = removeExercise(selectedDate, index);
      if (!record) return;
      commit();
      renderDay();
      showUndo(record);
      $("#add-exercise").focus({ preventScroll: true });
    });

    nameRow.append(nameWrap, remove);
    row.append(nameRow);

    var fields = element("div", "exercise-fields");
    var mixed = varying(exercise);
    var reps = input(mixed ? "Varies" : commonValue(exercise, "reps"), "numeric");
    var sets = input(exercise.setCount, "numeric");
    var equipment = element("select");
    equipmentOptions(exercise, equipment);
    var kg = input(mixed ? "Varies" : commonValue(exercise, "kg"), "decimal");
    kg.disabled = isBodyweight(exercise.equipment);

    if (mixed) {
      reps.readOnly = true;
      sets.readOnly = true;
      kg.readOnly = true;
      equipment.disabled = true;
      name.readOnly = true;
    } else {
      exercise.perSet = false;
      attachSuggestions(name, menu, exercise, equipment, kg);
      reps.addEventListener("input", function () {
        exercise.repsDraft = reps.value;
        exercise.sets.forEach(function (s) { s.reps = reps.value; });
        commit();
      });
      sets.addEventListener("input", function () {
        exercise.repsDraft = reps.value;
        exercise.kgDraft = kg.value;
        resizeSets(exercise, sets.value);
        commit();
      });
      kg.addEventListener("input", function () {
        exercise.kgDraft = kg.value;
        exercise.sets.forEach(function (s) { s.kg = kg.value; });
        commit();
      });
      equipment.addEventListener("change", function () {
        exercise.equipment = equipment.value;
        kg.disabled = isBodyweight(equipment.value);
        commit();
      });
    }

    fields.append(
      field("Reps", reps, "Reps per set, exercise " + (index + 1)),
      field("Sets", sets, "Sets, exercise " + (index + 1)),
      field("Equipment", equipment, "Equipment, exercise " + (index + 1)),
      field("kg", kg, "Weight in kilograms, exercise " + (index + 1))
    );
    row.append(fields);

    if (!mixed) {
      var error = element("p", "row-error");
      error.id = "exercise-error-" + index;
      error.hidden = true;
      error.setAttribute("aria-live", "polite");
      row.append(error);

      var touched = new Set();
      var controls = [name, reps, sets, equipment, kg];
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
          if (bad) {
            control.setAttribute("aria-describedby", error.id);
            visible.push(messages[i]);
          } else {
            control.removeAttribute("aria-describedby");
          }
        });
        error.textContent = visible.join(" ");
        error.hidden = !visible.length;
      }

      controls.forEach(function (control) {
        control.addEventListener("blur", function () { if (!isBlankExercise(exercise)) touched.add(control); checkFields(); });
        control.addEventListener("input", checkFields);
        control.addEventListener("change", checkFields);
      });
      name.addEventListener("exercise-selected", checkFields);
      checkFields();
    }
    return row;
  }

  function renderWeek() {
    var strip = $("#week-days");
    if (!strip) return;
    var dates = weekDates();
    if (strip.dataset.week !== dates[0]) {
      strip.replaceChildren();
      strip.dataset.week = dates[0];
    }

    dates.forEach(function (date, i) {
      var logged = validWorkoutDate(date);
      var selected = date === selectedDate;
      var button = strip.children[i];
      if (!button) {
        button = element("button", "week-day");
        button.type = "button";
        button.append(element("span", "day-short", DAY_SHORT[i]), element("span", "day-med", DAY_MED[i]));
        button.addEventListener("click", function () { selectedDate = date; renderDay(); });
        strip.append(button);
      }
      button.disabled = date > todayKey();
      button.classList.toggle("is-logged", logged);
      button.classList.toggle("is-selected", selected);
      button.setAttribute("aria-pressed", String(selected));
      button.setAttribute(
        "aria-label",
        formatDate(date, { weekday: "long", day: "numeric", month: "long" }) +
        (logged ? ", workout logged" : date > todayKey() ? ", upcoming" : ", no workout logged")
      );
    });
  }

  function updateEffortTooltip(show) {
    var slider = $("#session-effort");
    var tip = $("#session-effort-tooltip");
    if (!slider || !tip) return;
    if (!show) { tip.hidden = true; return; }
    var val = Number(slider.value) || 3;
    var pct = ((val - 1) / 4) * 100;
    tip.textContent = effortLabel(String(val));
    tip.style.left = "calc(" + pct + "% + " + (10 - pct * 0.2) + "px)";
    tip.hidden = false;
  }

  function renderEffort() {
    var value = normalizeEffort(getDay(selectedDate).session.effort);
    var slider = $("#session-effort");
    slider.value = value || "3";
    slider.dataset.empty = String(!value);
    slider.setAttribute("aria-valuetext", value ? effortLabel(value) : "Not recorded; adjust to record");
    $("#session-effort-value").textContent = effortLabel(value);
    $("#session-effort-clear").hidden = !value;
  }

  function saveEffort(value) {
    var day = getDay(selectedDate);
    var next = normalizeEffort(value);
    if (normalizeEffort(day.session.effort) === next) return;
    day.session.effort = next;
    triggerHaptic(10);
    renderEffort();
    commit();
  }

  function renderDay() {
    if (!weekDates().includes(selectedDate) || selectedDate > todayKey()) selectedDate = todayKey();
    $("#workout-date").textContent = formatDate(selectedDate, { weekday: "long", day: "numeric", month: "short" });

    var day = getDay(selectedDate);
    if (!day.exercises.length) day.exercises.push(blankExercise());

    var list = $("#exercise-list");
    list.replaceChildren();
    day.exercises.forEach(function (ex, i) { list.append(renderRow(ex, i, day)); });

    $("#duration").value = day.session.duration;
    $("#calories").value = day.session.legacyCalories;
    $("#heart-rate").value = day.session.heartRate;
    ["#duration", "#calories", "#heart-rate"].forEach(function (selector) {
      var c = $(selector);
      c.setAttribute("aria-invalid", String(c.value !== "" && numeric(c.value, false) === null));
    });

    renderEffort();
    refreshAnalytics();
  }

  /* ==========================================================================
     7. Weekly Progress Charts & Summary Modal
     ========================================================================== */
  function chartSeries(records, metric, dates) {
    var labels = metric === "weight"
      ? Array.from(new Set(records.filter(function (r) { return r.metrics.highestWeight !== null; }).map(function (r) { return canonicalEquipment(r.exercise.equipment); }))).sort()
      : ["Total"];

    return labels.map(function (label) {
      var filtered = metric === "weight"
        ? records.filter(function (r) { return equipmentKey(r.exercise.equipment) === equipmentKey(label); })
        : records;
      return {
        label: label,
        points: dates.map(function (date) {
          var group = filtered.filter(function (r) { return r.date === date; });
          if (!group.length) return { date: date, value: null };
          var m = calculateRecords(group);
          return {
            date: date,
            value: metric === "weight" ? m.highestWeight : metric === "sets" ? m.totalSets : m.totalReps
          };
        })
      };
    });
  }

  function chartPanels(records, dates) {
    return [
      { metric: "weight", label: "Highest weight (kg)", series: chartSeries(records, "weight", dates) },
      { metric: "reps", label: "Total reps", series: chartSeries(records, "reps", dates) },
      { metric: "sets", label: "Total sets", series: chartSeries(records, "sets", dates) }
    ];
  }

  function chartModel() {
    var records = weekRecords();
    var names = [];
    records.forEach(function (r) {
      var name = canonicalName(r.exercise.name);
      if (!names.some(function (n) { return nameKey(n) === nameKey(name); })) names.push(name);
    });

    if (!names.includes(selectedExercise)) {
      selectedExercise = names.find(function (n) { return nameKey(n) === nameKey(canonicalName(selectedExercise)); }) || names[0] || "";
    }

    var select = $("#chart-exercise");
    options(select, names.length ? names : ["No exercises logged"], selectedExercise || "No exercises logged");
    select.disabled = !names.length;

    var filtered = records.filter(function (r) { return nameKey(canonicalName(r.exercise.name)) === nameKey(selectedExercise); });
    var dates = weekDates();
    return { name: selectedExercise, dates: dates, panels: chartPanels(filtered, dates) };
  }

  function panelPoints(panel) {
    return panel.series.flatMap(function (s) { return s.points.filter(function (p) { return p.value !== null; }); });
  }

  function chartPoints(model) {
    return model.panels.flatMap(panelPoints);
  }

  function panelScale(panel) {
    var values = panelPoints(panel).map(function (p) { return p.value; });
    return Math.max(1, Math.ceil(Math.max(0, ...values) / 2)) * 2;
  }

  function seriesColor(index) { return ["--accent", "--chart-2", "--chart-3", "--chart-4", "--chart-5"][index % 5]; }
  function seriesDash(index) { return ["", "7 3", "3 3", "10 3 2 3", "2 4"][index % 5]; }
  function panelColor(panel, index) { return panel.metric === "reps" ? "--chart-2" : panel.metric === "sets" ? "--chart-3" : seriesColor(index); }

  function svgElement(tag, attrs, content) {
    var node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    if (content !== undefined) node.textContent = content;
    return node;
  }

  function chartDayDetails(model, date) {
    var index = model.dates.indexOf(date);
    if (index < 0) return "";
    var parts = [];
    model.panels.forEach(function (panel) {
      panel.series.forEach(function (series) {
        var point = series.points[index];
        if (!point || point.value === null) return;
        var value = formatNumber(point.value);
        parts.push(panel.metric === "weight" ? series.label + " " + value + " kg" : value + (panel.metric === "reps" ? " reps" : " sets"));
      });
    });
    return parts.length ? formatDate(date, { weekday: "short", day: "numeric", month: "short" }) + " · " + parts.join(" · ") : "";
  }

  var lastChartKey = "";
  function renderChart() {
    var model = chartModel();
    var key = JSON.stringify(model);
    if (key === lastChartKey) return;
    lastChartKey = key;

    var area = $("#chart-area");
    var note = $("#chart-note");
    var legend = $("#chart-legend");
    area.replaceChildren();
    legend.replaceChildren();
    note.textContent = "";
    note.dataset.selected = "false";

    if (!chartPoints(model).length) {
      area.append(element("p", "empty", "Log an exercise to see progress."));
      return;
    }

    var width = 320, panelHeight = 90, left = 35, right = 306;
    var svg = svgElement("svg", {
      viewBox: "0 0 " + width + " " + (panelHeight * 3 + 24),
      class: "chart",
      role: "group",
      "aria-label": "Weekly progress for " + model.name
    });
    function x(i) { return left + (right - left) * i / 6; }

    model.panels.forEach(function (panel, k) {
      var offset = k * panelHeight, yTop = offset + 35, yBottom = offset + 77, max = panelScale(panel), points = panelPoints(panel);
      function y(v) { return yBottom - (yBottom - yTop) * v / max; }

      svg.append(svgElement("text", { x: 3, y: offset + 13, class: "panel-title" }, panel.label));
      if (!points.length) {
        svg.append(svgElement("text", { x: 170, y: offset + 49, "text-anchor": "middle" }, "Not recorded"));
        return;
      }

      for (var j = 0; j <= 2; j++) {
        var value = max * j / 2, yy = y(value);
        svg.append(
          svgElement("line", { x1: left, x2: right, y1: yy, y2: yy, class: "grid" }),
          svgElement("text", { x: left - 5, y: yy + 3, "text-anchor": "end" }, formatNumber(value))
        );
      }

      model.dates.forEach(function (_, i) {
        svg.append(svgElement("line", { x1: x(i), x2: x(i), y1: yTop, y2: yBottom, class: "day-guide" }));
      });

      panel.series.forEach(function (series, index) {
        var color = "var(" + panelColor(panel, index) + ")";
        var dash = panel.metric === "weight" ? seriesDash(index) : "";
        var coords = series.points.map(function (p, i) {
          return p.value === null ? null : { x: x(i), y: y(p.value), value: p.value, date: p.date };
        }).filter(Boolean);

        if (coords.length > 1) {
          svg.append(svgElement("polyline", {
            points: coords.map(function (p) { return p.x + "," + p.y; }).join(" "),
            class: "series",
            stroke: color,
            "stroke-dasharray": dash
          }));
        }

        coords.forEach(function (point) {
          var circle = svgElement("circle", { cx: point.x, cy: point.y, r: 3.4, class: "point", fill: color });
          circle.append(svgElement("title", {}, formatDate(point.date, { weekday: "short" }) + " " + formatNumber(point.value)));
          svg.append(circle);
          if (panel.series.length === 1) {
            svg.append(svgElement("text", { x: point.x, y: point.y - 7, "text-anchor": "middle", class: "point-value" }, formatNumber(point.value)));
          }
        });

        if (panel.metric === "weight") {
          var item = element("span", "legend-item");
          var sample = svgElement("svg", { viewBox: "0 0 22 10", "aria-hidden": "true" });
          sample.append(svgElement("line", { x1: 0, x2: 22, y1: 5, y2: 5, stroke: color, "stroke-width": 2.5, "stroke-dasharray": dash }));
          item.append(sample, element("span", null, series.label));
          legend.append(item);
        }
      });
    });

    model.dates.forEach(function (date, i) {
      svg.append(svgElement("text", { x: x(i), y: panelHeight * 3 + 9, "text-anchor": "middle" }, DAY_MED[i]));
    });

    var hits = [];
    model.dates.forEach(function (date, i) {
      var details = chartDayDetails(model, date);
      if (!details) return;
      var column = (right - left) / 6;
      var hit = svgElement("rect", {
        x: Math.max(0, x(i) - column / 2),
        y: 19,
        width: Math.min(width, x(i) + column / 2) - Math.max(0, x(i) - column / 2),
        height: panelHeight * 3 - 6,
        rx: 4,
        class: "day-hit",
        tabindex: 0,
        role: "button",
        "aria-label": details,
        "aria-pressed": "false"
      });
      function activate() {
        var selected = hit.getAttribute("aria-pressed") === "true";
        hits.forEach(function (item) { item.setAttribute("aria-pressed", "false"); });
        if (selected) { note.textContent = ""; note.dataset.selected = "false"; return; }
        hit.setAttribute("aria-pressed", "true");
        note.textContent = details;
        note.dataset.selected = "true";
      }
      hit.addEventListener("click", activate);
      hit.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(); } });
      hits.push(hit);
      svg.append(hit);
    });

    area.append(svg);
    var loggedDates = new Set(chartPoints(model).map(function (p) { return p.date; }));
    if (loggedDates.size === 1) note.textContent = "1 logged day";
  }

  function renderSummary(mode) {
    summaryMode = mode || "current";
    var isPrevious = summaryMode === "previous";
    var banner = $("#summary-reset-banner");
    if (banner) banner.hidden = !isPrevious;

    var m = isPrevious ? summaryModel(oldWeekDates()) : summaryModel();
    $("#summary-title").textContent = isPrevious ? "Last week's summary" : "Weekly summary";
    $("#summary-period").textContent = m.period;

    var stats = $("#summary-stats");
    stats.replaceChildren();
    m.stats.forEach(function (stat) {
      var box = element("div", "stat");
      box.append(element("strong", null, formatNumber(stat[1])), element("span", null, stat[0]));
      stats.append(box);
    });

    var list = $("#summary-exercises");
    list.replaceChildren();
    if (!m.groups.length) list.append(element("p", "empty", "No exercises logged."));

    m.groups.forEach(function (g) {
      var dayCount = new Set(g.entries.map(function (r) { return r.date; })).size;
      var row = element("div", "summary-row");
      row.append(
        element("strong", null, g.name),
        element("small", null, g.equipment + " · " + dayCount + " logged day" + (dayCount === 1 ? "" : "s"))
      );
      var values = element("div", "summary-values");
      [["Sets", g.metrics.totalSets], ["Reps", g.metrics.totalReps], ["Max kg", g.metrics.highestWeight === null ? "—" : formatNumber(g.metrics.highestWeight)]].forEach(function (pair) {
        var item = element("div", "summary-value");
        item.append(element("strong", null, String(pair[1])), element("span", null, pair[0]));
        values.append(item);
      });
      row.append(values);
      list.append(row);
    });
  }

  /* ==========================================================================
     8. PNG Exports (Daily Dashboard Card, Weekly Summary Card & Chart)
     ========================================================================== */
  function exportCanvas(canvas, filename) {
    canvas.toBlob(async function (blob) {
      if (!blob) return;
      var file = new File([blob], filename, { type: "image/png" });
      try {
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file] });
          return;
        }
      } catch (e) {
        if (e.name === "AbortError") return;
      }
      var url = URL.createObjectURL(blob);
      var a = element("a");
      a.href = url;
      a.download = filename;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }, "image/png");
  }

  function drawRoundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawWeekdayPills(ctx, dates, activeFn, loggedFn, y, padX, width, colors) {
    var gap = 12;
    var pillW = (width - padX * 2 - gap * 6) / 7;
    var pillH = 44;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    dates.forEach(function (d, i) {
      var x = padX + i * (pillW + gap);
      var isActive = activeFn(d);
      var isLogged = loggedFn(d);

      drawRoundRect(ctx, x, y, pillW, pillH, 10);
      if (isActive) {
        ctx.fillStyle = colors.ink;
        ctx.fill();
        ctx.fillStyle = colors.bg;
      } else {
        ctx.strokeStyle = isLogged ? colors.muted : colors.lineStrong;
        ctx.lineWidth = isLogged ? 2.5 : 1.5;
        ctx.stroke();
        ctx.fillStyle = isLogged ? colors.ink : colors.muted;
      }
      ctx.font = (isActive ? "700" : "500") + " 20px system-ui, -apple-system, sans-serif";
      ctx.fillText(DAY_MED[i], x + pillW / 2, y + pillH / 2 + 1);
    });
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
  }

  function themeColors() {
    var css = getComputedStyle(document.documentElement);
    return {
      bg: css.getPropertyValue("--bg").trim() || "#111318",
      cardBg: css.getPropertyValue("--field").trim() || "#222630",
      ink: css.getPropertyValue("--ink").trim() || "#eff0f3",
      muted: css.getPropertyValue("--muted").trim() || "#a2a7b2",
      line: css.getPropertyValue("--line").trim() || "#2b303a",
      lineStrong: css.getPropertyValue("--line-strong").trim() || "#424956"
    };
  }

  // Daily Dashboard PNG (with top-right Effort pill & rectangular weekday strip)
  function shareDailyCard(date, day) {
    var validExercises = day.exercises.filter(function (ex) { return !validateExercise(ex); });
    var rowHeight = 68, padX = 48, width = 900, tableTop = 148;
    var tableHeight = 44 + Math.max(1, validExercises.length) * rowHeight;
    var cardsTop = tableTop + tableHeight + 36, cardHeight = 148;
    var weekTop = cardsTop + cardHeight + 44, height = weekTop + 88;

    var canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    var ctx = canvas.getContext("2d");
    var c = themeColors();

    ctx.fillStyle = c.bg;
    ctx.fillRect(0, 0, width, height);

    // Date Header
    ctx.fillStyle = c.ink;
    ctx.font = "700 46px system-ui, -apple-system, sans-serif";
    ctx.fillText(formatDate(date, { weekday: "long", day: "numeric", month: "short" }), padX, 88, width - padX * 2 - 200);

    // Optional Top-Right Session Effort Pill
    var effort = normalizeEffort(day.session.effort);
    if (effort) {
      var badgeText = effortLabel(effort).toUpperCase();
      ctx.font = "700 18px system-ui, -apple-system, sans-serif";
      var badgeW = ctx.measureText(badgeText).width + 36;
      var badgeX = width - padX - badgeW;
      ctx.fillStyle = c.cardBg;
      drawRoundRect(ctx, badgeX, 52, badgeW, 42, 21);
      ctx.fill();
      ctx.strokeStyle = c.lineStrong;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = c.ink;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(badgeText, badgeX + badgeW / 2, 74);
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
    }

    // Table Columns
    var colExercise = padX, colReps = 420, colEquip = 540, colKg = 730;
    ctx.fillStyle = c.muted;
    ctx.font = "600 18px system-ui, -apple-system, sans-serif";
    ctx.fillText("EXERCISE", colExercise, tableTop);
    ctx.fillText("REPS-SETS", colReps, tableTop);
    ctx.fillText("EQUIPMENT", colEquip, tableTop);
    ctx.fillText("KG", colKg, tableTop);

    ctx.strokeStyle = c.line;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(padX, tableTop + 18);
    ctx.lineTo(width - padX, tableTop + 18);
    ctx.stroke();

    ctx.font = "500 24px system-ui, -apple-system, sans-serif";
    if (!validExercises.length) {
      ctx.fillStyle = c.muted;
      ctx.fillText("No exercises logged", colExercise, tableTop + 62);
    } else {
      validExercises.forEach(function (ex, i) {
        var y = tableTop + 60 + i * rowHeight;
        var m = calculateExercise(ex);
        var uniformReps = !varying(ex) && ex.sets.length ? ex.sets[0].reps : null;
        var repsSets = uniformReps ? uniformReps + "-" + m.totalSets : m.totalReps + " (" + m.totalSets + ")";
        var kgText = m.bodyweight || m.highestWeight === null ? "—" : formatNumber(m.highestWeight) + " kg";

        ctx.fillStyle = c.ink;
        ctx.fillText(canonicalName(ex.name).toUpperCase(), colExercise, y, colReps - colExercise - 20);
        ctx.fillText(repsSets, colReps, y, colEquip - colReps - 16);
        ctx.fillText(ex.equipment, colEquip, y, colKg - colEquip - 16);
        ctx.fillText(kgText, colKg, y, width - padX - colKg);

        ctx.strokeStyle = c.line;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padX, y + 24);
        ctx.lineTo(width - padX, y + 24);
        ctx.stroke();
      });
    }

    // 3 Stat Cards
    var cardGap = 20, cardWidth = (width - padX * 2 - cardGap * 2) / 3;
    var stats = [
      { value: numeric(day.session.duration, false) !== null ? day.session.duration : "—", label: "min · Duration" },
      { value: numeric(day.session.legacyCalories, false) !== null ? day.session.legacyCalories : "—", label: "kcal · Calories" },
      { value: numeric(day.session.heartRate, false) > 0 ? day.session.heartRate : "—", label: "bpm · Avg heart rate" }
    ];

    stats.forEach(function (stat, i) {
      var cx = padX + i * (cardWidth + cardGap);
      ctx.fillStyle = c.cardBg;
      drawRoundRect(ctx, cx, cardsTop, cardWidth, cardHeight, 20);
      ctx.fill();

      ctx.textAlign = "center";
      ctx.fillStyle = c.ink;
      ctx.font = "700 44px system-ui, -apple-system, sans-serif";
      ctx.fillText(String(stat.value), cx + cardWidth / 2, cardsTop + 72, cardWidth - 24);

      ctx.fillStyle = c.muted;
      ctx.font = "500 20px system-ui, -apple-system, sans-serif";
      ctx.fillText(stat.label, cx + cardWidth / 2, cardsTop + 112, cardWidth - 24);
    });

    drawWeekdayPills(ctx, weekDates(date), function (d) { return d === date; }, validWorkoutDate, weekTop, padX, width, c);
    exportCanvas(canvas, "workout-" + date + ".png");
  }

  // Dashboard Weekly Summary PNG (4 top cards + exercise table + 3 average cards + streak)
  function shareWeeklyCard(mode) {
    var isPrevious = mode === "previous";
    var m = isPrevious ? summaryModel(oldWeekDates()) : summaryModel();
    var padX = 48, width = 900, rowHeight = 64;
    var topCardsY = 128, topCardH = 126;
    var tableTop = topCardsY + topCardH + 54;
    var tableHeight = 40 + Math.max(1, m.groups.length) * rowHeight;
    var avgCardsY = tableTop + tableHeight + 36, avgCardH = 136;
    var weekTop = avgCardsY + avgCardH + 40;
    var height = weekTop + 84;

    var canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    var ctx = canvas.getContext("2d");
    var c = themeColors();

    ctx.fillStyle = c.bg;
    ctx.fillRect(0, 0, width, height);

    // Header + Date Range Pill
    ctx.fillStyle = c.ink;
    ctx.font = "700 44px system-ui, -apple-system, sans-serif";
    ctx.fillText(isPrevious ? "Last Week Summary" : "Weekly Summary", padX, 82);

    ctx.font = "500 20px system-ui, -apple-system, sans-serif";
    var pillW = ctx.measureText(m.period).width + 36;
    var pillX = width - padX - pillW;
    ctx.fillStyle = c.cardBg;
    drawRoundRect(ctx, pillX, 46, pillW, 42, 21);
    ctx.fill();
    ctx.fillStyle = c.muted;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(m.period, pillX + pillW / 2, 68);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";

    // Top 4 Stat Cards
    var topGap = 16, topCardW = (width - padX * 2 - topGap * 3) / 4;
    m.stats.slice(0, 4).forEach(function (stat, i) {
      var cx = padX + i * (topCardW + topGap);
      ctx.fillStyle = c.cardBg;
      drawRoundRect(ctx, cx, topCardsY, topCardW, topCardH, 18);
      ctx.fill();

      ctx.textAlign = "center";
      ctx.fillStyle = c.ink;
      ctx.font = "700 40px system-ui, -apple-system, sans-serif";
      ctx.fillText(formatNumber(stat[1]), cx + topCardW / 2, topCardsY + 62, topCardW - 16);

      ctx.fillStyle = c.muted;
      ctx.font = "500 18px system-ui, -apple-system, sans-serif";
      ctx.fillText(stat[0], cx + topCardW / 2, topCardsY + 98, topCardW - 16);
    });
    ctx.textAlign = "left";

    // Exercise Table
    var colEx = padX, colEq = 410, colSR = 590, colKg = 740;
    ctx.fillStyle = c.muted;
    ctx.font = "600 17px system-ui, -apple-system, sans-serif";
    ctx.fillText("EXERCISE", colEx, tableTop);
    ctx.fillText("EQUIPMENT", colEq, tableTop);
    ctx.fillText("SETS-REPS", colSR, tableTop);
    ctx.fillText("MAX KG", colKg, tableTop);

    ctx.strokeStyle = c.line;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(padX, tableTop + 16);
    ctx.lineTo(width - padX, tableTop + 16);
    ctx.stroke();

    ctx.font = "500 22px system-ui, -apple-system, sans-serif";
    if (!m.groups.length) {
      ctx.fillStyle = c.muted;
      ctx.fillText("No exercises logged", colEx, tableTop + 58);
    } else {
      m.groups.forEach(function (g, i) {
        var y = tableTop + 56 + i * rowHeight;
        var maxKg = g.metrics.highestWeight === null ? "—" : formatNumber(g.metrics.highestWeight) + " kg";
        ctx.fillStyle = c.ink;
        ctx.fillText(g.name.toUpperCase(), colEx, y, colEq - colEx - 16);
        ctx.fillText(g.equipment, colEq, y, colSR - colEq - 16);
        ctx.fillText(g.metrics.totalSets + "-" + g.metrics.totalReps, colSR, y, colKg - colSR - 16);
        ctx.fillText(maxKg, colKg, y, width - padX - colKg);

        ctx.strokeStyle = c.line;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padX, y + 22);
        ctx.lineTo(width - padX, y + 22);
        ctx.stroke();
      });
    }

    // 3 Average Session Cards
    var avgGap = 20, avgCardW = (width - padX * 2 - avgGap * 2) / 3;
    var avgCards = [
      { value: m.averages.duration !== null ? m.averages.duration : "—", label: "min · Avg duration" },
      { value: m.averages.calories !== null ? m.averages.calories : "—", label: "kcal · Avg calories" },
      { value: m.averages.heartRate !== null ? m.averages.heartRate : "—", label: "bpm · Avg heart rate" }
    ];

    avgCards.forEach(function (card, i) {
      var cx = padX + i * (avgCardW + avgGap);
      ctx.fillStyle = c.cardBg;
      drawRoundRect(ctx, cx, avgCardsY, avgCardW, avgCardH, 18);
      ctx.fill();

      ctx.textAlign = "center";
      ctx.fillStyle = c.ink;
      ctx.font = "700 40px system-ui, -apple-system, sans-serif";
      ctx.fillText(String(card.value), cx + avgCardW / 2, avgCardsY + 66, avgCardW - 20);

      ctx.fillStyle = c.muted;
      ctx.font = "500 18px system-ui, -apple-system, sans-serif";
      ctx.fillText(card.label, cx + avgCardW / 2, avgCardsY + 104, avgCardW - 20);
    });

    // Bottom 7-Day Streak Strip (all logged days highlighted)
    var streakDates = weekDates(m.anchorDate);
    drawWeekdayPills(
      ctx,
      streakDates,
      function (d) { return m.loggedDates.has(d); },
      function (d) { return m.loggedDates.has(d); },
      weekTop,
      padX,
      width,
      c
    );

    exportCanvas(canvas, "weekly-summary.png");
  }

  function shareImage(title, lines, filename, chart) {
    var canvas = document.createElement("canvas");
    canvas.width = 900;
    canvas.height = 160 + lines.length * 50 + (chart ? 720 + Math.max(0, chart.panels[0].series.length - 1) * 28 : 0);
    var ctx = canvas.getContext("2d");
    var css = getComputedStyle(document.documentElement);

    ctx.fillStyle = css.getPropertyValue("--card");
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = css.getPropertyValue("--ink");
    ctx.font = "bold 40px system-ui";
    ctx.fillText(title, 35, 65, 830);

    ctx.font = "26px system-ui";
    lines.forEach(function (line, i) {
      ctx.fillStyle = css.getPropertyValue("--ink");
      ctx.fillText(line, 35, 125 + i * 50, 830);
    });

    if (chart) {
      var y0 = 145 + lines.length * 50, panelH = 210;
      function x(i) { return 95 + i * 120; }
      chart.panels.forEach(function (panel, k) {
        var offset = y0 + k * panelH, top = offset + 46, bottom = offset + 178, max = panelScale(panel);
        function y(v) { return bottom - (v / max) * (bottom - top); }
        ctx.fillStyle = css.getPropertyValue("--ink");
        ctx.font = "bold 25px system-ui";
        ctx.fillText(panel.label, 35, offset + 25, 830);
        ctx.font = "20px system-ui";
        if (!panelPoints(panel).length) { ctx.fillText("Not recorded", 95, offset + 100); return; }

        for (var j = 0; j <= 2; j++) {
          ctx.strokeStyle = css.getPropertyValue("--line-strong");
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(95, y(max * j / 2));
          ctx.lineTo(815, y(max * j / 2));
          ctx.stroke();
          ctx.fillText(formatNumber(max * j / 2), 20, y(max * j / 2) + 7, 65);
        }

        panel.series.forEach(function (series, index) {
          var color = css.getPropertyValue(panelColor(panel, index)).trim();
          var dash = panel.metric === "weight" ? seriesDash(index) : "";
          ctx.strokeStyle = color;
          ctx.lineWidth = 5;
          ctx.setLineDash(dash ? dash.split(" ").map(function (n) { return Number(n) * 2; }) : []);
          ctx.beginPath();
          var first = true;
          series.points.forEach(function (p, i) {
            if (p.value !== null) {
              if (first) ctx.moveTo(x(i), y(p.value));
              else ctx.lineTo(x(i), y(p.value));
              first = false;
            }
          });
          ctx.stroke();
          ctx.setLineDash([]);
          series.points.forEach(function (p, i) {
            if (p.value !== null) {
              ctx.fillStyle = color;
              ctx.beginPath();
              ctx.arc(x(i), y(p.value), 7, 0, Math.PI * 2);
              ctx.fill();
              if (panel.series.length === 1) {
                ctx.fillStyle = css.getPropertyValue("--ink");
                ctx.fillText(formatNumber(p.value), x(i) - 14, y(p.value) - 15);
              }
            }
          });
        });
      });

      chart.dates.forEach(function (_, i) {
        ctx.fillStyle = css.getPropertyValue("--ink");
        ctx.fillText(DAY_MED[i], x(i) - 25, y0 + panelH * 3 + 10, 85);
      });
    }

    exportCanvas(canvas, filename);
  }

  /* ==========================================================================
     9. Initialization & Event Wiring
     ========================================================================== */
  function loadCatalogue() {
    fetch("./exercises.json")
      .then(function (r) { if (!r.ok) throw Error(); return r.json(); })
      .then(function (data) {
        if (!Array.isArray(data.exercises)) throw Error();
        catalogue = data.exercises.filter(function (x) {
          return x && typeof x.name === "string" && Array.isArray(x.aliases) && Array.isArray(x.equipmentTypes);
        });
        var active = document.activeElement;
        if (active && active.classList.contains("exercise-name")) {
          active.dispatchEvent(new Event("refresh-suggestions"));
          refreshAnalytics();
        } else if (!active || !active.closest || !active.closest("#exercise-list")) {
          renderDay();
        } else {
          refreshAnalytics();
        }
      })
      .catch(function () { setStatus("Exercise suggestions unavailable. You can still type a name.", "error"); });
  }

  function updateKeyboardInset() {
    var vv = window.visualViewport;
    var bottom = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
    document.documentElement.style.setProperty("--keyboard-offset", Math.round(bottom) + "px");
  }

  function selectNumericValue(control) {
    if (!control || control.disabled || control.readOnly || !control.value || !control.matches('input[inputmode="numeric"],input[inputmode="decimal"]')) return;
    var value = control.value;
    try { control.select(); } catch (_) { }
    requestAnimationFrame(function () {
      if (document.activeElement === control && control.value === value) {
        try { control.setSelectionRange(0, value.length); } catch (_) { }
      }
    });
  }

  function start() {
    try {
      var theme = localStorage.getItem(THEME_KEY);
      if (theme === "dark" || theme === "light") document.documentElement.dataset.theme = theme;
    } catch (_) { }

    updateTheme();
    loadNames();
    loadStore();
    rememberNames(Object.keys(days).flatMap(function (key) { return days[key].exercises; }), false);

    document.addEventListener("gesturestart", function (e) { e.preventDefault(); });
    document.addEventListener("focusin", function (e) { selectNumericValue(e.target); });

    // Effort slider with floating tooltip + haptics
    var effortSlider = $("#session-effort");
    effortSlider.addEventListener("input", function () {
      saveEffort(effortSlider.value);
      updateEffortTooltip(true);
    });
    effortSlider.addEventListener("pointerdown", function () { updateEffortTooltip(true); });
    ["pointerup", "pointercancel", "blur", "change"].forEach(function (ev) {
      effortSlider.addEventListener(ev, function () { updateEffortTooltip(false); });
    });
    $("#session-effort-clear").addEventListener("click", function () {
      saveEffort("");
      updateEffortTooltip(false);
      effortSlider.focus();
    });

    // Undo toast
    $("#undo-button").addEventListener("click", undoDelete);
    var toast = $("#undo-toast");
    toast.addEventListener("focusin", function () { pauseUndo("focus"); });
    toast.addEventListener("focusout", function (e) { if (!toast.contains(e.relatedTarget)) unpauseUndo("focus"); });
    toast.addEventListener("pointerenter", function (e) { if (e.pointerType === "mouse") pauseUndo("hover"); });
    toast.addEventListener("pointerleave", function (e) { if (e.pointerType === "mouse") unpauseUndo("hover"); });

    // Keyboard inset & Enter-to-next-field
    window.addEventListener("resize", updateKeyboardInset);
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", updateKeyboardInset);
      window.visualViewport.addEventListener("scroll", updateKeyboardInset);
    }
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Enter" || e.defaultPrevented || e.isComposing || !e.target.matches(".workout-card input:not([type=range])") || e.target.readOnly) return;
      var fields = $$(".workout-card input:not([type=range]):not(:disabled):not([readonly]),.exercise-fields select:not(:disabled)");
      var next = fields[fields.indexOf(e.target) + 1];
      e.preventDefault();
      if (next) next.focus();
      else e.target.blur();
    });

    // Icons & Theme toggle
    $$(".share-button").forEach(function (b) { b.innerHTML = icon("share"); });
    $("#theme-toggle").addEventListener("click", function () {
      document.documentElement.dataset.theme = updateTheme() ? "light" : "dark";
      updateTheme();
      try { localStorage.setItem(THEME_KEY, document.documentElement.dataset.theme); } catch (_) { }
    });
    var media = matchMedia("(prefers-color-scheme: dark)");
    if (media.addEventListener) media.addEventListener("change", updateTheme);

    // Add Exercise button
    $("#add-exercise").addEventListener("click", function () {
      var day = getDay(selectedDate);
      var missing = day.exercises.findIndex(function (ex) { return !normalizeText(ex.name); });
      if (missing !== -1) { $$(".exercise-name")[missing].focus(); return; }
      day.exercises.push(blankExercise());
      renderDay();
      var inputs = $$(".exercise-name");
      inputs[inputs.length - 1].focus();
    });

    // Session metrics
    [["duration", "duration"], ["calories", "legacyCalories"], ["heart-rate", "heartRate"]].forEach(function (pair) {
      $("#" + pair[0]).addEventListener("input", function (e) {
        getDay(selectedDate).session[pair[1]] = e.target.value;
        e.target.setAttribute("aria-invalid", String(e.target.value !== "" && numeric(e.target.value, false) === null));
        commit();
      });
    });

    // Chart selector
    $("#chart-exercise").addEventListener("change", function (e) {
      selectedExercise = e.target.value;
      renderChart();
    });

    // Weekly Summary & Monday Reset Modal
    var dialog = $("#summary-dialog");
    $("#summary-open").addEventListener("click", function () {
      renderSummary("current");
      dialog.showModal();
      $("#summary-close").focus();
    });
    $("#summary-close").addEventListener("click", function () { dialog.close(); });
    dialog.addEventListener("close", function () { $("#summary-open").focus(); });

    $("#summary-reset-share").addEventListener("click", function () { shareWeeklyCard("previous"); });
    $("#summary-reset-confirm").addEventListener("click", function () {
      flushOldWeeks();
      dialog.close();
      renderDay();
    });

    // Share buttons
    $("#share-day").addEventListener("click", function () { shareDailyCard(selectedDate, getDay(selectedDate)); });
    $("#share-chart").addEventListener("click", function () {
      var m = chartModel();
      shareImage("Weekly progress", [m.name || "No exercises logged"], "weekly-progress.png", chartPoints(m).length ? m : null);
    });
    $("#share-summary").addEventListener("click", function () { shareWeeklyCard(summaryMode); });

    renderDay();
    loadCatalogue();

    if (oldWeekDates().length) {
      renderSummary("previous");
      dialog.showModal();
    }

    if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(function () { });
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && !weekDates().includes(selectedDate)) {
        selectedDate = todayKey();
        renderDay();
      }
    });
  }

  start();
})();
