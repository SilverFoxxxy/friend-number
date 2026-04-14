/**
 * 2D graph view: configurable N, k; p=100% friend-of-friend.
 * Visible set = hubs (green) + medium tier (blue, next nHigh ranks after hubs) + low tier (purple, random from all remaining).
 * Layout on induced subgraph only; edges drawn only when both ends are visible.
 */
const THEME_KEY = "network-degree-theme";
const GRAPH_PARAMS_KEY = "network-degree-graph-params-v2";

const VIZ_FOF = 1;
const FOF_RETRIES = 12;
const LAYOUT_SPREAD_MAX = 50;
const LAYOUT_CANDIDATES = 40;
const LAYOUT_PAD = 0.06;
/** Inscribed disk in [LAYOUT_PAD, 1−LAYOUT_PAD]²; layout + screen map use this only (no corner clutter). */
const LAYOUT_DISK_R = 0.5 - LAYOUT_PAD;
const LAYOUT_DISK_CX = 0.5;
const LAYOUT_DISK_CY = 0.5;
/** Screen: radius as fraction of min(innerW, innerH)/2 (inset from canvas edge). */
const VIEW_DISK_INSET = 0.035;
const MIN_N = 10;
const MAX_N = 100000;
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

function clampPosToDisk(px, py, cx, cy, R) {
  const dx = px - cx;
  const dy = py - cy;
  const d2 = dx * dx + dy * dy;
  const R2 = R * R;
  if (d2 <= R2) return { x: px, y: py };
  const d = Math.sqrt(d2);
  return { x: cx + (dx / d) * R, y: cy + (dy / d) * R };
}

function randomInLayoutDisk() {
  const t = 2 * Math.PI * Math.random();
  const r = Math.sqrt(Math.random()) * LAYOUT_DISK_R;
  return { x: LAYOUT_DISK_CX + r * Math.cos(t), y: LAYOUT_DISK_CY + r * Math.sin(t) };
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
 * Positions stay inside the layout disk (see LAYOUT_DISK_*).
 */
function relaxLayoutForces(N, pos, edges, span) {
  const cx = LAYOUT_DISK_CX;
  const cy = LAYOUT_DISK_CY;
  const diskR = LAYOUT_DISK_R;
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
      const q = clampPosToDisk(pos[i].x + fx[i] * step, pos[i].y + fy[i] * step, cx, cy, diskR);
      pos[i].x = q.x;
      pos[i].y = q.y;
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
        const p0 = randomInLayoutDisk();
        x = p0.x;
        y = p0.y;
      } else {
        let bestX = LAYOUT_DISK_CX;
        let bestY = LAYOUT_DISK_CY;
        let bestMinD2 = -1;
        for (let c = 0; c < LAYOUT_CANDIDATES; c++) {
          const p = randomInLayoutDisk();
          const m2 = minDist2ToPoints(p.x, p.y, placedAmongTop);
          if (m2 > bestMinD2) {
            bestMinD2 = m2;
            bestX = p.x;
            bestY = p.y;
          }
        }
        x = bestX;
        y = bestY;
      }
      placedAmongTop.push({ x, y });
    } else {
      let bestX = LAYOUT_DISK_CX;
      let bestY = LAYOUT_DISK_CY;
      let bestSum = Infinity;
      for (let c = 0; c < LAYOUT_CANDIDATES; c++) {
        const p = randomInLayoutDisk();
        const sum = sumDistToPlacedFriends(p.x, p.y, v, finalOut, pos);
        if (sum < bestSum) {
          bestSum = sum;
          bestX = p.x;
          bestY = p.y;
        }
      }
      x = bestX;
      y = bestY;
    }
    pos[v] = { x, y };
  }

  const edgeList = buildDirectedEdgeList(finalOut, N);
  relaxLayoutForces(N, pos, edgeList, span);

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

const ROLE_HUB = 0;
const ROLE_HIGH = 1;
const ROLE_LOW = 2;

