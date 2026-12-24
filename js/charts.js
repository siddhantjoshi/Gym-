/* Weekly & 8-week SVG progress charts with tap-to-inspect deltas */

import {
  $,
  DAY_MED,
  canonicalEquipment,
  element,
  equipmentKey,
  formatDate,
  formatNumber,
  mondayOf,
  nameKey,
  todayKey,
  weekDates
} from "./utils.js";
import { getHistory } from "./storage.js";
import { canonicalName } from "./catalogue.js";
import { calculateRecords, weekRecords } from "./metrics.js";

let lastChartKey = "";

export const seriesColor = i => ["--accent", "--chart-2", "--chart-3", "--chart-4", "--chart-5"][i % 5];
export const seriesDash = i => ["", "7 3", "3 3", "10 3 2 3", "2 4"][i % 5];
export const panelColor = (panel, i) =>
  panel.metric === "reps" ? "--chart-2" : panel.metric === "sets" ? "--chart-3" : seriesColor(i);

export function buildWeekExercisesMap(records) {
  const byName = new Map();
  records.forEach(r => {
    const name = canonicalName(r.exercise.name);
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(r);
  });

  const map = {};
  byName.forEach((list, name) => {
    const totals = calculateRecords(list);
    const byEquip = {};
    list.forEach(r => {
      if (r.metrics.highestWeight === null) return;
      const eq = canonicalEquipment(r.exercise.equipment);
      byEquip[eq] = byEquip[eq] === undefined
        ? r.metrics.highestWeight
        : Math.max(byEquip[eq], r.metrics.highestWeight);
    });
    map[name] = {
      maxKg: totals.highestWeight,
      totalReps: totals.totalReps,
      totalSets: totals.totalSets,
      byEquip
    };
  });
  return map;
}

export function chartSeries(records, metric, dates) {
  const labels =
    metric === "weight"
      ? Array.from(new Set(records.filter(r => r.metrics.highestWeight !== null).map(r => canonicalEquipment(r.exercise.equipment)))).sort()
      : ["Total"];

  return labels.map(label => {
    const filtered =
      metric === "weight"
        ? records.filter(r => equipmentKey(r.exercise.equipment) === equipmentKey(label))
        : records;

    return {
      label,
      points: dates.map(date => {
        const group = filtered.filter(r => r.date === date);
        if (!group.length) return { date, value: null };
        const m = calculateRecords(group);
        return {
          date,
          value: metric === "weight" ? m.highestWeight : metric === "sets" ? m.totalSets : m.totalReps
        };
      })
    };
  });
}

export function chartPanels(records, dates) {
  return [
    { metric: "weight", label: "Highest weight (kg)", series: chartSeries(records, "weight", dates) },
    { metric: "reps", label: "Total reps", series: chartSeries(records, "reps", dates) },
    { metric: "sets", label: "Total sets", series: chartSeries(records, "sets", dates) }
  ];
}

function historyPanels(weeks, exerciseName) {
  const equipSet = new Set();
  weeks.forEach(w => {
    const entry = w.exercises[exerciseName];
    if (entry?.byEquip) Object.keys(entry.byEquip).forEach(eq => equipSet.add(eq));
  });

  const weightSeries = Array.from(equipSet).sort().map(label => ({
    label,
    points: weeks.map(w => ({
      date: w.week,
      value: w.exercises[exerciseName]?.byEquip?.[label] ?? null
    }))
  }));

  const metricSeries = field => [{
    label: "Total",
    points: weeks.map(w => ({ date: w.week, value: w.exercises[exerciseName]?.[field] ?? null }))
  }];

  return [
    { metric: "weight", label: "Highest weight (kg)", series: weightSeries },
    { metric: "reps", label: "Total reps", series: metricSeries("totalReps") },
    { metric: "sets", label: "Total sets", series: metricSeries("totalSets") }
  ];
}

export const panelPoints = panel => panel.series.flatMap(s => s.points.filter(p => p.value !== null));
export const chartPoints = model => model.panels.flatMap(panelPoints);
export const panelScale = panel => Math.max(1, Math.ceil(Math.max(0, ...panelPoints(panel).map(p => p.value)) / 2)) * 2;

function svgEl(tag, attrs, content) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  Object.entries(attrs || {}).forEach(([k, v]) => node.setAttribute(k, v));
  if (content !== undefined) node.textContent = content;
  return node;
}

