// The Workshop — frontend controller: WebSocket feed, canvas loop, log panel.

import {
  TAU, STATION_META, computeLayout, renderBackground, rgba, slotPosition, clamp,
} from './scene.js';
import {
  routeAgent, spawnFromInitEvent, updateAgents, drawAgents, updateAndDrawSparks,
  burstAt, ARCHETYPE_NAMES,
} from './agents.js';
import { WorkshopCat } from './cat.js';
import { Ambience } from './ambience.js';

// Station definitions (with tool patterns) arrive in the WS init message.
let stationDefs = [];

const canvas = document.getElementById('room');
const ctx = canvas.getContext('2d');
const appEl = document.getElementById('app');
const logListEl = document.getElementById('log-list');
const logScrollEl = document.getElementById('log-scroll');
const logEmptyEl = document.getElementById('log-empty');
const statsEl = document.getElementById('stats');
const statusPill = document.getElementById('ws-status');
const statusText = document.getElementById('ws-status-text');
const guildCardEl = document.getElementById('guild-card');
const guildTitleEl = document.getElementById('guild-title');
const guildLevelEl = document.getElementById('guild-level');
const guildXpEl = document.getElementById('guild-xp');
const guildXpFillEl = document.getElementById('guild-xp-fill');
const vaultManaEl = document.getElementById('vault-mana');
const vaultGoldEl = document.getElementById('vault-gold');

const agents = new Map();
const events = [];
const stationActive = {};
let sparks = [];
let dust = [];
let layout = null;

// --- Weather state ---
let currentWeather = { temperature: null, condition: null, precipitation: 0 };
let rainDrops = [];

// --- Hall decay state ---
let hallDecayed = false;

// --- Owl Post: silence detection per sessionID ---
// Active ≥5min then quiet ~3min → owl event
const sessionLastActivity = new Map(); // sessionID → timestamp of last event
const owlTimer = new Map(); // sessionID → timeout ID
let owlActive = false;
let bgCanvas = null;

// --- Nemesis System: rival station activity ---
let nemesisActive = false;
let nemesisStation = null; // { id, label, color, lastActivity }
let nemesisTimer = null; // setTimeout ID for nemesis checks
const NEMESIS_IDLE_TIMEOUT = 5 * 60 * 1000;  // 5 min idle → nemesis wakes
const NEMESIS_ACTIVATION_CHANCE = 0.3;        // 30% chance to act when checking

// --- Chronicle Replay: play back past days at 100× ---
let replayActive = false;     // whether replay is running
let replayDate = null;        // selected Date object (UTC midnight)
let replayIndex = 0;          // current event index in the replay buffer
let replayEvents = [];        // events for the selected date, sorted by ts
let replaySpeed = 100;        // events per second (100× normal)
let replayStartTs = 0;        // when replay started (monotonic)
let replayTimeout = null;     // setTimeout ID for next frame
let renderScale = 1;
let lastTs = 0;
let initialized = false;
let ws = null;
let retry = 0;
let reconnectTimer = null;

const cat = new WorkshopCat();
const ambience = new Ambience();

// --- Legibility: helper for summoning an agent from a log row event ---
function summonAgent(ev) {
  if (!layout) return;
  const sessionID = ev.sessionID || 'local';
  let agent = agents.get(sessionID);
  if (!agent) {
    // routeAgent is defined in agents.js — it creates and routes from lounge to station
    routeAgent({ ...ev, ts: Date.now() }, agents, layout, stationActive, sparks);
    agent = agents.get(sessionID);
  }
  if (agent) {
    // Highlight the agent briefly
    agent.highlightUntil = performance.now() + 4200;
    // Show bubble UI if not already working
    if (!agent.bubbleUntil || agent.bubbleUntil < performance.now()) {
      agent.bubbleUntil = performance.now() + 2400;
      agent.bubbleText = ev.tool || 'a deed';
    }
    // Set tool in case it's different
    agent.tool = ev.tool;
  }
}

// --- Collapsing consecutive identical tool events (legacy craft-floor design) ---
const COLLAPSE_WINDOW_MS = 240000; // 4 minutes

function collapseInto(row, ev) {
  if (!row._events) row._events = [row._ev];
  row._events.push(ev);
  row._ev = ev; // latest event
  const count = row._events.length;
  const toolEl = row.querySelector('.tool');
  const tEl = row.querySelector('.t');
  const xpEl = row.querySelector('.xp');
  if (toolEl) toolEl.textContent = ev.tool;
  if (tEl) tEl.textContent = formatClock(ev.ts);
  if (xpEl) xpEl.textContent = `+${count * 10} XP`;
  // Add count badge
  let badge = row.querySelector('.count');
  if (!badge) {
    badge = document.createElement('i');
    badge.className = 'count';
    (toolEl || row).appendChild(badge);
  }
  badge.textContent = ` ×${count}`;
  row.title = `${count} deeds in a row · ${ev.tool} · session ${ev.sessionID || 'local'} · +${count * 10} XP — click to find the adventurer`;
  row.classList.add('collapsed');
  // Remove open details if any
  const detail = row.nextElementSibling;
  if (detail && detail.classList.contains('log-detail')) detail.remove();
  // Row bump animation
  row.classList.remove('rowBump');
  requestAnimationFrame(() => row.classList.add('rowBump'));
  // Toggle summary: show last N events in a details panel
  renderDetail(row);
}

function renderDetail(row) {
  const list = row._events || [];
  let detail = row.nextElementSibling;
  if (!detail || !detail.classList.contains('log-detail')) {
    detail = document.createElement('div');
    detail.className = 'log-detail';
    row.after(detail);
  }
  const shown = list.slice(-12);
  const earlier = list.length - shown.length;
  detail.innerHTML =
    (earlier > 0 ? `<span class="jd-more">+${earlier} earlier</span>` : '') +
    shown.map((e) => `<span class="jd-time">${formatClock(e.ts)}</span>`).join(' · ');
}

// --- Capture log row clicks for agent summoning and detail toggling ---
function setupLogRowInteractivity() {
  logListEl.addEventListener('click', (e) => {
    const detailEl = e.target.closest('.log-detail');
    const row = e.target.closest('.log-row');
    if (!row || !row._ev) return;
    // Summmon/highlight the agent
    summonAgent(row._ev);
    // Toggle details if collapsed
    if (row._events && row._events.length > 1) {
      const existing = row.nextElementSibling;
      if (existing && existing.classList.contains('log-detail')) {
        existing.remove();
      } else {
        renderDetail(row);
      }
    }
  });
}

