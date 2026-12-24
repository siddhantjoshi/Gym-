/* Local storage persistence, v2 migration, last-lift memory, 8-week history, and weekly auto-flush */

import {
  DEFAULT_BAR_WEIGHT,
  MAX_SETS,
  canonicalEquipment,
  clampBarWeight,
  equipmentKey,
  id,
  integerCount,
  isBarbell,
  isBodyweight,
  mondayOf,
  nameKey,
  normalizeEffort,
  normalizeText,
  parseDate,
  text,
  todayKey
} from "./utils.js";

export const DATA_KEY = "gymlog:v3";
export const LEGACY_KEY = "gymlog:v2";
export const BACKUP_KEY = "gymlog:v2:backup";
export const THEME_KEY = "gymlog:theme";
export const NAMES_KEY = "gymlog:exercise-names";
export const LAST_LIFT_KEY = "gymlog:last-lift";
export const HISTORY_KEY = "gymlog:history";
export const MAX_HISTORY_WEEKS = 8;

export const state = {
  days: Object.create(null),
  exerciseNames: [],
  lastLifts: Object.create(null),
  history: [],
  storageLocked: false,
  storageProblem: "",
  lastSavedRaw: null
};

let statusCallback = null;
export function onStatusChange(fn) {
  statusCallback = fn;
}

function notifyStatus(message, kind = "info") {
  if (statusCallback) statusCallback(message, kind);
}

function lockStorage(message) {
  state.storageLocked = true;
  state.storageProblem = message;
  notifyStatus(message, "error");
}

export function blankSet() {
  return { reps: "", kg: "" };
}

export function blankExercise() {
  return {
    id: id(),
    name: "",
    equipment: "Bodyweight",
    barWeight: DEFAULT_BAR_WEIGHT,
    sets: [blankSet()]
  };
}

export function blankDay() {
  return {
    exercises: [blankExercise()],
    session: { duration: "", heartRate: "", legacyCalories: "", effort: "" }
  };
}

export function isBlankExercise(exercise) {
  return (
    !normalizeText(exercise.name) &&
    isBodyweight(exercise.equipment) &&
    !(exercise.sets || []).some(set => set.reps || set.kg)
  );
}

function parseLegacyReps(value) {
  const match = /^\s*(\d+)\s*(?:[-x×*]\s*(\d+))?\s*$/i.exec(text(value));
  if (!match) return null;
  return { reps: match[1], sets: match[2] || "1" };
}

export function normalizeExercise(raw, date, index, legacy = false) {
  raw = raw && typeof raw === "object" ? raw : {};
  const equipment = canonicalEquipment(raw.equipment || raw.equip || "Bodyweight") || "Bodyweight";
  const result = {
    id: text(raw.id) || `legacy-${date}-${index}`,
    name: normalizeText(raw.name),
    equipment,
    barWeight: isBarbell(equipment) ? clampBarWeight(raw.barWeight ?? DEFAULT_BAR_WEIGHT) : DEFAULT_BAR_WEIGHT,
    sets: []
  };

  if (legacy) {
    const old = parseLegacyReps(raw.reps);
    if (old) {
      const oldCount = integerCount(old.sets);
      if (oldCount !== null && oldCount <= MAX_SETS) {
        for (let i = 0; i < oldCount; i++) {
          result.sets.push({ reps: old.reps, kg: text(raw.kg) });
        }
      }
    }
    if (!result.sets.length) result.sets.push(blankSet());
    return result;
  }

  const storedSets = Array.isArray(raw.sets) ? raw.sets : [];
  result.sets = storedSets.slice(0, MAX_SETS).map(set => ({
    reps: text(set && set.reps),
    kg: text(set && set.kg)
  }));

  if (!result.sets.length) result.sets.push(blankSet());
  return result;
}