function setOptions(select, values, selected) {
  if (!select) return;
  if (Array.from(select.options).map(o => o.value).join("\u0000") !== values.join("\u0000")) {
    select.replaceChildren(...values.map(v => Object.assign(element("option", null, v), { value: v })));
  }
  select.value = selected;
}

export function buildChartModel(selectedExercise, mode = "week") {
  const records = weekRecords();
  const select = $("#chart-exercise");

  if (mode === "history") {
    const combined = getHistory().slice();
    const currentWeek = mondayOf(todayKey());
    if (records.length) {
      const liveMap = buildWeekExercisesMap(records);
      const idx = combined.findIndex(w => w.week === currentWeek);
      if (idx >= 0) combined[idx] = { week: currentWeek, exercises: liveMap };
      else combined.push({ week: currentWeek, exercises: liveMap });
    }
    const weeks = combined.sort((a, b) => a.week.localeCompare(b.week)).slice(-8);

    const names = [];
    weeks.forEach(w => {
      Object.keys(w.exercises).forEach(n => {
        if (!names.some(k => nameKey(k) === nameKey(n))) names.push(n);
      });
    });

    const activeName = names.includes(selectedExercise)
      ? selectedExercise
      : names.find(n => nameKey(n) === nameKey(canonicalName(selectedExercise))) || names[0] || "";

    if (select) {
      setOptions(select, names.length ? names : ["No exercises logged"], activeName || "No exercises logged");
      select.disabled = !names.length;
    }

    const dates = weeks.map(w => w.week);
    return {
      mode: "history",
      name: activeName,
      dates,
      labels: dates.map(d => formatDate(d, { day: "numeric", month: "short" })),
      panels: activeName ? historyPanels(weeks, activeName) : chartPanels([], [])
    };
  }

  const names = [];
  records.forEach(r => {
    const n = canonicalName(r.exercise.name);
    if (!names.some(k => nameKey(k) === nameKey(n))) names.push(n);
  });

  const activeName = names.includes(selectedExercise)
    ? selectedExercise
    : names.find(n => nameKey(n) === nameKey(canonicalName(selectedExercise))) || names[0] || "";

  if (select) {
    setOptions(select, names.length ? names : ["No exercises logged"], activeName || "No exercises logged");
    select.disabled = !names.length;
  }

  const filtered = records.filter(r => nameKey(canonicalName(r.exercise.name)) === nameKey(activeName));
  const dates = weekDates();
  return { mode: "week", name: activeName, dates, labels: DAY_MED, panels: chartPanels(filtered, dates) };
}

function chartPointDetails(model, date, index) {
  const parts = [];
  model.panels.forEach(panel => {
    panel.series.forEach(series => {
      const point = series.points[index];
      if (!point || point.value === null) return;
      const val = formatNumber(point.value);

      if (panel.metric === "weight") {
        let deltaStr = "";
        if (model.mode === "history") {
          for (let j = index - 1; j >= 0; j--) {
            const prev = series.points[j]?.value;
            if (prev !== null && prev !== undefined) {
              const diff = Math.round((point.value - prev) * 1000) / 1000;
              if (diff !== 0) deltaStr = ` (${diff > 0 ? "+" : ""}${formatNumber(diff)} kg)`;
              break;
            }
          }
        }
        parts.push(`${series.label} ${val} kg${deltaStr}`);
      } else {
        parts.push(`${val} ${panel.metric === "reps" ? "reps" : "sets"}`);
      }
    });
  });

  if (!parts.length) return "";
  const prefix =
    model.mode === "history"
      ? `Week of ${formatDate(date, { day: "numeric", month: "short" })}`
      : formatDate(date, { weekday: "short", day: "numeric", month: "short" });
  return `${prefix} · ${parts.join(" · ")}`;
}

