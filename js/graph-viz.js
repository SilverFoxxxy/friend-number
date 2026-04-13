/**
 * 2D graph view: configurable N, k; p=100% friend-of-friend.
 * Layout: by final in-degree, first spreadCount vertices use max–min spread (40 candidates).
 * Each non–spread-prefix vertex: 40 random candidates minimizing sum distance to placed out-friends.
 * Then force-directed polish: springs on directed edges + repulsion (full if N small, sampled if large).
 */
const THEME_KEY = "network-degree-theme";
const GRAPH_PARAMS_KEY = "network-degree-graph-params-v1";

const VIZ_FOF = 1;
const FOF_RETRIES = 12;
const LAYOUT_SPREAD_MAX = 50;
const LAYOUT_CANDIDATES = 40;
const LAYOUT_PAD = 0.06;
const MIN_N = 10;
const MAX_N = 5000;
const MAX_K_CAP = 200;

function pickRandomFromSet(s) {
  const n = s.size;
  if (n === 0) return -1;
  let pick = (Math.random() * n) | 0;
  for (const x of s) {
    if (pick-- === 0) return x;
  }
  return -1;
}

function randomUniformTarget(i, chosen, N) {
  for (let t = 0; t < 100000; t++) {
    const j = (Math.random() * N) | 0;
    if (j !== i && !chosen.has(j)) return j;
  }
  for (let j = 0; j < N; j++) {
    if (j !== i && !chosen.has(j)) return j;
  }
  throw new Error("no target");
}

function addOneFriendDirected(i, chosen, out, inDeg, N, fofProb) {
  let j = -1;
  const tryFof = fofProb > 0 && chosen.size > 0 && (fofProb >= 1 || Math.random() < fofProb);
  if (tryFof) {
    for (let t = 0; t < FOF_RETRIES; t++) {
      const f = pickRandomFromSet(chosen);
      if (f < 0) break;
      const friendsOfF = out[f];
      if (friendsOfF.size === 0) continue;
      const g = pickRandomFromSet(friendsOfF);
      if (g < 0 || g === i) continue;
      if (chosen.has(g)) {
        j = randomUniformTarget(i, chosen, N);
        break;
      }
      j = g;
      break;
    }
  }
  if (j < 0) j = randomUniformTarget(i, chosen, N);
  chosen.add(j);
  inDeg[j]++;
  return j;
}

function runRecordedSimulation(N, k, fofProb) {
  const inDeg = new Uint32Array(N);
  const out = Array.from({ length: N }, () => new Set());
  const edgeLayers = [];
  const inDegSnapshots = [];

  for (let r = 0; r < k; r++) {
    const step = new Array(N);
    for (let i = 0; i < N; i++) {
      const j = addOneFriendDirected(i, out[i], out, inDeg, N, fofProb);
      step[i] = j;
    }
    edgeLayers.push(step);
    inDegSnapshots.push(new Uint32Array(inDeg));
  }

  return { inDeg, out, edgeLayers, inDegSnapshots };
}

