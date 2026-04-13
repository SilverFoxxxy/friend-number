const THEME_KEY = "network-degree-theme";
const INPUTS_KEY = "network-degree-inputs-v2";
const CACHE_KEY = "network-degree-plot-cache-v5";
const CACHE_VERSION = 5;
const MAX_N = 100000;
const MIN_N = 2;
const K_MAX = 50;
const MIN_RUN_ANIM_SEC = 4;

class UserAbort extends Error {
  constructor() {
    super("Stopped");
    this.name = "UserAbort";
  }
}

let runAbortRequested = false;

function clearRunAbort() {
  runAbortRequested = false;
}

function requestRunAbort() {
  runAbortRequested = true;
}

function isRunAbortRequested() {
  return runAbortRequested;
}

let animationPaused = false;

function clearAnimationPause() {
  animationPaused = false;
  syncPlayPauseButtonLabel();
}

function toggleAnimationPause() {
  animationPaused = !animationPaused;
  syncPlayPauseButtonLabel();
}

function syncPlayPauseButtonLabel() {
  const btn = document.getElementById("playPauseBtn");
  if (!btn || btn.disabled) return;
  btn.textContent = animationPaused ? "Play" : "Pause";
  btn.setAttribute("aria-pressed", animationPaused ? "true" : "false");
}

function setPlayPauseControlEnabled(on) {
  const btn = document.getElementById("playPauseBtn");
  if (!btn) return;
  btn.disabled = !on;
  if (!on) {
    animationPaused = false;
    btn.textContent = "Pause";
    btn.setAttribute("aria-pressed", "false");
  }
}

/** @throws {UserAbort} */
async function waitWhilePaused() {
  while (animationPaused && !isRunAbortRequested()) {
    await new Promise((r) => setTimeout(r, 50));
  }
  if (isRunAbortRequested()) throw new UserAbort();
}

const PRESET_N = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
const PRESET_K = [3, 5, 10, 15, 20, 30, 50];
const PRESET_N_SET = new Set(PRESET_N);
const PRESET_K_SET = new Set(PRESET_K);

function presetKsForN(N) {
  return PRESET_K.filter((k) => k < N);
}

function isPresetN(n) {
  return PRESET_N_SET.has(n);
}

function isPresetPair(N, K) {
  return isPresetN(N) && PRESET_K_SET.has(K) && K < N;
}

function probKey(fofProb) {
  return fofProb === 0 ? "0" : String(fofProb);
}

/** @type {Chart[]} */
let chartInstances = [];

function getCacheRoot() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return { v: CACHE_VERSION, byN: {} };
    const o = JSON.parse(raw);
    if (o.v !== CACHE_VERSION || typeof o.byN !== "object" || !o.byN) {
      return { v: CACHE_VERSION, byN: {} };
    }
    return o;
  } catch (_) {
    return { v: CACHE_VERSION, byN: {} };
  }
}

function saveCacheRoot(root) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(root));
  } catch (_) {}
}

function chartPalette() {
  const light = document.documentElement.dataset.theme === "light";
  if (light) {
    return {
      tick: "#5a6570",
      title: "#5a6570",
      grid: "rgba(0, 0, 0, 0.08)",
      barFill: "rgba(29, 111, 184, 0.6)",
      barStroke: "rgba(29, 111, 184, 1)",
      line: "rgba(60, 130, 70, 0.95)",
      lineFill: "rgba(60, 130, 70, 0.12)",
    };
  }
  return {
    tick: "#8b9cb3",
    title: "#8b9cb3",
    grid: "rgba(255, 255, 255, 0.06)",
    barFill: "rgba(91, 155, 213, 0.65)",
    barStroke: "rgba(91, 155, 213, 1)",
    line: "rgba(180, 214, 120, 0.9)",
    lineFill: "rgba(180, 214, 120, 0.15)",
  };
}

function applyThemeToCharts() {
  const p = chartPalette();
  for (const ch of chartInstances) {
    const o = ch.options;
    if (o.plugins?.title) o.plugins.title.color = p.title;
    const sx = o.scales?.x;
    const sy = o.scales?.y;
    if (sx?.ticks) sx.ticks.color = p.tick;
    if (sx?.title) sx.title.color = p.tick;
    if (sx?.grid) sx.grid.color = p.grid;
    if (sy?.ticks) sy.ticks.color = p.tick;
    if (sy?.title) sy.title.color = p.tick;
    if (sy?.grid) sy.grid.color = p.grid;
    const ds = ch.data.datasets[0];
    if (ch.config.type === "bar") {
      ds.backgroundColor = p.barFill;
      ds.borderColor = p.barStroke;
    } else {
      ds.borderColor = p.line;
      ds.backgroundColor = p.lineFill;
    }
    ch.update("none");
  }
  resizeVisibleCharts();
}

