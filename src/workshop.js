// The Workshop — frontend controller: WebSocket feed, canvas loop, log panel.

import {
  TAU, STATION_META, computeLayout, renderBackground, rgba, slotPosition, clamp,
} from './scene.js';
import {
  routeAgent, spawnFromInitEvent, updateAgents, drawAgents, updateAndDrawSparks,
} from './agents.js';
import { WorkshopCat } from './cat.js';
import { Ambience } from './ambience.js';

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
  if (guildXpEl) guildXpEl.textContent = `${fullFmt.format(into)} / ${fullFmt.format(need)} XP`;
  if (guildXpFillEl) guildXpFillEl.style.width = `${pct}%`;
  if (guildCardEl) {
    guildCardEl.title = `Every deed grants +10 XP · ${fullFmt.format(into)} / ${fullFmt.format(need)} XP toward level ${level + 1}`;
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
  const row = document.createElement('div');
  row.className = `log-row${quiet ? ' quiet' : ''}`;
  const color = esc(ev.stationColor || STATION_META[ev.station]?.color || '#94a3b8');
  row.innerHTML =
    `<span class="t">${esc(formatClock(ev.ts))}</span>` +
    `<span class="dot" style="background:${color};color:${color}"></span>` +
    `<span class="sess">${esc(shortSession(ev.sessionID))}</span>` +
    `<span class="tool">${esc(ev.tool)}</span>` +
    `<span class="xp">+10 XP</span>`;
  row.title = `${ev.tool} · ${ev.stationLabel || STATION_META[ev.station]?.label || ev.station || ''} · session ${ev.sessionID || 'local'} · +10 guild XP`;
  logListEl.prepend(row);
  while (logListEl.children.length > 200) logListEl.lastElementChild.remove();
  logEmptyEl.classList.add('hidden');
  if (!quiet) logScrollEl.scrollTop = 0;
}

function updateStats() {
  const a = agents.size;
  const e = events.length;
  statsEl.textContent = `${a} party member${a === 1 ? '' : 's'} · ${e} deed${e === 1 ? '' : 's'}`;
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
  btn.textContent = ambience.on ? '♪ Tavern Ambience on' : '♪ Tavern Ambience off';
  btn.classList.toggle('active', ambience.on);
}

function closeJournal() {
  const modal = document.getElementById('journal-modal');
  if (modal) modal.classList.add('hidden');
}

function renderJournal(data, body, sub) {
  const total = Number(data.total) || 0;
  if (sub) sub.textContent = data.date || '';
  if (!total) {
    body.innerHTML = '<p class="journal-loading">No deeds recorded today. Return to the hall — the chronicle fills as agents work.</p>';
    return;
  }
  const sessions = Array.isArray(data.sessions) ? data.sessions : [];
  const tools = (data.tools || []).slice(0, 5).map((t) => `${esc(t.name)} ×${t.count}`).join(', ');
  const stations = (data.stations || []).map((s) => `${esc(s.label)} (${s.count})`).join(' · ');
  const summary = `The guild recorded <b>${total}</b> deed${total === 1 ? '' : 's'} (+${total * 10} XP) across <b>${sessions.length}</b> adventurer${sessions.length === 1 ? '' : 's'}, between ${esc(formatClock(data.firstTs))} and ${esc(formatClock(data.lastTs))}.`;
  const rows = (data.events || []).slice().reverse().map((ev) =>
    `<div class="journal-row"><span class="jt">${esc(formatClock(ev.ts))}</span>` +
    `<span class="jdot" style="background:${esc(ev.stationColor || '#94a3b8')}"></span>` +
    `<span class="js">${esc(shortSession(ev.sessionID))}</span>` +
    `<span class="jn">${esc(ev.tool)}</span>` +
    `<span class="jxp">+10 XP</span></div>`).join('');
  body.innerHTML =
    `<p class="journal-summary">${summary}</p>` +
    `<p class="journal-line"><b>Most-used tools:</b> ${tools || '—'}</p>` +
    `<p class="journal-line"><b>Stations visited:</b> ${stations || '—'}</p>` +
    `<div class="journal-timeline">${rows}</div>`;
}

async function openJournal() {
  const modal = document.getElementById('journal-modal');
  const body = document.getElementById('journal-body');
  const sub = document.getElementById('journal-date');
  if (!modal || !body) return;
  modal.classList.remove('hidden');
  body.innerHTML = '<p class="journal-loading">Unrolling today’s parchment…</p>';
  try {
    const res = await fetch('/api/journal');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    renderJournal(data, body, sub);
  } catch (err) {
    body.innerHTML = `<p class="journal-loading">Could not read the journal (${esc(err.message)}).</p>`;
  }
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
  document.getElementById('journal-btn')?.addEventListener('click', openJournal);
  document.getElementById('journal-close')?.addEventListener('click', closeJournal);
  document.getElementById('journal-modal')?.addEventListener('click', (event) => {
    if (event.target && event.target.id === 'journal-modal') closeJournal();
  });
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