/**
 * Hubs = top nHub by final in-degree. Medium tier (blue) = next nHigh vertices in that descending order (disjoint).
 * Low tier (purple) = random sample (without replacement) of size nLow from all vertices not in hub or medium.
 * topList order: hubs, then medium in rank order, then low sorted by vertex id.
 */
function buildMixedTopList(finalInDeg, N, nHub, nHigh, nLow) {
  const orderDesc = Array.from({ length: N }, (_, i) => i);
  orderDesc.sort((a, b) => {
    const d = finalInDeg[b] - finalInDeg[a];
    if (d !== 0) return d;
    return a - b;
  });

  const hubG = new Set();
  const nh = Math.min(Math.max(0, nHub), N);
  for (let i = 0; i < nh; i++) hubG.add(orderDesc[i]);

  const highG = new Set();
  const startHigh = nh;
  const endHigh = Math.min(nh + Math.max(0, nHigh), N);
  for (let i = startHigh; i < endHigh; i++) highG.add(orderDesc[i]);
  const wantHigh = endHigh - startHigh;

  const pool = [];
  for (let g = 0; g < N; g++) {
    if (!hubG.has(g) && !highG.has(g)) pool.push(g);
  }
  const wantLow = Math.min(Math.max(0, nLow), pool.length);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    const t = pool[i];
    pool[i] = pool[j];
    pool[j] = t;
  }
  const lowG = new Set(pool.slice(0, wantLow));

  const topList = [];
  for (let i = 0; i < nh; i++) topList.push(orderDesc[i]);
  for (let i = startHigh; i < endHigh; i++) topList.push(orderDesc[i]);
  const lowArr = Array.from(lowG);
  lowArr.sort((a, b) => a - b);
  for (let i = 0; i < lowArr.length; i++) topList.push(lowArr[i]);

  return {
    visibleSet: new Set(topList),
    topList,
    hubG,
    highG,
    lowG,
    actualHigh: wantHigh,
    actualLow: wantLow,
  };
}

function buildGlobalToLocal(topList, N) {
  const m = new Int32Array(N);
  m.fill(-1);
  for (let i = 0; i < topList.length; i++) m[topList[i]] = i;
  return m;
}

function buildInducedLocalOut(topList, globalToLocal, finalOut) {
  const K = topList.length;
  const localOut = Array.from({ length: K }, () => new Set());
  for (let li = 0; li < K; li++) {
    const g = topList[li];
    for (const j of finalOut[g]) {
      const lj = globalToLocal[j];
      if (lj >= 0) localOut[li].add(lj);
    }
  }
  return localOut;
}

const state = {
  edgeLayers: null,
  inDegSnapshots: null,
  visibleSet: null,
  topList: null,
  globalToLocal: null,
  localRole: null,
  pos: null,
  currentRound: 0,
  playing: false,
  timer: null,
  maxInAtEnd: 1,
  vizN: 0,
  vizK: 0,
  hubShow: 0,
  highShow: 0,
  highPicked: 0,
  lowShow: 0,
  lowPicked: 0,
  spreadCount: 0,
  limitWarnings: [],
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
      hub: "rgba(34, 130, 72, 0.92)",
      hubRing: "rgba(34, 130, 72, 0.32)",
      highNode: "rgba(35, 110, 200, 0.92)",
      highRing: "rgba(35, 110, 200, 0.3)",
      lowNode: "rgba(115, 65, 165, 0.88)",
      lowRing: "rgba(115, 65, 165, 0.28)",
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
    highNode: "rgba(130, 190, 255, 0.92)",
    highRing: "rgba(130, 190, 255, 0.28)",
    lowNode: "rgba(190, 150, 245, 0.88)",
    lowRing: "rgba(190, 150, 245, 0.24)",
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
  const scx = margin + innerW / 2;
  const scy = margin + innerH / 2;
  const Rs = (Math.min(innerW, innerH) / 2) * (1 - VIEW_DISK_INSET);
  return {
    x: scx + ((px - LAYOUT_DISK_CX) / LAYOUT_DISK_R) * Rs,
    y: scy + ((py - LAYOUT_DISK_CY) / LAYOUT_DISK_R) * Rs,
  };
}

