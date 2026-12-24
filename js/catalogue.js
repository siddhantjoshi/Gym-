/* Static exercise catalogue, fuzzy/alias autocomplete, and muscle-group lookup */

import { DEFAULT_BAR_WEIGHT, canonicalEquipment, isBarbell, nameKey, normalizeText, text } from "./utils.js";
import { state } from "./storage.js";

let catalogue = [];
const searchCache = new Map();
const canonicalCache = new Map();
let indexedCatalogue = null;

export function setCatalogue(list) {
  catalogue = Array.isArray(list) ? list : [];
  canonicalCache.clear();
  indexedCatalogue = catalogue;
}

export function getCatalogue() {
  return catalogue;
}

export async function loadCatalogue() {
  const response = await fetch("./exercises.json");
  if (!response.ok) throw new Error("Failed to load exercises.json");
  const data = await response.json();
  if (!Array.isArray(data.exercises)) throw new Error("Invalid catalogue format");
  setCatalogue(
    data.exercises.filter(
      x => x && typeof x.name === "string" && Array.isArray(x.aliases) && Array.isArray(x.equipmentTypes)
    )
  );
  return catalogue;
}

export function searchText(value) {
  const key = text(value);
  if (searchCache.has(key)) return searchCache.get(key);
  const result = normalizeText(value)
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

export function editDistanceAtMostOne(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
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

export function rankCandidate(candidate, query) {
  const terms = [candidate.name].concat(candidate.aliases || []).map(searchText).filter(Boolean);
  const queryWords = query.split(" ");
  let best = Infinity;

  terms.forEach(term => {
    const words = term.split(" ");
    if (term === query) best = Math.min(best, 0);
    else if (term.indexOf(query) === 0) best = Math.min(best, 1);
    else if (words.some(word => word.indexOf(query) === 0)) best = Math.min(best, 2);
    else if (term.indexOf(query) !== -1) best = Math.min(best, 3);
    else if (
      queryWords.length &&
      queryWords.every(qw =>
        words.some(w => w.indexOf(qw) === 0 || (qw.length >= 5 && editDistanceAtMostOne(qw, w)))
      )
    ) {
      best = Math.min(best, 4);
    }
  });
  return best;
}

function qualifiedExercise(value) {
  const q = searchText(value);
  const qualifiers = [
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

  for (const [term, equip] of qualifiers) {
    let base = "";
    if (q.startsWith(term + " ")) base = q.slice(term.length + 1);
    else if (q.endsWith(" " + term)) base = q.slice(0, -term.length - 1);
    if (!base) continue;

    const candidates = catalogue.filter(
      c =>
        searchText(c.canonicalName || c.name) === base ||
        searchText(c.name) === base ||
        c.aliases.some(alias => searchText(alias) === base)
    );
    const names = Array.from(new Set(candidates.map(c => c.canonicalName || c.name)));
    if (names.length === 1) return { name: names[0], equipmentTypes: [equip] };
  }
  return null;
}

export function canonicalName(value) {
  if (indexedCatalogue !== catalogue) {
    canonicalCache.clear();
    indexedCatalogue = catalogue;
  }
  const key = normalizeText(value);
  if (canonicalCache.has(key)) return canonicalCache.get(key);

  const q = searchText(key);
  let name = key;
  if (q) {
    const exact = catalogue.find(c => searchText(c.name) === q);
    if (exact) {
      name = exact.canonicalName || exact.name;
    } else {
      const canonical = catalogue.find(c => searchText(c.canonicalName || c.name) === q);
      if (canonical) {
        name = canonical.canonicalName || canonical.name;
      } else {
        const aliases = catalogue.filter(c => c.aliases.some(a => searchText(a) === q));
        const names = Array.from(new Set(aliases.map(c => c.canonicalName || c.name)));
        const qualified = qualifiedExercise(key);
        name = names.length === 1 ? names[0] : qualified ? qualified.name : key;
      }
    }
  }

  if (canonicalCache.size >= 1024) canonicalCache.clear();
  canonicalCache.set(key, name);
  return name;
}

function catalogueMatches(query) {
  const q = searchText(query);
  if (!q) return [];
  return catalogue
    .map((c, i) => {
      const score = rankCandidate(c, q);
      const canonicalScore = rankCandidate({ name: c.canonicalName || c.name }, q);
      return {
        candidate: { name: c.canonicalName || c.name, equipmentTypes: c.equipmentTypes, sourceName: c.name },
        score: Math.min(score, canonicalScore + 0.25),
        index: i
      };
    })
    .filter(x => Number.isFinite(x.score))
    .sort((a, b) => a.score - b.score || a.index - b.index);
}

export function exactCandidate(query) {
  const matches = catalogueMatches(query);
  if (matches.length && matches[0].score === 0) return matches[0].candidate;
  return qualifiedExercise(query) || (matches.length && matches[0].score <= 0.25 ? matches[0].candidate : null);
}

export function matchesFor(query) {
  const q = searchText(query);
  if (!q) return [];
  const ranked = catalogueMatches(query);
  const seen = new Set();

  const qualified = qualifiedExercise(query);
  if (qualified && !ranked.some(x => x.score === 0 && nameKey(x.candidate.name) === nameKey(qualified.name))) {
    ranked.unshift({ candidate: qualified, score: -1, index: -1 });
  }

  state.exerciseNames.forEach(name => {
    if (
      canonicalName(name) !== normalizeText(name) ||
      catalogue.some(c => nameKey(c.canonicalName || c.name) === nameKey(name))
    ) {
      return;
    }
    const score = rankCandidate({ name }, q);
    if (Number.isFinite(score)) {
      ranked.push({ candidate: { name, equipmentTypes: [] }, score, index: catalogue.length });
    }
  });

  const recency = new Map();
  state.exerciseNames.forEach((name, i) => { recency.set(nameKey(canonicalName(name)), i + 1); });
  const recent = item => recency.get(nameKey(item.candidate.name)) || 0;

  return ranked
    .sort((a, b) => {
      const exactA = a.score <= 0.25;
      const exactB = b.score <= 0.25;
      if (exactA || exactB) return a.score - b.score || a.index - b.index;
      return Number(recent(b) > 0) - Number(recent(a) > 0) || a.score - b.score || recent(b) - recent(a) || a.index - b.index;
    })
    .filter(x => {
      const key = nameKey(x.candidate.name);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 5)
    .map(x => x.candidate);
}

export function applyExerciseChoice(exercise, candidate) {
  exercise.name = candidate.name;
  exercise.equipment = canonicalEquipment(candidate.equipmentTypes[0] || "Bodyweight");
  if (isBarbell(exercise.equipment) && !Number.isFinite(exercise.barWeight)) {
    exercise.barWeight = DEFAULT_BAR_WEIGHT;
  }
}

export function muscleFor(name) {
  const canonical = canonicalName(name);
  const q = searchText(canonical);
  if (!q) return "";

  const found = catalogue.find(c => searchText(c.canonicalName || c.name) === q && c.muscle);
  if (found) return found.muscle;

  if (/\b(bench|chest|pec|fly|crossover|push up|floor press|pullover)\b/.test(q)) return "Chest";
  if (/\b(row|pull up|chin up|pulldown|lat|deadlift|shrug|back extension|good morning|face pull|pull apart)\b/.test(q)) return "Back";
  if (/\b(squat|lunge|leg press|leg extension|leg curl|calf|glute|hip|step up|pull through|lateral walk)\b/.test(q)) return "Legs";
  if (/\b(overhead press|shoulder|lateral raise|front raise|rear delt|upright row|push press|landmine)\b/.test(q)) return "Shoulders";
  if (/\b(curl|triceps|skull crusher|dip|kickback|wrist)\b/.test(q)) return "Arms";
  if (/\b(plank|crunch|sit up|leg raise|knee raise|woodchop|pallof|mountain climber)\b/.test(q)) return "Core";
  if (/\b(clean|snatch|burpee|swing|turkish)\b/.test(q)) return "Full Body";
  return "";
}
