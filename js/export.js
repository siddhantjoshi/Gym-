/* Theme-aware Canvas PNG exports for Daily, Progress Chart, and Weekly Summary */

import { DAY_MED, effortLabel, element, formatDate, formatNumber, normalizeEffort, numeric, weekDates } from "./utils.js";
import { oldWeekDates } from "./storage.js";
import { canonicalName } from "./catalogue.js";
import { calculateExercise, prDeltaFor, summaryModel, validWorkoutDate, validateExercise } from "./metrics.js";
import { panelColor, panelPoints, panelScale, seriesDash } from "./charts.js";

const FONT = "system-ui, -apple-system, sans-serif";

function themeColors() {
  const css = getComputedStyle(document.documentElement);
  const get = (v, fb) => css.getPropertyValue(v).trim() || fb;
  return {
    bg: get("--bg", "#111318"),
    field: get("--field", "#222630"),
    ink: get("--ink", "#eff0f3"),
    muted: get("--muted", "#a2a7b2"),
    line: get("--line", "#2b303a"),
    lineStrong: get("--line-strong", "#424956"),
    accent: get("--accent", "#9aabff"),
    accentSoft: get("--accent-soft", "#282f4a"),
    pr: get("--pr", "#34d399"),
    prSoft: get("--pr-soft", "rgba(52, 211, 153, 0.14)"),
    streak: get("--streak", "#fbbf24"),
    streakSoft: get("--streak-soft", "rgba(251, 191, 36, 0.14)"),
    palette: [
      get("--accent", "#9aabff"),
      get("--chart-2", "#f3ae71"),
      get("--chart-3", "#7bc79c"),
      get("--chart-4", "#e7a5d7"),
      get("--chart-5", "#87d0df")
    ]
  };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawPill(ctx, text, x, y, h, bg, fg, fontSize = 18) {
  ctx.font = `700 ${fontSize}px ${FONT}`;
  const w = ctx.measureText(text).width + 28;
  ctx.fillStyle = bg;
  roundRect(ctx, x, y, w, h, h / 2);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + w / 2, y + h / 2 + 1);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  return w;
}

function fitText(ctx, str, maxWidth) {
  if (ctx.measureText(str).width <= maxWidth) return str;
  let s = str;
  while (s.length > 1 && ctx.measureText(s + "…").width > maxWidth) s = s.slice(0, -1);
  return s + "…";
}

function drawWeekdayPills(ctx, dates, activeFn, loggedFn, y, padX, width, c) {
  const gap = 12;
  const pillW = (width - padX * 2 - gap * 6) / 7;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  dates.forEach((d, i) => {
    const x = padX + i * (pillW + gap);
    const active = activeFn(d), logged = loggedFn(d);
    roundRect(ctx, x, y, pillW, 44, 10);
    if (active) {
      ctx.fillStyle = c.ink;
      ctx.fill();
      ctx.fillStyle = c.bg;
    } else {
      ctx.strokeStyle = logged ? c.muted : c.lineStrong;
      ctx.lineWidth = logged ? 2.5 : 1.5;
      ctx.stroke();
      ctx.fillStyle = logged ? c.ink : c.muted;
    }
    ctx.font = `${active ? "700" : "500"} 20px ${FONT}`;
    ctx.fillText(DAY_MED[i], x + pillW / 2, y + 23);
  });

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
}

function exportCanvas(canvas, filename) {
  canvas.toBlob(async blob => {
    if (!blob) return;
    const file = new File([blob], filename, { type: "image/png" });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file] });
        return;
      }
    } catch (e) {
      if (e.name === "AbortError") return;
    }
    const url = URL.createObjectURL(blob);
    const a = Object.assign(element("a"), { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, "image/png");
}