const PLOT_VIEW_VALUES = new Set(["all", "0", "0.25", "0.5", "0.9"]);

function resizeVisibleCharts() {
  requestAnimationFrame(() => {
    for (const ch of chartInstances) {
      const card = ch.canvas.closest(".card");
      if (!card || card.offsetParent === null) continue;
      ch.resize();
    }
  });
}

function applyPlotViewSelection() {
  const sel = document.getElementById("plotViewSelect");
  const root = document.getElementById("chartsRoot");
  if (!sel || !root) return;
  let v = sel.value;
  if (!PLOT_VIEW_VALUES.has(v)) v = "all";
  root.dataset.view = v;
  root.classList.toggle("charts--single", v !== "all");
  resizeVisibleCharts();
}

function setTheme(mode) {
  document.documentElement.dataset.theme = mode;
  try {
    localStorage.setItem(THEME_KEY, mode);
  } catch (_) {}
  const btn = document.getElementById("themeToggle");
  const dark = mode === "dark";
  btn.textContent = dark ? "Light mode" : "Dark mode";
  btn.setAttribute("aria-pressed", mode === "light" ? "true" : "false");
  applyThemeToCharts();
}

function initTheme() {
  let mode = "dark";
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") mode = saved;
  } catch (_) {}
  document.documentElement.dataset.theme = mode;
  const btn = document.getElementById("themeToggle");
  btn.textContent = mode === "dark" ? "Light mode" : "Dark mode";
  btn.setAttribute("aria-pressed", mode === "light" ? "true" : "false");
}

document.getElementById("themeToggle").addEventListener("click", () => {
  setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
});

function destroyCharts() {
  for (const c of chartInstances) c.destroy();
  chartInstances = [];
}

function destroyChartsByCanvasIds(ids) {
  const set = new Set(ids);
  chartInstances = chartInstances.filter((ch) => {
    if (set.has(ch.canvas.id)) {
      ch.destroy();
      return false;
    }
    return true;
  });
}

function setStatusMessage(msg, isError) {
  const statusEl = document.getElementById("status");
  statusEl.querySelector(".status-text").textContent = msg;
  statusEl.classList.toggle("error", !!isError);
}

function yieldToBrowser() {
  return new Promise((r) => setTimeout(r, 0));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** @throws {UserAbort} */
async function sleepInterruptible(ms) {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    if (isRunAbortRequested()) throw new UserAbort();
    while (animationPaused && !isRunAbortRequested()) {
      await new Promise((r) => setTimeout(r, 50));
    }
    if (isRunAbortRequested()) throw new UserAbort();
    const left = end - performance.now();
    if (left <= 0) break;
    await new Promise((r) => setTimeout(r, Math.min(40, left)));
  }
}

function readAnimTotalSec() {
  const v = parseFloat(document.getElementById("animSec").value);
  const s = Number.isFinite(v) ? v : MIN_RUN_ANIM_SEC;
  return Math.max(MIN_RUN_ANIM_SEC, s);
}

function histogramToSparse(hist) {
  const { counts, max } = hist;
  const out = [];
  for (let d = 0; d <= max; d++) {
    if (counts[d] > 0) out.push([d, counts[d]]);
  }
  return out;
}

function sparseToHist(sparse) {
  let max = 0;
  for (let i = 0; i < sparse.length; i++) {
    const d = sparse[i][0];
    if (d > max) max = d;
  }
  const counts = new Uint32Array(max + 1);
  for (let i = 0; i < sparse.length; i++) {
    const pair = sparse[i];
    counts[pair[0]] = pair[1];
  }
  return { counts, max };
}

function meanStdFromHist(hist, N) {
  let sum = 0;
  let sumsq = 0;
  for (let d = 0; d <= hist.max; d++) {
    const c = hist.counts[d];
    if (c) {
      sum += d * c;
      sumsq += d * d * c;
    }
  }
  const mean = sum / N;
  const v = sumsq / N - mean * mean;
  return { mean, std: Math.sqrt(Math.max(0, v)) };
}