/** Base rgba alphas match palette(); strength multiplies alpha (capped) so edges can read less transparent. */
const EDGE_BASE_ALPHA_LIGHT = 0.085;
const EDGE_BASE_ALPHA_DARK = 0.085;

function edgeStrokeStyleForStrength(light, strengthMul) {
  const m = Math.min(4, Math.max(0.25, strengthMul));
  if (light) {
    const a = Math.min(0.55, EDGE_BASE_ALPHA_LIGHT * m);
    return `rgba(18, 28, 48, ${a})`;
  }
  const a = Math.min(0.42, EDGE_BASE_ALPHA_DARK * m);
  return `rgba(130, 195, 255, ${a})`;
}

function readEdgeStrengthFromInput() {
  const el = document.getElementById("graphEdgeStrength");
  if (!el) return 1;
  const v = parseFloat(el.value);
  if (!Number.isFinite(v)) return 1;
  return Math.min(4, Math.max(0.25, v));
}

function syncEdgeStrengthLabel() {
  const el = document.getElementById("graphEdgeStrength");
  const out = document.getElementById("graphEdgeStrengthVal");
  if (!el || !out) return;
  const m = readEdgeStrengthFromInput();
  out.textContent = `${Math.round(m * 100)}%`;
  el.setAttribute("aria-valuenow", String(m));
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
  const nRaw = parseInt(document.getElementById("graphN").value, 10);
  const kRaw = parseInt(document.getElementById("graphK").value, 10);
  const nHubRaw = parseInt(document.getElementById("graphHubs").value, 10);
  const nHighRaw = parseInt(document.getElementById("graphHighShow").value, 10);
  const nLowRaw = parseInt(document.getElementById("graphLowShow").value, 10);

  if (!Number.isFinite(nRaw)) return { err: "N must be an integer." };
  if (!Number.isFinite(kRaw)) return { err: "k must be an integer." };
  if (!Number.isFinite(nHubRaw)) return { err: "Hubs must be an integer." };
  if (!Number.isFinite(nHighRaw)) return { err: "Medium tier must be an integer." };
  if (!Number.isFinite(nLowRaw)) return { err: "Low tier must be an integer." };

  const warnings = [];

  let n = nRaw;
  if (n < MIN_N) {
    n = MIN_N;
    warnings.push(`N clamped to ${MIN_N}`);
  } else if (n > MAX_N) {
    n = MAX_N;
    warnings.push(`N clamped to ${MAX_N}`);
  }

  let k = kRaw;
  if (k < 1) {
    k = 1;
    warnings.push("k clamped to 1");
  }
  const kMaxByN = Math.max(1, n - 1);
  if (k > kMaxByN) {
    k = kMaxByN;
    warnings.push(`k clamped to N−1 = ${kMaxByN}`);
  }
  if (k > MAX_K_CAP) {
    k = MAX_K_CAP;
    warnings.push(`k clamped to ${MAX_K_CAP} (page cap)`);
  }

  let nHub = Math.max(0, nHubRaw);
  let nHigh = Math.max(0, nHighRaw);
  let nLow = Math.max(0, nLowRaw);

  if (nHub !== nHubRaw) warnings.push("Hubs clamped to ≥ 0");
  if (nHigh !== nHighRaw) warnings.push("Medium tier clamped to ≥ 0");
  if (nLow !== nLowRaw) warnings.push("Low tier clamped to ≥ 0");

  if (nHub > n) {
    nHub = n;
    warnings.push(`Hubs clamped to N = ${n}`);
  }
  if (nHub + nHigh > n) {
    nHigh = Math.max(0, n - nHub);
    warnings.push(`Medium tier clamped so hubs+medium ≤ N (now ${nHigh})`);
  }
  if (nLow > n) {
    nLow = n;
    warnings.push(`Low tier clamped to N = ${n}`);
  }
  if (nHub + nHigh + nLow < 1) {
    nHub = 1;
    warnings.push("At least 1 vertex required; set hubs to 1");
  }

  return { n, k, nHub, nHigh, nLow, warnings };
}

