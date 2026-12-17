(function () {
  "use strict";
  var DATA_KEY = "gymlog:v3";
  var LEGACY_KEY = "gymlog:v2";
  var BACKUP_KEY = "gymlog:v2:backup";
  var THEME_KEY = "gymlog:theme";
  var NAMES_KEY = "gymlog:exercise-names";
  var FAVORITES_KEY = "gymlog:exercise-favorites";
  var MAX_SETS = 100;
  var $ = function (selector, root) { return (root || document).querySelector(selector); };
  var $$ = function (selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); };
  var days = Object.create(null);
  var storageLocked = false;
  var storageProblem = "";
  var lastSavedRaw = null;
  var recordsCache = null;
  var exerciseNames = [];
  var favoriteNames = [];
  var catalogue = [];
  var activeNameInput = null;
  var activeSuggestionMenu = null;
  var activeSuggestionExercise = null;
  var activeSuggestionIndex = -1;
  var selectedDate = dateKey(new Date());
  var selectedExercise = "";
  var selectedEquipment = "all";
  var selectedRange = "this-week";
  var selectedMetric = "reps";
  var selectedSession = null;
  var pendingUndo = null;
  var summaryRange = null;
  var attemptedAdd = false;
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
  function equipmentKey(value) { return normalizeText(value).toLocaleLowerCase(); }
  function isBodyweight(equipment) { return equipmentKey(equipment) === "bodyweight"; }
  function numeric(value, allowDecimal) {
    var raw = text(value).trim();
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
  function formatDate(key, options) {
    var date = parseDate(key);
    if (!date) return key || "";
    return new Intl.DateTimeFormat(undefined, options || { day: "numeric", month: "short", year: "numeric" }).format(date);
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
    return { exercises: [blankExercise()], session: { duration: "", heartRate: "", legacyCalories: "" } };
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
    var equipment = normalizeText(raw.equipment || raw.equip || "Bodyweight") || "Bodyweight";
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
        legacyCalories: text(session.legacyCalories !== undefined ? session.legacyCalories : raw.calories)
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
    if (saveStore()) setStatus("Workouts safely migrated. Your original backup is preserved.", "saved");
    else lockStorage("Migration could not be saved. Your original backup is preserved; reload when storage is available.");
  }
  function dayHasData(day) {
    return !!(day.session.duration || day.session.heartRate || day.session.legacyCalories ||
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
          lockStorage("Another view changed the saved log. Download your unsaved copy and reload; existing records were not overwritten.");
          return false;
        }
        localStorage.setItem(DATA_KEY, raw); lastSavedRaw = raw;
      }
      setStatus("Saved on this device", "saved");
      return true;
    } catch (error) {
      setStatus("Could not save changes. Device storage may be full; download a backup before leaving.", "error");
      return false;
    }
  }
  function getDay(key) {
    if (!days[key]) days[key] = blankDay();
    return days[key];
  }
  function rememberNames(exercises) {
    var changed = false;
    exercises.forEach(function (exercise) {
      var name = normalizeText(exercise.name);
      if (!name || exerciseNames.some(function (saved) { return nameKey(saved) === nameKey(name); })) return;
      exerciseNames.push(name);
      changed = true;
    });
    if (changed) {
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
  function loadFavorites() {
    try {
      var saved = JSON.parse(localStorage.getItem(FAVORITES_KEY) || "[]");
      if (!Array.isArray(saved)) return;
      saved.forEach(function (value) {
        var name = normalizeText(value);
        if (name && !favoriteNames.some(function (known) { return nameKey(known) === nameKey(name); })) favoriteNames.push(name);
      });
    } catch (error) {
      setStatus("Saved favorites could not be loaded. Existing workouts are safe.", "error");
    }
  }
  function isFavorite(name) {
    return favoriteNames.some(function (saved) { return nameKey(saved) === nameKey(name); });
  }
  function saveFavorites() {
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(favoriteNames));
      setStatus("Favorites saved on this device.", "saved");
    } catch (error) {
      setStatus("Favorite could not be saved on this device.", "error");
    }
  }
  function toggleFavorite(name) {
    var clean = normalizeText(name);
    if (!clean) return false;
    if (isFavorite(clean)) favoriteNames = favoriteNames.filter(function (saved) { return nameKey(saved) !== nameKey(clean); });
    else favoriteNames.push(clean);
    saveFavorites();
    return isFavorite(clean);
  }
  function searchText(value) {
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
  function candidateList() {
    var candidates = [];
    catalogue.forEach(function (exercise) {
      candidates.push({
        id: exercise.id,
        name: exercise.name,
        aliases: exercise.aliases,
        equipmentTypes: exercise.equipmentTypes,
        catalogue: true,
        favorite: isFavorite(exercise.name)
      });
    });
    exerciseNames.concat(favoriteNames).forEach(function (name) {
      var key = nameKey(name);
      var existing = candidates.find(function (candidate) { return nameKey(candidate.name) === key; });
      if (existing) { existing.favorite = existing.favorite || isFavorite(name); return; }
      candidates.push({ id: "saved-" + key, name: normalizeText(name), aliases: [], equipmentTypes: [], catalogue: false, favorite: isFavorite(name) });
    });
    return candidates;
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
  function matchesFor(query) {
    var normalized = searchText(query);
    var candidates = candidateList();
    if (!normalized) return favoriteNames.map(function (name) {
      var candidate = candidates.find(function (item) { return nameKey(item.name) === nameKey(name); });
      return candidate;
    }).filter(Boolean).slice(0, 5);
    return candidates.map(function (candidate) {
      return { candidate: candidate, score: rankCandidate(candidate, normalized) };
    }).filter(function (item) { return Number.isFinite(item.score); })
      .sort(function (a, b) {
        return a.score - b.score || Number(b.candidate.favorite) - Number(a.candidate.favorite)
          || a.candidate.name.localeCompare(b.candidate.name);
      }).slice(0, 5).map(function (item) { return item.candidate; });
  }
  function hideSuggestions(input, menu) {
    menu.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    activeSuggestionIndex = -1;
    if (activeNameInput === input) {
      activeNameInput = null;
      activeSuggestionMenu = null;
      activeSuggestionExercise = null;
    }
  }
  function syncFavoriteButton(button, name) {
    var favorite = isFavorite(name);
    button.textContent = favorite ? "★" : "☆";
    button.setAttribute("aria-pressed", favorite ? "true" : "false");
    button.setAttribute("aria-label", (favorite ? "Remove " : "Add ") + (name || "exercise") + (favorite ? " from favorites" : " to favorites"));
    button.title = favorite ? "Remove from favorites" : "Add to favorites";
  }
  function showSuggestions(input, menu, exercise, row) {
    activeNameInput = input;
    activeSuggestionMenu = menu;
    activeSuggestionExercise = exercise;
    activeSuggestionIndex = -1;
    input.removeAttribute("aria-activedescendant");
    var matches = matchesFor(input.value);
    menu.replaceChildren();
    if (!matches.length || input.disabled) {
      hideSuggestions(input, menu);
      return;
    }
    matches.forEach(function (candidate, index) {
      var option = document.createElement("button");
      option.type = "button";
      option.className = "autocomplete-option";
      option.id = menu.id + "-option-" + index;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", "false");
      option.tabIndex = -1;
      var copy = document.createElement("span");
      copy.className = "autocomplete-copy";
      var title = document.createElement("strong");
      title.textContent = candidate.name;
      var meta = document.createElement("small");
      meta.textContent = candidate.catalogue
        ? (candidate.equipmentTypes.length ? candidate.equipmentTypes.join(" · ") : "Exercise catalogue")
        : "Saved exercise";
      copy.append(title, meta);
      var star = document.createElement("span");
      star.className = "suggestion-star";
      star.textContent = candidate.favorite ? "★" : "";
      star.setAttribute("aria-hidden", "true");
      option.append(copy, star);
      option.addEventListener("pointerdown", function (event) { event.preventDefault(); });
      option.addEventListener("click", function () { selectSuggestion(candidate, input, menu, exercise, row); });
      menu.appendChild(option);
    });
    menu.hidden = false;
    input.setAttribute("aria-expanded", "true");
  }
  function selectSuggestion(candidate, input, menu, exercise, row) {
    exercise.name = candidate.name;
    input.value = candidate.name;
    if (candidate.catalogue && candidate.equipmentTypes.length === 1) {
      exercise.equipment = candidate.equipmentTypes[0];
      $(".equipment-input", row).value = exercise.equipment;
    }
    var favoriteButton = $(".favorite-button", row);
    syncFavoriteButton(favoriteButton, exercise.name);
    if (candidate.catalogue) rememberNames([exercise]);
    hideSuggestions(input, menu);
    syncEquipmentFieldsForRow(exercise, row, selectedDate > todayKey());
    showRowValidation(exercise, row);
    refresh();
  }
  function syncEquipmentFieldsForRow(exercise, row, readOnly) {
    var bodyweight = isBodyweight(exercise.equipment);
    var weightInput = $(".weight-default", row);
    if (weightInput) {
      weightInput.disabled = readOnly || bodyweight || exercise.perSet;
      weightInput.placeholder = bodyweight ? "Not applicable" : (exercise.perSet ? "Per set" : "—");
      if (bodyweight) weightInput.value = "";
      else if (!exercise.perSet) weightInput.value = exercise.sets.length ? exercise.sets[0].kg : text(exercise.kgDraft);
    }
    var help = $(".exercise-fields .field:last-child small", row);
    if (help) help.textContent = bodyweight ? "Not applicable for bodyweight" : (/dumbbell/i.test(exercise.equipment) ? "Enter weight per dumbbell" : "Leave blank if not recorded");
    $$(".set-detail-input[data-field='kg']", row).forEach(function (input) { input.disabled = readOnly || bodyweight; input.value = bodyweight ? "" : text(exercise.sets[Number(input.dataset.setIndex)].kg); });
  }
  function loadCatalogue() {
    fetch("exercises.json").then(function (response) {
      if (!response.ok) throw new Error("Catalogue request failed");
      return response.json();
    }).then(function (data) {
      if (!data || !Array.isArray(data.exercises)) throw new Error("Catalogue format is invalid");
      var ids = {}, names = {};
      catalogue = data.exercises.filter(function (item) {
        if (!item || typeof item.id !== "string" || typeof item.name !== "string" || !Array.isArray(item.aliases) || !Array.isArray(item.equipmentTypes)) return false;
        var idKey = item.id, name = nameKey(item.name);
        if (!name || ids[idKey] || names[name]) return false;
        ids[idKey] = true; names[name] = true;
        return true;
      }).map(function (item) {
        return {
          id: item.id,
          name: normalizeText(item.name),
          aliases: item.aliases.filter(function (alias) { return typeof alias === "string"; }).map(normalizeText),
          equipmentTypes: item.equipmentTypes.filter(function (equipment) { return typeof equipment === "string"; }).map(normalizeText)
        };
      });
      if (catalogue.length < 100) throw new Error("Exercise catalogue is incomplete");
      if (activeNameInput && activeSuggestionMenu && activeSuggestionExercise) {
        showSuggestions(activeNameInput, activeSuggestionMenu, activeSuggestionExercise, activeNameInput.closest(".exercise-row"));
      }
    }).catch(function () {
      setStatus("The offline exercise catalogue could not be loaded. You can still enter custom exercises.", "error");
    });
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
    return key <= todayKey() && allWorkoutRecords().some(function (record) { return record.date === key; });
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
      if (!isBodyweight(exercise.equipment) && exercise.sets[i].kg !== "") {
        var kg = numeric(exercise.sets[i].kg, true);
        if (kg === null || kg < 0) hasInvalidWeight = true;
      }
    }
    return hasInvalidWeight ? "Weight must be a non-negative number." : "";
  }
  function exerciseHint(exercise) {
    var error = validateExercise(exercise);
    return error || "Ready to log.";
  }
  function escapeText(value) {
    return text(value).replace(/[&<>"']/g, function (char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
  }
  function setField(label, input, help) {
    var wrapper = document.createElement("label");
    wrapper.className = "field";
    var caption = document.createElement("span");
    caption.textContent = label;
    wrapper.append(caption, input);
    if (help) {
      var hint = document.createElement("small");
      hint.textContent = help;
      wrapper.appendChild(hint);
    }
    return wrapper;
  }
  function createInput(type, value, label, options) {
    var input = document.createElement("input");
    input.type = type;
    input.value = value;
    input.setAttribute("aria-label", label);
    if (options) Object.keys(options).forEach(function (key) { input.setAttribute(key, options[key]); });
    return input;
  }
  function setEventHandlers(day, exercise, index, row, readOnly) {
    var nameInput = $(".exercise-name", row);
    var menu = $(".autocomplete-menu", row);
    var favoriteButton = $(".favorite-button", row);
    nameInput.addEventListener("input", function () {
      if (readOnly) return;
      exercise.name = nameInput.value;
      $(".remove-exercise", row).setAttribute("aria-label", "Remove " + (exercise.name || "exercise " + (index + 1)));
      syncFavoriteButton(favoriteButton, exercise.name);
      showSuggestions(nameInput, menu, exercise, row);
      showRowValidation(exercise, row);
      refresh();
    });
    nameInput.addEventListener("focus", function () {
      if (!readOnly) showSuggestions(nameInput, menu, exercise, row);
    });
    nameInput.addEventListener("blur", function () {
      window.setTimeout(function () {
        if (!nameInput.isConnected) return;
        if (document.activeElement === nameInput) return;
        hideSuggestions(nameInput, menu);
        exercise.name = normalizeText(nameInput.value);
        nameInput.value = exercise.name;
        syncFavoriteButton(favoriteButton, exercise.name);
        rememberNames([exercise]);
        saveStore();
        refresh();
      }, 120);
    });
    nameInput.addEventListener("keydown", function (event) {
      if (event.isComposing || event.keyCode === 229) return;
      var options = $$(".autocomplete-option", menu);
      if (event.key === "Escape") {
        if (!menu.hidden) { event.preventDefault(); hideSuggestions(nameInput, menu); }
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (menu.hidden) showSuggestions(nameInput, menu, exercise, row);
        options = $$(".autocomplete-option", menu);
        if (!options.length) return;
        event.preventDefault();
        activeSuggestionIndex = event.key === "ArrowDown"
          ? (activeSuggestionIndex + 1) % options.length
          : (activeSuggestionIndex <= 0 ? options.length - 1 : activeSuggestionIndex - 1);
        options.forEach(function (option, optionIndex) {
          var selected = optionIndex === activeSuggestionIndex;
          option.setAttribute("aria-selected", selected ? "true" : "false");
        });
        nameInput.setAttribute("aria-activedescendant", options[activeSuggestionIndex].id);
        options[activeSuggestionIndex].scrollIntoView({block: "nearest", inline: "nearest"});
      } else if (event.key === "Enter") {
        if (activeSuggestionIndex >= 0 && options[activeSuggestionIndex]) {
          event.preventDefault();
          options[activeSuggestionIndex].click();
        } else {
          exercise.name = normalizeText(nameInput.value);
          nameInput.value = exercise.name;
          hideSuggestions(nameInput, menu);
          rememberNames([exercise]);
          syncFavoriteButton(favoriteButton, exercise.name);
          refresh();
        }
      }
    });
    favoriteButton.addEventListener("click", function () {
      var name = normalizeText(nameInput.value || exercise.name);
      if (!name) {
        setStatus("Enter an exercise name before saving it as a favorite.", "info");
        nameInput.focus();
        return;
      }
      exercise.name = name;
      nameInput.value = name;
      toggleFavorite(name);
      syncFavoriteButton(favoriteButton, name);
      if (!menu.hidden) showSuggestions(nameInput, menu, exercise, row);
    });
    var countInput = $(".set-count", row);
    countInput.addEventListener("input", function () {
      if (readOnly) return;
      exercise.setCount = countInput.value;
      showRowValidation(exercise, row);
      refresh();
    });
    countInput.addEventListener("keydown", function (event) { if (event.key === "Enter") { event.preventDefault(); countInput.blur(); } });
    countInput.addEventListener("change", function () {
      if (readOnly) return;
      var value = countInput.value, count = integerCount(value);
      if (count === null || count > MAX_SETS) { showRowValidation(exercise, row); refresh(); return; }
      var previous = exercise.sets.length;
      if (exercise.perSet && count < previous && exercise.sets.slice(count).some(function (set) { return set.reps || set.kg; }) &&
          !window.confirm("Remove the individual set records beyond the new set count?")) {
        exercise.setCount = String(previous); countInput.value = exercise.setCount;
        showRowValidation(exercise, row); refresh(); return;
      }
      resizeSets(exercise, value);
      // Updating the set editor in place keeps the next focused input intact.
      if (exercise.perSet && count !== previous) {
        updateSetEditor(exercise, row, readOnly);
        showRowValidation(exercise, row);
      } else {
        $(".per-set-toggle", row).disabled = readOnly || !exercise.sets.length;
        showRowValidation(exercise, row);
      }
      refresh();
    });
    var repsInput = $(".reps-default", row);
    repsInput.addEventListener("input", function () {
      if (readOnly || exercise.perSet) return;
      exercise.repsDraft = repsInput.value;
      exercise.sets.forEach(function (set) { set.reps = repsInput.value; });
      showRowValidation(exercise, row);
      refresh();
    });
    var weightInput = $(".weight-default", row);
    weightInput.addEventListener("input", function () {
      if (readOnly || exercise.perSet) return;
      exercise.kgDraft = weightInput.value;
      exercise.sets.forEach(function (set) { set.kg = weightInput.value; });
      showRowValidation(exercise, row);
      refresh();
    });
    var equipmentInput = $(".equipment-input", row);
    equipmentInput.addEventListener("input", function () {
      if (readOnly) return;
      exercise.equipment = normalizeText(equipmentInput.value) || "";
      syncEquipmentFields();
      showRowValidation(exercise, row);
      refresh();
    });
    equipmentInput.addEventListener("blur", function () {
      exercise.equipment = normalizeText(equipmentInput.value);
      equipmentInput.value = exercise.equipment;
      syncEquipmentFields();
      refresh();
    });
    function syncEquipmentFields() { syncEquipmentFieldsForRow(exercise, row, readOnly); }
    $(".per-set-toggle", row).addEventListener("click", function () {
      if (readOnly) return;
      if (exercise.perSet) {
        var first = exercise.sets[0] || blankSet();
        var hasDifferences = exercise.sets.some(function (set) { return set.reps !== first.reps || set.kg !== first.kg; });
        if (hasDifferences && !window.confirm("Use the first set's repetitions and weight for every set? This replaces the per-set differences.")) return;
        exercise.sets.forEach(function (set) { set.reps = first.reps; set.kg = first.kg; });
        exercise.repsDraft = first.reps; exercise.kgDraft = first.kg;
      }
      exercise.perSet = !exercise.perSet;
      renderDay();
    });
    $(".remove-exercise", row).addEventListener("click", function () {
      if (readOnly) return;
      pendingUndo = { date: selectedDate, index: index, exercise: JSON.parse(JSON.stringify(exercise)) };
      day.exercises.splice(index, 1);
      renderUndo();
      renderDay();
    });
  }
  function showRowValidation(exercise, row) {
    var message = $(".row-validation", row);
    var error = validateExercise(exercise);
    message.textContent = error || "Complete";
    var preview = $(".set-preview", row);
    if (preview) {
      var metrics = calculateExercise(exercise);
      preview.textContent = error ? "Draft — excluded from totals." : metrics.sets.map(function (set, i) {
        return "Set " + (i + 1) + ": " + set.reps + " reps · " + (metrics.bodyweight ? "bodyweight" : set.weightRecorded ? formatNumber(set.kg) + " kg" : "weight not recorded");
      }).join("  /  ");
    }
    message.classList.toggle("is-error", !!error);
    $$(".field input", row).forEach(function (input) {
      var invalid = false;
      if (input.classList.contains("set-count")) invalid = integerCount(exercise.setCount) === null || Number(exercise.setCount) > MAX_SETS;
      if (input.classList.contains("reps-default") || input.dataset.field === "reps") {
        invalid = (exercise.perSet && input.dataset.field === "reps")
          ? numeric(input.value, false) === null || Number(input.value) < 1
          : !exercise.perSet && exercise.sets.length > 0 && exercise.sets.some(function (set) { return numeric(set.reps, false) === null || Number(set.reps) < 1; });
      }
      if (input.classList.contains("weight-default") || input.dataset.field === "kg") {
        invalid = input.value !== "" && (numeric(input.value, true) === null || Number(input.value) < 0);
      }
      input.setAttribute("aria-invalid", invalid ? "true" : "false");
    });
    syncAddButton();
  }
  function renderUndo() {
    var banner = $("#undo-banner");
    banner.hidden = !pendingUndo;
    if (!pendingUndo) return;
    $("#undo-message").textContent = pendingUndo.exercise.name
      ? pendingUndo.exercise.name + " removed."
      : "Exercise removed.";
  }
  function updateSetEditor(exercise, row, readOnly) {
    var old = $(".set-editor", row);
    if (old) old.remove();
    if (exercise.perSet) {
      var details = document.createElement("div");
      details.className = "set-editor";
      exercise.sets.forEach(function (set, setIndex) {
        var group = document.createElement("div");
        group.className = "set-editor-row";
        var setNumber = document.createElement("span");
        setNumber.textContent = "Set " + (setIndex + 1);
        var setReps = createInput("number", set.reps, "Set " + (setIndex + 1) + " repetitions", { min: "1", step: "1", inputmode: "numeric", placeholder: "Reps" });
        setReps.className = "set-detail-input";
        setReps.dataset.setIndex = String(setIndex);
        setReps.dataset.field = "reps";
        setReps.disabled = readOnly;
        var setKg = createInput("number", isBodyweight(exercise.equipment) ? "" : set.kg, "Set " + (setIndex + 1) + " weight in kilograms", { min: "0", step: "any", inputmode: "decimal", placeholder: isBodyweight(exercise.equipment) ? "N/A" : "kg" });
        setKg.className = "set-detail-input";
        setKg.dataset.setIndex = String(setIndex);
        setKg.dataset.field = "kg";
        setKg.disabled = readOnly || isBodyweight(exercise.equipment);
        group.append(setNumber, setReps, setKg);
        details.appendChild(group);
      });
      var preview = $(".set-preview", row);
      if (preview) row.insertBefore(details, preview);
      else row.appendChild(details);
      $$(".set-detail-input", details).forEach(function (input) {
        input.addEventListener("input", function () {
          if (readOnly) return;
          var setIndex = Number(input.dataset.setIndex), field = input.dataset.field;
          if (exercise.sets[setIndex]) exercise.sets[setIndex][field] = input.value;
          showRowValidation(exercise, row); refresh();
        });
      });
    }
  }
  function renderExerciseRow(exercise, index, date, readOnly) {
    var row = document.createElement("article");
    row.className = "exercise-row";
    var top = document.createElement("div");
    top.className = "exercise-top";
    var name = createInput("text", exercise.name, "Exercise name", { placeholder: "e.g. Bench press", autocomplete: "off", maxlength: "80", role: "combobox", "aria-autocomplete": "list", "aria-expanded": "false" });
    name.className = "exercise-name";
    name.disabled = readOnly;
    name.id = "exercise-name-" + exercise.id.replace(/[^a-zA-Z0-9_-]/g, "-");
    var menu = document.createElement("div");
    menu.id = name.id + "-listbox";
    menu.className = "autocomplete-menu";
    menu.setAttribute("role", "listbox");
    menu.setAttribute("aria-label", "Exercise suggestions");
    menu.hidden = true;
    name.setAttribute("aria-controls", menu.id);
    var autocomplete = document.createElement("div");
    autocomplete.className = "autocomplete";
    autocomplete.append(name, menu);
    var nameField = document.createElement("div");
    nameField.className = "field name-field";
    var nameLabel = document.createElement("label");
    nameLabel.htmlFor = name.id;
    nameLabel.textContent = "Exercise";
    nameField.append(nameLabel, autocomplete);
    var favoriteButton = document.createElement("button");
    favoriteButton.type = "button";
    favoriteButton.className = "icon-button favorite-button";
    syncFavoriteButton(favoriteButton, exercise.name);
    var remove = document.createElement("button");
    remove.type = "button";
    remove.className = "icon-button remove-exercise";
    remove.setAttribute("aria-label", "Remove " + (exercise.name || "exercise " + (index + 1)));
    remove.textContent = "×";
    remove.disabled = readOnly;
    top.append(nameField, favoriteButton, remove);
    row.appendChild(top);
    var fields = document.createElement("div");
    fields.className = "exercise-fields";
    var count = createInput("number", exercise.setCount, "Sets", { min: "1", max: String(MAX_SETS), step: "1", inputmode: "numeric", placeholder: "—" });
    count.className = "set-count";
    count.disabled = readOnly;
    fields.appendChild(setField("Sets", count));
    var sharedReps = exercise.sets.length && exercise.sets.every(function (set) { return set.reps === exercise.sets[0].reps; })
      ? exercise.sets[0].reps : (exercise.sets.length ? "" : text(exercise.repsDraft));
    var reps = createInput("number", sharedReps, "Reps per set", { min: "1", step: "1", inputmode: "numeric", placeholder: exercise.perSet ? "Per set" : "—" });
    reps.className = "reps-default";
    reps.disabled = readOnly || exercise.perSet;
    reps.readOnly = exercise.perSet && !readOnly;
    fields.appendChild(setField("Reps per set", reps));
    var equipment = createInput("text", exercise.equipment, "Equipment", { list: "equipment-suggestions", autocomplete: "off", maxlength: "50", placeholder: "Bodyweight" });
    equipment.className = "equipment-input";
    equipment.disabled = readOnly;
    fields.appendChild(setField("Equipment", equipment));
    var sharedKg = exercise.sets.length && exercise.sets.every(function (set) { return set.kg === exercise.sets[0].kg; })
      ? exercise.sets[0].kg : (exercise.sets.length ? "" : text(exercise.kgDraft));
    var weight = createInput("number", isBodyweight(exercise.equipment) ? "" : sharedKg, "Weight in kilograms", { min: "0", step: "any", inputmode: "decimal", placeholder: isBodyweight(exercise.equipment) ? "Not applicable" : (exercise.perSet ? "Per set" : "—") });
    weight.className = "weight-default";
    weight.disabled = readOnly || isBodyweight(exercise.equipment) || exercise.perSet;
    weight.readOnly = exercise.perSet && !readOnly;
    var weightHelp = isBodyweight(exercise.equipment) ? "Not applicable for bodyweight" : (/dumbbell/i.test(exercise.equipment) ? "Enter weight per dumbbell" : "Leave blank if not recorded");
    fields.appendChild(setField("Weight (kg)", weight, weightHelp));
    row.appendChild(fields);
    var customize = document.createElement("button");
    customize.type = "button";
    customize.className = "text-button per-set-toggle";
    customize.textContent = exercise.perSet ? "Use the same values for every set" : "Different reps or weights per set";
    customize.disabled = readOnly || exercise.sets.length === 0;
    customize.setAttribute("aria-expanded", exercise.perSet ? "true" : "false");
    row.appendChild(customize);
    updateSetEditor(exercise, row, readOnly);
    var metrics = calculateExercise(exercise);
    var preview = document.createElement("p");
    preview.className = "set-preview";
    if (!validateExercise(exercise) && metrics.totalSets) {
      preview.textContent = metrics.sets.map(function (set, i) {
        return "Set " + (i + 1) + ": " + set.reps + " reps · " + (set.weightRecorded ? formatNumber(set.kg) + " kg" : (metrics.bodyweight ? "bodyweight" : "weight not recorded"));
      }).join("  /  ");
    } else {
      preview.textContent = "Incomplete entries stay out of workout totals.";
    }
    row.appendChild(preview);
    var validation = document.createElement("p");
    validation.className = "row-validation";
    validation.setAttribute("aria-live", "polite");
    row.appendChild(validation);
    if (attemptedAdd || exercise.name || exercise.setCount) showRowValidation(exercise, row);
    setEventHandlers(getDay(date), exercise, index, row, readOnly);
    return row;
  }
  function weekKeysFor(key) {
    var start = mondayOf(key);
    return Array.from({ length: 7 }, function (_, index) { return shiftDate(start, index); });
  }
  function renderWeekStrip() {
    var container = $("#week-strip");
    container.replaceChildren();
    var keys = weekKeysFor(selectedDate);
    keys.forEach(function (key) {
      var date = parseDate(key);
      var button = document.createElement("button");
      button.type = "button";
      button.className = "week-day";
      var letter = document.createElement("span");
      letter.className = "day-letter";
      letter.textContent = new Intl.DateTimeFormat(undefined, { weekday: "narrow" }).format(date);
      var state = document.createElement("span");
      state.className = "day-status";
      state.setAttribute("aria-hidden", "true");
      state.textContent = key > todayKey() ? "↗" : (validWorkoutDate(key) ? "✓" : "–");
      button.append(letter, state);
      button.title = formatDate(key);
      button.disabled = key > todayKey();
      if (key === selectedDate) button.classList.add("is-selected");
      if (validWorkoutDate(key)) button.classList.add("is-logged");
      button.setAttribute("aria-label", formatDate(key) + (key > todayKey() ? ", upcoming and unavailable" : (validWorkoutDate(key) ? ", workout logged" : ", no completed workout")));
      if (key === selectedDate) button.setAttribute("aria-current", "date");
      button.addEventListener("click", function () {
        if (key > todayKey()) return;
        selectedDate = key;
        renderDay();
      });
      container.appendChild(button);
    });
  }
  function updateDailyMetrics() {
    var records = allWorkoutRecords().filter(function (record) { return record.date === selectedDate; });
    var summary = calculateRecords(records);
    var multipleExercises = new Set(records.map(function(record) { return nameKey(record.exercise.name); })).size > 1;
    if (multipleExercises) summary.totalVolume = null;
    $("#day-sets").textContent = formatNumber(summary.totalSets);
    $("#day-reps").textContent = formatNumber(summary.totalReps);
    $("#day-volume").textContent = summary.bodyweight || summary.mixedEquipment ? "N/A" : (summary.totalVolume === null ? "—" : formatNumber(summary.totalVolume));
    $("#day-volume-help").textContent = multipleExercises ? "See per-exercise volume" : summary.bodyweight ? "Bodyweight" : (summary.mixedEquipment ? "Mixed equipment" : (summary.totalVolume === null ? "Incomplete load" : "kg·reps"));
    $("#download-day").disabled = !summary.totalSets;
    $("#daily-actions").hidden = !summary.totalSets;
  }
  function updateSessionDetails() {
    var current = getDay(selectedDate);
    var readOnly = selectedDate > todayKey();
    $("#duration").value = current.session.duration;
    $("#duration").disabled = readOnly;
    $("#heart-rate").value = current.session.heartRate;
    $("#heart-rate").disabled = readOnly;
  }
  function syncAddButton() {
    var current = getDay(selectedDate);
    var add = $("#add-exercise");
    var issue = current.exercises.map(validateExercise).find(function (error) { return !!error; });
    add.disabled = selectedDate > todayKey() || !!issue;
    $("#add-hint").textContent = selectedDate > todayKey()
      ? "Future dates are view-only."
      : (issue ? issue + " Complete this row before adding another." : "All rows are ready.");
  }
  function renderDay() {
    recordsCache = null;
    if (activeNameInput && activeSuggestionMenu) hideSuggestions(activeNameInput, activeSuggestionMenu);
    var readOnly = selectedDate > todayKey();
    var dateInput = $("#workout-date");
    dateInput.max = todayKey();
    dateInput.value = selectedDate;
    $("#future-note").hidden = !readOnly;
    var current = getDay(selectedDate);
    var rows = $("#exercise-list");
    rows.replaceChildren();
    current.exercises.forEach(function (exercise, index) {
      rows.appendChild(renderExerciseRow(exercise, index, selectedDate, readOnly));
    });
    renderWeekStrip();
    updateDailyMetrics();
    updateSessionDetails();
    syncAddButton();
    refresh();
  }
  function refresh() {
    recordsCache = null;
    saveStore();
    renderWeekStrip();
    updateDailyMetrics();
    syncAddButton();
    renderAnalytics();
    renderSummary();
  }
  function rangeDefinition() {
    var today = todayKey();
    var startOfWeek = mondayOf(today);
    if (selectedRange === "previous-week") {
      var previousStart = shiftDate(startOfWeek, -7);
      return { start: previousStart, end: shiftDate(previousStart, 6), label: "Previous week", historical: true };
    }
    if (selectedRange === "last-four-weeks") {
      return { start: shiftDate(today, -27), end: today, label: "Last 4 weeks", historical: false };
    }
    if (selectedRange === "all-history") {
      var keys = allWorkoutRecords().map(function (record) { return record.date; }).sort();
      return { start: keys[0] || today, end: today, label: "All history", historical: true };
    }
    return { start: startOfWeek, end: shiftDate(startOfWeek, 6), label: "This week", historical: false };
  }
  function inRange(key, range) { return key >= range.start && key <= range.end && key <= todayKey(); }
  function buildSessions(name, equipment) {
    var range = rangeDefinition(), groups = {};
    allWorkoutRecords().forEach(function (record) {
      if (!inRange(record.date, range) || nameKey(record.exercise.name) !== nameKey(name)) return;
      if (equipment !== "all" && equipmentKey(record.exercise.equipment) !== equipmentKey(equipment)) return;
      var key = JSON.stringify([record.date, nameKey(record.exercise.name), equipmentKey(record.exercise.equipment)]);
      if (!groups[key]) groups[key] = { date: record.date, name: record.exercise.name, equipment: record.exercise.equipment, entries: [] };
      groups[key].entries.push(record);
    });
    return Object.keys(groups).map(function (key) {
      var session = groups[key];
      var allSets = [];
      session.entries.forEach(function (record) {
        record.exercise.sets.forEach(function (set, index) {
          if (numeric(set.reps, false) > 0) allSets.push({ reps: set.reps, kg: isBodyweight(record.exercise.equipment) ? "" : set.kg, sourceIndex: index });
        });
      });
      var records = session.entries.map(function (entry) { return entry; });
      session.sets = allSets;
      session.metrics = calculateRecords(records);
      return session;
    }).sort(function (a, b) { return a.date.localeCompare(b.date); });
  }
  function exerciseOptions() {
    var names = [];
    allWorkoutRecords().forEach(function (record) {
      var name = normalizeText(record.exercise.name);
      if (!names.some(function (known) { return nameKey(known) === nameKey(name); })) names.push(name);
    });
    return names;
  }
  function populateSelect(select, options, value, firstLabel) {
    select.replaceChildren();
    options.forEach(function (option) {
      var item = document.createElement("option");
      item.value = option.value;
      item.textContent = option.label;
      select.appendChild(item);
    });
    if (options.some(function (option) { return option.value === value; })) select.value = value;
    else if (options.length) select.value = options[0].value;
    select.disabled = options.length === 0;
    if (firstLabel && !options.length) select.setAttribute("aria-label", firstLabel);
  }
  function sessionsForSelection() {
    if (!selectedExercise) return [];
    return buildSessions(selectedExercise, selectedEquipment);
  }
  function renderMetricOverview(sessions) {
    var summary = calculateRecords(sessions.reduce(function (all, session) { return all.concat(session.entries); }, []));
    $("#metric-weight").textContent = summary.highestWeight === null ? "—" : formatNumber(summary.highestWeight) + " kg";
    $("#metric-weight-note").textContent = summary.mixedEquipment ? "Select one equipment variation" : summary.averageWeight === null ? "No recorded load" : "Avg " + formatNumber(summary.averageWeight) + " kg";
    $("#metric-reps").textContent = formatNumber(summary.totalReps);
    $("#metric-sets").textContent = formatNumber(summary.totalSets);
    $("#metric-volume").textContent = summary.bodyweight || summary.mixedEquipment
      ? "N/A"
      : (summary.totalVolume === null ? "—" : formatNumber(summary.totalVolume) + " kg·reps");
    $("#metric-volume-note").textContent = summary.bodyweight ? "Bodyweight exercise" : (summary.mixedEquipment ? "Mixed equipment" : (summary.totalVolume === null ? "Load not recorded for every set" : "External-load volume"));
  }
  function metricValue(session) {
    if (selectedMetric === "weight") return session.metrics.averageWeight;
    if (selectedMetric === "sets") return session.metrics.totalSets;
    if (selectedMetric === "volume") return session.metrics.totalVolume;
    return session.metrics.totalReps;
  }
  function metricTitle() {
    return { weight: "Average recorded weight", reps: "Total repetitions", sets: "Completed sets", volume: "External-load volume" }[selectedMetric];
  }
  function metricUnit() {
    return { weight: "kg", reps: "reps", sets: "sets", volume: "kg·reps" }[selectedMetric];
  }
  function renderChart(sessions) {
    var svg = $("#progress-chart");
    svg.replaceChildren();
    svg.setAttribute("aria-label", selectedExercise + ", " + metricTitle() + " by session, " + rangeDefinition().label);
    var visible = sessions.slice(-6);
    var meaningful = visible.filter(function (session) { return metricValue(session) !== null; });
    if (!meaningful.length) {
      $("#chart-caption").textContent = "";
      svg.setAttribute("hidden", "");
      $("#chart-empty").hidden = false;
      $("#chart-empty").textContent = sessions.length
        ? "No " + metricTitle().toLowerCase() + " recorded for this selection."
        : "No completed exercise sessions in this date range.";
      return;
    }
    svg.removeAttribute("hidden");
    $("#chart-empty").hidden = true;
    var ns = "http://www.w3.org/2000/svg";
    function add(tag, attrs, content) {
      var node = document.createElementNS(ns, tag);
      Object.keys(attrs).forEach(function (key) { node.setAttribute(key, attrs[key]); });
      if (content !== undefined) node.textContent = content;
      svg.appendChild(node);
      return node;
    }
    add("title", { id: "progress-chart-title" }, selectedExercise + " · " + metricTitle());
    add("desc", { id: "progress-chart-description" }, "One measurement per session across " + rangeDefinition().label + ". Select a chart point or use the session table to hear its exact date and set details.");
    var left = 44, right = 350, top = 20, bottom = 188;
    var values = meaningful.map(metricValue), max = Math.max.apply(null, values);
    var scaleMax = max > 0 ? max * 1.15 : 1;
    for (var tick = 0; tick <= 4; tick++) {
      var fraction = (4 - tick) / 4;
      var y = top + (bottom - top) * tick / 4;
      add("line", { x1: left, y1: y, x2: right, y2: y, "class": "chart-grid" });
      add("text", { x: left - 8, y: y + 4, "text-anchor": "end", "class": "axis-label" }, formatNumber(scaleMax * fraction));
    }
    var band = (right - left) / Math.max(visible.length, 1);
    var points = [];
    visible.forEach(function (session, index) {
      var value = metricValue(session);
      if (value === null) return;
      var x = left + band * (index + 0.5);
      var y = bottom - (bottom - top) * value / scaleMax;
      points.push({ session: session, value: value, x: x, y: y, index: index });
    });
    if (selectedMetric === "weight") {
      var line = "";
      points.forEach(function (point, index) {
        line += (index && point.index === points[index - 1].index + 1 ? "L" : "M") + point.x + " " + point.y + " ";
      });
      add("path", { d: line.trim(), "class": "chart-line" });
    } else {
      var barWidth = Math.max(8, Math.min(24, band * 0.52));
      points.forEach(function (point) {
        add("rect", { x: point.x - barWidth / 2, y: point.y, width: barWidth, height: Math.max(1, bottom - point.y), rx: 4, "class": "chart-bar" });
      });
    }
    points.forEach(function (point, index) {
      add("circle", {
        cx: point.x, cy: point.y, r: selectedMetric === "weight" ? 6 : 4,
        "class": "chart-point" + (selectedSession === sessionKey(point.session) ? " is-active" : ""),
        "aria-hidden": "true"
      });
      var circle = add("circle", {
        cx: point.x, cy: point.y, r: 22, "class": "chart-hit-target",
        tabindex: "0", role: "button",
        "aria-label": formatDate(point.session.date) + ", " + formatNumber(point.value) + " " + metricUnit() + ", view session details"
      });
      circle.addEventListener("click", function () { selectSession(point.session); });
      circle.addEventListener("keydown", function (event) {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectSession(point.session); }
      });
      if (visible.length <= 6 || index % Math.ceil(visible.length / 6) === 0 || index === points.length - 1) {
        add("text", { x: point.x, y: 210, "text-anchor": "middle", "class": "date-label" }, formatDate(point.session.date, { day: "numeric", month: "short" }));
      }
    });
    add("text", { x: left, y: 12, "class": "axis-title" }, metricTitle() + " (" + metricUnit() + ")");
    if (sessions.length > 6) $("#chart-caption").textContent = "Showing the 6 most recent sessions. The data table includes all " + sessions.length + ".";
    else $("#chart-caption").textContent = sessions.length === 1 ? "One recorded session; no trend yet." : "Select a point or bar for its exact set details.";
  }
  function selectSession(session) {
    selectedSession = sessionKey(session);
    renderSessionDetails(session);
    var focused = document.activeElement;
    var chartFocused = focused && focused.classList.contains("chart-hit-target");
    renderChart(sessionsForSelection());
    if (chartFocused) { var active = $("#progress-chart .is-active + .chart-hit-target"); if (active) active.focus(); }
  }
  function sessionKey(session) { return session.date + "|" + equipmentKey(session.equipment); }
  function renderSessionDetails(session) {
    var panel = $("#session-details");
    panel.replaceChildren();
    if (!session) { panel.hidden = true; return; }
    panel.hidden = false;
    var heading = document.createElement("h3");
    heading.textContent = formatDate(session.date) + " · " + session.name;
    panel.appendChild(heading);
    var meta = document.createElement("p");
    meta.textContent = session.equipment + " · " + formatNumber(session.metrics.totalSets) + " sets · " + formatNumber(session.metrics.totalReps) + " reps";
    panel.appendChild(meta);
    var list = document.createElement("ol");
    list.className = "set-breakdown";
    session.sets.forEach(function (set, index) {
      var item = document.createElement("li");
      item.textContent = "Set " + (index + 1) + " · " + (session.metrics.bodyweight ? "Bodyweight" : set.kg === "" ? "Weight not recorded" : formatNumber(Number(set.kg)) + " kg") + " · " + set.reps + " reps";
      list.appendChild(item);
    });
    panel.appendChild(list);
  }
  function renderDataTable(sessions) {
    var body = $("#session-table-body");
    body.replaceChildren();
    sessions.slice().reverse().forEach(function (session) {
      var row = document.createElement("tr");
      var cells = [
        formatDate(session.date),
        session.equipment,
        formatNumber(session.metrics.totalSets),
        formatNumber(session.metrics.totalReps),
        session.metrics.averageWeight === null ? "Not recorded" : formatNumber(session.metrics.averageWeight) + " kg",
        session.metrics.totalVolume === null ? (session.metrics.bodyweight ? "N/A" : "Not recorded") : formatNumber(session.metrics.totalVolume) + " kg·reps"
      ];
      cells.forEach(function (value) { var cell = document.createElement("td"); cell.textContent = value; row.appendChild(cell); });
      var actionCell = document.createElement("td");
      var view = document.createElement("button");
      view.type = "button"; view.className = "text-button"; view.textContent = "View sets";
      view.addEventListener("click", function () { selectSession(session); $("#session-details").scrollIntoView({ block: "nearest", behavior: "smooth" }); });
      actionCell.appendChild(view); row.appendChild(actionCell); body.appendChild(row);
    });
  }
  function renderAnalytics() {
    var names = exerciseOptions();
    var exerciseSelect = $("#analytics-exercise");
    populateSelect(exerciseSelect, names.map(function (name) { return { value: name, label: name }; }), selectedExercise);
    selectedExercise = exerciseSelect.value || "";
    var equipmentSelect = $("#analytics-equipment");
    var variations = [];
    allWorkoutRecords().forEach(function (record) {
      if (nameKey(record.exercise.name) !== nameKey(selectedExercise)) return;
      var equipment = normalizeText(record.exercise.equipment) || "Not specified";
      if (!variations.some(function (known) { return equipmentKey(known) === equipmentKey(equipment); })) variations.push(equipment);
    });
    var equipmentOptions = [{ value: "all", label: "All equipment" }].concat(variations.map(function (equipment) { return { value: equipment, label: equipment }; }));
    populateSelect(equipmentSelect, equipmentOptions, selectedEquipment);
    selectedEquipment = equipmentSelect.value || "all";
    var noExercise = !selectedExercise;
    ["#analytics-equipment"].forEach(function (selector) { $(selector).disabled = noExercise; });
    $("#chart-controls").hidden = false;
    $("#progress-title").hidden = noExercise;
    $("#range-label").hidden = noExercise;
    $("#chart-caption").textContent = "";
    $("#chart-empty").hidden = false;
    $("#progress-chart").setAttribute("hidden", "");
    $("#metric-overview").hidden = noExercise;
    $("#chart-visualization").hidden = noExercise;
    $("#session-data").hidden = noExercise;
    $("#analytics-actions").hidden = noExercise;
    $("#download-analytics").disabled = noExercise;
    if (noExercise) {
      $("#analytics-empty").hidden = false;
      $("#analytics-empty").textContent = "Log a completed set to explore your history.";
      renderSessionDetails(null);
      return;
    }
    $("#analytics-empty").hidden = true;
    var sessions = sessionsForSelection();
    $("#download-analytics").disabled = sessions.length === 0;
    $("#analytics-actions").hidden = sessions.length === 0;
    renderMetricOverview(sessions);
    var mixedVariations = new Set(sessions.map(function (session) { return equipmentKey(session.equipment); })).size > 1;
    var hasVolume = !mixedVariations && sessions.some(function (session) { return session.metrics.totalVolume !== null; });
    var hasWeight = !mixedVariations && sessions.some(function (session) { return session.metrics.averageWeight !== null; });
    $('.metric-tab[data-metric="volume"]').disabled = !hasVolume;
    $('.metric-tab[data-metric="weight"]').disabled = !hasWeight;
    if ((selectedMetric === "volume" && !hasVolume) || (selectedMetric === "weight" && !hasWeight)) selectedMetric = "reps";
    $$(".metric-tab").forEach(function (button) {
      var active = button.dataset.metric === selectedMetric;
      button.setAttribute("aria-pressed", active ? "true" : "false");
      button.tabIndex = active ? 0 : -1;
    });
    $("#progress-title").hidden = false;
    $("#progress-title").textContent = selectedExercise + " · " + metricTitle();
    $("#range-label").textContent = rangeDefinition().label;
    $("#range-label").hidden = false;
    $("#chart-visualization").hidden = false;
    $("#chart-empty").hidden = sessions.length > 0;
    if (!sessions.length) {
      $("#chart-empty").textContent = "No completed sessions for this exercise and equipment in " + rangeDefinition().label.toLowerCase() + ".";
      renderDataTable([]);
      renderSessionDetails(null);
      $("#session-data").hidden = true;
      return;
    }
    var current = sessions.find(function (session) { return sessionKey(session) === selectedSession; }) || sessions[sessions.length - 1];
    selectedSession = sessionKey(current);
    renderChart(sessions);
    renderSessionDetails(current);
    renderDataTable(sessions);
    $("#session-data").hidden = false;
  }
  function setRangeFromControl() {
    selectedRange = $("#date-range").value;
    selectedSession = null;
    renderAnalytics();
    renderSummary();
  }
  function rangeDates(range) {
    var dates = [];
    if (!range || !parseDate(range.start) || !parseDate(range.end)) return dates;
    var current = range.start;
    while (current <= range.end) {
      dates.push(current);
      current = shiftDate(current, 1);
    }
    return dates;
  }
  function summaryGroups(records) {
    var groups = {};
    records.forEach(function (record) {
      var key = JSON.stringify([nameKey(record.exercise.name), equipmentKey(record.exercise.equipment)]);
      if (!groups[key]) groups[key] = { name: record.exercise.name, equipment: record.exercise.equipment, entries: [] };
      groups[key].entries.push(record);
    });
    return Object.keys(groups).map(function (key) {
      var group = groups[key];
      group.metrics = calculateRecords(group.entries);
      return group;
    }).sort(function (a, b) { return a.name.localeCompare(b.name); });
  }
  function renderSummaryCalendar(range) {
    var grid = $("#summary-calendar");
    grid.replaceChildren();
    var start = range.start < shiftDate(range.end, -34) ? shiftDate(range.end, -34) : range.start;
    var visibleDates = rangeDates({start: start, end: range.end});
    visibleDates.forEach(function (date) {
      var cell = document.createElement("span");
      var future = date > todayKey();
      var logged = validWorkoutDate(date);
      cell.className = "calendar-day " + (future ? "is-upcoming" : logged ? "has-workout" : "no-workout");
      cell.textContent = (future ? "↗ " : (logged ? "✓ " : "– ")) + formatDate(date, { day: "numeric" });
      cell.title = formatDate(date) + (future ? " · upcoming" : logged ? " · workout logged" : " · no workout logged");
      cell.setAttribute("aria-label", cell.title);
      grid.appendChild(cell);
    });
    $("#calendar-caption").textContent = start !== range.start
      ? "✓ workout · – no workout · ↗ upcoming. Latest 35 days shown for this range."
      : "✓ workout · – no workout · ↗ upcoming.";
  }
  function renderSummary() {
    var range = rangeDefinition();
    summaryRange = range;
    $("#summary-dates").textContent = formatDate(range.start) + " – " + formatDate(range.end);
    $("#summary-period-label").textContent = range.label + (range.historical ? " · historical range" : " · in progress");
    var records = allWorkoutRecords().filter(function (record) { return inRange(record.date, range); });
    var metrics = calculateRecords(records);
    var workoutDays = {};
    records.forEach(function (record) { workoutDays[record.date] = true; });
    var exerciseCount = {};
    records.forEach(function (record) { exerciseCount[nameKey(record.exercise.name)] = true; });
    $("#summary-workout-days").textContent = String(Object.keys(workoutDays).length);
    $("#summary-exercises").textContent = String(Object.keys(exerciseCount).length);
    $("#summary-sets").textContent = String(metrics.totalSets);
    $("#summary-reps").textContent = String(metrics.totalReps);
    renderSummaryCalendar(range);
    var list = $("#summary-exercises-list");
    list.replaceChildren();
    summaryGroups(records).forEach(function (group) {
      var item = document.createElement("details");
      item.className = "summary-exercise";
      var summary = document.createElement("summary");
      var name = document.createElement("strong");
      name.textContent = group.name;
      var equipment = document.createElement("span");
      equipment.className = "summary-equipment";
      equipment.textContent = group.equipment;
      var facts = document.createElement("span");
      facts.className = "summary-facts";
      facts.textContent = formatNumber(group.metrics.totalSets) + " sets · " + formatNumber(group.metrics.totalReps) + " reps · " + (group.metrics.averageWeight === null ? "weight not recorded" : "avg " + formatNumber(group.metrics.averageWeight) + " kg");
      summary.append(name, equipment, facts);
      item.appendChild(summary);
      var more = document.createElement("div");
      more.className = "summary-more";
      more.textContent = group.entries.length + (group.entries.length === 1 ? " session" : " sessions") + (group.metrics.highestWeight === null ? "" : " · highest " + formatNumber(group.metrics.highestWeight) + " kg");
      item.appendChild(more);
      list.appendChild(item);
    });
    $("#summary-empty").hidden = records.length > 0;
    $("#summary-empty").textContent = records.length ? "" : "No completed exercises in this date range. Incomplete drafts are kept but excluded from totals.";
    $("#download-summary").disabled = !records.length;
    $("#download-summary").hidden = !records.length;
  }
  function renderDayAndRefresh() {
    renderDay();
  }
  function restoreDeleted() {
    if (!pendingUndo) return;
    if (selectedDate !== pendingUndo.date) selectedDate = pendingUndo.date;
    var target = getDay(pendingUndo.date);
    target.exercises.splice(Math.min(pendingUndo.index, target.exercises.length), 0, pendingUndo.exercise);
    pendingUndo = null;
    renderUndo();
    renderDayAndRefresh();
  }
  function css(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
  function roundedRect(ctx, x, y, width, height, radius) {
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
  }
  function fitText(ctx, value, maxWidth) {
    var label = text(value);
    if (ctx.measureText(label).width <= maxWidth) return label;
    while (label.length > 1 && ctx.measureText(label + "…").width > maxWidth) label = label.slice(0, -1);
    return label + "…";
  }
  function canvasBase(width, height, title, subtitle) {
    var scale = 2, canvas = document.createElement("canvas");
    canvas.width = width * scale;
    canvas.height = height * scale;
    var ctx = canvas.getContext("2d");
    ctx.scale(scale, scale);
    ctx.fillStyle = css("--card") || "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = css("--ink") || "#111";
    ctx.font = "600 24px " + (css("--display") || "system-ui");
    ctx.fillText(fitText(ctx, title, width - 48), 24, 38);
    ctx.fillStyle = css("--muted") || "#777";
    ctx.font = "13px " + (css("--body") || "system-ui");
    ctx.fillText(fitText(ctx, subtitle, width - 48), 24, 60);
    return { canvas: canvas, context: ctx };
  }
  function drawSnapshot() {
    var records = allWorkoutRecords().filter(function (record) { return record.date === selectedDate; });
    var height = 118 + records.reduce(function (sum, record) { return sum + Math.max(48, record.metrics.totalSets * 24 + 26); }, 0);
    var base = canvasBase(700, height, "Workout · " + formatDate(selectedDate), "Completed sets and recorded details");
    var ctx = base.context, y = 92;
    records.forEach(function (record) {
      ctx.fillStyle = css("--chip") || "#f1f2f4";
      roundedRect(ctx, 24, y, 652, Math.max(42, record.metrics.totalSets * 24 + 26), 10); ctx.fill();
      ctx.fillStyle = css("--ink") || "#111";
      ctx.font = "600 15px " + (css("--body") || "system-ui");
      ctx.fillText(fitText(ctx, record.exercise.name + " · " + record.exercise.equipment, 620), 36, y + 22);
      ctx.font = "13px " + (css("--body") || "system-ui");
      record.metrics.sets.forEach(function (set, index) {
        var weight = set.weightRecorded ? formatNumber(set.kg) + " kg" : (record.metrics.bodyweight ? "Bodyweight" : "Weight not recorded");
        ctx.fillText("Set " + (index + 1) + " · " + weight + " · " + set.reps + " reps", 36, y + 42 + index * 19);
      });
      y += Math.max(48, record.metrics.totalSets * 24 + 26);
    });
    if (!records.length) {
      ctx.fillStyle = css("--muted") || "#777"; ctx.font = "14px system-ui";
      ctx.fillText("No completed sets recorded.", 24, y);
    }
    return base.canvas;
  }
  function drawAnalyticsSnapshot() {
    var allSessions = sessionsForSelection();
    var sessions = allSessions.slice(-6);
    var values = sessions.map(function (session) { return metricValue(session); }).filter(function (value) { return value !== null; });
    var width = 760, height = 440;
    var base = canvasBase(width, height, selectedExercise + " · " + metricTitle(), rangeDefinition().label + " · " + formatDate(rangeDefinition().start) + " – " + formatDate(rangeDefinition().end) + (allSessions.length > 6 ? " · Latest 6 shown" : ""));
    var ctx = base.context;
    var left = 64, right = width - 28, top = 102, bottom = 330;
    var max = values.length ? Math.max.apply(null, values) : 1;
    var scaleMax = max > 0 ? max * 1.15 : 1;
    ctx.strokeStyle = css("--line") || "#ddd";
    ctx.fillStyle = css("--muted") || "#777";
    ctx.font = "12px system-ui";
    for (var i = 0; i <= 4; i++) {
      var y = top + (bottom - top) * i / 4;
      ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke();
      ctx.textAlign = "right";
      ctx.fillText(formatNumber(scaleMax * (4 - i) / 4), left - 8, y + 4);
    }
    var band = (right - left) / Math.max(sessions.length, 1), points = [];
    sessions.forEach(function (session, index) {
      var value = metricValue(session);
      if (value === null) return;
      var x = left + band * (index + 0.5), y = bottom - (bottom - top) * value / scaleMax;
      points.push({ x: x, y: y, value: value, session: session, index: index });
    });
    if (selectedMetric === "weight") {
      ctx.strokeStyle = css("--accent") || "#3b5bdb"; ctx.lineWidth = 3; ctx.beginPath();
      points.forEach(function (point, index) {
        if (index && point.index === points[index - 1].index + 1) ctx.lineTo(point.x, point.y);
        else ctx.moveTo(point.x, point.y);
      });
      ctx.stroke();
    } else {
      ctx.fillStyle = css("--accent") || "#3b5bdb";
      var barWidth = Math.max(10, Math.min(28, band * 0.5));
      points.forEach(function (point) { roundedRect(ctx, point.x - barWidth / 2, point.y, barWidth, Math.max(1, bottom - point.y), 4); ctx.fill(); });
    }
    ctx.textAlign = "center"; ctx.fillStyle = css("--muted") || "#777"; ctx.font = "11px system-ui";
    points.forEach(function (point) {
      ctx.fillStyle = css("--accent") || "#3b5bdb";
      ctx.beginPath(); ctx.arc(point.x, point.y, 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = css("--muted") || "#777";
      ctx.fillText(formatDate(point.session.date, { day: "numeric", month: "short" }), point.x, bottom + 22);
    });
    var totals = calculateRecords(allSessions.reduce(function (all, session) { return all.concat(session.entries); }, []));
    ctx.textAlign = "left"; ctx.fillStyle = css("--ink") || "#111"; ctx.font = "600 14px system-ui";
    ctx.fillText(formatNumber(totals.totalSets) + " sets  ·  " + formatNumber(totals.totalReps) + " reps  ·  " + (totals.totalVolume === null ? "Volume not applicable / not recorded" : formatNumber(totals.totalVolume) + " kg·reps"), 24, 400);
    return base.canvas;
  }
  function drawSummarySnapshot() {
    var range = summaryRange || rangeDefinition();
    var records = allWorkoutRecords().filter(function (record) { return inRange(record.date, range); });
    var groups = summaryGroups(records);
    var metrics = calculateRecords(records);
    var height = 168 + Math.max(1, groups.length) * 54;
    var base = canvasBase(760, height, "Workout summary", range.label + " · " + formatDate(range.start) + " – " + formatDate(range.end));
    var ctx = base.context;
    var workoutDays = {};
    records.forEach(function (record) { workoutDays[record.date] = true; });
    ctx.fillStyle = css("--ink") || "#111"; ctx.font = "600 16px system-ui";
    ctx.fillText(Object.keys(workoutDays).length + " workout days  ·  " + formatNumber(metrics.totalSets) + " sets  ·  " + formatNumber(metrics.totalReps) + " reps", 24, 92);
    var y = 112;
    groups.forEach(function (group) {
      ctx.fillStyle = css("--chip") || "#f1f2f4"; roundedRect(ctx, 24, y, 712, 44, 8); ctx.fill();
      ctx.fillStyle = css("--ink") || "#111"; ctx.font = "600 14px system-ui";
      ctx.fillText(fitText(ctx, group.name + " · " + group.equipment, 680), 36, y + 18);
      ctx.fillStyle = css("--muted") || "#777"; ctx.font = "12px system-ui";
      ctx.fillText(formatNumber(group.metrics.totalSets) + " sets · " + formatNumber(group.metrics.totalReps) + " reps · " + (group.metrics.averageWeight === null ? "Weight not recorded" : "avg " + formatNumber(group.metrics.averageWeight) + " kg"), 36, y + 36);
      y += 52;
    });
    return base.canvas;
  }
  function downloadCanvas(canvas, filename, successMessage) {
    try {
      canvas.toBlob(function (blob) {
        if (!blob) { setStatus("The image could not be created. Try again.", "error"); return; }
        var url = URL.createObjectURL(blob), anchor = document.createElement("a");
        anchor.href = url; anchor.download = filename;
        document.body.appendChild(anchor); anchor.click(); anchor.remove();
        window.setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
        setStatus(successMessage, "saved");
      }, "image/png");
    } catch (error) {
      setStatus("The image could not be downloaded by this browser.", "error");
    }
  }
  function backupPayload() {
    var storedDays = Object.create(null);
    Object.keys(days).forEach(function (key) { if (dayHasData(days[key])) storedDays[key] = days[key]; });
    return { app: "Gym Log", version: 3, exportedAt: new Date().toISOString(), days: storedDays, exerciseNames: exerciseNames, favorites: favoriteNames };
  }
  function downloadBackup() {
    var blob = new Blob([JSON.stringify(backupPayload(), null, 2)], { type: "application/json" });
    var url = URL.createObjectURL(blob), anchor = document.createElement("a");
    anchor.href = url; anchor.download = "gym-log-backup-" + todayKey() + ".json";
    document.body.appendChild(anchor); anchor.click(); anchor.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
    setStatus("Workout backup downloaded.", "saved");
  }
  function restoreBackup(file) {
    if (storageLocked) { setStatus(storageProblem, "error"); return; }
    var reader = new FileReader();
    reader.onerror = function () { setStatus("Backup file could not be read.", "error"); };
    reader.onload = function () {
      try {
        var input = JSON.parse(text(reader.result));
        var importedDays = input && input.version === 3 && input.days && typeof input.days === "object" ? input.days : input;
        if (!importedDays || typeof importedDays !== "object" || Array.isArray(importedDays)) throw new Error("Unsupported backup format");
        var importedKeys = Object.keys(importedDays);
        if ((input && input.version !== undefined && input.version !== 3) ||
            !importedKeys.every(function (date) { return parseDate(date) && importedDays[date] && Array.isArray(importedDays[date].exercises); })) {
          throw new Error("Unsupported backup format");
        }
        var before = JSON.stringify(days), namesBefore = exerciseNames.slice(), favoritesBefore = favoriteNames.slice();
        Object.keys(importedDays).forEach(function (date) {
          if (!parseDate(date) || !importedDays[date] || !Array.isArray(importedDays[date].exercises)) return;
          var incoming = normalizeDay(importedDays[date], date, !input || input.version !== 3);
          if (!days[date]) { days[date] = incoming; return; }
          var existingIds = {};
          days[date].exercises.forEach(function (exercise) { existingIds[exercise.id] = true; });
          incoming.exercises.forEach(function (exercise) {
            if (existingIds[exercise.id]) return;
            days[date].exercises.push(exercise);
            existingIds[exercise.id] = true;
          });
          if (!days[date].session.heartRate) days[date].session.heartRate = incoming.session.heartRate;
          if (!days[date].session.duration) days[date].session.duration = incoming.session.duration;
          if (!days[date].session.legacyCalories) days[date].session.legacyCalories = incoming.session.legacyCalories;
        });
        if (input && Array.isArray(input.exerciseNames)) {
          input.exerciseNames.forEach(function (name) {
            var clean = normalizeText(name);
            if (clean && !exerciseNames.some(function (known) { return nameKey(known) === nameKey(clean); })) exerciseNames.push(clean);
          });
        }
        if (input && Array.isArray(input.favorites)) {
          input.favorites.forEach(function (name) {
            var clean = normalizeText(name);
            if (clean && !favoriteNames.some(function (known) { return nameKey(known) === nameKey(clean); })) favoriteNames.push(clean);
          });
        }
        if (!saveStore()) { days = JSON.parse(before); exerciseNames = namesBefore; favoriteNames = favoritesBefore; recordsCache = null; return; }
        try { localStorage.setItem(NAMES_KEY, JSON.stringify(exerciseNames)); } catch (error) { setStatus("Workout restored, but exercise suggestions could not be saved.", "error"); }
        try { localStorage.setItem(FAVORITES_KEY, JSON.stringify(favoriteNames)); } catch (error) { setStatus("Workout restored, but favorites could not be saved.", "error"); }
        renderDay();
        setStatus("Backup merged. Existing workouts were kept; duplicate records were skipped.", "saved");
      } catch (error) {
        setStatus("That file is not a valid Gym Log backup. No records were imported.", "error");
      }
    };
    reader.readAsText(file);
  }
  function bindEvents() {
    $("#workout-date").addEventListener("change", function () {
      if (this.value && this.value <= todayKey()) { selectedDate = this.value; renderDay(); }
      else this.value = selectedDate;
    });
    $("#add-exercise").addEventListener("click", function () {
      var current = getDay(selectedDate);
      attemptedAdd = true;
      var invalid = current.exercises.some(function (exercise) { return !!validateExercise(exercise); });
      if (invalid) {
        renderDay();
        var incomplete = $$(".exercise-row").find(function (row) { return !!$(".row-validation", row).textContent; });
        if (incomplete) incomplete.scrollIntoView({ block: "nearest", behavior: "smooth" });
        return;
      }
      rememberNames(current.exercises);
      current.exercises.push(blankExercise());
      renderDay();
      var input = $(".exercise-name", $("#exercise-list").lastElementChild);
      if (input) input.focus();
    });
    $("#analytics-exercise").addEventListener("change", function () {
      selectedExercise = this.value; selectedEquipment = "all"; selectedSession = null; renderAnalytics();
    });
    $("#analytics-equipment").addEventListener("change", function () {
      selectedEquipment = this.value; selectedSession = null; renderAnalytics();
    });
    $("#date-range").addEventListener("change", setRangeFromControl);
    $$(".metric-tab").forEach(function (button) {
      button.addEventListener("click", function () { if (!button.disabled) { selectedMetric = button.dataset.metric; renderAnalytics(); } });
      button.addEventListener("keydown", function (event) {
        var tabs = $$(".metric-tab").filter(function (tab) { return !tab.disabled; });
        var index = tabs.indexOf(button);
        var next = null;
        if (event.key === "ArrowRight") next = tabs[(index + 1) % tabs.length];
        else if (event.key === "ArrowLeft") next = tabs[(index + tabs.length - 1) % tabs.length];
        else if (event.key === "Home") next = tabs[0];
        else if (event.key === "End") next = tabs[tabs.length - 1];
        if (next) { event.preventDefault(); next.focus(); next.click(); }
      });
    });
    $("#duration").addEventListener("input", function () {
      getDay(selectedDate).session.duration = this.value; refresh();
    });
    $("#heart-rate").addEventListener("input", function () {
      getDay(selectedDate).session.heartRate = this.value; refresh();
    });
    $("#undo-button").addEventListener("click", restoreDeleted);
    $("#download-day").addEventListener("click", function () {
      if (this.disabled) return;
      downloadCanvas(drawSnapshot(), "gym-workout-" + selectedDate + ".png", "Workout image downloaded.");
    });
    $("#download-analytics").addEventListener("click", function () {
      if (this.disabled) return;
      downloadCanvas(drawAnalyticsSnapshot(), "gym-progress-" + selectedRange + ".png", "Progress image downloaded.");
    });
    $("#download-summary").addEventListener("click", function () {
      if (this.disabled) return;
      downloadCanvas(drawSummarySnapshot(), "gym-summary-" + selectedRange + ".png", "Summary image downloaded.");
    });
    $("#backup-download").addEventListener("click", downloadBackup);
    $("#backup-file").addEventListener("change", function () {
      if (this.files && this.files[0]) restoreBackup(this.files[0]);
      this.value = "";
    });
    $("#backup-restore").addEventListener("click", function () { $("#backup-file").click(); });
    $("#summary-jump").addEventListener("click", function () { $("#workout-summary").scrollIntoView({ behavior: "smooth" }); });
    $("#theme-toggle").addEventListener("click", function () {
      var root = document.documentElement;
      var dark = root.dataset.theme ? root.dataset.theme === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
      var next = dark ? "light" : "dark";
      root.dataset.theme = next;
      try { localStorage.setItem(THEME_KEY, next); }
      catch (error) { setStatus("Theme changed, but the preference could not be saved.", "error"); }
      updateThemeButton();
    });
  }
  function updateThemeButton() {
    var root = document.documentElement, button = $("#theme-toggle");
    var saved = root.dataset.theme;
    var dark = saved ? saved === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
    button.textContent = dark ? "☼" : "☾";
    button.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
  }
  function loadTheme() {
    try {
      var saved = localStorage.getItem(THEME_KEY);
      if (saved === "dark" || saved === "light") document.documentElement.dataset.theme = saved;
    } catch (error) {
      setStatus("Theme preference is unavailable; using your device setting.", "error");
    }
    updateThemeButton();
    var system = window.matchMedia("(prefers-color-scheme: dark)");
    if (system.addEventListener) system.addEventListener("change", updateThemeButton);
  }
  function start() {
    loadTheme();
    loadNames();
    loadFavorites();
    loadStore();
    Object.keys(days).forEach(function (key) { rememberNames(days[key].exercises || []); });
    bindEvents();
    $("#date-range").value = selectedRange;
    $("#analytics-exercise").replaceChildren();
    renderDay();
    loadCatalogue();
  }
  start();
})();