function dist2(ax, ay, bx, by) {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

function minDist2ToPoints(x, y, points) {
  let m = Infinity;
  for (let p = 0; p < points.length; p++) {
    const d = dist2(x, y, points[p].x, points[p].y);
    if (d < m) m = d;
  }
  return m;
}

function sumDistToPlacedFriends(cx, cy, v, finalOut, pos) {
  let s = 0;
  for (const t of finalOut[v]) {
    const p = pos[t];
    if (p) s += Math.sqrt(dist2(cx, cy, p.x, p.y));
  }
  return s;
}

function clampLayout(x, lo, hi) {
  return Math.min(hi, Math.max(lo, x));
}

function buildDirectedEdgeList(finalOut, N) {
  const edges = [];
  for (let i = 0; i < N; i++) {
    for (const j of finalOut[i]) edges.push([i, j]);
  }
  return edges;
}

/**
 * Fruchterman–Reingold–style polish: repel all pairs (or Monte Carlo for large N), attract along edges.
 */
function relaxLayoutForces(N, pos, edges, lo, hi, span) {
  const cx = (lo + hi) / 2;
  const cy = (lo + hi) / 2;
  const ideal = (span * 0.38) / Math.sqrt(Math.max(N, 2));
  const repulseK = ideal * ideal;
  const useFullRepulse = N <= 380;
  const repSamples = useFullRepulse ? 0 : Math.min(56, Math.max(28, Math.floor(12000 / N)));
  const iterCount = N <= 200 ? 95 : N <= 600 ? 75 : N <= 1500 ? 58 : 42;
  const kSpring = 0.072;
  const kCenter = 0.008;

  let temp = 0.2 * span;

  for (let iter = 0; iter < iterCount; iter++) {
    const fx = new Float64Array(N);
    const fy = new Float64Array(N);

    if (useFullRepulse) {
      for (let i = 0; i < N; i++) {
        for (let j = i + 1; j < N; j++) {
          let dx = pos[i].x - pos[j].x;
          let dy = pos[i].y - pos[j].y;
          const d2 = dx * dx + dy * dy + 1e-10;
          const d = Math.sqrt(d2);
          const f = repulseK / d2;
          const mx = (dx / d) * f;
          const my = (dy / d) * f;
          fx[i] += mx;
          fy[i] += my;
          fx[j] -= mx;
          fy[j] -= my;
        }
      }
    } else {
      const scale = (N - 1) / repSamples;
      for (let i = 0; i < N; i++) {
        for (let s = 0; s < repSamples; s++) {
          let j = (Math.random() * N) | 0;
          if (j === i) j = (j + 1) % N;
          let dx = pos[i].x - pos[j].x;
          let dy = pos[i].y - pos[j].y;
          const d2 = dx * dx + dy * dy + 1e-10;
          const d = Math.sqrt(d2);
          const f = (repulseK / d2) * scale;
          const mx = (dx / d) * f;
          const my = (dy / d) * f;
          fx[i] += mx;
          fy[i] += my;
          fx[j] -= mx;
          fy[j] -= my;
        }
      }
    }

    for (let e = 0; e < edges.length; e++) {
      const i = edges[e][0];
      const j = edges[e][1];
      let dx = pos[j].x - pos[i].x;
      let dy = pos[j].y - pos[i].y;
      const d = Math.sqrt(dx * dx + dy * dy) + 1e-10;
      const diff = d - ideal;
      const fs = kSpring * diff;
      const sx = (dx / d) * fs;
      const sy = (dy / d) * fs;
      fx[i] += sx;
      fy[i] += sy;
      fx[j] -= sx;
      fy[j] -= sy;
    }

    for (let i = 0; i < N; i++) {
      fx[i] += kCenter * (cx - pos[i].x);
      fy[i] += kCenter * (cy - pos[i].y);
    }

    for (let i = 0; i < N; i++) {
      const mag = Math.hypot(fx[i], fy[i]) + 1e-10;
      const step = Math.min((temp / mag) * 0.82, span * 0.11);
      pos[i].x = clampLayout(pos[i].x + fx[i] * step, lo, hi);
      pos[i].y = clampLayout(pos[i].y + fy[i] * step, lo, hi);
    }

    temp *= 0.965;
  }
}

function computeLayoutFromDegrees(N, finalInDeg, spreadCount, highlightCount, finalOut) {
  const pos = new Array(N);
  const lo = LAYOUT_PAD;
  const hi = 1 - LAYOUT_PAD;
  const span = hi - lo;

  const order = Array.from({ length: N }, (_, i) => i);
  order.sort((a, b) => {
    const d = finalInDeg[b] - finalInDeg[a];
    if (d !== 0) return d;
    return a - b;
  });

  const sc = Math.min(spreadCount, N);
  const hc = Math.min(highlightCount, N);
  const placedAmongTop = [];

  for (let rank = 0; rank < N; rank++) {
    const v = order[rank];
    let x;
    let y;
    if (rank < sc) {
      if (placedAmongTop.length === 0) {
        x = lo + Math.random() * span;
        y = lo + Math.random() * span;
      } else {
        let bestX = lo;
        let bestY = lo;
        let bestMinD2 = -1;
        for (let c = 0; c < LAYOUT_CANDIDATES; c++) {
          const cx = lo + Math.random() * span;
          const cy = lo + Math.random() * span;
          const m2 = minDist2ToPoints(cx, cy, placedAmongTop);
          if (m2 > bestMinD2) {
            bestMinD2 = m2;
            bestX = cx;
            bestY = cy;
          }
        }
        x = bestX;
        y = bestY;
      }
      placedAmongTop.push({ x, y });
    } else {
      let bestX = lo;
      let bestY = lo;
      let bestSum = Infinity;
      for (let c = 0; c < LAYOUT_CANDIDATES; c++) {
        const cx = lo + Math.random() * span;
        const cy = lo + Math.random() * span;
        const sum = sumDistToPlacedFriends(cx, cy, v, finalOut, pos);
        if (sum < bestSum) {
          bestSum = sum;
          bestX = cx;
          bestY = cy;
        }
      }
      x = bestX;
      y = bestY;
    }
    pos[v] = { x, y };
  }

  const edgeList = buildDirectedEdgeList(finalOut, N);
  relaxLayoutForces(N, pos, edgeList, lo, hi, span);

  const highDegSet = new Set(order.slice(0, hc));
  return { pos, highDegSet };
}

function buildCumulativeEdges(edgeLayers, upToRoundExclusive) {
  const edges = [];
  const cap = Math.min(upToRoundExclusive, edgeLayers.length);
  for (let r = 0; r < cap; r++) {
    const step = edgeLayers[r];
    for (let i = 0; i < step.length; i++) edges.push([i, step[i]]);
  }
  return edges;
}

/** Vertices with the `showTop` largest final in-degrees (ties: lower index first). */
function computeVisibleTopByFinalInDegree(finalInDeg, N, showTop) {
  const t = Math.min(Math.max(1, showTop), N);
  const order = Array.from({ length: N }, (_, i) => i);
  order.sort((a, b) => {
    const d = finalInDeg[b] - finalInDeg[a];
    if (d !== 0) return d;
    return a - b;
  });
  return new Set(order.slice(0, t));
}

const state = {
  edgeLayers: null,
  inDegSnapshots: null,
  highDegSet: null,
  visibleSet: null,
  pos: null,
  currentRound: 0,
  playing: false,
  timer: null,
  maxInAtEnd: 1,
  vizN: 0,
  vizK: 0,
  hubCount: 0,
  showTop: 0,
  spreadCount: 0,
};

const canvas = document.getElementById("graphCanvas");
const ctx = canvas.getContext("2d");
const degreeHistCanvas = document.getElementById("degreeHistCanvas");
const histCtx = degreeHistCanvas ? degreeHistCanvas.getContext("2d") : null;
const statusEl = document.getElementById("graphStatus");
const playBtn = document.getElementById("graphPlayPause");
const restartBtn = document.getElementById("graphRestart");
const stepBtn = document.getElementById("graphStep");
const jumpBtn = document.getElementById("graphJumpEnd");
const speedInput = document.getElementById("graphSpeed");

let dpr = 1;
let cssW = 600;
let cssH = 600;
let histDpr = 1;
let histCssW = 600;
let histCssH = 140;

function readTheme() {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

function palette() {
  const light = readTheme() === "light";
  if (light) {
    return {
      bg: "#eef1f6",
      edgeDarkStack: "rgba(18, 28, 48, 0.085)",
      node: "rgba(90, 101, 112, 0.55)",
      hub: "rgba(29, 111, 184, 0.92)",
      hubRing: "rgba(29, 111, 184, 0.35)",
      text: "#5a6570",
      histBar: "rgba(29, 111, 184, 0.75)",
      histBarBorder: "rgba(29, 111, 184, 0.95)",
      histGrid: "rgba(0, 0, 0, 0.08)",
    };
  }
  return {
    bg: "#0f1419",
    edgeAdd: "rgba(130, 195, 255, 0.085)",
    node: "rgba(139, 156, 179, 0.45)",
    hub: "rgba(180, 214, 120, 0.95)",
    hubRing: "rgba(180, 214, 120, 0.28)",
    text: "#8b9cb3",
    histBar: "rgba(91, 155, 213, 0.75)",
    histBarBorder: "rgba(120, 190, 255, 0.9)",
    histGrid: "rgba(255, 255, 255, 0.06)",
  };
}

function resizeGraphCanvas() {
  const wrap = canvas.parentElement;
  if (!wrap) return;
  const rect = wrap.getBoundingClientRect();
  cssW = Math.max(320, Math.floor(rect.width));
  cssH = Math.max(320, Math.floor(rect.width));
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(cssW * dpr);
  canvas.height = Math.floor(cssH * dpr);
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function resizeDegreeHistCanvas() {
  if (!degreeHistCanvas || !histCtx) return;
  const wrap = degreeHistCanvas.parentElement;
  if (!wrap) return;
  const rect = wrap.getBoundingClientRect();
  histCssW = Math.max(280, Math.floor(rect.width));
  histCssH = Math.max(120, Math.floor(rect.height));
  histDpr = Math.min(window.devicePixelRatio || 1, 2);
  degreeHistCanvas.width = Math.floor(histCssW * histDpr);
  degreeHistCanvas.height = Math.floor(histCssH * histDpr);
  degreeHistCanvas.style.width = `${histCssW}px`;
  degreeHistCanvas.style.height = `${histCssH}px`;
  histCtx.setTransform(histDpr, 0, 0, histDpr, 0, 0);
}

function resizeAllCanvases() {
  resizeGraphCanvas();
  resizeDegreeHistCanvas();
  drawFrame();
}

function worldToScreen(px, py, margin, innerW, innerH) {
  return { x: margin + px * innerW, y: margin + py * innerH };
}

/**
 * r(d) = rMin + (rMax - rMin) * (d / d_max). Small “star” dots: tight caps + scale vs fit formula.
 * rMin = rMax/3 (max in-degree at most 3× degree-0).
 */
function nodeRadiusRangeForFit(innerW, innerH, N) {
  const d = Math.min(innerW, innerH);
  const fitHint = d / (2.15 * Math.sqrt(N) + 5);
  const STAR = 0.2;
  const rMax = Math.max(1.35, Math.min(3.6, fitHint * STAR));
  const rMin = rMax / 3;
  return { rMin, rMax };
}

function buildInDegreeCounts(inDeg, N) {
  let maxD = 0;
  for (let i = 0; i < N; i++) if (inDeg[i] > maxD) maxD = inDeg[i];
  const counts = new Uint32Array(maxD + 1);
  for (let i = 0; i < N; i++) counts[inDeg[i]]++;
  let maxC = 0;
  for (let d = 0; d <= maxD; d++) if (counts[d] > maxC) maxC = counts[d];
  return { counts, maxD, maxC };
}

function drawDegreeHistogram(inDegNow, N, roundIdx, totalRounds) {
  if (!histCtx || !degreeHistCanvas) return;
  const pal = palette();
  histCtx.fillStyle = pal.bg;
  histCtx.fillRect(0, 0, histCssW, histCssH);

  const padL = 40;
  const padR = 10;
  const padT = 22;
  const padB = 28;
  const plotW = histCssW - padL - padR;
  const plotH = histCssH - padT - padB;
  if (plotW < 20 || plotH < 30) return;

  const { counts, maxD, maxC } = buildInDegreeCounts(inDegNow, N);
  const nBins = maxD + 1;
  const barGap = nBins > 80 ? 0 : nBins > 40 ? 0.5 : 1;
  const barW = Math.max(0.5, (plotW - barGap * (nBins - 1)) / nBins);
  const maxCount = Math.max(1, maxC);

  histCtx.fillStyle = pal.text;
  histCtx.font = "11px system-ui, sans-serif";
  histCtx.textAlign = "center";
  const title =
    roundIdx === 0
      ? "In-degree distribution (before round 1)"
      : `In-degree distribution (after round ${roundIdx} of ${totalRounds})`;
  histCtx.fillText(title, histCssW / 2, 14);

  histCtx.strokeStyle = pal.histGrid;
  histCtx.lineWidth = 1;
  histCtx.beginPath();
  histCtx.moveTo(padL, padT);
  histCtx.lineTo(padL, padT + plotH);
  histCtx.lineTo(padL + plotW, padT + plotH);
  histCtx.stroke();

  histCtx.textAlign = "center";
  histCtx.fillStyle = pal.text;
  histCtx.font = "10px system-ui, sans-serif";
  histCtx.fillText("in-degree", padL + plotW / 2, histCssH - 6);

  histCtx.save();
  histCtx.translate(padL, padT + plotH);
  histCtx.rotate(-Math.PI / 2);
  histCtx.textAlign = "center";
  histCtx.fillText("count", -plotH / 2, -28);
  histCtx.restore();

  let x = padL;
  for (let d = 0; d <= maxD; d++) {
    const h = (counts[d] / maxCount) * plotH;
    histCtx.fillStyle = pal.histBar;
    histCtx.strokeStyle = pal.histBarBorder;
    histCtx.lineWidth = 0.5;
    histCtx.beginPath();
    histCtx.rect(x, padT + plotH - h, barW, h);
    histCtx.fill();
    if (h > 0) histCtx.stroke();
    x += barW + barGap;
  }

  if (maxD <= 12 || histCssW / nBins > 14) {
    histCtx.fillStyle = pal.text;
    histCtx.font = "9px system-ui, sans-serif";
    histCtx.textAlign = "center";
    const step = maxD <= 20 ? 1 : Math.max(1, Math.ceil(maxD / 15));
    let tx = padL + barW / 2;
    for (let d = 0; d <= maxD; d++) {
      if (d % step === 0 || d === maxD) {
        histCtx.fillText(String(d), tx, padT + plotH + 12);
      }
      tx += barW + barGap;
    }
  }
}

function readGraphParamsFromInputs() {
  const n = parseInt(document.getElementById("graphN").value, 10);
  const k = parseInt(document.getElementById("graphK").value, 10);
  const hubs = parseInt(document.getElementById("graphHubs").value, 10);
  const showTop = parseInt(document.getElementById("graphShowTop").value, 10);
  if (!Number.isFinite(n) || n < MIN_N || n > MAX_N) {
    return { err: `N must be an integer from ${MIN_N} to ${MAX_N}.` };
  }
  if (!Number.isFinite(k) || k < 1) {
    return { err: "k must be a positive integer." };
  }
  if (k >= n) {
    return { err: "Need k < N (each node needs distinct targets)." };
  }
  if (k > MAX_K_CAP) {
    return { err: `k must be at most ${MAX_K_CAP} on this page (performance).` };
  }
  if (!Number.isFinite(hubs) || hubs < 1) {
    return { err: "Hubs must be at least 1." };
  }
  if (hubs > n) {
    return { err: "Hubs cannot exceed N." };
  }
  if (!Number.isFinite(showTop) || showTop < 1) {
    return { err: "Show top must be at least 1." };
  }
  if (showTop > n) {
    return { err: "Show top cannot exceed N." };
  }
  return { n, k, hubs, showTop };
}

function saveGraphParams() {
  try {
    const p = readGraphParamsFromInputs();
    if (p.err) return;
    localStorage.setItem(
      GRAPH_PARAMS_KEY,
      JSON.stringify({ n: p.n, k: p.k, hubs: p.hubs, showTop: p.showTop }),
    );
  } catch (_) {}
}

function restoreGraphParamsToInputs() {
  try {
    const raw = localStorage.getItem(GRAPH_PARAMS_KEY);
    if (!raw) return;
    const o = JSON.parse(raw);
    if (o.n != null) document.getElementById("graphN").value = String(o.n);
    if (o.k != null) document.getElementById("graphK").value = String(o.k);
    if (o.hubs != null) document.getElementById("graphHubs").value = String(o.hubs);
    if (o.showTop != null) document.getElementById("graphShowTop").value = String(o.showTop);
  } catch (_) {}
}

function drawFrame() {
  if (!state.edgeLayers || !state.pos || !state.visibleSet) return;

  const N = state.vizN;
  const vis = state.visibleSet;
  const pal = palette();
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, cssW, cssH);

  const margin = 8;
  const innerW = cssW - 2 * margin;
  const innerH = cssH - 2 * margin;

  const edges = buildCumulativeEdges(state.edgeLayers, state.currentRound);
  const inDegNow =
    state.currentRound === 0
      ? new Uint32Array(N)
      : state.inDegSnapshots[Math.min(state.currentRound - 1, state.inDegSnapshots.length - 1)];

  const light = readTheme() === "light";
  ctx.save();
  ctx.lineWidth = Math.max(0.75, 1.1);
  ctx.lineCap = "round";
  if (light) {
    ctx.globalCompositeOperation = "source-over";
    ctx.strokeStyle = pal.edgeDarkStack;
  } else {
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = pal.edgeAdd;
  }
  let drawnEdgeCount = 0;
  for (let e = 0; e < edges.length; e++) {
    const [a, b] = edges[e];
    if (!vis.has(a) && !vis.has(b)) continue;
    drawnEdgeCount++;
    const pa = worldToScreen(state.pos[a].x, state.pos[a].y, margin, innerW, innerH);
    const pb = worldToScreen(state.pos[b].x, state.pos[b].y, margin, innerW, innerH);
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.stroke();
  }
  ctx.restore();

  let maxDvis = 1;
  for (let i = 0; i < N; i++) {
    if (vis.has(i) && inDegNow[i] > maxDvis) maxDvis = inDegNow[i];
  }
  const maxDcur = Math.max(1, maxDvis);
  const { rMin, rMax } = nodeRadiusRangeForFit(innerW, innerH, Math.max(state.showTop, 8));

  const drawOrder = Array.from({ length: N }, (_, i) => i)
    .filter((i) => vis.has(i))
    .sort((a, b) => inDegNow[a] - inDegNow[b]);

  for (const k of drawOrder) {
    const d = inDegNow[k];
    const r = rMin + (rMax - rMin) * (d / maxDcur);
    const ringExtra = Math.max(0.9, r * 0.5);
    const p = worldToScreen(state.pos[k].x, state.pos[k].y, margin, innerW, innerH);
    const isHighDeg = state.highDegSet.has(k);
    if (isHighDeg) {
      ctx.beginPath();
      ctx.fillStyle = pal.hubRing;
      ctx.arc(p.x, p.y, r + ringExtra, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.fillStyle = isHighDeg ? pal.hub : pal.node;
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = pal.text;
  ctx.font = "12px system-ui, sans-serif";
  ctx.fillText(
    `Round ${state.currentRound} / ${state.vizK} · N=${N} · top ${state.showTop} vertices (final in-degree) · ${drawnEdgeCount.toLocaleString()} edges drawn · max in-degree ${maxDegInSnapshot(inDegNow)}`,
    margin,
    cssH - 6,
  );

  drawDegreeHistogram(inDegNow, N, state.currentRound, state.vizK);
}

function maxDegInSnapshot(deg) {
  let m = 0;
  for (let i = 0; i < deg.length; i++) if (deg[i] > m) m = deg[i];
  return m;
}

function setStatus(text) {
  statusEl.textContent = text;
}

function syncPlayLabel() {
  playBtn.textContent = state.playing ? "Pause" : "Play";
  playBtn.setAttribute("aria-pressed", state.playing ? "true" : "false");
}

function stopPlayback() {
  state.playing = false;
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
  syncPlayLabel();
}

function scheduleNextFrame() {
  if (!state.playing) return;
  const ms = Math.max(80, parseInt(speedInput.value, 10) || 450);
  state.timer = setTimeout(tick, ms);
}

function tick() {
  state.timer = null;
  if (!state.playing || !state.edgeLayers) return;
  const K = state.vizK;
  if (state.currentRound < K) {
    state.currentRound++;
    drawFrame();
    setStatus(`Showing round ${state.currentRound} of ${K} (p = 100% friend-of-friend).`);
  }
  if (state.currentRound >= K) {
    stopPlayback();
    syncPlayLabel();
    const N = state.vizN;
    setStatus(
      `Complete: N=${N}, ${K} layers, ${N * K} directed edges. Drawn: top ${state.showTop} vertices + incident edges. Ring: top ${state.hubCount} by final in-degree.`,
    );
  } else {
    scheduleNextFrame();
  }
}

function runNewSimulation() {
  const params = readGraphParamsFromInputs();
  if (params.err) {
    setStatus(params.err);
    return;
  }
  const { n: N, k: K, hubs: hubHighlight, showTop } = params;

  stopPlayback();
  setStatus("Simulating…");
  const t0 = performance.now();
  const { inDeg, out: finalOut, edgeLayers, inDegSnapshots } = runRecordedSimulation(N, K, VIZ_FOF);
  const spreadCount = Math.min(LAYOUT_SPREAD_MAX, N);
  const { pos, highDegSet } = computeLayoutFromDegrees(N, inDeg, spreadCount, hubHighlight, finalOut);
  const visibleSet = computeVisibleTopByFinalInDegree(inDeg, N, showTop);
  let mx = 1;
  for (let i = 0; i < N; i++) if (inDeg[i] > mx) mx = inDeg[i];

  state.edgeLayers = edgeLayers;
  state.inDegSnapshots = inDegSnapshots;
  state.highDegSet = highDegSet;
  state.visibleSet = visibleSet;
  state.pos = pos;
  state.maxInAtEnd = mx;
  state.currentRound = 0;
  state.vizN = N;
  state.vizK = K;
  state.hubCount = hubHighlight;
  state.showTop = showTop;
  state.spreadCount = spreadCount;

  saveGraphParams();

  const dt = (performance.now() - t0).toFixed(0);
  setStatus(
    `Ready in ${dt} ms. Only the top ${showTop} vertices by final in-degree are drawn as disks; edges touch at least one of them. ${hubHighlight} hub ring among those. Press Play.`,
  );
  drawFrame();
}

function initTheme() {
  let mode = "dark";
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") mode = saved;
  } catch (_) {}
  document.documentElement.dataset.theme = mode;
  const btn = document.getElementById("graphThemeToggle");
  btn.textContent = mode === "dark" ? "Light mode" : "Dark mode";
  btn.setAttribute("aria-pressed", mode === "light" ? "true" : "false");
}

document.getElementById("graphThemeToggle").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch (_) {}
  const btn = document.getElementById("graphThemeToggle");
  btn.textContent = next === "dark" ? "Light mode" : "Dark mode";
  btn.setAttribute("aria-pressed", next === "light" ? "true" : "false");
  drawFrame();
});

document.getElementById("graphApplyParams").addEventListener("click", () => {
  runNewSimulation();
});

playBtn.addEventListener("click", () => {
  if (!state.edgeLayers) return;
  if (state.playing) {
    stopPlayback();
    syncPlayLabel();
    return;
  }
  const K = state.vizK;
  if (state.currentRound >= K) {
    state.currentRound = 0;
    drawFrame();
  }
  state.playing = true;
  syncPlayLabel();
  setStatus("Playing…");
  tick();
});

restartBtn.addEventListener("click", () => {
  runNewSimulation();
});

stepBtn.addEventListener("click", () => {
  if (!state.edgeLayers) return;
  stopPlayback();
  syncPlayLabel();
  const K = state.vizK;
  if (state.currentRound < K) {
    state.currentRound++;
    drawFrame();
    setStatus(`Round ${state.currentRound} / ${K}.`);
  }
});

jumpBtn.addEventListener("click", () => {
  if (!state.edgeLayers) return;
  stopPlayback();
  syncPlayLabel();
  state.currentRound = state.vizK;
  drawFrame();
  setStatus(`Complete: all ${state.vizK} rounds shown.`);
});

window.addEventListener("resize", () => {
  resizeAllCanvases();
});

if (typeof ResizeObserver !== "undefined" && canvas.parentElement) {
  new ResizeObserver(() => resizeAllCanvases()).observe(canvas.parentElement);
}
if (typeof ResizeObserver !== "undefined" && degreeHistCanvas && degreeHistCanvas.parentElement) {
  new ResizeObserver(() => resizeAllCanvases()).observe(degreeHistCanvas.parentElement);
}

initTheme();
restoreGraphParamsToInputs();
resizeAllCanvases();
runNewSimulation();
requestAnimationFrame(() => {
  resizeAllCanvases();
});
