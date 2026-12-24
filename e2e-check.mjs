/* Full E2E & Visual Audit: node e2e-check.mjs [url] */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const ROOT = process.cwd();
const ARTIFACTS = path.join(ROOT, "test-artifacts");
fs.mkdirSync(ARTIFACTS, { recursive: true });

const MIME = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "application/javascript",
  ".json": "application/json",
  ".png": "image/png"
};

function startStaticServer() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const cleanUrl = (req.url || "/").split("?")[0];
      const filePath = path.join(ROOT, cleanUrl === "/" ? "index.html" : cleanUrl);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404).end("Not found");
        return;
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/` });
    });
  });
}

function dateKey(date) {
  const pad = n => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function shiftDate(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return dateKey(d);
}

function mondayOf(date = new Date()) {
  const d = new Date(date);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

async function assertLayoutAndBounds(page, label, selectors = []) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth
  }));
  assert.ok(
    scrollWidth <= innerWidth,
    `[${label}] Horizontal overflow: scrollWidth=${scrollWidth} > innerWidth=${innerWidth}`
  );

  for (const sel of selectors) {
    const loc = page.locator(sel).first();
    if ((await loc.count()) === 0 || !(await loc.isVisible())) continue;
    await loc.scrollIntoViewIfNeeded();
    const box = await loc.boundingBox();
    assert.ok(box, `[${label}] Missing bounding box for ${sel}`);
    assert.ok(box.x >= -1, `[${label}] ${sel} clipped on left (x=${box.x})`);
    assert.ok(box.x + box.width <= innerWidth + 1, `[${label}] ${sel} clipped on right (${box.x + box.width} > ${innerWidth})`);

    // Hit-test center point to catch overlapping bars/toasts
    const hitOk = await loc.evaluate(el => {
      const r = el.getBoundingClientRect();
      const topEl = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!(topEl && (topEl === el || el.contains(topEl) || topEl.contains(el)));
    });
    assert.ok(hitOk, `[${label}] ${sel} is occluded by another element`);
  }
}

async function runSuite(page, url, label, tag) {
  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];

  page.on("pageerror", err => pageErrors.push(err.message));
  page.on("console", msg => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("response", res => {
    if (res.url().startsWith(url) && res.status() >= 400) {
      failedRequests.push(`${res.status()} ${res.url()}`);
    }
  });

  await page.goto(url, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem("gymlog:theme", "dark");
  });
  await page.reload({ waitUntil: "networkidle" });

  // 1. Landmarks & Initial Geometry
  assert.equal(await page.locator(".week-dock").count(), 0, `[${label}] Leftover .week-dock found`);
  assert.equal(await page.locator("#share-day").count(), 1, `[${label}] Expected exactly 1 #share-day`);
  await assertLayoutAndBounds(page, `${label} initial`, [
    "#summary-open",
    "#theme-toggle",
    "#add-exercise",
    "#share-day",
    "#heart-rate"
  ]);

  // 2. Negative: Incomplete exercise blocks "+ Add exercise"
  await page.click("#add-exercise");
  assert.equal(await page.locator(".exercise-row").count(), 1, `[${label}] Blank row should block + Add exercise`);

  // 3. Autocomplete + Muscle Pill + Barbell 15 kg ±1 Stepper + Clamping
  const nameInput = page.locator(".exercise-name").first();
  await nameInput.fill("Bench");
  await page.locator('.suggestions li:has-text("Bench Press")').first().click();
  assert.equal(await page.locator(".muscle-pill").first().textContent(), "Chest", `[${label}] Muscle pill missing`);

  const equipSelect = page.locator(".exercise-equip-row select").first();
  await equipSelect.selectOption("Barbell");

  const readout = page.locator(".bar-weight-readout").first();
  const plusBar = page.locator('button[aria-label="Increase bar weight by 1 kg"]').first();
  const minusBar = page.locator('button[aria-label="Decrease bar weight by 1 kg"]').first();
  assert.equal(await readout.textContent(), "15 kg", `[${label}] Default bar weight must be 15 kg`);
  assert.equal(await readout.evaluate(el => el.tagName), "SPAN", `[${label}] Bar readout must not be an input`);

  await plusBar.click();
  assert.equal(await readout.textContent(), "16 kg");
  await minusBar.click();
  assert.equal(await readout.textContent(), "15 kg");

  // Clamping at 5 kg and 30 kg
  for (let i = 0; i < 12; i++) await minusBar.click();
  assert.equal(await readout.textContent(), "5 kg", `[${label}] Min bar weight should clamp at 5 kg`);
  for (let i = 0; i < 30; i++) await plusBar.click();
  assert.equal(await readout.textContent(), "30 kg", `[${label}] Max bar weight should clamp at 30 kg`);
  for (let i = 0; i < 15; i++) await minusBar.click();
  assert.equal(await readout.textContent(), "15 kg");

  // 4. Negative: Numeric Sanitizer + Plate Helper Visibility
  const set1Reps = page.locator('input[aria-label="Set 1 reps"]').first();
  const set1Kg = page.locator('input[aria-label="Set 1 weight in kg"]').first();

  await set1Reps.fill("8abc!@#");
  assert.equal(await set1Reps.inputValue(), "8", `[${label}] Reps did not strip non-digits`);

  await set1Kg.fill("15");
  assert.equal(await page.locator(".plate-helper").first().isHidden(), true, `[${label}] Plate helper should hide when kg <= barWeight`);

  await set1Kg.fill("50.5.2kg");
  assert.equal(await set1Kg.inputValue(), "50.52", `[${label}] kg did not strip invalid chars`);
  await set1Kg.fill("50");
  assert.ok(
    (await page.locator(".plate-helper").first().textContent()).includes("Bar 15 kg"),
    `[${label}] Plate helper missing for 50 kg Barbell`
  );

  await assertLayoutAndBounds(page, `${label} barbell active`, [
    'button[aria-label="Remove exercise 1"]',
    'button[aria-label="Increase bar weight by 1 kg"]',
    'button[aria-label="Add set"]'
  ]);

  // 5. Dynamic Sets: "+" adds EMPTY Set 2, blocks "+ Add exercise" until filled or removed
  await page.locator('button[aria-label="Add set"]').first().click();
  assert.equal(await page.locator('input[aria-label="Set 2 reps"]').first().inputValue(), "", `[${label}] Set 2 reps must start empty`);
  assert.equal(await page.locator('input[aria-label="Set 2 weight in kg"]').first().inputValue(), "", `[${label}] Set 2 kg must start empty`);

  await page.click("#add-exercise");
  assert.equal(await page.locator(".exercise-row").count(), 1, `[${label}] Empty Set 2 should block + Add exercise`);

  await page.locator('button[aria-label="Remove set 2"]').first().click();
  await page.click("#add-exercise");
  assert.equal(await page.locator(".exercise-row").count(), 2, `[${label}] Complete row 1 should allow adding row 2`);

  // Remove blank row 2, verify Bodyweight disables kg & hides stepper
  await page.locator('button[aria-label="Remove exercise 2"]').click();
  await page.waitForTimeout(100);

  // 6. Session Metrics Sanitizer & Effort Slider
  await page.fill("#duration", "45min");
  assert.equal(await page.inputValue("#duration"), "45");
  await page.fill("#calories", "310kcal");
  assert.equal(await page.inputValue("#calories"), "310");
  await page.fill("#heart-rate", "124bpm");
  assert.equal(await page.inputValue("#heart-rate"), "124");

  await page.locator("#session-effort").fill("4");
  await page.locator("#session-effort").dispatchEvent("input");
  assert.equal(await page.locator("#session-effort-value").textContent(), "Hard");
  await page.click("#session-effort-clear");
  assert.equal(await page.locator("#session-effort-value").textContent(), "Not recorded");

  // Save Dark Mode screenshot
  await page.screenshot({ path: path.join(ARTIFACTS, `${tag}-dark.png`), fullPage: true });

  // 7. Reload Persistence + Theme Toggle (Light Mode screenshot)
  await page.click("#theme-toggle");
  await page.reload({ waitUntil: "networkidle" });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "light", `[${label}] Theme did not persist`);
  assert.equal(await page.locator(".exercise-name").first().inputValue(), "Bench Press", `[${label}] Exercise did not persist`);
  assert.equal(await page.inputValue("#duration"), "45", `[${label}] Duration did not persist`);
  await assertLayoutAndBounds(page, `${label} light mode`, ["#add-exercise", "#share-day"]);
  await page.screenshot({ path: path.join(ARTIFACTS, `${tag}-light.png`), fullPage: true });

  // 8. Delete & 5-Second Undo
  await page.locator('button[aria-label="Remove exercise 1"]').click();
  assert.equal(await page.locator("#undo-toast").isVisible(), true, `[${label}] Undo toast did not appear`);
  await page.click("#undo-button");
  assert.equal(await page.locator(".exercise-name").first().inputValue(), "Bench Press", `[${label}] Undo did not restore exercise`);

  // 9. Equipment Switching: Bodyweight & Dumbbell hide stepper/helper
  await equipSelect.selectOption("Bodyweight");
  assert.equal(await page.locator(".bar-stepper").count(), 0);
  assert.equal(await page.locator('input[aria-label="Set 1 weight in kg"]').first().isDisabled(), true);
  await equipSelect.selectOption("Dumbbell");
  assert.equal(await page.locator(".bar-stepper").count(), 0);
  assert.equal(await page.locator(".plate-helper").count(), 0);
  await equipSelect.selectOption("Barbell");

  // 10. PR Badge, Weekly Streak & 8-Week History
  const prevDate = shiftDate(-7);
  const mon = mondayOf();
  const histWeeks = [3, 2, 1].map(w => {
    const d = new Date(mon);
    d.setDate(d.getDate() - 7 * w);
    return {
      week: dateKey(d),
      exercises: { "Bench Press": { maxKg: 40 + w, totalReps: 24, totalSets: 3, byEquip: { Barbell: 40 + w } } }
    };
  });

  await page.evaluate(
    ({ prevDate, histWeeks }) => {
      localStorage.setItem(
        "gymlog:last-lift",
        JSON.stringify({ "bench press|barbell": { maxKg: 45, prevMaxKg: null, sets: 1, repsSummary: "1×8", date: prevDate } })
      );
      localStorage.setItem("gymlog:history", JSON.stringify(histWeeks));
    },
    { prevDate, histWeeks }
  );
  await page.reload({ waitUntil: "networkidle" });

  assert.equal(await page.locator(".pr-pill").first().textContent(), "PR +5 kg", `[${label}] PR badge missing`);

  await page.click("#chart-mode-history");
  assert.equal(await page.locator("#chart-mode-history").getAttribute("aria-pressed"), "true");
  await page.click("#chart-mode-week");

  await page.click("#summary-open");
  assert.equal(await page.locator("#summary-dialog").evaluate(d => d.open), true);
  assert.equal(await page.locator("#summary-streak").textContent(), "4w streak", `[${label}] 4w streak badge missing`);
  if (tag === "mobile") {
    await page.screenshot({ path: path.join(ARTIFACTS, "mobile-summary.png"), fullPage: true });
  }
  await page.click("#summary-close");

  // 11. Corrupt Storage Guard
  await page.evaluate(() => localStorage.setItem("gymlog:v3", "{corrupt"));
  await page.reload({ waitUntil: "networkidle" });
  assert.equal(await page.locator("#save-status").getAttribute("data-kind"), "error", `[${label}] Corrupt storage error not shown`);

  // 12. Code Health Assertions
  assert.equal(pageErrors.length, 0, `[${label}] Page errors: ${pageErrors.join("; ")}`);
  assert.equal(consoleErrors.length, 0, `[${label}] Console errors: ${consoleErrors.join("; ")}`);
  assert.equal(failedRequests.length, 0, `[${label}] Failed requests: ${failedRequests.join("; ")}`);

  console.log(`PASS [${label}] All layout, functional, negative, and persistence checks passed.`);
}

const targetArg = process.argv[2];
const local = targetArg ? null : await startStaticServer();
const url = targetArg || local.url;

const browser = await chromium.launch({ headless: true });
try {
  const desktop = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await runSuite(desktop, url, "Desktop 1280x800", "desktop");
  await desktop.close();

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
  await runSuite(mobile, url, "Mobile 390x844", "mobile");
  await mobile.close();
} finally {
  await browser.close();
  if (local) local.server.close();
}