function minMaxFromHist(hist) {
  let minD = 0;
  let maxD = 0;
  let seen = false;
  for (let d = 0; d <= hist.max; d++) {
    if (hist.counts[d] > 0) {
      if (!seen) {
        minD = d;
        seen = true;
      }
      maxD = d;
    }
  }
  return { minD, maxD };
}

function steppedSortedPointsFromHist(hist, N) {
  const pairs = [];
  for (let d = 0; d <= hist.max; d++) {
    if (hist.counts[d] > 0) pairs.push([d, hist.counts[d]]);
  }
  pairs.sort((a, b) => a[0] - b[0]);
  const pts = [];
  let r = 1;
  for (let i = 0; i < pairs.length; i++) {
    const [d, c] = pairs[i];
    pts.push({ x: r, y: d });
    r += c;
  }
  return pts;
}

function histogram(inDeg, N) {
  let max = 0;
  for (let i = 0; i < N; i++) if (inDeg[i] > max) max = inDeg[i];
  const counts = new Uint32Array(max + 1);
  for (let i = 0; i < N; i++) counts[inDeg[i]]++;
  return { counts, max };
}

function createRoundRobinSimulator(N, fofProb) {
  const inDeg = new Uint32Array(N);
  const out = Array.from({ length: N }, () => new Set());
  const FOF_RETRIES = 12;

  function pickRandomFromSet(s) {
    const n = s.size;
    if (n === 0) return -1;
    let pick = (Math.random() * n) | 0;
    for (const x of s) {
      if (pick-- === 0) return x;
    }
    return -1;
  }

  function randomUniformTarget(i, chosen) {
    for (let t = 0; t < 100000; t++) {
      const j = (Math.random() * N) | 0;
      if (j !== i && !chosen.has(j)) return j;
    }
    for (let j = 0; j < N; j++) {
      if (j !== i && !chosen.has(j)) return j;
    }
    throw new Error("no target");
  }

  function addOneFriend(i) {
    const chosen = out[i];
    let j = -1;
    if (fofProb > 0 && Math.random() < fofProb && chosen.size > 0) {
      for (let t = 0; t < FOF_RETRIES; t++) {
        const f = pickRandomFromSet(chosen);
        if (f < 0) break;
        const friendsOfF = out[f];
        if (friendsOfF.size === 0) continue;
        const g = pickRandomFromSet(friendsOfF);
        if (g < 0 || g === i) continue;
        if (chosen.has(g)) {
          j = randomUniformTarget(i, chosen);
          break;
        }
        j = g;
        break;
      }
    }
    if (j < 0) j = randomUniformTarget(i, chosen);
    chosen.add(j);
    inDeg[j]++;
  }

  return {
    inDeg,
    addRound() {
      for (let i = 0; i < N; i++) addOneFriend(i);
    },
  };
}

function simulateRoundRobin(N, fofProb, maxRounds, checkpointRounds, onCheckpoint, shouldAbort) {
  const sim = createRoundRobinSimulator(N, fofProb);
  for (let round = 0; round < maxRounds; round++) {
    if (shouldAbort && shouldAbort()) throw new UserAbort();
    sim.addRound();
    const r = round + 1;
    if (checkpointRounds && onCheckpoint && checkpointRounds.has(r)) {
      onCheckpoint(r, sim.inDeg);
    }
  }
  return sim.inDeg;
}