function saveGraphParams() {
  try {
    const p = readGraphParamsFromInputs();
    if (p.err) return;
    const tv = readTierVisibilityFromInputs();
    localStorage.setItem(
      GRAPH_PARAMS_KEY,
      JSON.stringify({
        n: p.n,
        k: p.k,
        nHub: p.nHub,
        nHigh: p.nHigh,
        nLow: p.nLow,
        drawScale: readDrawScaleFromInput(),
        edgeStrength: readEdgeStrengthFromInput(),
        showGreen: tv.showGreen,
        showBlue: tv.showBlue,
        showPurple: tv.showPurple,
        differentColorEdges: readDifferentColorEdgesFromInput(),
      }),
    );
  } catch (_) {}
}

function restoreGraphParamsToInputs() {
  try {
    const raw = localStorage.getItem(GRAPH_PARAMS_KEY);
    if (!raw) {
      tryMigrateV1GraphParams();
      syncDrawScaleLabel();
      syncEdgeStrengthLabel();
      return;
    }
    const o = JSON.parse(raw);
    if (o.n != null) document.getElementById("graphN").value = String(o.n);
    if (o.k != null) document.getElementById("graphK").value = String(o.k);
    if (o.nHub != null) document.getElementById("graphHubs").value = String(o.nHub);
    else if (o.hubs != null) document.getElementById("graphHubs").value = String(o.hubs);
    if (o.nHigh != null) document.getElementById("graphHighShow").value = String(o.nHigh);
    if (o.nLow != null) document.getElementById("graphLowShow").value = String(o.nLow);
    if (o.drawScale != null) {
      const el = document.getElementById("graphDrawScale");
      if (el) {
        const s = Number(o.drawScale);
        if (Number.isFinite(s)) el.value = String(Math.min(3, Math.max(0.5, s)));
      }
    }
    if (o.showGreen != null) {
      const el = document.getElementById("graphShowGreen");
      if (el) el.checked = !!o.showGreen;
    }
    if (o.showBlue != null) {
      const el = document.getElementById("graphShowBlue");
      if (el) el.checked = !!o.showBlue;
    }
    if (o.showPurple != null) {
      const el = document.getElementById("graphShowPurple");
      if (el) el.checked = !!o.showPurple;
    }
    if (o.differentColorEdges != null) {
      const el = document.getElementById("graphEdgesDifferentColor");
      if (el) el.checked = !!o.differentColorEdges;
    }
    if (o.edgeStrength != null) {
      const el = document.getElementById("graphEdgeStrength");
      if (el) {
        const s = Number(o.edgeStrength);
        if (Number.isFinite(s)) el.value = String(Math.min(4, Math.max(0.25, s)));
      }
    }
    syncDrawScaleLabel();
    syncEdgeStrengthLabel();
  } catch (_) {
    syncDrawScaleLabel();
    syncEdgeStrengthLabel();
  }
}

/** Legacy v1 key stored { hubs, showTop, ... }. */
const GRAPH_PARAMS_KEY_V1 = "network-degree-graph-params-v1";

function tryMigrateV1GraphParams() {
  try {
    const raw = localStorage.getItem(GRAPH_PARAMS_KEY_V1);
    if (!raw) return;
    const o = JSON.parse(raw);
    if (o.n != null) document.getElementById("graphN").value = String(o.n);
    if (o.k != null) document.getElementById("graphK").value = String(o.k);
    const hubs = Number(o.hubs);
    const showTop = Number(o.showTop);
    if (Number.isFinite(hubs) && hubs >= 0) document.getElementById("graphHubs").value = String(hubs);
    if (Number.isFinite(showTop) && Number.isFinite(hubs)) {
      document.getElementById("graphHighShow").value = String(Math.max(0, showTop - hubs));
      document.getElementById("graphLowShow").value = "0";
    }
  } catch (_) {}
}

