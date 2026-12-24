/* Gym Log entry point: DOM rendering, Barbell stepper, PR badges, and PWA updates */

import {
  $,
  $$,
  DAY_MED,
  DAY_SHORT,
  DEFAULT_BAR_WEIGHT,
  EQUIPMENT_TYPES,
  MAX_SETS,
  clampBarWeight,
  effortLabel,
  element,
  formatDate,
  formatNumber,
  integerCount,
  isBarbell,
  isBodyweight,
  mondayOf,
  normalizeEffort,
  normalizeText,
  numeric,
  plateBreakdown,
  sanitizeNumeric,
  todayKey,
  triggerHaptic,
  weekDates
} from "./utils.js";
import {
  THEME_KEY,
  blankExercise,
  blankSet,
  flushOldWeeks,
  getDay,
  getLastLift,
  isBlankExercise,
  loadHistory,
  loadLastLifts,
  loadNames,
  loadStore,
  oldWeekDates,
  onStatusChange,
  recordLastLift,
  rememberNames,
  saveStore,
  saveWeekSnapshot,
  state
} from "./storage.js";
import { applyExerciseChoice, canonicalName, exactCandidate, loadCatalogue, matchesFor, muscleFor } from "./catalogue.js";
import { calculateExercise, prDeltaFor, recordsForDates, summaryModel, validWorkoutDate, validateExercise } from "./metrics.js";
import { buildChartModel, buildWeekExercisesMap, renderChart } from "./charts.js";
import { shareDailyCard, shareProgressChart, shareWeeklyCard } from "./export.js";

let selectedDate = todayKey();
let selectedExercise = "";
let chartMode = "week";
let summaryMode = "current";
let analyticsTimer = 0;

let pendingDeletes = [];
let undoTimer = 0;
let undoRemaining = 5000;
let undoStarted = 0;
const undoPauses = new Set();

function icon(name) {
  const paths = {
    share: '<path d="M12 15V3m-4 4 4-4 4 4M6 11H4v10h16V11h-2"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l-2-2"/>',
    moon: '<path d="M21 13a9 9 0 1 1-10-10 7 7 0 0 0 10 10Z"/>'
  };
  return `<svg aria-hidden="true" viewBox="0 0 24 24">${paths[name]}</svg>`;
}

function updateTheme() {
  const saved = document.documentElement.dataset.theme;
  const dark = saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  const btn = $("#theme-toggle");
  if (btn) {
    btn.innerHTML = icon(dark ? "sun" : "moon");
    btn.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
  }
  return dark;
}

function refreshAnalytics() {
  clearTimeout(analyticsTimer);
  analyticsTimer = 0;
  renderWeek();
  selectedExercise = renderChart(selectedExercise, chartMode);
  if ($("#summary-dialog")?.open) renderSummary(summaryMode);
}

function syncLastLifts(date) {
  const day = state.days[date];
  if (!day) return;
  day.exercises.forEach(ex => {
    if (validateExercise(ex)) return;
    const metrics = calculateExercise(ex);
    if (metrics.totalSets) recordLastLift(canonicalName(ex.name), ex.equipment, metrics, date);
  });
}

function commit() {
  syncLastLifts(selectedDate);
  saveStore();
  clearTimeout(analyticsTimer);
  analyticsTimer = setTimeout(refreshAnalytics, 150);
}

/* --- Undo Toast --- */
function removeExercise(date, index) {
  const day = getDay(date);
  const entry = day.exercises[index];
  if (!entry) return null;
  const record = { date, entry, index, placeholderId: null };
  day.exercises.splice(index, 1);
  if (!day.exercises.length) {
    const placeholder = blankExercise();
    day.exercises.push(placeholder);
    record.placeholderId = placeholder.id;
  }
  return record;
}

function restoreExercises(records) {
  records.slice().reverse().forEach(r => {
    const day = getDay(r.date);
    if (r.placeholderId) day.exercises = day.exercises.filter(ex => ex.id !== r.placeholderId || !isBlankExercise(ex));
    if (!day.exercises.some(ex => ex.id === r.entry.id)) day.exercises.splice(Math.min(r.index, day.exercises.length), 0, r.entry);
  });
}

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
  if (undoPauses.delete(reason) && !undoPauses.size) resumeUndo();
}