/* --- 1. Daily Workout Share Card --- */
export function shareDailyCard(date, day) {
  const valid = day.exercises.filter(ex => !validateExercise(ex));
  const width = 900, padX = 48, innerW = width - padX * 2, rowH = 68;
  const tableTop = 148;
  const cardsTop = tableTop + 44 + Math.max(1, valid.length) * rowH + 36;
  const weekTop = cardsTop + 148 + 44;
  const canvas = Object.assign(document.createElement("canvas"), { width, height: weekTop + 88 });
  const ctx = canvas.getContext("2d");
  const c = themeColors();

  ctx.fillStyle = c.bg;
  ctx.fillRect(0, 0, width, canvas.height);

  ctx.fillStyle = c.ink;
  ctx.font = `700 44px ${FONT}`;
  ctx.fillText(formatDate(date, { weekday: "long", day: "numeric", month: "short" }), padX, 88, innerW - 210);

  const effort = normalizeEffort(day.session.effort);
  if (effort) {
    const label = effortLabel(effort).toUpperCase();
    ctx.font = `700 18px ${FONT}`;
    drawPill(ctx, label, width - padX - (ctx.measureText(label).width + 28), 52, 42, c.accentSoft, c.accent, 18);
  }

  const cols = { ex: padX, reps: padX + innerW * 0.46, equip: padX + innerW * 0.63, kg: padX + innerW * 0.85 };
  ctx.fillStyle = c.muted;
  ctx.font = `600 18px ${FONT}`;
  ctx.fillText("EXERCISE", cols.ex, tableTop);
  ctx.fillText("REPS-SETS", cols.reps, tableTop);
  ctx.fillText("EQUIPMENT", cols.equip, tableTop);
  ctx.fillText("KG", cols.kg, tableTop);

  ctx.strokeStyle = c.line;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, tableTop + 18);
  ctx.lineTo(width - padX, tableTop + 18);
  ctx.stroke();

  if (!valid.length) {
    ctx.fillStyle = c.muted;
    ctx.font = `500 23px ${FONT}`;
    ctx.fillText("No exercises logged", cols.ex, tableTop + 62);
  } else {
    valid.forEach((ex, i) => {
      const y = tableTop + 60 + i * rowH;
      const m = calculateExercise(ex);
      const repsList = m.sets.map(s => s.reps);
      const repsSets = repsList.every(r => r === repsList[0]) ? `${repsList[0]}-${m.totalSets}` : `${m.totalReps} (${m.totalSets})`;
      const kgText = m.bodyweight || m.highestWeight === null ? "—" : `${formatNumber(m.highestWeight)} kg`;
      const isPr = prDeltaFor(ex, date) !== null;

      ctx.font = `500 23px ${FONT}`;
      const maxExW = cols.reps - cols.ex - (isPr ? 84 : 20);
      const exLabel = fitText(ctx, canonicalName(ex.name).toUpperCase(), maxExW);
      ctx.fillStyle = c.ink;
      ctx.fillText(exLabel, cols.ex, y);
      if (isPr) {
        drawPill(ctx, "PR", cols.ex + ctx.measureText(exLabel).width + 12, y - 22, 28, c.prSoft, c.pr, 14);
        ctx.font = `500 23px ${FONT}`;
        ctx.fillStyle = c.ink;
      }

      ctx.fillText(fitText(ctx, repsSets, cols.equip - cols.reps - 16), cols.reps, y);
      ctx.fillText(fitText(ctx, ex.equipment, cols.kg - cols.equip - 16), cols.equip, y);
      ctx.fillText(fitText(ctx, kgText, width - padX - cols.kg), cols.kg, y);

      ctx.strokeStyle = c.line;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padX, y + 24);
      ctx.lineTo(width - padX, y + 24);
      ctx.stroke();
    });
  }

  const cardW = (innerW - 40) / 3;
  [
    { v: numeric(day.session.duration, false) !== null ? day.session.duration : "—", l: "min · Duration" },
    { v: numeric(day.session.legacyCalories, false) !== null ? day.session.legacyCalories : "—", l: "kcal · Calories" },
    { v: numeric(day.session.heartRate, false) > 0 ? day.session.heartRate : "—", l: "bpm · Avg heart rate" }
  ].forEach((s, i) => {
    const cx = padX + i * (cardW + 20);
    ctx.fillStyle = c.field;
    roundRect(ctx, cx, cardsTop, cardW, 148, 20);
    ctx.fill();
    ctx.textAlign = "center";
    ctx.fillStyle = c.ink;
    ctx.font = `700 44px ${FONT}`;
    ctx.fillText(String(s.v), cx + cardW / 2, cardsTop + 72, cardW - 24);
    ctx.fillStyle = c.muted;
    ctx.font = `500 19px ${FONT}`;
    ctx.fillText(s.l, cx + cardW / 2, cardsTop + 112, cardW - 24);
  });

  drawWeekdayPills(ctx, weekDates(date), d => d === date, validWorkoutDate, weekTop, padX, width, c);
  exportCanvas(canvas, `workout-${date}.png`);
}

