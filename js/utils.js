/* Shared constants, date/number utilities, haptics, and Barbell plate math */

export const MAX_SETS = 100;
export const DEFAULT_BAR_WEIGHT = 15;
export const MIN_BAR_WEIGHT = 5;
export const MAX_BAR_WEIGHT = 30;
export const STANDARD_PLATES = [25, 20, 15, 10, 5, 2.5, 1.25];

export const EQUIPMENT_TYPES = [
  "Bodyweight",
  "Dumbbell",
  "Barbell",
  "Machine",
  "Cable",
  "Kettlebell",
  "Resistance Band",
  "Other"
];

export const EFFORT_LABELS = ["Very easy", "Easy", "Moderate", "Hard", "Very hard"];
export const DAY_SHORT = ["M", "T", "W", "Th", "F", "S", "Su"];
export const DAY_MED = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export const $ = (selector, root = typeof document !== "undefined" ? document : null) =>
  root ? root.querySelector(selector) : null;

export const $$ = (selector, root = typeof document !== "undefined" ? document : null) =>
  root ? Array.from(root.querySelectorAll(selector)) : [];

export function pad(n) {
  return String(n).padStart(2, "0");
}

export function dateKey(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function parseDate(key) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key || "");
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return dateKey(date) === key ? date : null;
}

export function shiftDate(key, amount) {
  const date = parseDate(key);
  if (!date) return key;
  date.setDate(date.getDate() + amount);
  return dateKey(date);
}

export function mondayOf(key) {
  const date = parseDate(key);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return dateKey(date);
}

export function todayKey() {
  return dateKey(new Date());
}

export function weekDates(anchor) {
  const monday = mondayOf(anchor || todayKey());
  return Array.from({ length: 7 }, (_, i) => shiftDate(monday, i));
}

export function text(value) {
  return value === undefined || value === null ? "" : String(value);
}

export function normalizeText(value) {
  return text(value).trim().replace(/\s+/g, " ");
}

export function nameKey(value) {
  return normalizeText(value).toLocaleLowerCase();
}

export function equipmentKey(value) {
  const key = normalizeText(value).toLocaleLowerCase();
  const aliases = {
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

export function canonicalEquipment(value) {
  const key = equipmentKey(value);
  return EQUIPMENT_TYPES.find(x => equipmentKey(x) === key) || normalizeText(value);
}

export function isBodyweight(equipment) {
  return equipmentKey(equipment) === "bodyweight";
}

export function isBarbell(equipment) {
  return equipmentKey(equipment) === "barbell";
}

export function clampBarWeight(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return DEFAULT_BAR_WEIGHT;
  return Math.max(MIN_BAR_WEIGHT, Math.min(MAX_BAR_WEIGHT, n));
}

export function numeric(value, allowDecimal = false) {
  let raw = text(value).trim();
  if (allowDecimal) raw = raw.replace(",", ".");
  const pattern = allowDecimal ? /^(?:\d+(?:\.\d*)?|\.\d+)$/ : /^\d+$/;
  if (!pattern.test(raw)) return null;
  const number = Number(raw);
  return Number.isFinite(number) && (allowDecimal || Number.isSafeInteger(number)) ? number : null;
}

export function sanitizeNumeric(value, allowDecimal = false) {
  const raw = text(value).replace(/,/g, ".");
  if (!allowDecimal) return raw.replace(/\D/g, "");
  let seenDot = false;
  return raw.replace(/[^0-9.]/g, "").replace(/\./g, () => {
    if (seenDot) return "";
    seenDot = true;
    return ".";
  });
}

export function integerCount(value) {
  const number = numeric(value, false);
  return number !== null && number >= 1 ? number : null;
}

export function formatNumber(value) {
  if (!Number.isFinite(value)) return "—";
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 1000) / 1000);
}

export function averageRounded(values) {
  if (!values.length) return null;
  return Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);
}

export function plateBreakdown(totalKg, barKg = DEFAULT_BAR_WEIGHT) {
  if (!Number.isFinite(totalKg) || totalKg <= barKg) return "";
  const perSide = Math.round(((totalKg - barKg) / 2) * 1000) / 1000;
  let remaining = perSide;
  const plates = [];

  for (const plate of STANDARD_PLATES) {
    while (remaining + 1e-6 >= plate) {
      plates.push(formatNumber(plate));
      remaining = Math.round((remaining - plate) * 1000) / 1000;
    }
  }

  const plateStr = plates.length ? ` → ${plates.join(" + ")}` : "";
  const remStr = remaining > 0.01 ? ` (+${formatNumber(remaining)})` : "";
  return `Bar ${formatNumber(barKg)} kg + ${formatNumber(perSide)} kg/side${plateStr}${remStr}`;
}

export function triggerHaptic(ms = 10) {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(ms);
    }
  } catch (_) { }
}

const dateFormatters = new Map();
export function formatDate(key, options) {
  const date = parseDate(key);
  if (!date) return key || "";
  const config = options || { day: "numeric", month: "short", year: "numeric" };
  const cacheKey = JSON.stringify(config);
  if (!dateFormatters.has(cacheKey)) {
    dateFormatters.set(cacheKey, new Intl.DateTimeFormat(undefined, config));
  }
  return dateFormatters.get(cacheKey).format(date);
}

export function id() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `ex-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function normalizeEffort(value) {
  const v = text(value).trim();
  return /^[1-5]$/.test(v) ? v : "";
}

export function effortLabel(value) {
  const v = normalizeEffort(value);
  return v ? EFFORT_LABELS[Number(v) - 1] : "Not recorded";
}

export function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}