function showUndo(record) {
  clearTimeout(undoTimer);
  undoTimer = 0;
  pendingDeletes.push(record);
  undoRemaining = 5000;
  const msg = pendingDeletes.length === 1 ? `${record.entry.name || "Exercise"} deleted` : `${pendingDeletes.length} exercises deleted`;
  $("#undo-message").textContent = msg;
  $("#undo-announcement").textContent = `${msg}. Undo available.`;
  $("#undo-toast").hidden = false;
  const bar = $("#undo-progress");
  bar.style.animation = "none";
  void bar.offsetWidth;
  bar.style.animation = "";
  bar.style.animationPlayState = undoPauses.size ? "paused" : "running";
  resumeUndo();
}

function undoDelete() {
  if (!pendingDeletes.length) return;
  const count = pendingDeletes.length;
  restoreExercises(pendingDeletes);
  dismissUndo();
  commit();
  renderDay();
  $("#undo-announcement").textContent = count === 1 ? "Exercise restored." : `${count} exercises restored.`;
  $("#add-exercise").focus({ preventScroll: true });
}

/* --- Autocomplete --- */
function attachSuggestions(control, menu, exercise, onPicked) {
  let candidates = [];
  let active = -1;
  let edited = false;

  const close = () => {
    menu.hidden = true;
    control.setAttribute("aria-expanded", "false");
    control.removeAttribute("aria-activedescendant");
    active = -1;
  };

  const highlight = i => {
    active = i;
    Array.from(menu.children).forEach((n, j) => n.setAttribute("aria-selected", String(j === i)));
    if (i >= 0) control.setAttribute("aria-activedescendant", menu.children[i].id);
    else control.removeAttribute("aria-activedescendant");
  };

  const choose = candidate => {
    applyExerciseChoice(exercise, candidate);
    control.value = exercise.name;
    edited = false;
    rememberNames([exercise]);
    close();
    commit();
    onPicked();
  };

  const show = () => {
    const mobile = matchMedia("(pointer:coarse) and (max-width:760px)").matches;
    candidates = matchesFor(control.value).slice(0, mobile ? 3 : 5);
    menu.replaceChildren();
    candidates.forEach((c, i) => {
      const li = element("li", null, c.name);
      if (c.equipmentTypes.length) li.append(element("small", "suggestion-equipment", c.equipmentTypes[0]));
      li.id = `${menu.id}-${i}`;
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", "false");

      let selected = false;
      const pick = e => {
        if (e.cancelable) e.preventDefault();
        if (selected) return;
        selected = true;
        choose(c);
        if (document.activeElement !== control) { control.focus({ preventScroll: true }); close(); }
      };
      li.addEventListener("pointerdown", e => { if (e.button === 0 && e.isPrimary !== false && e.pointerType === "touch" && mobile) pick(e); });
      li.addEventListener("mousedown", e => { if (e.button === 0 && e.cancelable) e.preventDefault(); });
      li.addEventListener("click", pick);
      menu.append(li);
    });
    active = -1;
    menu.hidden = !candidates.length;
    control.setAttribute("aria-expanded", String(!menu.hidden));
  };

  control.addEventListener("input", () => { edited = true; exercise.name = control.value; commit(); show(); });
  control.addEventListener("focus", show);
  control.addEventListener("blur", () => {
    close();
    if (!edited) return;
    const candidate = exactCandidate(control.value);
    if (candidate) { choose(candidate); return; }
    exercise.name = normalizeText(control.value);
    control.value = exercise.name;
    edited = false;
    rememberNames([exercise]);
    commit();
    onPicked();
  });
  control.addEventListener("keydown", e => {
    if (e.key === "Escape") { close(); return; }
    if (!candidates.length || menu.hidden) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      highlight(e.key === "ArrowDown" ? (active + 1) % candidates.length : active <= 0 ? candidates.length - 1 : active - 1);
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      choose(candidates[active]);
    }
  });
}

