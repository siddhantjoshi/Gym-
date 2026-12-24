/* Exercise validation, volume/average math, PR delta, weekly streak, and muscle split */

import {
  MAX_SETS,
  averageRounded,
  equipmentKey,
  formatDate,
  isBodyweight,
  mondayOf,
  nameKey,
  normalizeText,
  numeric,
  parseDate,
  shiftDate,
  todayKey,
  weekDates
} from "./utils.js";
import { getHistory, getLastLift, state } from "./storage.js";
import { canonicalName, muscleFor } from "./catalogue.js";

export function completedSets(exercise) {
  const bodyweight = isBodyweight(exercise.equipment);
  return (exercise.sets || [])
    .map(set => {
      const reps = numeric(set.reps, false);
      const kg = bodyweight || set.kg === "" ? null : numeric(set.kg, true);
      const weightInvalid = !bodyweight && set.kg !== "" && (kg === null || kg < 0);
      return {
        reps: reps !== null && reps > 0 ? reps : null,
        kg: kg !== null && kg >= 0 ? kg : null,
        weightRecorded: !bodyweight && set.kg !== "" && kg !== null && kg >= 0,
        invalid: weightInvalid
      };
    })
    .filter(set => set.reps !== null && !set.invalid);
}

export function calculateExercise(exercise) {
  const sets = completedSets(exercise);
  const bodyweight = isBodyweight(exercise.equipment);
  const weights = bodyweight ? [] : sets.filter(s => s.weightRecorded).map(s => s.kg);
  let volume = null;

  if (!bodyweight && sets.length && weights.length === sets.length) {
    volume = sets.reduce((sum, s) => sum + s.kg * s.reps, 0);
  }

  return {
    totalSets: sets.length,
    totalReps: sets.reduce((sum, s) => sum + s.reps, 0),
    highestWeight: weights.length ? Math.max(...weights) : null,
    averageWeight: weights.length ? weights.reduce((sum, kg) => sum + kg, 0) / weights.length : null,
    totalVolume: volume,
    bodyweight,
    sets
  };
}

export function calculateRecords(records) {
  const sets = [];
  records.forEach(record => {
    record.metrics.sets.forEach(set => {
      sets.push({
        reps: set.reps,
        kg: set.kg,
        weightRecorded: set.weightRecorded,
        equipment: record.exercise.equipment
      });
    });
  });

  const bw = records.length > 0 && records.every(r => isBodyweight(r.exercise.equipment));
  const allExternal = records.length > 0 && records.every(r => !isBodyweight(r.exercise.equipment));
  const variations = new Set(records.map(r => equipmentKey(r.exercise.equipment)));
  const weights =
    variations.size > 1
      ? []
      : sets.filter(s => s.weightRecorded && !isBodyweight(s.equipment)).map(s => s.kg);

  let volume = null;
  if (allExternal && variations.size === 1 && sets.length && sets.every(s => s.weightRecorded)) {
    volume = sets.reduce((sum, s) => sum + s.kg * s.reps, 0);
  }

  return {
    totalSets: sets.length,
    totalReps: sets.reduce((sum, s) => sum + s.reps, 0),
    highestWeight: weights.length ? Math.max(...weights) : null,
    averageWeight: weights.length ? weights.reduce((sum, kg) => sum + kg, 0) / weights.length : null,
    totalVolume: volume,
    bodyweight: bw,
    mixedEquipment: variations.size > 1
  };
}

export function validateExercise(exercise) {
  if (!normalizeText(exercise.name)) return "Add an exercise name.";
  if (!normalizeText(exercise.equipment)) return "Choose the equipment used.";
  const sets = exercise.sets || [];
  if (!sets.length || sets.length > MAX_SETS) return `Enter 1–${MAX_SETS} sets.`;

  let hasInvalidWeight = false;
  for (const set of sets) {
    const reps = numeric(set.reps, false);
    if (reps === null || reps < 1) return "Enter whole-number reps (at least 1) for every set.";
    if (!isBodyweight(exercise.equipment)) {
      const kg = numeric(set.kg, true);
      if (kg === null || kg < 0) hasInvalidWeight = true;
    }
  }
  return hasInvalidWeight ? "Enter weight (0 or more)." : "";
}

// Returns positive weight delta (> 0) if this lift beats the previous recorded max
export function prDeltaFor(exercise, date) {
  if (!normalizeText(exercise.name) || isBodyweight(exercise.equipment)) return null;
  const metrics = calculateExercise(exercise);
  if (metrics.highestWeight === null) return null;

  const last = getLastLift(canonicalName(exercise.name), exercise.equipment);
  if (!last) return null;

  const baseline = last.date === date ? last.prevMaxKg : last.maxKg;
  if (baseline === null || baseline === undefined) return null;

  const delta = Math.round((metrics.highestWeight - baseline) * 1000) / 1000;
  return delta > 0 ? delta : null;
}