// --- Update guild card header hint (new find-your-adventurer prompt) ---
function updateLogHint() {
  const hint = document.querySelector('.log-hint');
  if (!hint) return;
  hint.textContent = 'click a deed · +10 XP each';
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function formatClock(ts) {
  return new Date(ts || Date.now()).toLocaleTimeString('en-US', {
    hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

function shortSession(id) {
  const s = String(id || 'local').replace(/^ses[_-]?/i, '');
  return s.slice(-4) || 'local';
}

const compactFmt = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const fullFmt = new Intl.NumberFormat('en-US');

function compactNumber(n) {
  const value = Number(n) || 0;
  return value < 1000 ? fullFmt.format(value) : compactFmt.format(value);
}

function formatMana(tokens) {
  return `${compactNumber(tokens)} mana`;
}

function formatGold(cost) {
  const value = Number(cost) || 0;
  if (value <= 0) return '0 gold';
  if (value < 0.01) return '<0.01 gold';
  return `${value.toFixed(2)} gold`;
}

let lastGuildLevel = null;
let lifetimeDeeds = 0;
let guildLevelTimer = null;
let toolEventsSinceVault = 0;

function updateGuild(guild) {
  if (!guild || typeof guild !== 'object') return;
  if (Number.isFinite(Number(guild.deeds))) lifetimeDeeds = Number(guild.deeds);
  const level = Number(guild.level) || 1;
  const into = Number(guild.into) || 0;
  const need = Math.max(1, Number(guild.need) || 150);
  const pct = clamp((into / need) * 100, 0, 100);
  if (guildTitleEl) guildTitleEl.textContent = guild.title || 'Novice';
  if (guildLevelEl) guildLevelEl.textContent = `Lv. ${level}`;
  if (guildXpEl) guildXpEl.textContent = `${fullFmt.format(into)} / ${fullFmt.format(need)} XP`;
  if (guildXpFillEl) guildXpFillEl.style.width = `${pct}%`;
  if (guildCardEl) {
    guildCardEl.title = `Every deed adds +10 XP · ${fullFmt.format(into)} / ${fullFmt.format(need)} XP toward the next rank`;
    if (lastGuildLevel !== null && level > lastGuildLevel) {
      guildCardEl.classList.remove('level-up');
      void guildCardEl.offsetWidth;
      guildCardEl.classList.add('level-up');
      clearTimeout(guildLevelTimer);
      guildLevelTimer = setTimeout(() => guildCardEl.classList.remove('level-up'), 1600);
    }
  }
  lastGuildLevel = level;
}

async function loadVault() {
  try {
    const res = await fetch('/api/vault');
    if (!res.ok) return;
    const data = await res.json();
    if (!data || data.ok === false) return;
    const tokens = Number(data.mana) || 0;
    const cost = Number(data.gold) || 0;
    const parts = data.tokens || {};
    if (vaultManaEl) {
      vaultManaEl.textContent = `✦ ${formatMana(tokens)}`;
      vaultManaEl.title = `${fullFmt.format(tokens)} mana across ${data.sessions || 0} session${data.sessions === 1 ? '' : 's'} active today` +
        ` (input ${compactNumber(parts.input)}, output ${compactNumber(parts.output)}, reasoning ${compactNumber(parts.reasoning)} · cache read ${compactNumber(parts.cacheRead)})`;
    }
    if (vaultGoldEl) {
      vaultGoldEl.textContent = `◈ ${formatGold(cost)}`;
      vaultGoldEl.title = `$${cost.toFixed(4)} gold in API cost for sessions active today`;
    }
  } catch {
    /* vault is decorative — leave the last values in place */
  }
}

function initDust() {
  dust = [];
  let seed = 77;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 36; i++) {
    dust.push({
      x: rand(),
      y: rand(),
      r: 0.8 + rand() * 2,
      vx: (rand() - 0.5) * 0.012,
      vy: -0.004 - rand() * 0.012,
      ph: rand() * TAU,
      sp: 0.4 + rand() * 0.9,
      warm: rand(),
    });
  }
}

function initRain() {
  rainDrops = [];
  for (let i = 0; i < 60; i++) {
    rainDrops.push({
      x: Math.random(),
      y: Math.random(),
      speed: 0.4 + Math.random() * 0.3,
      length: 8 + Math.random() * 12,
    });
  }
}

// ---------------------------------------------------------------------------
// Canvas sizing / layout
// ---------------------------------------------------------------------------

function handleResize() {
  const wrap = document.getElementById('room-wrap');
  if (!wrap) return;
  const w = wrap.clientWidth;
  const h = wrap.clientHeight;
  if (w < 10 || h < 10) return;
  renderScale = clamp(Math.min(window.devicePixelRatio || 1, 1.6, 1920 / w, 1080 / h), 0.5, 2);
  canvas.width = Math.max(1, Math.round(w * renderScale));
  canvas.height = Math.max(1, Math.round(h * renderScale));
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;

  const prev = layout;
  layout = computeLayout(w, h);
  bgCanvas = renderBackground(layout, renderScale);

  if (prev) {
    const sx = layout.w / prev.w;
    const sy = layout.h / prev.h;
    for (const agent of agents.values()) {
      agent.x *= sx;
      agent.y *= sy;
      if (agent.targetStation) {
        const p = slotPosition(layout, agent.targetStation, agent.slot);
        agent.targetX = p.x;
        agent.targetY = p.y;
      } else if (agent.state === 'stroll') {
        const spot = (layout.restSpots || layout.lounge)[agent.loungeIdx || 0];
        agent.targetX = spot.x;
        agent.targetY = spot.y;
      }
    }
    cat.scale(sx, sy);
  } else {
    cat.x = layout.catHome.x;
    cat.y = layout.catHome.y;
  }
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

function drawStationGlows(ts) {
  const realNow = Date.now();
  for (const id of Object.keys(STATION_META)) {
    const st = layout.stations[id];
    const meta = STATION_META[id];
    const since = ts - (stationActive[id] || -1e9);
    const pulse = Math.max(0, 1 - since / 2400);
    let working = 0;
    for (const agent of agents.values()) {
      if (agent.state === 'work' && agent.station === id && realNow - agent.lastEventAt < 14000) working++;
    }
    const sustain = working ? 0.22 + 0.07 * Math.sin(ts / 280 + working) : 0;
    const level = Math.max(pulse, sustain);
    if (level <= 0.01) continue;
    // Grounded lighting: a soft warm-tinted pool, not a magic flare.
    const r = layout.u * (80 + 40 * level);
    ctx.save();
    const g = ctx.createRadialGradient(st.glowX, st.glowY, 0, st.glowX, st.glowY, r);
    g.addColorStop(0, rgba(meta.color, 0.20 * level));
    g.addColorStop(0.45, rgba(meta.color, 0.08 * level));
    g.addColorStop(1, rgba(meta.color, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(st.glowX, st.glowY, r, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
}

function drawDust(ts, dt) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const p of dust) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.x < -0.02) p.x = 1.02;
    else if (p.x > 1.02) p.x = -0.02;
    if (p.y < -0.02) {
      p.y = 1.02;
      p.x = Math.random();
    }
    const x = p.x * layout.w;
    const y = p.y * layout.h;
    const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin((ts / 1000) * p.sp + p.ph));
    const radius = p.r * (layout.u / 0.8) * 1.3;
    const col = p.warm > 0.5 ? '255,214,150' : '190,220,255';
    const g = ctx.createRadialGradient(x, y, 0, x, y, radius * 3.4);
    g.addColorStop(0, `rgba(${col},${(0.16 * tw).toFixed(3)})`);
    g.addColorStop(1, `rgba(${col},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, radius * 3.4, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function drawDayNightOverlay() {
  if (!layout) return;
  
  // Use local time from the browser, not UTC
  const now = new Date();
  const hour = now.getHours(); // This gives local hour in browser's timezone
  let overlayColor = null;
  let opacity = 0;
  
  // Night: 8 PM to 6 AM — cool blue tint
  if (hour >= 20 || hour < 6) {
    overlayColor = 'rgba(30, 58, 138, ';
    opacity = 0.15;
  }
  // Dawn: 6 AM to 8 AM — warm golden
  else if (hour >= 6 && hour < 8) {
    overlayColor = 'rgba(251, 191, 36, ';
    opacity = 0.08;
  }
  // Dusk: 6 PM to 8 PM — warm orange
  else if (hour >= 18 && hour < 20) {
    overlayColor = 'rgba(249, 115, 22, ';
    opacity = 0.1;
  }
  
  if (!overlayColor) return;
  
  ctx.save();
  ctx.fillStyle = `${overlayColor}${opacity})`;
  ctx.fillRect(0, 0, layout.w, layout.h);
  ctx.restore();
}

function drawWeatherEffects() {
  if (!layout) return;
  
  // Rain: condition 51-67 (drizzle to rain) or precipitation > 0
  const isRainy = currentWeather.condition >= 51 && currentWeather.condition <= 67;
  const hasPrecip = currentWeather.precipitation > 0;
  
  if (!isRainy && !hasPrecip) return;
  
  ctx.save();
  ctx.strokeStyle = 'rgba(147, 197, 253, 0.3)';
  ctx.lineWidth = 1;
  
  for (const drop of rainDrops) {
    const x = drop.x * layout.w;
    const y = drop.y * layout.h;
    
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 2, y + drop.length);
    ctx.stroke();
    
    // Move drop down
    drop.y += drop.speed * 0.01;
    if (drop.y > 1) {
      drop.y = 0;
      drop.x = Math.random();
    }
  }
  
  ctx.restore();
}

function drawHallDecay() {
  if (!layout || !hallDecayed) return;
  
  // Dust intensifies when hall is decaying
  ctx.save();
  ctx.globalAlpha = 0.3;
  ctx.fillStyle = 'rgba(120, 113, 108, 0.4)';
  
  for (let i = 0; i < 20; i++) {
    const x = (Math.sin(i * 73.7) * 0.5 + 0.5) * layout.w;
    const y = (Math.cos(i * 91.3) * 0.5 + 0.5) * layout.h;
    const r = 2 + Math.sin(i * 37.1) * 1.5;
    
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }
  
  ctx.restore();
}

function drawClock() {
  const { x, y, r } = layout.clock;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = 'rgba(245,236,217,0.08)';
  ctx.fill();
  ctx.strokeStyle = '#3f2a1a';
  ctx.lineWidth = Math.max(2, r * 0.16);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(245,236,217,0.45)';
  ctx.lineWidth = Math.max(1, r * 0.06);
  for (let i = 0; i < 12; i++) {
    const angle = (i * Math.PI) / 6;
    const r1 = r * (i % 3 === 0 ? 0.66 : 0.78);
    const r2 = r * 0.88;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(angle) * r1, y + Math.sin(angle) * r1);
    ctx.lineTo(x + Math.cos(angle) * r2, y + Math.sin(angle) * r2);
    ctx.stroke();
  }

  const now = new Date();
  const minutes = now.getMinutes() + now.getSeconds() / 60;
  const hours = (now.getHours() % 12) + minutes / 60;
  const hand = (angle, len, width, color) => {
    const a = angle - Math.PI / 2;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * r * len, y + Math.sin(a) * r * len);
    ctx.stroke();
  };
  hand((hours * Math.PI) / 6, 0.48, Math.max(1.6, r * 0.1), '#f5ecd9');
  hand((minutes * Math.PI) / 30, 0.72, Math.max(1.2, r * 0.075), '#f5ecd9');
  hand((now.getSeconds() * Math.PI) / 30, 0.8, Math.max(0.8, r * 0.04), '#fbbf24');
  ctx.beginPath();
  ctx.arc(x, y, Math.max(1.5, r * 0.09), 0, TAU);
  ctx.fillStyle = '#fbbf24';
  ctx.fill();
  ctx.restore();
}

function updateAmbience(ts) {
  const now = Date.now();
  let recent = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (ev && now - ev.ts <= 8000) recent++;
  }
  let pulse = 0;
  for (const t of Object.values(stationActive)) {
    pulse = Math.max(pulse, 1 - (ts - t) / 4500);
  }
  const level = clamp(Math.max(0, pulse) * 0.6 + Math.min(1, recent / 6) * 0.55, 0, 1);
  ambience.setActivity(level);
}

function frame(ts) {
  requestAnimationFrame(frame);
  if (!layout || !bgCanvas) return;
  const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000 || 0.016));
  lastTs = ts;

  ctx.setTransform(renderScale, 0, 0, renderScale, 0, 0);
  ctx.clearRect(0, 0, layout.w, layout.h);
  ctx.drawImage(bgCanvas, 0, 0, layout.w, layout.h);

  drawStationGlows(ts);
  updateAgents(agents, layout, ts, dt, sparks);
  cat.update(dt, ts, layout);
  cat.draw(ctx, ts, layout);
  drawAgents(ctx, agents, layout, ts);
  updateAndDrawSparks(ctx, sparks, dt);
  drawDust(ts, dt);
  drawDayNightOverlay();
  drawWeatherEffects();
  drawHallDecay();
  drawClock();
  if (owlActive) drawOwl();
  updateAmbience(ts);
}

// ---------------------------------------------------------------------------
// Log panel + HUD
// ---------------------------------------------------------------------------

function addLogRow(ev, quiet = false) {
  const first = logListEl.firstElementChild;
  // COLLAPSE: consecutive identical tool events from the same session within 4 minutes
  const now = Date.now();
  const isSameSession = (r, e) => {
    const sid = r._ev?.sessionID || 'local';
    return (sid === (e.sessionID || 'local')) && (r._ev?.tool === e.tool);
  };
  const isWithinWindow = (r, e) => now - (r._firstTs || r._ev?.ts) <= COLLAPSE_WINDOW_MS;

  if (!quiet && first && first.classList.contains('log-row') && isSameSession(first, ev) && isWithinWindow(first, ev)) {
    collapseInto(first, ev);
    logEmptyEl.classList.add('hidden');
    return;
  }

  const row = document.createElement('div');
  row.className = `log-row${quiet ? ' quiet' : ''}`;
  const color = esc(ev.stationColor || STATION_META[ev.station]?.color || '#94a3b8');
  row.innerHTML =
    `<span class="t">${esc(formatClock(ev.ts))}</span>` +
    `<span class="dot" style="background:${color};color:${color}"></span>` +
    `<span class="sess">${esc(shortSession(ev.sessionID))}</span>` +
    `<span class="tool">${esc(ev.tool)}</span>` +
    `<span class="xp">+10 XP</span>`;
  row.title = `${ev.tool} · ${ev.stationLabel || STATION_META[ev.station]?.label || ev.station || ''} · session ${ev.sessionID || 'local'} · +10 XP — click to find the adventurer`;
  row._ev = ev;
  row._firstTs = ev.ts;
  row.dataset.session = ev.sessionID || 'local';
  row.dataset.tool = ev.tool;
  row.dataset.station = ev.station || '';
  logListEl.prepend(row);
  while (logListEl.children.length > 200) logListEl.lastElementChild.remove();
  logEmptyEl.classList.add('hidden');
  if (!quiet) logScrollEl.scrollTop = 0;

  // Show detail for collapsed rows
  if (row._events && row._events.length > 1) {
    requestAnimationFrame(() => renderDetail(row));
  }
}

function updateStats() {
  const a = agents.size;
  const e = lifetimeDeeds || events.length;
  statsEl.textContent = `${a} adventurer${a === 1 ? '' : 's'} · ${e} deed${e === 1 ? '' : 's'}`;
  const idleNote = document.getElementById('idle-note');
  if (idleNote) idleNote.classList.toggle('hidden', a > 0);
}

// ---------------------------------------------------------------------------
// WebSocket
// ---------------------------------------------------------------------------

function setStatus(state) {
  statusPill.classList.remove('connecting', 'offline');
  if (state === 'live') {
    statusText.textContent = 'live';
  } else if (state === 'connecting') {
    statusPill.classList.add('connecting');
    statusText.textContent = 'connecting…';
  } else if (state === 'reconnecting') {
    statusPill.classList.add('connecting');
    statusText.textContent = 'reconnecting…';
  } else {
    statusPill.classList.add('offline');
    statusText.textContent = 'offline';
  }
}

function onInit(msg) {
  if (initialized) return;
  initialized = true;
  if (Array.isArray(msg.stations)) stationDefs = msg.stations;
  const list = Array.isArray(msg.events) ? msg.events : [];
  for (const ev of list) {
    events.push(ev);
    addLogRow(ev, true);
  }
  if (layout) {
    const cutoff = Date.now() - 15 * 60 * 1000;
    const latest = new Map();
    for (const ev of list) {
      if (ev && ev.ts > cutoff && ev.sessionID) latest.set(ev.sessionID, ev);
    }
    const ordered = [...latest.values()].sort((a, b) => a.ts - b.ts);
    for (const ev of ordered) spawnFromInitEvent(ev, agents, layout, stationActive);
  }
  updateGuild(msg.guild);
  updateStats();
}

function onToolEvent(ev, guild) {
  if (!ev || !ev.tool) return;
  events.push(ev);
  if (events.length > 500) events.shift();
  addLogRow(ev);
  if (layout) {
    routeAgent(ev, agents, layout, stationActive, sparks);
    cat.onEvent(performance.now(), layout);
  }
  updateGuild(guild);

  // --- Owl Post: silence detection per sessionID ---
  const sessionID = ev.sessionID || 'local';
  const now = performance.now();

  // Update last activity for this session
  sessionLastActivity.set(sessionID, now);

  // Clear any existing owl timer for this session
  if (owlTimer[sessionID]) {
    clearTimeout(owlTimer[sessionID]);
    owlTimer[sessionID] = null;
  }

  // Check if this session has been quiet for ≥3min after being active ≥5min
  const lastActive = sessionLastActivity.get(sessionID);
  const timeSinceLast = now - (lastActive || now);
  const fiveMin = 5 * 60 * 1000;
  const threeMin = 3 * 60 * 1000;

  // If we just had activity, start the 5min active timer (implicitly by resetting)
  // If 5+ min have passed with no new activity from this session, trigger owl
  // We check: if no event from this session in 5min AND 3+ min since we last saw activity
  if (timeSinceLast >= fiveMin && !owlActive) {
    owlActive = true;
    // Send owl event via WebSocket to server (module-level `ws` from line 66)
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        type: 'owl-event',
        sessionID: sessionID,
        message: 'Silence detected — the owl has taken flight'
      }));
    }
    // Draw owl on canvas
    drawOwl();
    // Auto-clear after 8s
    owlTimer[sessionID] = setTimeout(() => {
      owlActive = false;
      delete owlTimer[sessionID];
    }, 8000);
  }
  // If activity comes in within the 5min window, reset the timer
  else if (timeSinceLast < fiveMin) {
    // Reset the owl — keep active state but it will re-evaluate on next check
  }

  // --- Nemesis System: check if rival station should activate ---
  // (reuses `now` from the owl-post block above — same function scope)
  const timeSinceLastNemesis = now - (nemesisStation?.lastActivity || 0);
  
  // If user has been idle for 5+ minutes, nemesis has a chance to wake
  if (timeSinceLastNemesis >= NEMESIS_IDLE_TIMEOUT && !nemesisActive) {
    // 30% chance to activate on each check
    if (Math.random() < NEMESIS_ACTIVATION_CHANCE) {
      nemesisActive = true;
      nemesisStation = {
        id: 'nemesis',
        label: 'Shadow Lodge',
        color: '#6b7280',
        lastActivity: now
      };
      // Broadcast nemesis activation
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type: 'nemesis-activate',
          station: nemesisStation
        }));
      }
      // Schedule nemesis to patrol for 30 seconds
      if (nemesisTimer) {
        clearTimeout(nemesisTimer);
      }
      nemesisTimer = setTimeout(() => {
        nemesisActive = false;
        nemesisStation = null;
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'nemesis-deactivate' }));
        }
      }, 30000);
    }
  } else if (nemesisActive && timeSinceLastNemesis < NEMESIS_IDLE_TIMEOUT) {
    // User has returned to activity — reset nemesis timer
    nemesisStation.lastActivity = now;
    // Reset the idle timeout
    if (nemesisTimer) {
      clearTimeout(nemesisTimer);
    }
    nemesisTimer = setTimeout(() => {
      // This will be checked again on next event
    }, NEMESIS_IDLE_TIMEOUT);
  }

  toolEventsSinceVault += 1;
  if (toolEventsSinceVault >= 12) {
    toolEventsSinceVault = 0;
    loadVault();
  }
  updateStats();
}

function onHallDecay(msg) {
  // Hall is decaying — show visual effects
  hallDecayed = true;
  
  // Show a brief notification
  const banner = document.createElement('div');
  banner.style.position = 'fixed';
  banner.style.bottom = '20px';
  banner.style.left = '50%';
  banner.style.transform = 'translateX(-50%)';
  banner.style.background = 'rgba(120, 113, 108, 0.9)';
  banner.style.color = '#f5ecd9';
  banner.style.padding = '10px 20px';
  banner.style.borderRadius = '6px';
  banner.style.fontSize = '13px';
  banner.style.zIndex = '101';
  banner.style.pointerEvents = 'none';
  banner.textContent = `The hall grows dust… (-${msg.manaLost || 0} mana, -${msg.goldLost || 0} gold)`;
  document.body.appendChild(banner);
  
  // Fade out after 4 seconds
  setTimeout(() => {
    banner.style.transition = 'opacity 0.5s';
    banner.style.opacity = '0';
    setTimeout(() => banner.remove(), 500);
  }, 4000);
}

function scheduleReconnect() {
  setStatus(initialized ? 'reconnecting' : 'offline');
  retry = Math.min(retry + 1, 6);
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connect, 400 + retry * 700);
}

function connect() {
  clearTimeout(reconnectTimer);
  setStatus(initialized ? 'reconnecting' : 'connecting');
  const host = location.hostname === 'localhost' ? '127.0.0.1' : (location.hostname || '127.0.0.1');
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  let socket;
  try {
    socket = new WebSocket(`${proto}://${host}:${location.port || '3000'}/ws`);
  } catch {
    scheduleReconnect();
    return;
  }
  ws = socket;
  socket.addEventListener('open', () => {
    if (socket !== ws) return;
    retry = 0;
    setStatus('live');
  });
  socket.addEventListener('message', (event) => {
    if (socket !== ws) return;
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    if (msg.type === 'init') onInit(msg);
    else if (msg.type === 'tool-event' && msg.event) onToolEvent(msg.event, msg.guild);
    else if (msg.type === 'owl-event') {
      // Show owl banner briefly
      showOwlBanner(msg.message || 'The owl has taken flight');
      // Auto-hide after 8 seconds
      setTimeout(() => {
        hideOwlBanner();
      }, 8000);
    } else if (msg.type === 'achievement-unlocked') {
      showAchievementBanner(msg.achievement);
    } else if (msg.type === 'weather-update') {
      updateWeatherDisplay(msg.weather);
    } else if (msg.type === 'hall-decay') {
      onHallDecay(msg);
    } else if (msg.type === 'opencode-event') {
      onOpenCodeEvent(msg);
    }
  });
  socket.addEventListener('close', () => {
    if (socket !== ws) return;
    scheduleReconnect();
  });
  socket.addEventListener('error', () => {
    try { socket.close(); } catch { /* ignore */ }
  });
}

// ---------------------------------------------------------------------------
// Journal modal + UI wiring
// ---------------------------------------------------------------------------

function updateAmbienceButton() {
  const btn = document.getElementById('ambience-btn');
  if (!btn) return;
  btn.textContent = ambience.on ? '♪ Ambience on' : '♪ Ambience off';
  btn.classList.toggle('active', ambience.on);
}

function closeJournal() {
  const modal = document.getElementById('journal-modal');
  if (modal) modal.classList.add('hidden');
}

let archiveDate = new Date();

function archiveDateKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function renderJournal(data, body, sub, tomeData) {
  const total = Number(data.total) || 0;
  if (sub) sub.textContent = data.date || '';
  
  // Update navigation buttons state
  const prevBtn = document.getElementById('archive-prev');
  const nextBtn = document.getElementById('archive-next');
  const todayBtn = document.getElementById('archive-today');
  const isToday = data.dateKey === archiveDateKey(new Date());
  
  if (prevBtn) prevBtn.disabled = false;
  if (nextBtn) nextBtn.disabled = isToday;
  if (todayBtn) todayBtn.disabled = isToday;
  
  if (!total) {
    body.innerHTML = '<p class="journal-loading">No deeds recorded for this day. The journal is empty.</p>';
    return;
  }
  
  const sessions = Array.isArray(data.sessions) ? data.sessions : [];
  const tools = (data.tools || []).slice(0, 5).map((t) => `${esc(t.name)} ×${t.count}`).join(', ');
  const stations = (data.stations || []).map((s) => `${esc(s.label)} (${s.count})`).join(' · ');
  const xpEarned = data.xpEarned || total * 10;
  const summary = `The journal records <b>${total}</b> deed${total === 1 ? '' : 's'} (+${xpEarned} XP) told by <b>${sessions.length}</b> adventurer${sessions.length === 1 ? '' : 's'}, between ${esc(formatClock(data.firstTs))} and ${esc(formatClock(data.lastTs))}.`;
  
  // Stats section
  const statsHtml = renderArchiveStats(data);
  
  // Tome of Days heatmap section
  const tomeHtml = tomeData ? renderTomeHeatmap(tomeData) : '';
  
  const rows = (data.events || []).slice().reverse().map((ev) =>
    `<div class="journal-row"><span class="jt">${esc(formatClock(ev.ts))}</span>` +
    `<span class="jdot" style="background:${esc(ev.stationColor || '#94a3b8')}"></span>` +
    `<span class="js">${esc(shortSession(ev.sessionID))}</span>` +
    `<span class="jn">${esc(ev.tool)}</span>` +
    `<span class="jxp">+10 XP</span></div>`).join('');
  
  body.innerHTML =
    `<p class="journal-summary">${summary}</p>` +
    statsHtml +
    tomeHtml +
    `<p class="journal-line"><b>Most-used tools:</b> ${tools || '—'}</p>` +
    `<p class="journal-line"><b>Stations visited:</b> ${stations || '—'}</p>` +
    `<div class="journal-timeline">${rows}</div>`;
}

function renderArchiveStats(data) {
  const tools = data.tools || [];
  const stations = data.stations || [];
  const hourCounts = data.hourCounts || [];
  
  if (!tools.length && !stations.length) return '';
  
  let html = '<div class="archive-stats">';
  
  // Tools bar chart
  if (tools.length > 0) {
    const maxToolCount = Math.max(...tools.map(t => t.count));
    html += '<div class="stats-section"><h4>Top Tools</h4><div class="stats-bars">';
    for (const tool of tools.slice(0, 6)) {
      const pct = (tool.count / maxToolCount) * 100;
      html += `<div class="stat-bar"><span class="bar-label">${esc(tool.name)}</span><div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div><span class="bar-count">${tool.count}</span></div>`;
    }
    html += '</div></div>';
  }
  
  // Stations bar chart
  if (stations.length > 0) {
    const maxStationCount = Math.max(...stations.map(s => s.count));
    html += '<div class="stats-section"><h4>Stations Visited</h4><div class="stats-bars">';
    for (const station of stations.slice(0, 5)) {
      const pct = (station.count / maxStationCount) * 100;
      html += `<div class="stat-bar"><span class="bar-label">${esc(station.label)}</span><div class="bar-track"><div class="bar-fill station" style="width:${pct}%"></div></div><span class="bar-count">${station.count}</span></div>`;
    }
    html += '</div></div>';
  }
  
  // Hourly activity (simple sparkline-style)
  if (hourCounts.length === 24 && hourCounts.some(h => h > 0)) {
    const maxHour = Math.max(...hourCounts);
    html += '<div class="stats-section"><h4>Activity by Hour</h4><div class="hour-chart">';
    for (let h = 0; h < 24; h++) {
      const count = hourCounts[h];
      const height = maxHour > 0 ? (count / maxHour) * 100 : 0;
      const title = `${h}:00 — ${count} deeds`;
      html += `<div class="hour-bar" style="height:${height}%" title="${title}"></div>`;
    }
    html += '</div><div class="hour-labels"><span>0</span><span>6</span><span>12</span><span>18</span><span>23</span></div></div>';
  }
  
  html += '</div>';
  return html;
}

function renderTomeHeatmap(tomeData) {
  if (!tomeData || !tomeData.heatmap) return '';
  
  const heatmap = tomeData.heatmap;
  const maxCount = Math.max(...heatmap, 1);
  
  // Build 7 rows (days of week) x N columns (weeks)
  // Heatmap is flat array, we need to reshape it
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const weeks = Math.ceil(heatmap.length / 7);
  
  let html = '<div class="tome-section"><h4>Tome of Days</h4><div class="tome-grid">';
  
  // Add day labels
  html += '<div class="tome-day-labels">';
  for (let i = 0; i < 7; i++) {
    html += `<div class="tome-day-label">${days[i]}</div>`;
  }
  html += '</div>';
  
  // Add grid cells
  html += '<div class="tome-cells">';
  for (let i = 0; i < heatmap.length; i++) {
    const count = heatmap[i];
    const intensity = count / maxCount;
    const dayIndex = i % 7;
    const weekIndex = Math.floor(i / 7);
    
    let bgColor = 'rgba(255,255,255,0.05)';
    if (intensity > 0) {
      // Gold gradient based on activity
      const alpha = 0.2 + intensity * 0.8;
      bgColor = `rgba(242, 193, 78, ${alpha})`;
    }
    
    const title = `${count} deeds`;
    html += `<div class="tome-cell" style="background:${bgColor}" title="${title}"></div>`;
  }
  html += '</div>';
  
  html += '</div><div class="tome-footer">';
  html += `<span class="tome-total">${tomeData.totalEvents || 0} total events</span>`;
  html += `<span class="tome-days">${tomeData.totalDays || 0} active days</span>`;
  html += '</div></div>';
  
  return html;
}

async function openJournal(date) {
  const modal = document.getElementById('journal-modal');
  const body = document.getElementById('journal-body');
  const sub = document.getElementById('journal-date');
  if (!modal || !body) return;
  
  archiveDate = date ? new Date(date) : new Date();
  modal.classList.remove('hidden');
  body.innerHTML = '<p class="journal-loading">Loading the journal…</p>';
  
  try {
    // Fetch both archive data and tome data in parallel
    const dateKey = archiveDateKey(archiveDate);
    const [archiveRes, tomeRes] = await Promise.all([
      fetch(`/api/archive?date=${dateKey}`),
      fetch('/api/tome')
    ]);
    
    if (!archiveRes.ok) throw new Error(`HTTP ${archiveRes.status}`);
    const archiveData = await archiveRes.json();
    const tomeData = tomeRes.ok ? await tomeRes.json() : null;
    
    renderJournal(archiveData, body, sub, tomeData);
  } catch (err) {
    body.innerHTML = `<p class="journal-loading">Could not read the journal (${esc(err.message)}).</p>`;
  }
}

function navigateArchive(days) {
  archiveDate.setDate(archiveDate.getDate() + days);
  openJournal(archiveDate);
}

function goToToday() {
  openJournal(new Date());
}

function setupUI() {
  document.getElementById('hide-log')?.addEventListener('click', () => appEl.classList.add('log-hidden'));
  document.getElementById('show-log')?.addEventListener('click', () => appEl.classList.remove('log-hidden'));
  window.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'l' || event.key === 'L') appEl.classList.toggle('log-hidden');
    if (event.key === 'Escape') closeJournal();
  });
  document.getElementById('ambience-btn')?.addEventListener('click', () => {
    ambience.toggle();
    updateAmbienceButton();
  });
  document.getElementById('journal-btn')?.addEventListener('click', () => openJournal(new Date()));
  document.getElementById('journal-close')?.addEventListener('click', closeJournal);
  document.getElementById('journal-modal')?.addEventListener('click', (event) => {
    if (event.target && event.target.id === 'journal-modal') closeJournal();
  });
  
  // Archive navigation buttons
  document.getElementById('archive-prev')?.addEventListener('click', () => navigateArchive(-1));
  document.getElementById('archive-next')?.addEventListener('click', () => navigateArchive(1));
  document.getElementById('archive-today')?.addEventListener('click', goToToday);

  // --- Legibility: canvas mouse tracking for hover tooltips and row highlights ---
  const canvas = document.getElementById('room');
  const canvasTip = document.getElementById('canvas-tip');
  
  // Enhance tooltip accessibility
  canvasTip.setAttribute('role', 'tooltip');
  canvasTip.setAttribute('aria-hidden', 'true');
  canvasTip.setAttribute('aria-live', 'polite');
  canvasTip.setAttribute('aria-atomic', 'true');
  canvasTip.setAttribute('aria-label', 'Agent or station information');

  // Mouse state tracking
  let mouse = { x: -1, y: -1, over: null }; // over: {kind:'agent'|'station', id}

  // Helper functions for hit testing
  function hitTest(mx, my) {
    if (!layout) return null;
    // Agents first (frontmost = larger y first)
    const sortedAgents = Array.from(agents.values()).sort((a, b) => b.y - a.y);
    for (const a of sortedAgents) {
      const dx = mx - a.x, dy = my - (a.y - 25 * layout.cs);
      if (dx * dx + dy * dy < (30 * layout.cs) ** 2) {
        return { kind: 'agent', id: a.sessionID };
      }
    }
    // Stations
    for (const [id, st] of Object.entries(layout.stations)) {
      const dx = mx - st.x, dy = my - (st.y - 25 * layout.cs);
      if (dx * dx + dy * dy < (70 * layout.cs) ** 2) {
        return { kind: 'station', id };
      }
    }
    return null;
  }

  // Tooltip rendering
  function hideCanvasTip() {
    if (!canvasTip) return;
    canvasTip.classList.add('hidden');
    canvasTip.setAttribute('aria-hidden', 'true');
  }

  function renderCanvasTip(over) {
    if (!canvasTip) return;
    if (!over) {
      hideCanvasTip();
      return;
    }
    let html = '';
    let aria = '';
    if (over.kind === 'agent') {
      const a = agents.get(over.id);
      if (!a) {
        hideCanvasTip();
        return;
      }
      const sid = String(a.sessionID || 'local').replace(/^ses[_-]?/i, '');
      const who = `${ARCHETYPE_NAMES[a.classId || 0] || 'Adventurer'} · …${sid.slice(-4)}`;
      aria = `Agent ${sid.slice(-4)} — ${a.state === 'work' ? (a.tool || 'at work') : (a.state || 'idle')}`;
      let what;
      if (a.state === 'work' && a.station) {
        const meta = STATION_META[a.station];
        what = `Working at <b style="color:${meta.color}">${meta.label}</b> — <code>${a.tool || 'a deed'}</code>`;
      } else if (a.state === 'walk' && a.targetStation) {
        const meta = STATION_META[a.targetStation];
        what = `Heading to <b>${meta?.label || 'a station'}</b>${a.tool ? ` — <code>${a.tool}</code>` : ''}`;
      } else if (a.state === 'stroll') {
        what = 'Strolling to the lounge for a break';
      } else {
        what = a.lastEventAt ? `Dozing — last deed: <code>${a.tool || 'unknown'}</code>` : 'Dozing — awaiting their first deed';
      }
      html = `<div class="tip-who">${who}</div><div class="tip-what">${what}</div><div class="tip-hint">click to find their deeds in the log</div>`;
    } else {
      const meta = STATION_META[over.id];
      if (!meta) {
        hideCanvasTip();
        return;
      }
      aria = `Station ${meta.label}`;
      let working = 0, heading = 0;
      for (const a of agents.values()) {
        if (a.state === 'work' && a.station === over.id) working++;
        else if (a.state === 'walk' && a.targetStation === over.id) heading++;
      }
      const people = working + heading
        ? `${working} at work${heading ? ` · ${heading} heading over` : ''}`
        : 'quiet — awaiting deeds';
      // Enhanced station tooltip with tool count badge
      const stationTools = stationDefs.find(s => s.id === over.id);
      const toolCount = stationTools?.patterns?.length || 0;
      let toolsDisplay = stationTools?.patterns?.slice(0, 3).join(', ') || 'tools';
      if (toolCount > 3) toolsDisplay += ` <span class="tool-count">+${toolCount - 3} more</span>`;
      html = `
        <div class="tip-who" style="color:${meta.color}">${meta.label}</div>
        <div class="tip-tools">
          <div class="tools-list">${toolsDisplay}</div>
          <div class="tool-count-badge ${people.includes('heading over') ? 'active' : ''}">${people}</div>
        </div>
        <div class="tip-hint">click to pulse the station</div>
      `;
    }
    // Update content only if changed
    if (canvasTip._html !== html) {
      canvasTip.innerHTML = html;
      canvasTip._html = html;
    }
    // Show the tooltip (toggle the CSS class; the element starts hidden)
    canvasTip.classList.remove('hidden');
    canvasTip.setAttribute('aria-hidden', 'false');
    canvasTip.setAttribute('aria-label', aria || 'Agent or station information');
    // Position relative to the room (the tooltip lives inside #room-wrap)
    let left = mouse.x + 16;
    let top = mouse.y + 18;
    const tw = canvasTip.offsetWidth;
    const th = canvasTip.offsetHeight;
    const maxW = layout?.w || canvas.clientWidth || window.innerWidth;
    const maxH = layout?.h || canvas.clientHeight || window.innerHeight;
    if (left + tw > maxW - 8) left = mouse.x - tw - 14;
    if (top + th > maxH - 8) top = mouse.y - th - 12;
    canvasTip.style.left = `${Math.max(8, left)}px`;
    canvasTip.style.top = `${Math.max(8, top)}px`;
  }

  // --- Enhanced mouse tracking for better tooltip positioning ---
  canvas.addEventListener('mousemove', (e) => {
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    mouse.x = mx;
    mouse.y = my;
    mouse.over = hitTest(mx, my);
    // Update hovered flags for all agents based on current mouse.over
    for (const a of agents.values()) {
      a.hovered = (mouse.over?.kind === 'agent' && mouse.over.id === a.sessionID);
    }
    renderCanvasTip(mouse.over);
  });

  // Touch support for mobile devices
  canvas.addEventListener('touchstart', (e) => {
    if (!e.touches || e.touches.length === 0) return;
    const touch = e.touches[0];
    const rect = canvas.getBoundingClientRect();
    const mx = touch.clientX - rect.left;
    const my = touch.clientY - rect.top;
    const over = hitTest(mx, my);
    if (over?.kind === 'agent') {
      // For touch devices, click behavior instead of hover
      const sid = over.id;
      const row = logListEl.querySelector(`[data-session="${CSS.escape(sid)}"]`);
      if (row) {
        row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        row.classList.add('flash');
        const agent = agents.get(sid);
        if (agent) agent.highlightUntil = performance.now() + 2500;
      }
    }
  });

  canvas.addEventListener('mouseleave', () => {
    mouse.x = -1; mouse.y = -1; mouse.over = null;
    for (const a of agents.values()) a.hovered = false;
    hideCanvasTip();
  });

  // --- Keyboard navigation support for accessibility ---
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && canvasTip && !canvasTip.classList.contains('hidden')) {
      hideCanvasTip();
      mouse.over = null;
      for (const a of agents.values()) a.hovered = false;
    }
  });

  canvas.addEventListener('click', () => {
    if (!mouse.over) return;
    if (mouse.over.kind === 'agent') {
      // Flash the log rows for this sessionID (scroll into view)
      const sid = mouse.over.id;
      const rows = logListEl.querySelectorAll(`[data-session="${CSS.escape(sid)}"]`);
      const row = rows && rows[0];
      if (row) {
        row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        row.classList.remove('flash');
        requestAnimationFrame(() => row.classList.add('flash'));
        // Also give the agent a brief highlight ring
        const agent = agents.get(sid);
        if (agent) agent.highlightUntil = performance.now() + 2500;
      }
    } else if (mouse.over.kind === 'station') {
      // Pulse the station glow
      const st = layout.stations[mouse.over.id];
      if (st) {
        stationActive[mouse.over.id] = performance.now();
        const meta = STATION_META[mouse.over.id];
        if (meta) {
          const { x, y } = st;
          burstAt(sparks, x, y, meta.color, 10, layout);
        }
      }
    }
  });

  // Log panel: mouseover/mouseout for agent row hover
  let rowHoverSession = null;
  logListEl.addEventListener('mouseover', (e) => {
    const row = e.target.closest('.log-row');
    const sid = row?.dataset.session || null;
    if (sid === rowHoverSession) return;
    rowHoverSession = sid;
    for (const a of agents.values()) a.rowHover = (a.sessionID === sid);
    if (row) row.classList.add('hover');
  });

  logListEl.addEventListener('mouseleave', (e) => {
    if (!rowHoverSession) return;
    rowHoverSession = null;
    for (const a of agents.values()) a.rowHover = false;
    const active = e.relatedTarget && logListEl.contains(e.relatedTarget);
    if (!active) {
      const activeRow = logListEl.querySelector('.log-row.hover');
      if (activeRow) activeRow.classList.remove('hover');
    }
  });

  // Setup log row interactivity (collapsing, detail toggle, agent summon)
  setupLogRowInteractivity();

  // Update log hint header
  updateLogHint();

  // --- Owl Post banner ---
  const owlBanner = document.createElement('div');
  owlBanner.id = 'owl-banner';
  owlBanner.style.position = 'fixed';
  owlBanner.style.top = '20px';
  owlBanner.style.left = '50%';
  owlBanner.style.transform = 'translateX(-50%)';
  owlBanner.style.background = '#2c3e50';
  owlBanner.style.color = '#ecf0f1';
  owlBanner.style.padding = '8px 16px';
  owlBanner.style.borderRadius = '4px';
  owlBanner.style.fontSize = '14px';
  owlBanner.style.zIndex = '100';
  owlBanner.style.pointerEvents = 'none';
  owlBanner.style.opacity = '0';
  owlBanner.style.transition = 'opacity 0.3s';
  document.body.appendChild(owlBanner);

  function showOwlBanner(message) {
    owlBanner.textContent = message;
    owlBanner.style.opacity = '1';
  }

  function hideOwlBanner() {
    owlBanner.style.opacity = '0';
  }

  // --- Achievement unlock banner ---
  const achievementBanner = document.createElement('div');
  achievementBanner.id = 'achievement-banner';
  achievementBanner.style.position = 'fixed';
  achievementBanner.style.top = '70px';
  achievementBanner.style.left = '50%';
  achievementBanner.style.transform = 'translateX(-50%)';
  achievementBanner.style.background = 'linear-gradient(135deg, #f2c14e 0%, #d4a03c 100%)';
  achievementBanner.style.color = '#1a1a1a';
  achievementBanner.style.padding = '12px 20px';
  achievementBanner.style.borderRadius = '6px';
  achievementBanner.style.fontSize = '14px';
  achievementBanner.style.fontWeight = '600';
  achievementBanner.style.zIndex = '101';
  achievementBanner.style.pointerEvents = 'none';
  achievementBanner.style.opacity = '0';
  achievementBanner.style.transition = 'opacity 0.4s ease-in-out';
  achievementBanner.style.boxShadow = '0 4px 12px rgba(242, 193, 78, 0.4)';
  document.body.appendChild(achievementBanner);

  function showAchievementBanner(achievementName) {
    achievementBanner.innerHTML = `🏆 Achievement Unlocked: ${achievementName}`;
    achievementBanner.style.opacity = '1';
    setTimeout(() => {
      achievementBanner.style.opacity = '0';
    }, 5000);
  }

  // --- Weather display ---
  const weatherDisplay = document.createElement('div');
  weatherDisplay.id = 'weather-display';
  weatherDisplay.style.position = 'fixed';
  weatherDisplay.style.top = '20px';
  weatherDisplay.style.right = '20px';
  weatherDisplay.style.background = 'rgba(26, 26, 26, 0.85)';
  weatherDisplay.style.color = '#ecf0f1';
  weatherDisplay.style.padding = '8px 12px';
  weatherDisplay.style.borderRadius = '4px';
  weatherDisplay.style.fontSize = '12px';
  weatherDisplay.style.zIndex = '99';
  weatherDisplay.style.pointerEvents = 'none';
  weatherDisplay.style.opacity = '0';
  weatherDisplay.style.transition = 'opacity 0.3s';
  document.body.appendChild(weatherDisplay);

  function updateWeatherDisplay(weather) {
    if (!weather || weather.temperature === null) {
      weatherDisplay.style.opacity = '0';
      return;
    }
    
    // Store weather state for canvas effects
    currentWeather = weather;
    
    const temp = Math.round(weather.temperature);
    const condition = weather.condition;
    const precip = weather.precipitation || 0;
    
    let icon = '☀️';
    let desc = 'Clear';
    
    if (condition !== null) {
      if (condition <= 3) { icon = '☀️'; desc = 'Clear'; }
      else if (condition <= 48) { icon = '☁️'; desc = 'Cloudy'; }
      else if (condition <= 67) { icon = '🌧️'; desc = 'Rain'; }
      else if (condition <= 77) { icon = '❄️'; desc = 'Snow'; }
      else if (condition <= 82) { icon = '🌧️'; desc = 'Rain showers'; }
      else { icon = '⛈️'; desc = 'Thunderstorm'; }
    }
    
    weatherDisplay.innerHTML = `${icon} ${temp}°C ${precip > 0 ? `· ${precip.toFixed(1)}mm` : ''}`;
    weatherDisplay.style.opacity = '1';
  }

  // --- Chronicle Replay UI ---
  const replayContainer = document.createElement('div');
  replayContainer.id = 'replay-container';
  replayContainer.style.position = 'fixed';
  replayContainer.style.top = '100px';
  replayContainer.style.left = '20px';
  replayContainer.style.zIndex = '100';
  replayContainer.style.display = 'none';
  replayContainer.innerHTML = `
    <div style="background: #2c3e50; color: #ecf0f1; padding: 12px 16px; border-radius: 6px; font-size: 13px; min-width: 200px;">
      <div style="font-size: 11px; opacity: 0.7; margin-bottom: 6px;">Chronicle Replay</div>
      <input type="date" id="replay-date" style="width: 100%; margin: 6px 0; padding: 4px; background: #34495e; color: #ecf0f1; border: none; border-radius: 4px;">
      <div style="display: flex; justify-content: space-between; margin: 6px 0;">
        <button id="replay-prev" style="flex: 1; margin-right: 4px; padding: 4px; background: #34495e; color: #ecf0f1; border: none; border-radius: 4px; cursor: pointer;">Prev</button>
        <button id="replay-next" style="flex: 1; margin-left: 4px; padding: 4px; background: #34495e; color: #ecf0f1; border: none; border-radius: 4px; cursor: pointer;">Next</button>
      </div>
      <button id="replay-start" style="width: 100%; padding: 6px; margin: 6px 0; background: #27ae60; color: #fff; border: none; border-radius: 4px; cursor: pointer;">Start Replay</button>
      <button id="replay-stop" style="width: 100%; padding: 6px; background: #e74c3c; color: #fff; border: none; border-radius: 4px; cursor: pointer; display: none;">Stop</button>
      <div id="replay-status" style="font-size: 11px; opacity: 0.7; margin-top: 6px;">Ready</div>
    </div>
  `;
  document.body.appendChild(replayContainer);

  const replayDateInput = document.getElementById('replay-date');
  const replayPrevBtn = document.getElementById('replay-prev');
  const replayNextBtn = document.getElementById('replay-next');
  const replayStartBtn = document.getElementById('replay-start');
  const replayStopBtn = document.getElementById('replay-stop');
  const replayStatus = document.getElementById('replay-status');

  function updateReplayStatus(msg) {
    replayStatus.textContent = msg;
  }

  // --- Chronicle Replay Engine ---

  function loadReplayEvents(date) {
    fetch(`/api/archive?date=${date.toISOString().split('T')[0]}`)
      .then((res) => {
        if (!res.ok) throw new Error('Network error');
        return res.json();
      })
      .then((data) => {
        if (!data.ok) throw new Error(data.error || 'No data');
        const dayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
        const dayEnd = dayStart + 86400000;
        replayEvents = (data.events || [])
          .filter(ev => ev && ev.ts >= dayStart && ev.ts < dayEnd)
          .sort((a, b) => (a.ts || 0) - (b.ts || 0));
        replayIndex = 0;
        updateReplayStatus(`${replayEvents.length} events loaded for ${date.toLocaleDateString()}`);
        replayStartBtn.disabled = false;
        replayStopBtn.style.display = 'none';
      })
      .catch((e) => {
        console.error('[workshop] replay load error:', e);
        updateReplayStatus('Error loading archive data');
        replayStartBtn.disabled = false;
        replayStopBtn.style.display = 'none';
      });
  }

  function replayNextFrame() {
    if (!replayActive || replayIndex >= replayEvents.length) {
      replayActive = false;
      replayStartBtn.disabled = false;
      replayStopBtn.style.display = 'none';
      updateReplayStatus('Complete');
      return;
    }

    const ev = replayEvents[replayIndex];
    if (!ev || !ev.tool) {
      replayIndex++;
      replayNextFrame();
      return;
    }

    const msg = JSON.stringify({
      type: 'tool-event',
      event: ev,
      guild: { xp: 0, deeds: 0, level: 1, title: 'Novice', into: 0, need: 10 }
    });

    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(msg);
    }

    replayIndex++;
    const percent = Math.round((replayIndex / replayEvents.length) * 100);
    updateReplayStatus(`Replaying ${ev.tool} (${percent}%)`);

    replayTimeout = setTimeout(replayNextFrame, 10);
  }

  function startReplay(date) {
    replayActive = true;
    replayDate = date;
    replayIndex = 0;
    replayEvents = [];
    replayStartBtn.disabled = true;
    replayStopBtn.style.display = 'inline-block';
    updateReplayStatus('Starting...');
    replayNextFrame();
  }

  function stopReplay() {
    replayActive = false;
    if (replayTimeout) {
      clearTimeout(replayTimeout);
      replayTimeout = null;
    }
    replayIndex = 0;
    replayEvents = [];
    replayStartBtn.disabled = false;
    replayStopBtn.style.display = 'none';
    updateReplayStatus('Stopped');
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        type: 'tool-event',
        event: { tool: 'replay-stop', sessionID: 'local', ts: Date.now() },
        guild: { xp: 0, deeds: 0, level: 1, title: 'Novice', into: 0, need: 10 }
      }));
    }
  }

  // Wire up controls
  replayPrevBtn.onclick = () => {
    const date = new Date(replayDateInput.value);
    const prev = new Date(date);
    prev.setDate(prev.getDate() - 1);
    loadReplayEvents(prev);
  };

  replayNextBtn.onclick = () => {
    const date = new Date(replayDateInput.value);
    const next = new Date(date);
    next.setDate(next.getDate() + 1);
    loadReplayEvents(next);
  };

  replayStartBtn.onclick = () => {
    const date = new Date(replayDateInput.value);
    if (isNaN(date)) return;
    startReplay(date);
  };

  replayStopBtn.onclick = stopReplay;

  // Initialize: show today's date and load events
  const today = new Date();
  replayDateInput.value = today.toISOString().split('T')[0];
  loadReplayEvents(today);

  // --- Owl Post: draw owl on canvas ---
  let owlPhase = 0;
  let owlTs = 0;

  function drawOwl() {
    if (!layout) return;
    const s = layout.cs;
    const w = layout.w;
    const h = layout.h;
    const groundY = layout.groundY;

    ctx.save();
    ctx.translate(w * 0.15, groundY * 0.4);
    ctx.fillStyle = '#7f8c8d';
    // Owl body
    ctx.beginPath();
    ctx.ellipse(0, 0, s * 1.8, s * 1.2, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#6c7a89';
    ctx.lineWidth = s * 0.15;
    ctx.stroke();
    // Owl eyes
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.ellipse(-s * 0.4, -s * 0.15, s * 0.2, s * 0.25, 0, 0, TAU);
    ctx.ellipse(s * 0.4, -s * 0.15, s * 0.2, s * 0.25, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#333';
    ctx.beginPath();
    ctx.ellipse(-s * 0.4, -s * 0.15, s * 0.1, s * 0.15, 0, 0, TAU);
    ctx.ellipse(s * 0.4, -s * 0.15, s * 0.1, s * 0.15, 0, 0, TAU);
    ctx.fill();
    // Owl beak
    ctx.fillStyle = '#e67e22';
    ctx.beginPath();
    ctx.arc(0, s * 0.3, s * 0.15, 0, TAU);
    ctx.fill();
    // Owl wings (simple curves)
    ctx.strokeStyle = '#6c7a89';
    ctx.lineWidth = s * 0.1;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.curveTo(s * 2.5, -s * 1.5, s * 4, s * 0.5);
    ctx.stroke();
    ctx.restore();
  }
}

/* ==========================================================================
   Command Post — OpenCode Session Integration
   ========================================================================== */

const cp = {
  panel: null,
  sessions: [],
  selectedSessionId: null,
  messages: [],
  polling: null,
  models: [],
};

function cpInit() {
  cp.panel = document.getElementById('command-panel');
  if (!cp.panel) return;

  // Collapse/expand
  document.getElementById('cp-collapse-btn')?.addEventListener('click', () => {
    cp.panel.classList.add('is-collapsed');
  });
  document.getElementById('cp-expand-trigger')?.addEventListener('click', () => {
    cp.panel.classList.remove('is-collapsed');
  });

  // Input form
  const form = document.getElementById('cp-input-form');
  const input = document.getElementById('cp-prompt-input');
  const sendBtn = document.getElementById('cp-send-btn');
  const interruptBtn = document.getElementById('cp-interrupt-btn');

  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input?.value?.trim();
    if (!text || !cp.selectedSessionId) return;
    cpSendPrompt(text);
    if (input) input.value = '';
  });

  // Auto-resize textarea
  input?.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 120) + 'px';
  });

  // Enter to send (Shift+Enter for newline)
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      form?.dispatchEvent(new Event('submit'));
    }
  });

  // Interrupt
  interruptBtn?.addEventListener('click', () => {
    if (cp.selectedSessionId) cpInterrupt();
  });

  // New session
  document.getElementById('cp-new-session-btn')?.addEventListener('click', () => {
    cpCreateSession();
  });

  // Load initial data
  cpLoadSessions();
  cpLoadModels();
}