/* --- Exercise Row Renderer --- */
function renderRow(exercise, index, day) {
  if (!exercise.sets || !exercise.sets.length) exercise.sets = [blankSet()];
  const barbell = isBarbell(exercise.equipment);
  const barWeight = clampBarWeight(exercise.barWeight ?? DEFAULT_BAR_WEIGHT);
  if (barbell) exercise.barWeight = barWeight;

  const row = element("section", "exercise-row");
  row.setAttribute("aria-label", `Exercise ${index + 1}`);

  // 1. Name input + Muscle Pill + PR Pill + Delete button
  const nameRow = element("div", "exercise-name-row");
  const nameWrap = element("div", "exercise-name-field");
  const nameInput = Object.assign(element("input", "exercise-name"), {
    type: "text",
    value: canonicalName(exercise.name),
    placeholder: "Exercise name",
    autocomplete: "off"
  });
  nameInput.setAttribute("aria-label", `Exercise ${index + 1} name`);
  nameInput.setAttribute("role", "combobox");
  nameInput.setAttribute("aria-autocomplete", "list");
  nameInput.setAttribute("aria-expanded", "false");

  const muscle = muscleFor(exercise.name);
  const muscleBadge = element("span", "muscle-pill", muscle);
  muscleBadge.hidden = !muscle;

  const prBadge = element("span", "pr-pill");
  const updatePrBadge = () => {
    const delta = prDeltaFor(exercise, selectedDate);
    prBadge.hidden = delta === null;
    if (delta !== null) prBadge.textContent = `PR +${formatNumber(delta)} kg`;
  };
  updatePrBadge();

  const menu = element("ul", "suggestions");
  menu.id = `exercise-suggestions-${index}`;
  menu.hidden = true;
  menu.setAttribute("role", "listbox");
  nameInput.setAttribute("aria-controls", menu.id);
  nameWrap.append(nameInput, muscleBadge, prBadge, menu);

  const removeBtn = Object.assign(element("button", "icon-button", "✕"), { type: "button" });
  removeBtn.setAttribute("aria-label", `Remove exercise ${index + 1}`);
  removeBtn.addEventListener("click", () => {
    if (day.exercises.length === 1 && isBlankExercise(exercise)) return;
    const record = removeExercise(selectedDate, index);
    if (!record) return;
    commit();
    renderDay();
    showUndo(record);
    $("#add-exercise").focus({ preventScroll: true });
  });

  nameRow.append(nameWrap, removeBtn);
  row.append(nameRow);

  // 2. Last-Lift Hint
  const lastLift = getLastLift(canonicalName(exercise.name), exercise.equipment);
  if (lastLift && lastLift.date !== selectedDate) {
    const kgPart = lastLift.maxKg !== null ? `${formatNumber(lastLift.maxKg)} kg · ` : "";
    row.append(element("p", "last-lift-hint", `Last max: ${kgPart}${lastLift.repsSummary}`));
  }

  // 3. Equipment Selector + Barbell-Only Bar Weight Stepper (15 kg default, ±1 kg)
  const equipRow = element("div", "exercise-equip-row");
  const equipSelect = element("select");
  equipSelect.setAttribute("aria-label", `Equipment, exercise ${index + 1}`);
  Array.from(new Set(EQUIPMENT_TYPES.concat(exercise.equipment ? [exercise.equipment] : []))).forEach(val => {
    equipSelect.append(Object.assign(element("option", null, val), { value: val }));
  });
  equipSelect.value = exercise.equipment;
  equipSelect.addEventListener("change", () => {
    exercise.equipment = equipSelect.value;
    if (isBarbell(exercise.equipment) && !Number.isFinite(exercise.barWeight)) {
      exercise.barWeight = DEFAULT_BAR_WEIGHT;
    }
    commit();
    renderDay();
  });
  equipRow.append(equipSelect);

  const plateHelpers = [];
  if (barbell) {
    const stepper = element("div", "bar-stepper");
    stepper.setAttribute("role", "group");
    stepper.setAttribute("aria-label", "Bar weight in kg");

    const minusBtn = Object.assign(element("button", "bar-step-btn", "−"), { type: "button" });
    minusBtn.setAttribute("aria-label", "Decrease bar weight by 1 kg");
    const readout = element("span", "bar-weight-readout", `${barWeight} kg`);
    const plusBtn = Object.assign(element("button", "bar-step-btn", "+"), { type: "button" });
    plusBtn.setAttribute("aria-label", "Increase bar weight by 1 kg");

    const stepBar = delta => {
      const next = clampBarWeight((exercise.barWeight ?? DEFAULT_BAR_WEIGHT) + delta);
      if (next === exercise.barWeight) return;
      exercise.barWeight = next;
      readout.textContent = `${next} kg`;
      triggerHaptic(8);
      plateHelpers.forEach(fn => fn());
      commit();
    };
    minusBtn.addEventListener("click", () => stepBar(-1));
    plusBtn.addEventListener("click", () => stepBar(1));

    stepper.append(minusBtn, readout, plusBtn);
    equipRow.append(stepper);
  }
  row.append(equipRow);

  // 4. Dynamic Per-Set Rows + Silent Barbell Plate Helper
  const setHeader = element("div", "set-header-row");
  setHeader.append(element("span"), element("span", null, "Reps"), element("span", null, "kg"), element("span"));
  row.append(setHeader);

  const bw = isBodyweight(exercise.equipment);
  exercise.sets.forEach((set, sIdx) => {
    const setRow = element("div", "set-row");
    setRow.append(element("span", "set-label", `Set ${sIdx + 1}`));

    const repsInput = Object.assign(element("input"), { type: "text", inputMode: "numeric", placeholder: "—", value: set.reps });
    repsInput.setAttribute("aria-label", `Set ${sIdx + 1} reps`);
    repsInput.addEventListener("input", () => {
      const clean = sanitizeNumeric(repsInput.value, false);
      if (repsInput.value !== clean) repsInput.value = clean;
      set.reps = clean;
      repsInput.setAttribute("aria-invalid", String(set.reps !== "" && integerCount(set.reps) === null));
      commit();
    });

    const kgInput = Object.assign(element("input"), {
      type: "text",
      inputMode: "decimal",
      placeholder: bw ? "BW" : "—",
      value: bw ? "" : set.kg,
      disabled: bw
    });
    kgInput.setAttribute("aria-label", `Set ${sIdx + 1} weight in kg`);

    let plateNote = null;
    const syncPlateNote = () => {
      if (!plateNote) return;
      const kg = numeric(set.kg, true);
      const text = kg !== null ? plateBreakdown(kg, exercise.barWeight ?? DEFAULT_BAR_WEIGHT) : "";
      plateNote.textContent = text;
      plateNote.hidden = !text;
    };

    kgInput.addEventListener("input", () => {
      const clean = sanitizeNumeric(kgInput.value, true);
      if (kgInput.value !== clean) kgInput.value = clean;
      set.kg = clean;
      kgInput.setAttribute("aria-invalid", String(!bw && set.kg !== "" && numeric(set.kg, true) === null));
      syncPlateNote();
      updatePrBadge();
      commit();
    });

    const actionBtn = Object.assign(element("button", `set-action-btn ${sIdx === 0 ? "is-add" : ""}`, sIdx === 0 ? "+" : "−"), { type: "button" });
    actionBtn.setAttribute("aria-label", sIdx === 0 ? "Add set" : `Remove set ${sIdx + 1}`);
    actionBtn.addEventListener("click", () => {
      triggerHaptic(8);
      if (sIdx === 0) {
        if (exercise.sets.length >= MAX_SETS) return;
        exercise.sets.push(blankSet());
      } else {
        exercise.sets.splice(sIdx, 1);
      }
      commit();
      renderDay();
    });

    setRow.append(repsInput, kgInput, actionBtn);
    if (barbell) {
      plateNote = element("p", "plate-helper");
      syncPlateNote();
      plateHelpers.push(syncPlateNote);
      setRow.append(plateNote);
    }
    row.append(setRow);
  });

  attachSuggestions(nameInput, menu, exercise, () => renderDay());
  return row;
}

