/**
 * 2D graph view: configurable N, k; p=100% friend-of-friend.
 * Layout: by final in-degree, first spreadCount vertices use max–min spread (40 candidates).
 * Each other vertex: 20 random candidates; pick one minimizing sum of Euclidean distance to
 * already-placed outgoing friends (directed graph).
 */
const THEME_KEY = "network-degree-theme";
const GRAPH_PARAMS_KEY = "network-degree-graph-params-v1";

const VIZ_FOF = 1;
const FOF_RETRIES = 12;
const LAYOUT_SPREAD_MAX = 50;
const LAYOUT_CANDIDATES = 40;
const NON_HUB_CANDIDATES = 20;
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
      let bestX = lo + Math.random() * span;
      let bestY = lo + Math.random() * span;
      let bestSum = sumDistToPlacedFriends(bestX, bestY, v, finalOut, pos);
      for (let c = 1; c < NON_HUB_CANDIDATES; c++) {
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

const state = {
  edgeLayers: null,
  inDegSnapshots: null,
  highDegSet: null,
  pos: null,
  currentRound: 0,
  playing: false,
  timer: null,
  maxInAtEnd: 1,
  vizN: 0,
  vizK: 0,
  hubCount: 0,
  spreadCount: 0,
};

const canvas = document.getElementById("graphCanvas");
const ctx = canvas.getContext("2d");
const statusEl = document.getElementById("graphStatus");
const playBtn = document.getElementById("graphPlayPause");
const restartBtn = document.getElementById("graphRestart");
const stepBtn = document.getElementById("graphStep");
const jumpBtn = document.getElementById("graphJumpEnd");
const speedInput = document.getElementById("graphSpeed");

let dpr = 1;
let cssW = 600;
let cssH = 600;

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
    };
  }
  return {
    bg: "#0f1419",
    edgeAdd: "rgba(130, 195, 255, 0.085)",
    node: "rgba(139, 156, 179, 0.45)",
    hub: "rgba(180, 214, 120, 0.95)",
    hubRing: "rgba(180, 214, 120, 0.28)",
    text: "#8b9cb3",
  };
}

function resizeCanvas() {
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
  drawFrame();
}

function worldToScreen(px, py, margin, innerW, innerH) {
  return { x: margin + px * innerW, y: margin + py * innerH };
}

function readGraphParamsFromInputs() {
  const n = parseInt(document.getElementById("graphN").value, 10);
  const k = parseInt(document.getElementById("graphK").value, 10);
  const hubs = parseInt(document.getElementById("graphHubs").value, 10);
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
  return { n, k, hubs };
}

function saveGraphParams() {
  try {
    const p = readGraphParamsFromInputs();
    if (p.err) return;
    localStorage.setItem(
      GRAPH_PARAMS_KEY,
      JSON.stringify({ n: p.n, k: p.k, hubs: p.hubs }),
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
  } catch (_) {}
}

function drawFrame() {
  if (!state.edgeLayers || !state.pos) return;

  const N = state.vizN;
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
  for (let e = 0; e < edges.length; e++) {
    const [a, b] = edges[e];
    const pa = worldToScreen(state.pos[a].x, state.pos[a].y, margin, innerW, innerH);
    const pb = worldToScreen(state.pos[b].x, state.pos[b].y, margin, innerW, innerH);
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.stroke();
  }
  ctx.restore();

  const maxDeg = state.maxInAtEnd;
  const rBase = 1.1;
  const rScale = N > 400 ? 2.4 : 3.2;

  const drawOrder = Array.from({ length: N }, (_, i) => i).sort((a, b) => inDegNow[a] - inDegNow[b]);

  for (const k of drawOrder) {
    const d = inDegNow[k];
    const r = rBase + rScale * Math.sqrt((d + 0.5) / (maxDeg + 0.5));
    const p = worldToScreen(state.pos[k].x, state.pos[k].y, margin, innerW, innerH);
    const isHighDeg = state.highDegSet.has(k);
    if (isHighDeg) {
      ctx.beginPath();
      ctx.fillStyle = pal.hubRing;
      ctx.arc(p.x, p.y, r + 2.2, 0, Math.PI * 2);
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
    `Round ${state.currentRound} / ${state.vizK} · N=${N} · ${edges.length.toLocaleString()} edges · max in-degree (so far) ${maxDegInSnapshot(inDegNow)}`,
    margin,
    cssH - 6,
  );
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
      `Complete: N=${N}, ${K} layers, ${N * K} directed edges. Ring: top ${state.hubCount} by final in-degree.`,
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
  const { n: N, k: K, hubs: hubHighlight } = params;

  stopPlayback();
  setStatus("Simulating…");
  const t0 = performance.now();
  const { inDeg, out: finalOut, edgeLayers, inDegSnapshots } = runRecordedSimulation(N, K, VIZ_FOF);
  const spreadCount = Math.min(LAYOUT_SPREAD_MAX, N);
  const { pos, highDegSet } = computeLayoutFromDegrees(N, inDeg, spreadCount, hubHighlight, finalOut);
  let mx = 1;
  for (let i = 0; i < N; i++) if (inDeg[i] > mx) mx = inDeg[i];

  state.edgeLayers = edgeLayers;
  state.inDegSnapshots = inDegSnapshots;
  state.highDegSet = highDegSet;
  state.pos = pos;
  state.maxInAtEnd = mx;
  state.currentRound = 0;
  state.vizN = N;
  state.vizK = K;
  state.hubCount = hubHighlight;
  state.spreadCount = spreadCount;

  saveGraphParams();

  const dt = (performance.now() - t0).toFixed(0);
  setStatus(
    `Ready in ${dt} ms. Layout: first ${spreadCount} spread (40 candidates); others: best of ${NON_HUB_CANDIDATES} random points (min sum distance to placed out-friends). ${hubHighlight} hub ring. Press Play.`,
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
  resizeCanvas();
});

if (typeof ResizeObserver !== "undefined" && canvas.parentElement) {
  new ResizeObserver(() => resizeCanvas()).observe(canvas.parentElement);
}

initTheme();
restoreGraphParamsToInputs();
resizeCanvas();
runNewSimulation();
requestAnimationFrame(() => {
  resizeCanvas();
  drawFrame();
});