function drawSortedFromHist(canvasId, hist, stats, N) {
  const pal = chartPalette();
  const points = steppedSortedPointsFromHist(hist, N);
  const { minD, maxD } = minMaxFromHist(hist);

  const ctx = document.getElementById(canvasId).getContext("2d");
  const ch = new Chart(ctx, {
    type: "line",
    data: {
      datasets: [
        {
          label: "In-degree",
          data: points,
          borderColor: pal.line,
          backgroundColor: pal.lineFill,
          borderWidth: 1.25,
          pointRadius: 0,
          stepped: "after",
          fill: false,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      parsing: false,
      plugins: {
        legend: { display: false },
        title: {
          display: true,
          text: `min ${minD}, max ${maxD}, mean ${stats.mean.toFixed(3)}, σ ${stats.std.toFixed(3)}`,
          color: pal.title,
          font: { size: 12 },
        },
      },
      scales: {
        x: {
          type: "linear",
          min: 1,
          max: N,
          title: { display: true, text: "Rank (stepped from histogram)", color: pal.tick },
          ticks: { color: pal.tick, maxTicksLimit: 8 },
          grid: { color: pal.grid },
        },
        y: {
          title: { display: true, text: "In-degree", color: pal.tick },
          ticks: { color: pal.tick },
          grid: { color: pal.grid },
          beginAtZero: true,
        },
      },
    },
  });
  chartInstances.push(ch);
}

function drawChart(canvasId, hist, stats) {
  const pal = chartPalette();
  const { counts, max } = hist;
  const labels = [];
  const data = [];
  for (let d = 0; d <= max; d++) {
    if (counts[d] > 0) {
      labels.push(String(d));
      data.push(counts[d]);
    }
  }

  const ctx = document.getElementById(canvasId).getContext("2d");
  const ch = new Chart(ctx, {
    type: "bar",
    data: {
      labels,
      datasets: [
        {
          label: "Count of nodes",
          data,
          backgroundColor: pal.barFill,
          borderColor: pal.barStroke,
          borderWidth: 1,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        title: {
          display: true,
          text: `mean in-degree ${stats.mean.toFixed(3)}, σ ${stats.std.toFixed(3)}`,
          color: pal.title,
          font: { size: 12 },
        },
      },
      scales: {
        x: {
          title: { display: true, text: "In-degree", color: pal.tick },
          ticks: { color: pal.tick, maxRotation: 45 },
          grid: { color: pal.grid },
        },
        y: {
          title: { display: true, text: "Frequency", color: pal.tick },
          ticks: { color: pal.tick },
          grid: { color: pal.grid },
          beginAtZero: true,
        },
      },
    },
  });
  chartInstances.push(ch);
}

function updateBarChartFromHist(ch, hist, stats) {
  const pal = chartPalette();
  const { counts, max } = hist;
  const labels = [];
  const data = [];
  for (let d = 0; d <= max; d++) {
    if (counts[d] > 0) {
      labels.push(String(d));
      data.push(counts[d]);
    }
  }
  ch.data.labels = labels;
  ch.data.datasets[0].data = data;
  ch.data.datasets[0].backgroundColor = pal.barFill;
  ch.data.datasets[0].borderColor = pal.barStroke;
  ch.options.plugins.title.text = `mean in-degree ${stats.mean.toFixed(3)}, σ ${stats.std.toFixed(3)}`;
  ch.options.plugins.title.color = pal.title;
  ch.update("none");
}

function updateSortedLineFromHist(ch, hist, stats, N) {
  const pal = chartPalette();
  const points = steppedSortedPointsFromHist(hist, N);
  const { minD, maxD } = minMaxFromHist(hist);
  ch.data.datasets[0].data = points;
  ch.data.datasets[0].borderColor = pal.line;
  ch.data.datasets[0].backgroundColor = pal.lineFill;
  ch.options.plugins.title.text = `min ${minD}, max ${maxD}, mean ${stats.mean.toFixed(3)}, σ ${stats.std.toFixed(3)}`;
  ch.options.plugins.title.color = pal.title;
  ch.options.scales.x.max = N;
  ch.options.scales.x.title.color = pal.tick;
  ch.options.scales.x.ticks.color = pal.tick;
  ch.options.scales.x.grid.color = pal.grid;
  ch.options.scales.y.title.color = pal.tick;
  ch.options.scales.y.ticks.color = pal.tick;
  ch.options.scales.y.grid.color = pal.grid;
  ch.update("none");
}

function updateCaseChartsFromHist(caseIndex, hist, stats, N) {
  const i = caseIndex * 2;
  updateBarChartFromHist(chartInstances[i], hist, stats);
  updateSortedLineFromHist(chartInstances[i + 1], hist, stats, N);
}

function drawCasePair(c, hist, N) {
  const stats = meanStdFromHist(hist, N);
  destroyChartsByCanvasIds([c.histId, c.sortId]);
  drawChart(c.histId, hist, stats);
  drawSortedFromHist(c.sortId, hist, stats, N);
}

function drawAllCasesFromHistograms(block, N) {
  destroyCharts();
  for (const c of cases) {
    const hist = sparseToHist(block[probKey(c.fofProb)].h);
    const stats = meanStdFromHist(hist, N);
    drawChart(c.histId, hist, stats);
    drawSortedFromHist(c.sortId, hist, stats, N);
  }
}

const cases = [
  { fofProb: 0, histId: "hist0", sortId: "sort0", label: "p=0%" },
  { fofProb: 0.25, histId: "hist25", sortId: "sort25", label: "p=25%" },
  { fofProb: 0.5, histId: "hist50", sortId: "sort50", label: "p=50%" },
  { fofProb: 0.9, histId: "hist90", sortId: "sort90", label: "p=90%" },
];

const PROB_KEYS = ["0", "0.25", "0.5", "0.9"];

function loadPlotsFromCache(N, K) {
  if (!isPresetPair(N, K)) return false;
  const root = getCacheRoot();
  const block = root.byN[String(N)]?.[String(K)];
  if (!block) return false;
  for (let i = 0; i < PROB_KEYS.length; i++) {
    const pk = PROB_KEYS[i];
    const e = block[pk];
    if (!e || !Array.isArray(e.h)) return false;
  }
  drawAllCasesFromHistograms(block, N);
  return true;
}

function savePairToRoot(root, N, K, pk, sparse) {
  const sN = String(N);
  const sK = String(K);
  if (!root.byN[sN]) root.byN[sN] = {};
  if (!root.byN[sN][sK]) root.byN[sN][sK] = {};
  root.byN[sN][sK][pk] = { h: sparse };
}

function getUiWatchNK() {
  const mode = document.querySelector('input[name="srcMode"]:checked')?.value;
  if (mode === "saved") {
    const N = parseInt(document.getElementById("savedN").value, 10);
    const K = parseInt(document.getElementById("savedK").value, 10);
    return { N, K };
  }
  const { N, K } = readInputParams();
  return { N, K };
}

function maybeRefreshWatchPlots(Nsim, roundK, viewN, viewK, c, hist) {
  if (Nsim !== viewN || roundK !== viewK) return;
  drawCasePair(c, hist, Nsim);
}

function readInputParams() {
  const N = parseInt(document.getElementById("inputN").value.trim(), 10);
  const K = parseInt(document.getElementById("inputK").value.trim(), 10);
  return { N, K };
}

function refillSavedKOptions() {
  const root = getCacheRoot();
  const nSel = document.getElementById("savedN");
  const kSel = document.getElementById("savedK");
  const N = parseInt(nSel.value, 10);
  if (!Number.isFinite(N)) {
    kSel.innerHTML = "";
    const ko = document.createElement("option");
    ko.value = "";
    ko.textContent = "—";
    kSel.appendChild(ko);
    return;
  }
  const kKeys = Object.keys(root.byN[String(N)] || {})
    .map((x) => parseInt(x, 10))
    .filter((k) => Number.isFinite(k))
    .sort((a, b) => a - b);
  const prevK = kSel.value;
  kSel.innerHTML = "";
  for (const k of kKeys) {
    const opt = document.createElement("option");
    opt.value = String(k);
    opt.textContent = String(k);
    kSel.appendChild(opt);
  }
  if (kKeys.length === 0) {
    const ko = document.createElement("option");
    ko.value = "";
    ko.textContent = "—";
    kSel.appendChild(ko);
    return;
  }
  if (prevK && kKeys.includes(parseInt(prevK, 10))) kSel.value = prevK;
  else kSel.value = String(kKeys[0]);
}

let savedNListenerBound = false;

function populateSavedSelects() {
  const root = getCacheRoot();
  const nSel = document.getElementById("savedN");
  const kSel = document.getElementById("savedK");
  const nKeys = Object.keys(root.byN)
    .map((x) => parseInt(x, 10))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);
  const prevN = nSel.value;
  nSel.innerHTML = "";
  for (const n of nKeys) {
    const opt = document.createElement("option");
    opt.value = String(n);
    opt.textContent = String(n);
    nSel.appendChild(opt);
  }
  if (nKeys.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "(empty cache)";
    nSel.appendChild(opt);
    kSel.innerHTML = "";
    const ko = document.createElement("option");
    ko.value = "";
    ko.textContent = "—";
    kSel.appendChild(ko);
    return;
  }
  if (prevN && nKeys.includes(parseInt(prevN, 10))) nSel.value = prevN;
  if (!savedNListenerBound) {
    savedNListenerBound = true;
    nSel.addEventListener("change", () => {
      refillSavedKOptions();
      saveUiState();
    });
  }
  refillSavedKOptions();
}

function syncModePanels() {
  const inputMode = document.getElementById("modeInput").checked;
  document.getElementById("panelInput").classList.toggle("hidden", !inputMode);
  document.getElementById("panelSaved").classList.toggle("hidden", inputMode);
}

function saveUiState() {
  try {
    const payload = {
      mode: document.getElementById("modeInput").checked ? "input" : "saved",
      inputN: document.getElementById("inputN").value,
      inputK: document.getElementById("inputK").value,
      animSec: document.getElementById("animSec").value,
      savedN: document.getElementById("savedN").value,
      savedK: document.getElementById("savedK").value,
      plotView: document.getElementById("plotViewSelect").value,
    };
    localStorage.setItem(INPUTS_KEY, JSON.stringify(payload));
  } catch (_) {}
}

function restoreUiState() {
  try {
    const raw = localStorage.getItem(INPUTS_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw);
    if (o.mode === "saved") {
      document.getElementById("modeSaved").checked = true;
    } else {
      document.getElementById("modeInput").checked = true;
    }
    if (o.inputN != null) document.getElementById("inputN").value = String(o.inputN);
    if (o.inputK != null) document.getElementById("inputK").value = String(o.inputK);
    if (o.animSec != null) document.getElementById("animSec").value = String(o.animSec);
    if (o.plotView != null && PLOT_VIEW_VALUES.has(String(o.plotView))) {
      document.getElementById("plotViewSelect").value = String(o.plotView);
    }
    syncModePanels();
    return o;
  } catch (_) {
    return null;
  }
}

function setBusy(loading, ids, showStop = true) {
  const statusEl = document.getElementById("status");
  statusEl.classList.toggle("loading", loading);
  for (const id of ids) {
    const el = document.getElementById(id);
    if (el) el.disabled = loading;
  }
  const stopBtn = document.getElementById("stopBtn");
  if (stopBtn) stopBtn.disabled = !(loading && showStop);
}

function runInputSimulation(opts) {
  const preferCache = opts && opts.preferCache === true;
  const statusEl = document.getElementById("status");
  statusEl.classList.remove("error");

  const { N, K } = readInputParams();
  if (!Number.isFinite(N) || N < MIN_N || N > MAX_N) {
    setStatusMessage(`N must be an integer between ${MIN_N} and ${MAX_N}.`, true);
    return;
  }
  if (!Number.isFinite(K) || K < 1) {
    setStatusMessage("k must be a positive integer.", true);
    return;
  }
  if (K >= N) {
    setStatusMessage("Need k < N so each node can pick k distinct others.", true);
    return;
  }

  const busyIds = ["runBtn", "rebuildCacheBtn", "rebuildCacheBtn2", "loadSavedBtn", "animSec", "inputN", "inputK"];
  setBusy(true, busyIds);
  setStatusMessage(
    preferCache && isPresetPair(N, K) ? `Loading N=${N.toLocaleString()}, k=${K}…` : `Computing N=${N.toLocaleString()}, k=${K}…`,
    false,
  );
  destroyCharts();

  setTimeout(async () => {
    clearRunAbort();
    clearAnimationPause();
    try {
      if (preferCache && isPresetPair(N, K) && loadPlotsFromCache(N, K)) {
        saveUiState();
        setStatusMessage(
          `Restored cached histograms for N=${N.toLocaleString()}, k=${K}. Run simulation to recompute.`,
          false,
        );
        return;
      }

      const animTotalSec = readAnimTotalSec();
      const frameSec = animTotalSec / K;
      setPlayPauseControlEnabled(true);
      const { tWall, bundle } = await runInputSimulationLive(N, K, animTotalSec);

      const root = getCacheRoot();
      if (isPresetPair(N, K)) {
        for (const c of cases) {
          savePairToRoot(root, N, K, probKey(c.fofProb), bundle[probKey(c.fofProb)].h);
        }
        saveCacheRoot(root);
      }

      saveUiState();
      const note = isPresetPair(N, K) ? " Sparse histograms saved for this preset (N,k)." : "";
      setStatusMessage(
        `Done: ${K} rounds × ${N.toLocaleString()} nodes; mean in-degree = ${K}. ` +
          `Paced ≥${animTotalSec}s total (${frameSec.toFixed(3)}s × ${K} frames). ` +
          `Wall time ${(tWall / 1000).toFixed(1)}s.${note}`,
        false,
      );
    } catch (e) {
      if (e instanceof UserAbort) {
        setStatusMessage("Stopped. Charts show the last completed round.", false);
      } else {
        setStatusMessage(String(e && e.message ? e.message : e), true);
      }
    } finally {
      setPlayPauseControlEnabled(false);
      setBusy(false, busyIds);
    }
  }, 0);
}

async function runInputSimulationLive(N, K, animTotalSec) {
  const totalMs = animTotalSec * 1000;
  const frameMs = totalMs / K;
  const frameSec = animTotalSec / K;
  const sims = cases.map((c) => createRoundRobinSimulator(N, c.fofProb));
  const t0 = performance.now();
  let chartsCreated = false;

  for (let r = 0; r < K; r++) {
    await waitWhilePaused();
    if (isRunAbortRequested()) throw new UserAbort();
    for (let si = 0; si < sims.length; si++) sims[si].addRound();

    if (!chartsCreated) {
      destroyCharts();
      for (let ci = 0; ci < cases.length; ci++) {
        const hist = histogram(sims[ci].inDeg, N);
        const stats = meanStdFromHist(hist, N);
        const c = cases[ci];
        drawChart(c.histId, hist, stats);
        drawSortedFromHist(c.sortId, hist, stats, N);
      }
      chartsCreated = true;
    } else {
      for (let ci = 0; ci < cases.length; ci++) {
        const hist = histogram(sims[ci].inDeg, N);
        const stats = meanStdFromHist(hist, N);
        updateCaseChartsFromHist(ci, hist, stats, N);
      }
    }

    setStatusMessage(`Round ${r + 1} / ${K} · ${frameSec.toFixed(3)}s per frame (${animTotalSec}s ÷ k)…`, false);

    await sleepInterruptible(frameMs);
  }

  const bundle = {};
  for (let ci = 0; ci < cases.length; ci++) {
    const hist = histogram(sims[ci].inDeg, N);
    bundle[probKey(cases[ci].fofProb)] = { h: histogramToSparse(hist) };
  }

  return { tWall: performance.now() - t0, bundle };
}

function loadSavedPlots() {
  const N = parseInt(document.getElementById("savedN").value, 10);
  const K = parseInt(document.getElementById("savedK").value, 10);
  if (!Number.isFinite(N) || !Number.isFinite(K)) {
    setStatusMessage("Choose N and k from the cache lists.", true);
    return;
  }
  setBusy(true, ["runBtn", "rebuildCacheBtn", "rebuildCacheBtn2", "loadSavedBtn", "animSec", "inputN", "inputK"], false);
  setStatusMessage(`Loading N=${N}, k=${K}…`, false);
  destroyCharts();
  setTimeout(() => {
    try {
      if (loadPlotsFromCache(N, K)) {
        saveUiState();
        setStatusMessage(`Showing saved plots for N=${N.toLocaleString()}, k=${K}.`, false);
      } else {
        setStatusMessage(`No complete cache for N=${N}, k=${K}. Run “Build preset cache” first.`, true);
      }
    } finally {
      setBusy(false, ["runBtn", "rebuildCacheBtn", "rebuildCacheBtn2", "loadSavedBtn", "animSec", "inputN", "inputK"], false);
    }
  }, 0);
}

async function runPresetCacheBuild() {
  clearRunAbort();
  clearAnimationPause();
  const statusEl = document.getElementById("status");
  statusEl.classList.remove("error");
  setBusy(true, [
    "runBtn",
    "rebuildCacheBtn",
    "rebuildCacheBtn2",
    "loadSavedBtn",
    "animSec",
    "inputN",
    "inputK",
    "modeInput",
    "modeSaved",
  ]);
  statusEl.classList.add("loading");

  const root = getCacheRoot();
  root.v = CACHE_VERSION;
  if (typeof root.byN !== "object" || !root.byN) root.byN = {};

  const t0 = performance.now();
  let step = 0;

  try {
    for (let ni = 0; ni < PRESET_N.length; ni++) {
      const N = PRESET_N[ni];
      const maxRounds = Math.min(K_MAX, N - 1);
      if (maxRounds < 1) continue;
      const ckList = presetKsForN(N).filter((k) => k <= maxRounds);
      if (ckList.length === 0) continue;
      const ckSet = new Set(ckList);
      const { N: viewN, K: viewK } = getUiWatchNK();

      for (let ci = 0; ci < cases.length; ci++) {
        const c = cases[ci];
        const pk = probKey(c.fofProb);
        simulateRoundRobin(
          N,
          c.fofProb,
          maxRounds,
          ckSet,
          (roundK, inDeg) => {
            const hist = histogram(inDeg, N);
            const sparse = histogramToSparse(hist);
            savePairToRoot(root, N, roundK, pk, sparse);
            maybeRefreshWatchPlots(N, roundK, viewN, viewK, c, hist);
          },
          isRunAbortRequested,
        );
        step++;
        setStatusMessage(
          `Building cache… N=${N} (${ni + 1}/${PRESET_N.length}), ${c.label} (${step}/${PRESET_N.length * cases.length})`,
          false,
        );
        await yieldToBrowser();
        if (isRunAbortRequested()) throw new UserAbort();
      }

      saveCacheRoot(root);
      populateSavedSelects();
      setStatusMessage(`Saved checkpoints for N=${N}.`, false);
      await yieldToBrowser();
      if (isRunAbortRequested()) throw new UserAbort();
    }

    const ms = performance.now() - t0;
    saveCacheRoot(root);
    populateSavedSelects();
    setStatusMessage(`Preset cache complete in ${(ms / 1000).toFixed(1)} s.`, false);
  } catch (e) {
    if (e instanceof UserAbort) {
      try {
        saveCacheRoot(root);
        populateSavedSelects();
      } catch (_) {}
      setStatusMessage("Stopped. Partial preset cache was saved.", false);
    } else {
      setStatusMessage(String(e && e.message ? e.message : e), true);
    }
  } finally {
    statusEl.classList.remove("loading");
    setBusy(false, [
      "runBtn",
      "rebuildCacheBtn",
      "rebuildCacheBtn2",
      "loadSavedBtn",
      "animSec",
      "inputN",
      "inputK",
      "modeInput",
      "modeSaved",
    ]);
  }
}

document.getElementById("modeInput").addEventListener("change", () => {
  syncModePanels();
  saveUiState();
});
document.getElementById("modeSaved").addEventListener("change", () => {
  syncModePanels();
  populateSavedSelects();
  saveUiState();
});
document.getElementById("inputN").addEventListener("change", saveUiState);
document.getElementById("inputK").addEventListener("change", saveUiState);
document.getElementById("animSec").addEventListener("change", saveUiState);
document.getElementById("savedN").addEventListener("change", saveUiState);
document.getElementById("savedK").addEventListener("change", saveUiState);

document.getElementById("runBtn").addEventListener("click", () => runInputSimulation({ preferCache: false }));
document.getElementById("loadSavedBtn").addEventListener("click", () => {
  saveUiState();
  loadSavedPlots();
});
document.getElementById("rebuildCacheBtn").addEventListener("click", () => runPresetCacheBuild());
document.getElementById("rebuildCacheBtn2").addEventListener("click", () => runPresetCacheBuild());
document.getElementById("stopBtn").addEventListener("click", () => requestRunAbort());
document.getElementById("playPauseBtn").addEventListener("click", () => toggleAnimationPause());
document.getElementById("plotViewSelect").addEventListener("change", () => {
  applyPlotViewSelection();
  saveUiState();
});

let resizeChartsT;
window.addEventListener("resize", () => {
  clearTimeout(resizeChartsT);
  resizeChartsT = setTimeout(resizeVisibleCharts, 120);
});

initTheme();
const restored = restoreUiState();
populateSavedSelects();
if (restored && restored.savedN != null && document.querySelector(`#savedN option[value="${restored.savedN}"]`)) {
  document.getElementById("savedN").value = String(restored.savedN);
  refillSavedKOptions();
  if (restored.savedK != null && document.querySelector(`#savedK option[value="${restored.savedK}"]`)) {
    document.getElementById("savedK").value = String(restored.savedK);
  }
}
applyPlotViewSelection();

requestAnimationFrame(() => {
  if (document.getElementById("modeInput").checked) {
    runInputSimulation({ preferCache: true });
  } else {
    loadSavedPlots();
  }
});