async function cpLoadSessions() {
  try {
    const res = await fetch('/api/sessions');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    cp.sessions = data.data || data || [];
    cpRenderSessions();
  } catch (err) {
    console.error('[CommandPost] Failed to load sessions:', err);
    const emptyEl = document.getElementById('cp-sessions-empty');
    if (emptyEl) {
      emptyEl.querySelector('.cp-empty-text').textContent = 'Failed to load sessions';
    }
  }
}

function cpRenderSessions() {
  const list = document.getElementById('cp-session-list');
  if (!list) return;

  // Group by project
  const groups = {};
  for (const s of cp.sessions) {
    const proj = s.projectID || 'Unknown';
    if (!groups[proj]) groups[proj] = [];
    groups[proj].push(s);
  }

  let html = '';
  for (const [proj, sessions] of Object.entries(groups)) {
    html += `<div class="cp-project-group">`;
    html += `<div class="cp-group-header">${proj.replace(/[^a-zA-Z0-9\s-]/g, '').substring(0, 30)}</div>`;
    for (const s of sessions) {
      const isSelected = s.id === cp.selectedSessionId;
      const isBusy = s.time?.busy && s.time?.idle && s.time.busy > s.time.idle;
      const modelId = s.model?.id?.split('/').pop() || 'unknown';
      const title = s.title || 'Untitled Session';

      html += `
        <button type="button" class="cp-session-card ${isSelected ? 'is-selected' : ''}" 
                data-session-id="${s.id}" aria-current="${isSelected}">
          <div class="cp-session-top">
            <span class="cp-status-dot ${isBusy ? 'is-busy' : 'is-idle'}" title="${isBusy ? 'Busy' : 'Idle'}">
              ${isBusy ? '●' : '○'}
            </span>
            <span class="cp-session-title">${title}</span>
          </div>
          <div class="cp-session-meta">
            <span class="cp-session-project">${proj}</span>
            <span class="cp-model-badge">${modelId}</span>
          </div>
        </button>`;
    }
    html += `</div>`;
  }

  list.innerHTML = html || '<div class="cp-empty-state"><p class="cp-empty-text">No sessions found</p></div>';

  // Attach click handlers
  list.querySelectorAll('.cp-session-card').forEach(card => {
    card.addEventListener('click', () => {
      cpSelectSession(card.dataset.sessionId);
    });
  });
}

