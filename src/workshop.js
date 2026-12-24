// The Workshop — frontend controller: WebSocket feed, canvas loop, log panel.

import {
  TAU, STATION_META, computeLayout, renderBackground, rgba, slotPosition, clamp,
} from './scene.js';
import {
  routeAgent, spawnFromInitEvent, updateAgents, drawAgents, updateAndDrawSparks,
} from './agents.js';
import { WorkshopCat } from './cat.js';
import { Ambience } from './ambience.js';

// Access STATIONS from the browser window (exported by server.js)
const STATIONS = (typeof window !== 'undefined' ? window : {}).STATIONS || [];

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
let bgCanvas = null;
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
      agent.bubbleText = ev.tool || 'a chapter';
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
  if (xpEl) xpEl.textContent = `+${count * 10} lore`;
  // Add count badge
  let badge = row.querySelector('.count');
  if (!badge) {
    badge = document.createElement('i');
    badge.className = 'count';
    (toolEl || row).appendChild(badge);
  }
  badge.textContent = ` ×${count}`;
  row.title = `${count} chapters in a row · ${ev.tool} · session ${ev.sessionID || 'local'} · +${count * 10} lore — click to find the teller`;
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
    shown.map((e) => `<span class="jd-time">${formatClock(e.ts)}</span>`).join('');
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
  hint.textContent = 'click a chapter · +10 lore each';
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
  return `${compactNumber(tokens)} ink`;
}

function formatGold(cost) {
  const value = Number(cost) || 0;
  if (value <= 0) return '0 gold';
  if (value < 0.01) return '<0.01 gold';
  return `${value.toFixed(2)} gold`;
}

let lastGuildLevel = null;
let guildLevelTimer = null;
let toolEventsSinceVault = 0;

