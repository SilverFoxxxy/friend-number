/**
 * 2D graph view: N=1000, k=15, p=100% friend-of-friend.
 * Layout: final hubs (top in-degree) at random positions; other nodes jittered toward
 * hubs they link to (out-neighbors). Animate cumulative directed edges round by round.
 */
const THEME_KEY = "network-degree-theme";
const VIZ_N = 1000;
const VIZ_K = 15;
const VIZ_FOF = 1;
const FOF_RETRIES = 12;
const HUB_FRACTION = 0.035;
const HUB_MIN = 24;
const HUB_MAX = 72;
const LAYOUT_JITTER = 0.11;
const LAYOUT_FALLBACK_SPREAD = 0.38;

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
  const rounds = [];
  const inDegSnapshots = [];

  for (let r = 0; r < k; r++) {
    const step = new Array(N);
    for (let i = 0; i < N; i++) {
      const j = addOneFriendDirected(i, out[i], out, inDeg, N, fofProb);
      step[i] = j;
    }
    rounds.push(step);
    inDegSnapshots.push(new Uint32Array(inDeg));
  }

  return { inDeg, out, rounds, inDegSnapshots };
}

function computeHubSet(N, finalInDeg) {
  let hubCount = Math.round(N * HUB_FRACTION);
  hubCount = Math.min(HUB_MAX, Math.max(HUB_MIN, hubCount));
  const order = Array.from({ length: N }, (_, i) => i).sort((a, b) => finalInDeg[b] - finalInDeg[a]);
  return new Set(order.slice(0, hubCount));
}

function clamp01(x, lo, hi) {
  return Math.min(hi, Math.max(lo, x));
}

function computeLayout(N, finalOut, hubSet) {
  const pos = new Array(N);
  const pad = 0.06;
  const span = 1 - 2 * pad;

  for (const h of hubSet) {
    pos[h] = { x: pad + Math.random() * span, y: pad + Math.random() * span };
  }

  let cx = 0;
  let cy = 0;
  let hn = 0;
  for (const h of hubSet) {
    cx += pos[h].x;
    cy += pos[h].y;
    hn++;
  }
  cx /= hn;
  cy /= hn;

  for (let i = 0; i < N; i++) {
    if (hubSet.has(i)) continue;
    const targets = [];
    for (const t of finalOut[i]) targets.push(t);
    const hubTargs = targets.filter((t) => hubSet.has(t));
    if (hubTargs.length > 0) {
      let sx = 0;
      let sy = 0;
      for (const t of hubTargs) {
        sx += pos[t].x;
        sy += pos[t].y;
      }
      const m = hubTargs.length;
      pos[i] = {
        x: clamp01(sx / m + (Math.random() - 0.5) * LAYOUT_JITTER * 2, 0.02, 0.98),
        y: clamp01(sy / m + (Math.random() - 0.5) * LAYOUT_JITTER * 2, 0.02, 0.98),
      };
    } else {
      pos[i] = {
        x: clamp01(cx + (Math.random() - 0.5) * LAYOUT_FALLBACK_SPREAD, 0.02, 0.98),
        y: clamp01(cy + (Math.random() - 0.5) * LAYOUT_FALLBACK_SPREAD, 0.02, 0.98),
      };
    }
  }

  return pos;
}

function buildCumulativeEdges(rounds, upToRoundExclusive) {
  const edges = [];
  const cap = Math.min(upToRoundExclusive, rounds.length);
  for (let r = 0; r < cap; r++) {
    const step = rounds[r];
    for (let i = 0; i < step.length; i++) edges.push([i, step[i]]);
  }
  return edges;
}