async function cpSelectSession(sessionId) {
  cp.selectedSessionId = sessionId;
  cpRenderSessions();

  // Show conversation zone, hide empty state
  const emptyState = document.getElementById('cp-empty-state');
  const thread = document.getElementById('cp-message-thread');
  if (emptyState) emptyState.classList.add('hidden');
  if (thread) thread.classList.remove('hidden');

  // Highlight the corresponding agent on canvas
  cpHighlightAgent(sessionId);

  // Load messages
  await cpLoadMessages(sessionId);

  // Start polling for updates
  if (cp.polling) clearInterval(cp.polling);
  cp.polling = setInterval(() => cpLoadMessages(sessionId, true), 3000);
}

function cpHighlightAgent(sessionId) {
  // Clear all highlights first
  for (const a of agents.values()) {
    a.highlighted = false;
  }
  // Highlight the selected session's agent
  const agent = agents.get(sessionId);
  if (agent) {
    agent.highlighted = true;
  }
}

function onOpenCodeEvent(msg) {
  // Handle OpenCode session events
  const { eventType, data } = msg;

  // Session started/stopped — refresh session list
  if (eventType === 'session.idle' || eventType === 'session.busy' || eventType === 'session.updated') {
    const sessionId = data?.sessionID || data?.id;
    if (sessionId && sessionId === cp.selectedSessionId) {
      // Refresh messages for the selected session
      cpLoadMessages(sessionId, true);
    }
    // Refresh session list to update busy/idle status
    cpLoadSessions();
  }

  // Message added — if it's for the selected session, refresh
  if (eventType === 'message.updated' || eventType === 'message.completed') {
    const sessionId = data?.sessionID;
    if (sessionId && sessionId === cp.selectedSessionId) {
      cpLoadMessages(sessionId, true);
    }
  }
}