function readDrawScaleFromInput() {
  const el = document.getElementById("graphDrawScale");
  if (!el) return 1;
  const v = parseFloat(el.value);
  if (!Number.isFinite(v)) return 1;
  return Math.min(3, Math.max(0.5, v));
}

function syncDrawScaleLabel() {
  const el = document.getElementById("graphDrawScale");
  const out = document.getElementById("graphDrawScaleVal");
  if (!el || !out) return;
  const v = readDrawScaleFromInput();
  out.textContent = `${Math.round(v * 100)}%`;
  el.setAttribute("aria-valuenow", String(v));
}

function persistDrawScale() {
  try {
    const raw = localStorage.getItem(GRAPH_PARAMS_KEY);
    let o = raw ? JSON.parse(raw) : {};
    const p = readGraphParamsFromInputs();
    if (!p.err) {
      o.n = p.n;
      o.k = p.k;
      o.nHub = p.nHub;
      o.nHigh = p.nHigh;
      o.nLow = p.nLow;
    }
    o.drawScale = readDrawScaleFromInput();
    o.edgeStrength = readEdgeStrengthFromInput();
    const tv = readTierVisibilityFromInputs();
    o.showGreen = tv.showGreen;
    o.showBlue = tv.showBlue;
    o.showPurple = tv.showPurple;
    o.differentColorEdges = readDifferentColorEdgesFromInput();
    localStorage.setItem(GRAPH_PARAMS_KEY, JSON.stringify(o));
  } catch (_) {}
}

function readTierVisibilityFromInputs() {
  const g = document.getElementById("graphShowGreen");
  const b = document.getElementById("graphShowBlue");
  const p = document.getElementById("graphShowPurple");
  return {
    showGreen: !g || g.checked,
    showBlue: !b || b.checked,
    showPurple: !p || p.checked,
  };
}

function readDifferentColorEdgesFromInput() {
  const el = document.getElementById("graphEdgesDifferentColor");
  return !!(el && el.checked);
}

function isRoleTierVisible(role, tierVis) {
  if (role === ROLE_HUB) return tierVis.showGreen;
  if (role === ROLE_HIGH) return tierVis.showBlue;
  return tierVis.showPurple;
}

function nodePaletteForRole(pal, role) {
  if (role === ROLE_HUB) return { fill: pal.hub, ring: pal.hubRing };
  if (role === ROLE_HIGH) return { fill: pal.highNode, ring: pal.highRing };
  return { fill: pal.lowNode, ring: pal.lowRing };
}