/* --- 2. Weekly Summary Share Card --- */
export function shareWeeklyCard(mode = "current") {
  const isPrev = mode === "previous";
  const m = isPrev ? summaryModel(oldWeekDates()) : summaryModel();
  const width = 900, padX = 48, innerW = width - padX * 2, rowH = 64;

  const topY = 128, splitY = topY + 122 + 34, splitH = m.muscleSplit.length ? 84 : 0;
  const tableTop = splitY + splitH + 38;
  const avgY = tableTop + 40 + Math.max(1, m.groups.length) * rowH + 36;
  const weekTop = avgY + 132 + 40;
  const canvas = Object.assign(document.createElement("canvas"), { width, height: weekTop + 84 });
  const ctx = canvas.getContext("2d");
  const c = themeColors();

  ctx.fillStyle = c.bg;
  ctx.fillRect(0, 0, width, canvas.height);

  ctx.fillStyle = c.ink;
  ctx.font = `700 44px ${FONT}`;
  ctx.fillText(isPrev ? "Last Week Summary" : "Weekly Summary", padX, 82);

  // Right-aligned Streak + Date Range pills
  let rightCursor = width - padX;
  if (m.streak > 0) {
    const streakText = `${m.streak}w streak`;
    ctx.font = `700 18px ${FONT}`;
    const sw = ctx.measureText(streakText).width + 28;
    rightCursor -= sw;
    drawPill(ctx, streakText, rightCursor, 46, 42, c.streakSoft, c.streak, 18);
    rightCursor -= 10;
  }
  ctx.font = `500 20px ${FONT}`;
  const pw = ctx.measureText(m.period).width + 36;
  drawPill(ctx, m.period, rightCursor - pw, 46, 42, c.field, c.muted, 18);

  const topW = (innerW - 48) / 4;
  m.stats.slice(0, 4).forEach((stat, i) => {
    const cx = padX + i * (topW + 16);
    ctx.fillStyle = c.field;
    roundRect(ctx, cx, topY, topW, 122, 18);
    ctx.fill();
    ctx.textAlign = "center";
    ctx.fillStyle = c.ink;
    ctx.font = `700 40px ${FONT}`;
    ctx.fillText(formatNumber(stat[1]), cx + topW / 2, topY + 60, topW - 16);
    ctx.fillStyle = c.muted;
    ctx.font = `500 18px ${FONT}`;
    ctx.fillText(stat[0], cx + topW / 2, topY + 96, topW - 16);
  });
  ctx.textAlign = "left";

  if (m.muscleSplit.length) {
    ctx.fillStyle = c.muted;
    ctx.font = `700 16px ${FONT}`;
    ctx.fillText("MUSCLE SPLIT", padX, splitY + 14);
    let bx = padX;
    m.muscleSplit.forEach((seg, i) => {
      const segW = Math.max(8, (innerW * seg.percent) / 100 - 3);
      ctx.fillStyle = c.palette[i % c.palette.length];
      roundRect(ctx, bx, splitY + 28, segW, 14, 6);
      ctx.fill();
      bx += segW + 3;
    });
    let lx = padX;
    ctx.font = `500 18px ${FONT}`;
    m.muscleSplit.slice(0, 5).forEach((seg, i) => {
      ctx.fillStyle = c.palette[i % c.palette.length];
      ctx.beginPath();
      ctx.arc(lx + 6, splitY + 61, 6, 0, Math.PI * 2);
      ctx.fill();
      const label = `${seg.muscle} ${seg.percent}%`;
      ctx.fillStyle = c.muted;
      ctx.fillText(label, lx + 18, splitY + 66);
      lx += ctx.measureText(label).width + 38;
    });
  }

  const cols = { ex: padX, eq: padX + innerW * 0.45, sr: padX + innerW * 0.67, kg: padX + innerW * 0.85 };
  ctx.fillStyle = c.muted;
  ctx.font = `600 17px ${FONT}`;
  ctx.fillText("EXERCISE", cols.ex, tableTop);
  ctx.fillText("EQUIPMENT", cols.eq, tableTop);
  ctx.fillText("SETS-REPS", cols.sr, tableTop);
  ctx.fillText("MAX KG", cols.kg, tableTop);

  ctx.strokeStyle = c.line;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, tableTop + 16);
  ctx.lineTo(width - padX, tableTop + 16);
  ctx.stroke();

  ctx.font = `500 22px ${FONT}`;
  if (!m.groups.length) {
    ctx.fillStyle = c.muted;
    ctx.fillText("No exercises logged", cols.ex, tableTop + 58);
  } else {
    m.groups.forEach((g, i) => {
      const y = tableTop + 56 + i * rowH;
      const maxKg = g.metrics.highestWeight === null ? "—" : `${formatNumber(g.metrics.highestWeight)} kg`;
      ctx.fillStyle = c.ink;
      ctx.fillText(fitText(ctx, g.name.toUpperCase(), cols.eq - cols.ex - 16), cols.ex, y);
      ctx.fillText(fitText(ctx, g.equipment, cols.sr - cols.eq - 16), cols.eq, y);
      ctx.fillText(`${g.metrics.totalSets}-${g.metrics.totalReps}`, cols.sr, y);
      ctx.fillText(maxKg, cols.kg, y);
      ctx.strokeStyle = c.line;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padX, y + 22);
      ctx.lineTo(width - padX, y + 22);
      ctx.stroke();
    });
  }

  const avgW = (innerW - 40) / 3;
  [
    { v: m.averages.duration ?? "—", l: "min · Avg duration" },
    { v: m.averages.calories ?? "—", l: "kcal · Avg calories" },
    { v: m.averages.heartRate ?? "—", l: "bpm · Avg heart rate" }
  ].forEach((card, i) => {
    const cx = padX + i * (avgW + 20);
    ctx.fillStyle = c.field;
    roundRect(ctx, cx, avgY, avgW, 132, 18);
    ctx.fill();
    ctx.textAlign = "center";
    ctx.fillStyle = c.ink;
    ctx.font = `700 40px ${FONT}`;
    ctx.fillText(String(card.v), cx + avgW / 2, avgY + 64, avgW - 20);
    ctx.fillStyle = c.muted;
    ctx.font = `500 18px ${FONT}`;
    ctx.fillText(card.l, cx + avgW / 2, avgY + 102, avgW - 20);
  });

  drawWeekdayPills(ctx, weekDates(m.anchorDate), d => m.loggedDates.has(d), d => m.loggedDates.has(d), weekTop, padX, width, c);
  exportCanvas(canvas, "weekly-summary.png");
}