export function renderChart(selectedExercise, mode = "week") {
  const model = buildChartModel(selectedExercise, mode);
  const key = JSON.stringify(model);
  if (key === lastChartKey) return model.name;
  lastChartKey = key;

  const area = $("#chart-area");
  const note = $("#chart-note");
  const legend = $("#chart-legend");
  if (!area || !note || !legend) return model.name;

  area.replaceChildren();
  legend.replaceChildren();
  note.textContent = "";
  note.dataset.selected = "false";

  if (!chartPoints(model).length) {
    area.append(element("p", "empty", mode === "history" ? "Complete a week to see 8-week trends." : "Log an exercise to see progress."));
    return model.name;
  }

  const width = 320, panelHeight = 90, left = 35, right = 306;
  const count = model.dates.length;
  const x = i => (count <= 1 ? (left + right) / 2 : left + ((right - left) * i) / (count - 1));
  const svg = svgEl("svg", {
    viewBox: `0 0 ${width} ${panelHeight * 3 + 24}`,
    class: "chart",
    role: "group",
    "aria-label": `${mode === "history" ? "8-week" : "Weekly"} progress for ${model.name}`
  });

  model.panels.forEach((panel, k) => {
    const offset = k * panelHeight;
    const yTop = offset + 35, yBottom = offset + 77;
    const max = panelScale(panel);
    const y = v => yBottom - ((yBottom - yTop) * v) / max;

    svg.append(svgEl("text", { x: 3, y: offset + 13, class: "panel-title" }, panel.label));
    if (!panelPoints(panel).length) {
      svg.append(svgEl("text", { x: 170, y: offset + 49, "text-anchor": "middle" }, "Not recorded"));
      return;
    }

    for (let j = 0; j <= 2; j++) {
      const val = (max * j) / 2;
      svg.append(
        svgEl("line", { x1: left, x2: right, y1: y(val), y2: y(val), class: "grid" }),
        svgEl("text", { x: left - 5, y: y(val) + 3, "text-anchor": "end" }, formatNumber(val))
      );
    }

    model.dates.forEach((_, i) => svg.append(svgEl("line", { x1: x(i), x2: x(i), y1: yTop, y2: yBottom, class: "day-guide" })));

    panel.series.forEach((series, index) => {
      const color = `var(${panelColor(panel, index)})`;
      const dash = panel.metric === "weight" ? seriesDash(index) : "";
      const coords = series.points
        .map((p, i) => (p.value === null ? null : { x: x(i), y: y(p.value), value: p.value }))
        .filter(Boolean);

      if (coords.length > 1) {
        svg.append(svgEl("polyline", { points: coords.map(p => `${p.x},${p.y}`).join(" "), class: "series", stroke: color, "stroke-dasharray": dash }));
      }

      coords.forEach(p => {
        svg.append(svgEl("circle", { cx: p.x, cy: p.y, r: 3.4, class: "point", fill: color }));
        if (panel.series.length === 1) {
          svg.append(svgEl("text", { x: p.x, y: p.y - 7, "text-anchor": "middle", class: "point-value" }, formatNumber(p.value)));
        }
      });

      if (panel.metric === "weight") {
        const item = element("span", "legend-item");
        const sample = svgEl("svg", { viewBox: "0 0 22 10", "aria-hidden": "true" });
        sample.append(svgEl("line", { x1: 0, x2: 22, y1: 5, y2: 5, stroke: color, "stroke-width": 2.5, "stroke-dasharray": dash }));
        item.append(sample, element("span", null, series.label));
        legend.append(item);
      }
    });
  });

  model.labels.forEach((label, i) => svg.append(svgEl("text", { x: x(i), y: panelHeight * 3 + 9, "text-anchor": "middle" }, label)));

  const hits = [];
  const col = count <= 1 ? right - left : (right - left) / (count - 1);
  const idleHint = mode === "history" ? "Tap a week to inspect" : "Tap a day to inspect";

  model.dates.forEach((date, i) => {
    const details = chartPointDetails(model, date, i);
    if (!details) return;
    const hit = svgEl("rect", {
      x: Math.max(0, x(i) - col / 2),
      y: 19,
      width: Math.min(width, x(i) + col / 2) - Math.max(0, x(i) - col / 2),
      height: panelHeight * 3 - 6,
      rx: 4,
      class: "day-hit",
      tabindex: 0,
      role: "button",
      "aria-label": details,
      "aria-pressed": "false"
    });
    const activate = () => {
      const selected = hit.getAttribute("aria-pressed") === "true";
      hits.forEach(h => h.setAttribute("aria-pressed", "false"));
      if (selected) {
        note.textContent = idleHint;
        note.dataset.selected = "false";
        return;
      }
      hit.setAttribute("aria-pressed", "true");
      note.textContent = details;
      note.dataset.selected = "true";
    };
    hit.addEventListener("click", activate);
    hit.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); activate(); } });
    hits.push(hit);
    svg.append(hit);
  });

  area.append(svg);
  note.textContent = idleHint;
  return model.name;
}