function drawFrame() {
  if (!state.edgeLayers || !state.pos || !state.visibleSet || !state.topList || !state.globalToLocal || !state.localRole) return;

  const N = state.vizN;
  const Kvis = state.topList.length;
  const vis = state.visibleSet;
  const g2l = state.globalToLocal;
  const topList = state.topList;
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

  const tierVis = readTierVisibilityFromInputs();
  const differentColorEdges = readDifferentColorEdgesFromInput();
  const drawS = readDrawScaleFromInput();
  const footPx = Math.min(16, Math.max(11, Math.round(11 + 5 * (drawS - 1))));

  if (state.limitWarnings && state.limitWarnings.length) {
    ctx.save();
    ctx.fillStyle = "rgba(210, 60, 60, 0.95)";
    ctx.font = `600 ${Math.max(12, footPx)}px system-ui, sans-serif`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const msg = `LIMITS: ${state.limitWarnings.join(" · ")}`;
    ctx.fillText(msg, margin, margin);
    ctx.restore();
  }

  let Kdraw = 0;
  let maxDvis = 1;
  for (let li = 0; li < Kvis; li++) {
    if (!isRoleTierVisible(state.localRole[li], tierVis)) continue;
    Kdraw++;
    const d = inDegNow[topList[li]];
    if (d > maxDvis) maxDvis = d;
  }
  const maxDcur = Math.max(1, maxDvis);

  const light = readTheme() === "light";
  const edgeStrength = readEdgeStrengthFromInput();
  ctx.save();
  ctx.lineWidth = Math.min(10, Math.max(0.35, 1.05 * drawS));
  ctx.lineCap = "round";
  if (light) {
    ctx.globalCompositeOperation = "source-over";
    ctx.strokeStyle = edgeStrokeStyleForStrength(true, edgeStrength);
  } else {
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = edgeStrokeStyleForStrength(false, edgeStrength);
  }
  let drawnEdgeCount = 0;
  for (let e = 0; e < edges.length; e++) {
    const [a, b] = edges[e];
    if (!vis.has(a) || !vis.has(b)) continue;
    const la = g2l[a];
    const lb = g2l[b];
    if (la < 0 || lb < 0) continue;
    if (!isRoleTierVisible(state.localRole[la], tierVis)) continue;
    if (!isRoleTierVisible(state.localRole[lb], tierVis)) continue;
    if (differentColorEdges && state.localRole[la] === state.localRole[lb]) continue;
    drawnEdgeCount++;
    const pa = worldToScreen(state.pos[la].x, state.pos[la].y, margin, innerW, innerH);
    const pb = worldToScreen(state.pos[lb].x, state.pos[lb].y, margin, innerW, innerH);
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.stroke();
  }
  ctx.restore();

  const { rMin, rMax } = nodeRadiusRangeForFit(innerW, innerH, Math.max(Kdraw || 1, 8));

  const drawOrder = Array.from({ length: Kvis }, (_, li) => li).sort(
    (a, b) => inDegNow[topList[a]] - inDegNow[topList[b]],
  );

  if (Kdraw === 0) {
    ctx.fillStyle = pal.text;
    ctx.font = `${footPx}px system-ui, sans-serif`;
    ctx.fillText("All tiers hidden — turn on at least one: Green, Blue, or Purple.", margin, cssH / 2);
  } else {
    for (const li of drawOrder) {
      const role = state.localRole[li];
      if (!isRoleTierVisible(role, tierVis)) continue;
      const d = inDegNow[topList[li]];
      const rBase = rMin + (rMax - rMin) * (d / maxDcur);
      const r = rBase * drawS;
      const ringExtra = Math.max(0.85 * drawS, r * 0.45);
      const p = worldToScreen(state.pos[li].x, state.pos[li].y, margin, innerW, innerH);
      const { fill, ring } = nodePaletteForRole(pal, role);
      ctx.beginPath();
      ctx.fillStyle = ring;
      ctx.arc(p.x, p.y, r + ringExtra, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.fillStyle = fill;
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const hiddenTiers = [];
  if (!tierVis.showGreen) hiddenTiers.push("green");
  if (!tierVis.showBlue) hiddenTiers.push("blue");
  if (!tierVis.showPurple) hiddenTiers.push("purple");
  const hideNote = hiddenTiers.length ? ` · hidden: ${hiddenTiers.join(",")}` : "";
  const edgeModeNote = differentColorEdges ? " · edges: different colors only" : "";

  ctx.fillStyle = pal.text;
  ctx.font = `${footPx}px system-ui, sans-serif`;
  ctx.fillText(
    `Round ${state.currentRound} / ${state.vizK} · N=${N} · K=${Kvis} (green ${state.hubShow} · blue ${state.highPicked}${state.highPicked < state.highShow ? "/" + state.highShow + " requested" : ""} · purple ${state.lowPicked}${state.lowPicked < state.lowShow ? "/" + state.lowShow + " requested" : ""}) · drawing ${Kdraw}/${Kvis} verts · ${drawnEdgeCount.toLocaleString()} edges · max in ${maxDegInSnapshot(inDegNow)}${hideNote}${edgeModeNote}`,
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
  const ms = Math.max(50, parseInt(speedInput.value, 10) || 50);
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
      `Complete: N=${N}, ${K} layers. Green ${state.hubShow} · blue ${state.highPicked} · purple ${state.lowPicked}; induced edges only.`,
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
  const { n: N, k: K, nHub, nHigh, nLow, warnings } = params;

  // Reflect clamped values back into inputs.
  document.getElementById("graphN").value = String(N);
  document.getElementById("graphK").value = String(K);
  document.getElementById("graphHubs").value = String(nHub);
  document.getElementById("graphHighShow").value = String(nHigh);
  document.getElementById("graphLowShow").value = String(nLow);

  stopPlayback();
  setStatus("Simulating…");
  const t0 = performance.now();
  const { inDeg, out: finalOut, edgeLayers, inDegSnapshots } = runRecordedSimulation(N, K, VIZ_FOF);
  const { visibleSet, topList, hubG, highG, actualHigh, actualLow } = buildMixedTopList(inDeg, N, nHub, nHigh, nLow);
  const Kvis = topList.length;
  if (Kvis < 1) {
    setStatus("No vertices to draw (check counts).");
    return;
  }
  const globalToLocal = buildGlobalToLocal(topList, N);
  const localOut = buildInducedLocalOut(topList, globalToLocal, finalOut);
  const localInDeg = new Uint32Array(Kvis);
  const localRole = new Uint8Array(Kvis);
  for (let li = 0; li < Kvis; li++) {
    const g = topList[li];
    localInDeg[li] = inDeg[g];
    if (hubG.has(g)) localRole[li] = ROLE_HUB;
    else if (highG.has(g)) localRole[li] = ROLE_HIGH;
    else localRole[li] = ROLE_LOW;
  }

  const spreadLocal = Math.min(LAYOUT_SPREAD_MAX, Kvis);
  const hubLocal = Math.min(nHub, Kvis);
  const { pos } = computeLayoutFromDegrees(Kvis, localInDeg, spreadLocal, hubLocal, localOut);

  let mx = 1;
  for (let i = 0; i < N; i++) if (inDeg[i] > mx) mx = inDeg[i];

  state.edgeLayers = edgeLayers;
  state.inDegSnapshots = inDegSnapshots;
  state.visibleSet = visibleSet;
  state.topList = topList;
  state.globalToLocal = globalToLocal;
  state.localRole = localRole;
  state.pos = pos;
  state.maxInAtEnd = mx;
  state.currentRound = 0;
  state.vizN = N;
  state.vizK = K;
  state.hubShow = nHub;
  state.highShow = nHigh;
  state.highPicked = actualHigh;
  state.lowShow = nLow;
  state.lowPicked = actualLow;
  state.spreadCount = spreadLocal;
  state.limitWarnings = Array.isArray(warnings) ? warnings : [];

  saveGraphParams();

  const dt = (performance.now() - t0).toFixed(0);
  const highNote = actualHigh < nHigh ? ` (only ${actualHigh} ranks after hubs)` : "";
  const lowNote = actualLow < nLow ? ` (only ${actualLow} vertices left after green/blue)` : "";
  const limNote = state.limitWarnings.length ? ` Limits hit: ${state.limitWarnings.join("; ")}.` : "";
  setStatus(
    `Ready in ${dt} ms.${limNote} Green = top ${nHub} hubs; blue = next ${actualHigh} by rank${highNote}; purple = ${actualLow} random from the rest${lowNote}. Induced edges. Press Play.`,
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

const graphDrawScaleEl = document.getElementById("graphDrawScale");
if (graphDrawScaleEl) {
  graphDrawScaleEl.addEventListener("input", () => {
    syncDrawScaleLabel();
    persistDrawScale();
    drawFrame();
  });
}

const graphEdgeStrengthEl = document.getElementById("graphEdgeStrength");
if (graphEdgeStrengthEl) {
  graphEdgeStrengthEl.addEventListener("input", () => {
    syncEdgeStrengthLabel();
    persistDrawScale();
    drawFrame();
  });
}

function bindTierToggle(id) {
  const el = document.getElementById(id);
  if (el) {
    el.addEventListener("change", () => {
      persistDrawScale();
      drawFrame();
    });
  }
}
bindTierToggle("graphShowGreen");
bindTierToggle("graphShowBlue");
bindTierToggle("graphShowPurple");
bindTierToggle("graphEdgesDifferentColor");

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