function updateGuild(guild) {
  if (!guild || typeof guild !== 'object') return;
  const level = Number(guild.level) || 1;
  const into = Number(guild.into) || 0;
  const need = Math.max(1, Number(guild.need) || 150);
  const pct = clamp((into / need) * 100, 0, 100);
  if (guildTitleEl) guildTitleEl.textContent = guild.title || 'Apprentice';
  if (guildLevelEl) guildLevelEl.textContent = `Lv. ${level}`;
  if (guildXpEl) guildXpEl.textContent = `${fullFmt.format(into)} / ${fullFmt.format(need)} lore`;
  if (guildXpFillEl) guildXpFillEl.style.width = `${pct}%`;
  if (guildCardEl) {
    guildCardEl.title = `Every chapter adds +10 lore · ${fullFmt.format(into)} / ${fullFmt.format(need)} lore toward the next rank`;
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
      vaultManaEl.title = `${fullFmt.format(tokens)} ink across ${data.sessions || 0} session${data.sessions === 1 ? '' : 's'} active today` +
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
  for (let i = 0; i < 54; i++) {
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
        const spot = layout.lounge[agent.loungeIdx || 0];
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
    const r = layout.u * (95 + 55 * level);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(st.glowX, st.glowY, 0, st.glowX, st.glowY, r);
    g.addColorStop(0, rgba(meta.color, 0.42 * level));
    g.addColorStop(0.45, rgba(meta.color, 0.16 * level));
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
    g.addColorStop(0, `rgba(${col},${(0.4 * tw).toFixed(3)})`);
    g.addColorStop(1, `rgba(${col},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, radius * 3.4, 0, TAU);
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
  drawClock();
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
    `<span class="xp">+10 lore</span>`;
  row.title = `${ev.tool} · ${ev.stationLabel || STATION_META[ev.station]?.label || ev.station || ''} · session ${ev.sessionID || 'local'} · +10 lore — click to find the teller`;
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
  const e = events.length;
  statsEl.textContent = `${a} teller${a === 1 ? '' : 's'} · ${e} chapter${e === 1 ? '' : 's'}`;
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
  toolEventsSinceVault += 1;
  if (toolEventsSinceVault >= 12) {
    toolEventsSinceVault = 0;
    loadVault();
  }
  updateStats();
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
  btn.textContent = ambience.on ? '♪ Hearth Ambience on' : '♪ Hearth Ambience off';
  btn.classList.toggle('active', ambience.on);
}

function closeJournal() {
  const modal = document.getElementById('journal-modal');
  if (modal) modal.classList.add('hidden');
}

let archiveDate = new Date();

function renderJournal(data, body, sub) {
  const total = Number(data.total) || 0;
  if (sub) sub.textContent = data.date || '';
  
  // Update navigation buttons state
  const prevBtn = document.getElementById('archive-prev');
  const nextBtn = document.getElementById('archive-next');
  const todayBtn = document.getElementById('archive-today');
  const isToday = new Date(data.dateKey).toDateString() === new Date().toDateString();
  
  if (prevBtn) prevBtn.disabled = false;
  if (nextBtn) nextBtn.disabled = isToday;
  if (todayBtn) todayBtn.disabled = isToday;
  
  if (!total) {
    body.innerHTML = '<p class="journal-loading">No chapters recorded for this day. The chronicle is silent.</p>';
    return;
  }
  
  const sessions = Array.isArray(data.sessions) ? data.sessions : [];
  const tools = (data.tools || []).slice(0, 5).map((t) => `${esc(t.name)} ×${t.count}`).join(', ');
  const stations = (data.stations || []).map((s) => `${esc(s.label)} (${s.count})`).join(' · ');
  const xpEarned = data.xpEarned || total * 10;
  const summary = `The chronicle records <b>${total}</b> chapter${total === 1 ? '' : 's'} (+${xpEarned} lore) told by <b>${sessions.length}</b> teller${sessions.length === 1 ? '' : 's'}, between ${esc(formatClock(data.firstTs))} and ${esc(formatClock(data.lastTs))}.`;
  
  // Stats section
  const statsHtml = renderArchiveStats(data);
  
  const rows = (data.events || []).slice().reverse().map((ev) =>
    `<div class="journal-row"><span class="jt">${esc(formatClock(ev.ts))}</span>` +
    `<span class="jdot" style="background:${esc(ev.stationColor || '#94a3b8')}"></span>` +
    `<span class="js">${esc(shortSession(ev.sessionID))}</span>` +
    `<span class="jn">${esc(ev.tool)}</span>` +
    `<span class="jxp">+10 lore</span></div>`).join('');
  
  body.innerHTML =
    `<p class="journal-summary">${summary}</p>` +
    statsHtml +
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

async function openJournal(date) {
  const modal = document.getElementById('journal-modal');
  const body = document.getElementById('journal-body');
  const sub = document.getElementById('journal-date');
  if (!modal || !body) return;
  
  archiveDate = date ? new Date(date) : new Date();
  modal.classList.remove('hidden');
  body.innerHTML = '<p class="journal-loading">Unrolling the parchment…</p>';
  
  try {
    const dateKey = archiveDate.toISOString().split('T')[0];
    const res = await fetch(`/api/archive?date=${dateKey}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    renderJournal(data, body, sub);
  } catch (err) {
    body.innerHTML = `<p class="journal-loading">Could not read the chronicle (${esc(err.message)}).</p>`;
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
  function renderCanvasTip(over) {
    if (!canvasTip) return;
    let html = '';
    if (!over) {
      canvasTip.hidden = true;
      return;
    }
    if (over.kind === 'agent') {
      const a = agents.get(over.id);
      if (!a) {
        canvasTip.hidden = true;
        return;
      }
      const sid = String(a.sessionID || 'local').replace(/^ses[_-]?/i, '');
      const who = `${['Mage', 'Knight', 'Ranger', 'Scholar'][a.classId || 0] || 'Adventurer'} · …${sid.slice(-4)}`;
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
      let working = 0, heading = 0;
      for (const a of agents.values()) {
        if (a.state === 'work' && a.station === over.id) working++;
        else if (a.state === 'walk' && a.targetStation === over.id) heading++;
      }
      const people = working + heading
        ? `${working} at work${heading ? ` · ${heading} heading over` : ''}`
        : 'quiet — awaiting deeds';
      // Enhanced station tooltip with tool count badge
      const stationTools = STATIONS.find(s => s.id === over.id);
      const toolCount = stationTools?.patterns?.length || 0;
      let toolsDisplay = stationTools?.patterns?.slice(0, 3).join(', ') || 'tools';
      if (toolCount > 3) toolsDisplay += ` <span class="tool-count">+${toolCount - 3} more</span>`;
      html = `
        <div class="tip-who" style="color:${meta.color}">${meta.label}</div>
        <div class="tip-tools">
          <div class="tools-list">${toolsDisplay}</div>
          <div class="tool-count-badge ${people.includes('heading over') ? 'active' : ''}">${people}</div>
        </div>
        <div class="tip-hint">${stationTools?.label || 'Station'}</div>
      `;
    }
    // Update content only if changed
    if (canvasTip._html !== html) {
      canvasTip.innerHTML = html;
      canvasTip._html = html;
    }
    // Position
    canvasTip.hidden = false;
    let left = mouse.x + 16;
    let top = mouse.y + 18;
    const tw = canvasTip.offsetWidth;
    const th = canvasTip.offsetHeight;
    if (left + tw > layout.w - 8) left = mouse.x - tw - 14;
    if (top + th > layout.h - 8) top = mouse.y - th - 12;
    canvasTip.style.left = `${Math.max(8, left)}px`;
    canvasTip.style.top = `${Math.max(8, top)}px`;
    
    // Update ARIA attributes for screen readers
    if (over) {
      let roleText = over.kind === 'agent' ? 'Agent' : 'Station';
      let nameText = over.kind === 'agent' 
        ? `Agent ${over.id.substring(0, 8)} - ${over.tool || 'Unknown tool'}`
        : `Station ${over.id} - ${meta?.label || 'Unknown'}`;
      canvasTip.setAttribute('aria-label', `${nameText} - ${over.kind}`);
    } else {
      canvasTip.setAttribute('aria-label', 'No element hovered');
    }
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
    tooltipHovered = true;
  });

  // --- Persistent tooltip behavior ---
  let tooltipHovered = false;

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

  // Persistent tooltip: stay open when moving between canvas and tooltip
  if (canvasTip) {
    canvasTip.addEventListener('mouseenter', () => {
      tooltipHovered = true;
    });
    canvasTip.addEventListener('mouseleave', () => {
      // Delay closing to allow mouseleave from canvas to propagate
      setTimeout(() => {
        if (!tooltipHovered && mouse.over) {
          canvasTip.hidden = true;
          mouse.over = null;
          for (const a of agents.values()) a.hovered = false;
        }
      }, 100);
    });
    // Click to dismiss
    canvasTip.addEventListener('click', (e) => {
      e.stopPropagation();
      canvasTip.hidden = true;
      mouse.over = null;
      for (const a of agents.values()) a.hovered = false;
      tooltipHovered = false;
    });
  }

  canvas.addEventListener('mouseleave', () => {
    mouse.x = -1; mouse.y = -1; mouse.over = null;
    for (const a of agents.values()) a.hovered = false;
    // Don't close tooltip immediately if user is moving to it
    setTimeout(() => {
      if (!tooltipHovered) {
        if (canvasTip) canvasTip.hidden = true;
      }
    }, 150);
  });

  // --- Keyboard navigation support for accessibility ---
  canvas.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !canvasTip.hidden) {
      canvasTip.hidden = true;
      mouse.over = null;
      for (const a of agents.values()) a.hovered = false;
      tooltipHovered = false;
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
}

function boot() {
  handleResize();
  initDust();
  setupUI();
  updateStats();
  updateAmbienceButton();
  loadVault();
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