/* --- Weekday Strip, Effort, Day & Summary --- */
function renderWeek() {
  const strip = $("#week-days");
  if (!strip) return;
  const dates = weekDates();
  if (strip.dataset.week !== dates[0]) {
    strip.replaceChildren();
    strip.dataset.week = dates[0];
  }
  dates.forEach((date, i) => {
    const logged = validWorkoutDate(date), selected = date === selectedDate;
    let btn = strip.children[i];
    if (!btn) {
      btn = Object.assign(element("button", "week-day"), { type: "button" });
      const shortSpan = element("span", "day-short", DAY_SHORT[i]);
      const medSpan = element("span", "day-med", DAY_MED[i]);
      shortSpan.setAttribute("aria-hidden", "true");
      medSpan.setAttribute("aria-hidden", "true");
      btn.append(shortSpan, medSpan);
      btn.addEventListener("click", () => { selectedDate = date; renderDay(); });
      strip.append(btn);
    }
    btn.disabled = date > todayKey();
    btn.classList.toggle("is-logged", logged);
    btn.classList.toggle("is-selected", selected);
    btn.setAttribute("aria-pressed", String(selected));
    btn.setAttribute("aria-label", `${formatDate(date, { weekday: "long", day: "numeric", month: "long" })}${logged ? ", workout logged" : date > todayKey() ? ", upcoming" : ", no workout logged"}`);
  });
}