async function cpLoadMessages(sessionId, silent = false) {
  try {
    const res = await fetch(`/api/sessions/${sessionId}/messages`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    cp.messages = data.data || data || [];
    if (!silent) cpRenderMessages();
  } catch (err) {
    console.error('[CommandPost] Failed to load messages:', err);
  }
}

function cpRenderMessages() {
  const thread = document.getElementById('cp-message-thread');
  if (!thread) return;

  let html = '';
  for (const msg of cp.messages) {
    if (msg.type === 'user') {
      const text = msg.payload?.text || '';
      const time = msg.time?.created ? new Date(msg.time.created).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
      html += `
        <article class="cp-message is-user">
          <div class="cp-bubble">${text}</div>
          <time class="cp-timestamp">${time}</time>
        </article>`;
    } else if (msg.type === 'assistant') {
      const content = msg.content || [];
      let bubbleContent = '';
      const toolChips = [];

      for (const part of content) {
        if (part.type === 'text') {
          bubbleContent += `<p>${part.text}</p>`;
        } else if (part.type === 'tool-call' || part.type === 'tool_use') {
          const toolName = part.tool || part.name || 'tool';
          toolChips.push(`<button type="button" class="cp-tool-chip"><span>🔧</span><span>${toolName}</span></button>`);
        }
      }

      if (toolChips.length > 0) {
        bubbleContent += `<div class="cp-tool-chips">${toolChips.join('')}</div>`;
      }

      const time = msg.time?.created ? new Date(msg.time.created).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
      html += `
        <article class="cp-message is-agent">
          <div class="cp-bubble">${bubbleContent || '<em>No response</em>'}</div>
          <time class="cp-timestamp">${time}</time>
        </article>`;
    }
  }

  thread.innerHTML = html;
  thread.scrollTop = thread.scrollHeight;
}

async function cpSendPrompt(text) {
  if (!cp.selectedSessionId) return;

  // Optimistically add user message
  cp.messages.push({
    type: 'user',
    payload: { text },
    time: { created: Date.now() },
  });
  cpRenderMessages();

  // Show busy state
  cpSetStatus('busy', 'Working…');
  const interruptBtn = document.getElementById('cp-interrupt-btn');
  if (interruptBtn) interruptBtn.classList.remove('hidden');

  try {
    const res = await fetch(`/api/sessions/${cp.selectedSessionId}/prompt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    // Response will come via polling
  } catch (err) {
    console.error('[CommandPost] Failed to send prompt:', err);
    cpSetStatus('idle', 'Error sending');
  }
}

async function cpInterrupt() {
  if (!cp.selectedSessionId) return;
  try {
    await fetch(`/api/sessions/${cp.selectedSessionId}/interrupt`, { method: 'POST' });
    cpSetStatus('idle', 'Idle');
    const interruptBtn = document.getElementById('cp-interrupt-btn');
    if (interruptBtn) interruptBtn.classList.add('hidden');
  } catch (err) {
    console.error('[CommandPost] Failed to interrupt:', err);
  }
}

function cpSetStatus(state, label) {
  const statusEl = document.getElementById('cp-connection-status');
  if (!statusEl) return;
  const dot = statusEl.querySelector('.cp-status-dot');
  const text = statusEl.querySelector('.cp-status-label');
  if (dot) {
    dot.className = `cp-status-dot ${state === 'busy' ? 'is-busy' : 'is-idle'}`;
    dot.textContent = state === 'busy' ? '●' : '○';
  }
  if (text) text.textContent = label;
}

async function cpLoadModels() {
  try {
    const res = await fetch('/api/models');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    cp.models = data.data || data || [];
    cpRenderModels();
  } catch (err) {
    console.error('[CommandPost] Failed to load models:', err);
  }
}

function cpRenderModels() {
  const select = document.getElementById('cp-model-select');
  if (!select) return;

  let html = '<option value="">Select model…</option>';
  for (const m of cp.models) {
    const id = m.id || m.modelID || '';
    const name = m.name || id.split('/').pop() || id;
    html += `<option value="${id}">${name}</option>`;
  }
  select.innerHTML = html;
}

async function cpCreateSession() {
  try {
    const res = await fetch('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const newSession = data.data || data;
    if (newSession?.id) {
      await cpLoadSessions();
      cpSelectSession(newSession.id);
    }
  } catch (err) {
    console.error('[CommandPost] Failed to create session:', err);
  }
}

function boot() {
  handleResize();
  initDust();
  initRain();
  setupUI();
  updateStats();
  updateAmbienceButton();
  loadVault();
  cpInit();
  setInterval(loadVault, 20000);
  const wrap = document.getElementById('room-wrap');
  if (typeof ResizeObserver !== 'undefined' && wrap) {
    new ResizeObserver(() => handleResize()).observe(wrap);
  }
  window.addEventListener('resize', handleResize);
  requestAnimationFrame(frame);
  connect();
}

boot();