const state = {
  rounds: null,
  inDegSnapshots: null,
  hubSet: null,
  pos: null,
  currentRound: 0,
  playing: false,
  timer: null,
  maxInAtEnd: 1,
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
      edge: "rgba(29, 111, 184, 0.14)",
      node: "rgba(90, 101, 112, 0.55)",
      hub: "rgba(29, 111, 184, 0.92)",
      hubRing: "rgba(29, 111, 184, 0.35)",
      text: "#5a6570",
    };
  }
  return {
    bg: "#0f1419",
    edge: "rgba(91, 155, 213, 0.12)",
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

function drawFrame() {
  if (!state.rounds || !state.pos) return;

  const pal = palette();
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, cssW, cssH);

  const margin = 8;
  const innerW = cssW - 2 * margin;
  const innerH = cssH - 2 * margin;

  const edges = buildCumulativeEdges(state.rounds, state.currentRound);
  const inDegNow =
    state.currentRound === 0
      ? new Uint32Array(VIZ_N)
      : state.inDegSnapshots[Math.min(state.currentRound - 1, state.inDegSnapshots.length - 1)];

  ctx.strokeStyle = pal.edge;
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  for (let e = 0; e < edges.length; e++) {
    const [a, b] = edges[e];
    const pa = worldToScreen(state.pos[a].x, state.pos[a].y, margin, innerW, innerH);
    const pb = worldToScreen(state.pos[b].x, state.pos[b].y, margin, innerW, innerH);
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
  }
  ctx.stroke();

  const maxDeg = state.maxInAtEnd;
  const rBase = 1.1;
  const rScale = 3.2;

  const drawOrder = Array.from({ length: VIZ_N }, (_, i) => i).sort((a, b) => inDegNow[a] - inDegNow[b]);

  for (const k of drawOrder) {
    const d = inDegNow[k];
    const r = rBase + rScale * Math.sqrt((d + 0.5) / (maxDeg + 0.5));
    const p = worldToScreen(state.pos[k].x, state.pos[k].y, margin, innerW, innerH);
    const isHub = state.hubSet.has(k);
    if (isHub) {
      ctx.beginPath();
      ctx.fillStyle = pal.hubRing;
      ctx.arc(p.x, p.y, r + 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.fillStyle = isHub ? pal.hub : pal.node;
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = pal.text;
  ctx.font = "12px system-ui, sans-serif";
  ctx.fillText(
    `Round ${state.currentRound} / ${VIZ_K} · ${edges.length.toLocaleString()} edges · max in-degree (so far) ${maxDegInSnapshot(inDegNow)}`,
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
  if (!state.playing || !state.rounds) return;
  if (state.currentRound < VIZ_K) {
    state.currentRound++;
    drawFrame();
    setStatus(`Showing round ${state.currentRound} of ${VIZ_K} (p = 100% friend-of-friend).`);
  }
  if (state.currentRound >= VIZ_K) {
    stopPlayback();
    syncPlayLabel();
    setStatus(`Complete: ${VIZ_N} nodes, ${VIZ_K} rounds, ${VIZ_N * VIZ_K} directed edges. Bright nodes are top-${(100 * HUB_FRACTION).toFixed(1)}% in-degree (hubs).`);
  } else {
    scheduleNextFrame();
  }
}

function runNewSimulation() {
  stopPlayback();
  setStatus("Simulating…");
  const t0 = performance.now();
  const { inDeg, out, rounds, inDegSnapshots } = runRecordedSimulation(VIZ_N, VIZ_K, VIZ_FOF);
  const hubSet = computeHubSet(VIZ_N, inDeg);
  const pos = computeLayout(VIZ_N, out, hubSet);
  let mx = 1;
  for (let i = 0; i < VIZ_N; i++) if (inDeg[i] > mx) mx = inDeg[i];

  state.rounds = rounds;
  state.inDegSnapshots = inDegSnapshots;
  state.hubSet = hubSet;
  state.pos = pos;
  state.maxInAtEnd = mx;
  state.currentRound = 0;

  const dt = (performance.now() - t0).toFixed(0);
  setStatus(`Ready in ${dt} ms. ${hubSet.size} hub positions fixed; other nodes sit near hubs they link to. Press Play.`);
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

playBtn.addEventListener("click", () => {
  if (!state.rounds) return;
  if (state.playing) {
    stopPlayback();
    syncPlayLabel();
    return;
  }
  if (state.currentRound >= VIZ_K) {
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
  if (!state.rounds) return;
  stopPlayback();
  syncPlayLabel();
  if (state.currentRound < VIZ_K) {
    state.currentRound++;
    drawFrame();
    setStatus(`Round ${state.currentRound} / ${VIZ_K}.`);
  }
});

jumpBtn.addEventListener("click", () => {
  if (!state.rounds) return;
  stopPlayback();
  syncPlayLabel();
  state.currentRound = VIZ_K;
  drawFrame();
  setStatus(`Complete: all ${VIZ_K} rounds shown.`);
});

window.addEventListener("resize", () => {
  resizeCanvas();
});

if (typeof ResizeObserver !== "undefined" && canvas.parentElement) {
  new ResizeObserver(() => resizeCanvas()).observe(canvas.parentElement);
}

initTheme();
resizeCanvas();
runNewSimulation();
requestAnimationFrame(() => {
  resizeCanvas();
  drawFrame();
});