function updateEffortTooltip(show) {
  const slider = $("#session-effort"), tip = $("#session-effort-tooltip");
  if (!slider || !tip) return;
  if (!show) { tip.hidden = true; return; }
  const val = Number(slider.value) || 3;
  const pct = ((val - 1) / 4) * 100;
  tip.textContent = effortLabel(String(val));
  tip.style.left = `calc(${pct}% + ${10 - pct * 0.2}px)`;
  tip.hidden = false;
}

function renderEffort() {
  const value = normalizeEffort(getDay(selectedDate).session.effort);
  const slider = $("#session-effort");
  slider.value = value || "3";
  slider.dataset.empty = String(!value);
  slider.setAttribute("aria-valuetext", value ? effortLabel(value) : "Not recorded; adjust to record");
  $("#session-effort-value").textContent = effortLabel(value);
  $("#session-effort-clear").hidden = !value;
}

function saveEffort(value) {
  const day = getDay(selectedDate), next = normalizeEffort(value);
  if (normalizeEffort(day.session.effort) === next) return;
  day.session.effort = next;
  triggerHaptic(10);
  renderEffort();
  commit();
}

function renderDay() {
  if (!weekDates().includes(selectedDate) || selectedDate > todayKey()) selectedDate = todayKey();
  $("#workout-date").textContent = formatDate(selectedDate, { weekday: "long", day: "numeric", month: "short" });

  const day = getDay(selectedDate);
  if (!day.exercises.length) day.exercises.push(blankExercise());
  $("#exercise-list").replaceChildren(...day.exercises.map((ex, i) => renderRow(ex, i, day)));

  $("#duration").value = day.session.duration;
  $("#calories").value = day.session.legacyCalories;
  $("#heart-rate").value = day.session.heartRate;
  ["#duration", "#calories", "#heart-rate"].forEach(sel => {
    const c = $(sel);
    c.setAttribute("aria-invalid", String(c.value !== "" && numeric(c.value, false) === null));
  });

  renderEffort();
  refreshAnalytics();
}