/* --- 3. Weekly / 8-Week Progress Chart PNG --- */
export function shareProgressChart(model) {
  const width = 900, padX = 48, height = 880;
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const ctx = canvas.getContext("2d");
  const c = themeColors();
  const css = getComputedStyle(document.documentElement);

  ctx.fillStyle = c.bg;
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = c.ink;
  ctx.font = `700 42px ${FONT}`;
  ctx.fillText(model.mode === "history" ? "8-Week Progress" : "Weekly Progress", padX, 78);

  ctx.fillStyle = c.muted;
  ctx.font = `500 24px ${FONT}`;
  ctx.fillText(model.name || "No exercises logged", padX, 118);

  const y0 = 155, panelH = 215, left = 96, right = width - padX - 24;
  const count = model.dates.length;
  const x = i => (count <= 1 ? (left + right) / 2 : left + ((right - left) * i) / (count - 1));

  model.panels.forEach((panel, k) => {
    const offset = y0 + k * panelH, top = offset + 46, bottom = offset + 178;
    const max = panelScale(panel);
    const y = v => bottom - (v / max) * (bottom - top);

    ctx.fillStyle = c.ink;
    ctx.font = `700 24px ${FONT}`;
    ctx.fillText(panel.label, padX, offset + 24);
    ctx.font = `500 20px ${FONT}`;

    if (!panelPoints(panel).length) {
      ctx.fillStyle = c.muted;
      ctx.fillText("Not recorded", left, offset + 104);
      return;
    }

    for (let j = 0; j <= 2; j++) {
      const val = (max * j) / 2;
      ctx.strokeStyle = c.lineStrong;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(left, y(val));
      ctx.lineTo(right, y(val));
      ctx.stroke();
      ctx.fillStyle = c.muted;
      ctx.fillText(formatNumber(val), padX, y(val) + 6);
    }

    panel.series.forEach((series, index) => {
      const color = css.getPropertyValue(panelColor(panel, index)).trim() || c.accent;
      const dash = panel.metric === "weight" ? seriesDash(index) : "";
      ctx.strokeStyle = color;
      ctx.lineWidth = 5;
      ctx.setLineDash(dash ? dash.split(" ").map(n => Number(n) * 2) : []);
      ctx.beginPath();
      let first = true;
      series.points.forEach((p, i) => {
        if (p.value !== null) {
          if (first) ctx.moveTo(x(i), y(p.value));
          else ctx.lineTo(x(i), y(p.value));
          first = false;
        }
      });
      ctx.stroke();
      ctx.setLineDash([]);

      series.points.forEach((p, i) => {
        if (p.value === null) return;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x(i), y(p.value), 7, 0, Math.PI * 2);
        ctx.fill();
        if (panel.series.length === 1) {
          ctx.fillStyle = c.ink;
          ctx.fillText(formatNumber(p.value), x(i) - 12, y(p.value) - 14);
        }
      });
    });
  });

  ctx.textAlign = "center";
  ctx.fillStyle = c.muted;
  ctx.font = `500 20px ${FONT}`;
  (model.labels || DAY_MED).forEach((label, i) => ctx.fillText(label, x(i), y0 + panelH * 3 + 12));

  exportCanvas(canvas, model.mode === "history" ? "8-week-progress.png" : "weekly-progress.png");
}