export function normalizeDay(raw, date, legacy = false) {
  raw = raw && typeof raw === "object" ? raw : {};
  const exercises = Array.isArray(raw.exercises) ? raw.exercises : [];
  const session = raw.session && typeof raw.session === "object" ? raw.session : {};
  return {
    exercises: exercises.length
      ? exercises.map((entry, index) => normalizeExercise(entry, date, index, legacy))
      : [blankExercise()],
    session: {
      duration: text(session.duration !== undefined ? session.duration : raw.duration),
      heartRate: text(session.heartRate !== undefined ? session.heartRate : raw.hr),
      legacyCalories: text(session.legacyCalories !== undefined ? session.legacyCalories : raw.calories),
      effort: normalizeEffort(session.effort)
    }
  };
}

export function dayHasData(day) {
  return !!(
    day.session.duration ||
    day.session.heartRate ||
    day.session.legacyCalories ||
    normalizeEffort(day.session.effort) ||
    day.exercises.some(ex => !isBlankExercise(ex))
  );
}

export function getDay(key) {
  if (!state.days[key]) state.days[key] = blankDay();
  return state.days[key];
}

export function loadStore() {
  state.days = Object.create(null);
  state.storageLocked = false;
  state.storageProblem = "";
  state.lastSavedRaw = null;

  let rawV3 = null;
  try {
    rawV3 = localStorage.getItem(DATA_KEY);
  } catch (_) {
    lockStorage("Storage is unavailable. Changes will not persist.");
    return;
  }

  if (rawV3) {
    try {
      const parsed = JSON.parse(rawV3);
      const valid =
        parsed &&
        parsed.version === 3 &&
        parsed.days &&
        typeof parsed.days === "object" &&
        !Array.isArray(parsed.days) &&
        Object.keys(parsed.days).every(
          key => parseDate(key) && parsed.days[key] && Array.isArray(parsed.days[key].exercises)
        );

      if (valid) {
        Object.keys(parsed.days).forEach(key => {
          state.days[key] = normalizeDay(parsed.days[key], key, false);
        });
        state.lastSavedRaw = rawV3;
        notifyStatus("Saved on this device", "saved");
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
  let raw;
  try {
    raw = localStorage.getItem(LEGACY_KEY);
  } catch (_) {
    lockStorage("Storage is unavailable. Legacy workouts were not changed.");
    return;
  }
  if (!raw) {
    notifyStatus("Saved on this device", "saved");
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

  let legacy;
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

  Object.keys(legacy).forEach(key => {
    if (parseDate(key)) state.days[key] = normalizeDay(legacy[key], key, true);
  });

  if (saveStore()) notifyStatus("Saved on this device", "saved");
  else lockStorage("Migration could not be saved. Your original backup is preserved.");
}

export function saveStore() {
  if (state.storageLocked) {
    notifyStatus(state.storageProblem, "error");
    return false;
  }
  try {
    const storedDays = Object.create(null);
    Object.keys(state.days).forEach(key => {
      if (dayHasData(state.days[key])) storedDays[key] = state.days[key];
    });
    const raw = JSON.stringify({ version: 3, days: storedDays });
    if (raw !== state.lastSavedRaw) {
      const existing = localStorage.getItem(DATA_KEY);
      if (existing !== state.lastSavedRaw) {
        lockStorage("Another view changed the saved log. Reload to avoid overwriting existing records.");
        return false;
      }
      localStorage.setItem(DATA_KEY, raw);
      state.lastSavedRaw = raw;
    }
    notifyStatus("Saved on this device", "saved");
    return true;
  } catch (_) {
    notifyStatus("Could not save changes. Device storage may be full.", "error");
    return false;
  }
}

/* --- Permanent Exercise Names --- */
export function loadNames() {
  state.exerciseNames = [];
  try {
    const saved = JSON.parse(localStorage.getItem(NAMES_KEY) || "[]");
    if (!Array.isArray(saved)) return;
    saved.forEach(value => {
      const name = normalizeText(value);
      if (name && !state.exerciseNames.some(known => nameKey(known) === nameKey(name))) {
        state.exerciseNames.push(name);
      }
    });
  } catch (_) {
    notifyStatus("Exercise suggestions could not be loaded. Existing workouts are safe.", "error");
  }
}

export function rememberNames(exercises, promote = true) {
  const previous = state.exerciseNames.slice();
  const known = new Map(state.exerciseNames.map(name => [nameKey(name), name]));

  exercises.forEach(exercise => {
    const name = normalizeText(exercise.name);
    const key = nameKey(name);
    if (!name) return;
    if (promote) {
      known.delete(key);
      known.set(key, name);
    } else if (!known.has(key)) {
      known.set(key, name);
    }
  });

  state.exerciseNames = Array.from(known.values());
  if (JSON.stringify(previous) !== JSON.stringify(state.exerciseNames)) {
    try {
      localStorage.setItem(NAMES_KEY, JSON.stringify(state.exerciseNames));
    } catch (_) { }
  }
}

/* --- Permanent Last-Lift Memory (Survives Monday's Weekly Auto-Flush) --- */
export function liftKey(canonicalExerciseName, equipment) {
  return `${nameKey(canonicalExerciseName)}|${equipmentKey(equipment)}`;
}

export function loadLastLifts() {
  state.lastLifts = Object.create(null);
  try {
    const saved = JSON.parse(localStorage.getItem(LAST_LIFT_KEY) || "{}");
    if (saved && typeof saved === "object" && !Array.isArray(saved)) {
      Object.assign(state.lastLifts, saved);
    }
  } catch (_) { }
}

export function recordLastLift(canonicalExerciseName, equipment, metrics, date) {
  if (!canonicalExerciseName || !metrics || !metrics.totalSets) return;
  const key = liftKey(canonicalExerciseName, equipment);
  const existing = state.lastLifts[key];
  const repsList = metrics.sets.map(s => s.reps);
  const allSameReps = repsList.every(r => r === repsList[0]);
  const repsSummary = allSameReps ? `${metrics.totalSets}×${repsList[0]}` : `${metrics.totalSets} sets · ${metrics.totalReps} reps`;

  // Preserve previous session's maxKg as baseline when updating on a new date
  const prevMaxKg =
    existing && existing.date !== date
      ? existing.maxKg
      : existing
        ? existing.prevMaxKg ?? null
        : null;

  state.lastLifts[key] = {
    maxKg: metrics.highestWeight,
    prevMaxKg,
    sets: metrics.totalSets,
    repsSummary,
    date
  };

  try {
    localStorage.setItem(LAST_LIFT_KEY, JSON.stringify(state.lastLifts));
  } catch (_) { }
}

export function getLastLift(canonicalExerciseName, equipment) {
  if (!canonicalExerciseName) return null;
  return state.lastLifts[liftKey(canonicalExerciseName, equipment)] || null;
}

/* --- Lightweight 8-Week History Snapshots (Survives Monday's Auto-Flush) --- */
export function loadHistory() {
  state.history = [];
  try {
    const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    if (!Array.isArray(saved)) return;
    state.history = saved
      .filter(entry => entry && parseDate(entry.week) && entry.exercises && typeof entry.exercises === "object")
      .sort((a, b) => a.week.localeCompare(b.week))
      .slice(-MAX_HISTORY_WEEKS);
  } catch (_) { }
}

export function saveWeekSnapshot(weekStart, exercisesMap) {
  if (!parseDate(weekStart) || !exercisesMap || !Object.keys(exercisesMap).length) return;
  const idx = state.history.findIndex(entry => entry.week === weekStart);
  const snapshot = { week: weekStart, exercises: exercisesMap };

  if (idx >= 0) state.history[idx] = snapshot;
  else state.history.push(snapshot);

  state.history = state.history
    .sort((a, b) => a.week.localeCompare(b.week))
    .slice(-MAX_HISTORY_WEEKS);

  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history));
  } catch (_) { }
}

export function getHistory() {
  return state.history;
}

/* --- Weekly Auto-Flush --- */
export function oldWeekDates() {
  const currentMonday = mondayOf(todayKey());
  return Object.keys(state.days)
    .sort()
    .filter(date => parseDate(date) && date < currentMonday && dayHasData(state.days[date]));
}

export function flushOldWeeks() {
  const oldDates = oldWeekDates();
  if (!oldDates.length) return false;
  oldDates.forEach(date => { delete state.days[date]; });
  return saveStore();
}