function renderSummary(mode = "current") {
  summaryMode = mode;
  const isPrev = summaryMode === "previous";
  $("#summary-reset-banner").hidden = !isPrev;

  const m = isPrev ? summaryModel(oldWeekDates()) : summaryModel();
  $("#summary-title").textContent = isPrev ? "Last week's summary" : "Weekly summary";
  $("#summary-period").textContent = m.period;

  const streakEl = $("#summary-streak");
  streakEl.hidden = !m.streak;
  if (m.streak) streakEl.textContent = `${m.streak}w streak`;

  $("#summary-stats").replaceChildren(
    ...m.stats.map(stat => {
      const box = element("div", "stat");
      box.append(element("strong", null, formatNumber(stat[1])), element("span", null, stat[0]));
      return box;
    })
  );

  const splitBox = $("#summary-muscle-split");
  splitBox.replaceChildren();
  if (m.muscleSplit.length) {
    splitBox.hidden = false;
    splitBox.append(element("div", "muscle-split-title", "Muscle split"));
    const bar = element("div", "muscle-split-bar");
    const legend = element("div", "muscle-split-legend");
    const vars = ["--accent", "--chart-2", "--chart-3", "--chart-4", "--chart-5"];
    m.muscleSplit.forEach((seg, i) => {
      const color = `var(${vars[i % vars.length]})`;
      bar.append(Object.assign(element("div"), { style: `width:${seg.percent}%;background:${color}` }));
      const item = element("span", "muscle-legend-item");
      item.append(Object.assign(element("span", "muscle-dot"), { style: `background:${color}` }), document.createTextNode(`${seg.muscle} ${seg.percent}%`));
      legend.append(item);
    });
    splitBox.append(bar, legend);
  } else {
    splitBox.hidden = true;
  }

  const list = $("#summary-exercises");
  list.replaceChildren();
  if (!m.groups.length) list.append(element("p", "empty", "No exercises logged."));
  m.groups.forEach(g => {
    const dayCount = new Set(g.entries.map(r => r.date)).size;
    const row = element("div", "summary-row");
    const head = element("div", "summary-row-head");
    head.append(element("strong", null, g.name));
    if (g.muscle) head.append(element("span", "muscle-pill", g.muscle));
    if (g.hasPr) head.append(element("span", "pr-pill", "PR"));
    row.append(head, element("small", null, `${g.equipment} · ${dayCount} logged day${dayCount === 1 ? "" : "s"}`));

    const values = element("div", "summary-values");
    [["Sets", g.metrics.totalSets], ["Reps", g.metrics.totalReps], ["Max kg", g.metrics.highestWeight === null ? "—" : formatNumber(g.metrics.highestWeight)]].forEach(([l, v]) => {
      const item = element("div", "summary-value");
      item.append(element("strong", null, String(v)), element("span", null, l));
      values.append(item);
    });
    row.append(values);
    list.append(row);
  });
}

/* --- Non-Destructive PWA Update Banner --- */
function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).then(reg => {
    const showUpdate = worker => {
      const banner = $("#update-banner"), btn = $("#update-refresh");
      if (!banner || !btn) return;
      banner.hidden = false;
      btn.onclick = () => worker.postMessage({ type: "SKIP_WAITING" });
    };

    if (reg.waiting) showUpdate(reg.waiting);
    reg.addEventListener("updatefound", () => {
      const installing = reg.installing;
      if (!installing) return;
      installing.addEventListener("statechange", () => {
        if (installing.state === "installed" && navigator.serviceWorker.controller) showUpdate(installing);
      });
    });

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") reg.update().catch(() => { });
    });
    window.addEventListener("online", () => reg.update().catch(() => { }));

    let refreshing = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!refreshing) { refreshing = true; window.location.reload(); }
    });
  }).catch(() => { });
}