// Counts consecutive logged weeks ending at the current (or most recent archived) week
export function weeklyStreak(hasCurrentWeekLogs = false) {
  const weekSet = new Set(getHistory().map(h => h.week));
  const currentMonday = mondayOf(todayKey());
  if (hasCurrentWeekLogs) weekSet.add(currentMonday);
  if (!weekSet.size) return 0;

  let cursor = weekSet.has(currentMonday) ? currentMonday : shiftDate(currentMonday, -7);
  let streak = 0;
  while (weekSet.has(cursor)) {
    streak++;
    cursor = shiftDate(cursor, -7);
  }
  return streak;
}

export function recordsForDates(dates) {
  const today = todayKey();
  const records = [];
  dates.forEach(date => {
    if (date > today || !state.days[date]) return;
    (state.days[date].exercises || []).forEach(exercise => {
      if (validateExercise(exercise)) return;
      const metrics = calculateExercise(exercise);
      if (metrics.totalSets) records.push({ date, exercise, metrics });
    });
  });
  return records;
}

export function allWorkoutRecords() {
  return recordsForDates(Object.keys(state.days).sort().filter(parseDate));
}

export function weekRecords() {
  return recordsForDates(weekDates());
}

export function validWorkoutDate(key) {
  if (key > todayKey()) return false;
  const source = key >= mondayOf(todayKey()) ? weekRecords() : allWorkoutRecords();
  return source.some(record => record.date === key);
}

export function summaryGroups(records) {
  const groups = {};
  records.forEach(record => {
    const canonical = canonicalName(record.exercise.name);
    const key = JSON.stringify([nameKey(canonical), equipmentKey(record.exercise.equipment)]);
    if (!groups[key]) {
      groups[key] = {
        name: canonical,
        equipment: record.exercise.equipment,
        muscle: muscleFor(canonical),
        hasPr: false,
        entries: []
      };
    }
    if (prDeltaFor(record.exercise, record.date) !== null) groups[key].hasPr = true;
    groups[key].entries.push(record);
  });

  return Object.keys(groups)
    .map(key => {
      const group = groups[key];
      group.metrics = calculateRecords(group.entries);
      return group;
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function muscleSplit(records) {
  const counts = new Map();
  let totalSets = 0;

  records.forEach(record => {
    const muscle = muscleFor(record.exercise.name) || "Other";
    counts.set(muscle, (counts.get(muscle) || 0) + record.metrics.totalSets);
    totalSets += record.metrics.totalSets;
  });

  if (!totalSets) return [];

  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([muscle, sets]) => ({
      muscle,
      sets,
      percent: Math.round((sets / totalSets) * 100)
    }));
}

export function summaryModel(customDates) {
  const dates = customDates || weekDates().filter(d => d <= todayKey());
  const records = customDates ? recordsForDates(dates) : weekRecords();
  const groups = summaryGroups(records);
  const metrics = calculateRecords(records);
  const split = muscleSplit(records);

  const workoutDays = new Set(records.map(r => r.date));
  const stats = [
    ["Workout days", workoutDays.size],
    ["Exercises", new Set(records.map(r => nameKey(canonicalName(r.exercise.name)))).size],
    ["Sets", metrics.totalSets],
    ["Reps", metrics.totalReps]
  ];

  const sessions = dates.filter(d => state.days[d]).map(d => state.days[d].session);
  const durations = sessions.map(s => numeric(s.duration, false)).filter(v => v !== null);
  const calories = sessions.map(s => numeric(s.legacyCalories, false)).filter(v => v !== null);
  const rates = sessions.map(s => numeric(s.heartRate, false)).filter(v => v !== null && v > 0);

  const avgDuration = averageRounded(durations);
  const avgCalories = averageRounded(calories);
  const avgBpm = averageRounded(rates);

  if (avgDuration !== null) stats.push(["Avg. min", avgDuration]);
  if (avgCalories !== null) stats.push(["Avg. kcal", avgCalories]);
  if (avgBpm !== null) stats.push(["Avg. BPM", avgBpm]);

  const start = dates[0] || mondayOf(todayKey());
  const end = dates[dates.length - 1] || todayKey();

  return {
    period: `${formatDate(start, { day: "numeric", month: "short" })} – ${formatDate(end, { day: "numeric", month: "short" })}`,
    anchorDate: start,
    loggedDates: workoutDays,
    streak: weeklyStreak(workoutDays.size > 0),
    stats,
    averages: { duration: avgDuration, calories: avgCalories, heartRate: avgBpm },
    muscleSplit: split,
    groups
  };
}