/* --- Bootstrap --- */
function start() {
  onStatusChange((message, kind) => {
    const status = $("#save-status");
    if (status) { status.textContent = message; status.dataset.kind = kind || "info"; }
  });

  try {
    const theme = localStorage.getItem(THEME_KEY);
    if (theme === "dark" || theme === "light") document.documentElement.dataset.theme = theme;
  } catch (_) { }

  updateTheme();
  loadNames();
  loadLastLifts();
  loadHistory();
  loadStore();
  rememberNames(Object.keys(state.days).flatMap(k => state.days[k].exercises), false);

  document.addEventListener("gesturestart", e => e.preventDefault());

  const effortSlider = $("#session-effort");
  effortSlider.addEventListener("input", () => { saveEffort(effortSlider.value); updateEffortTooltip(true); });
  effortSlider.addEventListener("pointerdown", () => updateEffortTooltip(true));
  ["pointerup", "pointercancel", "blur", "change"].forEach(ev => effortSlider.addEventListener(ev, () => updateEffortTooltip(false)));
  $("#session-effort-clear").addEventListener("click", () => { saveEffort(""); updateEffortTooltip(false); effortSlider.focus(); });

  $("#undo-button").addEventListener("click", undoDelete);
  const toast = $("#undo-toast");
  toast.addEventListener("focusin", () => pauseUndo("focus"));
  toast.addEventListener("focusout", e => { if (!toast.contains(e.relatedTarget)) unpauseUndo("focus"); });

  $$(".share-button").forEach(b => { b.innerHTML = icon("share"); });
  $("#theme-toggle").addEventListener("click", () => {
    document.documentElement.dataset.theme = updateTheme() ? "light" : "dark";
    updateTheme();
    try { localStorage.setItem(THEME_KEY, document.documentElement.dataset.theme); } catch (_) { }
  });

  $("#add-exercise").addEventListener("click", () => {
    const day = getDay(selectedDate);
    const incompleteIdx = day.exercises.findIndex(ex => validateExercise(ex) !== "");
    if (incompleteIdx !== -1) {
      const row = $$(".exercise-row")[incompleteIdx];
      const ex = day.exercises[incompleteIdx];
      const status = $("#save-status");
      if (status) { status.textContent = validateExercise(ex); status.dataset.kind = "error"; }
      if (!normalizeText(ex.name)) {
        row?.querySelector(".exercise-name")?.focus();
      } else {
        const firstEmpty = Array.from(row?.querySelectorAll(".set-row input:not(:disabled)") || [])
          .find(inp => !inp.value.trim());
        (firstEmpty || row?.querySelector(".set-row input"))?.focus();
      }
      return;
    }
    day.exercises.push(blankExercise());
    renderDay();
    const inputs = $$(".exercise-name");
    inputs[inputs.length - 1].focus();
  });

  [["duration", "duration"], ["calories", "legacyCalories"], ["heart-rate", "heartRate"]].forEach(([id, field]) => {
    $(`#${id}`).addEventListener("input", e => {
      const clean = sanitizeNumeric(e.target.value, false);
      if (e.target.value !== clean) e.target.value = clean;
      getDay(selectedDate).session[field] = clean;
      e.target.setAttribute("aria-invalid", String(clean !== "" && numeric(clean, false) === null));
      commit();
    });
  });

  const setChartMode = nextMode => {
    chartMode = nextMode;
    $("#chart-mode-week").classList.toggle("is-active", chartMode === "week");
    $("#chart-mode-week").setAttribute("aria-pressed", String(chartMode === "week"));
    $("#chart-mode-history").classList.toggle("is-active", chartMode === "history");
    $("#chart-mode-history").setAttribute("aria-pressed", String(chartMode === "history"));
    selectedExercise = renderChart(selectedExercise, chartMode);
  };
  $("#chart-mode-week").addEventListener("click", () => setChartMode("week"));
  $("#chart-mode-history").addEventListener("click", () => setChartMode("history"));
  $("#chart-exercise").addEventListener("change", e => { selectedExercise = e.target.value; renderChart(selectedExercise, chartMode); });

  const dialog = $("#summary-dialog");
  $("#summary-open").addEventListener("click", () => { renderSummary("current"); dialog.showModal(); $("#summary-close").focus(); });
  $("#summary-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => $("#summary-open").focus());
  $("#summary-reset-share").addEventListener("click", () => shareWeeklyCard("previous"));
  $("#summary-reset-confirm").addEventListener("click", () => {
    const byWeek = new Map();
    oldWeekDates().forEach(date => {
      const week = mondayOf(date);
      if (!byWeek.has(week)) byWeek.set(week, []);
      byWeek.get(week).push(date);
    });
    byWeek.forEach((dates, week) => saveWeekSnapshot(week, buildWeekExercisesMap(recordsForDates(dates))));
    flushOldWeeks();
    dialog.close();
    renderDay();
  });

  $("#share-day").addEventListener("click", () => shareDailyCard(selectedDate, getDay(selectedDate)));
  $("#share-chart").addEventListener("click", () => shareProgressChart(buildChartModel(selectedExercise, chartMode)));
  $("#share-summary").addEventListener("click", () => shareWeeklyCard(summaryMode));

  renderDay();
  loadCatalogue()
    .then(() => renderDay())
    .catch(() => {
      const status = $("#save-status");
      if (status) { status.textContent = "Exercise suggestions unavailable. You can still type a name."; status.dataset.kind = "error"; }
    });

  if (oldWeekDates().length) {
    renderSummary("previous");
    dialog.showModal();
  }

  registerServiceWorker();
}

start();
